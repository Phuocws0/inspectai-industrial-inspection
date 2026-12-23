/**
 * Canonical Domain Types for InspectAI
 * Cross-Platform AI-Powered Industrial Inspection System (iOS / Android / Web)
 */

export type DefectSeverity = 'critical' | 'major' | 'minor';

export type InspectionStatus = 'pass' | 'fail' | 'review';

export type DefectReviewState = 'pending' | 'confirmed' | 'rejected';

export type NcrStatus = 'open' | 'in_progress' | 'resolved' | 'verified';

export type AiProviderMode =
  | 'edge_local'
  | 'custom_yolo'
  | 'gemini_vision'
  | 'openai_vision';

export const LEGACY_DEFECT_CATEGORIES = [
  'surface_crack', 'weld_porosity', 'solder_bridge', 'corrosion',
  'misalignment', 'coating_void', 'dimensional_burr',
] as const;

export const TRAINED_DEFECT_CATEGORIES = [
  'surface_inclusion', 'surface_patch', 'surface_pitting', 'rolled_in_scale', 'surface_scratch',
  'missing_component', 'extra_component', 'wrong_component', 'incorrect_assembly',
  'structural_damage', 'connector_damage', 'surface_contamination',
] as const;

export const DEFECT_CATEGORIES = [...LEGACY_DEFECT_CATEGORIES, ...TRAINED_DEFECT_CATEGORIES] as const;
export type DefectCategory = typeof DEFECT_CATEGORIES[number];
export type TrainedInspectionMode = 'surface' | 'structure' | 'assembly' | 'electrical';

export type PlantStatus = 'operational' | 'attention' | 'maintenance';

export type AssetStatus = 'healthy' | 'warning' | 'critical';

export type InspectorShift = 'morning' | 'afternoon' | 'night';

export type InspectionDisposition =
  | 'approve_lot'
  | 'quarantine_ncr'
  | 'rework_required';

export type SyncQueueAction = 'create_inspection' | 'update_ncr';

export type SyncQueueStatus = 'queued' | 'syncing' | 'synced' | 'failed';

export type UnitSystem = 'mm' | 'in';

export type UserRole = 'qc_inspector' | 'qa_lead' | 'plant_manager';

export type AppLanguage = 'en' | 'vi';

export type AuditAction =
  | 'site_created'
  | 'site_updated'
  | 'checklist_published'
  | 'schedule_created'
  | 'schedule_updated'
  | 'schedule_failed'
  | 'session_revoked'

  | 'workspace_initialized'
  | 'password_changed'
  | 'user_created'
  | 'user_updated'
  | 'asset_created'
  | 'asset_updated'
  | 'asset_deleted'
  | 'task_created'
  | 'task_start'
  | 'task_cancel'
  | 'task_approve'
  | 'task_request_changes'

  | 'inspection_created'
  | 'defect_confirmed'
  | 'defect_rejected'
  | 'defect_manual_added'
  | 'defect_bbox_edited'
  | 'ncr_updated'
  | 'capa_generated'
  | 'sync_completed'
  | 'dataset_exported'
  | 'role_switched'
  | 'batch_completed';

export type AuditTargetType = 'inspection' | 'asset' | 'batch' | 'system';

export type CapaSource = 'ai_backend' | 'cloud_llm' | 'iso_engine';

export type AqlLevel = '0.65' | '1.0' | '2.5';

export type BatchLotDecision = 'ACCEPT' | 'REJECT';

export interface AuditLogEntry {
  plantId?: string | null;
  requestId?: string;
  id: string;
  timestamp: string;
  actorName: string;
  actorRole: UserRole;
  action: AuditAction;
  targetType: AuditTargetType;
  targetId: string;
  targetCode: string;
  summary: string;
}

export interface CapaReport {
  generatedAt: string;
  fiveWhys: string[];
  rootCauseCategory: string;
  immediateContainment: string;
  correctiveActions: string[];
  preventiveActions: string[];
  targetDueDate: string;
  isoClause: string;
  source: CapaSource;
}

export interface BatchItemResult {
  id: string;
  fileName: string;
  imageUri: string;
  specimenId?: string;
  status: InspectionStatus;
  defectCount: number;
  maxSeverity?: DefectSeverity;
  overallConfidence: number;
  inferenceMs: number;
  defects: DetectedDefect[];
}

export interface BatchInspectionSummary {
  id: string;
  lotCode: string;
  assetId: string;
  assetName: string;
  aqlLevel: AqlLevel;
  sampleSize: number;
  acceptLimit: number;
  rejectLimit: number;
  passedCount: number;
  failedCount: number;
  lotDecision: BatchLotDecision;
  items: BatchItemResult[];
  createdAt: string;
}

export interface RolePermissions {
  canCreateInspection: boolean;
  canApproveNcr: boolean;
  canVerifyCloseNcr: boolean;
  canConfigureAi: boolean;
  canResetData: boolean;
  canExportDataset: boolean;
}

export interface StorageUsageStats {
  usedBytes: number;
  budgetBytes: number;
  percentUsed: number;
  itemCount: number;
}

/**
 * Normalized bounding box in [0..1] image coordinate space.
 * Origin (0, 0) is top-left of the source frame.
 */
export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DetectedDefect {
  id: string;
  label: string;
  category: DefectCategory;
  severity: DefectSeverity;
  /** Model confidence score normalized to [0..1] */
  confidence: number;
  bbox: BoundingBox;
  /** Applicable quality or defect code (e.g., ISO-5817-B, IPC-610-3.1, ASME-IX-UW51) */
  isoCode: string;
  rootCause: string;
  recommendedAction: string;
  reviewState: DefectReviewState;
  inspectorNote?: string;
  isManual?: boolean;
  source?: 'trained_model' | 'template_rule' | 'manual';
  evidenceId?: string;
  localized?: boolean;
  corrected?: boolean;
  original?: { category: DefectCategory; bbox: BoundingBox | null; confidence: number | null };
}

