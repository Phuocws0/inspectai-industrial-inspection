import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  ArrowUpRight,
  Camera,
  CheckCheck,
  CheckCircle2,
  ClipboardList,
  Clock,
  Cpu,
  Crosshair,
  FileCheck2,
  Flame,
  Grid3x3,
  ImagePlus,
  Keyboard,
  Layers,
  PackageCheck,
  Plus,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Tag,
  Trash2,
  WifiOff,
  Wrench,
  X,
  ZoomIn,
} from 'lucide-react-native';
import { BoundingBoxCanvas } from '@/components/inspection/BoundingBoxCanvas';
import { DefectReviewPanel } from '@/components/inspection/DefectReviewPanel';
import { LiveCameraModal } from '@/components/inspection/LiveCameraModal';
import { AppShell } from '@/components/layout/AppShell';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Input,
  Progress,
  SegmentedTabs,
  Select,
  Separator,
  SignaturePad,
  Slider,
  Switch,
  TextArea,
  type BadgeVariant,
  type SelectOption,
} from '@/components/ui';
import { useI18n } from '@/i18n/I18nProvider';
import {
  calculateAqlLimits,
  deriveInspectionOutcome,
  runAiInspection,
  runBatchInspection,
  type AiInspectionOutput,
} from '@/services/aiInspectionEngine';
import { compressImageUri } from '@/services/imageCompressor';
import { useInspectionStore } from '@/store/InspectionContext';
import { useTheme } from '@/theme/ThemeProvider';
import { RADIUS, TYPOGRAPHY } from '@/theme/tokens';
import type {
  AiProviderMode,
  AqlLevel,
  BatchInspectionSummary,
  BoundingBox,
  ChecklistItem,
  DefectReviewState,
  DetectedDefect,
  InspectionDisposition,
  InspectionRecord,
  InspectionStatus,
  InspectorShift,
  SpecimenSample,
} from '@/types/inspection';

const DEFAULT_ASPECT_RATIO = 800 / 540;
const ZOOM_LEVELS = [1, 1.5, 2, 3] as const;

type StudioMode = 'single' | 'batch';

interface BatchQueueItem {
  id: string;
  fileName: string;
  imageUri: string;
  specimenId?: string;
}

function firstParam(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

function detectCurrentShift(): InspectorShift {
  const hour = new Date().getHours();
  if (hour >= 6 && hour < 14) return 'morning';
  if (hour >= 14 && hour < 22) return 'afternoon';
  return 'night';
}

function providerDisplayName(provider: AiProviderMode): string {
  switch (provider) {
    case 'edge_local':
      return 'Demo CV (Simulated)';
    case 'custom_yolo':
      return 'Custom YOLO API';
    case 'gemini_vision':
      return 'Gemini Vision';
    case 'openai_vision':
      return 'OpenAI Vision';
  }
}

function generateNextInspectionCode(records: InspectionRecord[], offset = 0): string {
  const year = new Date().getFullYear();
  let maxSeq = 1042;
  for (const r of records) {
    const match = r.code.match(/(\d+)$/);
    if (match) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > maxSeq) {
        maxSeq = parsed;
      }
    }
  }
  return `INS-${year}-${maxSeq + 1 + offset}`;
}

function buildInitialChecklistItems(items: ChecklistItem[]): ChecklistItem[] {
  return items.map((item) => ({
    ...item,
    passed: undefined,
  }));
}

function clampAspectRatio(width?: number | null, height?: number | null): number {
  if (!width || !height || width <= 0 || height <= 0) {
    return DEFAULT_ASPECT_RATIO;
  }
  return Math.max(0.75, Math.min(2.1, width / height));
}

