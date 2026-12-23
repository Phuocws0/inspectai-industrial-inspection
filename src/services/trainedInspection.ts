import { authenticatedFetch } from './workspaceApi';
import { Image } from 'react-native';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { z } from 'zod';
import { DEFECT_CATEGORIES, type ImageQuality, type TrainedInspectionMode } from '../types/inspection';
import { sanitizeBoundingBox } from '../schemas/inspectionSchemas';

export type SurfaceProfile = 'steel' | 'expanded';

const ModeSchema = z.enum(['surface', 'structure', 'assembly', 'electrical']);
const RegionSchema = z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() });
export const ComponentClasses = ['long_lag_screw', 'lag_screw', 'wood_screw', 'short_wood_screw', 'shiny_screw', 'black_screw', 'nut_type_7', 'bolt', 'large_nut', 'nut_type_10', 'nut_type_11', 'machine_screw', 'short_machine_screw'] as const;
const ReferencePositionSchema = z.object({ component: z.enum(ComponentClasses), region: RegionSchema });
export const TemplateSchema = z.object({
  name: z.string().trim().min(1).max(100),
  rules: z.array(z.object({ component: z.enum(ComponentClasses), count: z.number().int().min(0).max(100), region: RegionSchema.nullable() })).min(1).max(30),
  reject_unlisted: z.boolean(),
  reference_positions: z.array(ReferencePositionSchema).max(100).optional(),
});
export type AssemblyTemplate = z.infer<typeof TemplateSchema>;
export type ComponentRule = AssemblyTemplate['rules'][number];

const FindingSchema = z.object({
  className: z.enum(DEFECT_CATEGORIES), label: z.string(), source: z.enum(['trained_model', 'template_rule']),
  confidence: z.number().min(0).max(1).nullable(), bbox: RegionSchema.nullable(),
  severity: z.enum(['critical', 'major', 'minor']), detail: z.string(),
});
const ResponseSchema = z.object({
  ok: z.literal(true), mode: ModeSchema, modelVersion: z.string(), domain: z.string(),
  imageWidth: z.number().positive(), imageHeight: z.number().positive(), inferenceMs: z.number().nonnegative(),
  findings: z.array(FindingSchema),
  components: z.array(z.object({ className: z.string(), confidence: z.number(), bbox: RegionSchema })),
  checks: z.array(z.object({ component: z.string(), expected: z.number(), observed: z.number(), passed: z.boolean(), region: RegionSchema.nullable() })),
  recommendedStatus: z.enum(['review', 'no_findings']),
  quality: z.object({sharpness:z.number(),brightness:z.number(),clippedHighlights:z.number(),warnings:z.array(z.string())}).optional(),
  category: z.string().optional(),
  label: z.string().optional(),
  anomalyScore: z.number().optional(),
  threshold: z.number().optional(),
  thresholdCalibrated: z.number().optional(),
  thresholdMultiplier: z.number().optional(),
  isAnomaly: z.boolean().optional(),
  heatmapOverlayUri: z.string().optional(),
});
export type TrainedResult = z.infer<typeof ResponseSchema>;
export type TrainedFinding = z.infer<typeof FindingSchema>;

const PatchCoreCategorySchema = z.object({
  category: z.string(),
  label: z.string(),
  dataset: z.string(),
  domain: z.enum(['electrical', 'structure']),
  defectClass: z.enum(DEFECT_CATEGORIES),
  ready: z.boolean(),
  thresholdCalibrated: z.number(),
  imageAuroc: z.number().nullable(),
  imageAp: z.number().nullable(),
  pixelAuroc: z.number().nullable(),
  calibratedTpr: z.number().nullable(),
  calibratedFpr: z.number().nullable(),
  oracleF1: z.number().nullable(),
  bankSize: z.number().nullable(),
  samplesCount: z.number(),
});
export type PatchCoreCategory = z.infer<typeof PatchCoreCategorySchema>;

const PatchCoreCategoriesResponseSchema = z.object({ ok: z.literal(true), categories: z.array(PatchCoreCategorySchema) });
const PatchCoreSamplesSchema = z.object({
  samples: z.array(z.object({ name: z.string(), path: z.string(), kind: z.enum(['good', 'anomaly']) })),
});
export type PatchCoreSample = z.infer<typeof PatchCoreSamplesSchema>['samples'][number];

const ModelsSchema = z.object({ models: z.array(z.object({ mode: ModeSchema, ready: z.boolean(), domain: z.string(), classes: z.array(z.string()), metrics: z.object({ precision: z.number(), recall: z.number(), map50: z.number(), map50_95: z.number(), experimental: z.boolean().optional(), evaluation_scope: z.string().optional() }).nullable() })) });
export type TrainedModel = z.infer<typeof ModelsSchema>['models'][number];
const SamplesSchema = z.object({ samples: z.array(z.object({ name: z.string(), path: z.string(), referenceCounts: z.record(z.number().int().nonnegative()).optional(), referencePositions: z.array(ReferencePositionSchema).optional() })) });
export type TrainedSample = z.infer<typeof SamplesSchema>['samples'][number];