export interface ChecklistItem {
  id: string;
  code: string;
  title: string;
  standard: string;
  required: boolean;
  passed?: boolean;
  note?: string;
}

export interface ChecklistTemplate {
  code?: string;
  version?: number;
  revision?: number;
  active?: boolean;
  plantId?: string | null;
  id: string;
  name: string;
  standard: string;
  category: string;
  description: string;
  items: ChecklistItem[];
}

export interface PlantSite {
  active?: boolean;
  revision?: number;
  id: string;
  name: string;
  code: string;
  location: string;
  activeLines: number;
  status: PlantStatus;
}

export interface IndustrialAsset {
  active?: boolean;
  revision?: number;
  imageUri?: string;
  id: string;
  code: string;
  name: string;
  type: string;
  plantId: string;
  lineName: string;
  /** Composite asset health index 0..100 */
  healthScore: number;
  status: AssetStatus;
  lastInspectedAt: string;
  nextMaintenanceAt: string;
  totalInspections: number;
  openDefects: number;
  serialNumber: string;
  manufacturer: string;
}

export interface SpecimenSample {
  id: string;
  title: string;
  subtitle: string;
  assetType: string;
  assetId: string;
  checklistId: string;
  imageUri: string;
  width: number;
  height: number;
  expectedDefects: Omit<DetectedDefect, 'id' | 'reviewState'>[];
}

export interface ImageQuality {
  sharpness: number;
  brightness: number;
  clippedHighlights: number;
  warnings: string[];
}

export interface InspectionEvidence {
  id: string;
  angle: string;
  imageUri: string;
  width: number;
  height: number;
  modelVersion: string;
  confidenceThreshold: number;
  inferenceMs: number;
  surfaceProfile: 'steel' | 'expanded';
  sampleName?: string;
  quality?: ImageQuality;
  qualityNote?: string;
}

export interface InspectionRecord {
  evidenceVersion?: 2;
  evidence?: InspectionEvidence[];
  serverSeq?: number;
  evidenceOmitted?: boolean;
  checklistVersion?: number;
  assemblyTemplate?: unknown;
  ownerId?: string;
  taskId?: string;
  taskRevision?: number;
  serverRevision?: number;
  approvalStatus?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  reviewNote?: string;
  id: string;
  code: string;
  assetId: string;
  assetName: string;
  assetCode: string;
  plantId: string;
  plantName: string;
  lineName: string;
  checklistId: string;
  checklistName: string;
  inspectorName: string;
  shift: InspectorShift;
  createdAt: string;
  status: InspectionStatus;
  disposition: InspectionDisposition;
  ncrStatus?: NcrStatus;
  imageUri: string;
  aiModelVersion: string;
  aiProvider: AiProviderMode;
  inferenceMs: number;
  confidenceThreshold: number;
  overallConfidence: number;
  defects: DetectedDefect[];
  checklistResults: ChecklistItem[];
  summaryNote: string;
  synced: boolean;
  syncedAt?: string;
  /** Optional v2.0 digital signature SVG data URI */
  signatureDataUri?: string;
  /** Optional v2.0 RBAC role of the inspector/approver who signed */
  signedByRole?: UserRole;
  /** Optional v2.0 AI/ISO 5-Why & 8D CAPA report */
  capaReport?: CapaReport;
  /** Optional v2.0 calibrated horizontal frame width in millimeters for mm metrology */
  scaleMmWidth?: number;
  /** Optional v2.0 lot identifier when linked to a Batch AQL run */
  batchLotCode?: string;
  inspectionMode?: TrainedInspectionMode;
}

export interface SyncQueueItem {
  id: string;
  inspectionId: string;
  inspectionCode: string;
  action: SyncQueueAction;
  createdAt: string;
  status: SyncQueueStatus;
  retryCount: number;
  lastError?: string;
}

export interface AiEngineConfig {
  provider: AiProviderMode;
  modelName: string;
  endpointUrl: string;
  apiKey: string;
  confidenceThreshold: number;
  iouThreshold: number;
  autoOverlayBoxes: boolean;
  showConfidenceLabels: boolean;
  offlineMode: boolean;
  selectedPlantId: string;
  inspectorName: string;
  unitSystem: UnitSystem;
  /** v2.0 Live Node/FastAPI Vision & Sync Backend base URL */
  backendUrl: string;
  /** v2.0 Toggle live HTTP sync/CAPA against backendUrl */
  useLiveBackendSync: boolean;
  /** v2.0 Active RBAC persona */
  activeRole: UserRole;
  /** v2.0 Active UI language */
  language: AppLanguage;
  /** v2.0 Default optical field-of-view width in mm for defect dimension estimates */
  scaleMmWidth: number;
}

export interface AiInferenceResult {
  provider: AiProviderMode;
  modelVersion: string;
  inferenceMs: number;
  overallConfidence: number;
  defects: DetectedDefect[];
  recommendedStatus: InspectionStatus;
  recommendedDisposition: InspectionDisposition;
  rawSummary?: string;
}

export interface DashboardMetrics {
  totalInspections: number;
  passCount: number;
  failCount: number;
  reviewCount: number;
  passRate: number;
  openNcrCount: number;
  criticalDefectCount: number;
  avgInferenceMs: number;
  pendingSyncCount: number;
  fleetAvgHealth: number;
}
