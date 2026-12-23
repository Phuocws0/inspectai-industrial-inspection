/**
 * InspectAI v2.0 Zero-Bug Layer 1 — Runtime Zod Schemas & Safe Storage Parsers
 *
 * Guarantees that corrupted AsyncStorage/localStorage entries, NaN/out-of-bounds
 * bounding boxes, or malformed third-party AI inference JSON payloads can NEVER
 * crash the application or corrupt downstream analytics & dataset exports.
 */

import { z } from 'zod';
import { DEFAULT_BACKEND_URL } from '../lib/backendUrl';
import { DEFECT_CATEGORIES } from '../types/inspection';
import type {
  AiEngineConfig,
  AuditLogEntry,
  BatchInspectionSummary,
  BatchItemResult,
  BoundingBox,
  CapaReport,
  ChecklistItem,
  DetectedDefect,
  IndustrialAsset,
  InspectionRecord,
  SyncQueueItem,
} from '../types/inspection';

const MIN_BBOX_SIZE = 0.01;
const MAX_BBOX_ORIGIN = 1 - MIN_BBOX_SIZE;

function roundCoord(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

/**
 * Clamps any numeric input into the closed interval [0, 1].
 * Non-finite inputs (NaN, Infinity, -Infinity) safely resolve to 0.
 */
export function clamp01(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return roundCoord(value);
}

/**
 * Sanitizes an arbitrary/partial/dirty bounding box into a strictly valid
 * normalized [0..1] box satisfying:
 *   0 <= x < 1, 0 <= y < 1,
 *   width >= 0.01, height >= 0.01,
 *   x + width <= 1, y + height <= 1.
 */
export function sanitizeBoundingBox(
  bbox: Partial<BoundingBox> | null | undefined
): BoundingBox {
  const rawX = typeof bbox?.x === 'number' && Number.isFinite(bbox.x) ? bbox.x : 0;
  const rawY = typeof bbox?.y === 'number' && Number.isFinite(bbox.y) ? bbox.y : 0;
  const rawW =
    typeof bbox?.width === 'number' && Number.isFinite(bbox.width) ? bbox.width : 0.1;
  const rawH =
    typeof bbox?.height === 'number' && Number.isFinite(bbox.height)
      ? bbox.height
      : 0.1;

  const x = roundCoord(Math.min(Math.max(rawX, 0), MAX_BBOX_ORIGIN));
  const y = roundCoord(Math.min(Math.max(rawY, 0), MAX_BBOX_ORIGIN));

  const maxW = Math.max(MIN_BBOX_SIZE, roundCoord(1 - x));
  const maxH = Math.max(MIN_BBOX_SIZE, roundCoord(1 - y));

  const width = roundCoord(Math.min(Math.max(rawW, MIN_BBOX_SIZE), maxW));
  const height = roundCoord(Math.min(Math.max(rawH, MIN_BBOX_SIZE), maxH));

  return { x, y, width, height };
}

// ============================================================================
// Primitive Enum Schemas
// ============================================================================

export const DefectSeveritySchema = z.enum(['critical', 'major', 'minor']);

export const InspectionStatusSchema = z.enum(['pass', 'fail', 'review']);

export const DefectReviewStateSchema = z.enum([
  'pending',
  'confirmed',
  'rejected',
]);

export const NcrStatusSchema = z.enum([
  'open',
  'in_progress',
  'resolved',
  'verified',
]);

export const AiProviderModeSchema = z.enum([
  'edge_local',
  'custom_yolo',
  'gemini_vision',
  'openai_vision',
]);

export const DefectCategorySchema = z.enum(DEFECT_CATEGORIES);

export const AssetStatusSchema = z.enum(['healthy', 'warning', 'critical']);

export const InspectorShiftSchema = z.enum(['morning', 'afternoon', 'night']);

export const InspectionDispositionSchema = z.enum([
  'approve_lot',
  'quarantine_ncr',
  'rework_required',
]);

export const SyncQueueActionSchema = z.enum([
  'create_inspection',
  'update_ncr',
]);

export const SyncQueueStatusSchema = z.enum([
  'queued',
  'syncing',
  'synced',
  'failed',
]);

export const UnitSystemSchema = z.enum(['mm', 'in']);

export const UserRoleSchema = z.enum([
  'qc_inspector',
  'qa_lead',
  'plant_manager',
]);

export const AppLanguageSchema = z.enum(['en', 'vi']);

export const AuditActionSchema = z.enum([
  'site_created', 'site_updated', 'checklist_published', 'schedule_created', 'schedule_updated', 'schedule_failed', 'session_revoked',
  'workspace_initialized', 'password_changed', 'user_created', 'user_updated', 'asset_created', 'asset_updated', 'asset_deleted', 'task_created', 'task_start', 'task_cancel', 'task_approve', 'task_request_changes',
  'inspection_created',
  'defect_confirmed',
  'defect_rejected',
  'defect_manual_added',
  'defect_bbox_edited',
  'ncr_updated',
  'capa_generated',
  'sync_completed',
  'dataset_exported',
  'role_switched',
  'batch_completed',
]);

export const AuditTargetTypeSchema = z.enum([
  'inspection',
  'asset',
  'batch',
  'system',
]);

export const CapaSourceSchema = z.enum([
  'ai_backend',
  'cloud_llm',
  'iso_engine',
]);

export const AqlLevelSchema = z.enum(['0.65', '1.0', '2.5']);

export const BatchLotDecisionSchema = z.enum(['ACCEPT', 'REJECT']);

// ============================================================================
// Core Domain Schemas
// ============================================================================

export const BoundingBoxSchema: z.ZodType<BoundingBox> = z
  .object({
    x: z.number().finite().min(0).max(1),
    y: z.number().finite().min(0).max(1),
    width: z.number().finite().gt(0).max(1),
    height: z.number().finite().gt(0).max(1),
  })
  .refine((b) => b.x + b.width <= 1.0001 && b.y + b.height <= 1.0001, {
    message: 'Bounding box coordinates exceed normalized [0..1] bounds',
  });

export const DetectedDefectSchema: z.ZodType<DetectedDefect> = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  category: DefectCategorySchema,
  severity: DefectSeveritySchema,
  confidence: z.number().finite().min(0).max(1),
  bbox: BoundingBoxSchema,
  isoCode: z.string().min(1),
  rootCause: z.string(),
  recommendedAction: z.string(),
  reviewState: DefectReviewStateSchema,
  inspectorNote: z.string().optional(),
  isManual: z.boolean().optional(),
  source: z.enum(['trained_model', 'template_rule', 'manual']).optional(),
  evidenceId: z.string().optional(),
  localized: z.boolean().optional(),
  corrected: z.boolean().optional(),
  original: z.object({ category: DefectCategorySchema, bbox: BoundingBoxSchema.nullable(), confidence: z.number().min(0).max(1).nullable() }).optional(),
});