function formatKb(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function statusToBadgeVariant(status: InspectionStatus): BadgeVariant {
  if (status === 'pass') return 'success';
  if (status === 'fail') return 'destructive';
  return 'warning';
}

function statusLabel(status: InspectionStatus): string {
  if (status === 'pass') return 'PASS';
  if (status === 'fail') return 'FAIL';
  return 'REVIEW';
}

const SHIFT_OPTIONS: Array<{ value: InspectorShift; label: string }> = [
  { value: 'morning', label: 'Morning' },
  { value: 'afternoon', label: 'Afternoon' },
  { value: 'night', label: 'Night' },
];

const AQL_OPTIONS: Array<{ value: AqlLevel; label: string }> = [
  { value: '0.65', label: 'AQL 0.65 (Critical)' },
  { value: '1.0', label: 'AQL 1.0 (Major)' },
  { value: '2.5', label: 'AQL 2.5 (General)' },
];

interface DispositionChoice {
  value: InspectionDisposition;
  labelKey: string;
  shortDesc: string;
  tone: 'success' | 'destructive' | 'warning';
}

const DISPOSITION_CHOICES: DispositionChoice[] = [
  {
    value: 'approve_lot',
    labelKey: 'inspect.disposition.approve_lot',
    shortDesc: 'Release to production',
    tone: 'success',
  },
  {
    value: 'rework_required',
    labelKey: 'inspect.disposition.rework_required',
    shortDesc: 'Route to rework cell',
    tone: 'warning',
  },
  {
    value: 'quarantine_ncr',
    labelKey: 'inspect.disposition.quarantine_ncr',
    shortDesc: 'Hold lot & open NCR',
    tone: 'destructive',
  },
];

export default function InspectStudioScreen(): React.JSX.Element {
  const router = useRouter();
  const params = useLocalSearchParams<{
    assetId?: string | string[];
    plantId?: string | string[];
    specimenId?: string | string[];
    checklistId?: string | string[];
    mode?: string | string[];
  }>();
  const { width } = useWindowDimensions();
  const isWide = width >= 960;
  const isCompact = width < 560;

  const { colors, shadows, isDark } = useTheme();
  const { t } = useI18n();
  const {
    inspections,
    assets,
    checklists,
    plants,
    specimens,
    aiConfig,
    addInspection,
    addBatchRun,
    showToast,
    getPlantById,
  } = useInspectionStore();

  const initialSpecimen = specimens[0];
  const initialModeParam = firstParam(params.mode);

  // Studio top-level mode ('single' | 'batch')
  const [studioMode, setStudioMode] = useState<StudioMode>(
    initialModeParam === 'batch' ? 'batch' : 'single'
  );

  // Acquisition & Specimen state
  const [activeSpecimenId, setActiveSpecimenId] = useState<string | undefined>(
    initialSpecimen?.id
  );
  const [imageUri, setImageUri] = useState<string>(
    initialSpecimen?.imageUri ?? ''
  );
  const [customImageName, setCustomImageName] = useState<string | null>(null);
  const [canvasAspectRatio, setCanvasAspectRatio] = useState<number>(
    initialSpecimen
      ? initialSpecimen.width / initialSpecimen.height
      : DEFAULT_ASPECT_RATIO
  );
  const [cameraModalOpen, setCameraModalOpen] = useState<boolean>(false);

  // Inspection Context state
  const [selectedAssetId, setSelectedAssetId] = useState<string>(
    initialSpecimen?.assetId ?? assets[0]?.id ?? ''
  );
  const [selectedChecklistId, setSelectedChecklistId] = useState<string>(
    initialSpecimen?.checklistId ?? checklists[0]?.id ?? ''
  );
  const [shift, setShift] = useState<InspectorShift>(() => detectCurrentShift());

  // Canvas Overlays, Pro Workbench & Threshold state
  const [showBoxes, setShowBoxes] = useState<boolean>(aiConfig.autoOverlayBoxes);
  const [showLabels, setShowLabels] = useState<boolean>(
    aiConfig.showConfidenceLabels
  );
  const [showGrid, setShowGrid] = useState<boolean>(false);
  const [showHeatmap, setShowHeatmap] = useState<boolean>(false);
  const [curtainPercent, setCurtainPercent] = useState<number>(75);
  const [drawMode, setDrawMode] = useState<boolean>(false);
  const [pendingDrawnBbox, setPendingDrawnBbox] = useState<BoundingBox | null>(
    null
  );
  const [zoom, setZoom] = useState<number>(1);
  const [confidenceThreshold, setConfidenceThreshold] = useState<number>(() =>
    Math.max(0.5, Math.min(0.95, aiConfig.confidenceThreshold || 0.72))
  );

  // AI Inference & HITL Review state
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [aiOutput, setAiOutput] = useState<AiInspectionOutput | null>(null);
  const [defects, setDefects] = useState<DetectedDefect[]>([]);
  const [selectedDefectId, setSelectedDefectId] = useState<string | null>(null);

  // SOP Checklist, Digital Signature & Sign-Off state
  const [checklistResults, setChecklistResults] = useState<ChecklistItem[]>(() => {
    const tpl =
      checklists.find((c) => c.id === (initialSpecimen?.checklistId ?? '')) ??
      checklists[0];
    return tpl ? buildInitialChecklistItems(tpl.items) : [];
  });
  const [disposition, setDisposition] =
    useState<InspectionDisposition>('approve_lot');
  const [dispositionOverridden, setDispositionOverridden] =
    useState<boolean>(false);
  const [summaryNote, setSummaryNote] = useState<string>('');
  const [signatureDataUri, setSignatureDataUri] = useState<string | undefined>(
    undefined
  );
  const [savedRecord, setSavedRecord] = useState<InspectionRecord | null>(null);

  // Batch Lot AQL state
  const [batchLotCode, setBatchLotCode] = useState<string>('LOT-2026-042');
  const [aqlLevel, setAqlLevel] = useState<AqlLevel>('1.0');
  const [batchQueue, setBatchQueue] = useState<BatchQueueItem[]>(() =>
    specimens.map((s) => ({
      id: `q-${s.id}`,
      fileName: s.title,
      imageUri: s.imageUri,
      specimenId: s.id,
    }))
  );
  const [isBatchRunning, setIsBatchRunning] = useState<boolean>(false);
  const [batchProgress, setBatchProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [batchSummary, setBatchSummary] =
    useState<BatchInspectionSummary | null>(null);
  const [batchCommitted, setBatchCommitted] = useState<boolean>(false);

  const scaleMmWidth =
    Number.isFinite(aiConfig.scaleMmWidth) && aiConfig.scaleMmWidth > 0
      ? aiConfig.scaleMmWidth
      : 120;

  // Keep overlay defaults synced if user changes Settings before running
  useEffect(() => {
    setShowBoxes(aiConfig.autoOverlayBoxes);
    setShowLabels(aiConfig.showConfidenceLabels);
  }, [aiConfig.autoOverlayBoxes, aiConfig.showConfidenceLabels]);

  // Synchronize ?mode=batch param changes
  const paramMode = firstParam(params.mode);
  useEffect(() => {
    if (paramMode === 'batch') {
      setStudioMode('batch');
    } else if (paramMode === 'single') {
      setStudioMode('single');
    }
  }, [paramMode]);

  // Synchronize checklist rows whenever template changes
  const activeChecklist = useMemo(
    () => checklists.find((c) => c.id === selectedChecklistId) ?? checklists[0],
    [checklists, selectedChecklistId]
  );

  const lastChecklistIdRef = useRef<string | undefined>(selectedChecklistId);
  useEffect(() => {
    if (
      activeChecklist &&
      lastChecklistIdRef.current !== activeChecklist.id
    ) {
      lastChecklistIdRef.current = activeChecklist.id;
      setChecklistResults(buildInitialChecklistItems(activeChecklist.items));
    }
  }, [activeChecklist]);

  // Apply route search params smoothly when navigated from Dashboard, Assets, or Templates
  const paramAssetId = firstParam(params.assetId);
  const paramPlantId = firstParam(params.plantId);
  const paramSpecimenId = firstParam(params.specimenId);
  const paramChecklistId = firstParam(params.checklistId);
  const paramSignature = `${paramAssetId ?? ''}|${paramPlantId ?? ''}|${paramSpecimenId ?? ''}|${paramChecklistId ?? ''}`;
  const appliedParamSigRef = useRef<string>('');

  useEffect(() => {
    if (
      !paramAssetId &&
      !paramPlantId &&
      !paramSpecimenId &&
      !paramChecklistId
    ) {
      return;
    }
    if (appliedParamSigRef.current === paramSignature) {
      return;
    }
    appliedParamSigRef.current = paramSignature;

    let resolvedSpecimen: SpecimenSample | undefined = paramSpecimenId
      ? specimens.find((s) => s.id === paramSpecimenId)
      : undefined;

    let resolvedAsset = paramAssetId
      ? assets.find((a) => a.id === paramAssetId)
      : undefined;

    if (!resolvedAsset && paramPlantId) {
      resolvedAsset = assets.find((a) => a.plantId === paramPlantId);
    }

    let resolvedChecklist = paramChecklistId
      ? checklists.find((c) => c.id === paramChecklistId)
      : undefined;

    if (!resolvedSpecimen && resolvedAsset) {
      resolvedSpecimen =
        specimens.find((s) => s.assetId === resolvedAsset?.id) ??
        specimens.find((s) => s.assetType === resolvedAsset?.type);
    }

    if (!resolvedSpecimen && resolvedChecklist) {
      resolvedSpecimen = specimens.find(
        (s) => s.checklistId === resolvedChecklist?.id
      );
    }

    if (resolvedSpecimen) {
      setActiveSpecimenId(resolvedSpecimen.id);
      setImageUri(resolvedSpecimen.imageUri);
      setCustomImageName(null);
      setCanvasAspectRatio(resolvedSpecimen.width / resolvedSpecimen.height);
      if (!resolvedAsset) {
        resolvedAsset = assets.find((a) => a.id === resolvedSpecimen?.assetId);
      }
      if (!resolvedChecklist) {
        resolvedChecklist = checklists.find(
          (c) => c.id === resolvedSpecimen?.checklistId
        );
      }
    }

    if (resolvedAsset) {
      setSelectedAssetId(resolvedAsset.id);
    }
    if (resolvedChecklist) {
      setSelectedChecklistId(resolvedChecklist.id);
      lastChecklistIdRef.current = resolvedChecklist.id;
      setChecklistResults(buildInitialChecklistItems(resolvedChecklist.items));
    }

    setDefects([]);
    setAiOutput(null);
    setSelectedDefectId(null);
    setSavedRecord(null);
    setDispositionOverridden(false);
    setDisposition('approve_lot');
  }, [
    paramAssetId,
    paramPlantId,
    paramSpecimenId,
    paramChecklistId,
    paramSignature,
    assets,
    checklists,
    specimens,
  ]);

  const selectedAsset = useMemo(
    () => assets.find((a) => a.id === selectedAssetId) ?? assets[0],
    [assets, selectedAssetId]
  );

  const selectedPlant = useMemo(
    () =>
      selectedAsset
        ? getPlantById(selectedAsset.plantId) ?? plants[0]
        : plants[0],
    [selectedAsset, getPlantById, plants]
  );

  const activeSpecimen = useMemo(
    () =>
      activeSpecimenId
        ? specimens.find((s) => s.id === activeSpecimenId)
        : undefined,
    [activeSpecimenId, specimens]
  );

  // Visible defects filtered live by Confidence Threshold (manual annotations always visible)
  const visibleDefects = useMemo(
    () =>
      defects.filter(
        (d) => Boolean(d.isManual) || d.confidence >= confidenceThreshold
      ),
    [defects, confidenceThreshold]
  );

  const derivedOutcome = useMemo(
    () => deriveInspectionOutcome(visibleDefects),
    [visibleDefects]
  );

  const hasRequiredChecklistFail = useMemo(
    () => checklistResults.some((item) => item.required && item.passed !== true),
    [checklistResults]
  );

  const recommendedDisposition: InspectionDisposition = useMemo(() => {
    if (visibleDefects.length > 0) {
      return derivedOutcome.disposition;
    }
    if (hasRequiredChecklistFail) {
      return 'rework_required';
    }
    return 'approve_lot';
  }, [visibleDefects.length, derivedOutcome.disposition, hasRequiredChecklistFail]);

  // Keep disposition synced with AI / HITL findings until inspector explicitly overrides
  useEffect(() => {
    if (!dispositionOverridden) {
      setDisposition(recommendedDisposition);
    }
  }, [recommendedDisposition, dispositionOverridden]);

  // Compute effective inspection status for badge preview & record saving
  const effectiveStatus: InspectionStatus = useMemo(() => {
    const activeNonRejected = visibleDefects.filter(
      (d) => d.reviewState !== 'rejected'
    );
    const hasCritical = activeNonRejected.some((d) => d.severity === 'critical');

    if (disposition === 'quarantine_ncr') return 'fail';
    if (disposition === 'rework_required') {
      return hasCritical ? 'fail' : 'review';
    }
    return activeNonRejected.length > 0 || hasRequiredChecklistFail
      ? 'review'
      : 'pass';
  }, [disposition, visibleDefects, hasRequiredChecklistFail]);

  // Select options for Asset & Checklist
  const assetOptions: SelectOption<string>[] = useMemo(
    () =>
      assets.map((asset) => {
        const plant = plants.find((p) => p.id === asset.plantId);
        return {
          value: asset.id,
          label: `${asset.code} · ${asset.name}`,
          description: `${plant?.name ?? 'Plant'} — ${asset.lineName}`,
          badge: asset.type,
        };
      }),
    [assets, plants]
  );

  const checklistOptions: SelectOption<string>[] = useMemo(
    () =>
      checklists.map((tpl) => ({
        value: tpl.id,
        label: tpl.name,
        description: `${tpl.items.length} checks · ${tpl.category}`,
        badge: tpl.standard,
      })),
    [checklists]
  );

  const handleSelectSpecimen = useCallback(
    (spec: SpecimenSample) => {
      setActiveSpecimenId(spec.id);
      setImageUri(spec.imageUri);
      setCustomImageName(null);
      setCanvasAspectRatio(spec.width / spec.height);
      setDefects([]);
      setAiOutput(null);
      setSelectedDefectId(null);
      setSavedRecord(null);
      setDrawMode(false);
      setZoom(1);
      setDispositionOverridden(false);
      setDisposition('approve_lot');

      if (assets.some((a) => a.id === spec.assetId)) {
        setSelectedAssetId(spec.assetId);
      }
      const matchedTpl = checklists.find((c) => c.id === spec.checklistId);
      if (matchedTpl) {
        setSelectedChecklistId(matchedTpl.id);
        lastChecklistIdRef.current = matchedTpl.id;
        setChecklistResults(buildInitialChecklistItems(matchedTpl.items));
      }
    },
    [assets, checklists]
  );

  const applyCustomCapturedImage = useCallback(
    async (
      rawUri: string,
      label: string,
      naturalW?: number | null,
      naturalH?: number | null
    ) => {
      const compressed = await compressImageUri(rawUri);
      setActiveSpecimenId(undefined);
      setImageUri(compressed.uri);
      setCustomImageName(label);
      setCanvasAspectRatio(clampAspectRatio(naturalW, naturalH));
      setDefects([]);
      setAiOutput(null);
      setSelectedDefectId(null);
      setSavedRecord(null);
      setDrawMode(false);
      setZoom(1);
      setDispositionOverridden(false);
      setDisposition('approve_lot');

      if (compressed.wasCompressed && compressed.originalBytes > 0) {
        const savedPct = Math.max(
          1,
          Math.round(
            ((compressed.originalBytes - compressed.compressedBytes) /
              compressed.originalBytes) *
              100
          )
        );
        showToast(
          'Photo loaded & optimized',
          `Compressed ${formatKb(compressed.originalBytes)} → ${formatKb(compressed.compressedBytes)} (-${savedPct}%) for local storage.`,
          'success'
        );
      } else {
        showToast(
          'Photo loaded into studio',
          'Run AI Vision Scan to analyze surface defects on this frame.',
          'info'
        );
      }
    },
    [showToast]
  );

  const handleUploadPhoto = useCallback(async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.85,
        base64: false,
      });

      if (result.canceled || !result.assets?.[0]?.uri) {
        return;
      }

      const picked = result.assets[0];
      await applyCustomCapturedImage(
        picked.uri,
        picked.fileName ?? 'Uploaded Inspection Photo',
        picked.width,
        picked.height
      );
    } catch {
      showToast(
        'Unable to open photo library',
        'Check file picker permissions or choose a built-in specimen.',
        'destructive'
      );
    }
  }, [applyCustomCapturedImage, showToast]);

  const handleLiveCameraCapture = useCallback(
    (uri: string) => {
      void applyCustomCapturedImage(uri, 'Live Camera Frame');
    },
    [applyCustomCapturedImage]
  );

  const handleRunAiInspection = useCallback(async () => {
    if (!imageUri || isAnalyzing) return;

    setIsAnalyzing(true);
    setSavedRecord(null);
    setDispositionOverridden(false);

    try {
      const inferenceConfig = {
        ...aiConfig,
        confidenceThreshold: 0.5,
      };

      const output = await runAiInspection({
        imageUri,
        specimenId: activeSpecimenId,
        config: inferenceConfig,
        assetType: selectedAsset?.type,
      });

      setAiOutput(output);
      setDefects(output.defects);
      setShowBoxes(true);

      const currentlyVisible = output.defects.filter(
        (d) => Boolean(d.isManual) || d.confidence >= confidenceThreshold
      );
      setSelectedDefectId(currentlyVisible[0]?.id ?? null);

      const liveOutcome = deriveInspectionOutcome(currentlyVisible);
      setDisposition(liveOutcome.disposition);

      showToast(
        'AI Vision Inference Complete',
        currentlyVisible.length > 0
          ? `${currentlyVisible.length} finding${currentlyVisible.length > 1 ? 's' : ''} above ${Math.round(confidenceThreshold * 100)}% (${output.inferenceMs} ms)`
          : `Zero anomalies above ${Math.round(confidenceThreshold * 100)}% threshold (${output.inferenceMs} ms)`,
        currentlyVisible.length > 0 ? 'warning' : 'success'
      );
    } catch {
      showToast(
        'AI Inference Error',
        'An unexpected error occurred during visual analysis. Please retry.',
        'destructive'
      );
    } finally {
      setIsAnalyzing(false);
    }
  }, [
    imageUri,
    isAnalyzing,
    aiConfig,
    activeSpecimenId,
    selectedAsset?.type,
    confidenceThreshold,
    showToast,
  ]);

  const handleReviewDefect = useCallback(
    (defectId: string, state: DefectReviewState, note?: string) => {
      setDefects((prev) =>
        prev.map((defect) =>
          defect.id === defectId
            ? {
                ...defect,
                reviewState: state,
                inspectorNote: note !== undefined ? note : defect.inspectorNote,
              }
            : defect
        )
      );
    },
    []
  );

  const handleDrawComplete = useCallback((bbox: BoundingBox) => {
    setDrawMode(false);
    setPendingDrawnBbox(bbox);
  }, []);

  const handleAddManualDefect = useCallback(
    (manualInput: Omit<DetectedDefect, 'id' | 'reviewState'>) => {
      const nextDefect: DetectedDefect = {
        ...manualInput,
        id: `man-${Date.now().toString(36)}-${Math.floor(Math.random() * 1000)}`,
        reviewState: 'confirmed',
        isManual: true,
      };
      setDefects((prev) => [nextDefect, ...prev]);
      setSelectedDefectId(nextDefect.id);
      setShowBoxes(true);
      showToast(
        'Manual defect annotated',
        `${nextDefect.label} (${nextDefect.isoCode}) added to canvas.`,
        'info'
      );
    },
    [showToast]
  );

  const handleToggleChecklistItem = useCallback(
    (itemId: string, passed: boolean) => {
      setChecklistResults((prev) =>
        prev.map((item) => (item.id === itemId ? { ...item, passed } : item))
      );
    },
    []
  );

  const handlePassAllChecklist = useCallback(() => {
    setChecklistResults((prev) =>
      prev.map((item) => ({ ...item, passed: true }))
    );
    showToast(
      'SOP Checklist Passed',
      'All inspection checklist items marked PASS.',
      'success'
    );
  }, [showToast]);

  const handleResetStudio = useCallback(() => {
    setDefects([]);
    setAiOutput(null);
    setSelectedDefectId(null);
    setSavedRecord(null);
    setSummaryNote('');
    setSignatureDataUri(undefined);
    setDrawMode(false);
    setPendingDrawnBbox(null);
    setZoom(1);
    setDispositionOverridden(false);
    setDisposition('approve_lot');
    if (activeChecklist) {
      setChecklistResults(buildInitialChecklistItems(activeChecklist.items));
    }
  }, [activeChecklist]);

  const handleSaveInspection = useCallback(async () => {
    if (!selectedAsset || !activeChecklist) {
      showToast(
        'Missing inspection context',
        'Select both an Industrial Asset and SOP Checklist before saving.',
        'warning'
      );
      return;
    }

    if ((!aiOutput && !defects.some((item) => item.isManual)) || !signatureDataUri || checklistResults.some((item) => item.required && item.passed === undefined) || visibleDefects.some((item) => item.reviewState === 'pending')) {
      showToast('Complete inspection sign-off', 'Run a scan or record manual findings, review all findings, complete the required checklist and sign before issuing a report.', 'warning');
      return;
    }

    const code = generateNextInspectionCode(inspections);
    const id = `insp-${Date.now().toString(36)}`;
    const nowIso = new Date().toISOString();

    const defectsToPersist = defects.filter(
      (d) => Boolean(d.isManual) || d.confidence >= confidenceThreshold
    );

    const record: InspectionRecord = {
      id,
      code,
      assetId: selectedAsset.id,
      assetName: selectedAsset.name,
      assetCode: selectedAsset.code,
      plantId: selectedAsset.plantId,
      plantName: selectedPlant?.name ?? 'Industrial Facility',
      lineName: selectedAsset.lineName,
      checklistId: activeChecklist.id,
      checklistName: activeChecklist.name,
      inspectorName: aiConfig.inspectorName.trim() || 'Eng. Minh Nguyen',
      shift,
      createdAt: nowIso,
      status: effectiveStatus,
      disposition,
      ncrStatus: disposition !== 'approve_lot' ? 'open' : undefined,
      imageUri,
      aiModelVersion:
        aiOutput?.modelVersion ??
        (aiConfig.modelName.trim() || 'InspectNet-YOLOv8s-Edge-v2.4'),
      aiProvider: aiOutput?.providerUsed ?? aiConfig.provider,
      inferenceMs: aiOutput?.inferenceMs ?? 0,
      confidenceThreshold,
      overallConfidence:
        defectsToPersist.length > 0
          ? derivedOutcome.overallConfidence
          : aiOutput?.overallConfidence ?? 0.96,
      defects: defectsToPersist,
      checklistResults,
      summaryNote:
        summaryNote.trim() ||
        aiOutput?.qualitySummary ||
        `Visual QA inspection completed for ${selectedAsset.code} under ${activeChecklist.standard}.`,
      synced: !aiConfig.offlineMode && !aiConfig.useLiveBackendSync,
      syncedAt: aiConfig.offlineMode || aiConfig.useLiveBackendSync ? undefined : nowIso,
      signatureDataUri,
      signedByRole: aiConfig.activeRole,
      scaleMmWidth,
    };

    try {
      const persisted = await addInspection(record);
      setSavedRecord(persisted);

      showToast(
        `Signed ${persisted.code}`,
        !persisted.synced
          ? 'Stored locally & queued in Offline Sync Center.'
          : 'Inspection certificate saved and synced to QA registry.',
        'success'
      );
    } catch (error) {
      showToast(
        'Save failed',
        error instanceof Error ? error.message : 'Could not persist inspection offline.',
        'destructive'
      );
    }
  }, [
    selectedAsset,
    activeChecklist,
    inspections,
    defects,
    confidenceThreshold,
    selectedPlant?.name,
    aiConfig,
    shift,
    effectiveStatus,
    disposition,
    imageUri,
    aiOutput,
    derivedOutcome.overallConfidence,
    checklistResults,
    summaryNote,
    signatureDataUri,
    scaleMmWidth,
    addInspection,
    showToast,
  ]);

  // ---- Web Pro Keyboard Shortcuts (strictly ignored inside form controls / modals) ----
  const shortcutRef = useRef({
    studioMode,
    cameraModalOpen,
    pendingDrawnBbox,
    selectedDefectId,
    handleRunAiInspection,
    handleReviewDefect,
    showToast,
  });
  shortcutRef.current = {
    studioMode,
    cameraModalOpen,
    pendingDrawnBbox,
    selectedDefectId,
    handleRunAiInspection,
    handleReviewDefect,
    showToast,
  };

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      const state = shortcutRef.current;
      if (
        state.studioMode !== 'single' ||
        state.cameraModalOpen ||
        state.pendingDrawnBbox
      ) {
        return;
      }

      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          target.isContentEditable
        ) {
          return;
        }
      }

      if (event.code === 'Space') {
        event.preventDefault();
        void state.handleRunAiInspection();
        return;
      }

      const key = event.key.toLowerCase();
      if (key === 'c' && state.selectedDefectId) {
        state.handleReviewDefect(state.selectedDefectId, 'confirmed');
        state.showToast('Defect confirmed (C)', undefined, 'success');
      } else if (key === 'r' && state.selectedDefectId) {
        state.handleReviewDefect(state.selectedDefectId, 'rejected');
        state.showToast('Defect rejected (R)', undefined, 'info');
      } else if (key === 'g') {
        setShowGrid((prev) => !prev);
      } else if (key === 'h') {
        setShowHeatmap((prev) => !prev);
      } else if (key === 'd') {
        setDrawMode((prev) => !prev);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  // ---- Batch Lot AQL Handlers ----
  const previewAqlLimits = useMemo(
    () => calculateAqlLimits(Math.max(1, batchQueue.length), aqlLevel),
    [batchQueue.length, aqlLevel]
  );

  const handleBatchLoadAllSpecimens = useCallback(() => {
    setBatchQueue(
      specimens.map((s) => ({
        id: `q-${s.id}`,
        fileName: s.title,
        imageUri: s.imageUri,
        specimenId: s.id,
      }))
    );
    setBatchSummary(null);
    setBatchCommitted(false);
    showToast(
      'Loaded 4 calibrated specimens',
      'Ready to execute ISO 2859-1 Batch AQL inspection.',
      'info'
    );
  }, [specimens, showToast]);

  const handleBatchAddPhoto = useCallback(async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        quality: 0.85,
        base64: false,
      });

      if (result.canceled || !result.assets?.length) {
        return;
      }

      const added: BatchQueueItem[] = [];
      for (let i = 0; i < result.assets.length; i += 1) {
        const picked = result.assets[i];
        if (!picked?.uri) continue;
        const compressed = await compressImageUri(picked.uri);
        added.push({
          id: `q-custom-${Date.now().toString(36)}-${i}`,
          fileName: picked.fileName ?? `Lot_Sample_${batchQueue.length + i + 1}.jpg`,
          imageUri: compressed.uri,
        });
      }

      if (added.length > 0) {
        setBatchQueue((prev) => [...prev, ...added]);
        setBatchSummary(null);
        setBatchCommitted(false);
        showToast(
          `Added ${added.length} sample${added.length > 1 ? 's' : ''} to lot`,
          'Batch AQL sample size updated automatically.',
          'info'
        );
      }
    } catch {
      showToast(
        'Could not add batch photos',
        'Check file picker permissions and retry.',
        'destructive'
      );
    }
  }, [batchQueue.length, showToast]);

  const handleRemoveBatchItem = useCallback((id: string) => {
    setBatchQueue((prev) => prev.filter((item) => item.id !== id));
    setBatchSummary(null);
    setBatchCommitted(false);
  }, []);

  const handleRunBatchAql = useCallback(async () => {
    if (!selectedAsset || batchQueue.length === 0 || isBatchRunning) return;

    setIsBatchRunning(true);
    setBatchSummary(null);
    setBatchCommitted(false);
    setBatchProgress({ done: 0, total: batchQueue.length });

    try {
      const summary = await runBatchInspection(
        batchQueue.map((q) => ({
          fileName: q.fileName,
          imageUri: q.imageUri,
          specimenId: q.specimenId,
        })),
        {
          lotCode: batchLotCode.trim() || 'LOT-2026-042',
          assetId: selectedAsset.id,
          assetName: selectedAsset.name,
          aqlLevel,
          config: {
            ...aiConfig,
            confidenceThreshold,
          },
          assetType: selectedAsset.type,
          onProgress: (done, total) => setBatchProgress({ done, total }),
        }
      );

      setBatchSummary(summary);
      showToast(
        `Batch ${summary.lotCode}: ${summary.lotDecision} LOT`,
        `${summary.passedCount} passed · ${summary.failedCount} failed (Ac=${summary.acceptLimit}, Re=${summary.rejectLimit})`,
        summary.lotDecision === 'ACCEPT' ? 'success' : 'destructive'
      );
    } catch {
      showToast(
        'Batch AQL run failed',
        'Unexpected error during multi-specimen inference.',
        'destructive'
      );
    } finally {
      setIsBatchRunning(false);
    }
  }, [
    selectedAsset,
    batchQueue,
    isBatchRunning,
    batchLotCode,
    aqlLevel,
    aiConfig,
    confidenceThreshold,
    showToast,
  ]);

  const handleCommitBatchNcrs = useCallback(async () => {
    if (!batchSummary || !selectedAsset || !activeChecklist || batchCommitted) {
      return;
    }

    const failedItems = batchSummary.items.filter(
      (item) => item.status !== 'pass'
    );
    const nowIso = new Date().toISOString();

    try {
      for (let index = 0; index < failedItems.length; index += 1) {
        const item = failedItems[index];
        const code = generateNextInspectionCode(inspections, index);
        const record: InspectionRecord = {
          id: `insp-batch-${Date.now().toString(36)}-${index}`,
          code,
          assetId: selectedAsset.id,
          assetName: selectedAsset.name,
          assetCode: selectedAsset.code,
          plantId: selectedAsset.plantId,
          plantName: selectedPlant?.name ?? 'Industrial Facility',
          lineName: selectedAsset.lineName,
          checklistId: activeChecklist.id,
          checklistName: activeChecklist.name,
          inspectorName: aiConfig.inspectorName.trim() || 'Eng. Minh Nguyen',
          shift,
          createdAt: nowIso,
          status: item.status,
          disposition:
            item.maxSeverity === 'critical'
              ? 'quarantine_ncr'
              : 'rework_required',
          ncrStatus: 'open',
          imageUri: item.imageUri,
          aiModelVersion:
            aiConfig.modelName.trim() || 'InspectNet-YOLOv8s-Edge-v2.4',
          aiProvider: aiConfig.provider,
          inferenceMs: item.inferenceMs,
          confidenceThreshold,
          overallConfidence: item.overallConfidence,
          defects: item.defects,
          checklistResults: activeChecklist.items.map((chk, idx) => ({
            ...chk,
            passed: idx >= Math.min(item.defectCount, 2),
          })),
          summaryNote: `[Batch ${batchSummary.lotCode} · AQL ${batchSummary.aqlLevel}] ${item.fileName} flagged ${item.defectCount} defect(s) (${batchSummary.lotDecision} LOT).`,
          synced: !aiConfig.offlineMode && !aiConfig.useLiveBackendSync,
          syncedAt: aiConfig.offlineMode || aiConfig.useLiveBackendSync ? undefined : nowIso,
          signedByRole: aiConfig.activeRole,
          scaleMmWidth,
          batchLotCode: batchSummary.lotCode,
        };
        await addInspection(record);
      }
    } catch (error) {
      showToast(
        'Batch save failed',
        error instanceof Error ? error.message : 'Could not persist batch records offline.',
        'destructive'
      );
      return;
    }

    addBatchRun(batchSummary);
    setBatchCommitted(true);

    showToast(
      failedItems.length > 0
        ? `Committed ${failedItems.length} NCR record${failedItems.length > 1 ? 's' : ''}`
        : `Saved Batch ${batchSummary.lotCode}`,
      failedItems.length > 0
        ? `Lot ${batchSummary.lotCode} archived & failed units logged to NCR Queue.`
        : `Lot ${batchSummary.lotCode} archived to compliance ledger.`,
      'success'
    );
  }, [
    batchSummary,
    selectedAsset,
    activeChecklist,
    batchCommitted,
    inspections,
    selectedPlant?.name,
    aiConfig,
    shift,
    confidenceThreshold,
    scaleMmWidth,
    addInspection,
    addBatchRun,
    showToast,
  ]);

  const handleOpenBatchItemInSingle = useCallback(
    (item: {
      fileName: string;
      imageUri: string;
      specimenId?: string;
      defects: DetectedDefect[];
    }) => {
      setStudioMode('single');
      setActiveSpecimenId(item.specimenId);
      setImageUri(item.imageUri);
      setCustomImageName(item.specimenId ? null : item.fileName);
      setCanvasAspectRatio(DEFAULT_ASPECT_RATIO);
      setDefects(item.defects);
      setSelectedDefectId(item.defects[0]?.id ?? null);
      setShowBoxes(true);
      setSavedRecord(null);
    },
    []
  );

  const passedChecklistCount = useMemo(
    () => checklistResults.filter((c) => c.passed).length,
    [checklistResults]
  );
  const allChecklistPassed =
    checklistResults.length > 0 &&
    passedChecklistCount === checklistResults.length;

  const activeSourceTitle =
    customImageName ?? activeSpecimen?.title ?? 'Specimen Frame';

  // ---- Composable Studio Sections ----

  const completionBanner = savedRecord ? (
    <Alert
      variant="success"
      title={`Inspection Certificate ${savedRecord.code} Signed`}
      description={
        savedRecord.synced
          ? `Recorded for ${savedRecord.assetCode} (${statusLabel(savedRecord.status)}) and synced to the QA audit registry.`
          : `Saved offline for ${savedRecord.assetCode}. Queued in Offline Sync Center for batch upload.`
      }
      action={
        <>
          <Button
            size="sm"
            variant="default"
            rightIcon={
              <ArrowUpRight size={14} color={colors.primaryForeground} />
            }
            onPress={() => router.push(`/inspection/${savedRecord.id}`)}
          >
            View Certificate
          </Button>
          <Button size="sm" variant="outline" onPress={handleResetStudio}>
            New Inspection
          </Button>
        </>
      }
    />
  ) : null;

  const acquisitionCard = (
    <Card>
      <CardHeader
        bordered
        right={
          <View style={styles.acquisitionActions}>
            <Button
              variant="outline"
              size="sm"
              leftIcon={<ImagePlus size={14} color={colors.foreground} />}
              onPress={() => {
                void handleUploadPhoto();
              }}
            >
              {t('inspect.uploadPhoto')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              leftIcon={<Camera size={14} color={colors.foreground} />}
              onPress={() => setCameraModalOpen(true)}
            >
              {t('inspect.captureCamera')}
            </Button>
          </View>
        }
      >
        <CardTitle>{t('inspect.selectSpecimen')}</CardTitle>
        <CardDescription>
          Pick a calibrated industrial specimen, capture live camera feed, or
          upload a compressed frame.
        </CardDescription>
      </CardHeader>

      <CardContent style={styles.acquisitionContent}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.specimenStrip}
        >
          {specimens.map((spec) => {
            const isSelected = activeSpecimenId === spec.id && !customImageName;
            return (
              <Pressable
                key={spec.id}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
                onPress={() => handleSelectSpecimen(spec)}
                style={[
                  styles.specimenChip,
                  isSelected ? shadows.xs : undefined,
                  {
                    backgroundColor: isSelected
                      ? isDark
                        ? colors.cardElevated
                        : colors.canvasSubtle
                      : colors.card,
                    borderColor: isSelected ? colors.ring : colors.border,
                    borderWidth: isSelected ? 1.5 : 1,
                  },
                  Platform.OS === 'web' ? styles.webPointer : undefined,
                ]}
              >
                <View
                  style={[
                    styles.specimenThumbWrap,
                    { borderColor: colors.border },
                  ]}
                >
                  <Image
                    source={{ uri: spec.imageUri }}
                    style={styles.specimenThumb}
                    resizeMode="cover"
                  />
                </View>

                <View style={styles.specimenChipMeta}>
                  <Text
                    numberOfLines={1}
                    style={[
                      TYPOGRAPHY.label,
                      {
                        color: colors.foreground,
                        fontWeight: isSelected ? '600' : '500',
                      },
                    ]}
                  >
                    {spec.title}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[
                      TYPOGRAPHY.micro,
                      { color: colors.mutedForeground, marginTop: 2 },
                    ]}
                  >
                    {spec.assetType}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </ScrollView>

        {customImageName ? (
          <View
            style={[
              styles.customImageBar,
              {
                backgroundColor: colors.status.info.background,
                borderColor: colors.status.info.border,
              },
            ]}
          >
            <View style={styles.customImageLeft}>
              <Badge variant="info" size="sm">
                Custom Frame
              </Badge>
              <Text
                numberOfLines={1}
                style={[
                  TYPOGRAPHY.caption,
                  { color: colors.status.info.foreground, flex: 1 },
                ]}
              >
                {customImageName}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Switch back to built-in specimen"
              onPress={() => {
                if (specimens[0]) handleSelectSpecimen(specimens[0]);
              }}
              style={[
                styles.clearCustomBtn,
                Platform.OS === 'web' ? styles.webPointer : undefined,
              ]}
            >
              <X size={13} color={colors.status.info.foreground} />
            </Pressable>
          </View>
        ) : null}
      </CardContent>
    </Card>
  );

  const canvasStudioCard = (
    <Card>
      <CardHeader bordered>
        <View style={styles.canvasHeaderBlock}>
          <View style={styles.canvasTitleRow}>
            <CardTitle numberOfLines={1}>{activeSourceTitle}</CardTitle>
            {aiOutput ? (
              <Badge
                variant={statusToBadgeVariant(effectiveStatus)}
                size="sm"
                dot
              >
                {statusLabel(effectiveStatus)}
              </Badge>
            ) : (
              <Badge variant="secondary" size="sm">
                Standby
              </Badge>
            )}
          </View>
          <CardDescription numberOfLines={1}>
            {activeSpecimen?.subtitle ??
              'Click any bounding box to sync with HITL review, or toggle Draw Box to annotate directly.'}
          </CardDescription>

          {/* Pro Workbench Toolbar: Overlays + Heatmap + Draw Box + Zoom */}
          <View style={styles.workbenchToolbar}>
            <View style={styles.overlayToggleRow}>
              <OverlayTogglePill
                label="Boxes"
                active={showBoxes}
                icon={
                  <Layers
                    size={13}
                    color={
                      showBoxes
                        ? colors.primaryForeground
                        : colors.mutedForeground
                    }
                  />
                }
                onPress={() => setShowBoxes((v) => !v)}
              />
              <OverlayTogglePill
                label="Labels"
                active={showLabels}
                icon={
                  <Tag
                    size={13}
                    color={
                      showLabels
                        ? colors.primaryForeground
                        : colors.mutedForeground
                    }
                  />
                }
                onPress={() => setShowLabels((v) => !v)}
              />
              <OverlayTogglePill
                label="Grid"
                active={showGrid}
                icon={
                  <Grid3x3
                    size={13}
                    color={
                      showGrid
                        ? colors.primaryForeground
                        : colors.mutedForeground
                    }
                  />
                }
                onPress={() => setShowGrid((v) => !v)}
              />
              <OverlayTogglePill
                label="Heatmap"
                active={showHeatmap}
                accentColor={showHeatmap ? '#EA580C' : undefined}
                icon={
                  <Flame
                    size={13}
                    color={showHeatmap ? '#FFFFFF' : colors.mutedForeground}
                  />
                }
                onPress={() => setShowHeatmap((v) => !v)}
              />
              <OverlayTogglePill
                label="Draw Box"
                active={drawMode}
                accentColor={drawMode ? '#2563EB' : undefined}
                icon={
                  <Crosshair
                    size={13}
                    color={drawMode ? '#FFFFFF' : colors.mutedForeground}
                  />
                }
                onPress={() => setDrawMode((v) => !v)}
              />
            </View>

            {/* Zoom Controls (1x / 1.5x / 2x / 3x) */}
            <View
              style={[
                styles.zoomGroup,
                {
                  backgroundColor: colors.secondary,
                  borderColor: colors.border,
                },
              ]}
            >
              <ZoomIn
                size={12}
                color={colors.mutedForeground}
                style={styles.zoomIcon}
              />
              {ZOOM_LEVELS.map((level) => {
                const active = zoom === level;
                return (
                  <Pressable
                    key={`zoom-${level}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => setZoom(level)}
                    style={[
                      styles.zoomBtn,
                      {
                        backgroundColor: active ? colors.card : 'transparent',
                        borderColor: active ? colors.border : 'transparent',
                      },
                      Platform.OS === 'web' ? styles.webPointer : undefined,
                    ]}
                  >
                    <Text
                      style={[
                        TYPOGRAPHY.micro,
                        {
                          color: active
                            ? colors.foreground
                            : colors.mutedForeground,
                          fontWeight: active ? '600' : '500',
                          fontVariant: ['tabular-nums'],
                        },
                      ]}
                    >
                      {`${level}x`}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </View>
      </CardHeader>

      <CardContent style={styles.canvasCardBody}>
        {/* Interactive Pro Bounding Box Canvas */}
        <BoundingBoxCanvas
          imageUri={imageUri}
          defects={defects}
          confidenceThreshold={confidenceThreshold}
          selectedDefectId={selectedDefectId}
          onSelectDefect={setSelectedDefectId}
          showBoxes={showBoxes}
          showLabels={showLabels}
          showGrid={showGrid}
          isAnalyzing={isAnalyzing}
          aspectRatio={canvasAspectRatio}
          zoom={zoom}
          drawMode={drawMode}
          onDrawComplete={handleDrawComplete}
          showHeatmap={showHeatmap}
          curtainPercent={curtainPercent}
          scaleMmWidth={scaleMmWidth}
          unitSystem={aiConfig.unitSystem}
        />

        {/* Before / After Split Curtain Slider (revealed when Heatmap is ON) */}
        {showHeatmap ? (
          <View
            style={[
              styles.curtainSliderBox,
              {
                backgroundColor: colors.canvasSubtle,
                borderColor: colors.border,
              },
            ]}
          >
            <Slider
              label="Before / After Split Curtain (RAW | AI)"
              value={curtainPercent}
              onValueChange={setCurtainPercent}
              min={0}
              max={100}
              step={1}
              valueSuffix="% AI"
              helperText="0% = Raw Specimen · 100% = Full AI Thermal Overlay"
            />
          </View>
        ) : null}

        {/* AI Analysis Controls Row */}
        <View
          style={[
            styles.controlsBar,
            isCompact ? styles.controlsBarStacked : undefined,
            {
              backgroundColor: colors.canvasSubtle,
              borderColor: colors.border,
            },
          ]}
        >
          <View style={styles.sliderCol}>
            <Slider
              label="Confidence Threshold"
              value={Math.round(confidenceThreshold * 100)}
              onValueChange={(pct) => setConfidenceThreshold(pct / 100)}
              min={50}
              max={95}
              step={1}
              valueSuffix="%"
              helperText="Filters visible boxes live"
            />
          </View>

          <View
            style={[
              styles.runActionCol,
              isCompact ? styles.runActionColFull : undefined,
            ]}
          >
            <Button
              size="lg"
              variant="default"
              fullWidth={isCompact}
              loading={isAnalyzing}
              disabled={!imageUri}
              leftIcon={
                <Sparkles size={16} color={colors.primaryForeground} />
              }
              onPress={() => {
                void handleRunAiInspection();
              }}
            >
              {isAnalyzing
                ? t('inspect.scanning')
                : aiOutput
                  ? 'Re-run AI Inspection'
                  : t('inspect.runAiScan')}
            </Button>
          </View>
        </View>

        {/* Post-Inference Telemetry Strip */}
        {aiOutput ? (
          <View
            style={[
              styles.telemetryCard,
              {
                backgroundColor: colors.canvasSubtle,
                borderColor: colors.border,
              },
            ]}
          >
            <View style={styles.telemetryGrid}>
              <TelemetryMetric
                icon={<Cpu size={13} color={colors.mutedForeground} />}
                label="Provider"
                value={providerDisplayName(aiOutput.providerUsed)}
              />
              <TelemetryMetric
                icon={<Clock size={13} color={colors.mutedForeground} />}
                label="Latency"
                value={`${aiOutput.inferenceMs} ms`}
                mono
              />
              <TelemetryMetric
                icon={<Sparkles size={13} color={colors.mutedForeground} />}
                label="Model Version"
                value={aiOutput.modelVersion}
                mono
              />
              <TelemetryMetric
                icon={<ShieldAlert size={13} color={colors.mutedForeground} />}
                label="Detected"
                value={`${visibleDefects.length} active`}
                mono
              />
            </View>

            <Separator />

            <View style={styles.telemetrySummaryRow}>
              <Text
                style={[
                  TYPOGRAPHY.caption,
                  { color: colors.foreground, flex: 1, lineHeight: 18 },
                ]}
              >
                <Text
                  style={{ fontWeight: '600', color: colors.mutedForeground }}
                >
                  AI Summary:{' '}
                </Text>
                {aiOutput.qualitySummary}
              </Text>
              {aiOutput.fallbackTriggered ? (
                <Badge variant="warning" size="sm">
                  Edge Fallback
                </Badge>
              ) : null}
            </View>
          </View>
        ) : null}

        {/* Subtle Desktop Web Keyboard Shortcuts Hint Bar */}
        {Platform.OS === 'web' && isWide ? (
          <View
            style={[
              styles.shortcutBar,
              {
                backgroundColor: colors.canvasSubtle,
                borderColor: colors.border,
              },
            ]}
          >
            <Keyboard size={13} color={colors.mutedForeground} />
            <ShortcutChip keyLabel="Space" action="Run AI" />
            <ShortcutChip keyLabel="C" action="Confirm" />
            <ShortcutChip keyLabel="R" action="Reject" />
            <ShortcutChip keyLabel="G" action="Grid" />
            <ShortcutChip keyLabel="H" action="Heatmap" />
            <ShortcutChip keyLabel="D" action="Draw Box" />
          </View>
        ) : null}
      </CardContent>
    </Card>
  );

  const metadataCard = (
    <Card>
      <CardHeader bordered>
        <CardTitle>Inspection Context</CardTitle>
        <CardDescription>
          Target equipment asset, ISO SOP template, and production shift.
        </CardDescription>
      </CardHeader>

      <CardContent style={styles.formStack}>
        <Select<string>
          label={t('inspect.selectAsset')}
          modalTitle="Select Industrial Asset"
          searchable
          searchPlaceholder="Search asset code, name, or plant..."
          value={selectedAsset?.id}
          onValueChange={(nextAssetId) => setSelectedAssetId(nextAssetId)}
          options={assetOptions}
        />

        <Select<string>
          label={t('inspect.selectChecklist')}
          modalTitle="Select SOP Checklist Template"
          value={activeChecklist?.id}
          onValueChange={(nextChecklistId) =>
            setSelectedChecklistId(nextChecklistId)
          }
          options={checklistOptions}
        />

        <View style={styles.shiftField}>
          <Text style={[TYPOGRAPHY.label, { color: colors.foreground }]}>
            Inspection Shift
          </Text>
          <SegmentedTabs<InspectorShift>
            options={SHIFT_OPTIONS}
            value={shift}
            onValueChange={setShift}
            fullWidth
          />
        </View>
      </CardContent>
    </Card>
  );

  const sopChecklistCard = (
    <Card>
      <CardHeader
        bordered
        right={
          <Button
            variant="outline"
            size="sm"
            disabled={allChecklistPassed}
            leftIcon={
              <CheckCheck
                size={14}
                color={
                  allChecklistPassed
                    ? colors.status.success.solid
                    : colors.foreground
                }
              />
            }
            onPress={handlePassAllChecklist}
          >
            {allChecklistPassed ? 'All Passed' : 'Pass All'}
          </Button>
        }
      >
        <View style={styles.sopTitleRow}>
          <ClipboardList size={16} color={colors.mutedForeground} />
          <CardTitle style={{ flexShrink: 1 }}>SOP Checklist</CardTitle>
          <Badge
            variant={allChecklistPassed ? 'success' : 'warning'}
            size="sm"
          >
            {`${passedChecklistCount}/${checklistResults.length} Pass`}
          </Badge>
        </View>
        <CardDescription>
          {activeChecklist
            ? `${activeChecklist.name} · ${activeChecklist.standard}`
            : 'Standard operating verification points'}
        </CardDescription>
      </CardHeader>

      <CardContent style={styles.sopBody}>
        {checklistResults.map((item, idx) => {
          const passed = Boolean(item.passed);
          return (
            <View
              key={item.id}
              style={[
                styles.sopRow,
                idx > 0
                  ? { borderTopWidth: 1, borderTopColor: colors.border }
                  : undefined,
              ]}
            >
              <View style={styles.sopTextCol}>
                <View style={styles.sopCodeRow}>
                  <Text
                    style={[
                      TYPOGRAPHY.mono,
                      {
                        color: colors.mutedForeground,
                        fontSize: 11,
                        fontWeight: '600',
                      },
                    ]}
                  >
                    {item.code}
                  </Text>
                  <Text
                    style={[
                      TYPOGRAPHY.micro,
                      { color: colors.subtleForeground },
                    ]}
                  >
                    · {item.standard}
                  </Text>
                  {item.required ? (
                    <Badge variant="outline" size="sm" rounded="md">
                      Req
                    </Badge>
                  ) : null}
                </View>

                <Text
                  style={[
                    TYPOGRAPHY.bodySm,
                    { color: colors.foreground, marginTop: 3 },
                  ]}
                >
                  {item.title}
                </Text>
              </View>

              <View style={styles.sopSwitchCol}>
                <Badge
                  variant={item.passed === undefined ? 'secondary' : passed ? 'success' : 'destructive'}
                  size="sm"
                  rounded="md"
                >
                  {item.passed === undefined ? 'PENDING' : passed ? 'PASS' : 'FAIL'}
                </Badge>
                <Switch
                  checked={passed}
                  onCheckedChange={(next) =>
                    handleToggleChecklistItem(item.id, next)
                  }
                />
              </View>
            </View>
          );
        })}
      </CardContent>
    </Card>
  );

  const defectReviewSection = (
    <DefectReviewPanel
      defects={defects}
      confidenceThreshold={confidenceThreshold}
      selectedDefectId={selectedDefectId}
      onSelectDefect={setSelectedDefectId}
      onReviewDefect={handleReviewDefect}
      onAddManualDefect={handleAddManualDefect}
      hasRunAi={Boolean(aiOutput)}
      pendingDrawnBbox={pendingDrawnBbox}
      onClearDrawnBbox={() => setPendingDrawnBbox(null)}
      scaleMmWidth={scaleMmWidth}
      unitSystem={aiConfig.unitSystem}
      aspectRatio={canvasAspectRatio}
    />
  );

  const dispositionSignOffCard = (
    <Card>
      <CardHeader
        bordered
        right={
          <View style={styles.signOffBadges}>
            {aiConfig.offlineMode ? (
              <Badge
                variant="warning"
                size="sm"
                icon={
                  <WifiOff
                    size={11}
                    color={colors.status.warning.foreground}
                  />
                }
              >
                {t('nav.offline')}
              </Badge>
            ) : null}
            <Badge
              variant={statusToBadgeVariant(effectiveStatus)}
              size="sm"
              dot
            >
              {statusLabel(effectiveStatus)}
            </Badge>
          </View>
        }
      >
        <CardTitle>{t('inspect.signatureTitle')}</CardTitle>
        <CardDescription>
          Auto-recommended from AI + HITL review. Sign digitally to issue an
          ISO-traceable certificate.
        </CardDescription>
      </CardHeader>

      <CardContent style={styles.formStack}>
        {/* Disposition Segmented Cards */}
        <View style={styles.shiftField}>
          <View style={styles.dispositionHeaderRow}>
            <Text style={[TYPOGRAPHY.label, { color: colors.foreground }]}>
              Final Lot Disposition
            </Text>
            {dispositionOverridden ? (
              <Pressable
                onPress={() => {
                  setDispositionOverridden(false);
                  setDisposition(recommendedDisposition);
                }}
              >
                <Text
                  style={[
                    TYPOGRAPHY.micro,
                    {
                      color: colors.mutedForeground,
                      textDecorationLine: 'underline',
                    },
                  ]}
                >
                  Restore AI recommendation
                </Text>
              </Pressable>
            ) : null}
          </View>

          <View style={styles.dispositionGrid}>
            {DISPOSITION_CHOICES.map((choice) => {
              const isSelected = disposition === choice.value;
              const isRecommended = recommendedDisposition === choice.value;
              const toneSet = colors.status[choice.tone];
              return (
                <Pressable
                  key={choice.value}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: isSelected }}
                  onPress={() => {
                    setDisposition(choice.value);
                    setDispositionOverridden(
                      choice.value !== recommendedDisposition
                    );
                  }}
                  style={[
                    styles.dispositionPill,
                    {
                      backgroundColor: isSelected
                        ? toneSet.background
                        : colors.card,
                      borderColor: isSelected ? toneSet.solid : colors.border,
                      borderWidth: isSelected ? 1.5 : 1,
                    },
                    Platform.OS === 'web' ? styles.webPointer : undefined,
                  ]}
                >
                  <View style={styles.dispositionPillTop}>
                    {choice.tone === 'success' ? (
                      <CheckCircle2
                        size={14}
                        color={
                          isSelected ? toneSet.solid : colors.mutedForeground
                        }
                      />
                    ) : choice.tone === 'destructive' ? (
                      <ShieldAlert
                        size={14}
                        color={
                          isSelected ? toneSet.solid : colors.mutedForeground
                        }
                      />
                    ) : (
                      <Wrench
                        size={14}
                        color={
                          isSelected ? toneSet.solid : colors.mutedForeground
                        }
                      />
                    )}
                    <Text
                      numberOfLines={1}
                      style={[
                        TYPOGRAPHY.label,
                        {
                          color: isSelected
                            ? toneSet.foreground
                            : colors.foreground,
                          fontWeight: isSelected ? '600' : '500',
                          flexShrink: 1,
                        },
                      ]}
                    >
                      {t(choice.labelKey)}
                    </Text>
                  </View>

                  <Text
                    numberOfLines={1}
                    style={[
                      TYPOGRAPHY.micro,
                      {
                        color: isSelected
                          ? toneSet.foreground
                          : colors.mutedForeground,
                        opacity: isSelected ? 0.9 : 1,
                      },
                    ]}
                  >
                    {isRecommended ? 'AI Recommended' : choice.shortDesc}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <TextArea
          label="Inspector Summary & Containment Note"
          value={summaryNote}
          onChangeText={setSummaryNote}
          placeholder="Document lot/batch ID, gauge measurements, or NCR containment directives..."
          maxLength={400}
          showCount
          minHeight={82}
        />

        {/* v2.0 Digital SVG Signature Pad */}
        <SignaturePad
          value={signatureDataUri}
          onChange={setSignatureDataUri}
          signerName={aiConfig.inspectorName || 'Eng. Minh Nguyen'}
          signerRole={t(`roles.${aiConfig.activeRole}`)}
          clearLabel={t('inspect.signatureClear')}
          placeholder={t('inspect.signatureHint')}
          height={132}
        />

        <View
          style={[
            styles.signOffMetaBar,
            {
              backgroundColor: colors.canvasSubtle,
              borderColor: colors.border,
            },
          ]}
        >
          <Text style={[TYPOGRAPHY.caption, { color: colors.mutedForeground }]}>
            Role:{' '}
            <Text style={{ color: colors.foreground, fontWeight: '600' }}>
              {t(`roles.${aiConfig.activeRole}`)}
            </Text>
          </Text>
          <Text style={[TYPOGRAPHY.caption, { color: colors.mutedForeground }]}>
            FOV Scale:{' '}
            <Text
              style={[
                TYPOGRAPHY.mono,
                { color: colors.foreground, fontWeight: '600' },
              ]}
            >
              {`${scaleMmWidth} mm`}
            </Text>
          </Text>
        </View>
      </CardContent>

      <CardFooter bordered style={styles.signOffFooter}>
        <Button
          variant="default"
          size="lg"
          fullWidth
          leftIcon={<FileCheck2 size={16} color={colors.primaryForeground} />}
          onPress={handleSaveInspection}
        >
          {t('inspect.saveInspection')}
        </Button>

        {savedRecord ? (
          <Button
            variant="outline"
            size="md"
            fullWidth
            rightIcon={<ArrowUpRight size={15} color={colors.foreground} />}
            onPress={() => router.push(`/inspection/${savedRecord.id}`)}
          >
            {`View Certificate (${savedRecord.code})`}
          </Button>
        ) : null}
      </CardFooter>
    </Card>
  );

  // ---- Batch Lot AQL View ----
  const batchAqlView = (
    <View style={styles.batchRoot}>
      <View style={isWide ? styles.wideGrid : styles.mobileStack}>
        {/* Batch Config & Queue Column */}
        <View style={isWide ? styles.leftColumn : styles.mobileStack}>
          <Card>
            <CardHeader
              bordered
              right={
                <View style={styles.aqlLimitBadges}>
                  <Badge variant="success" size="sm">
                    {`Ac ≤ ${previewAqlLimits.acceptLimit}`}
                  </Badge>
                  <Badge variant="destructive" size="sm">
                    {`Re ≥ ${previewAqlLimits.rejectLimit}`}
                  </Badge>
                </View>
              }
            >
              <CardTitle>{t('batch.title')}</CardTitle>
              <CardDescription>
                Configure production lot metadata and ISO 2859-1 single-sampling
                acceptance strictness.
              </CardDescription>
            </CardHeader>

            <CardContent style={styles.formStack}>
              <View style={isCompact ? styles.mobileStack : styles.batchRow2Col}>
                <View style={styles.flex1}>
                  <Input
                    label={t('batch.lotCode')}
                    value={batchLotCode}
                    onChangeText={setBatchLotCode}
                    placeholder="LOT-2026-042"
                  />
                </View>
                <View style={styles.flex1}>
                  <Select<string>
                    label={t('inspect.selectAsset')}
                    modalTitle="Select Lot Target Asset"
                    searchable
                    value={selectedAsset?.id}
                    onValueChange={setSelectedAssetId}
                    options={assetOptions}
                  />
                </View>
              </View>

              <View style={styles.shiftField}>
                <Text style={[TYPOGRAPHY.label, { color: colors.foreground }]}>
                  {t('batch.aqlLevel')}
                </Text>
                <SegmentedTabs<AqlLevel>
                  options={AQL_OPTIONS}
                  value={aqlLevel}
                  onValueChange={(next) => {
                    setAqlLevel(next);
                    setBatchSummary(null);
                    setBatchCommitted(false);
                  }}
                  fullWidth={!isCompact}
                  scrollable={isCompact}
                />
              </View>
            </CardContent>
          </Card>

          <Card>
            <CardHeader
              bordered
              right={
                <View style={styles.acquisitionActions}>
                  <Button
                    variant="outline"
                    size="sm"
                    leftIcon={<Plus size={14} color={colors.foreground} />}
                    onPress={() => {
                      void handleBatchAddPhoto();
                    }}
                  >
                    Add Photo
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onPress={handleBatchLoadAllSpecimens}
                  >
                    {t('batch.addSpecimens')}
                  </Button>
                </View>
              }
            >
              <View style={styles.canvasTitleRow}>
                <CardTitle>Lot Sample Queue</CardTitle>
                <Badge variant="secondary" size="sm">
                  {`${batchQueue.length} Samples`}
                </Badge>
              </View>
              <CardDescription>
                Each sample runs through the active AI pipeline and counts
                toward ISO 2859-1 Accept/Reject limits.
              </CardDescription>
            </CardHeader>

            <CardContent style={styles.batchQueueContent}>
              {batchQueue.length === 0 ? (
                <Alert
                  variant="info"
                  title="Lot queue is empty"
                  description="Add photos or reload the 4 calibrated industrial specimens to run a batch AQL inspection."
                />
              ) : (
                <View style={styles.batchQueueList}>
                  {batchQueue.map((item, idx) => (
                    <View
                      key={item.id}
                      style={[
                        styles.batchQueueRow,
                        {
                          backgroundColor: colors.canvasSubtle,
                          borderColor: colors.border,
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.batchThumbWrap,
                          { borderColor: colors.border },
                        ]}
                      >
                        <Image
                          source={{ uri: item.imageUri }}
                          style={styles.specimenThumb}
                          resizeMode="cover"
                        />
                      </View>
                      <View style={styles.batchQueueMeta}>
                        <Text
                          numberOfLines={1}
                          style={[
                            TYPOGRAPHY.label,
                            { color: colors.foreground, fontWeight: '500' },
                          ]}
                        >
                          {`${idx + 1}. ${item.fileName}`}
                        </Text>
                        <Text
                          style={[
                            TYPOGRAPHY.micro,
                            { color: colors.mutedForeground },
                          ]}
                        >
                          {item.specimenId
                            ? `Calibrated Specimen · ${item.specimenId}`
                            : 'Custom Uploaded Lot Image'}
                        </Text>
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Remove ${item.fileName}`}
                        disabled={isBatchRunning}
                        onPress={() => handleRemoveBatchItem(item.id)}
                        style={[
                          styles.removeBtn,
                          { borderColor: colors.border },
                          Platform.OS === 'web' ? styles.webPointer : undefined,
                        ]}
                      >
                        <Trash2 size={14} color={colors.mutedForeground} />
                      </Pressable>
                    </View>
                  ))}
                </View>
              )}

              {isBatchRunning && batchProgress ? (
                <Progress
                  value={batchProgress.done}
                  max={Math.max(1, batchProgress.total)}
                  tone="info"
                  label={t('batch.running', {
                    done: batchProgress.done,
                    total: batchProgress.total,
                  })}
                  showValue
                />
              ) : null}
            </CardContent>

            <CardFooter bordered>
              <Button
                variant="default"
                size="lg"
                fullWidth
                loading={isBatchRunning}
                disabled={batchQueue.length === 0 || !selectedAsset}
                leftIcon={
                  <PackageCheck size={16} color={colors.primaryForeground} />
                }
                onPress={() => {
                  void handleRunBatchAql();
                }}
              >
                {isBatchRunning && batchProgress
                  ? t('batch.running', {
                      done: batchProgress.done,
                      total: batchProgress.total,
                    })
                  : t('batch.runBatch')}
              </Button>
            </CardFooter>
          </Card>
        </View>

        {/* ISO 2859-1 Verdict & Per-Item Results Column */}
        <View style={isWide ? styles.rightColumn : styles.mobileStack}>
          {batchSummary ? (
            <>
              <Card>
                <CardHeader
                  bordered
                  right={
                    <Badge
                      variant={
                        batchSummary.lotDecision === 'ACCEPT'
                          ? 'success'
                          : 'destructive'
                      }
                      size="md"
                      dot
                    >
                      {batchSummary.lotDecision === 'ACCEPT'
                        ? t('batch.decisionAccept')
                        : t('batch.decisionReject')}
                    </Badge>
                  }
                >
                  <CardTitle>{`ISO 2859-1 Verdict · ${batchSummary.lotCode}`}</CardTitle>
                  <CardDescription>
                    {`${batchSummary.assetName} · AQL ${batchSummary.aqlLevel}`}
                  </CardDescription>
                </CardHeader>

                <CardContent style={styles.verdictBody}>
                  <View style={styles.verdictMetricsGrid}>
                    <VerdictStat
                      label={t('batch.sampleSize')}
                      value={String(batchSummary.sampleSize)}
                    />
                    <VerdictStat
                      label={t('batch.acceptLimit')}
                      value={String(batchSummary.acceptLimit)}
                      tone="success"
                    />
                    <VerdictStat
                      label={t('batch.rejectLimit')}
                      value={String(batchSummary.rejectLimit)}
                      tone="destructive"
                    />
                    <VerdictStat
                      label={t('batch.passed')}
                      value={String(batchSummary.passedCount)}
                      tone="success"
                    />
                    <VerdictStat
                      label={t('batch.failed')}
                      value={String(batchSummary.failedCount)}
                      tone={batchSummary.failedCount > 0 ? 'destructive' : 'default'}
                    />
                  </View>

                  <Alert
                    variant={
                      batchSummary.lotDecision === 'ACCEPT'
                        ? 'success'
                        : 'destructive'
                    }
                    title={
                      batchSummary.lotDecision === 'ACCEPT'
                        ? 'Lot Meets ISO 2859-1 Acceptance Threshold'
                        : 'Lot Exceeds AQL Rejection Limit — Quarantine Required'
                    }
                    description={
                      batchSummary.lotDecision === 'ACCEPT'
                        ? `${batchSummary.failedCount} non-conforming unit(s) within Ac ≤ ${batchSummary.acceptLimit}. Lot cleared for downstream release.`
                        : `${batchSummary.failedCount} non-conforming unit(s) reached Re ≥ ${batchSummary.rejectLimit}. Commit failed specimens as NCRs for containment.`
                    }
                  />
                </CardContent>

                <CardFooter bordered style={styles.signOffFooter}>
                  <Button
                    variant={
                      batchSummary.failedCount > 0 ? 'destructive' : 'default'
                    }
                    size="md"
                    fullWidth
                    disabled={batchCommitted}
                    leftIcon={
                      <FileCheck2 size={15} color="#FFFFFF" />
                    }
                    onPress={handleCommitBatchNcrs}
                  >
                    {batchCommitted
                      ? 'Committed to Compliance Ledger'
                      : batchSummary.failedCount > 0
                        ? `Commit ${batchSummary.failedCount} Failed as NCRs`
                        : 'Archive Accepted Lot Run'}
                  </Button>

                  {batchCommitted ? (
                    <Button
                      variant="outline"
                      size="sm"
                      fullWidth
                      rightIcon={
                        <ArrowUpRight size={14} color={colors.foreground} />
                      }
                      onPress={() => router.push('/inspections?tab=ncr')}
                    >
                      Open NCR Compliance Queue
                    </Button>
                  ) : null}
                </CardFooter>
              </Card>

              {/* Per-Item Batch Result Cards */}
              <Card>
                <CardHeader bordered>
                  <CardTitle>Sample-by-Sample Findings</CardTitle>
                  <CardDescription>
                    Tap any sample to inspect its bounding boxes in Single
                    Specimen mode.
                  </CardDescription>
                </CardHeader>
                <CardContent style={styles.batchResultsList}>
                  {batchSummary.items.map((item) => (
                    <View
                      key={item.id}
                      style={[
                        styles.batchResultCard,
                        {
                          backgroundColor: colors.canvasSubtle,
                          borderColor: colors.border,
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.batchThumbWrap,
                          { borderColor: colors.border },
                        ]}
                      >
                        <Image
                          source={{ uri: item.imageUri }}
                          style={styles.specimenThumb}
                          resizeMode="cover"
                        />
                      </View>

                      <View style={styles.batchResultInfo}>
                        <View style={styles.batchResultTop}>
                          <Text
                            numberOfLines={1}
                            style={[
                              TYPOGRAPHY.label,
                              { color: colors.foreground, fontWeight: '600', flex: 1 },
                            ]}
                          >
                            {item.fileName}
                          </Text>
                          <Badge
                            variant={statusToBadgeVariant(item.status)}
                            size="sm"
                            dot
                          >
                            {statusLabel(item.status)}
                          </Badge>
                        </View>

                        <View style={styles.batchResultMetaRow}>
                          <Text
                            style={[
                              TYPOGRAPHY.micro,
                              { color: colors.mutedForeground },
                            ]}
                          >
                            {`${item.defectCount} defect${item.defectCount === 1 ? '' : 's'} · ${Math.round(item.overallConfidence * 100)}% conf · ${item.inferenceMs} ms`}
                          </Text>
                          <Pressable
                            onPress={() => handleOpenBatchItemInSingle(item)}
                            style={Platform.OS === 'web' ? styles.webPointer : undefined}
                          >
                            <Text
                              style={[
                                TYPOGRAPHY.micro,
                                {
                                  color: colors.foreground,
                                  fontWeight: '600',
                                  textDecorationLine: 'underline',
                                },
                              ]}
                            >
                              Inspect
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    </View>
                  ))}
                </CardContent>
              </Card>
            </>
          ) : (
            <Card>
              <CardHeader bordered>
                <CardTitle>ISO 2859-1 Verdict Preview</CardTitle>
                <CardDescription>
                  Run Batch AQL Inspection to evaluate all queued lot samples
                  and compute ACCEPT / REJECT disposition.
                </CardDescription>
              </CardHeader>
              <CardContent style={styles.verdictBody}>
                <View style={styles.verdictMetricsGrid}>
                  <VerdictStat
                    label={t('batch.sampleSize')}
                    value={String(batchQueue.length)}
                  />
                  <VerdictStat
                    label={t('batch.acceptLimit')}
                    value={String(previewAqlLimits.acceptLimit)}
                    tone="success"
                  />
                  <VerdictStat
                    label={t('batch.rejectLimit')}
                    value={String(previewAqlLimits.rejectLimit)}
                    tone="destructive"
                  />
                </View>
                <Alert
                  variant="info"
                  title="Ready for Multi-Sample AI Batch Evaluation"
                  description={`Under AQL ${aqlLevel} with n = ${batchQueue.length}, the lot is accepted if failed samples ≤ ${previewAqlLimits.acceptLimit} and rejected at ≥ ${previewAqlLimits.rejectLimit}.`}
                />
              </CardContent>
            </Card>
          )}
        </View>
      </View>
    </View>
  );

  return (
    <AppShell
      eyebrow={t('inspect.title')}
      title={t('inspect.title')}
      subtitle={
        selectedAsset
          ? `${selectedAsset.code} · ${selectedAsset.name} (${selectedPlant?.name ?? 'Plant'})`
          : t('inspect.subtitle')
      }
      badge={
        <View style={styles.headerBadges}>
          <Badge variant="secondary" size="sm" dot>
            {providerDisplayName(aiConfig.provider)}
          </Badge>
          {aiConfig.provider === 'edge_local' ? <Badge variant="warning" size="sm">Simulated</Badge> : null}
          {aiConfig.offlineMode ? (
            <Badge
              variant="warning"
              size="sm"
              icon={
                <WifiOff size={11} color={colors.status.warning.foreground} />
              }
            >
              {t('nav.offline')}
            </Badge>
          ) : null}
        </View>
      }
      rightActions={
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Button size="sm" onPress={() => router.push('/trained-inspection')}>
            {aiConfig.language === 'vi' ? 'Kiểm định AI thực tế' : 'Trained AI inspection'}
          </Button>
          <Button variant="outline" size="sm" leftIcon={<RotateCcw size={14} color={colors.foreground} />} onPress={handleResetStudio}>
            {t('common.reset')}
          </Button>
        </View>
      }
      headerBottom={
        <SegmentedTabs<StudioMode>
          value={studioMode}
          onValueChange={setStudioMode}
          options={[
            { value: 'single', label: t('inspect.mode.single') },
            {
              value: 'batch',
              label: t('inspect.mode.batch'),
              badge: batchQueue.length,
            },
          ]}
        />
      }
      showHeaderBorder
    >
      {studioMode === 'batch' ? (
        batchAqlView
      ) : (
        <>
          {completionBanner}

          {isWide ? (
            /* Desktop / Tablet >= 960px: Crisp 2-Column Pro Industrial Studio */
            <View style={styles.wideGrid}>
              <View style={styles.leftColumn}>
                {acquisitionCard}
                {canvasStudioCard}
                {sopChecklistCard}
              </View>

              <View style={styles.rightColumn}>
                {metadataCard}
                {defectReviewSection}
                {dispositionSignOffCard}
              </View>
            </View>
          ) : (
            /* Mobile < 960px: Natural Sequential Inspection Flow */
            <View style={styles.mobileStack}>
              {acquisitionCard}
              {canvasStudioCard}
              {defectReviewSection}
              {metadataCard}
              {sopChecklistCard}
              {dispositionSignOffCard}
            </View>
          )}
        </>
      )}

      {/* v2.0 Cross-Platform Live Camera Modal (Web getUserMedia + Native CameraView) */}
      <LiveCameraModal
        open={cameraModalOpen}
        onOpenChange={setCameraModalOpen}
        onCapture={handleLiveCameraCapture}
        onFallbackUpload={() => {
          void handleUploadPhoto();
        }}
      />
    </AppShell>
  );
}

interface OverlayTogglePillProps {
  label: string;
  active: boolean;
  icon: React.ReactNode;
  accentColor?: string;
  onPress: () => void;
}

function OverlayTogglePill({
  label,
  active,
  icon,
  accentColor,
  onPress,
}: OverlayTogglePillProps): React.JSX.Element {
  const { colors } = useTheme();
  const activeBg = accentColor ?? colors.primary;
  const activeFg = accentColor ? '#FFFFFF' : colors.primaryForeground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[
        styles.togglePill,
        {
          backgroundColor: active ? activeBg : colors.card,
          borderColor: active ? activeBg : colors.border,
        },
        Platform.OS === 'web' ? styles.webPointer : undefined,
      ]}
    >
      {icon}
      <Text
        style={[
          TYPOGRAPHY.caption,
          {
            color: active ? activeFg : colors.foreground,
            fontWeight: '500',
          },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

interface TelemetryMetricProps {
  icon: React.ReactNode;
  label: string;
  value: string;
  mono?: boolean;
}

function TelemetryMetric({
  icon,
  label,
  value,
  mono = false,
}: TelemetryMetricProps): React.JSX.Element {
  const { colors } = useTheme();
  return (
    <View style={styles.telemetryCell}>
      <View style={styles.telemetryLabelRow}>
        {icon}
        <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
          {label}
        </Text>
      </View>
      <Text
        numberOfLines={1}
        style={[
          mono ? TYPOGRAPHY.mono : TYPOGRAPHY.label,
          {
            color: colors.foreground,
            fontWeight: '600',
            fontVariant: ['tabular-nums'],
          },
        ]}
      >
        {value}
      </Text>
    </View>
  );
}

interface ShortcutChipProps {
  keyLabel: string;
  action: string;
}

function ShortcutChip({ keyLabel, action }: ShortcutChipProps): React.JSX.Element {
  const { colors } = useTheme();
  return (
    <View style={styles.shortcutItem}>
      <View
        style={[
          styles.kbdPill,
          { backgroundColor: colors.card, borderColor: colors.borderStrong },
        ]}
      >
        <Text
          style={[
            TYPOGRAPHY.mono,
            { color: colors.foreground, fontSize: 10.5, fontWeight: '600' },
          ]}
        >
          {keyLabel}
        </Text>
      </View>
      <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
        {action}
      </Text>
    </View>
  );
}

interface VerdictStatProps {
  label: string;
  value: string;
  tone?: 'default' | 'success' | 'destructive';
}

function VerdictStat({
  label,
  value,
  tone = 'default',
}: VerdictStatProps): React.JSX.Element {
  const { colors } = useTheme();
  const valueColor =
    tone === 'success'
      ? colors.status.success.foreground
      : tone === 'destructive'
        ? colors.status.destructive.foreground
        : colors.foreground;

  return (
    <View
      style={[
        styles.verdictStatBox,
        {
          backgroundColor: colors.canvasSubtle,
          borderColor: colors.border,
        },
      ]}
    >
      <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
        {label}
      </Text>
      <Text
        style={[
          TYPOGRAPHY.h2,
          {
            color: valueColor,
            fontVariant: ['tabular-nums'],
            marginTop: 2,
          },
        ]}
      >
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  headerBadges: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  wideGrid: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 20,
  },
  leftColumn: {
    flex: 1.28,
    minWidth: 0,
    gap: 18,
  },
  rightColumn: {
    flex: 0.92,
    minWidth: 0,
    gap: 18,
  },
  mobileStack: {
    gap: 16,
  },
  flex1: {
    flex: 1,
    minWidth: 0,
  },
  acquisitionActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  acquisitionContent: {
    paddingTop: 14,
    gap: 10,
  },
  specimenStrip: {
    flexDirection: 'row',
    gap: 10,
    paddingBottom: 2,
  },
  specimenChip: {
    width: 196,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 8,
    borderRadius: RADIUS.lg,
  },
  specimenThumbWrap: {
    width: 48,
    height: 36,
    borderRadius: RADIUS.sm,
    overflow: 'hidden',
    borderWidth: 1,
    flexShrink: 0,
  },
  specimenThumb: {
    width: '100%',
    height: '100%',
  },
  specimenChipMeta: {
    flex: 1,
    minWidth: 0,
  },
  customImageBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  customImageLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  clearCustomBtn: {
    padding: 4,
    borderRadius: RADIUS.xs,
  },
  canvasHeaderBlock: {
    gap: 8,
  },
  canvasTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  workbenchToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  overlayToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  togglePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5.5,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  zoomGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 2.5,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    gap: 2,
  },
  zoomIcon: {
    marginLeft: 5,
    marginRight: 2,
  },
  zoomBtn: {
    paddingHorizontal: 7,
    paddingVertical: 3.5,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
  },
  canvasCardBody: {
    paddingTop: 14,
    gap: 14,
  },
  curtainSliderBox: {
    padding: 12,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  controlsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    padding: 14,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  controlsBarStacked: {
    flexDirection: 'column',
    alignItems: 'stretch',
  },
  sliderCol: {
    flex: 1,
    minWidth: 0,
  },
  runActionCol: {
    flexShrink: 0,
    justifyContent: 'center',
  },
  runActionColFull: {
    width: '100%',
  },
  telemetryCard: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: 12,
    gap: 10,
  },
  telemetryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  telemetryCell: {
    flex: 1,
    minWidth: 115,
    gap: 3,
  },
  telemetryLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  telemetrySummaryRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  shortcutBar: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  shortcutItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  kbdPill: {
    paddingHorizontal: 5.5,
    paddingVertical: 1.5,
    borderRadius: RADIUS.xs,
    borderWidth: 1,
  },
  formStack: {
    paddingTop: 14,
    gap: 14,
  },
  shiftField: {
    gap: 6,
  },
  sopTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  sopBody: {
    paddingTop: 4,
    paddingBottom: 10,
  },
  sopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 11,
  },
  sopTextCol: {
    flex: 1,
    minWidth: 0,
  },
  sopCodeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  sopSwitchCol: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  signOffBadges: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dispositionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  dispositionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  dispositionPill: {
    flex: 1,
    minWidth: 126,
    paddingHorizontal: 11,
    paddingVertical: 10,
    borderRadius: RADIUS.lg,
    gap: 4,
  },
  dispositionPillTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  signOffMetaBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  signOffFooter: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: 8,
  },
  batchRoot: {
    gap: 18,
  },
  aqlLimitBadges: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  batchRow2Col: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  batchQueueContent: {
    paddingTop: 14,
    gap: 14,
  },
  batchQueueList: {
    gap: 8,
  },
  batchQueueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 8,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  batchThumbWrap: {
    width: 52,
    height: 36,
    borderRadius: RADIUS.sm,
    overflow: 'hidden',
    borderWidth: 1,
    flexShrink: 0,
  },
  batchQueueMeta: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  removeBtn: {
    width: 30,
    height: 30,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  verdictBody: {
    paddingTop: 14,
    gap: 14,
  },
  verdictMetricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  verdictStatBox: {
    flex: 1,
    minWidth: 88,
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  batchResultsList: {
    paddingTop: 14,
    gap: 10,
  },
  batchResultCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  batchResultInfo: {
    flex: 1,
    minWidth: 0,
    gap: 5,
  },
  batchResultTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  batchResultMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  webPointer: {
    cursor: 'pointer',
  },
});
