import { authenticatedFetch } from './workspaceApi';
/**
 * InspectAI Active Learning Dataset Exporter (v2.0)
 *
 * Converts Human-in-the-Loop (HITL) CONFIRMED defects (strictly excluding rejected
 * false positives) into production-grade YOLOv8/v11 and COCO 1.0 training datasets
 * for continuous closed-loop model retraining.
 */

import { Platform, Share } from 'react-native';
import { DEFECT_CATEGORIES } from '../types/inspection';
import type {
  AiEngineConfig,
  BoundingBox,
  DefectCategory,
  DetectedDefect,
  InspectionRecord,
} from '../types/inspection';

export type ActiveLearningFormat = 'yolo' | 'coco';

export const ACTIVE_LEARNING_CLASSES: readonly DefectCategory[] = DEFECT_CATEGORIES;

const CLASS_INDEX_MAP = Object.fromEntries(DEFECT_CATEGORIES.map((category, index) => [category, index])) as Record<DefectCategory, number>;

export interface DatasetBuildOptions {
  /** Include pending unreviewed detections in addition to confirmed ones (default false — strict HITL ground truth) */
  includePending?: boolean;
  /** Assumed pixel width for COCO pixel coordinates when specimen dimensions are unavailable (default 800) */
  defaultWidth?: number;
  /** Assumed pixel height for COCO pixel coordinates when specimen dimensions are unavailable (default 540) */
  defaultHeight?: number;
}

export interface DatasetBuildStats {
  totalInspectionsScanned: number;
  exportedImages: number;
  exportedBoxes: number;
  skippedRejected: number;
  skippedPending: number;
  classCounts: Record<DefectCategory, number>;
}

export interface YoloDatasetFile {
  path: string;
  content: string;
}

export interface YoloDatasetBundle {
  stats: DatasetBuildStats;
  files: YoloDatasetFile[];
  classesText: string;
  yaml: string;
  combinedText: string;
}

export interface CocoInfo {
  description: string;
  version: string;
  year: number;
  contributor: string;
  date_created: string;
}

export interface CocoCategory {
  id: number;
  name: string;
  supercategory: string;
}

export interface CocoImage {
  id: number;
  file_name: string;
  width: number;
  height: number;
  inspection_code: string;
  asset_code: string;
  date_captured: string;
}

export interface CocoAnnotation {
  id: number;
  image_id: number;
  category_id: number;
  bbox: [number, number, number, number];
  area: number;
  iscrowd: 0;
  score: number;
  severity: string;
  iso_code: string;
}

export interface CocoDatasetObject {
  info: CocoInfo;
  licenses: Array<{ id: number; name: string; url: string }>;
  categories: CocoCategory[];
  images: CocoImage[];
  annotations: CocoAnnotation[];
}

export interface ActiveLearningExportResult {
  ok: boolean;
  message: string;
  exportedBoxes: number;
  exportedImages: number;
  source?: 'backend' | 'local';
}

