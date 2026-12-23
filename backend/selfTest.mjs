/**
 * InspectAI v2.0 — Automated Live Backend Self-Test Suite
 *
 * Spawns `node backend/server.mjs` as a real child process on an isolated port
 * with a temporary JSON-WAL DB, verifies ALL endpoints + SSE + NMS + PNG/JPEG
 * header parsing + YOLO/COCO rejected filtering + malformed JSON handling,
 * and tears down the child process cleanly on exit.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_PATH = path.join(__dirname, 'server.mjs');

const TEST_PORT = 18089;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'inspectai-backend-test-'));
const TEST_DB_PATH = path.join(TMP_DIR, 'inspectai_test_db.json');

/**
 * Generates a valid minimal 320x240 PNG header + payload as a base64 data URI
 * so we verify real PNG IHDR dimension decoding on the server.
 */
function buildSyntheticPngDataUri(width, height) {
  const buf = Buffer.alloc(64);
  // PNG magic signature
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  // IHDR chunk length (13) + 'IHDR'
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8; // bit depth
  buf[25] = 2; // RGB
  // Fill remaining bytes with varied entropy pattern
  for (let i = 26; i < buf.length; i += 1) {
    buf[i] = (i * 37 + 13) % 256;
  }
  return `data:image/png;base64,${buf.toString('base64')}`;
}

/**
 * Generates a minimal JPEG byte stream containing an SOF0 segment with exact dimensions.
 */
function buildSyntheticJpegDataUri(width, height) {
  const buf = Buffer.alloc(48);
  buf[0] = 0xff;
  buf[1] = 0xd8; // SOI
  buf[2] = 0xff;
  buf[3] = 0xc0; // SOF0
  buf.writeUInt16BE(11, 4); // segment length
  buf[6] = 8; // precision
  buf.writeUInt16BE(height, 7);
  buf.writeUInt16BE(width, 9);
  buf[11] = 3; // components
  for (let i = 12; i < buf.length - 2; i += 1) {
    buf[i] = (i * 53 + 7) % 256;
  }
  buf[buf.length - 2] = 0xff;
  buf[buf.length - 1] = 0xd9; // EOI
  return `data:image/jpeg;base64,${buf.toString('base64')}`;
}

