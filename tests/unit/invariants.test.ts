/**
 * InspectAI v2.0 — Zero-Bug Layer 3: Vitest Unit & Property-Based Invariant Suite
 *
 * Uses a deterministic seeded PRNG (Mulberry32) so randomized fuzz/property tests
 * are 100% reproducible, fast, and zero-flaky across local and CI runs.
 */

import { describe, expect, it, vi } from 'vitest';

// Hoisted React Native & storage mocks for pure-Node Vitest execution
vi.mock('react-native', () => ({
  Platform: {
    OS: 'web',
    select: (obj: Record<string, unknown>) => obj.web ?? obj.default,
  },
  Share: {
    share: vi.fn(async () => ({ action: 'sharedAction' })),
    dismissedAction: 'dismissedAction',
  },
  StyleSheet: {
    create: <T extends Record<string, unknown>>(styles: T): T => styles,
    hairlineWidth: 1,
    flatten: (style: unknown) => style,
  },
  View: 'View',
  Text: 'Text',
  Pressable: 'Pressable',
  ActivityIndicator: 'ActivityIndicator',
  useColorScheme: () => 'light',
}));

vi.mock('react-native-svg', () => ({
  default: 'Svg',
  Svg: 'Svg',
  Rect: 'Rect',
  Path: 'Path',
  Circle: 'Circle',
  Line: 'Line',
  G: 'G',
}));

vi.mock('lucide-react-native', () => ({
  Check: 'Check',
  Copy: 'Copy',
  Printer: 'Printer',
  QrCode: 'QrCode',
}));

vi.mock('expo-secure-store', () => ({ getItemAsync: vi.fn(async () => null), setItemAsync: vi.fn(async () => undefined), deleteItemAsync: vi.fn(async () => undefined) }));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => undefined),
    removeItem: vi.fn(async () => undefined),
    multiGet: vi.fn(async () => []),
    multiRemove: vi.fn(async () => undefined),
    getAllKeys: vi.fn(async () => []),
  },
}));

import { buildQrMatrix } from '@/components/ui/QrCodeCard';
import { DEFAULT_AI_CONFIG, SEED_INSPECTIONS } from '@/data/seedData';
import {
  EN_TRANSLATIONS,
  VI_TRANSLATIONS,
  formatTranslation,
  type TranslationKey,
} from '@/i18n/translations';
import {
  AiEngineConfigSchema,
  AiInferenceResponseSchema,
  BoundingBoxSchema,
  CapaReportSchema,
  InspectionRecordSchema,
  clamp01,
  safeParseStoredArray,
  safeParseStoredObject,
  sanitizeBoundingBox,
} from '@/schemas/inspectionSchemas';
import {
  ACTIVE_LEARNING_CLASSES,
  buildCocoDatasetJson,
  buildCocoDatasetObject,
  buildYoloDatasetBundle,
} from '@/services/activeLearningExporter';
import {
  calculateAqlLimits,
  deriveInspectionOutcome,
} from '@/services/aiInspectionEngine';
import { buildLocalIsoCapaReport } from '@/services/capaGenerator';
import { compressImageUri, estimateUtf8Bytes } from '@/services/imageCompressor';
import {
  buildInspectionHtmlReport,
  buildInspectionJsonReport,
} from '@/services/reportExporter';
import {
  computePassRateDelta7d,
  getRolePermissions,
  mergeSummaryInspection,
  persistInspectionWrite,
} from '@/store/InspectionContext';
import type {
  AqlLevel,
  BoundingBox,
  DefectCategory,
  DefectReviewState,
  DefectSeverity,
  DetectedDefect,
  InspectionRecord,
  RolePermissions,
} from '@/types/inspection';

// ============================================================================
// Deterministic PRNG & Property-Based Generators
// ============================================================================

function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickOne<T>(rng: () => number, items: readonly T[]): T {
  const index = Math.floor(rng() * items.length);
  return items[Math.min(items.length - 1, Math.max(0, index))];
}

const ALL_CATEGORIES: readonly DefectCategory[] = [
  'surface_crack',
  'weld_porosity',
  'solder_bridge',
  'corrosion',
  'misalignment',
  'coating_void',
  'dimensional_burr',
];

const ALL_SEVERITIES: readonly DefectSeverity[] = ['critical', 'major', 'minor'];

const ALL_REVIEW_STATES: readonly DefectReviewState[] = [
  'pending',
  'confirmed',
  'rejected',
];

const ALL_AQL_LEVELS: readonly AqlLevel[] = ['0.65', '1.0', '2.5'];

function makeDefect(
  overrides: Partial<DetectedDefect> & { id: string }
): DetectedDefect {
  return {
    label: 'Synthetic Defect',
    category: 'surface_crack',
    severity: 'major',
    confidence: 0.88,
    bbox: { x: 0.2, y: 0.25, width: 0.18, height: 0.16 },
    isoCode: 'ISO-9001-NDT-04',
    rootCause: 'Thermal fatigue concentration',
    recommendedAction: 'Quarantine component and perform NDT verification',
    reviewState: 'confirmed',
    ...overrides,
  };
}

function makeRecord(overrides?: Partial<InspectionRecord>): InspectionRecord {
  const base = SEED_INSPECTIONS[0];
  return {
    ...base,
    id: overrides?.id ?? 'insp-unit-001',
    code: overrides?.code ?? 'INS-2026-UNIT-01',
    defects: overrides?.defects ?? base.defects.map((d) => ({ ...d })),
    checklistResults:
      overrides?.checklistResults ?? base.checklistResults.map((c) => ({ ...c })),
    capaReport: overrides && 'capaReport' in overrides ? overrides.capaReport : undefined,
    signatureDataUri:
      overrides && 'signatureDataUri' in overrides ? overrides.signatureDataUri : undefined,
    ...overrides,
  };
}

// ============================================================================
// 1. Bounding Box & Zod Schema Invariants (200+ Randomized Fuzz Cases)
// ============================================================================

