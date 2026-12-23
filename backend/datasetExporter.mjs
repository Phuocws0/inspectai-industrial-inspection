/**
 * InspectAI v2.0 — Active Learning Dataset Exporter (YOLOv8/v11 & COCO 1.0)
 *
 * Strictly exports HITL-verified ground-truth annotations (`reviewState === 'confirmed'`,
 * ALWAYS excluding `reviewState === 'rejected'` false positives!).
 */

import { DEFECT_CATEGORIES as LEGACY_DEFECT_CATEGORIES, parseImageMetadata } from './cvAnalyzer.mjs';

export const DEFECT_CATEGORIES = [
  ...LEGACY_DEFECT_CATEGORIES,
  'surface_inclusion', 'surface_patch', 'surface_pitting', 'rolled_in_scale', 'surface_scratch',
  'missing_component', 'extra_component', 'wrong_component', 'incorrect_assembly',
  'structural_damage', 'connector_damage', 'surface_contamination',
];

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function sanitizeFileStem(code, fallbackIndex) {
  const cleaned = String(code || `inspection_${fallbackIndex + 1}`)
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_');
  return cleaned || `inspection_${fallbackIndex + 1}`;
}

/**
 * Resolves valid category index (0..6). Falls back cleanly to 0 (`surface_crack`) if unknown.
 */
function resolveClassIndex(category) {
  const idx = DEFECT_CATEGORIES.indexOf(category);
  return idx >= 0 ? idx : 0;
}

/**
 * Extracts strictly eligible HITL ground-truth defects from inspections.
 * NEVER includes `reviewState === 'rejected'`.
 * By default (`includePending = false`), exports strictly `reviewState === 'confirmed'`.
 */
function collectGroundTruthSamples(inspections = [], { includePending = false } = {}) {
  const samples = [];
  let totalDefectsScanned = 0;
  let skippedRejected = 0;
  let skippedPending = 0;
  let exportedBoxes = 0;

  const classDistribution = Object.fromEntries(
    DEFECT_CATEGORIES.map((cat) => [cat, 0])
  );

  for (let i = 0; i < inspections.length; i += 1) {
    const rec = inspections[i];
    if (!rec || typeof rec !== 'object') continue;
    const rawDefects = Array.isArray(rec.defects) ? rec.defects : [];

    const validDefects = [];
    for (const defect of rawDefects) {
      if (!defect || typeof defect !== 'object') continue;
      if (defect.source === 'template_rule') continue;
      totalDefectsScanned += 1;

      const state = defect.reviewState;
      if (state === 'rejected') {
        skippedRejected += 1;
        continue;
      }
      if (state !== 'confirmed' && !includePending) {
        skippedPending += 1;
        continue;
      }

      const rawBox = defect.bbox || {};
      const x = clamp01(Number(rawBox.x ?? 0));
      const y = clamp01(Number(rawBox.y ?? 0));
      const width = clamp01(Math.min(Number(rawBox.width ?? 0.1), 1 - x));
      const height = clamp01(Math.min(Number(rawBox.height ?? 0.1), 1 - y));
      if (width <= 0 || height <= 0) continue;

      const classId = resolveClassIndex(defect.category);
      const className = DEFECT_CATEGORIES[classId];
      classDistribution[className] += 1;
      exportedBoxes += 1;

      validDefects.push({
        id: defect.id || `def-${i}-${validDefects.length}`,
        classId,
        className,
        label: defect.label || className,
        severity: defect.severity || 'major',
        confidence: clamp01(Number(defect.confidence ?? 0.9)),
        isoCode: defect.isoCode || 'ISO-9001',
        reviewState: state || 'confirmed',
        isManual: Boolean(defect.isManual),
        bbox: { x, y, width, height },
      });
    }

    if (validDefects.length > 0) {
      // Infer image dimensions from imageUri if available, else canonical 800x540
      let width = Number(rec.imageWidth) || 800;
      let height = Number(rec.imageHeight) || 540;
      if (typeof rec.imageUri === 'string' && rec.imageUri.length > 16) {
        const meta = parseImageMetadata(rec.imageUri);
        if (meta.dimensionsParsed && meta.width > 0 && meta.height > 0) {
          width = meta.width;
          height = meta.height;
        }
      }

      const stem = sanitizeFileStem(rec.code || rec.id, i);
      samples.push({
        inspectionId: rec.id || stem,
        inspectionCode: rec.code || stem,
        fileStem: stem,
        assetCode: rec.assetCode || 'UNKNOWN',
        plantName: rec.plantName || 'Unknown Plant',
        createdAt: rec.createdAt || new Date().toISOString(),
        width,
        height,
        defects: validDefects,
      });
    }
  }

  return {
    samples,
    stats: {
      totalInspectionsScanned: inspections.length,
      totalDefectsScanned,
      exportedImages: samples.length,
      exportedBoxes,
      skippedRejected,
      skippedPending,
      includePending: Boolean(includePending),
      classCount: DEFECT_CATEGORIES.length,
      classDistribution,
    },
  };
}

/**
 * Generates standard YOLOv8 / YOLOv11 training bundle:
 *  - `classes.txt`
 *  - `data.yaml`
 *  - `labels/<inspection_code>.txt` with strict `class_id cx cy w h` (6 decimal places, clamped to [0, 1])
 */
