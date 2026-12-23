import { useWorkspace } from '@/store/WorkspaceContext';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { Image, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { ArrowLeft, Camera, CheckCircle, Cpu, ImagePlus, RefreshCw } from 'lucide-react-native';
import { AppShell } from '@/components/layout/AppShell';
import { AnnotationDrawLayer } from '@/components/inspection/AnnotationDrawLayer';
import { LiveCameraModal } from '@/components/inspection/LiveCameraModal';
import { Alert, Badge, Button, ButtonTabStrip, Card, CardContent, CardHeader, CardTitle, Dialog, Input, Select, SignaturePad, Switch } from '@/components/ui';
import { VISUAL_CAUSE_UNVERIFIED, VISUAL_REVIEW_ACTION } from '@/data/trainedDefectProfiles';
import { useI18n } from '@/i18n/I18nProvider';
import { ComponentClasses, TemplateSchema, findingBoundingBox, inspectPhotoQuality, loadPatchCoreCategories, loadPatchCoreSamples, loadTrainedModels, loadTrainedSamples, prepareInspectionImage, runPatchCoreInspection, runTrainedInspection, sampleDataUri, type AssemblyTemplate, type ComponentRule, type PatchCoreCategory, type PatchCoreSample, type SurfaceProfile, type TrainedModel, type TrainedResult, type TrainedSample } from '@/services/trainedInspection';
import { useInspectionStore } from '@/store/InspectionContext';
import { useTheme } from '@/theme/ThemeProvider';
import { TYPOGRAPHY } from '@/theme/tokens';
import type { BoundingBox, DefectCategory, DefectReviewState, DefectSeverity, DetectedDefect, ImageQuality, InspectionRecord, TrainedInspectionMode } from '@/types/inspection';

const TEMPLATE_KEY = '@inspectai:trained-template:v1';
const MODES: { value: TrainedInspectionMode; en: string; vi: string }[] = [
  { value: 'surface', en: 'Surface inspection', vi: 'Bề mặt kim loại' },
  { value: 'structure', en: 'Structural inspection', vi: 'Cấu trúc chi tiết' },
  { value: 'assembly', en: 'Assembly verification', vi: 'Kiểm tra lắp ráp' },
  { value: 'electrical', en: 'Electrical connectors', vi: 'Đầu nối điện' },
];
const REGIONS = [
  { value: 'all', label: 'Whole image', vi: 'Toàn bộ ảnh', region: null },
  { value: 'left', label: 'Left half', vi: 'Nửa bên trái', region: { x: 0, y: 0, width: 0.5, height: 1 } },
  { value: 'right', label: 'Right half', vi: 'Nửa bên phải', region: { x: 0.5, y: 0, width: 0.5, height: 1 } },
  { value: 'top', label: 'Top half', vi: 'Nửa phía trên', region: { x: 0, y: 0, width: 1, height: 0.5 } },
  { value: 'bottom', label: 'Bottom half', vi: 'Nửa phía dưới', region: { x: 0, y: 0.5, width: 1, height: 0.5 } },
] as const;
const DEFAULT_TEMPLATE: AssemblyTemplate = { name: 'Fastener fixture', rules: [{ component: 'bolt', count: 4, region: null }, { component: 'large_nut', count: 4, region: null }], reject_unlisted: false };
const humanize = (value: string) => value.replace(/_/g, ' ');
const VI_CATEGORY_LABELS: Record<string, string> = {
  surface_crack: 'Vết nứt / rạn bề mặt',
  surface_inclusion: 'Tạp chất bề mặt',
  surface_patch: 'Mảng biến màu / lỗi bề mặt',
  surface_pitting: 'Rỗ bề mặt',
  rolled_in_scale: 'Vảy cán ép',
  surface_scratch: 'Vết trầy xước',
  missing_component: 'Thiếu linh kiện',
  extra_component: 'Thừa linh kiện',
  wrong_component: 'Sai chủng loại linh kiện',
  incorrect_assembly: 'Lắp sai vị trí quy định',
  structural_damage: 'Hư hỏng cấu trúc / biến dạng',
  connector_damage: 'Bất thường đầu nối / dây dẫn',
  surface_contamination: 'Bẩn / nhiễm bẩn bề mặt',
  long_lag_screw: 'Vít gỗ dài',
  lag_screw: 'Vít gỗ lục giác',
  wood_screw: 'Vít gỗ tiêu chuẩn',
  short_wood_screw: 'Vít gỗ ngắn',
  shiny_screw: 'Vít mạ sáng',
  black_screw: 'Vít đen',
  nut_type_7: 'Đai ốc loại 7',
  bolt: 'Bu-lông',
  large_nut: 'Đai ốc lớn',
  nut_type_10: 'Đai ốc loại 10',
  nut_type_11: 'Đai ốc loại 11',
  machine_screw: 'Vít máy',
  short_machine_screw: 'Vít máy ngắn',
};
const VI_PRODUCT_LINE_LABELS: Record<string, string> = {
  mpdd_connector: 'Đầu nối điện tiêu chuẩn',
  mvtec_ad_transistor: 'Linh kiện bán dẫn (Transistor)',
  mvtec_ad_cable: 'Dây cáp điện nhiều lõi',
  mvtec_loco_splicing_connectors: 'Cụm đầu nối bấm dây',
  mpdd_metal_plate: 'Tấm kim loại phẳng',
  mvtec_ad_metal_nut: 'Đai ốc kim loại',
  mpdd_bracket_brown: 'Giá đỡ kim loại sơn nâu',
  mpdd_bracket_white: 'Giá đỡ kim loại sơn trắng',
  mpdd_tubes: 'Ống kim loại định hình',
  mpdd_bracket_black: 'Giá đỡ kim loại sơn đen',
  mvtec_loco_screw_bag: 'Bộ túi phụ kiện ốc vít',
};
const VI_SEVERITY_LABELS: Record<DefectSeverity, string> = {
  minor: 'Nhẹ',
  major: 'Trung bình',
  critical: 'Nghiêm trọng',
};
const displayCategory = (value: string, isVi: boolean) => (isVi ? VI_CATEGORY_LABELS[value] ?? humanize(value) : humanize(value));
const displayProductLine = (category: string, fallback: string, isVi: boolean) => (isVi ? VI_PRODUCT_LINE_LABELS[category] ?? fallback : fallback);
type Photo = Awaited<ReturnType<typeof prepareInspectionImage>>;
type Correction = { category: DefectCategory; bbox: BoundingBox; severity: DefectSeverity; note: string };
type Draft = { id: string; angle: string; photo: Photo | null; result: TrainedResult | null; reviews: DefectReviewState[];
  manual: Correction[]; edits: Record<number, Correction>; sample?: string; quality?: ImageQuality; qualityNote: string };
const newDraft = (angle: string): Draft => ({ id: `view-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, angle, photo: null, result: null, reviews: [], manual: [], edits: {}, qualityNote: '' });
const labels: Record<TrainedInspectionMode, DefectCategory[]> = {
  surface: ['surface_crack', 'surface_inclusion', 'surface_patch', 'surface_pitting', 'rolled_in_scale', 'surface_scratch'],
  structure: ['structural_damage', 'surface_contamination'],
  assembly: ['missing_component', 'extra_component', 'wrong_component', 'incorrect_assembly'],
  electrical: ['connector_damage', 'missing_component', 'extra_component', 'wrong_component', 'incorrect_assembly', 'surface_contamination'],
};
const resetDraft = (draft: Draft): Draft => ({ ...draft, result: null, reviews: [], manual: [], edits: {} });


function Overlay({ box, color, label }: { box: BoundingBox; color: string; label: string }) {
  return <View pointerEvents="none" style={{ position: 'absolute', left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%`, borderWidth: 2, borderColor: color }}>
    <Text numberOfLines={1} style={{ color: '#fff', backgroundColor: color, fontSize: 10, paddingHorizontal: 3, alignSelf: 'flex-start' }}>{label}</Text>
  </View>;
}