describe('1. Bounding Box & Zod Schema Invariants', () => {
  it('clamp01 handles NaN, ±Infinity, negatives, >1, and 200 random values with idempotence', () => {
    const edgeInputs = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -1e12,
      -0.00001,
      -0,
      0,
      0.5,
      1,
      1.000001,
      1e12,
      undefined as unknown as number,
      null as unknown as number,
      '0.5' as unknown as number,
    ];

    for (const val of edgeInputs) {
      const clamped = clamp01(val);
      expect(Number.isFinite(clamped)).toBe(true);
      expect(clamped).toBeGreaterThanOrEqual(0);
      expect(clamped).toBeLessThanOrEqual(1);
      expect(clamp01(clamped)).toBe(clamped);
    }

    const rng = createPrng(0x51a7f001);
    for (let i = 0; i < 200; i += 1) {
      const raw = (rng() - 0.5) * 400; // [-200, 200]
      const clamped = clamp01(raw);
      expect(Number.isFinite(clamped)).toBe(true);
      expect(clamped).toBeGreaterThanOrEqual(0);
      expect(clamped).toBeLessThanOrEqual(1);
      // Idempotence property: f(f(x)) === f(x)
      expect(clamp01(clamped)).toBe(clamped);
    }
  });

  it('sanitizeBoundingBox guarantees strict [0..1] geometry on 200+ adversarial & randomized boxes', () => {
    const adversarialInputs: Array<Partial<BoundingBox> | null | undefined> = [
      null,
      undefined,
      {},
      { x: Number.NaN, y: Number.NaN, width: Number.NaN, height: Number.NaN },
      {
        x: Number.POSITIVE_INFINITY,
        y: Number.NEGATIVE_INFINITY,
        width: Number.POSITIVE_INFINITY,
        height: Number.NEGATIVE_INFINITY,
      },
      { x: -10, y: -5, width: -2, height: -0.5 },
      { x: 0.999999, y: 0.999999, width: 0.9, height: 0.9 },
      { x: 1.5, y: 2.5, width: 5, height: 10 },
      { x: 0, y: 0, width: 0, height: 0 },
      { x: 0.95, y: 0.95, width: 0.2, height: 0.2 },
      // Swapped / inverted bounds simulated via negative extents
      { x: 0.8, y: 0.7, width: -0.6, height: -0.5 },
    ];

    const rng = createPrng(0xbb041234);
    const nonFinitePool = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ];

    for (let i = 0; i < 200; i += 1) {
      const sampleScalar = (): number => {
        const roll = rng();
        if (roll < 0.12) return pickOne(rng, nonFinitePool);
        if (roll < 0.35) return (rng() - 0.5) * 20; // [-10, 10]
        if (roll < 0.55) return rng() * 2 - 0.5; // [-0.5, 1.5]
        return rng(); // [0, 1]
      };

      adversarialInputs.push({
        x: sampleScalar(),
        y: sampleScalar(),
        width: sampleScalar(),
        height: sampleScalar(),
      });
    }

    expect(adversarialInputs.length).toBeGreaterThanOrEqual(210);

    for (const rawBox of adversarialInputs) {
      const box = sanitizeBoundingBox(rawBox);

      expect(Number.isFinite(box.x)).toBe(true);
      expect(Number.isFinite(box.y)).toBe(true);
      expect(Number.isFinite(box.width)).toBe(true);
      expect(Number.isFinite(box.height)).toBe(true);

      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x).toBeLessThanOrEqual(1);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeLessThanOrEqual(1);

      expect(box.width).toBeGreaterThan(0);
      expect(box.width).toBeLessThanOrEqual(1);
      expect(box.height).toBeGreaterThan(0);
      expect(box.height).toBeLessThanOrEqual(1);

      expect(box.x + box.width).toBeLessThanOrEqual(1 + 1e-6);
      expect(box.y + box.height).toBeLessThanOrEqual(1 + 1e-6);

      // Must pass strict Zod BoundingBoxSchema
      expect(BoundingBoxSchema.safeParse(box).success).toBe(true);

      // Idempotence invariant
      expect(sanitizeBoundingBox(box)).toEqual(box);
    }
  });

  it('safeParseStoredArray never throws and isolates corrupted records from valid ones', () => {
    const fallback = [SEED_INSPECTIONS[0]];

    const malformedRawInputs: Array<string | null | undefined> = [
      null,
      undefined,
      '',
      '   ',
      '{not-json',
      '12345',
      '"a plain string"',
      '{"id":"not-an-array"}',
      '[{"id":123},{"broken":true}]',
    ];

    for (const raw of malformedRawInputs) {
      expect(() =>
        safeParseStoredArray(raw, InspectionRecordSchema, fallback)
      ).not.toThrow();
      expect(
        safeParseStoredArray(raw, InspectionRecordSchema, fallback)
      ).toEqual(fallback);
    }

    // Intentional empty array MUST be preserved
    expect(safeParseStoredArray('[]', InspectionRecordSchema, fallback)).toEqual(
      []
    );

    // Partially corrupted array MUST keep valid records and drop corrupt ones
    const mixedRaw = JSON.stringify([
      SEED_INSPECTIONS[0],
      { id: 'corrupt-1', status: 'INVALID_STATUS', defects: 'not-array' },
      null,
      42,
      SEED_INSPECTIONS[1],
      { ...SEED_INSPECTIONS[2], overallConfidence: 999 },
    ]);

    const recovered = safeParseStoredArray(
      mixedRaw,
      InspectionRecordSchema,
      fallback
    );
    expect(recovered).toHaveLength(2);
    expect(recovered.map((r) => r.id)).toEqual([
      SEED_INSPECTIONS[0].id,
      SEED_INSPECTIONS[1].id,
    ]);
  });

  it('safeParseStoredObject never throws and cleanly upgrades partial v1.0 configs', () => {
    const malformedInputs: Array<string | null | undefined> = [
      null,
      undefined,
      '',
      '{bad-json',
      '[1,2,3]',
      'true',
      'null',
    ];

    for (const raw of malformedInputs) {
      expect(() =>
        safeParseStoredObject(raw, AiEngineConfigSchema, DEFAULT_AI_CONFIG)
      ).not.toThrow();
      expect(
        safeParseStoredObject(raw, AiEngineConfigSchema, DEFAULT_AI_CONFIG)
      ).toEqual(DEFAULT_AI_CONFIG);
    }

    // Partial v1.0 config (missing v2.0 backendUrl, activeRole, language, scaleMmWidth)
    const v1PartialJson = JSON.stringify({
      provider: 'custom_yolo',
      confidenceThreshold: 1.8, // out of [0,1] -> should clamp to 1
      inspectorName: 'Eng. An Le',
      offlineMode: true,
    });

    const upgraded = safeParseStoredObject(
      v1PartialJson,
      AiEngineConfigSchema,
      DEFAULT_AI_CONFIG
    );
    expect(upgraded.provider).toBe('custom_yolo');
    expect(upgraded.confidenceThreshold).toBe(1);
    expect(upgraded.inspectorName).toBe('Eng. An Le');
    expect(upgraded.offlineMode).toBe(true);
    expect(upgraded.backendUrl).toBe(DEFAULT_AI_CONFIG.backendUrl);
    expect(upgraded.activeRole).toBe(DEFAULT_AI_CONFIG.activeRole);
    expect(upgraded.language).toBe(DEFAULT_AI_CONFIG.language);
    expect(upgraded.scaleMmWidth).toBe(DEFAULT_AI_CONFIG.scaleMmWidth);
  });

  it('AiInferenceResponseSchema auto-sanitizes hostile external AI detection payloads', () => {
    const hostilePayload = {
      ok: true,
      model_version: 'External-YOLO-v11',
      inference_ms: 42,
      detections: [
        {
          label: 'Crack Alpha',
          category: 'surface_crack',
          severity: 'critical',
          confidence: 4.2,
          bbox: { x: -0.5, y: 0.99, width: 3.0, height: -2.0 },
        },
        {
          label: '',
          category: 'unknown_category',
          severity: 'super_critical',
          confidence: -5,
          bbox: null,
        },
      ],
    };

    const parsed = AiInferenceResponseSchema.parse(hostilePayload);
    expect(parsed.defects).toHaveLength(2);
    for (const defect of parsed.defects) {
      expect(defect.confidence).toBeGreaterThanOrEqual(0);
      expect(defect.confidence).toBeLessThanOrEqual(1);
      expect(BoundingBoxSchema.safeParse(defect.bbox).success).toBe(true);
    }
  });
});