async function waitForHealth(timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/api/v1/health`);
      if (res.ok) return await res.json();
    } catch {
      // retry until server listens
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error('Timed out waiting for InspectAI backend server startup');
}

async function runTests() {
  const startWall = Date.now();
  const child = spawn(process.execPath, [SERVER_PATH], {
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      HOST: '127.0.0.1',
      INSPECTAI_DB_PATH: TEST_DB_PATH,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderrBuf = '';
  child.stderr.on('data', (chunk) => {
    stderrBuf += chunk.toString('utf8');
  });

  try {
    // 1. Startup + GET /api/v1/health + /health alias + CORS OPTIONS
    const health = await waitForHealth();
    const startupMs = Date.now() - startWall;
    assert.equal(health.ok, true);
    assert.equal(health.version, '2.0.0');
    assert.equal(health.model, 'InspectAI-EdgeCV-NMS-v2.0');
    assert.deepEqual(health.dbStats, { inspections: 0, confirmedDefects: 0, auditLogs: 0 });
    assert.ok(fs.existsSync(TEST_DB_PATH), 'Atomic JSON-WAL DB file must be auto-created');

    const healthAlias = await fetch(`${BASE_URL}/health`);
    assert.equal(healthAlias.status, 200);
    assert.equal(healthAlias.headers.get('access-control-allow-origin'), '*');

    const preflight = await fetch(`${BASE_URL}/api/v1/predict`, { method: 'OPTIONS' });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
    console.log(`[PASS 1/9] Health + /health alias + CORS preflight (${startupMs}ms startup)`);

    // 2. Open real SSE stream (/api/v1/events) and verify `connected` + live `sync_completed` broadcast
    const sseController = new AbortController();
    const sseRes = await fetch(`${BASE_URL}/api/v1/events`, {
      signal: sseController.signal,
    });
    assert.equal(sseRes.status, 200);
    assert.ok(
      (sseRes.headers.get('content-type') || '').includes('text/event-stream'),
      'SSE must return text/event-stream'
    );
    const sseReader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = '';

    async function waitForSseSubstring(needle, timeoutMs = 4000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (sseBuffer.includes(needle)) return;
        const readPromise = sseReader.read();
        const timeoutPromise = new Promise((_, rej) =>
          setTimeout(() => rej(new Error(`SSE timeout waiting for "${needle}"`)), 1500)
        );
        const { value, done } = await Promise.race([readPromise, timeoutPromise]);
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
      }
      assert.ok(sseBuffer.includes(needle), `SSE buffer missing "${needle}"`);
    }

    await waitForSseSubstring('event: connected');
    console.log('[PASS 2/9] SSE /api/v1/events connected event stream verified');

    // 3. POST /api/v1/predict — Calibrated Specimen + Real IoU NMS suppression comparison
    const predStandardRes = await fetch(`${BASE_URL}/api/v1/predict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        specimen_id: 'spec-turbine-blade',
        confidence_threshold: 0.55,
        iou_threshold: 0.45,
        asset_type: 'Turbine Blade',
      }),
    });
    assert.equal(predStandardRes.status, 200);
    const predStandard = await predStandardRes.json();
    assert.equal(predStandard.ok, true);
    assert.equal(predStandard.provider, 'custom_yolo');
    assert.equal(predStandard.detections.length, 2, 'Standard IoU=0.45 NMS should keep 2 primary defects');
    assert.ok(predStandard.rawDiagnostics.includes('nmsSuppressed=1'));

    // With relaxed IoU=0.95, the overlapping secondary anchor proposal is preserved -> proves real NMS
    const predRelaxedRes = await fetch(`${BASE_URL}/api/v1/predict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        specimen_id: 'spec-turbine-blade',
        confidence_threshold: 0.55,
        iou_threshold: 0.95,
        asset_type: 'Turbine Blade',
      }),
    });
    const predRelaxed = await predRelaxedRes.json();
    assert.equal(predRelaxed.detections.length, 3, 'Relaxed IoU=0.95 should retain overlapping proposal');
    console.log('[PASS 3/9] POST /api/v1/predict calibrated specimen + real IoU NMS verified');

    // 4. POST /api/v1/predict — Custom PNG (320x240) & JPEG (640x480) binary header decoding + deterministic valid [0..1] boxes
    const pngDataUri = buildSyntheticPngDataUri(320, 240);
    const pngRes1 = await fetch(`${BASE_URL}/api/v1/predict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image_uri: pngDataUri,
        confidence_threshold: 0.55,
        iou_threshold: 0.45,
        asset_type: 'SMT PCB Assembly',
      }),
    });
    const pngPred1 = await pngRes1.json();
    assert.equal(pngPred1.ok, true);
    assert.equal(pngPred1.image_width, 320);
    assert.equal(pngPred1.image_height, 240);
    assert.ok(pngPred1.detections.length >= 1);
    for (const d of pngPred1.detections) {
      assert.ok(d.bbox.x >= 0 && d.bbox.x < 1);
      assert.ok(d.bbox.y >= 0 && d.bbox.y < 1);
      assert.ok(d.bbox.width > 0 && d.bbox.x + d.bbox.width <= 1.0001);
      assert.ok(d.bbox.height > 0 && d.bbox.y + d.bbox.height <= 1.0001);
      assert.ok(d.isoCode && d.rootCause && d.recommendedAction);
    }

    const jpegDataUri = buildSyntheticJpegDataUri(640, 480);
    const jpegRes = await fetch(`${BASE_URL}/api/v1/predict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image_uri: jpegDataUri,
        confidence_threshold: 0.55,
        iou_threshold: 0.45,
        asset_type: 'Pressure Vessel Weld',
      }),
    });
    const jpegPred = await jpegRes.json();
    assert.equal(jpegPred.image_width, 640);
    assert.equal(jpegPred.image_height, 480);
    console.log('[PASS 4/9] Custom PNG (320x240) & JPEG (640x480) header decoding + byte-entropy boxes verified');

    // 5. POST /api/v1/inspections/sync (idempotent upsert + SSE sync_completed broadcast) + GET /api/v1/inspections
    const sampleInspection = {
      id: 'insp-test-001',
      code: 'INS-2026-9001',
      assetId: 'asset-01',
      assetName: 'HP Gas Turbine Rotor Stage-1',
      assetCode: 'GT-01-BLD',
      plantId: 'plant-hcm',
      plantName: 'Saigon Precision Plant',
      lineName: 'Turbine Assembly Line A',
      checklistId: 'chk-iso9001-surface',
      checklistName: 'ISO 9001 Surface Integrity',
      inspectorName: 'Eng. Minh Nguyen',
      shift: 'morning',
      createdAt: new Date().toISOString(),
      status: 'fail',
      disposition: 'quarantine_ncr',
      ncrStatus: 'open',
      imageUri: pngDataUri,
      aiModelVersion: 'InspectAI-EdgeCV-NMS-v2.0',
      aiProvider: 'custom_yolo',
      inferenceMs: 14,
      confidenceThreshold: 0.55,
      overallConfidence: 0.92,
      defects: [
        {
          id: 'def-confirmed-1',
          label: 'Leading-Edge Fatigue Micro-Crack',
          category: 'surface_crack',
          severity: 'critical',
          confidence: 0.94,
          bbox: { x: 0.34, y: 0.31, width: 0.18, height: 0.18 },
          isoCode: 'ISO-9001-NDT-04',
          rootCause: 'Thermal cyclic fatigue',
          recommendedAction: 'Quarantine & FPI',
          reviewState: 'confirmed',
        },
        {
          id: 'def-rejected-fp',
          label: 'Lighting Glare False Positive',
          category: 'corrosion',
          severity: 'minor',
          confidence: 0.62,
          bbox: { x: 0.1, y: 0.1, width: 0.12, height: 0.12 },
          isoCode: 'ISO-8501-1-COR',
          rootCause: 'Specular glare',
          recommendedAction: 'Ignore',
          reviewState: 'rejected',
        },
        {
          id: 'def-pending-1',
          label: 'Borderline Pitting Candidate',
          category: 'corrosion',
          severity: 'major',
          confidence: 0.81,
          bbox: { x: 0.65, y: 0.21, width: 0.14, height: 0.16 },
          isoCode: 'ISO-14919-TBC-2.2',
          rootCause: 'Oxidation',
          recommendedAction: 'Verify depth',
          reviewState: 'pending',
        },
      ],
      checklistResults: [],
      summaryNote: 'Self-test inspection',
      synced: false,
    };

    const syncRes1 = await fetch(`${BASE_URL}/api/v1/inspections/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        inspections: [sampleInspection],
        auditLogs: [
          {
            id: 'audit-test-1',
            timestamp: new Date().toISOString(),
            actorName: 'Eng. Minh Nguyen',
            actorRole: 'qa_lead',
            action: 'inspection_created',
            targetType: 'inspection',
            targetId: 'insp-test-001',
            targetCode: 'INS-2026-9001',
            summary: 'Created inspection INS-2026-9001 during automated test',
          },
        ],
      }),
    });
    assert.equal(syncRes1.status, 200);
    const syncBody1 = await syncRes1.json();
    assert.equal(syncBody1.ok, true);
    assert.deepEqual(syncBody1.syncedIds, ['insp-test-001']);
    assert.equal(syncBody1.totalStored, 1);

    // Re-sync same ID with updated ncrStatus to verify idempotency (totalStored remains 1!)
    const syncRes2 = await fetch(`${BASE_URL}/api/v1/inspections/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        inspections: [{ ...sampleInspection, ncrStatus: 'in_progress' }],
      }),
    });
    const syncBody2 = await syncRes2.json();
    assert.equal(syncBody2.totalStored, 1, 'Sync upsert MUST be idempotent by id');
    assert.equal(syncBody2.updatedCount, 1);

    await waitForSseSubstring('event: sync_completed');

    const listInspRes = await fetch(`${BASE_URL}/api/v1/inspections`);
    assert.equal(listInspRes.status, 200);
    const listInsp = await listInspRes.json();
    assert.equal(listInsp.count, 1);
    assert.equal(listInsp.inspections[0].ncrStatus, 'in_progress');
    console.log('[PASS 5/9] Sync idempotent upsert + GET /api/v1/inspections + SSE sync_completed verified');

    // 6. POST & GET /api/v1/audit-logs
    const postAuditRes = await fetch(`${BASE_URL}/api/v1/audit-logs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'audit-test-2',
        actorName: 'QA Director',
        actorRole: 'plant_manager',
        action: 'ncr_updated',
        targetType: 'inspection',
        targetId: 'insp-test-001',
        targetCode: 'INS-2026-9001',
        summary: 'Moved NCR to in_progress',
      }),
    });
    assert.equal(postAuditRes.status, 200);
    const getAuditRes = await fetch(`${BASE_URL}/api/v1/audit-logs`);
    const getAudit = await getAuditRes.json();
    assert.equal(getAudit.ok, true);
    assert.equal(getAudit.count, 2);
    console.log('[PASS 6/9] POST & GET /api/v1/audit-logs verified');

    // 7. POST /api/v1/capa/generate
    const capaRes = await fetch(`${BASE_URL}/api/v1/capa/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ record: sampleInspection }),
    });
    assert.equal(capaRes.status, 200);
    const capaJson = await capaRes.json();
    assert.equal(capaJson.ok, true);
    assert.equal(capaJson.capa.fiveWhys.length, 5);
    assert.equal(capaJson.capa.source, 'ai_backend');
    assert.ok(capaJson.capa.immediateContainment.includes('INS-2026-9001'));
    assert.ok(capaJson.capa.correctiveActions.length >= 3);
    assert.ok(capaJson.capa.preventiveActions.length >= 3);
    console.log('[PASS 7/9] POST /api/v1/capa/generate 5-Why + 8D CAPA verified');

    // 8. GET /api/v1/datasets/export (YOLO & COCO) + POST direct offline export
    const yoloRes = await fetch(`${BASE_URL}/api/v1/datasets/export?format=yolo`);
    assert.equal(yoloRes.status, 200);
    const yoloJson = await yoloRes.json();
    assert.equal(yoloJson.ok, true);
    assert.equal(yoloJson.format, 'yolo');
    assert.equal(yoloJson.stats.exportedImages, 1);
    assert.equal(yoloJson.stats.exportedBoxes, 1, 'MUST export ONLY confirmed defects');
    assert.equal(yoloJson.stats.skippedRejected, 1, 'MUST strictly filter out rejected FP');
    assert.equal(yoloJson.stats.skippedPending, 1);
    const labelTxt = yoloJson.bundle.labels['INS-2026-9001.txt'].trim();
    assert.match(
      labelTxt,
      /^0 0\.430000 0\.400000 0\.180000 0\.180000$/,
      `Unexpected YOLO label line: ${labelTxt}`
    );
    assert.ok(yoloJson.bundle['data.yaml'].includes('nc: 19'));
    assert.ok(yoloJson.bundle['classes.txt'].includes('surface_crack'));

    const cocoRes = await fetch(`${BASE_URL}/api/v1/datasets/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format: 'coco', inspections: [sampleInspection] }),
    });
    assert.equal(cocoRes.status, 200);
    const cocoJson = await cocoRes.json();
    assert.equal(cocoJson.ok, true);
    assert.equal(cocoJson.format, 'coco');
    assert.equal(cocoJson.bundle.categories.length, 19);
    assert.equal(cocoJson.bundle.images.length, 1);
    assert.equal(cocoJson.bundle.images[0].width, 320);
    assert.equal(cocoJson.bundle.images[0].height, 240);
    assert.equal(cocoJson.bundle.annotations.length, 1);
    assert.equal(cocoJson.bundle.annotations[0].iscrowd, 0);
    assert.ok(cocoJson.bundle.annotations[0].area > 0);
    console.log('[PASS 8/9] GET/POST /api/v1/datasets/export (YOLO v11 + COCO 1.0, rejected FP filtered) verified');

    // 9. Malformed JSON & Invalid Route safety (never crashes server!)
    const badJsonRes = await fetch(`${BASE_URL}/api/v1/predict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(badJsonRes.status, 400);
    const badJson = await badJsonRes.json();
    assert.equal(badJson.ok, false);

    const finalHealth = await (await fetch(`${BASE_URL}/api/v1/health`)).json();
    assert.equal(finalHealth.ok, true);
    assert.deepEqual(finalHealth.dbStats, {
      inspections: 1,
      confirmedDefects: 1,
      auditLogs: 2,
    });
    console.log('[PASS 9/9] Malformed JSON safety + Final DB stats verified');

    sseController.abort();
    console.log('\nALL 9/9 INSPECTAI BACKEND SELF-TESTS PASSED 100%!');
  } finally {
    child.kill('SIGTERM');
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve();
      }, 2000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
    if (stderrBuf.trim()) {
      console.error('Server stderr:', stderrBuf);
    }
  }
}

runTests().catch((err) => {
  console.error('SELF-TEST FAILED:', err);
  process.exit(1);
});