export const ChecklistItemSchema: z.ZodType<ChecklistItem> = z.object({
  id: z.string().min(1),
  code: z.string().min(1),
  title: z.string().min(1),
  standard: z.string(),
  required: z.boolean(),
  passed: z.boolean().optional(),
  note: z.string().optional(),
});

export const CapaReportSchema: z.ZodType<CapaReport> = z.object({
  generatedAt: z.string().min(1),
  fiveWhys: z.array(z.string().min(1)).min(1),
  rootCauseCategory: z.string().min(1),
  immediateContainment: z.string().min(1),
  correctiveActions: z.array(z.string().min(1)).min(1),
  preventiveActions: z.array(z.string().min(1)).min(1),
  targetDueDate: z.string().min(1),
  isoClause: z.string().min(1),
  source: CapaSourceSchema,
});

export const InspectionRecordSchema: z.ZodType<InspectionRecord> = z.object({
  evidenceVersion: z.literal(2).optional(),
  evidence: z.array(z.object({
    id: z.string().min(1), angle: z.string().min(1), imageUri: z.string(),
    width: z.number().int().positive(), height: z.number().int().positive(),
    modelVersion: z.string(), confidenceThreshold: z.number().min(0).max(1), inferenceMs: z.number().nonnegative(),
    surfaceProfile: z.enum(['steel', 'expanded']), sampleName: z.string().optional(),
    quality: z.object({ sharpness: z.number(), brightness: z.number(), clippedHighlights: z.number(), warnings: z.array(z.string()) }).optional(),
    qualityNote: z.string().optional(),
  })).min(1).max(4).optional(),
  serverSeq: z.number().int().optional(), evidenceOmitted: z.boolean().optional(), checklistVersion: z.number().int().optional(),
  assemblyTemplate: z.unknown().optional(),
  ownerId: z.string().optional(), taskId: z.string().optional(), taskRevision: z.number().int().optional(),
  serverRevision: z.number().int().optional(), approvalStatus: z.string().optional(),
  reviewedBy: z.string().optional(), reviewedAt: z.string().optional(), reviewNote: z.string().optional(),
  id: z.string().min(1),
  code: z.string().min(1),
  assetId: z.string().min(1),
  assetName: z.string().min(1),
  assetCode: z.string().min(1),
  plantId: z.string().min(1),
  plantName: z.string().min(1),
  lineName: z.string(),
  checklistId: z.string().min(1),
  checklistName: z.string(),
  inspectorName: z.string().min(1),
  shift: InspectorShiftSchema,
  createdAt: z.string().min(1),
  status: InspectionStatusSchema,
  disposition: InspectionDispositionSchema,
  ncrStatus: NcrStatusSchema.optional(),
  imageUri: z.string(),
  aiModelVersion: z.string(),
  aiProvider: AiProviderModeSchema,
  inferenceMs: z.number().finite().nonnegative(),
  confidenceThreshold: z.number().finite().min(0).max(1),
  overallConfidence: z.number().finite().min(0).max(1),
  defects: z.array(DetectedDefectSchema),
  checklistResults: z.array(ChecklistItemSchema),
  summaryNote: z.string(),
  synced: z.boolean(),
  syncedAt: z.string().optional(),
  signatureDataUri: z.string().optional(),
  signedByRole: UserRoleSchema.optional(),
  capaReport: CapaReportSchema.optional(),
  scaleMmWidth: z.number().finite().positive().optional(),
  batchLotCode: z.string().optional(),
  inspectionMode: z.enum(['surface', 'structure', 'assembly', 'electrical']).optional(),
});