// ============================================================================
// 2. ISO 2859-1 Batch AQL Math Invariants
// ============================================================================

describe('2. ISO 2859-1 Batch AQL Math Invariants', () => {
  it('satisfies acceptLimit >= 0, rejectLimit === acceptLimit + 1, and monotonicity across n = 1..500', () => {
    const prevAcceptByAql: Record<AqlLevel, number> = {
      '0.65': 0,
      '1.0': 0,
      '2.5': 0,
    };

    for (let n = 1; n <= 500; n += 1) {
      const lim065 = calculateAqlLimits(n, '0.65');
      const lim100 = calculateAqlLimits(n, '1.0');
      const lim250 = calculateAqlLimits(n, '2.5');

      for (const [aql, lim] of [
        ['0.65', lim065],
        ['1.0', lim100],
        ['2.5', lim250],
      ] as const) {
        expect(Number.isInteger(lim.acceptLimit)).toBe(true);
        expect(Number.isInteger(lim.rejectLimit)).toBe(true);
        expect(lim.acceptLimit).toBeGreaterThanOrEqual(0);
        expect(lim.rejectLimit).toBe(lim.acceptLimit + 1);
        expect(lim.acceptLimit).toBeLessThanOrEqual(n);

        // Monotonic non-decreasing with sample size n
        expect(lim.acceptLimit).toBeGreaterThanOrEqual(prevAcceptByAql[aql]);
        prevAcceptByAql[aql] = lim.acceptLimit;
      }

      // Monotonic across AQL strictness: stricter AQL (0.65) <= medium (1.0) <= relaxed (2.5)
      expect(lim065.acceptLimit).toBeLessThanOrEqual(lim100.acceptLimit);
      expect(lim100.acceptLimit).toBeLessThanOrEqual(lim250.acceptLimit);
    }
  });

  it('safely clamps degenerate sample sizes (0, negative, NaN, Infinity)', () => {
    const weirdSizes = [0, -1, -250, Number.NaN, Number.POSITIVE_INFINITY, 13.9];
    for (const size of weirdSizes) {
      for (const aql of ALL_AQL_LEVELS) {
        const res = calculateAqlLimits(size, aql);
        expect(res.acceptLimit).toBeGreaterThanOrEqual(0);
        expect(res.rejectLimit).toBe(res.acceptLimit + 1);
      }
    }
  });
});

// ============================================================================
// 3. Inspection Outcome & Health Scoring Invariants
// ============================================================================