interface WebDownloadRuntimeLike {
  document?: {
    createElement: (tag: string) => {
      href: string;
      download: string;
      style: { display: string };
      click: () => void;
    };
    body?: {
      appendChild: (node: unknown) => void;
      removeChild: (node: unknown) => void;
    };
  };
  URL?: {
    createObjectURL: (blob: Blob) => string;
    revokeObjectURL: (url: string) => void;
  };
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function sanitizeNormalizedBox(bbox: BoundingBox): {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
} {
  const x = clamp01(bbox.x);
  const y = clamp01(bbox.y);
  const w = Math.max(0.001, Math.min(1 - x, clamp01(bbox.width)));
  const h = Math.max(0.001, Math.min(1 - y, clamp01(bbox.height)));
  const cx = clamp01(x + w / 2);
  const cy = clamp01(y + h / 2);
  return { x, y, w, h, cx, cy };
}

function sanitizeCodeForFilename(code: string): string {
  return (code || 'specimen').replace(/[^a-zA-Z0-9_-]/g, '_');
}

function initClassCounts(): Record<DefectCategory, number> {
  return Object.fromEntries(DEFECT_CATEGORIES.map((category) => [category, 0])) as Record<DefectCategory, number>;
}

function filterEligibleDefects(
  defects: DetectedDefect[],
  includePending: boolean
): { eligible: DetectedDefect[]; rejectedCount: number; pendingCount: number } {
  const eligible: DetectedDefect[] = [];
  let rejectedCount = 0;
  let pendingCount = 0;

  for (const defect of defects) {
    // Image-level template violations are not object localization annotations.
    if (defect.source === 'template_rule') continue;
    if (defect.reviewState === 'rejected') {
      rejectedCount += 1;
      continue;
    }
    if (defect.reviewState === 'pending' && !includePending) {
      pendingCount += 1;
      continue;
    }
    eligible.push(defect);
  }

  return { eligible, rejectedCount, pendingCount };
}

/**
 * Converts all confirmed (and strictly non-rejected) HITL defects into a standard
 * Ultralytics YOLOv8/v11 dataset bundle (`classes.txt`, `data.yaml`, and per-image
 * `labels/<code>.txt` annotations formatted as `class_id cx cy w h` clamped to [0, 1]).
 */
export function buildYoloDatasetBundle(
  inspections: InspectionRecord[],
  opts?: DatasetBuildOptions
): YoloDatasetBundle {
  const includePending = opts?.includePending ?? false;
  const classCounts = initClassCounts();

  const classesText = ACTIVE_LEARNING_CLASSES.join('\n') + '\n';
  const yamlLines = [
    '# InspectAI Active Learning Dataset (YOLOv8 / YOLOv11)',
    `# Generated: ${new Date().toISOString()}`,
    'path: ./inspectai_dataset',
    'train: images/train',
    'val: images/val',
    `nc: ${ACTIVE_LEARNING_CLASSES.length}`,
    'names:',
    ...ACTIVE_LEARNING_CLASSES.map((name, idx) => `  ${idx}: ${name}`),
  ];
  const yaml = yamlLines.join('\n') + '\n';

  const files: YoloDatasetFile[] = [
    { path: 'classes.txt', content: classesText },
    { path: 'data.yaml', content: yaml },
  ];

  let exportedImages = 0;
  let exportedBoxes = 0;
  let skippedRejected = 0;
  let skippedPending = 0;

  for (const record of inspections) {
    if (record.evidenceVersion === 2) continue; // Use the QA-approved evidence exporter.
    const { eligible, rejectedCount, pendingCount } = filterEligibleDefects(
      record.defects ?? [],
      includePending
    );
    skippedRejected += rejectedCount;
    skippedPending += pendingCount;

    if (eligible.length === 0) continue;

    exportedImages += 1;
    const lines: string[] = [];

    for (const defect of eligible) {
      const classId = CLASS_INDEX_MAP[defect.category] ?? 0;
      const box = sanitizeNormalizedBox(defect.bbox);
      lines.push(
        `${classId} ${box.cx.toFixed(6)} ${box.cy.toFixed(6)} ${box.w.toFixed(6)} ${box.h.toFixed(6)}`
      );
      classCounts[defect.category] = (classCounts[defect.category] ?? 0) + 1;
      exportedBoxes += 1;
    }

    const safeCode = sanitizeCodeForFilename(record.code || record.id);
    files.push({
      path: `labels/${safeCode}.txt`,
      content: lines.join('\n') + '\n',
    });
  }

  const stats: DatasetBuildStats = {
    totalInspectionsScanned: inspections.length,
    exportedImages,
    exportedBoxes,
    skippedRejected,
    skippedPending,
    classCounts,
  };

  const combinedSections: string[] = [
    '====================================================================',
    'InspectAI Active Learning Export — Ultralytics YOLOv8 / YOLOv11',
    `Images: ${exportedImages} | Confirmed Boxes: ${exportedBoxes} | Excluded FP (Rejected): ${skippedRejected}`,
    '====================================================================',
    '',
    ...files.map((file) => `--- FILE: ${file.path} ---\n${file.content}`),
  ];

  return {
    stats,
    files,
    classesText,
    yaml,
    combinedText: combinedSections.join('\n'),
  };
}

/**
 * Builds the typed COCO 1.0 object structure from confirmed HITL detections.
 */
export function buildCocoDatasetObject(
  inspections: InspectionRecord[],
  opts?: DatasetBuildOptions
): { dataset: CocoDatasetObject; stats: DatasetBuildStats } {
  const includePending = opts?.includePending ?? false;
  const defaultW = Math.max(64, opts?.defaultWidth ?? 800);
  const defaultH = Math.max(64, opts?.defaultHeight ?? 540);
  const classCounts = initClassCounts();

  const now = new Date();
  const categories: CocoCategory[] = ACTIVE_LEARNING_CLASSES.map((name, idx) => ({
    id: idx + 1,
    name,
    supercategory: 'industrial_defect',
  }));

  const images: CocoImage[] = [];
  const annotations: CocoAnnotation[] = [];

  let nextImageId = 1;
  let nextAnnId = 1;
  let skippedRejected = 0;
  let skippedPending = 0;

  for (const record of inspections) {
    if (record.evidenceVersion === 2) continue; // Use the QA-approved evidence exporter.
    const { eligible, rejectedCount, pendingCount } = filterEligibleDefects(
      record.defects ?? [],
      includePending
    );
    skippedRejected += rejectedCount;
    skippedPending += pendingCount;

    if (eligible.length === 0) continue;

    const imageId = nextImageId;
    nextImageId += 1;
    const safeCode = sanitizeCodeForFilename(record.code || record.id);

    images.push({
      id: imageId,
      file_name: `${safeCode}.png`,
      width: defaultW,
      height: defaultH,
      inspection_code: record.code,
      asset_code: record.assetCode,
      date_captured: record.createdAt,
    });

    for (const defect of eligible) {
      const categoryId = (CLASS_INDEX_MAP[defect.category] ?? 0) + 1;
      const box = sanitizeNormalizedBox(defect.bbox);
      const xPx = Math.round(box.x * defaultW * 100) / 100;
      const yPx = Math.round(box.y * defaultH * 100) / 100;
      const wPx = Math.round(box.w * defaultW * 100) / 100;
      const hPx = Math.round(box.h * defaultH * 100) / 100;
      const area = Math.round(wPx * hPx * 100) / 100;

      annotations.push({
        id: nextAnnId,
        image_id: imageId,
        category_id: categoryId,
        bbox: [xPx, yPx, wPx, hPx],
        area,
        iscrowd: 0,
        score: Math.round(clamp01(defect.confidence) * 1000) / 1000,
        severity: defect.severity,
        iso_code: defect.isoCode,
      });
      nextAnnId += 1;
      classCounts[defect.category] = (classCounts[defect.category] ?? 0) + 1;
    }
  }

  const dataset: CocoDatasetObject = {
    info: {
      description: 'InspectAI Human-in-the-Loop Verified Industrial Defect Dataset',
      version: '2.0.0',
      year: now.getFullYear(),
      contributor: 'InspectAI Quality Assurance Platform',
      date_created: now.toISOString(),
    },
    licenses: [
      {
        id: 1,
        name: 'Internal Industrial QA Dataset License',
        url: '',
      },
    ],
    categories,
    images,
    annotations,
  };

  const stats: DatasetBuildStats = {
    totalInspectionsScanned: inspections.length,
    exportedImages: images.length,
    exportedBoxes: annotations.length,
    skippedRejected,
    skippedPending,
    classCounts,
  };

  return { dataset, stats };
}

/**
 * Converts confirmed HITL defects into a strict, formatted COCO 1.0 JSON string.
 */
export function buildCocoDatasetJson(
  inspections: InspectionRecord[],
  opts?: DatasetBuildOptions
): string {
  const { dataset } = buildCocoDatasetObject(inspections, opts);
  return JSON.stringify(dataset, null, 2);
}

async function tryBackendDatasetExport(
  inspections: InspectionRecord[],
  format: ActiveLearningFormat,
  config?: AiEngineConfig
): Promise<{ content: string; filename: string; exportedBoxes: number; exportedImages: number } | null> {
  if (!config?.useLiveBackendSync || !config.backendUrl?.trim()) {
    return null;
  }

  const base = config.backendUrl.trim().replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await authenticatedFetch(`${base}/api/v1/datasets/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ format, inspections }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      ok?: boolean;
      content?: string;
      filename?: string;
      stats?: { exportedBoxes?: number; exportedImages?: number };
    };
    if (!data.ok || typeof data.content !== 'string') return null;
    return {
      content: data.content,
      filename:
        data.filename ||
        (format === 'yolo' ? 'inspectai_yolov11_dataset.txt' : 'inspectai_coco_annotations.json'),
      exportedBoxes: data.stats?.exportedBoxes ?? 0,
      exportedImages: data.stats?.exportedImages ?? 0,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Exports verified Active Learning training data (YOLOv8/v11 or COCO 1.0) across Web and Mobile.
 */
export async function exportActiveLearningDataset(
  inspections: InspectionRecord[],
  format: ActiveLearningFormat,
  config?: AiEngineConfig
): Promise<ActiveLearningExportResult> {
  try {
    let content: string;
    let filename: string;
    let exportedBoxes: number;
    let exportedImages: number;
    let source: 'backend' | 'local' = 'local';

    const backendResult = await tryBackendDatasetExport(inspections, format, config);
    if (backendResult && backendResult.exportedBoxes > 0) {
      content = backendResult.content;
      filename = backendResult.filename;
      exportedBoxes = backendResult.exportedBoxes;
      exportedImages = backendResult.exportedImages;
      source = 'backend';
    } else if (format === 'yolo') {
      const bundle = buildYoloDatasetBundle(inspections);
      content = bundle.combinedText;
      filename = `inspectai_yolov11_dataset_${new Date().toISOString().slice(0, 10)}.txt`;
      exportedBoxes = bundle.stats.exportedBoxes;
      exportedImages = bundle.stats.exportedImages;
    } else {
      const { dataset, stats } = buildCocoDatasetObject(inspections);
      content = JSON.stringify(dataset, null, 2);
      filename = `inspectai_coco_dataset_${new Date().toISOString().slice(0, 10)}.json`;
      exportedBoxes = stats.exportedBoxes;
      exportedImages = stats.exportedImages;
    }

    if (exportedBoxes === 0) {
      return {
        ok: false,
        message:
          'No confirmed HITL defects found to export. Confirm at least one defect in AI Studio or Reports first.',
        exportedBoxes: 0,
        exportedImages: 0,
        source,
      };
    }

    const mimeType =
      format === 'coco' ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8';

    const webRt = globalThis as unknown as WebDownloadRuntimeLike;
    if (Platform.OS === 'web' && webRt.document && webRt.URL) {
      const blob = new Blob([content], { type: mimeType });
      const url = webRt.URL.createObjectURL(blob);
      const anchor = webRt.document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      anchor.style.display = 'none';
      webRt.document.body?.appendChild(anchor);
      anchor.click();
      webRt.document.body?.removeChild(anchor);
      setTimeout(() => {
        webRt.URL?.revokeObjectURL(url);
      }, 1500);

      return {
        ok: true,
        message: `Exported ${format.toUpperCase()} dataset (${exportedBoxes} confirmed boxes across ${exportedImages} images) -> ${filename}`,
        exportedBoxes,
        exportedImages,
        source,
      };
    }

    await Share.share({
      title: `InspectAI ${format.toUpperCase()} Training Dataset`,
      message: content.length > 180_000 ? content.slice(0, 180_000) + '\n... [truncated]' : content,
    });

    return {
      ok: true,
      message: `Shared ${format.toUpperCase()} dataset (${exportedBoxes} confirmed boxes across ${exportedImages} images).`,
      exportedBoxes,
      exportedImages,
      source,
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Unexpected dataset export failure';
    return {
      ok: false,
      message: `Failed to export ${format.toUpperCase()} dataset: ${detail}`,
      exportedBoxes: 0,
      exportedImages: 0,
    };
  }
}