export default function TrainedInspectionScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ taskId?: string; assetId?: string; mode?: string; profile?: string }>();
  const { snapshot } = useWorkspace();
  const task = snapshot?.tasks.find((item) => item.id === params.taskId);
  const [checklistAnswers, setChecklistAnswers] = useState<Record<string, boolean>>({});
  const { colors } = useTheme();
  const { lang } = useI18n();
  const vi = lang === 'vi';
  const { width } = useWindowDimensions();
  const { aiConfig, updateAiConfig, assets: allAssets, plants, addInspection, syncOfflineQueue, isSyncing, showToast, permissions } = useInspectionStore();
  const assets = allAssets.filter((asset) => asset.active !== false);
  const [mode, setMode] = useState<TrainedInspectionMode>(MODES.some((item) => item.value === params.mode) ? params.mode as TrainedInspectionMode : 'surface');
  const [surfaceProfile, setSurfaceProfile] = useState<SurfaceProfile>(params.profile==='expanded'?'expanded':'steel');
  const defaultAngle = vi ? 'Mặt trước' : 'Front';
  const [drafts, setDrafts] = useState<Draft[]>(() => [newDraft(defaultAngle)]);
  const [active, setActive] = useState(0);
  const draft = drafts[active] ?? drafts[0];
  const { photo, result, reviews, sample: selectedSample } = draft;
  const updateDraftFor = (id: string, patch: Partial<Draft> | ((draft: Draft) => Partial<Draft>)) =>
    setDrafts((previous) => previous.map((item) => item.id === id ? { ...item, ...(typeof patch === 'function' ? patch(item) : patch) } : item));
  const updateDraft = (patch: Partial<Draft> | ((draft: Draft) => Partial<Draft>)) => updateDraftFor(draft.id, patch);
  const setReviews = (change: (current: DefectReviewState[]) => DefectReviewState[]) => updateDraft((current) => ({ reviews: change(current.reviews) }));
  const [editor, setEditor] = useState<{ index: number | null; value: Correction; drawn: boolean } | null>(null);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [frameWidth, setFrameWidth] = useState(0);
  const [models, setModels] = useState<TrainedModel[]>([]);
  const [samples, setSamples] = useState<TrainedSample[]>([]);
  const [engine, setEngine] = useState<'yolo' | 'patchcore'>('yolo');
  const [patchCoreCategories, setPatchCoreCategories] = useState<PatchCoreCategory[]>([]);
  const [patchCoreCategory, setPatchCoreCategory] = useState<string>('');
  const [patchCoreSamples, setPatchCoreSamples] = useState<PatchCoreSample[]>([]);
  const [sensitivity, setSensitivity] = useState<'sensitive' | 'balanced' | 'strict'>('balanced');
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [template, setTemplate] = useState<AssemblyTemplate>(DEFAULT_TEMPLATE);
  const [templateLoaded, setTemplateLoaded] = useState(false);
  const [assetId, setAssetId] = useState(params.assetId ?? assets[0]?.id);
  const [signature, setSignature] = useState<string>();
  const [confirmed, setConfirmed] = useState(false);
  const [recordId, setRecordId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confidenceText, setConfidenceText] = useState('35');
  const [configExpanded, setConfigExpanded] = useState(false);
  const [pendingSwitch, setPendingSwitch] = useState<
    | { kind: 'mode'; next: TrainedInspectionMode }
    | { kind: 'profile'; next: SurfaceProfile }
    | { kind: 'engine'; next: 'yolo' | 'patchcore' }
    | { kind: 'category'; next: string }
    | null
  >(null);
  const lastTaskId = useRef<string | undefined>(undefined);
  const revision = useRef(0);
  const modelRequest = useRef(0);
  const photoRequest = useRef(0);
  const saved = useRef(false);
  const backend = aiConfig.backendUrl;
  const supportsPatchCore = mode === 'electrical' || mode === 'structure';
  const isPatchCore = supportsPatchCore && engine === 'patchcore';
  const selectedPatchCore = patchCoreCategories.find((item) => item.category === patchCoreCategory);
  const sensitivityMultiplier = sensitivity === 'sensitive' ? 0.85 : sensitivity === 'strict' ? 1.15 : 1.0;
  const selectedModel = models.find((model) => model.mode === mode);
  const confidence = Number(confidenceText) / 100;

  const clearResult = (all = true) => {
    revision.current += 1;
    saved.current = false;
    setDrafts((previous) => previous.map((item) => all || item.id === draft.id ? resetDraft(item) : item));
    setEditor(null); setSignature(undefined); setConfirmed(false); setRecordId(undefined); setError('');
  };

  useEffect(() => {
    if (params.taskId) { setTemplateLoaded(true); return; }
    void AsyncStorage.getItem(TEMPLATE_KEY).then((raw) => {
      if (raw) {
        const parsed = TemplateSchema.safeParse(JSON.parse(raw));
        if (parsed.success) setTemplate(parsed.data);
      }
    }).catch(() => {}).finally(() => setTemplateLoaded(true));
  }, []);

  useEffect(() => {
    if (!templateLoaded || params.taskId) return;
    const parsed = TemplateSchema.safeParse(template);
    if (parsed.success) void AsyncStorage.setItem(TEMPLATE_KEY, JSON.stringify(parsed.data)).catch(() => setError(vi ? 'Không lưu được mẫu kiểm định.' : 'Could not persist the template.'));
  }, [templateLoaded, template, vi]);

  useEffect(() => {
    if (task && task.id !== lastTaskId.current) {
      lastTaskId.current = task.id;
      clearResult(); setDrafts([newDraft(defaultAngle)]); setActive(0); setSurfaceProfile('steel'); setMode(task.mode); setAssetId(task.assetId); setChecklistAnswers({});
      const reference = TemplateSchema.safeParse(task.assemblyTemplate);
      if (reference.success) setTemplate(reference.data);
    } else if (!task) {
      lastTaskId.current = undefined;
    }
  }, [task?.id]);

  useEffect(() => {
    if (!task && !assetId && assets.length) setAssetId(assets[0].id);
  }, [task, assetId, assets]);

  const refreshModels = async () => {
    const token = ++modelRequest.current;
    try {
      const available = await loadTrainedModels(backend, surfaceProfile);
      if (token === modelRequest.current) { setModels(available); setError(''); }
    } catch (e) {
      if (token === modelRequest.current) { setModels([]); setError(e instanceof Error ? e.message : 'FastAPI unavailable'); }
    }
  };

  useEffect(() => { void refreshModels(); }, [backend, surfaceProfile]);
  useEffect(() => {
    let current = true;
    setSamples([]);
    void loadTrainedSamples(backend, mode, surfaceProfile).then((items) => { if (current) setSamples(items); }).catch(() => {});
    return () => { current = false; };
  }, [backend, mode, surfaceProfile]);

  useEffect(() => {
    let current = true;
    if (mode !== 'electrical' && mode !== 'structure') {
      setPatchCoreCategories([]);
      setPatchCoreCategory('');
      setPatchCoreSamples([]);
      return;
    }
    void loadPatchCoreCategories(backend, mode).then((items) => {
      if (!current) return;
      setPatchCoreCategories(items);
      setPatchCoreCategory((prev) => items.some((item) => item.category === prev) ? prev : (items[0]?.category ?? ''));
    }).catch(() => {
      if (!current) return;
      setPatchCoreCategories([]);
      setPatchCoreCategory('');
    });
    return () => { current = false; };
  }, [backend, mode]);

  useEffect(() => {
    let current = true;
    setPatchCoreSamples([]);
    if (!isPatchCore || !patchCoreCategory) return;
    void loadPatchCoreSamples(backend, patchCoreCategory).then((items) => {
      if (current) setPatchCoreSamples(items);
    }).catch(() => {});
    return () => { current = false; };
  }, [backend, isPatchCore, patchCoreCategory]);

  const hasUnsavedWork = drafts.some((item) => Boolean(item.photo || item.result || item.manual.length || Object.keys(item.edits).length)) || Boolean(signature);

  const applyModeChange = (next: TrainedInspectionMode) => {
    clearResult(); setDrafts([newDraft(defaultAngle)]); setActive(0); setMode(next);
    if (next !== 'electrical' && next !== 'structure') setEngine('yolo');
  };

  const applyProfileChange = (next: SurfaceProfile) => {
    modelRequest.current += 1;
    clearResult(); setModels([]); setSamples([]);
    setDrafts((previous) => previous.map((item) => item.sample ? { ...item, photo: null, sample: undefined, quality: undefined, qualityNote: '' } : item));
    setSurfaceProfile(next);
  };

  const applyEngineChange = (next: 'yolo' | 'patchcore') => {
    clearResult();
    setDrafts((previous) => previous.map((item) => item.sample ? { ...item, photo: null, sample: undefined, quality: undefined, qualityNote: '' } : item));
    setEngine(next);
    setShowHeatmap(true);
  };

  const applyCategoryChange = (next: string) => {
    clearResult();
    setDrafts((previous) => previous.map((item) => item.sample ? { ...item, photo: null, sample: undefined, quality: undefined, qualityNote: '' } : item));
    setPatchCoreCategory(next);
  };

  const changeMode = (next: TrainedInspectionMode) => {
    if (next === mode) return;
    if (hasUnsavedWork && !recordId) { setPendingSwitch({ kind: 'mode', next }); return; }
    applyModeChange(next);
  };

  const changeProfile = (next: SurfaceProfile) => {
    if (next === surfaceProfile) return;
    if (hasUnsavedWork && !recordId) { setPendingSwitch({ kind: 'profile', next }); return; }
    applyProfileChange(next);
  };

  const changeEngine = (next: 'yolo' | 'patchcore') => {
    if (next === engine) return;
    if (hasUnsavedWork && !recordId) { setPendingSwitch({ kind: 'engine', next }); return; }
    applyEngineChange(next);
  };

  const changePatchCoreCategory = (next: string) => {
    if (next === patchCoreCategory) return;
    if (hasUnsavedWork && !recordId) { setPendingSwitch({ kind: 'category', next }); return; }
    applyCategoryChange(next);
  };

  const synchronize = async () => {
    const summary = await syncOfflineQueue(true);
    showToast(vi ? 'Đồng bộ' : 'Sync', summary.message ?? `${summary.syncedCount} synchronized`, summary.failedCount ? 'warning' : 'success');
  };

  const loadPhoto = async (
    uri: string,
    options?: { size?: { width: number; height: number }; sampleName?: string }
  ) => {
    const targetDraftId = draft.id;
    const requestToken = ++photoRequest.current;
    setBusy(true);
    setError('');
    try {
      const prepared = await prepareInspectionImage(uri, options?.size);
      if (requestToken !== photoRequest.current) return;
      revision.current += 1;
      const afterRevision = revision.current;
      saved.current = false;
      updateDraftFor(targetDraftId, (item) => ({
        ...resetDraft(item),
        photo: prepared,
        sample: options?.sampleName,
        quality: undefined,
        qualityNote: '',
      }));
      setEditor(null); setSignature(undefined); setConfirmed(false); setRecordId(undefined);
      try {
        const quality = await inspectPhotoQuality(backend, prepared.uri);
        if (revision.current === afterRevision) {
          updateDraftFor(targetDraftId, { quality });
        }
      } catch {
        if (revision.current === afterRevision) {
          updateDraftFor(targetDraftId, { quality: undefined });
        }
      }
    } catch (e) {
      if (requestToken === photoRequest.current) {
        setError(e instanceof Error ? e.message : 'Image load failed');
      }
    } finally {
      if (requestToken === photoRequest.current) setBusy(false);
    }
  };

  const upload = async () => {
    try {
      const response = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.85 });
      if (!response.canceled && response.assets[0]) {
        const asset = response.assets[0];
        await loadPhoto(asset.uri, { size: { width: asset.width, height: asset.height }, sampleName: undefined });
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Photo picker failed'); }
  };

  const openSample = async (sample: { name: string; path: string }) => {
    const requestToken = ++photoRequest.current;
    setBusy(true);
    setError('');
    try {
      const uri = await sampleDataUri(backend, sample);
      if (requestToken !== photoRequest.current) return;
      await loadPhoto(uri, { sampleName: sample.name });
    } catch (e) {
      if (requestToken === photoRequest.current) {
        setError(e instanceof Error ? e.message : 'Sample unavailable');
        setBusy(false);
      }
    }
  };

  const updateRule = (index: number, change: Partial<ComponentRule>) => {
    clearResult();
    setTemplate((prev) => ({ ...prev, reference_positions: [], rules: prev.rules.map((rule, i) => i === index ? { ...rule, ...change } : rule) }));
  };

  const scan = async () => {
    if (!photo) return;
    if (isPatchCore) {
      if (!patchCoreCategory) return;
      clearResult(false); setBusy(true);
      const token = revision.current;
      try {
        const output = await runPatchCoreInspection(backend, patchCoreCategory, photo.uri, sensitivityMultiplier);
        if (token !== revision.current) return;
        setError(''); setShowHeatmap(true);
        updateDraft((previous) => ({ result: output, reviews: output.findings.map(() => 'pending'), quality: output.quality ?? previous.quality }));
        updateAiConfig({ useLiveBackendSync: true });
      } catch (e) {
        if (token === revision.current) setError(e instanceof Error ? e.message : 'PatchCore inference failed');
      } finally { setBusy(false); }
      return;
    }
    if (!Number.isFinite(confidence) || confidence < 0.05 || confidence > 0.95) return;
    clearResult(false); setBusy(true);
    const token = revision.current;
    try {
      const output = await runTrainedInspection(backend, mode, photo.uri, confidence, template, surfaceProfile);
      if (token !== revision.current) return;
      setError(''); updateDraft((previous) => ({ result: output, reviews: output.findings.map(() => 'pending'), quality: output.quality ?? previous.quality }));
      updateAiConfig({ useLiveBackendSync: true });
    } catch (e) {
      if (token === revision.current) setError(e instanceof Error ? e.message : 'Model inference failed');
    } finally { setBusy(false); }
  };

  const taskValid = !params.taskId || Boolean(task && ['assigned', 'in_progress', 'changes_requested'].includes(task.status));
  const checklistComplete = !task || task.checklistItems.every((item) => !item.required || checklistAnswers[item.id] === true);
  const qualityReady = (item: Draft) => !item.quality?.warnings.length || !!item.qualityNote.trim();
  const reviewed = drafts.every((item) => item.angle.trim() && item.photo && item.result && item.reviews.every((review) => review !== 'pending') && qualityReady(item)) && checklistComplete && taskValid && !editor;
  const hasConfirmedFinding = drafts.some((item) => item.reviews.includes('confirmed') || item.manual.length > 0);
  const invalidateSignature = () => { setConfirmed(false); setSignature(undefined); };
  const startEdit = (index: number | null) => {
    invalidateSignature();
    const finding = index === null ? undefined : result?.findings[index];
    const value = index !== null && draft.edits[index] ? draft.edits[index] :
      { category: finding?.className ?? labels[mode][0], severity: finding?.severity ?? 'major', bbox: finding?.bbox ?? { x: .25, y: .25, width: .5, height: .5 }, note: '' };
    setEditor({ index, value, drawn: Boolean(finding?.bbox || (index !== null && draft.edits[index])) });
  };
  const commitEdit = () => {
    if (!editor || !editor.drawn || !editor.value.note.trim()) return;
    if (editor.index === null) updateDraft((item) => ({ manual: [...item.manual, editor.value] }));
    else {
      const index = editor.index;
      updateDraft((item) => ({ edits: { ...item.edits, [index]: editor.value }, reviews: item.reviews.map((value, i) => i === index ? 'confirmed' : value) }));
    }
    setEditor(null); invalidateSignature();
  };
  const save = async () => {
    const asset = assets.find((item) => item.id === assetId);
    if (!asset || !photo || !result || !reviewed || !confirmed || !signature || saved.current || busy || !permissions.canCreateInspection) return;
    saved.current = true;
    setBusy(true);
    setError('');
    const plant = plants.find((item) => item.id === asset.plantId);
    const now = new Date();
    const id = `trained-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const defects: DetectedDefect[] = drafts.flatMap((item) => {
      const base = item.result!.findings.map((finding, index): DetectedDefect => {
        const edit = item.edits[index];
        return { id: `${id}-${item.id}-${index}`, label: edit ? humanize(edit.category) : finding.label,
          category: edit?.category ?? finding.className, severity: edit?.severity ?? finding.severity, confidence: finding.confidence ?? 0,
          bbox: edit?.bbox ?? findingBoundingBox(finding), localized: Boolean(edit || finding.bbox), corrected: Boolean(edit), source: finding.source, evidenceId: item.id,
          original: { category: finding.className, bbox: finding.bbox, confidence: finding.confidence },
          inspectorNote: edit?.note, reviewState: item.reviews[index], isoCode: 'VISUAL-QC',
          rootCause: VISUAL_CAUSE_UNVERIFIED, recommendedAction: VISUAL_REVIEW_ACTION };
      });
      return [...base, ...item.manual.map((entry, index): DetectedDefect => ({ id: `${id}-${item.id}-manual-${index}`, label: humanize(entry.category), category: entry.category,
        severity: entry.severity, confidence: 0, bbox: entry.bbox, localized: true, evidenceId: item.id, isManual: true, source: 'manual',
        inspectorNote: entry.note, reviewState: 'confirmed', isoCode: 'VISUAL-QC', rootCause: VISUAL_CAUSE_UNVERIFIED, recommendedAction: VISUAL_REVIEW_ACTION }))];
    });
    const evidence = drafts.map((item) => ({ id: item.id, angle: item.angle, imageUri: item.photo!.uri, width: item.photo!.width, height: item.photo!.height,
      modelVersion: item.result!.modelVersion, inferenceMs: item.result!.inferenceMs, confidenceThreshold: confidence, surfaceProfile,
      quality: item.quality, qualityNote: item.qualityNote, sampleName: item.sample }));
    const findings = defects.filter((defect) => defect.reviewState === 'confirmed');
    const modelConfidences = findings.filter((finding) => finding.source === 'trained_model').map((finding) => finding.confidence);
    const record: InspectionRecord = {
      id, code: `INS-AI-${now.getFullYear()}-${now.getTime().toString(36).toUpperCase()}`, assetId: asset.id,
      assetName: asset.name, assetCode: asset.code, plantId: asset.plantId, plantName: plant?.name ?? 'Facility', lineName: asset.lineName,
      checklistId: task?.checklistId ?? 'trained-visual-review', checklistName: task?.checklistName ?? (mode === 'assembly' ? template.name : MODES.find((item) => item.value === mode)!.en),
      inspectorName: aiConfig.inspectorName, shift: now.getHours() < 12 ? 'morning' : now.getHours() < 20 ? 'afternoon' : 'night',
      createdAt: now.toISOString(), status: findings.length ? 'fail' : 'pass', disposition: findings.length ? 'rework_required' : 'approve_lot',
      ncrStatus: findings.length ? 'open' : undefined, imageUri: evidence[0].imageUri, evidenceVersion: 2, evidence, aiModelVersion: evidence[0].modelVersion, aiProvider: 'custom_yolo',
      inferenceMs: evidence.reduce((sum, item) => sum + item.inferenceMs, 0), confidenceThreshold: confidence,
      overallConfidence: modelConfidences.length ? modelConfidences.reduce((sum, value) => sum + value, 0) / modelConfidences.length : 0,
      defects, checklistResults: [{ id: 'visual-verified', code: 'VIS-01', title: 'Image and AI findings independently reviewed', standard: 'QC verification', required: true, passed: true }, ...(task?.checklistItems.map((item) => ({ ...item, passed: checklistAnswers[item.id] === true })) ?? [])],
      summaryNote: `${drafts.length} views, ${findings.length} QC-confirmed findings. ${drafts.map((item) => item.result!.anomalyScore !== undefined && item.result!.threshold !== undefined ? `${item.angle}: PatchCore score ${item.result!.anomalyScore.toFixed(3)} / threshold ${item.result!.threshold.toFixed(3)}` : item.result!.checks.length ? item.angle + ': ' + item.result!.checks.map((check) => `${check.component} ${check.observed}/${check.expected}`).join(', ') : '').filter(Boolean).join('; ')} No physical dimensions inferred without calibration.`,
      ...(task ? { taskId: task.id, taskRevision: task.revision, checklistVersion: task.checklistVersion } : {}),
      ...(mode === 'assembly' ? { assemblyTemplate: template } : {}),
      synced: false, signatureDataUri: signature, signedByRole: aiConfig.activeRole, inspectionMode: mode,
    };
    try {
      await addInspection(record);
      setRecordId(id);
      showToast(vi ? 'Đã lưu hồ sơ' : 'Inspection saved', vi ? 'Đang chờ đồng bộ với FastAPI.' : 'Queued for real backend synchronization.', 'success');
    } catch (e) {
      saved.current = false;
      const message = e instanceof Error ? e.message : (vi ? 'Không thể lưu hồ sơ ngoại tuyến.' : 'Could not persist inspection offline.');
      setError(message);
      showToast(vi ? 'Chưa lưu được hồ sơ' : 'Save failed', message, 'destructive');
    } finally {
      setBusy(false);
    }
  };

  const selectedReference = samples.find((sample) => sample.name === selectedSample);
  const rulesValid = TemplateSchema.safeParse(template).success;
  const cardStyle = { flex: 1, minWidth: 0 } as const;

  return <AppShell title={vi ? 'Kiểm định hình ảnh AI' : 'Trained AI inspection'} subtitle={vi ? 'Phát hiện lỗi quang học và kiểm tra lắp ráp tự động — kết quả cuối cùng do QC xác nhận.' : 'YOLO11 checkpoints and configurable assembly verification.'}
    rightActions={<Button variant="outline" onPress={() => router.replace('/inspect')} leftIcon={<ArrowLeft size={16} color={colors.foreground} />}>{vi ? 'Phòng mẫu & Lô AQL' : 'Inspection studio'}</Button>}>
    <View style={styles.stack}>
      {params.taskId && !task && <Alert variant="warning" title={vi ? 'Chưa tải được nhiệm vụ' : 'Task unavailable'} description={vi ? 'Mở Nhiệm vụ & quản lý để làm mới dữ liệu.' : 'Open Tasks & management to refresh your assignments.'} />}
      {task && <Card><CardHeader><CardTitle>{task.title}</CardTitle></CardHeader><CardContent style={styles.stack}>
        <Text style={{ color: colors.foreground }}>{task.instructions}</Text><Text style={{ color: colors.mutedForeground }}>{task.checklistName} · {new Date(task.dueAt).toLocaleString()}</Text>
        {!taskValid && <Alert variant="warning" title={vi ? 'Nhiệm vụ không nhận thêm hồ sơ' : 'Task is not accepting submissions'} description={task.status} />}
        {task.checklistItems.map((item) => <Switch key={item.id} disabled={Boolean(recordId)} label={`${item.code} · ${item.title}${item.required ? ' *' : ''}`} checked={checklistAnswers[item.id] === true} onCheckedChange={(value) => { setConfirmed(false); setSignature(undefined); setChecklistAnswers((previous) => ({ ...previous, [item.id]: value })); }} />)}
      </CardContent></Card>}
      {(() => {
        const configCollapsed = Boolean(task && width < 1000 && !configExpanded);
        const isWideConfig = width >= 860;
        return (
          <Card>
            <CardHeader
              bordered={!configCollapsed}
              right={
                <View style={styles.row}>
                  <Badge variant={(isPatchCore ? selectedPatchCore?.ready : selectedModel?.ready) ? 'success' : 'warning'} dot>
                    {(isPatchCore ? selectedPatchCore?.ready : selectedModel?.ready) ? (vi ? 'Sẵn sàng kiểm tra' : 'Model ready') : (vi ? 'Chưa sẵn sàng' : 'Model unavailable')}
                  </Badge>
                  {isPatchCore ? <Badge variant="info">{vi ? 'Mẫu chuẩn' : 'PatchCore'}</Badge> : null}
                  {!configCollapsed ? (
                    <>
                      <Button variant="outline" size="sm" onPress={refreshModels} leftIcon={<RefreshCw size={13} color={colors.foreground} />}>{vi ? 'Làm mới trạng thái' : 'Refresh models'}</Button>
                      <Button variant="outline" size="sm" loading={isSyncing} onPress={synchronize}>{vi ? 'Đồng bộ hồ sơ' : 'Sync inspection history'}</Button>
                    </>
                  ) : (
                    <Text style={{ color: colors.mutedForeground }}>{isPatchCore && selectedPatchCore ? displayProductLine(selectedPatchCore.category, selectedPatchCore.label, vi) : `${confidenceText}%`}</Text>
                  )}
                  {task && width < 1000 ? (
                    <Button size="sm" variant="outline" onPress={() => setConfigExpanded((prev) => !prev)}>
                      {configCollapsed ? (vi ? 'Chi tiết' : 'Details') : (vi ? 'Thu gọn' : 'Collapse')}
                    </Button>
                  ) : null}
                </View>
              }
            >
              <CardTitle>{vi ? 'Thiết lập ca kiểm định' : 'Inspection workbench'}</CardTitle>
              <Text style={{ ...TYPOGRAPHY.caption, color: colors.mutedForeground, marginTop: 2 }}>
                {vi
                  ? isPatchCore && selectedPatchCore
                    ? `Đối chiếu theo mẫu hàng chuẩn · ${displayProductLine(selectedPatchCore.category, selectedPatchCore.label, true)}`
                    : `${MODES.find((item) => item.value === mode)?.vi ?? ''} · Kiểm tra tự động kèm xác nhận QC`
                  : isPatchCore ? `PatchCore WideResNet50-2 · ${selectedPatchCore?.label ?? ''}` : (selectedModel?.domain ?? backend)}
              </Text>
            </CardHeader>
            <CardContent style={[styles.stack, { paddingTop: configCollapsed ? 0 : 14 }]}>
              {configCollapsed ? (
                <View style={styles.row}>
                  <Badge variant="secondary">{vi ? (MODES.find((item) => item.value === mode)?.vi ?? mode) : (MODES.find((item) => item.value === mode)?.en ?? mode)}</Badge>
                </View>
              ) : null}

              {!configCollapsed && (
                <View style={[styles.row, { justifyContent: 'space-between' }]}>
                  <ButtonTabStrip
                    value={mode}
                    disabled={busy || Boolean(task)}
                    onValueChange={changeMode}
                    items={MODES.map((item) => ({ value: item.value, label: vi ? item.vi : item.en }))}
                  />
                  {supportsPatchCore && patchCoreCategories.length > 0 && (
                    <ButtonTabStrip
                      value={engine}
                      disabled={busy}
                      onValueChange={changeEngine}
                      items={[
                        { value: 'yolo', label: vi ? 'Quét lỗi tổng quát' : 'YOLO11 (general)', testID: 'engine-yolo' },
                        { value: 'patchcore', label: vi ? 'Đối chiếu mẫu chuẩn' : 'PatchCore (fixed product line)', testID: 'engine-patchcore' },
                      ]}
                    />
                  )}
                </View>
              )}

              {mode === 'surface' && configCollapsed && (
                <Select label={vi ? 'Loại vật liệu bề mặt' : 'Surface type'} testID="trained-surface-profile" value={surfaceProfile} options={[
                  { value: 'steel', label: vi ? 'Thép cán tiêu chuẩn' : 'Rolled steel (NEU-DET · WBF3)' },
                  { value: 'expanded', label: vi ? 'Nhôm & hợp kim khác (mở rộng)' : 'Aluminum / expanded metals (experimental)' },
                ]} disabled={busy} onValueChange={changeProfile} />
              )}

              {!configCollapsed && isPatchCore && selectedPatchCore && (
                <View style={styles.stack}>
                  <View style={{ flexDirection: isWideConfig ? 'row' : 'column', gap: 12, alignItems: isWideConfig ? 'flex-start' : 'stretch' }}>
                    <View style={{ flex: isWideConfig ? 1.4 : undefined }}>
                      <Select testID="patchcore-category" label={vi ? 'Dòng sản phẩm chuẩn' : 'Reference product line'} value={patchCoreCategory} options={patchCoreCategories.map((item) => ({
                        value: item.category,
                        label: vi
                          ? displayProductLine(item.category, item.label, true)
                          : `${item.label}${item.imageAuroc !== null ? ` · AUROC ${(item.imageAuroc * 100).toFixed(1)}%` : ''}`,
                      }))} disabled={busy} onValueChange={changePatchCoreCategory} />
                    </View>
                    <View style={{ flex: isWideConfig ? 1.2 : undefined }}>
                      <Select testID="patchcore-sensitivity" label={vi ? 'Độ nhạy phát hiện' : 'Anomaly sensitivity'} value={sensitivity} options={[
                        { value: 'sensitive', label: vi ? 'Nhạy cao — ưu tiên bắt lỗi nhỏ' : `Sensitive (0.85× threshold = ${(selectedPatchCore.thresholdCalibrated * 0.85).toFixed(2)})` },
                        { value: 'balanced', label: vi ? 'Tiêu chuẩn — cân bằng' : `Calibrated (1.00× threshold = ${selectedPatchCore.thresholdCalibrated.toFixed(2)})` },
                        { value: 'strict', label: vi ? 'Chặt chẽ — giảm báo nhầm' : `Strict / low FP (1.15× threshold = ${(selectedPatchCore.thresholdCalibrated * 1.15).toFixed(2)})` },
                      ]} disabled={busy} onValueChange={(next) => { clearResult(false); setSensitivity(next); }} />
                    </View>
                    <View style={{ flex: isWideConfig ? 1.2 : undefined }}>
                      <Select label={vi ? 'Thiết bị kiểm tra' : 'Asset'} options={assets.map((asset) => ({ value: asset.id, label: `${asset.code} · ${asset.name}` }))} value={assetId} onValueChange={(next) => { clearResult(); setAssetId(next); }} disabled={busy || Boolean(task)} />
                    </View>
                  </View>
                  {!vi && (
                    <View style={[styles.telemetryBar, { backgroundColor: colors.canvasSubtle, borderColor: colors.border }]}>
                      <Text style={{ ...TYPOGRAPHY.caption, color: colors.mutedForeground }}>
                        {`Image AUROC ${selectedPatchCore.imageAuroc !== null ? (selectedPatchCore.imageAuroc * 100).toFixed(1) : '—'}% · Pixel AUROC ${selectedPatchCore.pixelAuroc !== null ? (selectedPatchCore.pixelAuroc * 100).toFixed(1) : '—'}% · Calibrated TPR ${selectedPatchCore.calibratedTpr !== null ? (selectedPatchCore.calibratedTpr * 100).toFixed(1) : '—'}% / FPR ${selectedPatchCore.calibratedFpr !== null ? (selectedPatchCore.calibratedFpr * 100).toFixed(1) : '—'}%`}
                      </Text>
                    </View>
                  )}
                  <Alert variant="info" title={vi ? 'Lưu ý khi đối chiếu mẫu chuẩn' : 'Fixed product-line comparison'} description={vi ? 'Vui lòng chụp đúng dòng sản phẩm đã chọn ở trên. Vùng màu đỏ trên bản đồ nhiệt là khu vực khác biệt so với sản phẩm đạt chuẩn.' : 'Use photos matching the selected product line. Highlighted heatmap regions differ from the normal reference set.'} />
                </View>
              )}

              {!configCollapsed && !isPatchCore && (
                <View style={styles.stack}>
                  <View style={{ flexDirection: isWideConfig ? 'row' : 'column', gap: 12, alignItems: isWideConfig ? 'flex-start' : 'stretch' }}>
                    {mode === 'surface' && (
                      <View style={{ flex: isWideConfig ? 1.3 : undefined }}>
                        <Select label={vi ? 'Loại vật liệu bề mặt' : 'Surface type'} testID="trained-surface-profile" value={surfaceProfile} options={[
                          { value: 'steel', label: vi ? 'Thép cán tiêu chuẩn' : 'Rolled steel (NEU-DET · WBF3)' },
                          { value: 'expanded', label: vi ? 'Nhôm & hợp kim khác (mở rộng)' : 'Aluminum / expanded metals (experimental)' },
                        ]} disabled={busy} onValueChange={changeProfile} />
                      </View>
                    )}
                    <View style={{ width: isWideConfig ? 230 : '100%' }}>
                      <Input label={vi ? 'Độ chắc chắn tối thiểu (%)' : 'Confidence threshold (%)'} keyboardType="number-pad" value={confidenceText} onChangeText={(text) => { clearResult(); setConfidenceText(text); }} disabled={busy || Boolean(task)} />
                    </View>
                    <View style={{ flex: isWideConfig ? 1.4 : undefined }}>
                      <Select label={vi ? 'Thiết bị kiểm tra' : 'Asset'} options={assets.map((asset) => ({ value: asset.id, label: `${asset.code} · ${asset.name}` }))} value={assetId} onValueChange={(next) => { clearResult(); setAssetId(next); }} disabled={busy || Boolean(task)} />
                    </View>
                  </View>
                  {!vi && selectedModel?.metrics && (
                    <View style={[styles.telemetryBar, { backgroundColor: colors.canvasSubtle, borderColor: colors.border }]}>
                      {selectedModel.metrics.evaluation_scope ? <Text style={{ ...TYPOGRAPHY.caption, color: colors.foreground, fontWeight: '500' }}>{selectedModel.metrics.evaluation_scope}</Text> : null}
                      <Text style={{ ...TYPOGRAPHY.caption, color: colors.mutedForeground }}>Held-out test: mAP50 {(selectedModel.metrics.map50 * 100).toFixed(1)}% · Precision {(selectedModel.metrics.precision * 100).toFixed(1)}% · Recall {(selectedModel.metrics.recall * 100).toFixed(1)}%</Text>
                    </View>
                  )}
                </View>
              )}

              {!isPatchCore && selectedModel?.metrics && (selectedModel.metrics.experimental || selectedModel.metrics.map50 < 0.5) && <Alert variant="warning" title={vi ? 'Chế độ hỗ trợ mở rộng · cần kiểm tra kỹ' : 'Experimental model · QC review required'} description={vi ? 'Vật liệu hoặc chi tiết này có độ biến thiên cao, vui lòng rà soát kỹ từng vùng trên ảnh trước khi ký xác nhận.' : 'Treat findings as research cues. Performance varies by material and part type. Inspect each image manually.'} />}
            </CardContent>
          </Card>
        );
      })()}
      {mode === 'assembly' && <Card><CardHeader><CardTitle>{vi ? 'Mẫu kiểm định lắp ráp' : 'Assembly inspection template'}</CardTitle></CardHeader><CardContent style={styles.stack}>
        <Input label={vi ? 'Tên mẫu' : 'Template name'} value={template.name} disabled={busy || Boolean(task)} onChangeText={(name) => { clearResult(); setTemplate((prev) => ({ ...prev, name })); }} />
        {template.rules.map((rule, index) => <View key={index} style={[styles.rule, { borderColor: colors.border }]}>
          <View style={styles.stack}><Select label={vi ? 'Linh kiện' : 'Component'} value={rule.component} options={ComponentClasses.map((component) => ({ value: component, label: displayCategory(component, vi) }))} onValueChange={(component) => updateRule(index, { component })} disabled={busy || Boolean(task)} />
            <Input label={vi ? 'Số lượng chuẩn' : 'Expected count'} value={String(rule.count)} keyboardType="number-pad" onChangeText={(value) => updateRule(index, { count: Math.min(100, Math.max(0, Math.floor(Number(value) || 0))) })} disabled={busy || Boolean(task)} />
            <Select label={vi ? 'Vùng ảnh' : 'Allowed region'} options={REGIONS.map((region) => ({ value: region.value, label: vi ? region.vi : region.label }))} value={REGIONS.find((region) => JSON.stringify(region.region) === JSON.stringify(rule.region))?.value ?? 'all'} onValueChange={(value) => updateRule(index, { region: REGIONS.find((region) => region.value === value)!.region })} disabled={busy || Boolean(task)} />
          </View><Button variant="outline" size="sm" disabled={busy || Boolean(task) || template.rules.length <= 1} onPress={() => { clearResult(); setTemplate((prev) => ({ ...prev, reference_positions: [], rules: prev.rules.filter((_, i) => i !== index) })); }}>{vi ? 'Xóa quy tắc' : 'Remove rule'}</Button>
        </View>)}
        <View style={styles.row}><Button variant="outline" disabled={busy || Boolean(task) || template.rules.length >= 30} onPress={() => { clearResult(); setTemplate((prev) => ({ ...prev, reference_positions: [], rules: [...prev.rules, { component: 'bolt', count: 1, region: null }] })); }}>{vi ? 'Thêm linh kiện' : 'Add component rule'}</Button>
        {selectedReference?.referenceCounts && <Button variant="outline" disabled={busy || Boolean(task)} onPress={() => { clearResult(); const rules = ComponentClasses.filter((component) => component in selectedReference.referenceCounts!).map((component) => ({ component, count: selectedReference.referenceCounts![component], region: null })); if (rules.length) setTemplate({ name: `Reference ${selectedReference.name}`, rules, reject_unlisted: true, reference_positions: (selectedReference.referencePositions?.length ?? 0) <= 100 ? selectedReference.referencePositions : undefined }); }}>{vi ? 'Dùng số lượng và vị trí chuẩn của ảnh mẫu' : 'Use sample reference layout'}</Button>}</View>
        {mode === 'assembly' && (result?.components.length ?? 0) > 0 && (result?.components.length ?? 0) <= 100 && <Button variant="outline" disabled={busy || Boolean(task)} onPress={() => {
          if (!result) return;
          const counts = new Map<string, number>();
          const positions: NonNullable<AssemblyTemplate['reference_positions']> = [];
          for (const part of result.components) {
            const component = ComponentClasses.find((item) => item === part.className);
            if (!component) continue;
            counts.set(component, (counts.get(component) ?? 0) + 1);
            const { x, y, width, height } = part.bbox;
            const cx = x + width / 2, cy = y + height / 2;
            const rx = Math.max(.025, width * .35), ry = Math.max(.025, height * .35);
            const left = Math.max(0, cx - rx), top = Math.max(0, cy - ry);
            positions.push({ component, region: { x: left, y: top, width: Math.min(1, cx + rx) - left, height: Math.min(1, cy + ry) - top } });
          }
          const rules = ComponentClasses.filter((component) => counts.has(component)).map((component) => ({ component, count: counts.get(component)!, region: null }));
          if (!rules.length) return;
          clearResult(); setTemplate({ name: 'Verified reference layout', rules, reject_unlisted: true, reference_positions: positions });
        }}>{vi ? 'Dùng ảnh vừa kiểm tra làm mẫu chuẩn' : 'Use inspected photo as reference'}</Button>}
        {Boolean(template.reference_positions?.length) && <View style={styles.row}>
          <Text style={{ color: colors.mutedForeground }}>{vi ? `${template.reference_positions!.length} vị trí chuẩn. Chụp cùng góc và khung hình với ảnh mẫu.` : `${template.reference_positions!.length} reference positions. Use the same view and framing as the reference.`}</Text>
          <Button variant="outline" size="sm" disabled={busy || Boolean(task)} onPress={() => { clearResult(); setTemplate((prev) => ({ ...prev, reference_positions: [] })); }}>{vi ? 'Bỏ vị trí chuẩn' : 'Remove reference positions'}</Button>
        </View>}
        <Switch checked={template.reject_unlisted} label={vi ? 'Báo lỗi linh kiện ngoài mẫu' : 'Flag unlisted components'} disabled={busy || Boolean(task)} onCheckedChange={(reject_unlisted) => { clearResult(); setTemplate((prev) => ({ ...prev, reject_unlisted })); }} />
      </CardContent></Card>}
      <View style={[styles.columns, { flexDirection: width >= 1000 ? 'row' : 'column' }]}>
        <Card style={cardStyle}><CardHeader><CardTitle>{vi ? 'Ảnh kiểm định' : 'Inspection image'}</CardTitle></CardHeader><CardContent style={styles.stack}>
          <View style={styles.row}>{drafts.map((item, index) => <Button key={item.id} size="sm" variant={index === active ? 'default' : 'outline'} disabled={busy || !!editor} onPress={() => setActive(index)}>{`${item.angle}${item.result && item.reviews.every((review) => review !== 'pending') ? ' ✓' : ''}`}</Button>)}
            <Button testID="add-angle" variant="outline" size="sm" disabled={busy || !!recordId || !!editor || drafts.length >= 4} onPress={() => { invalidateSignature(); setDrafts((old) => [...old, newDraft(vi ? `Góc ${old.length + 1}` : `View ${old.length + 1}`)]); setActive(drafts.length); }}>{vi ? '+ Góc chụp' : '+ View'}</Button>
            {drafts.length > 1 && <Button variant="outline" size="sm" disabled={busy || !!recordId || !!editor} onPress={() => { invalidateSignature(); setDrafts((old) => old.filter((item) => item.id !== draft.id)); setActive(Math.max(0, active - 1)); }}>{vi ? 'Xóa góc' : 'Remove view'}</Button>}</View>
          <Input label={vi ? 'Tên góc chụp' : 'View name'} value={draft.angle} disabled={busy || !!recordId} onChangeText={(angle) => { invalidateSignature(); updateDraft({ angle }); }} />
          <View style={styles.row}><Button variant="outline" disabled={busy || !!recordId} onPress={() => setCameraOpen(true)} leftIcon={<Camera size={16} color={colors.foreground} />}>{vi ? 'Camera' : 'Camera'}</Button><Button variant="outline" disabled={busy || !!recordId} onPress={upload} leftIcon={<ImagePlus size={16} color={colors.foreground} />}>{vi ? 'Tải ảnh' : 'Upload photo'}</Button></View>
          {isPatchCore
            ? (patchCoreSamples.length > 0 && <Select testID="patchcore-sample" label={vi ? 'Chọn ảnh mẫu thử nhanh' : 'Held-out test sample (PatchCore)'} options={patchCoreSamples.map((sample, idx) => ({ value: sample.name, label: vi ? `Mẫu kiểm thử #${idx + 1} (${sample.kind === 'good' ? 'đạt chuẩn' : 'có lỗi'})` : `${sample.name} (${sample.kind})` }))} value={selectedSample} disabled={busy || !!recordId} onValueChange={(name) => { const sample = patchCoreSamples.find((item) => item.name === name); if (sample) void openSample(sample); }} />)
            : (samples.length > 0 && <Select label={vi ? 'Chọn ảnh mẫu thử nhanh' : 'Held-out test sample'} options={samples.map((sample, idx) => ({ value: sample.name, label: vi ? `Ảnh mẫu #${idx + 1} · ${sample.name.replace(/_\d+\.jpg$/i, '').replace(/[_-]/g, ' ')}` : sample.name }))} value={selectedSample} disabled={busy || !!recordId} onValueChange={(name) => { const sample = samples.find((item) => item.name === name); if (sample) void openSample(sample); }} />)}
          {photo ? <View onLayout={(event)=>setFrameWidth(event.nativeEvent.layout.width)} style={{width:'100%',gap:8}}>
            <View style={styles.row}><Button size="sm" variant="outline" disabled={zoom===1} onPress={()=>setZoom(1)}>{vi?'Vừa khung':'Fit'}</Button><Button size="sm" variant="outline" disabled={zoom===2} onPress={()=>setZoom(2)}>2×</Button><Button size="sm" variant="outline" disabled={zoom===3} onPress={()=>setZoom(3)}>3×</Button>
              {result?.heatmapOverlayUri && !editor && <>
                <Button testID="heatmap-on" size="sm" variant={showHeatmap ? 'default' : 'outline'} onPress={() => setShowHeatmap(true)}>{vi ? 'Vùng khác biệt' : 'Heatmap'}</Button>
                <Button testID="heatmap-off" size="sm" variant={!showHeatmap ? 'default' : 'outline'} onPress={() => setShowHeatmap(false)}>{vi ? 'Ảnh gốc' : 'Original'}</Button>
              </>}
            </View>
            <ScrollView horizontal scrollEnabled={zoom>1&&!editor} contentContainerStyle={{flexGrow:1}}>
            <View style={{ width: frameWidth > 0 ? frameWidth * zoom : width - 64, aspectRatio: photo.width / photo.height, position: 'relative', backgroundColor: colors.muted, overflow: 'hidden' }}>
            <Image source={{ uri: result?.heatmapOverlayUri && showHeatmap && !editor ? result.heatmapOverlayUri : photo.uri }} style={StyleSheet.absoluteFill} resizeMode="contain" />
            {result?.components.map((component, index) => <Overlay key={`part-${index}`} box={component.bbox} label={displayCategory(component.className, vi)} color="#2563eb" />)}
            {result?.findings.map((finding, index) => {
              const showBox = Boolean(draft.edits[index]?.bbox ?? finding.bbox) && !(result.heatmapOverlayUri && showHeatmap && !editor && !draft.edits[index] && reviews[index] !== 'rejected');
              const boxLabel = draft.edits[index] ? displayCategory(draft.edits[index].category, vi) : (vi ? displayCategory(finding.className, true) : finding.label);
              return showBox && <Overlay key={`finding-${index}`} box={(draft.edits[index]?.bbox ?? finding.bbox)!} label={boxLabel} color={reviews[index] === 'rejected' ? '#71717a' : '#dc2626'} />;
            })}
            {draft.manual.map((entry, index) => <Overlay key={`manual-${index}`} box={entry.bbox} label={displayCategory(entry.category, vi)} color="#d97706" />)}
            {editor && <><Overlay box={editor.value.bbox} label={vi ? 'Vùng hiệu chỉnh' : 'Edited region'} color="#16a34a" /><AnnotationDrawLayer onDraw={(bbox) => setEditor((current) => current ? { ...current, drawn: true, value: { ...current.value, bbox } } : null)} /></>}
          </View></ScrollView></View> : <View style={[styles.emptyPhoto, { backgroundColor: colors.muted }]}><ImagePlus size={38} color={colors.mutedForeground} /><Text style={{ color: colors.mutedForeground }}>{vi ? 'Chọn hoặc chụp ảnh sản phẩm để bắt đầu' : 'Select a photo to inspect'}</Text></View>}
          {draft.quality && <View style={styles.stack}><Badge variant={draft.quality.warnings.length ? 'warning' : 'success'}>{draft.quality.warnings.length ? (vi ? 'Lưu ý chất lượng ảnh chụp' : 'Quality warning') : (vi ? 'Chất lượng ảnh đạt yêu cầu' : 'Image quality check passed')}</Badge>{!vi && <Text style={{ color: colors.mutedForeground }}>Sharpness {draft.quality.sharpness} · Brightness {draft.quality.brightness} · Highlights {(draft.quality.clippedHighlights * 100).toFixed(1)}%</Text>}
          {draft.quality.warnings.length > 0 && <><Text style={{ color: colors.foreground }}>{draft.quality.warnings.map(warning => vi ? ({low_resolution:'Ảnh độ phân giải thấp',possible_blur:'Ảnh có dấu hiệu rung / mờ',too_dark:'Ánh sáng hơi tối',possible_glare:'Có vùng lóa sáng'}[warning] ?? humanize(warning)) : humanize(warning)).join(' · ')}</Text><Input testID="quality-note" label={vi ? 'Ghi chú xác nhận vẫn sử dụng ảnh này' : 'Reason to continue with this image'} value={draft.qualityNote} disabled={!!recordId} onChangeText={(qualityNote) => { invalidateSignature(); updateDraft({ qualityNote }); }} /></>}</View>}
          <Button testID="run-inspection-btn" loading={busy} disabled={!!recordId || !!editor || !taskValid || !photo || (isPatchCore ? !selectedPatchCore?.ready : (!selectedModel?.ready || (mode === 'assembly' && !rulesValid) || !Number.isFinite(confidence) || confidence < 0.05 || confidence > 0.95))} onPress={scan} leftIcon={<Cpu size={16} color={colors.primaryForeground} />}>{isPatchCore ? (vi ? 'Đối chiếu với mẫu chuẩn' : 'Run PatchCore anomaly check') : (vi ? 'Bắt đầu phân tích ảnh' : 'Run trained YOLO11')}</Button>
          {error ? <Alert variant="destructive" title={vi ? 'Không thể hoàn thành' : 'Inspection unavailable'} description={error} /> : null}
        </CardContent></Card>
        <Card style={cardStyle}><CardHeader><CardTitle>{vi ? 'Kết quả và xác nhận QC' : 'Findings and QC review'}</CardTitle></CardHeader><CardContent style={styles.stack}>
          {!result ? <Text style={{ color: colors.mutedForeground }}>{vi ? 'Kết quả phân tích sẽ hiển thị tại đây sau khi quét ảnh.' : 'Results appear after successful model inference.'}</Text> : <>
            <View style={styles.row}><Badge variant={result.findings.length ? 'warning' : 'success'}>{result.findings.length ? `${result.findings.length} ${vi ? 'vùng nghi vấn cần xem xét' : 'findings'}` : (vi ? 'Không phát hiện dấu hiệu bất thường' : 'No findings above threshold')}</Badge>{!vi && <Text style={{ color: colors.mutedForeground }}>{result.inferenceMs} ms · {result.modelVersion}</Text>}</View>
            {result.anomalyScore !== undefined && result.threshold !== undefined && (
              <View style={[styles.resultRow, { borderColor: colors.border }]}>
                <Text style={{ flex: 1, color: colors.foreground }}>{vi ? `Mức độ khác biệt: ${result.anomalyScore.toFixed(2)} (Giới hạn chuẩn: ${result.threshold.toFixed(2)})` : `PatchCore anomaly score: ${result.anomalyScore.toFixed(3)} / Threshold: ${result.threshold.toFixed(3)}`}</Text>
                <Badge variant={result.isAnomaly ? 'warning' : 'success'}>{result.isAnomaly ? (vi ? 'PHÁT HIỆN KHÁC BIỆT' : 'ANOMALY') : (vi ? 'ĐẠT MẪU CHUẨN' : 'NORMAL')}</Badge>
              </View>
            )}
            {result.checks.map((check, index) => <View key={index} style={[styles.resultRow, { borderColor: colors.border }]}><Text style={{ flex: 1, color: colors.foreground }}>{displayCategory(check.component, vi)}</Text><Badge variant={check.passed ? 'success' : 'warning'}>{check.observed}/{check.expected}</Badge></View>)}
            {result.findings.map((finding, index) => <View key={index} style={[styles.rule, { borderColor: colors.border }]}>
              <Text style={{ ...TYPOGRAPHY.label, color: colors.foreground }}>{draft.edits[index] ? displayCategory(draft.edits[index].category, vi) : (vi ? displayCategory(finding.className, true) : finding.label)}</Text><Text style={{ color: colors.mutedForeground }}>{finding.source === 'template_rule' ? (vi ? 'Đối chiếu theo quy tắc lắp ráp' : 'Template rule') : (vi ? `Độ tự tin hệ thống: ${Math.round((finding.confidence ?? 0) * 100)}%` : `${Math.round((finding.confidence ?? 0) * 100)}% confidence`)}</Text><Text style={{ color: colors.mutedForeground }}>{vi ? 'Vui lòng kiểm tra trực tiếp vùng khoanh trên ảnh và chọn Xác nhận lỗi hoặc Bác bỏ.' : finding.detail}</Text>
              <View style={styles.row}><Button size="sm" variant={reviews[index] === 'confirmed' ? 'default' : 'outline'} disabled={Boolean(recordId) || !!editor} onPress={() => { setConfirmed(false); setSignature(undefined); setReviews((prev) => prev.map((review, i) => i === index ? 'confirmed' : review)); }}>{vi ? 'Xác nhận lỗi' : 'Confirm'}</Button><Button size="sm" variant={reviews[index] === 'rejected' ? 'default' : 'outline'} disabled={Boolean(recordId) || !!editor} onPress={() => { setConfirmed(false); setSignature(undefined); setReviews((prev) => prev.map((review, i) => i === index ? 'rejected' : review)); }}>{vi ? 'Bác bỏ' : 'Reject'}</Button><Button size="sm" variant="outline" disabled={!!recordId || !!editor} onPress={() => startEdit(index)}>{vi ? 'Hiệu chỉnh' : 'Correct'}</Button></View>
            </View>)}
            {draft.manual.map((entry, index) => <View key={index} style={[styles.rule, { borderColor: colors.border }]}><Text style={{ color: colors.foreground }}>{vi ? 'QC bổ sung' : 'QC added'} · {displayCategory(entry.category, vi)} · {vi ? VI_SEVERITY_LABELS[entry.severity] : entry.severity}</Text><Text style={{ color: colors.mutedForeground }}>{entry.note}</Text><Button size="sm" variant="outline" disabled={!!recordId || !!editor} onPress={() => { invalidateSignature(); updateDraft((item) => ({ manual: item.manual.filter((_, i) => i !== index) })); }}>{vi ? 'Xóa' : 'Remove'}</Button></View>)}
            <Button testID="add-manual-finding" variant="outline" disabled={!!recordId || !!editor} onPress={() => startEdit(null)}>{vi ? '+ Khoanh thêm lỗi thủ công' : '+ Annotate missed defect'}</Button>
            {editor && <View style={[styles.rule, { borderColor: colors.border }]}><Text style={{ color: colors.foreground }}>{vi ? 'Kéo trên ảnh để vẽ vùng lỗi, chọn loại lỗi và ghi mô tả.' : 'Drag on the image to draw the region, select a class and enter a reason.'}</Text>
              <Select label={vi ? 'Loại lỗi' : 'Defect class'} options={[...new Set([...labels[mode], editor.value.category])].map((value) => ({ value, label: displayCategory(value, vi) }))} value={editor.value.category} onValueChange={(category) => setEditor({ ...editor, value: { ...editor.value, category: category as DefectCategory } })} />
              <Select label={vi ? 'Mức độ' : 'Severity'} options={(['minor','major','critical'] as const).map((value) => ({ value, label: vi ? VI_SEVERITY_LABELS[value] : value }))} value={editor.value.severity} onValueChange={(severity) => setEditor({ ...editor, value: { ...editor.value, severity: severity as DefectSeverity } })} />
              <Input testID="annotation-note" label={vi ? 'Lý do / mô tả lỗi' : 'Reason / defect description'} value={editor.value.note} onChangeText={(note) => setEditor({ ...editor, value: { ...editor.value, note } })} />
              <View style={styles.row}><Button testID="commit-annotation" disabled={!editor.drawn || !editor.value.note.trim()} onPress={commitEdit}>{vi ? 'Lưu vùng lỗi' : 'Save annotation'}</Button><Button variant="outline" onPress={() => setEditor(null)}>{vi ? 'Hủy' : 'Cancel'}</Button></View></View>}
            <Text style={{ color: colors.mutedForeground }}>{drafts.filter((item) => item.result && item.reviews.every((review) => review !== 'pending') && qualityReady(item)).length}/{drafts.length} {vi ? 'góc chụp đã rà soát' : 'views reviewed'}</Text>
            <Text style={{color:colors.mutedForeground}}>{vi?'Số phát hiện tính theo từng góc chụp. Một lỗi thực tế có thể xuất hiện ở nhiều góc.':'Counts are per-view findings. One physical defect may appear in multiple views.'}</Text>
            <Switch testID="trained-qc-confirmed"  checked={confirmed} disabled={!reviewed || Boolean(recordId)} onCheckedChange={setConfirmed} label={vi ? 'Tôi xác nhận đã kiểm tra độc lập hình ảnh và toàn bộ phát hiện' : 'I have independently checked the image and findings'} />
            <SignaturePad testID="trained-signature" value={signature} onChange={setSignature} signerName={aiConfig.inspectorName} disabled={Boolean(recordId)} />
            <Text style={{ color: colors.foreground, fontWeight: '600' }}>{vi ? 'Kết luận kiểm định' : 'QC disposition'} · {!reviewed || !confirmed ? (vi ? 'CHỜ XÁC NHẬN' : 'PENDING') : hasConfirmedFinding ? (vi ? 'KHÔNG ĐẠT (FAIL)' : 'FAIL') : (vi ? 'ĐẠT (PASS)' : 'PASS')}</Text>
            <Button testID="trained-save" loading={busy} disabled={busy || !reviewed || !confirmed || !signature || Boolean(recordId) || !permissions.canCreateInspection} onPress={() => { void save(); }} leftIcon={<CheckCircle size={16} color={colors.primaryForeground} />}>{vi ? 'Lưu biên bản kiểm định' : 'Save reviewed inspection'}</Button>
            {recordId && <View style={styles.row}><Button variant="outline" onPress={() => router.push(`/inspection/${recordId}`)}>{vi ? 'Xem biên bản' : 'View report'}</Button><Button variant="outline" loading={isSyncing} onPress={synchronize}>{vi ? 'Đồng bộ ngay' : 'Sync to backend'}</Button></View>}
          </>}
        </CardContent></Card>
      </View>
    </View>
    <LiveCameraModal open={cameraOpen} onOpenChange={setCameraOpen} onCapture={(uri) => { void loadPhoto(uri, { sampleName: undefined }); }} onFallbackUpload={upload} />
    <Dialog
      open={Boolean(pendingSwitch)}
      onOpenChange={(open) => { if (!open) setPendingSwitch(null); }}
      title={vi ? 'Thay đổi cấu hình?' : 'Switch configuration?'}
      description={vi ? 'Ảnh, kết quả hoặc chữ ký nháp hiện tại sẽ bị xóa nếu tiếp tục.' : 'Current unsaved photos, annotations, or signature will be cleared.'}
      footer={
        <View style={styles.row}>
          <Button variant="outline" onPress={() => setPendingSwitch(null)}>{vi ? 'Giữ bản nháp' : 'Keep draft'}</Button>
          <Button variant="destructive" onPress={() => {
            const action = pendingSwitch;
            setPendingSwitch(null);
            if (!action) return;
            if (action.kind === 'mode') applyModeChange(action.next);
            else if (action.kind === 'profile') applyProfileChange(action.next);
            else if (action.kind === 'engine') applyEngineChange(action.next);
            else applyCategoryChange(action.next);
          }}>{vi ? 'Xóa nháp & chuyển' : 'Discard & switch'}</Button>
        </View>
      }
    />
  </AppShell>;
}

const styles = StyleSheet.create({
  stack: { gap: 12 }, row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, maxWidth: '100%', flexShrink: 1 },
  columns: { gap: 16, alignItems: 'stretch' }, rule: { borderWidth: 1, padding: 12, borderRadius: 8, gap: 8 },
  resultRow: { borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 8 },
  emptyPhoto: { minHeight: 220, alignItems: 'center', justifyContent: 'center', borderRadius: 8, gap: 10 },
  telemetryBar: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 12, paddingVertical: 8, gap: 3 },
});
