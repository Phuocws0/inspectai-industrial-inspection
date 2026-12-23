/**
 * InspectAI v2.0 — Zero-Bug Layer 4: Repo-Native Full-Stack E2E Verification Suite
 *
 * Pure Node.js 22+ ESM (zero extra npm dependencies). Run via `npm run test:e2e`.
 *
 * Phase 1 — Live Backend API & SSE Verification:
 *   Spawns `backend/server.mjs` on an isolated test port (`PORT=8099` by default)
 *   with an isolated temporary JSON-WAL DB (`INSPECTAI_DB_PATH`) and validates:
 *     - GET  /api/v1/health (+ CORS OPTIONS 204)
 *     - GET  /api/v1/events (SSE connected + live sync_completed broadcast)
 *     - POST /api/v1/predict (calibrated specimen + NMS + synthetic PNG header decode)
 *     - POST /api/v1/inspections/sync + GET /api/v1/inspections (idempotent upsert)
 *     - POST & GET /api/v1/audit-logs
 *     - POST /api/v1/capa/generate (5-Why + 8D CAPA)
 *     - GET & POST /api/v1/datasets/export?format=yolo (confirmed-only, excludes rejected FP)
 *     - GET & POST /api/v1/datasets/export?format=coco (COCO 1.0 schema, area > 0)
 *     - Malformed JSON safety (HTTP 400 without crashing server)
 *
 * Phase 2 — Local SPA Server + Headless Playwright Browser E2E (`tests/e2e/verify_v2.py`):
 *   If `dist/index.html` exists, serves `dist/` over an isolated local HTTP SPA server,
 *   verifies static bundle availability, and (if Python + Playwright are installed and
 *   `--backend-only` is not passed) runs `tests/e2e/verify_v2.py` across Desktop (1440x900)
 *   and Mobile (390x844), then cleanly tears down both servers and temp storage.
 */

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const BACKEND_ENTRY = path.join(PROJECT_ROOT, 'backend', 'server.mjs');
const DIST_DIR = path.join(PROJECT_ROOT, 'dist');
const VERIFY_PY_PATH = path.join(__dirname, 'verify_v2.py');

const BACKEND_PORT = Number.parseInt(process.env.E2E_BACKEND_PORT || '8099', 10) || 8099;
const WEB_PORT = Number.parseInt(process.env.E2E_WEB_PORT || '8098', 10) || 8098;
const HOST = '127.0.0.1';
const BACKEND_URL = `http://${HOST}:${BACKEND_PORT}`;
const WEB_URL = `http://${HOST}:${WEB_PORT}`;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
};

function parseCliArgs(argv) {
  const flags = {
    backendOnly: process.env.E2E_BACKEND_ONLY === '1',
    screenshotDir: '',
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--backend-only') {
      flags.backendOnly = true;
    } else if (arg === '--screenshot-dir' && argv[i + 1]) {
      flags.screenshotDir = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--screenshot-dir=')) {
      flags.screenshotDir = arg.slice('--screenshot-dir='.length);
    }
  }
  return flags;
}

/**
 * Generates a minimal valid 320x240 PNG data URI with real IHDR dimensions
 * so server binary image header decoding is verified end-to-end.
 */
function buildSyntheticPngDataUri(width, height) {
  const buf = Buffer.alloc(64);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8;
  buf[25] = 2;
  for (let i = 26; i < buf.length; i += 1) {
    buf[i] = (i * 41 + 19) % 256;
  }
  return `data:image/png;base64,${buf.toString('base64')}`;
}

async function waitForHealth(baseUrl, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/v1/health`);
      if (res.ok) {
        return await res.json();
      }
    } catch {
      // retry until listening
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for backend at ${baseUrl}/api/v1/health`);
}