describe('3. Inspection Outcome & Health Scoring Invariants', () => {
  it('returns pass + approve_lot for empty or all-rejected defect lists (100 randomized lists)', () => {
    const emptyOutcome = deriveInspectionOutcome([]);
    expect(emptyOutcome.status).toBe('pass');
    expect(emptyOutcome.disposition).toBe('approve_lot');
    expect(emptyOutcome.overallConfidence).toBeGreaterThanOrEqual(0.5);
    expect(emptyOutcome.overallConfidence).toBeLessThanOrEqual(1);

    const rng = createPrng(0x001c0de1);
    for (let i = 0; i < 100; i += 1) {
      const count = 1 + Math.floor(rng() * 8);
      const defects: DetectedDefect[] = Array.from({ length: count }, (_, idx) =>
        makeDefect({
          id: `rej-${i}-${idx}`,
          category: pickOne(rng, ALL_CATEGORIES),
          severity: pickOne(rng, ALL_SEVERITIES),
          confidence: 0.4 + rng() * 0.59,
          reviewState: 'rejected',
        })
      );

      const outcome = deriveInspectionOutcome(defects);
      expect(outcome.status).toBe('pass');
      expect(outcome.disposition).toBe('approve_lot');
    }
  });

  it('ALWAYS returns fail + quarantine_ncr when any non-rejected critical defect exists (150 randomized lists)', () => {
    const rng = createPrng(0xc2171ca1);
    for (let i = 0; i < 150; i += 1) {
      const noiseCount = Math.floor(rng() * 6);
      const defects: DetectedDefect[] = Array.from({ length: noiseCount }, (_, idx) =>
        makeDefect({
          id: `noise-${i}-${idx}`,
          category: pickOne(rng, ALL_CATEGORIES),
          severity: pickOne(rng, ALL_SEVERITIES),
          confidence: 0.3 + rng() * 0.7,
          reviewState: pickOne(rng, ALL_REVIEW_STATES),
        })
      );

      // Inject at least one active (pending or confirmed) critical defect at random index
      const critState: DefectReviewState = rng() < 0.5 ? 'confirmed' : 'pending';
      const criticalDefect = makeDefect({
        id: `crit-${i}`,
        category: pickOne(rng, ALL_CATEGORIES),
        severity: 'critical',
        confidence: 0.5 + rng() * 0.49,
        reviewState: critState,
      });
      const insertAt = Math.floor(rng() * (defects.length + 1));
      defects.splice(insertAt, 0, criticalDefect);

      const outcome = deriveInspectionOutcome(defects);
      expect(outcome.status).toBe('fail');
      expect(outcome.disposition).toBe('quarantine_ncr');
      expect(Number.isFinite(outcome.overallConfidence)).toBe(true);
      expect(outcome.overallConfidence).toBeGreaterThanOrEqual(0.5);
      expect(outcome.overallConfidence).toBeLessThanOrEqual(0.99);
    }
  });

  it('distinguishes confirmed major (fail/rework) vs pending major (review/rework) vs minor (review/approve)', () => {
    const confirmedMajor = deriveInspectionOutcome([
      makeDefect({ id: 'm1', severity: 'major', reviewState: 'confirmed', confidence: 0.86 }),
    ]);
    expect(confirmedMajor.status).toBe('fail');
    expect(confirmedMajor.disposition).toBe('rework_required');

    const pendingMajor = deriveInspectionOutcome([
      makeDefect({ id: 'm2', severity: 'major', reviewState: 'pending', confidence: 0.82 }),
    ]);
    expect(pendingMajor.status).toBe('review');
    expect(pendingMajor.disposition).toBe('rework_required');

    const activeMinor = deriveInspectionOutcome([
      makeDefect({ id: 'n1', severity: 'minor', reviewState: 'confirmed', confidence: 0.77 }),
    ]);
    expect(activeMinor.status).toBe('review');
    expect(activeMinor.disposition).toBe('approve_lot');
  });
});

// ============================================================================
// 4. Active Learning YOLO & COCO Export Invariants
// ============================================================================