function endpoint(base: string, path: string): string {
  const trimmed = base.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(trimmed)) throw new Error('Configure a valid FastAPI backend URL in Settings.');
  return `${trimmed}${path}`;
}

async function requestJson(base: string, path: string, init?: RequestInit) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45_000);
  try {
    const response = await authenticatedFetch(endpoint(base, path), { ...init, signal: controller.signal, headers: { 'Content-Type': 'application/json', ...init?.headers } });
    const payload = await response.json();
    if (!response.ok) throw new Error(typeof payload.detail === 'string' ? payload.detail : `Backend returned HTTP ${response.status}`);
    return payload;
  } finally {
    clearTimeout(timer);
  }
}

export async function loadTrainedModels(base: string, surfaceProfile: SurfaceProfile = 'steel'): Promise<TrainedModel[]> {
  return ModelsSchema.parse(await requestJson(base, `/api/v1/trained/models?surface_profile=${surfaceProfile}`)).models;
}

export async function loadTrainedSamples(base: string, mode: TrainedInspectionMode, surfaceProfile: SurfaceProfile = 'steel'): Promise<TrainedSample[]> {
  return SamplesSchema.parse(await requestJson(base, `/api/v1/trained/samples/${mode}?surface_profile=${surfaceProfile}`)).samples;
}

export async function sampleDataUri(base: string, sample: { path: string }): Promise<string> {
  const response = await authenticatedFetch(endpoint(base, sample.path));
  if (!response.ok) throw new Error('Sample image unavailable.');
  const blob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Unable to read the sample image.'));
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Unable to read the sample image.'));
    reader.readAsDataURL(blob);
  });
}

export async function prepareInspectionImage(uri: string, size?: { width: number; height: number }) {
  const dimensions = size ?? await new Promise<{ width: number; height: number }>((resolve, reject) => Image.getSize(uri, (width, height) => resolve({ width, height }), reject));
  const resize = Math.max(dimensions.width, dimensions.height) > 1280
    ? [{ resize: dimensions.width >= dimensions.height ? { width: 1280 } : { height: 1280 } }]
    : [];
  const output = await manipulateAsync(uri, resize, { compress: 0.8, format: SaveFormat.JPEG, base64: true });
  if (!output.base64) throw new Error('The photo could not be encoded.');
  return { uri: `data:image/jpeg;base64,${output.base64}`, width: output.width, height: output.height };
}

export async function runTrainedInspection(base: string, mode: TrainedInspectionMode, imageUri: string, confidence: number, template?: AssemblyTemplate, surfaceProfile: SurfaceProfile = 'steel'): Promise<TrainedResult> {
  const payload = await requestJson(base, '/api/v1/trained/predict', {
    method: 'POST', body: JSON.stringify({ mode, surface_profile: surfaceProfile, image_uri: imageUri, confidence_threshold: confidence, template: mode === 'assembly' ? TemplateSchema.parse(template) : null }),
  });
  return ResponseSchema.parse(payload);
}

export function findingBoundingBox(finding: TrainedFinding) {
  return finding.bbox ? sanitizeBoundingBox(finding.bbox) : { x: 0, y: 0, width: 1, height: 1 };
}

export async function inspectPhotoQuality(base: string, imageUri: string): Promise<ImageQuality> {
  return z.object({ sharpness: z.number(), brightness: z.number(), clippedHighlights: z.number(), warnings: z.array(z.string()) })
    .parse(await requestJson(base, '/api/v1/trained/quality', { method: 'POST', body: JSON.stringify({ image_uri: imageUri }) }));
}

export async function loadPatchCoreCategories(base: string, domain: 'electrical' | 'structure'): Promise<PatchCoreCategory[]> {
  return PatchCoreCategoriesResponseSchema.parse(
    await requestJson(base, `/api/v1/trained/patchcore/categories?domain=${domain}`)
  ).categories;
}

export async function loadPatchCoreSamples(base: string, category: string): Promise<PatchCoreSample[]> {
  return PatchCoreSamplesSchema.parse(
    await requestJson(base, `/api/v1/trained/patchcore/samples/${encodeURIComponent(category)}`)
  ).samples;
}

export async function runPatchCoreInspection(
  base: string,
  category: string,
  imageUri: string,
  thresholdMultiplier = 1.0,
): Promise<TrainedResult> {
  const payload = await requestJson(base, '/api/v1/trained/patchcore/predict', {
    method: 'POST',
    body: JSON.stringify({
      category,
      image_uri: imageUri,
      threshold_multiplier: thresholdMultiplier,
    }),
  });
  return ResponseSchema.parse(payload);
}