function createDistSpaServer(distDir) {
  const indexHtmlPath = path.join(distDir, 'index.html');
  const resolvedRoot = path.resolve(distDir);

  return http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${HOST}:${WEB_PORT}`);
    let pathname = decodeURIComponent(reqUrl.pathname);
    if (pathname === '/') pathname = '/index.html';

    const candidate = path.resolve(resolvedRoot, `.${pathname}`);
    let filePath = indexHtmlPath;

    if (
      candidate.startsWith(resolvedRoot) &&
      fs.existsSync(candidate) &&
      fs.statSync(candidate).isFile()
    ) {
      filePath = candidate;
    } else if (path.extname(pathname)) {
      // Missing static asset (e.g. missing .js or .png) should return 404 rather than HTML
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`Not Found: ${pathname}`);
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const content = fs.readFileSync(filePath);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': content.length,
      'Cache-Control': 'no-cache',
    });
    res.end(content);
  });
}

function detectPythonPlaywright() {
  const candidates =
    process.platform === 'win32'
      ? [
          { cmd: 'py', prefixArgs: ['-3'] },
          { cmd: 'python', prefixArgs: [] },
        ]
      : [
          { cmd: 'python3', prefixArgs: [] },
          { cmd: 'python', prefixArgs: [] },
        ];

  for (const candidate of candidates) {
    try {
      const probe = spawnSync(
        candidate.cmd,
        [...candidate.prefixArgs, '-c', 'import playwright; print("ok")'],
        { encoding: 'utf8', timeout: 8000 }
      );
      if (probe.status === 0 && (probe.stdout || '').includes('ok')) {
        return candidate;
      }
    } catch {
      // try next python launcher
    }
  }
  return null;
}

async function runBackendApiSuite(baseUrl) {
  const startWall = Date.now();
  const health = await waitForHealth(baseUrl);
  const startupMs = Date.now() - startWall;

  // 1. GET /api/v1/health + CORS preflight
  assert.equal(health.ok, true);
  assert.equal(health.version, '2.0.0');
  assert.equal(typeof health.model, 'string');
  assert.ok(health.dbStats && typeof health.dbStats.inspections === 'number');

  const optionsRes = await fetch(`${baseUrl}/api/v1/predict`, { method: 'OPTIONS' });
  assert.equal(optionsRes.status, 204);
  assert.equal(optionsRes.headers.get('access-control-allow-origin'), '*');
  console.log(`[E2E-API 1/9] PASS GET /api/v1/health + CORS OPTIONS (${startupMs}ms)`);

  // 2. GET /api/v1/events SSE stream
  const sseController = new AbortController();
  const sseRes = await fetch(`${baseUrl}/api/v1/events`, {
    signal: sseController.signal,
  });
  assert.equal(sseRes.status, 200);
  assert.ok((sseRes.headers.get('content-type') || '').includes('text/event-stream'));

  const sseReader = sseRes.body.getReader();
  const decoder = new TextDecoder();
  let sseBuffer = '';

  async function waitForSseEvent(needle, timeoutMs = 4000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (sseBuffer.includes(needle)) return;
      const chunk = await Promise.race([
        sseReader.read(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`SSE timeout waiting for "${needle}"`)), 1800)
        ),
      ]);
      if (chunk.done) break;
      sseBuffer += decoder.decode(chunk.value, { stream: true });
    }
    assert.ok(sseBuffer.includes(needle), `SSE buffer missing "${needle}"`);
  }

  await waitForSseEvent('event: connected');
  console.log('[E2E-API 2/9] PASS GET /api/v1/events SSE stream connected');

  // 3. POST /api/v1/predict (calibrated specimen + synthetic PNG header decode)
  const predSpecimenRes = await fetch(`${baseUrl}/api/v1/predict`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      specimen_id: 'spec-turbine-blade',
      confidence_threshold: 0.55,
      iou_threshold: 0.45,
      asset_type: 'Turbine Blade',
    }),
  });
  assert.equal(predSpecimenRes.status, 200);
  const predSpecimen = await predSpecimenRes.json();
  assert.equal(predSpecimen.ok, true);
  assert.ok(Array.isArray(predSpecimen.detections) && predSpecimen.detections.length >= 1);
  for (const det of predSpecimen.detections) {
    assert.ok(det.bbox.x >= 0 && det.bbox.x <= 1);
    assert.ok(det.bbox.y >= 0 && det.bbox.y <= 1);
    assert.ok(det.bbox.width > 0 && det.bbox.x + det.bbox.width <= 1.0001);
    assert.ok(det.bbox.height > 0 && det.bbox.y + det.bbox.height <= 1.0001);
  }

  const pngUri = buildSyntheticPngDataUri(320, 240);
  const predPngRes = await fetch(`${baseUrl}/api/v1/predict`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      image_uri: pngUri,
      confidence_threshold: 0.55,
      iou_threshold: 0.45,
      asset_type: 'SMT PCB Assembly',
    }),
  });
  assert.equal(predPngRes.status, 200);
  const predPng = await predPngRes.json();
  assert.equal(predPng.ok, true);
  assert.equal(predPng.image_width, 320);
  assert.equal(predPng.image_height, 240);
  console.log('[E2E-API 3/9] PASS POST /api/v1/predict (specimen + PNG 320x240 decode)');

  // 4. POST /api/v1/inspections/sync (idempotent upsert + SSE sync_completed) + GET /api/v1/inspections
  const sampleRecord = {
    id: 'insp-e2e-001',
    code: 'INS-2026-E2E-01',
    assetId: 'asset-01',
    assetName: 'HP Gas Turbine Rotor Stage-1',
    assetCode: 'GT-01-BLD',
    plantId: 'plant-hcm',
    plantName: 'Saigon Precision Plant',
    lineName: 'Turbine Assembly Line A',
    checklistId: 'chk-iso9001-surface',
    checklistName: 'ISO 9001 Surface Integrity',
    inspectorName: 'Eng. QA Fortress',
    shift: 'morning',
    createdAt: new Date().toISOString(),
    status: 'fail',
    disposition: 'quarantine_ncr',
    ncrStatus: 'open',
    imageUri: pngUri,
    aiModelVersion: 'InspectAI-EdgeCV-NMS-v2.0',
    aiProvider: 'custom_yolo',
    inferenceMs: 18,
    confidenceThreshold: 0.6,
    overallConfidence: 0.93,
    defects: [
      {
        id: 'def-e2e-confirmed',
        label: 'Leading-Edge Fatigue Micro-Crack',
        category: 'surface_crack',
        severity: 'critical',
        confidence: 0.95,
        bbox: { x: 0.34, y: 0.31, width: 0.18, height: 0.18 },
        isoCode: 'ISO-9001-NDT-04',
        rootCause: 'Thermal fatigue concentration',
        recommendedAction: 'Quarantine & FPI verification',
        reviewState: 'confirmed',
      },
      {
        id: 'def-e2e-rejected',
        label: 'Specular Glare False Positive',
        category: 'corrosion',
        severity: 'minor',
        confidence: 0.61,
        bbox: { x: 0.1, y: 0.12, width: 0.1, height: 0.1 },
        isoCode: 'ISO-8501-FP',
        rootCause: 'Lighting glare',
        recommendedAction: 'Dismiss false positive',
        reviewState: 'rejected',
      },
    ],
    checklistResults: [],
    summaryNote: 'Full-stack E2E verification record',
    synced: false,
  };

  const syncRes1 = await fetch(`${baseUrl}/api/v1/inspections/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      inspections: [sampleRecord],
      auditLogs: [
        {
          id: 'aud-e2e-001',
          timestamp: new Date().toISOString(),
          actorName: 'Eng. QA Fortress',
          actorRole: 'qa_lead',
          action: 'inspection_created',
          targetType: 'inspection',
          targetId: 'insp-e2e-001',
          targetCode: 'INS-2026-E2E-01',
          summary: 'E2E sync created INS-2026-E2E-01',
        },
      ],
    }),
  });
  assert.equal(syncRes1.status, 200);
  const syncBody1 = await syncRes1.json();
  assert.equal(syncBody1.ok, true);
  assert.equal(syncBody1.totalStored, 1);

  // Second sync updates status idempotently (totalStored stays 1)
  const syncRes2 = await fetch(`${baseUrl}/api/v1/inspections/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      inspections: [{ ...sampleRecord, ncrStatus: 'in_progress' }],
    }),
  });
  assert.equal(syncRes2.status, 200);
  const syncBody2 = await syncRes2.json();
  assert.equal(syncBody2.totalStored, 1);
  assert.equal(syncBody2.updatedCount, 1);

  await waitForSseEvent('event: sync_completed');

  const listRes = await fetch(`${baseUrl}/api/v1/inspections`);
  assert.equal(listRes.status, 200);
  const listJson = await listRes.json();
  assert.equal(listJson.ok, true);
  assert.equal(listJson.count, 1);
  assert.equal(listJson.inspections[0].ncrStatus, 'in_progress');
  console.log('[E2E-API 4/9] PASS POST /api/v1/inspections/sync + GET + SSE broadcast');

  // 5. POST & GET /api/v1/audit-logs
  const postAuditRes = await fetch(`${baseUrl}/api/v1/audit-logs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: 'aud-e2e-002',
      actorName: 'QA Director',
      actorRole: 'plant_manager',
      action: 'ncr_updated',
      targetType: 'inspection',
      targetId: 'insp-e2e-001',
      targetCode: 'INS-2026-E2E-01',
      summary: 'Updated NCR to in_progress',
    }),
  });
  assert.equal(postAuditRes.status, 200);
  const getAuditRes = await fetch(`${baseUrl}/api/v1/audit-logs`);
  assert.equal(getAuditRes.status, 200);
  const auditJson = await getAuditRes.json();
  assert.equal(auditJson.ok, true);
  assert.equal(auditJson.count, 2);
  console.log('[E2E-API 5/9] PASS POST & GET /api/v1/audit-logs');

  // 6. POST /api/v1/capa/generate
  const capaRes = await fetch(`${baseUrl}/api/v1/capa/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ record: sampleRecord }),
  });
  assert.equal(capaRes.status, 200);
  const capaJson = await capaRes.json();
  assert.equal(capaJson.ok, true);
  assert.equal(capaJson.capa.fiveWhys.length, 5);
  assert.ok(capaJson.capa.immediateContainment.length > 10);
  assert.ok(capaJson.capa.correctiveActions.length >= 2);
  assert.ok(capaJson.capa.preventiveActions.length >= 2);
  assert.equal(capaJson.capa.source, 'ai_backend');
  console.log('[E2E-API 6/9] PASS POST /api/v1/capa/generate (5-Why + 8D CAPA)');

  // 7. GET /api/v1/datasets/export?format=yolo
  const yoloRes = await fetch(`${baseUrl}/api/v1/datasets/export?format=yolo`);
  assert.equal(yoloRes.status, 200);
  const yoloJson = await yoloRes.json();
  assert.equal(yoloJson.ok, true);
  assert.equal(yoloJson.format, 'yolo');
  assert.equal(yoloJson.stats.exportedBoxes, 1);
  assert.equal(yoloJson.stats.skippedRejected, 1);
  const labelLine = (yoloJson.bundle.labels['INS-2026-E2E-01.txt'] || '').trim();
  assert.match(labelLine, /^[0-6] \d+\.\d{6} \d+\.\d{6} \d+\.\d{6} \d+\.\d{6}$/);
  console.log('[E2E-API 7/9] PASS GET /api/v1/datasets/export?format=yolo');

  // 8. GET /api/v1/datasets/export?format=coco
  const cocoRes = await fetch(`${baseUrl}/api/v1/datasets/export?format=coco`);
  assert.equal(cocoRes.status, 200);
  const cocoJson = await cocoRes.json();
  assert.equal(cocoJson.ok, true);
  assert.equal(cocoJson.format, 'coco');
  assert.equal(cocoJson.bundle.categories.length, 19);
  assert.equal(cocoJson.bundle.images.length, 1);
  assert.equal(cocoJson.bundle.annotations.length, 1);
  assert.ok(cocoJson.bundle.annotations[0].area > 0);
  assert.equal(cocoJson.bundle.annotations[0].iscrowd, 0);
  console.log('[E2E-API 8/9] PASS GET /api/v1/datasets/export?format=coco');

  // 9. Malformed JSON Resilience
  const badRes = await fetch(`${baseUrl}/api/v1/predict`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{corrupt-json',
  });
  assert.equal(badRes.status, 400);
  const badBody = await badRes.json();
  assert.equal(badBody.ok, false);

  const postHealth = await (await fetch(`${baseUrl}/api/v1/health`)).json();
  assert.equal(postHealth.ok, true);
  assert.equal(postHealth.dbStats.inspections, 1);
  assert.equal(postHealth.dbStats.confirmedDefects, 1);
  assert.equal(postHealth.dbStats.auditLogs, 2);
  console.log('[E2E-API 9/9] PASS Malformed JSON 400 safety + live DB stats intact');

  sseController.abort();
}

async function runBrowserSuite(pyLauncher, webUrl, backendUrl, screenshotDir) {
  const args = [
    ...pyLauncher.prefixArgs,
    VERIFY_PY_PATH,
    '--url',
    webUrl,
    '--backend-url',
    backendUrl,
  ];
  if (screenshotDir) {
    args.push('--screenshot-dir', screenshotDir);
  }

  return new Promise((resolve, reject) => {
    const child = spawn(pyLauncher.cmd, args, {
      cwd: PROJECT_ROOT,
      stdio: 'inherit',
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`Playwright E2E suite (verify_v2.py) exited with code ${code}`));
      }
    });
  });
}

async function stopChildProcess(child) {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // already exited
      }
      resolve();
    }, 2500);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function main() {
  const flags = parseCliArgs(process.argv.slice(2));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inspectai-e2e-'));
  const tempDbPath = path.join(tmpDir, 'inspectai_e2e_db.json');

  const backendProc = spawn(process.execPath, [BACKEND_ENTRY], {
    cwd: PROJECT_ROOT,
    env: {
      ...process.env,
      PORT: String(BACKEND_PORT),
      HOST,
      INSPECTAI_DB_PATH: tempDbPath,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let backendStderr = '';
  backendProc.stderr.on('data', (chunk) => {
    backendStderr += chunk.toString('utf8');
  });

  let webServer = null;

  const cleanup = async () => {
    if (webServer) {
      await new Promise((resolve) => webServer.close(() => resolve()));
      webServer = null;
    }
    await stopChildProcess(backendProc);
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup error
    }
  };

  process.once('SIGINT', async () => {
    await cleanup();
    process.exit(130);
  });
  process.once('SIGTERM', async () => {
    await cleanup();
    process.exit(143);
  });

  try {
    console.log(`\n=== InspectAI v2.0 Full-Stack E2E Verification ===`);
    console.log(`Backend target: ${BACKEND_URL} (isolated temp DB)`);

    // Phase 1: Full Live Backend API & SSE Verification
    await runBackendApiSuite(BACKEND_URL);

    // Phase 2: Local dist/ SPA Server + Optional Headless Browser Playwright E2E
    const distIndex = path.join(DIST_DIR, 'index.html');
    if (fs.existsSync(distIndex)) {
      webServer = createDistSpaServer(DIST_DIR);
      await new Promise((resolve, reject) => {
        webServer.once('error', reject);
        webServer.listen(WEB_PORT, HOST, () => resolve());
      });

      const spaRes = await fetch(`${WEB_URL}/`);
      assert.equal(spaRes.status, 200);
      const spaHtml = await spaRes.text();
      assert.ok(spaHtml.includes('<div id="root">') || spaHtml.includes('<html'), 'dist/index.html must serve valid HTML');
      console.log(`[E2E-SPA] PASS Local dist/ SPA server listening at ${WEB_URL}`);

      if (flags.backendOnly) {
        console.log('[E2E-BROWSER] Skipped Playwright browser run (--backend-only flag).');
      } else if (!fs.existsSync(VERIFY_PY_PATH)) {
        console.log('[E2E-BROWSER] Skipped Playwright browser run (verify_v2.py not found).');
      } else {
        const pyLauncher = detectPythonPlaywright();
        if (pyLauncher) {
          console.log('[E2E-BROWSER] Launching Playwright v2.0 E2E suite (Desktop 1440x900 + Mobile 390x844)...');
          await runBrowserSuite(pyLauncher, WEB_URL, BACKEND_URL, flags.screenshotDir);
          console.log('[E2E-BROWSER] PASS Full v2.0 Playwright browser verification complete!');
        } else {
          console.log('[E2E-BROWSER] Skipped Playwright browser run (Python Playwright not installed).');
        }
      }
    } else {
      console.log('[E2E-SPA] dist/index.html not present; skipping SPA & browser E2E (run `npm run export:web` first).');
    }

    console.log('\nALL INSPECTAI v2.0 E2E CHECKS PASSED 100%!');
  } finally {
    await cleanup();
    if (backendStderr.trim()) {
      console.error('[Backend stderr]:', backendStderr.trim());
    }
  }
}

main().catch((err) => {
  console.error('\nINSPECTAI E2E SUITE FAILED:', err);
  process.exit(1);
});