export const IndustrialAssetSchema: z.ZodType<IndustrialAsset> = z.object({
  active: z.boolean().optional(), revision: z.number().int().optional(), imageUri: z.string().optional(),
  id: z.string().min(1),
  code: z.string().min(1),
  name: z.string().min(1),
  type: z.string(),
  plantId: z.string().min(1),
  lineName: z.string(),
  healthScore: z.number().finite().min(0).max(100),
  status: AssetStatusSchema,
  lastInspectedAt: z.string(),
  nextMaintenanceAt: z.string(),
  totalInspections: z.number().int().nonnegative(),
  openDefects: z.number().int().nonnegative(),
  serialNumber: z.string(),
  manufacturer: z.string(),
});

export const SyncQueueItemSchema: z.ZodType<SyncQueueItem> = z.object({
  id: z.string().min(1),
  inspectionId: z.string().min(1),
  inspectionCode: z.string().min(1),
  action: SyncQueueActionSchema,
  createdAt: z.string().min(1),
  status: SyncQueueStatusSchema,
  retryCount: z.number().int().nonnegative(),
  lastError: z.string().optional(),
});

export const AuditLogEntrySchema: z.ZodType<AuditLogEntry> = z.object({
  plantId: z.string().nullable().optional(), requestId: z.string().optional(),
  id: z.string().min(1),
  timestamp: z.string().min(1),
  actorName: z.string().min(1),
  actorRole: UserRoleSchema,
  action: AuditActionSchema,
  targetType: AuditTargetTypeSchema,
  targetId: z.string().min(1),
  targetCode: z.string().min(1),
  summary: z.string().min(1),
});