export function buildYoloExport(inspections = [], options = {}) {
  const { samples, stats } = collectGroundTruthSamples(inspections, options);
  const classesTxt = `${DEFECT_CATEGORIES.join('\n')}\n`;

  const yamlLines = [
    '# InspectAI v2.0 — Active Learning YOLOv8/v11 Dataset Config',
    `# Generated: ${new Date().toISOString()}`,
    `# Verified HITL Images: ${stats.exportedImages} | Ground-Truth Boxes: ${stats.exportedBoxes} | Rejected Filtered Out: ${stats.skippedRejected}`,
    'path: ./inspectai_active_learning_dataset',
    'train: images/train',
    'val: images/val',
    'test: images/test',
    '',
    `nc: ${DEFECT_CATEGORIES.length}`,
    'names:',
    ...DEFECT_CATEGORIES.map((name, idx) => `  ${idx}: ${name}`),
    '',
  ];
  const dataYaml = yamlLines.join('\n');

  const labelFiles = {};
  const manifestImages = [];

  for (const sample of samples) {
    const lines = sample.defects.map((d) => {
      const cx = clamp01(d.bbox.x + d.bbox.width / 2);
      const cy = clamp01(d.bbox.y + d.bbox.height / 2);
      const w = clamp01(d.bbox.width);
      const h = clamp01(d.bbox.height);
      return `${d.classId} ${cx.toFixed(6)} ${cy.toFixed(6)} ${w.toFixed(6)} ${h.toFixed(6)}`;
    });

    const labelFilename = `${sample.fileStem}.txt`;
    labelFiles[labelFilename] = `${lines.join('\n')}\n`;
    manifestImages.push({
      inspectionId: sample.inspectionId,
      inspectionCode: sample.inspectionCode,
      imageFile: `images/train/${sample.fileStem}.jpg`,
      labelFile: `labels/train/${labelFilename}`,
      width: sample.width,
      height: sample.height,
      annotationCount: lines.length,
    });
  }

  // Combined downloadable text bundle cleanly structured with section markers
  const bundleSections = [
    '=== FILE: classes.txt ===',
    classesTxt.trimEnd(),
    '',
    '=== FILE: data.yaml ===',
    dataYaml.trimEnd(),
    '',
  ];

  for (const [labelName, labelContent] of Object.entries(labelFiles)) {
    bundleSections.push(`=== FILE: labels/${labelName} ===`);
    bundleSections.push(labelContent.trimEnd());
    bundleSections.push('');
  }

  const combinedText = `${bundleSections.join('\n')}\n`;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

  return {
    format: 'yolo',
    filename: `inspectai-yolo-v11-dataset-${stamp}.txt`,
    mimeType: 'text/plain; charset=utf-8',
    stats,
    content: combinedText,
    bundle: {
      'classes.txt': classesTxt,
      'data.yaml': dataYaml,
      labels: labelFiles,
      manifest: manifestImages,
    },
  };
}

/**
 * Generates strict COCO 1.0 JSON object detection dataset.
 * Uses pixel-space `[x_px, y_px, w_px, h_px]`, `area`, `iscrowd: 0`, and `score`.
 */
export function buildCocoExport(inspections = [], options = {}) {
  const { samples, stats } = collectGroundTruthSamples(inspections, options);
  const now = new Date();

  const categories = DEFECT_CATEGORIES.map((name, idx) => ({
    id: idx + 1,
    name,
    supercategory: 'industrial_defect',
  }));

  const images = [];
  const annotations = [];
  let annotationId = 1;

  for (let i = 0; i < samples.length; i += 1) {
    const sample = samples[i];
    const imageId = i + 1;

    images.push({
      id: imageId,
      license: 1,
      file_name: `${sample.fileStem}.jpg`,
      width: sample.width,
      height: sample.height,
      date_captured: sample.createdAt,
      inspection_id: sample.inspectionId,
      inspection_code: sample.inspectionCode,
      asset_code: sample.assetCode,
    });

    for (const d of sample.defects) {
      const xPx = round2(clamp01(d.bbox.x) * sample.width);
      const yPx = round2(clamp01(d.bbox.y) * sample.height);
      const wPx = round2(clamp01(d.bbox.width) * sample.width);
      const hPx = round2(clamp01(d.bbox.height) * sample.height);
      const area = round2(wPx * hPx);

      annotations.push({
        id: annotationId,
        image_id: imageId,
        category_id: d.classId + 1,
        bbox: [xPx, yPx, wPx, hPx],
        area,
        segmentation: [],
        iscrowd: 0,
        score: Number(d.confidence.toFixed(4)),
        attributes: {
          defect_id: d.id,
          label: d.label,
          severity: d.severity,
          iso_code: d.isoCode,
          review_state: d.reviewState,
          is_manual: d.isManual,
        },
      });
      annotationId += 1;
    }
  }

  const cocoDocument = {
    info: {
      description: 'InspectAI v2.0 Active Learning Verified Industrial Defect Dataset',
      url: 'https://inspectai.local/datasets',
      version: '2.0.0',
      year: now.getUTCFullYear(),
      contributor: 'InspectAI HITL QA Inspectors',
      date_created: now.toISOString(),
    },
    licenses: [
      {
        id: 1,
        name: 'InspectAI Enterprise Internal Training License',
        url: 'https://inspectai.local/license',
      },
    ],
    categories,
    images,
    annotations,
  };

  const stamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);

  return {
    format: 'coco',
    filename: `inspectai-coco-1.0-dataset-${stamp}.json`,
    mimeType: 'application/json; charset=utf-8',
    stats,
    content: JSON.stringify(cocoDocument, null, 2),
    bundle: cocoDocument,
  };
}

/**
 * Unified Active Learning export entrypoint.
 */
export function exportActiveLearningDataset({
  inspections = [],
  format = 'yolo',
  includePending = false,
} = {}) {
  const normalizedFormat = String(format || 'yolo').trim().toLowerCase();
  if (normalizedFormat === 'coco') {
    return buildCocoExport(inspections, { includePending });
  }
  if (normalizedFormat === 'yolo') {
    return buildYoloExport(inspections, { includePending });
  }
  throw new Error(`Unsupported dataset export format "${format}". Expected "yolo" or "coco".`);
}