describe('4. Active Learning YOLO & COCO Export Invariants', () => {
  function buildRandomizedDataset(seed: number, recordCount: number): InspectionRecord[] {
    const rng = createPrng(seed);
    return Array.from({ length: recordCount }, (_, rIdx) => {
      const defectCount = Math.floor(rng() * 6);
      const defects: DetectedDefect[] = Array.from({ length: defectCount }, (_, dIdx) =>
        makeDefect({
          id: `r${rIdx}-d${dIdx}`,
          category: pickOne(rng, ALL_CATEGORIES),
          severity: pickOne(rng, ALL_SEVERITIES),
          confidence: 0.5 + rng() * 0.49,
          reviewState: pickOne(rng, ALL_REVIEW_STATES),
          bbox: sanitizeBoundingBox({
            x: rng() * 0.92,
            y: rng() * 0.92,
            width: 0.02 + rng() * 0.4,
            height: 0.02 + rng() * 0.4,
          }),
        })
      );
      return makeRecord({
        id: `insp-al-${rIdx}`,
        code: `INS-AL-${String(rIdx).padStart(3, '0')}`,
        defects,
      });
    });
  }

  it('strictly excludes reviewState === "rejected" false positives in both YOLO and COCO exports', () => {
    const records = [
      ...SEED_INSPECTIONS,
      ...buildRandomizedDataset(0x0a1e4701, 40),
      makeRecord({
        id: 'insp-only-rejected',
        code: 'INS-ONLY-FP',
        defects: [
          makeDefect({ id: 'fp-1', reviewState: 'rejected', category: 'corrosion' }),
          makeDefect({ id: 'fp-2', reviewState: 'rejected', category: 'surface_crack' }),
        ],
      }),
    ];

    const expectedConfirmed = records.reduce(
      (sum, rec) =>
        sum + rec.defects.filter((d) => d.reviewState === 'confirmed').length,
      0
    );
    const expectedRejected = records.reduce(
      (sum, rec) =>
        sum + rec.defects.filter((d) => d.reviewState === 'rejected').length,
      0
    );
    const expectedPending = records.reduce(
      (sum, rec) =>
        sum + rec.defects.filter((d) => d.reviewState === 'pending').length,
      0
    );

    // Strict HITL default (confirmed only)
    const yoloStrict = buildYoloDatasetBundle(records);
    const cocoStrict = buildCocoDatasetObject(records);

    expect(yoloStrict.stats.exportedBoxes).toBe(expectedConfirmed);
    expect(yoloStrict.stats.skippedRejected).toBe(expectedRejected);
    expect(yoloStrict.stats.skippedPending).toBe(expectedPending);

    expect(cocoStrict.stats.exportedBoxes).toBe(expectedConfirmed);
    expect(cocoStrict.stats.skippedRejected).toBe(expectedRejected);
    expect(cocoStrict.stats.skippedPending).toBe(expectedPending);

    // Cross-format conservation invariant
    expect(yoloStrict.stats.exportedBoxes).toBe(cocoStrict.dataset.annotations.length);
    expect(yoloStrict.stats.exportedImages).toBe(cocoStrict.dataset.images.length);

    // Pure-rejected record MUST NOT appear in YOLO label files or COCO images
    expect(
      yoloStrict.files.some((f) => f.path.includes('INS-ONLY-FP'))
    ).toBe(false);
    expect(
      cocoStrict.dataset.images.some((img) => img.inspection_code === 'INS-ONLY-FP')
    ).toBe(false);

    // Even when includePending: true, rejected false positives MUST STILL be strictly excluded!
    const yoloWithPending = buildYoloDatasetBundle(records, { includePending: true });
    const cocoWithPending = buildCocoDatasetObject(records, { includePending: true });
    expect(yoloWithPending.stats.exportedBoxes).toBe(expectedConfirmed + expectedPending);
    expect(yoloWithPending.stats.skippedRejected).toBe(expectedRejected);
    expect(cocoWithPending.stats.exportedBoxes).toBe(expectedConfirmed + expectedPending);
    expect(cocoWithPending.stats.skippedRejected).toBe(expectedRejected);
  });

  it('formats every YOLO line as "<int 0..6> <cx> <cy> <w> <h>" with all 4 coordinates finite in [0, 1]', () => {
    const records = buildRandomizedDataset(0x7010b001, 50);
    const bundle = buildYoloDatasetBundle(records);

    expect(bundle.classesText.trim().split('\n')).toEqual([...ACTIVE_LEARNING_CLASSES]);
    expect(bundle.yaml).toContain(`nc: ${ACTIVE_LEARNING_CLASSES.length}`);

    const labelFiles = bundle.files.filter((f) => f.path.startsWith('labels/'));
    expect(labelFiles.length).toBe(bundle.stats.exportedImages);
    expect(labelFiles.length).toBeGreaterThan(0);

    let totalLines = 0;
    const yoloLineRegex = /^([0-6]) (\d+\.\d{6}) (\d+\.\d{6}) (\d+\.\d{6}) (\d+\.\d{6})$/;

    for (const file of labelFiles) {
      const lines = file.content
        .trim()
        .split('\n')
        .filter((l) => l.trim().length > 0);

      for (const line of lines) {
        totalLines += 1;
        const match = yoloLineRegex.exec(line);
        expect(match, `Invalid YOLO line "${line}" in ${file.path}`).not.toBeNull();

        const classId = Number.parseInt(match![1], 10);
        const cx = Number.parseFloat(match![2]);
        const cy = Number.parseFloat(match![3]);
        const w = Number.parseFloat(match![4]);
        const h = Number.parseFloat(match![5]);

        expect(Number.isInteger(classId)).toBe(true);
        expect(classId).toBeGreaterThanOrEqual(0);
        expect(classId).toBeLessThanOrEqual(6);

        for (const coord of [cx, cy, w, h]) {
          expect(Number.isFinite(coord)).toBe(true);
          expect(coord).toBeGreaterThanOrEqual(0);
          expect(coord).toBeLessThanOrEqual(1);
        }
        expect(w).toBeGreaterThan(0);
        expect(h).toBeGreaterThan(0);
      }
    }

    expect(totalLines).toBe(bundle.stats.exportedBoxes);
  });

  it('produces schema-valid COCO 1.0 annotations with area > 0, valid category_id & image_id', () => {
    const records = buildRandomizedDataset(0xc0c02026, 45);
    const { dataset, stats } = buildCocoDatasetObject(records, {
      defaultWidth: 1024,
      defaultHeight: 768,
    });

    expect(dataset.categories).toHaveLength(ACTIVE_LEARNING_CLASSES.length);
    const validCategoryIds = new Set(dataset.categories.map((c) => c.id));
    const validImageIds = new Set(dataset.images.map((img) => img.id));

    expect(dataset.annotations.length).toBe(stats.exportedBoxes);
    expect(dataset.annotations.length).toBeGreaterThan(0);

    for (const ann of dataset.annotations) {
      expect(ann.area).toBeGreaterThan(0);
      expect(Number.isFinite(ann.area)).toBe(true);
      expect(validCategoryIds.has(ann.category_id)).toBe(true);
      expect(validImageIds.has(ann.image_id)).toBe(true);
      expect(ann.iscrowd).toBe(0);
      expect(ann.bbox).toHaveLength(4);
      expect(ann.bbox[0]).toBeGreaterThanOrEqual(0);
      expect(ann.bbox[1]).toBeGreaterThanOrEqual(0);
      expect(ann.bbox[2]).toBeGreaterThan(0);
      expect(ann.bbox[3]).toBeGreaterThan(0);
    }

    const serialized = buildCocoDatasetJson(records);
    const reparsed = JSON.parse(serialized) as {
      annotations: unknown[];
      categories: unknown[];
    };
    expect(reparsed.categories).toHaveLength(ACTIVE_LEARNING_CLASSES.length);
    expect(reparsed.annotations).toHaveLength(stats.exportedBoxes);
  });
});

// ============================================================================
// 5. CAPA 5-Why Engine Invariants
// ============================================================================