export const BatchItemResultSchema: z.ZodType<BatchItemResult> = z.object({
  id: z.string().min(1),
  fileName: z.string().min(1),
  imageUri: z.string(),
  specimenId: z.string().optional(),
  status: InspectionStatusSchema,
  defectCount: z.number().int().nonnegative(),
  maxSeverity: DefectSeveritySchema.optional(),
  overallConfidence: z.number().finite().min(0).max(1),
  inferenceMs: z.number().finite().nonnegative(),
  defects: z.array(DetectedDefectSchema),
});

export const BatchInspectionSummarySchema: z.ZodType<BatchInspectionSummary> =
  z.object({
    id: z.string().min(1),
    lotCode: z.string().min(1),
    assetId: z.string().min(1),
    assetName: z.string().min(1),
    aqlLevel: AqlLevelSchema,
    sampleSize: z.number().int().positive(),
    acceptLimit: z.number().int().nonnegative(),
    rejectLimit: z.number().int().positive(),
    passedCount: z.number().int().nonnegative(),
    failedCount: z.number().int().nonnegative(),
    lotDecision: BatchLotDecisionSchema,
    items: z.array(BatchItemResultSchema),
    createdAt: z.string().min(1),
  });

/**
 * Config schema with v2.0 defaults so stored v1.0 configs automatically
 * upgrade without throwing validation errors.
 */
export const AiEngineConfigSchema: z.ZodType<
  AiEngineConfig,
  z.ZodTypeDef,
  unknown
> = z.object({
  provider: AiProviderModeSchema.catch('edge_local'),
  modelName: z.string().min(1).catch('InspectNet-YOLOv8s-Edge-v2.4'),
  endpointUrl: z.string().catch('https://vision-api.inspectai.internal/v1/detect'),
  apiKey: z.string().catch(''),
  confidenceThreshold: z
    .number()
    .finite()
    .transform((n) => clamp01(n))
    .catch(0.72),
  iouThreshold: z
    .number()
    .finite()
    .transform((n) => clamp01(n))
    .catch(0.45),
  autoOverlayBoxes: z.boolean().catch(true),
  showConfidenceLabels: z.boolean().catch(true),
  offlineMode: z.boolean().catch(false),
  selectedPlantId: z.string().catch('all'),
  inspectorName: z.string().min(1).catch('Eng. Minh Nguyen'),
  unitSystem: UnitSystemSchema.catch('mm'),
  backendUrl: z.string().default(DEFAULT_BACKEND_URL),
  useLiveBackendSync: z.boolean().default(false),
  activeRole: UserRoleSchema.default('qa_lead'),
  language: AppLanguageSchema.default('en'),
  scaleMmWidth: z.number().finite().positive().default(120),
});

// ============================================================================
// External AI Inference Payload Validation & Auto-Sanitization
// ============================================================================

const RawAiDetectionSchema = z
  .object({
    id: z.string().min(1).optional(),
    label: z.string().min(1).catch('Detected Surface Anomaly'),
    category: DefectCategorySchema.catch('surface_crack'),
    severity: DefectSeveritySchema.catch('minor'),
    confidence: z
      .number()
      .transform((n) => clamp01(n))
      .catch(0.75),
    bbox: z
      .object({
        x: z.number().optional(),
        y: z.number().optional(),
        width: z.number().optional(),
        height: z.number().optional(),
      })
      .nullable()
      .optional()
      .transform((box) => sanitizeBoundingBox(box)),
    isoCode: z.string().min(1).optional(),
    iso_code: z.string().min(1).optional(),
    rootCause: z.string().optional(),
    root_cause: z.string().optional(),
    recommendedAction: z.string().optional(),
    recommended_action: z.string().optional(),
    reviewState: DefectReviewStateSchema.optional(),
    inspectorNote: z.string().optional(),
    isManual: z.boolean().optional(),
  })
  .transform((d, ctx) => ({
    id: d.id ?? `def-ai-${ctx.path.join('-') || '0'}`,
    label: d.label,
    category: d.category,
    severity: d.severity,
    confidence: d.confidence,
    bbox: d.bbox,
    isoCode: d.isoCode ?? d.iso_code ?? 'ISO-9001-AI',
    rootCause:
      d.rootCause ??
      d.root_cause ??
      'Optical discontinuity detected by AI vision pipeline.',
    recommendedAction:
      d.recommendedAction ??
      d.recommended_action ??
      'Perform human-in-the-loop visual verification and confirm disposition.',
    reviewState: d.reviewState ?? ('pending' as const),
    inspectorNote: d.inspectorNote,
    isManual: d.isManual,
  }));