describe('5. CAPA 5-Why Engine Invariants', () => {
  it('produces valid 5-Why / 8D CAPA reports across all 7 DefectCategory values', () => {
    for (const category of ALL_CATEGORIES) {
      for (const severity of ALL_SEVERITIES) {
        const rec = makeRecord({
          id: `insp-capa-${category}-${severity}`,
          code: `INS-CAPA-${category.toUpperCase()}`,
          defects: [
            makeDefect({
              id: `def-${category}-${severity}`,
              category,
              severity,
              label: `Primary ${category} anomaly`,
              reviewState: 'confirmed',
            }),
          ],
        });

        const capa = buildLocalIsoCapaReport(rec);

        expect(capa.fiveWhys).toHaveLength(5);
        for (const why of capa.fiveWhys) {
          expect(why.trim().length).toBeGreaterThan(10);
        }
        expect(capa.immediateContainment.trim().length).toBeGreaterThan(15);
        expect(capa.rootCauseCategory.trim().length).toBeGreaterThan(5);
        expect(capa.correctiveActions.length).toBeGreaterThanOrEqual(2);
        expect(capa.preventiveActions.length).toBeGreaterThanOrEqual(2);
        for (const action of [...capa.correctiveActions, ...capa.preventiveActions]) {
          expect(action.trim().length).toBeGreaterThan(10);
        }
        expect(capa.isoClause.trim().length).toBeGreaterThan(5);
        expect(capa.isoClause).toMatch(/ISO|IPC|AWS|MIL|ASTM/i);
        expect(capa.targetDueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(capa.source).toBe('iso_engine');

        expect(CapaReportSchema.safeParse(capa).success).toBe(true);
      }
    }
  });

  it('produces preventive conformance CAPA for zero-defect or all-rejected records', () => {
    const cleanRec = makeRecord({
      id: 'insp-clean',
      code: 'INS-CLEAN-01',
      status: 'pass',
      disposition: 'approve_lot',
      defects: [
        makeDefect({
          id: 'def-fp-only',
          category: 'surface_crack',
          severity: 'critical',
          reviewState: 'rejected',
        }),
      ],
    });

    const capa = buildLocalIsoCapaReport(cleanRec);
    expect(capa.fiveWhys).toHaveLength(5);
    expect(capa.correctiveActions.length).toBeGreaterThanOrEqual(2);
    expect(capa.preventiveActions.length).toBeGreaterThanOrEqual(2);
    expect(capa.immediateContainment).toContain('No containment required');
    expect(CapaReportSchema.safeParse(capa).success).toBe(true);
  });
});

// ============================================================================
// 6. RBAC Permission Matrix Invariants
// ============================================================================

describe('6. RBAC Permission Matrix Invariants', () => {
  it('enforces exact role permissions for qc_inspector, qa_lead, and plant_manager', () => {
    const inspector = getRolePermissions('qc_inspector');
    expect(inspector.canCreateInspection).toBe(true);
    expect(inspector.canApproveNcr).toBe(false);
    expect(inspector.canVerifyCloseNcr).toBe(false);
    expect(inspector.canConfigureAi).toBe(false);
    expect(inspector.canResetData).toBe(false);
    expect(inspector.canExportDataset).toBe(false);

    const qaLead = getRolePermissions('qa_lead');
    expect(qaLead.canCreateInspection).toBe(true);
    expect(qaLead.canApproveNcr).toBe(true);
    expect(qaLead.canVerifyCloseNcr).toBe(true);
    expect(qaLead.canConfigureAi).toBe(true);
    expect(qaLead.canExportDataset).toBe(true);
    expect(qaLead.canResetData).toBe(false);

    const manager = getRolePermissions('plant_manager');
    const allKeys = Object.keys(manager) as Array<keyof RolePermissions>;
    expect(allKeys.length).toBe(6);
    for (const key of allKeys) {
      expect(manager[key]).toBe(true);
    }

    // Privilege monotonicity: qc_inspector <= qa_lead <= plant_manager
    for (const key of allKeys) {
      if (inspector[key]) {
        expect(qaLead[key]).toBe(true);
      }
      if (qaLead[key]) {
        expect(manager[key]).toBe(true);
      }
    }
  });
});

// ============================================================================
// 7. i18n Translation Parity & QR Determinism Invariants
// ============================================================================

describe('7. i18n Translation Parity & QR Determinism', () => {
  it('maintains 100% key parity, non-empty values, and placeholder parity between EN and VI', () => {
    const enKeys = Object.keys(EN_TRANSLATIONS).sort();
    const viKeys = Object.keys(VI_TRANSLATIONS).sort();

    expect(enKeys).toEqual(viKeys);
    expect(enKeys.length).toBeGreaterThan(100);

    const placeholderRegex = /\{[a-zA-Z0-9_]+\}/g;

    for (const key of enKeys as TranslationKey[]) {
      const enVal = EN_TRANSLATIONS[key];
      const viVal = VI_TRANSLATIONS[key];

      expect(typeof enVal).toBe('string');
      expect(typeof viVal).toBe('string');
      expect(enVal.trim().length, `Empty EN translation for "${key}"`).toBeGreaterThan(0);
      expect(viVal.trim().length, `Empty VI translation for "${key}"`).toBeGreaterThan(0);

      // Interpolation variable parity ({count}, {role}, {boxes}, etc.)
      const enVars = (enVal.match(placeholderRegex) ?? []).sort();
      const viVars = (viVal.match(placeholderRegex) ?? []).sort();
      expect(viVars, `Placeholder mismatch for key "${key}"`).toEqual(enVars);
    }

    expect(formatTranslation('en', 'nav.pendingSync', { count: 4 })).toBe('4 pending sync');
    expect(formatTranslation('vi', 'nav.pendingSync', { count: 4 })).toBe('4 chờ đồng bộ');
  });

  it('buildQrMatrix encodes variable-sized QR symbols deterministically with valid finder patterns', () => {
    const payloads = [
      '',
      'inspectai://asset/GT-01-BLD',
      'inspectai://certificate/INS-2026-1042?hash=CERT-AABBCCDD-11223344',
      'Kiểm định chất lượng công nghiệp ISO 9001:2015 — Nhà máy Sài Gòn',
      'A'.repeat(256),
    ];

    const rng = createPrng(0x90019001);
    for (let i = 0; i < 45; i += 1) {
      payloads.push(`inspectai://asset/EQ-${i}-${Math.floor(rng() * 1e9).toString(36)}`);
    }

    for (const payload of payloads) {
      const m1 = buildQrMatrix(payload);
      const m2 = buildQrMatrix(payload);

      // Strict determinism: buildQrMatrix(s) === buildQrMatrix(s)
      expect(m1).toEqual(m2);

      // Strictly 21x21 boolean matrix
      expect(m1.length).toBeGreaterThanOrEqual(21);
      expect((m1.length - 21) % 4).toBe(0);
      const finderOrigins: [number, number][] = [[0, 0], [0, m1.length - 7], [m1.length - 7, 0]];
      for (const row of m1) {
        expect(row).toHaveLength(m1.length);
        for (const cell of row) {
          expect(typeof cell).toBe('boolean');
        }
      }

      // Preserve all 3 corner 7x7 Finder Patterns + 1-module white separators
      for (const [sr, sc] of finderOrigins) {
        for (let dr = -1; dr <= 7; dr += 1) {
          for (let dc = -1; dc <= 7; dc += 1) {
            const r = sr + dr;
            const c = sc + dc;
            if (r < 0 || r >= m1.length || c < 0 || c >= m1.length) continue;

            if (dr === -1 || dr === 7 || dc === -1 || dc === 7) {
              expect(m1[r][c], `Separator at (${r},${c}) must be white`).toBe(false);
            } else if (dr === 0 || dr === 6 || dc === 0 || dc === 6) {
              expect(m1[r][c], `Finder outer border at (${r},${c}) must be dark`).toBe(true);
            } else if (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4) {
              expect(m1[r][c], `Finder 3x3 core at (${r},${c}) must be dark`).toBe(true);
            } else {
              expect(m1[r][c], `Finder inner ring at (${r},${c}) must be white`).toBe(false);
            }
          }
        }
      }
    }

    // Distinct payloads produce distinct QR data modules
    const qrA = buildQrMatrix('inspectai://asset/GT-01-BLD');
    const qrB = buildQrMatrix('inspectai://asset/SMT-PLC-02');
    expect(qrA).not.toEqual(qrB);
  });
});

// ============================================================================
// 8. HTML & JSON Certificate Exporter + Image Compressor Invariants
// ============================================================================

describe('8. HTML & JSON Certificate Exporter Invariants', () => {
  it('embeds signature <img>, Verification QR <svg>, CAPA section, and never leaks undefined or NaN', () => {
    const signatureUri =
      'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%20200%2060%22%3E%3Cpath%20d%3D%22M10%2040%20Q60%2010%20180%2042%22%20stroke%3D%22%2309090B%22%20fill%3D%22none%22%2F%3E%3C%2Fsvg%3E';

    const baseRec = makeRecord({
      id: 'insp-cert-001',
      code: 'INS-2026-CERT-99',
      signatureDataUri: signatureUri,
      signedByRole: 'qa_lead',
      scaleMmWidth: 150,
      batchLotCode: 'LOT-2026-042',
      summaryNote: 'Reviewed <script>alert("xss")</script> safely.',
    });
    const capa = buildLocalIsoCapaReport(baseRec);
    const fullRec: InspectionRecord = { ...baseRec, capaReport: capa };

    const html = buildInspectionHtmlReport(fullRec);

    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('<img class="signature-img" src="data:image/svg+xml;utf8,');
    expect(html).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(html).toContain('aria-label="Certificate Verification QR Code"');
    expect(html).toContain('5-Why Root Cause &amp; 8D CAPA Report');
    expect(html).toContain('WHY 1');
    expect(html).toContain('WHY 5');
    expect(html).toContain('LOT-2026-042');
    expect(html).toContain('QA Lead');
    expect(html).toContain('CERT-');

    // XSS escaping check
    expect(html).not.toContain('<script>alert("xss")</script>');
    expect(html).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');

    // Zero undefined / NaN leak invariant
    expect(html).not.toMatch(/\bundefined\b/);
    expect(html).not.toMatch(/\bNaN\b/);

    // Without CAPA attached, CAPA section is cleanly omitted and no leaks occur
    const htmlWithoutCapa = buildInspectionHtmlReport({
      ...baseRec,
      capaReport: undefined,
      signatureDataUri: undefined,
      batchLotCode: undefined,
    });
    expect(htmlWithoutCapa).not.toContain('5-Why Root Cause &amp; 8D CAPA Report');
    expect(htmlWithoutCapa).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(htmlWithoutCapa).not.toMatch(/\bundefined\b/);
    expect(htmlWithoutCapa).not.toMatch(/\bNaN\b/);
  });

  it('does not invent millimetre measurements for uncalibrated trained inspections', () => {
    const record: InspectionRecord = { ...SEED_INSPECTIONS[0], inspectionMode: 'surface', scaleMmWidth: undefined };
    const report = JSON.parse(buildInspectionJsonReport(record));
    expect(report.summary.measurementBasis).toBe('image_relative');
    expect(report.summary.scaleMmWidth).toBeNull();
    expect(report.metrologyMm).toBeNull();
    expect(report.imageCoordinates).toHaveLength(record.defects.length);
    const html = buildInspectionHtmlReport(record);
    expect(html).toContain('Image-relative coordinates');
    expect(html).not.toContain('Calibrated FOV: 120');
    expect(html).not.toContain('mm²');
  });

  it('never leaks undefined or NaN across every seeded inspection record (HTML & JSON)', () => {
    for (const record of SEED_INSPECTIONS) {
      const html = buildInspectionHtmlReport(record);
      expect(html).toContain(record.code);
      expect(html).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
      expect(html).not.toMatch(/\bundefined\b/);
      expect(html).not.toMatch(/\bNaN\b/);

      const jsonText = buildInspectionJsonReport(record);
      expect(jsonText).not.toMatch(/\bNaN\b/);
      const parsed = JSON.parse(jsonText) as {
        schemaVersion: string;
        certificateFingerprint: string;
        metrologyMm: Array<{ widthMm: number; heightMm: number; areaMm2: number }>;
      };
      expect(parsed.schemaVersion).toBe('inspectai.certificate.v2');
      expect(parsed.certificateFingerprint).toMatch(/^CERT-[0-9A-F]{8}-[0-9A-F]{8}$/);
      for (const m of parsed.metrologyMm) {
        expect(Number.isFinite(m.widthMm)).toBe(true);
        expect(Number.isFinite(m.heightMm)).toBe(true);
        expect(Number.isFinite(m.areaMm2)).toBe(true);
      }
    }
  });

  it('compressImageUri preserves calibrated SVG specimens untouched and measures UTF-8 bytes accurately', async () => {
    const svgUri = SEED_INSPECTIONS[0].imageUri;
    const res = await compressImageUri(svgUri);
    expect(res.uri).toBe(svgUri);
    expect(res.wasCompressed).toBe(false);
    expect(res.originalBytes).toBeGreaterThan(100);
    expect(res.compressedBytes).toBe(res.originalBytes);

    const emptyRes = await compressImageUri('');
    expect(emptyRes).toEqual({
      uri: '',
      originalBytes: 0,
      compressedBytes: 0,
      wasCompressed: false,
    });

    // Multi-byte Vietnamese UTF-8 strings have byte length > UTF-16 code unit length
    const viSample = 'Kiểm định thị giác công nghiệp';
    expect(estimateUtf8Bytes(viSample)).toBeGreaterThan(viSample.length);
  });

  it('mergeSummaryInspection preserves multi-angle evidence across refreshes and flags missing views', () => {
    const base = SEED_INSPECTIONS[0];
    const local = {
      ...base,
      imageUri: 'data:image/jpeg;base64,front-img',
      signatureDataUri: 'data:image/svg+xml;utf8,<svg/>',
      inspectionMode: 'surface' as const,
      evidenceOmitted: false,
      evidence: [
        {
          id: 'view-front',
          angle: 'Front',
          imageUri: 'data:image/jpeg;base64,front-img',
          width: 320,
          height: 240,
          modelVersion: 'test',
          inferenceMs: 10,
          confidenceThreshold: 0.35,
          surfaceProfile: 'steel' as const,
          qualityNote: '',
        },
        {
          id: 'view-side',
          angle: 'Side',
          imageUri: 'data:image/jpeg;base64,side-img',
          width: 320,
          height: 240,
          modelVersion: 'test',
          inferenceMs: 10,
          confidenceThreshold: 0.35,
          surfaceProfile: 'steel' as const,
          qualityNote: '',
        },
      ],
    };
    const summary = {
      ...local,
      imageUri: '',
      signatureDataUri: '',
      evidenceOmitted: true,
      evidence: local.evidence.map((ev) => ({ ...ev, imageUri: '' })),
    };

    const round1 = mergeSummaryInspection(summary, local);
    const round2 = mergeSummaryInspection(summary, round1);
    expect(round2.evidenceOmitted).toBe(false);
    expect(round2.imageUri).toBe('data:image/jpeg;base64,front-img');
    expect(round2.signatureDataUri).toBe('data:image/svg+xml;utf8,<svg/>');
    expect(round2.evidence?.[0].imageUri).toBe('data:image/jpeg;base64,front-img');
    expect(round2.evidence?.[1].imageUri).toBe('data:image/jpeg;base64,side-img');

    const partialLocal = { ...local, evidence: [local.evidence[0]] };
    const partial = mergeSummaryInspection(summary, partialLocal);
    expect(partial.evidenceOmitted).toBe(true);
    expect(partial.evidence?.[0].imageUri).toBe('data:image/jpeg;base64,front-img');
    expect(partial.evidence?.[1].imageUri).toBe('');

    const missingSignature = mergeSummaryInspection(summary, {
      ...local,
      signatureDataUri: '',
    });
    expect(missingSignature.evidenceOmitted).toBe(true);
  });

  it('persistInspectionWrite rejects on storage quota errors and rolls back inspections when queue write fails', async () => {
    const store = new Map<string, string>();
    const quotaStorage = {
      setItem: vi.fn(async () => {
        throw new Error('QuotaExceededError');
      }),
    };
    await expect(
      persistInspectionWrite(
        quotaStorage,
        { inspections: 'k_ins', syncQueue: 'k_q' },
        [SEED_INSPECTIONS[0]],
        [SEED_INSPECTIONS[1], SEED_INSPECTIONS[0]],
        [],
        [
          {
            id: 'q1',
            inspectionId: SEED_INSPECTIONS[1].id,
            inspectionCode: SEED_INSPECTIONS[1].code,
            action: 'create_inspection',
            createdAt: SEED_INSPECTIONS[1].createdAt,
            status: 'queued',
            retryCount: 0,
          },
        ]
      )
    ).rejects.toThrow(/QuotaExceededError/);

    const queueFailStorage = {
      setItem: vi.fn(async (key: string, value: string) => {
        if (key === 'k_q' && value.includes('q1')) {
          throw new Error('Queue write failed');
        }
        store.set(key, value);
      }),
    };
    await expect(
      persistInspectionWrite(
        queueFailStorage,
        { inspections: 'k_ins', syncQueue: 'k_q' },
        [SEED_INSPECTIONS[0]],
        [SEED_INSPECTIONS[1], SEED_INSPECTIONS[0]],
        [],
        [
          {
            id: 'q1',
            inspectionId: SEED_INSPECTIONS[1].id,
            inspectionCode: SEED_INSPECTIONS[1].code,
            action: 'create_inspection',
            createdAt: SEED_INSPECTIONS[1].createdAt,
            status: 'queued',
            retryCount: 0,
          },
        ]
      )
    ).rejects.toThrow(/Queue write failed/);
    expect(JSON.parse(store.get('k_ins') ?? '[]')).toHaveLength(1);
    expect(JSON.parse(store.get('k_ins') ?? '[]')[0].id).toBe(SEED_INSPECTIONS[0].id);
  });

  it('computePassRateDelta7d returns null without both periods and exact delta when both exist', () => {
    const now = Date.parse('2026-12-22T12:00:00Z');
    const day = 86_400_000;
    expect(computePassRateDelta7d([], now)).toBeNull();
    expect(
      computePassRateDelta7d(
        [{ createdAt: new Date(now - day).toISOString(), status: 'pass' }],
        now
      )
    ).toBeNull();
    expect(
      computePassRateDelta7d(
        [
          { createdAt: new Date(now - 10 * day).toISOString(), status: 'pass' },
          { createdAt: new Date(now - 9 * day).toISOString(), status: 'fail' },
          { createdAt: new Date(now - 2 * day).toISOString(), status: 'pass' },
          { createdAt: new Date(now - 1 * day).toISOString(), status: 'pass' },
          { createdAt: new Date(now - 3 * day).toISOString(), status: 'pass' },
          { createdAt: new Date(now - 4 * day).toISOString(), status: 'fail' },
        ],
        now
      )
    ).toBe(25);
  });
});