export const AiInferenceResponseSchema = z
  .object({
    ok: z.boolean().optional(),
    provider: AiProviderModeSchema.optional(),
    providerUsed: AiProviderModeSchema.optional(),
    modelVersion: z.string().optional(),
    model_version: z.string().optional(),
    inferenceMs: z.number().finite().nonnegative().optional(),
    inference_ms: z.number().finite().nonnegative().optional(),
    overallConfidence: z
      .number()
      .transform((n) => clamp01(n))
      .optional(),
    qualitySummary: z.string().optional(),
    rawSummary: z.string().optional(),
    rawDiagnostics: z.string().optional(),
    detections: z.array(RawAiDetectionSchema).optional(),
    defects: z.array(RawAiDetectionSchema).optional(),
  })
  .transform((payload) => {
    const normalizedDefects: DetectedDefect[] =
      payload.detections ?? payload.defects ?? [];
    const avgConf =
      payload.overallConfidence ??
      (normalizedDefects.length > 0
        ? roundCoord(
            normalizedDefects.reduce((sum, item) => sum + item.confidence, 0) /
              normalizedDefects.length
          )
        : 0.95);

    return {
      ok: payload.ok ?? true,
      provider: payload.provider ?? payload.providerUsed,
      modelVersion: payload.modelVersion ?? payload.model_version,
      inferenceMs: payload.inferenceMs ?? payload.inference_ms,
      overallConfidence: avgConf,
      qualitySummary: payload.qualitySummary ?? payload.rawSummary,
      rawDiagnostics: payload.rawDiagnostics,
      defects: normalizedDefects,
    };
  });

export type ParsedAiInferenceResponse = z.infer<typeof AiInferenceResponseSchema>;

// ============================================================================
// Crash-Proof LocalStorage / AsyncStorage Hydration Helpers
// ============================================================================

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Safely parses a JSON-serialized array from AsyncStorage / localStorage.
 * - Returns `fallback` if raw is null/empty, invalid JSON, or not an array.
 * - Validates each item individually so one corrupted record never discards
 *   healthy records.
 * - Preserves intentional empty arrays (`"[]"`).
 */
export function safeParseStoredArray<T>(
  raw: string | null | undefined,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  fallback: T[]
): T[] {
  if (!raw || typeof raw !== 'string') {
    return fallback;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return fallback;
  }

  if (!Array.isArray(parsed)) {
    return fallback;
  }

  if (parsed.length === 0) {
    return [];
  }

  const validItems: T[] = [];
  for (const item of parsed) {
    const res = schema.safeParse(item);
    if (res.success) {
      validItems.push(res.data);
    }
  }

  return validItems.length > 0 ? validItems : fallback;
}

/**
 * Safely parses a JSON-serialized object from AsyncStorage / localStorage.
 * - Returns `fallback` if raw is null/empty or invalid JSON.
 * - If strict parse fails on a plain object (e.g., partial v1.0 config),
 *   merges onto `fallback` and re-validates via Zod before giving up.
 */
export function safeParseStoredObject<T>(
  raw: string | null | undefined,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  fallback: T
): T {
  if (!raw || typeof raw !== 'string') {
    return fallback;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return fallback;
  }

  const direct = schema.safeParse(parsed);
  if (direct.success) {
    return direct.data;
  }

  if (isPlainRecord(parsed) && isPlainRecord(fallback)) {
    const merged = { ...fallback, ...parsed };
    const hydrated = schema.safeParse(merged);
    if (hydrated.success) {
      return hydrated.data;
    }
  }

  return fallback;
}
