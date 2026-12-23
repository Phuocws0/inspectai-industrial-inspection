import { EvidencePhoto } from '@/components/inspection/EvidencePhoto';
import { downloadProductFile } from '@/services/productApi';
import { useSession } from '@/store/SessionContext';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SvgXml } from 'react-native-svg';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  Cloud,
  CloudOff,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  FileText,
  Gauge,
  Layers,
  Lock,
  PenTool,
  Printer,
  RefreshCw,
  Ruler,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  User,
  X,
  XCircle,
} from 'lucide-react-native';
import { AppShell } from '@/components/layout/AppShell';
import {
  Alert,
  Badge,
  type BadgeVariant,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
  Progress,
  QrCodeCard,
  RoleBadge,
  Separator,
  Switch,
} from '@/components/ui';
import { useI18n } from '@/i18n/I18nProvider';
import { generateCapaReport } from '@/services/capaGenerator';
import {
  exportInspectionReport,
  printInspectionReport,
} from '@/services/reportExporter';
import { useInspectionStore } from '@/store/InspectionContext';
import { useTheme } from '@/theme/ThemeProvider';
import { RADIUS, TYPOGRAPHY } from '@/theme/tokens';
import type {
  AiProviderMode,
  AppLanguage,
  BoundingBox,
  DefectReviewState,
  DefectSeverity,
  DetectedDefect,
  InspectionDisposition,
  InspectionStatus,
  NcrStatus,
  UnitSystem,
} from '@/types/inspection';

const ASPECT_RATIO = 540 / 800;
const MM_PER_INCH = 25.4;

const SEVERITY_BOX_COLORS: Record<
  DefectSeverity,
  { stroke: string; fill: string; fillSelected: string; badge: BadgeVariant; labelEn: string; labelVi: string }
> = {
  critical: {
    stroke: '#E11D48',
    fill: 'rgba(225, 29, 72, 0.16)',
    fillSelected: 'rgba(225, 29, 72, 0.28)',
    badge: 'destructive',
    labelEn: 'Critical',
    labelVi: 'Nghiêm trọng',
  },
  major: {
    stroke: '#D97706',
    fill: 'rgba(217, 119, 6, 0.16)',
    fillSelected: 'rgba(217, 119, 6, 0.28)',
    badge: 'warning',
    labelEn: 'Major',
    labelVi: 'Lớn',
  },
  minor: {
    stroke: '#2563EB',
    fill: 'rgba(37, 99, 235, 0.15)',
    fillSelected: 'rgba(37, 99, 235, 0.26)',
    badge: 'info',
    labelEn: 'Minor',
    labelVi: 'Nhỏ',
  },
};

function formatFullTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

function getStatusMeta(
  status: InspectionStatus,
  t: (key: string) => string
): { label: string; variant: BadgeVariant } {
  switch (status) {
    case 'pass':
      return { label: t('common.pass'), variant: 'success' };
    case 'fail':
      return { label: t('common.fail'), variant: 'destructive' };
    case 'review':
      return { label: t('common.review'), variant: 'warning' };
  }
}

function getDispositionMeta(
  disposition: InspectionDisposition,
  t: (key: string) => string
): { label: string; variant: BadgeVariant } {
  switch (disposition) {
    case 'approve_lot':
      return { label: t('inspect.disposition.approve_lot'), variant: 'success' };
    case 'quarantine_ncr':
      return { label: t('inspect.disposition.quarantine_ncr'), variant: 'destructive' };
    case 'rework_required':
      return { label: t('inspect.disposition.rework_required'), variant: 'warning' };
  }
}

function getNcrMeta(
  status: NcrStatus,
  t: (key: string) => string
): { label: string; variant: BadgeVariant } {
  switch (status) {
    case 'open':
      return { label: t('reports.ncr.open'), variant: 'destructive' };
    case 'in_progress':
      return { label: t('reports.ncr.in_progress'), variant: 'warning' };
    case 'resolved':
      return { label: t('reports.ncr.resolved'), variant: 'info' };
    case 'verified':
      return { label: t('reports.ncr.verified'), variant: 'success' };
  }
}

function getProviderLabel(provider: AiProviderMode, lang: AppLanguage): string {
  switch (provider) {
    case 'edge_local':
      return lang === 'vi' ? 'Edge CV cục bộ (Ngoại tuyến)' : 'Edge Local CV (Offline)';
    case 'custom_yolo':
      return 'Custom YOLO / FastAPI';
    case 'gemini_vision':
      return 'Google Gemini Vision';
    case 'openai_vision':
      return 'OpenAI GPT-4o Vision';
  }
}

function getReviewMeta(
  state: DefectReviewState,
  lang: AppLanguage
): { label: string; variant: BadgeVariant } {
  switch (state) {
    case 'confirmed':
      return { label: lang === 'vi' ? 'Đã xác nhận' : 'Confirmed', variant: 'success' };
    case 'rejected':
      return { label: lang === 'vi' ? 'Loại báo giả (FP)' : 'Rejected (FP)', variant: 'secondary' };
    case 'pending':
      return { label: lang === 'vi' ? 'Chờ thẩm định' : 'Pending Audit', variant: 'warning' };
  }
}

function formatCategoryName(category: string): string {
  return category
    .split('_')
    .map((part) => (part.length > 0 ? part[0].toUpperCase() + part.slice(1) : ''))
    .join(' ');
}

function formatShiftLabel(shift: string, lang: AppLanguage): string {
  if (lang === 'vi') {
    if (shift === 'morning') return 'Ca sáng';
    if (shift === 'afternoon') return 'Ca chiều';
    if (shift === 'night') return 'Ca đêm';
    return shift;
  }
  const cap = shift ? shift.charAt(0).toUpperCase() + shift.slice(1) : '';
  return `${cap} Shift`;
}

function extractInlineSvgXml(uri: string | undefined): string | null {
  if (!uri || !uri.startsWith('data:image/svg+xml')) return null;
  const commaIdx = uri.indexOf(',');
  if (commaIdx === -1) return null;
  const payload = uri.slice(commaIdx + 1);
  try {
    return decodeURIComponent(payload);
  } catch {
    return null;
  }
}

function formatPhysicalDimensions(
  bbox: BoundingBox,
  scaleMmWidth: number,
  unitSystem: UnitSystem,
  calibrated = true
): { dimText: string; areaText: string } {
  if (!calibrated) {
    return {
      dimText: (bbox.width * 100).toFixed(1) + '% × ' + (bbox.height * 100).toFixed(1) + '% of image',
      areaText: (bbox.width * bbox.height * 100).toFixed(1) + '% of image area',
    };
  }
  const safeScale =
    Number.isFinite(scaleMmWidth) && scaleMmWidth > 0 ? scaleMmWidth : 120;
  const wMm = Math.max(0.1, bbox.width * safeScale);
  const hMm = Math.max(0.1, bbox.height * safeScale * ASPECT_RATIO);
  const areaMm2 = wMm * hMm;

  if (unitSystem === 'in') {
    const wIn = wMm / MM_PER_INCH;
    const hIn = hMm / MM_PER_INCH;
    const areaIn2 = areaMm2 / (MM_PER_INCH * MM_PER_INCH);
    return {
      dimText: wIn.toFixed(2) + ' × ' + hIn.toFixed(2) + ' in',
      areaText: areaIn2.toFixed(3) + ' in²',
    };
  }

  return {
    dimText: wMm.toFixed(1) + ' × ' + hMm.toFixed(1) + ' mm',
    areaText: areaMm2.toFixed(1) + ' mm²',
  };
}

function stripLeadingWhyPrefix(text: string): string {
  return text.replace(/^why\s*\d+\s*[:.-]\s*/i, '').trim();
}

interface MetadataRowProps {
  label: string;
  value: React.ReactNode;
  icon?: React.ReactNode;
  isLast?: boolean;
}

function MetadataRow({
  label,
  value,
  icon,
  isLast = false,
}: MetadataRowProps): React.JSX.Element {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.metaRow,
        !isLast
          ? { borderBottomWidth: 1, borderBottomColor: colors.border }
          : undefined,
      ]}
    >
      <View style={styles.metaLabelWrap}>
        {icon ? <View style={styles.metaIcon}>{icon}</View> : null}
        <Text style={[TYPOGRAPHY.caption, { color: colors.mutedForeground }]}>
          {label}
        </Text>
      </View>
      <View style={styles.metaValueWrap}>
        {typeof value === 'string' || typeof value === 'number' ? (
          <Text
            style={[
              TYPOGRAPHY.bodySm,
              { color: colors.foreground, fontWeight: '500', textAlign: 'right' },
            ]}
          >
            {value}
          </Text>
        ) : (
          value
        )}
      </View>
    </View>
  );
}

export default function InspectionDetailScreen(): React.JSX.Element {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const { width } = useWindowDimensions();
  const { colors, shadows } = useTheme();
  const { lang, t } = useI18n();
  const session = useSession();
  const {
    aiConfig,
    permissions,
    getInspectionById,
    loadInspectionEvidence,
    updateDefectReview,
    updateNcrStatus,
    attachCapaReport,
    showToast,
  } = useInspectionStore();

  const recordId = Array.isArray(params.id) ? params.id[0] : params.id;
  const record = recordId ? getInspectionById(recordId) : undefined;
  const isSignedLocked = Boolean(session?.user && record?.signatureDataUri);
  const needsEvidence = Boolean(
    !record || record.evidenceOmitted || record.evidence?.some((item) => !item.imageUri)
  );

  useEffect(() => {
    if (recordId && needsEvidence) {
      void loadInspectionEvidence(recordId).catch((error) => showToast('Evidence unavailable', error instanceof Error ? error.message : 'Check your connection', 'warning'));
    }
  }, [recordId, needsEvidence]);

  const isDesktop = width >= 960;

  const [showOverlays, setShowOverlays] = useState<boolean>(aiConfig.autoOverlayBoxes);
  const [selectedDefectId, setSelectedDefectId] = useState<string | null>(null);
  const [frameSize, setFrameSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [ncrNote, setNcrNote] = useState('');
  const [exporting, setExporting] = useState<'html' | 'json' | 'print' | 'pdf' | null>(null);
  const [originalOverlay, setOriginalOverlay] = useState(false);
  const [viewIndex, setViewIndex] = useState(0);
  const [generatingCapa, setGeneratingCapa] = useState(false);

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/inspections');
    }
  };

  const nativeSvgXml = useMemo(() => {
    if (!record || Platform.OS === 'web') return null;
    return extractInlineSvgXml(record.imageUri);
  }, [record]);

  const nativeSignatureSvgXml = useMemo(() => {
    if (!record?.signatureDataUri || Platform.OS === 'web') return null;
    return extractInlineSvgXml(record.signatureDataUri);
  }, [record?.signatureDataUri]);

  const ncrSteps = useMemo<
    { status: NcrStatus; label: string; shortDesc: string }[]
  >(
    () => [
      {
        status: 'open',
        label: t('reports.ncr.open'),
        shortDesc: lang === 'vi' ? 'Đã ghi nhận' : 'Issue logged',
      },
      {
        status: 'in_progress',
        label: t('reports.ncr.in_progress'),
        shortDesc: lang === 'vi' ? 'Đang xử lý' : 'Rework active',
      },
      {
        status: 'resolved',
        label: t('reports.ncr.resolved'),
        shortDesc: lang === 'vi' ? 'Đã khắc phục' : 'Fix applied',
      },
      {
        status: 'verified',
        label: t('reports.ncr.verified'),
        shortDesc: lang === 'vi' ? 'QA nghiệm thu' : 'QA closed',
      },
    ],
    [lang, t]
  );

  if (!record) {
    return (
      <AppShell
        title={lang === 'vi' ? 'Chứng nhận kiểm định' : 'Inspection Certificate'}
        subtitle={lang === 'vi' ? 'Tra cứu biên bản' : 'Record lookup'}
        showHeaderBorder
        headerBottom={
          <View style={styles.backBar}>
            <Button
              variant="outline"
              size="sm"
              leftIcon={<ArrowLeft size={14} color={colors.foreground} />}
              onPress={handleBack}
            >
              {t('common.back')}
            </Button>
          </View>
        }
      >
        <EmptyState
          title={
            lang === 'vi'
              ? 'Không tìm thấy chứng nhận kiểm định'
              : 'Inspection Certificate Not Found'
          }
          description={
            recordId
              ? lang === 'vi'
                ? `Không tìm thấy biên bản kiểm định với mã "${recordId}" trong bộ nhớ cục bộ.`
                : `No inspection record with ID "${recordId}" was found in local storage. It may have been cleared after a dataset reset.`
              : lang === 'vi'
                ? 'Không có mã biên bản trong đường dẫn.'
                : 'No inspection ID was provided in the route.'
          }
          icon={<AlertCircle size={22} color={colors.mutedForeground} />}
          action={
            <Button
              variant="default"
              size="md"
              leftIcon={<ArrowLeft size={15} color={colors.primaryForeground} />}
              onPress={() => router.replace('/inspections')}
            >
              {lang === 'vi' ? 'Quay lại Sổ cái Báo cáo' : 'Return to Reports'}
            </Button>
          }
        />
      </AppShell>
    );
  }

  const statusMeta = getStatusMeta(record.status, t);
  const dispositionMeta = getDispositionMeta(record.disposition, t);
  const showNcrWorkflow =
    record.disposition !== 'approve_lot' || Boolean(record.ncrStatus);
  const currentNcrStatus: NcrStatus = record.ncrStatus ?? 'open';
  const currentNcrStepIndex = ncrSteps.findIndex((s) => s.status === currentNcrStatus);

  const activeDefects = record.defects.filter((d) => d.reviewState !== 'rejected');
  const rejectedDefects = record.defects.filter((d) => d.reviewState === 'rejected');
  const checklistPassed = record.checklistResults.filter((c) => c.passed === true).length;
  const checklistFailed = record.checklistResults.filter((c) => c.passed === false).length;
  const scaleMmWidth = record.scaleMmWidth ?? aiConfig.scaleMmWidth ?? 120;
  const isScaleCalibrated = !record.inspectionMode || Boolean(record.scaleMmWidth && record.scaleMmWidth > 0);
  const certificatePayload = `inspectai://certificate/${record.code}`;

  const handleExport = async (format: 'html' | 'json') => {
    setExporting(format);
    try {
      const result = await exportInspectionReport(record, format);
      showToast(
        result.ok
          ? lang === 'vi'
            ? `Đã xuất báo cáo ${format.toUpperCase()}`
            : `${format.toUpperCase()} Report Ready`
          : lang === 'vi'
            ? `Lỗi xuất ${format.toUpperCase()}`
            : `Failed to Export ${format.toUpperCase()}`,
        result.message,
        result.ok ? 'success' : 'destructive'
      );
    } finally {
      setExporting(null);
    }
  };

  const handlePrint = async () => {
    setExporting('print');
    try {
      const result = await printInspectionReport(record);
      showToast(
        result.ok
          ? lang === 'vi'
            ? 'Đã mở bản xem trước in'
            : 'Print Preview Opened'
          : lang === 'vi'
            ? 'Lỗi in chứng nhận'
            : 'Print Error',
        result.message,
        result.ok ? 'info' : 'destructive'
      );
    } finally {
      setExporting(null);
    }
  };

  const handleGenerateCapa = async () => {
    setGeneratingCapa(true);
    try {
      const capa = await generateCapaReport(record, aiConfig);
      attachCapaReport(record.id, capa);
      showToast(
        lang === 'vi' ? 'Đã khởi tạo báo cáo 5-Why / 8D CAPA' : '5-Why / 8D CAPA Ready',
        `${capa.isoClause} · ${t(`capa.source.${capa.source}`)}`,
        'success'
      );
    } catch {
      showToast(
        lang === 'vi' ? 'Không thể tạo CAPA' : 'CAPA Generation Failed',
        lang === 'vi'
          ? 'Đã xảy ra lỗi khi tổng hợp phân tích nguyên nhân gốc.'
          : 'Unexpected error while synthesizing 5-Why CAPA report.',
        'destructive'
      );
    } finally {
      setGeneratingCapa(false);
    }
  };

  const handleCopyCertificateLink = () => {
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(certificatePayload).catch(() => {});
    }
    showToast(
      t('common.copied'),
      certificatePayload,
      'info'
    );
  };

  const handleDefectReview = (defect: DetectedDefect, nextState: DefectReviewState) => {
    const updated = updateDefectReview(record.id, defect.id, nextState);
    if (!updated) return;
    if (nextState === 'confirmed') {
      showToast(
        t('audit.defect_confirmed'),
        lang === 'vi'
          ? `Đã xác nhận ${defect.label} (${defect.isoCode}).`
          : `${defect.label} (${defect.isoCode}) verified by inspector.`,
        'success'
      );
    } else if (nextState === 'rejected') {
      showToast(
        t('audit.defect_rejected'),
        lang === 'vi'
          ? `Đã loại bỏ ${defect.label} và tính lại quyết định lô.`
          : `${defect.label} dismissed and lot disposition recalculated.`,
        'info'
      );
    }
  };

  const handleNcrStepSelect = (targetStatus: NcrStatus) => {
    // RBAC Guard: Verified / Closed NCR requires QA Lead or Plant Manager
    if (targetStatus === 'verified' && !permissions.canVerifyCloseNcr) {
      showToast(
        lang === 'vi' ? 'Yêu cầu quyền Trưởng nhóm QA' : 'QA Lead Approval Required',
        t('roles.permissionDenied', { role: t(`roles.${aiConfig.activeRole}`) }),
        'warning'
      );
      return;
    }

    const trimmedNote = ncrNote.trim();
    if (targetStatus === currentNcrStatus && !trimmedNote) {
      showToast(
        lang === 'vi' ? 'Đang ở trạng thái này' : 'Already at Stage',
        lang === 'vi'
          ? `NCR hiện đang ở bước "${getNcrMeta(targetStatus, t).label}". Nhập ghi chú để lưu cập nhật.`
          : `NCR is currently "${getNcrMeta(targetStatus, t).label}". Add a note to log an update.`,
        'default'
      );
      return;
    }

    updateNcrStatus(record.id, targetStatus, trimmedNote || undefined);
    setNcrNote('');
    showToast(
      `NCR · ${getNcrMeta(targetStatus, t).label}`,
      trimmedNote
        ? lang === 'vi'
          ? `Đã chuyển sang ${getNcrMeta(targetStatus, t).label} kèm ghi chú nghiệm thu.`
          : `Status set to ${getNcrMeta(targetStatus, t).label} with resolution note.`
        : lang === 'vi'
          ? `${record.code} đã chuyển sang ${getNcrMeta(targetStatus, t).label}.`
          : `${record.code} transitioned to ${getNcrMeta(targetStatus, t).label}.`,
      targetStatus === 'verified' ? 'success' : 'info'
    );
  };

  const handleFrameLayout = (event: LayoutChangeEvent) => {
    const { width: fw, height: fh } = event.nativeEvent.layout;
    if (fw !== frameSize.width || fh !== frameSize.height) {
      setFrameSize({ width: fw, height: fh });
    }
  };

  const selectedDefectIndex = selectedDefectId
    ? record.defects.findIndex((d) => d.id === selectedDefectId)
    : -1;

  // =========================================================================
  // SUB-SECTIONS (Desktop 2-col and Mobile stacked)
  // =========================================================================

  const currentEvidence = record.evidence?.[Math.min(viewIndex, record.evidence.length - 1)];
  const specimenCard = currentEvidence ? (
    <Card><CardHeader><CardTitle>{lang === 'vi' ? 'Bằng chứng nhiều góc' : 'Inspection evidence'} · {record.evidence!.length}</CardTitle></CardHeader>
    <CardContent style={{ gap: 12 }}>
      <View style={{ flexDirection:'row',flexWrap:'wrap',gap:8 }}>{record.evidence!.map((item,index)=><Button key={item.id} size="sm" variant={viewIndex===index?'default':'outline'} onPress={()=>setViewIndex(index)}>{item.angle}</Button>)}</View>
      <Switch label={lang==='vi'?'Xem vùng AI gốc':'Show original AI regions'} checked={originalOverlay} onCheckedChange={setOriginalOverlay}/>
      <EvidencePhoto uri={currentEvidence.imageUri} original={originalOverlay} defects={record.defects.filter(d=>d.evidenceId===currentEvidence.id)}/>
      <Text style={{color:colors.mutedForeground}}>{currentEvidence.modelVersion} · {currentEvidence.width} × {currentEvidence.height} · {currentEvidence.inferenceMs} ms</Text>
      {record.defects.filter(d=>d.evidenceId===currentEvidence.id).map(d=><Text key={d.id} style={{color:colors.foreground}}>{d.label} · {d.reviewState} · {d.source}{d.inspectorNote?' · '+d.inspectorNote:''}</Text>)}
    </CardContent></Card>
  ) : (
    <Card variant="default" padding="none">
      <CardHeader
        bordered
        right={
          <View style={styles.overlayToggleWrap}>
            <Eye size={14} color={colors.mutedForeground} />
            <Text style={[TYPOGRAPHY.caption, { color: colors.foreground, fontWeight: '500' }]}>
              {lang === 'vi' ? 'Hiện khung lỗi' : 'Show Overlays'}
            </Text>
            <Switch checked={showOverlays} onCheckedChange={setShowOverlays} />
          </View>
        }
      >
        <CardTitle>
          {lang === 'vi' ? 'Bằng chứng ảnh mẫu có gắn nhãn' : 'Annotated Specimen Evidence'}
        </CardTitle>
        <CardDescription>
          {lang === 'vi'
            ? `${record.aiModelVersion} · ${activeDefects.length} lỗi hiệu lực${rejectedDefects.length > 0 ? ` (${rejectedDefects.length} đã loại)` : ''}`
            : `${record.aiModelVersion} · ${activeDefects.length} active detection${activeDefects.length === 1 ? '' : 's'}${rejectedDefects.length > 0 ? ` (${rejectedDefects.length} rejected)` : ''}`}
        </CardDescription>
      </CardHeader>

      <CardContent style={{ paddingTop: 14, gap: 12 }}>
        <View
          onLayout={handleFrameLayout}
          style={[
            styles.specimenFrame,
            {
              borderColor: colors.border,
            },
          ]}
        >
          {nativeSvgXml ? (
            <View style={StyleSheet.absoluteFill}>
              <SvgXml xml={nativeSvgXml} width="100%" height="100%" />
            </View>
          ) : (
            <Image
              source={{ uri: record.imageUri }}
              style={StyleSheet.absoluteFill}
              resizeMode="cover"
            />
          )}

          {selectedDefectId ? (
            <Pressable
              accessibilityLabel="Clear defect selection"
              onPress={() => setSelectedDefectId(null)}
              style={StyleSheet.absoluteFill}
            />
          ) : null}

          {showOverlays && frameSize.width > 0 && frameSize.height > 0
            ? record.defects.map((defect, index) => {
                const palette = SEVERITY_BOX_COLORS[defect.severity];
                const isSelected = selectedDefectId === defect.id;
                const isRejected = defect.reviewState === 'rejected';
                const left = Math.max(2, defect.bbox.x * frameSize.width);
                const top = Math.max(2, defect.bbox.y * frameSize.height);
                const boxW = Math.max(
                  24,
                  Math.min(frameSize.width - left - 2, defect.bbox.width * frameSize.width)
                );
                const boxH = Math.max(
                  24,
                  Math.min(frameSize.height - top - 2, defect.bbox.height * frameSize.height)
                );
                const flipTagInside = top < 24;

                return (
                  <Pressable
                    key={defect.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Inspect finding ${index + 1}: ${defect.label}`}
                    onPress={() =>
                      setSelectedDefectId((prev) => (prev === defect.id ? null : defect.id))
                    }
                    style={[
                      styles.bboxOverlay,
                      isSelected ? shadows.md : undefined,
                      {
                        left,
                        top,
                        width: boxW,
                        height: boxH,
                        borderColor: palette.stroke,
                        borderWidth: isSelected ? 2.5 : 1.75,
                        borderStyle: isRejected ? 'dashed' : 'solid',
                        backgroundColor: isSelected ? palette.fillSelected : palette.fill,
                        opacity: isRejected ? 0.48 : 1,
                        zIndex: isSelected ? 20 : 10,
                      },
                      Platform.OS === 'web' ? styles.webPointer : undefined,
                    ]}
                  >
                    <View
                      style={[
                        styles.bboxTag,
                        {
                          backgroundColor: palette.stroke,
                          top: flipTagInside ? 3 : -21,
                          left: flipTagInside ? 3 : -2,
                        },
                      ]}
                    >
                      <Text numberOfLines={1} style={styles.bboxTagText}>
                        {`#${index + 1} ${defect.label}${
                          aiConfig.showConfidenceLabels
                            ? ` · ${Math.round(defect.confidence * 100)}%`
                            : ''
                        }${isRejected ? ' [FP]' : ''}`}
                      </Text>
                    </View>
                  </Pressable>
                );
              })
            : null}

          <View style={styles.viewportHud}>
            <View style={styles.viewportLegend}>
              <View style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: '#E11D48' }]} />
                <Text style={styles.viewportHudText}>
                  {lang === 'vi' ? 'Nghiêm trọng' : 'Critical'}
                </Text>
              </View>
              <View style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: '#D97706' }]} />
                <Text style={styles.viewportHudText}>
                  {lang === 'vi' ? 'Lớn' : 'Major'}
                </Text>
              </View>
              <View style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: '#2563EB' }]} />
                <Text style={styles.viewportHudText}>
                  {lang === 'vi' ? 'Nhỏ' : 'Minor'}
                </Text>
              </View>
            </View>
            <Text style={styles.viewportHudText}>
              {showOverlays
                ? isScaleCalibrated
                  ? lang === 'vi'
                    ? 'Hiệu chuẩn ' + scaleMmWidth + ' mm · Chạm khung để chọn'
                    : 'Calibrated ' + scaleMmWidth + ' mm · Tap box to highlight'
                  : lang === 'vi'
                    ? 'Khung lỗi theo tỉ lệ ảnh · Chạm khung để chọn'
                    : 'Image-relative boxes · Tap box to highlight'
                : lang === 'vi'
                  ? 'Đã ẩn khung lỗi'
                  : 'Overlays hidden'}
            </Text>
          </View>
        </View>

        {selectedDefectIndex >= 0 ? (
          <View
            style={[
              styles.selectionBanner,
              {
                backgroundColor: colors.secondary,
                borderColor: colors.borderStrong,
              },
            ]}
          >
            <Text
              numberOfLines={1}
              style={[
                TYPOGRAPHY.caption,
                { color: colors.foreground, fontWeight: '500', flex: 1 },
              ]}
            >
              {lang === 'vi'
                ? `Đang chọn lỗi #${selectedDefectIndex + 1}: ${record.defects[selectedDefectIndex].label}`
                : `Highlighting Finding #${selectedDefectIndex + 1}: ${record.defects[selectedDefectIndex].label}`}
            </Text>
            <Pressable
              onPress={() => setSelectedDefectId(null)}
              style={Platform.OS === 'web' ? styles.webPointer : undefined}
            >
              <Text
                style={[
                  TYPOGRAPHY.caption,
                  { color: colors.mutedForeground, fontWeight: '600' },
                ]}
              >
                {lang === 'vi' ? 'Bỏ chọn' : 'Clear'}
              </Text>
            </Pressable>
          </View>
        ) : null}
      </CardContent>
    </Card>
  );

  // =========================================================================
  // AI COPILOT — 5-WHY & 8D CAPA ANALYSIS CARD
  // =========================================================================
  const capaCard = (
    <Card variant="default" padding="none">
      <CardHeader
        bordered
        right={
          <Button
            variant={record.capaReport ? 'outline' : 'default'}
            size="sm"
            loading={generatingCapa}
            leftIcon={
              record.capaReport ? (
                <RefreshCw size={13} color={colors.foreground} />
              ) : (
                <Sparkles size={13} color={colors.primaryForeground} />
              )
            }
            onPress={() => void handleGenerateCapa()}
          >
            {generatingCapa
              ? t('capa.generating')
              : record.capaReport
                ? t('capa.regenerate')
                : lang === 'vi'
                  ? t('capa.generate')
                  : 'Generate 5-Why / 8D CAPA'}
          </Button>
        }
      >
        <View style={styles.cardTitleWithIcon}>
          <Sparkles size={16} color={colors.foreground} />
          <CardTitle>{t('capa.title')}</CardTitle>
        </View>
        <CardDescription>{t('capa.subtitle')}</CardDescription>
      </CardHeader>

      <CardContent style={{ paddingTop: 14, gap: 14 }}>
        {!record.capaReport ? (
          <View
            style={[
              styles.capaEmptyBox,
              {
                backgroundColor: colors.canvasSubtle,
                borderColor: colors.border,
              },
            ]}
          >
            <Text style={[TYPOGRAPHY.bodySm, { color: colors.mutedForeground }]}>
              {t('capa.emptyPrompt')}
            </Text>
          </View>
        ) : (
          <>
            {/* Metadata & Root Cause Category Strip */}
            <View style={styles.capaMetaPills}>
              <Badge
                label={t(`capa.source.${record.capaReport.source}`)}
                variant="info"
                size="sm"
                dot
              />
              <Badge
                label={`${t('capa.isoClause')}: ${record.capaReport.isoClause}`}
                variant="outline"
                size="sm"
                rounded="md"
              />
              <Badge
                label={`${t('capa.dueDate')}: ${record.capaReport.targetDueDate}`}
                variant="warning"
                size="sm"
                rounded="md"
              />
            </View>

            <View
              style={[
                styles.capaCategoryBox,
                {
                  backgroundColor: colors.canvasSubtle,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text
                style={[
                  TYPOGRAPHY.micro,
                  { color: colors.mutedForeground, fontWeight: '600' },
                ]}
              >
                {t('capa.rootCauseCategory').toUpperCase()}
              </Text>
              <Text
                style={[
                  TYPOGRAPHY.h4,
                  { color: colors.foreground, marginTop: 3 },
                ]}
              >
                {record.capaReport.rootCauseCategory}
              </Text>
            </View>

            {/* Immediate Containment Callout */}
            <Alert
              variant="warning"
              title={t('capa.containment')}
              description={record.capaReport.immediateContainment}
            />

            {/* Numbered 5-Why Causal Chain (1..5) */}
            <View style={styles.capaSectionBlock}>
              <Text
                style={[
                  TYPOGRAPHY.label,
                  { color: colors.foreground, fontWeight: '600' },
                ]}
              >
                {t('capa.fiveWhys')}
              </Text>
              <View style={styles.fiveWhyList}>
                {record.capaReport.fiveWhys.map((whyText, idx) => (
                  <View
                    key={`why-${idx}`}
                    style={[
                      styles.fiveWhyRow,
                      {
                        backgroundColor: colors.canvasSubtle,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.fiveWhyBadge,
                        { backgroundColor: colors.primary },
                      ]}
                    >
                      <Text
                        style={[
                          TYPOGRAPHY.micro,
                          {
                            color: colors.primaryForeground,
                            fontWeight: '700',
                            fontVariant: ['tabular-nums'],
                          },
                        ]}
                      >
                        {idx + 1}
                      </Text>
                    </View>
                    <Text
                      style={[
                        TYPOGRAPHY.bodySm,
                        { color: colors.foreground, flex: 1 },
                      ]}
                    >
                      {stripLeadingWhyPrefix(whyText)}
                    </Text>
                  </View>
                ))}
              </View>
            </View>

            <Separator />

            {/* Corrective Actions & Preventive Actions */}
            <View style={styles.capaActionsGrid}>
              <View style={styles.capaListCol}>
                <Text
                  style={[
                    TYPOGRAPHY.label,
                    { color: colors.foreground, fontWeight: '600' },
                  ]}
                >
                  {t('capa.corrective')}
                </Text>
                <View style={styles.capaBulletList}>
                  {record.capaReport.correctiveActions.map((act, idx) => (
                    <View key={`corr-${idx}`} style={styles.capaBulletRow}>
                      <CheckCircle2
                        size={14}
                        color={colors.status.success.solid}
                        style={{ marginTop: 3, flexShrink: 0 }}
                      />
                      <Text
                        style={[
                          TYPOGRAPHY.bodySm,
                          { color: colors.foreground, flex: 1 },
                        ]}
                      >
                        {act}
                      </Text>
                    </View>
                  ))}
                </View>
              </View>

              <View style={styles.capaListCol}>
                <Text
                  style={[
                    TYPOGRAPHY.label,
                    { color: colors.foreground, fontWeight: '600' },
                  ]}
                >
                  {t('capa.preventive')}
                </Text>
                <View style={styles.capaBulletList}>
                  {record.capaReport.preventiveActions.map((act, idx) => (
                    <View key={`prev-${idx}`} style={styles.capaBulletRow}>
                      <ShieldCheck
                        size={14}
                        color={colors.status.info.solid}
                        style={{ marginTop: 3, flexShrink: 0 }}
                      />
                      <Text
                        style={[
                          TYPOGRAPHY.bodySm,
                          { color: colors.foreground, flex: 1 },
                        ]}
                      >
                        {act}
                      </Text>
                    </View>
                  ))}
                </View>
              </View>
            </View>
          </>
        )}
      </CardContent>
    </Card>
  );

  // =========================================================================
  // AI DEFECT FINDINGS & HITL AUDIT CARD (WITH CALIBRATED MM / IN DIMENSIONS)
  // =========================================================================
  const defectFindingsCard = (
    <Card variant="default" padding="none">
      <CardHeader
        bordered
        right={
          <Badge
            label={
              lang === 'vi'
                ? `${activeDefects.length} Hiệu lực / ${record.defects.length} Tổng`
                : `${activeDefects.length} Active / ${record.defects.length} Total`
            }
            variant={activeDefects.length > 0 ? 'warning' : 'success'}
            size="sm"
          />
        }
      >
        <CardTitle>{t('inspect.defectReview')}</CardTitle>
        <CardDescription>
          {isSignedLocked
            ? lang === 'vi'
              ? 'Bằng chứng đã ký (chỉ đọc) — duyệt hoặc yêu cầu kiểm tra lại trong Nhiệm vụ & quản lý'
              : 'Signed evidence (read-only) — approve or request reinspection in Tasks & management'
            : lang === 'vi'
              ? 'Xác nhận lỗi thật hoặc loại báo giả để tự động cập nhật quyết định lô hàng'
              : 'Confirm true defects or reject false positives to recalculate lot disposition live'}
        </CardDescription>
      </CardHeader>

      <CardContent style={{ paddingTop: 14, gap: 12 }}>
        {record.defects.length === 0 ? (
          <Alert
            variant="success"
            title={
              lang === 'vi'
                ? 'Không phát hiện lỗi không phù hợp'
                : 'Zero Non-Conformities Detected'
            }
            description={
              record.inspectionMode
                ? lang === 'vi'
                  ? 'Không có phát hiện vượt ngưỡng; người kiểm tra đã xem ảnh và ký xác nhận.'
                  : 'No findings exceeded the threshold; the inspector reviewed the image and signed off.'
                : lang === 'vi'
                  ? 'Mẫu đạt chuẩn kiểm tra thị giác tự động với độ tin cậy ' + (record.overallConfidence * 100).toFixed(1) + '% (ngưỡng ' + Math.round(record.confidenceThreshold * 100) + '%).'
                  : 'Specimen passed automated visual inference with ' + (record.overallConfidence * 100).toFixed(1) + '% confidence above the ' + Math.round(record.confidenceThreshold * 100) + '% threshold.'
            }
          />
        ) : (
          record.defects.map((defect, index) => {
            const sevMeta = SEVERITY_BOX_COLORS[defect.severity];
            const reviewMeta = getReviewMeta(defect.reviewState, lang);
            const isSelected = selectedDefectId === defect.id;
            const isRejected = defect.reviewState === 'rejected';
            const dims = formatPhysicalDimensions(
              defect.bbox,
              scaleMmWidth,
              aiConfig.unitSystem,
              isScaleCalibrated
            );

            return (
              <Pressable
                key={defect.id}
                onPress={() =>
                  setSelectedDefectId((prev) => (prev === defect.id ? null : defect.id))
                }
                style={[
                  styles.defectCard,
                  {
                    backgroundColor: isSelected ? colors.canvasSubtle : colors.card,
                    borderColor: isSelected ? sevMeta.stroke : colors.border,
                    borderWidth: isSelected ? 1.5 : 1,
                    opacity: isRejected ? 0.78 : 1,
                  },
                  Platform.OS === 'web' ? styles.webPointer : undefined,
                ]}
              >
                {/* Defect Header */}
                <View style={styles.defectHeaderRow}>
                  <View style={styles.defectTitleWrap}>
                    <View
                      style={[
                        styles.defectIndexBadge,
                        { backgroundColor: sevMeta.stroke },
                      ]}
                    >
                      <Text style={styles.defectIndexText}>{`#${index + 1}`}</Text>
                    </View>
                    <View style={styles.defectNameCol}>
                      <View style={styles.defectNameInline}>
                        <Text
                          style={[
                            TYPOGRAPHY.h4,
                            {
                              color: colors.foreground,
                              textDecorationLine: isRejected ? 'line-through' : 'none',
                            },
                          ]}
                        >
                          {defect.label}
                        </Text>
                        {defect.isManual ? (
                          <Badge
                            label={lang === 'vi' ? 'Thủ công' : 'Manual'}
                            variant="outline"
                            size="sm"
                            rounded="md"
                          />
                        ) : null}
                      </View>
                      <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
                        {formatCategoryName(defect.category)}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.defectBadgesWrap}>
                    <Badge
                      label={lang === 'vi' ? sevMeta.labelVi : sevMeta.labelEn}
                      variant={sevMeta.badge}
                      size="sm"
                      dot
                    />
                    <Badge
                      label={defect.isoCode}
                      variant="outline"
                      size="sm"
                      rounded="md"
                      textStyle={TYPOGRAPHY.mono}
                    />
                    <Badge
                      label={`${(defect.confidence * 100).toFixed(1)}%`}
                      variant="secondary"
                      size="sm"
                      rounded="md"
                      textStyle={{ fontVariant: ['tabular-nums'] }}
                    />
                  </View>
                </View>

                {/* Calibrated Physical Metrology Strip */}
                <View
                  style={[
                    styles.metrologyStrip,
                    {
                      backgroundColor: colors.secondary,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Ruler size={13} color={colors.mutedForeground} />
                  <Text
                    style={[
                      TYPOGRAPHY.mono,
                      {
                        color: colors.foreground,
                        fontSize: 11.5,
                        fontWeight: '600',
                        fontVariant: ['tabular-nums'],
                      },
                    ]}
                  >
                    {dims.dimText}
                  </Text>
                  <Text
                    style={[
                      TYPOGRAPHY.micro,
                      { color: colors.mutedForeground, fontVariant: ['tabular-nums'] },
                    ]}
                  >
                    {isScaleCalibrated
                      ? lang === 'vi'
                        ? '· Diện tích ' + dims.areaText + ' (Khung ' + scaleMmWidth + ' mm)'
                        : '· Area ' + dims.areaText + ' (FOV ' + scaleMmWidth + ' mm)'
                      : lang === 'vi'
                        ? '· Tỉ lệ ảnh ' + dims.areaText
                        : '· Image-relative ' + dims.areaText}
                  </Text>
                </View>

                {/* Root Cause & Action Panel */}
                <View
                  style={[
                    styles.defectDetailsBox,
                    {
                      backgroundColor: colors.canvasSubtle,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <View style={styles.defectDetailRow}>
                    <Text
                      style={[
                        TYPOGRAPHY.micro,
                        { color: colors.mutedForeground, fontWeight: '600' },
                      ]}
                    >
                      {lang === 'vi' ? 'NGUYÊN NHÂN GỐC' : 'ROOT CAUSE'}
                    </Text>
                    <Text
                      style={[
                        TYPOGRAPHY.bodySm,
                        { color: colors.foreground, marginTop: 2 },
                      ]}
                    >
                      {defect.rootCause}
                    </Text>
                  </View>

                  <Separator />

                  <View style={styles.defectDetailRow}>
                    <Text
                      style={[
                        TYPOGRAPHY.micro,
                        { color: colors.mutedForeground, fontWeight: '600' },
                      ]}
                    >
                      {lang === 'vi' ? 'KHUYẾN NGHỊ XỬ LÝ' : 'RECOMMENDED ACTION'}
                    </Text>
                    <Text
                      style={[
                        TYPOGRAPHY.bodySm,
                        { color: colors.foreground, marginTop: 2 },
                      ]}
                    >
                      {defect.recommendedAction}
                    </Text>
                  </View>

                  {defect.inspectorNote ? (
                    <>
                      <Separator />
                      <View style={styles.defectDetailRow}>
                        <Text
                          style={[
                            TYPOGRAPHY.micro,
                            { color: colors.mutedForeground, fontWeight: '600' },
                          ]}
                        >
                          {lang === 'vi' ? 'GHI CHÚ KỸ SƯ' : 'INSPECTOR NOTE'}
                        </Text>
                        <Text
                          style={[
                            TYPOGRAPHY.caption,
                            { color: colors.foreground, marginTop: 2 },
                          ]}
                        >
                          {defect.inspectorNote}
                        </Text>
                      </View>
                    </>
                  ) : null}
                </View>

                {/* Live HITL Audit Buttons */}
                <View style={styles.hitlBar}>
                  <Badge label={reviewMeta.label} variant={reviewMeta.variant} size="sm" dot />

                  {isSignedLocked ? (
                    <Badge
                      label={lang === 'vi' ? 'Đã khóa (đã ký)' : 'Locked (signed)'}
                      variant="secondary"
                      size="sm"
                      icon={<Lock size={11} color={colors.mutedForeground} />}
                    />
                  ) : (
                    <View style={styles.hitlButtons}>
                      <Button
                        variant={defect.reviewState === 'confirmed' ? 'default' : 'outline'}
                        size="sm"
                        leftIcon={
                          <Check
                            size={13}
                            color={
                              defect.reviewState === 'confirmed'
                                ? colors.primaryForeground
                                : colors.status.success.solid
                            }
                          />
                        }
                        onPress={() => handleDefectReview(defect, 'confirmed')}
                      >
                        {t('common.confirm')}
                      </Button>
                      <Button
                        variant={defect.reviewState === 'rejected' ? 'destructive' : 'outline'}
                        size="sm"
                        leftIcon={
                          <X
                            size={13}
                            color={
                              defect.reviewState === 'rejected'
                                ? colors.destructiveForeground
                                : colors.status.destructive.solid
                            }
                          />
                        }
                        onPress={() => handleDefectReview(defect, 'rejected')}
                      >
                        {t('common.reject')}
                      </Button>
                    </View>
                  )}
                </View>
              </Pressable>
            );
          })
        )}
      </CardContent>
    </Card>
  );

  // =========================================================================
  // DIGITAL SIGN-OFF & CERTIFICATE VERIFICATION CARD (SIGNATURE + QR)
  // =========================================================================
  const signoffVerificationCard = (
    <Card variant="default" padding="none">
      <CardHeader
        bordered
        right={
          <Badge
            label={
              record.signatureDataUri
                ? t('inspect.signatureSigned')
                : lang === 'vi'
                  ? 'Chưa ký số'
                  : 'Unsigned'
            }
            variant={record.signatureDataUri ? 'success' : 'secondary'}
            size="sm"
            dot
          />
        }
      >
        <View style={styles.cardTitleWithIcon}>
          <PenTool size={16} color={colors.foreground} />
          <CardTitle>{t('reports.digitalSignature')}</CardTitle>
        </View>
        <CardDescription>
          {lang === 'vi'
            ? 'Xác thực chữ ký kỹ sư, vai trò RBAC và mã QR chứng nhận ISO'
            : 'Embedded inspector sign-off, RBAC role attribution & verifiable QR seal'}
        </CardDescription>
      </CardHeader>

      <CardContent style={{ paddingTop: 14, gap: 14 }}>
        {/* Signature Plate */}
        <View
          style={[
            styles.signaturePlate,
            {
              backgroundColor: record.signatureDataUri ? '#FFFFFF' : colors.canvasSubtle,
              borderColor: colors.border,
            },
          ]}
        >
          {record.signatureDataUri ? (
            nativeSignatureSvgXml ? (
              <SvgXml xml={nativeSignatureSvgXml} width="100%" height={92} />
            ) : (
              <Image
                source={{ uri: record.signatureDataUri }}
                style={styles.signatureImage}
                resizeMode="contain"
              />
            )
          ) : (
            <View style={styles.unsignedPlaceholder}>
              <PenTool size={16} color={colors.subtleForeground} />
              <Text style={[TYPOGRAPHY.caption, { color: colors.mutedForeground }]}>
                {lang === 'vi'
                  ? 'Chưa có chữ ký tay SVG — có thể ký trực tiếp tại Xưởng Kiểm Tra AI'
                  : 'No SVG signature captured — sign inside AI Inspection Studio'}
              </Text>
            </View>
          )}
        </View>

        {/* Signer Identity & RoleBadge */}
        <View style={styles.signerRow}>
          <View style={styles.signerTextCol}>
            <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
              {lang === 'vi' ? 'KỸ SƯ KÝ XÁC NHẬN' : 'INSPECTING ENGINEER'}
            </Text>
            <Text
              style={[
                TYPOGRAPHY.h4,
                { color: colors.foreground, marginTop: 2 },
              ]}
            >
              {record.inspectorName}
            </Text>
          </View>
          <RoleBadge
            role={record.signedByRole ?? 'qc_inspector'}
            size="sm"
            labelOverride={t(`roles.${record.signedByRole ?? 'qc_inspector'}`)}
          />
        </View>

        {/* Compact Certificate Verification QR Card */}
        <QrCodeCard
          payload={certificatePayload}
          title={t('reports.verificationQr')}
          subtitle={`${record.assetCode} · ${record.plantName}`}
          codeLabel={record.code}
          compact
          onCopyLink={handleCopyCertificateLink}
          onPrintTag={() => void handlePrint()}
        />
      </CardContent>
    </Card>
  );

  const metadataCard = (
    <Card variant="default" padding="none">
      <CardHeader bordered>
        <CardTitle>
          {lang === 'vi' ? 'Thông tin kiểm định & Telemetry AI' : 'Inspection Metadata & AI Telemetry'}
        </CardTitle>
        <CardDescription>
          {lang === 'vi'
            ? 'Truy xuất nguồn gốc thiết bị, ca làm việc & thông số mô hình'
            : 'Asset traceability, shift sign-off & inference diagnostics'}
        </CardDescription>
      </CardHeader>

      <CardContent style={{ paddingTop: 6, gap: 0 }}>
        <MetadataRow
          label={lang === 'vi' ? 'Thiết bị' : 'Asset'}
          icon={<Layers size={13} color={colors.mutedForeground} />}
          value={
            <Pressable
              accessibilityRole="link"
              onPress={() => router.push(`/asset/${record.assetId}`)}
              style={({ pressed }) => [
                styles.assetLinkPill,
                {
                  backgroundColor: pressed ? colors.hover : colors.secondary,
                  borderColor: colors.border,
                },
                Platform.OS === 'web' ? styles.webPointer : undefined,
              ]}
            >
              <View style={styles.assetLinkTextCol}>
                <Text
                  numberOfLines={1}
                  style={[
                    TYPOGRAPHY.bodySm,
                    { color: colors.foreground, fontWeight: '600', textAlign: 'right' },
                  ]}
                >
                  {record.assetName}
                </Text>
                <Text
                  style={[
                    TYPOGRAPHY.mono,
                    { color: colors.mutedForeground, fontSize: 11, textAlign: 'right' },
                  ]}
                >
                  {record.assetCode}
                </Text>
              </View>
              <ExternalLink size={13} color={colors.mutedForeground} />
            </Pressable>
          }
        />

        <MetadataRow
          label={lang === 'vi' ? 'Nhà máy & Dây chuyền' : 'Plant & Line'}
          icon={<Building2 size={13} color={colors.mutedForeground} />}
          value={`${record.plantName} · ${record.lineName}`}
        />

        <MetadataRow
          label={lang === 'vi' ? 'Kỹ sư & Ca' : 'Inspector & Shift'}
          icon={<User size={13} color={colors.mutedForeground} />}
          value={`${record.inspectorName} (${formatShiftLabel(record.shift, lang)})`}
        />

        <MetadataRow
          label={lang === 'vi' ? 'Thời điểm' : 'Timestamp'}
          icon={<Calendar size={13} color={colors.mutedForeground} />}
          value={
            <Text style={[TYPOGRAPHY.mono, { color: colors.foreground }]}>
              {formatFullTimestamp(record.createdAt)}
            </Text>
          }
        />

        <MetadataRow
          label={lang === 'vi' ? 'Phiên bản AI' : 'AI Model Version'}
          icon={<Sparkles size={13} color={colors.mutedForeground} />}
          value={
            <Text style={[TYPOGRAPHY.mono, { color: colors.foreground }]}>
              {record.aiModelVersion}
            </Text>
          }
        />

        <MetadataRow
          label={lang === 'vi' ? 'Động cơ AI' : 'Provider'}
          icon={<Cpu size={13} color={colors.mutedForeground} />}
          value={getProviderLabel(record.aiProvider, lang)}
        />

        <MetadataRow
          label={lang === 'vi' ? 'Độ trễ suy luận' : 'Inference Latency'}
          icon={<Gauge size={13} color={colors.mutedForeground} />}
          value={
            <Text
              style={[
                TYPOGRAPHY.mono,
                { color: colors.foreground, fontVariant: ['tabular-nums'] },
              ]}
            >
              {`${Math.round(record.inferenceMs)} ms`}
            </Text>
          }
        />

        <MetadataRow
          label={lang === 'vi' ? 'Hiệu chuẩn khung hình' : 'Optical Calibration'}
          icon={<Ruler size={13} color={colors.mutedForeground} />}
          value={
            <Text
              style={[
                TYPOGRAPHY.mono,
                { color: colors.foreground, fontVariant: ['tabular-nums'] },
              ]}
            >
              {isScaleCalibrated
                ? aiConfig.unitSystem === 'in'
                  ? (scaleMmWidth / MM_PER_INCH).toFixed(2) + ' in (' + scaleMmWidth + ' mm)'
                  : scaleMmWidth + ' mm'
                : lang === 'vi'
                  ? 'Chưa hiệu chuẩn · chỉ dùng tọa độ ảnh'
                  : 'Not calibrated · image coordinates only'}
            </Text>
          }
        />

        <MetadataRow
          label={lang === 'vi' ? 'Ngưỡng tin cậy' : 'Confidence Threshold'}
          value={
            <Text
              style={[
                TYPOGRAPHY.mono,
                { color: colors.foreground, fontVariant: ['tabular-nums'] },
              ]}
            >
              {`${Math.round(record.confidenceThreshold * 100)}%`}
            </Text>
          }
        />

        <MetadataRow
          label={lang === 'vi' ? 'Độ tin cậy tổng thể' : 'Overall Confidence'}
          value={
            <View style={styles.confidenceInline}>
              <View style={styles.confidenceBarWrap}>
                <Progress
                  value={Math.round(record.overallConfidence * 100)}
                  max={100}
                  size="sm"
                  tone={record.overallConfidence >= 0.85 ? 'success' : 'warning'}
                />
              </View>
              <Text
                style={[
                  TYPOGRAPHY.mono,
                  {
                    color: colors.foreground,
                    fontWeight: '700',
                    fontVariant: ['tabular-nums'],
                  },
                ]}
              >
                {`${(record.overallConfidence * 100).toFixed(1)}%`}
              </Text>
            </View>
          }
        />

        <MetadataRow
          label={lang === 'vi' ? 'Trạng thái đồng bộ' : 'Sync Status'}
          isLast
          value={
            record.synced ? (
              <Badge
                label={
                  record.syncedAt
                    ? `${lang === 'vi' ? 'Đã đồng bộ' : 'Synced'} · ${formatFullTimestamp(record.syncedAt)}`
                    : lang === 'vi'
                      ? 'Đã đồng bộ'
                      : 'Cloud Synced'
                }
                variant="success"
                size="sm"
                icon={<Cloud size={11} color={colors.status.success.foreground} />}
              />
            ) : (
              <Badge
                label={lang === 'vi' ? 'Chờ đồng bộ ngoại tuyến' : 'Pending Offline Sync'}
                variant="warning"
                size="sm"
                icon={<CloudOff size={11} color={colors.status.warning.foreground} />}
              />
            )
          }
        />

        {record.summaryNote ? (
          <View
            style={[
              styles.summaryNoteBox,
              {
                backgroundColor: colors.canvasSubtle,
                borderColor: colors.border,
              },
            ]}
          >
            <View style={styles.summaryNoteHeader}>
              <FileText size={13} color={colors.mutedForeground} />
              <Text
                style={[
                  TYPOGRAPHY.micro,
                  { color: colors.mutedForeground, fontWeight: '600' },
                ]}
              >
                {lang === 'vi' ? 'NHẬT KÝ KỸ THUẬT & NCR' : 'ENGINEERING & NCR LOG'}
              </Text>
            </View>
            <Text style={[TYPOGRAPHY.bodySm, { color: colors.foreground, marginTop: 6 }]}>
              {record.summaryNote}
            </Text>
          </View>
        ) : null}
      </CardContent>
    </Card>
  );

  // =========================================================================
  // NCR CORRECTIVE ACTION WORKFLOW CARD (WITH RBAC GUARD ON VERIFIED)
  // =========================================================================
  const nextWorkflowStep =
    currentNcrStepIndex >= 0 && currentNcrStepIndex < ncrSteps.length - 1
      ? ncrSteps[currentNcrStepIndex + 1]
      : null;
  const isNextStepVerifyLocked =
    nextWorkflowStep?.status === 'verified' && !permissions.canVerifyCloseNcr;

  const ncrWorkflowCard = showNcrWorkflow ? (
    <Card variant="default" padding="none">
      <CardHeader
        bordered
        right={
          <Badge
            label={getNcrMeta(currentNcrStatus, t).label}
            variant={getNcrMeta(currentNcrStatus, t).variant}
            dot
          />
        }
      >
        <View style={styles.cardTitleWithIcon}>
          <ShieldAlert size={16} color={colors.status.destructive.solid} />
          <CardTitle>
            {lang === 'vi' ? 'Quy trình khắc phục NCR' : 'NCR Corrective Action Workflow'}
          </CardTitle>
        </View>
        <CardDescription>
          {lang === 'vi'
            ? 'Nhấn vào từng giai đoạn để cập nhật tiến độ khắc phục NCR trực tiếp'
            : 'Click any lifecycle stage pill to update NCR status immediately'}
        </CardDescription>
      </CardHeader>

      <CardContent style={{ paddingTop: 14, gap: 14 }}>
        <View style={styles.ncrStepsGrid}>
          {ncrSteps.map((step, idx) => {
            const isCurrent = step.status === currentNcrStatus;
            const isCompleted = idx < currentNcrStepIndex;
            const isLocked = step.status === 'verified' && !permissions.canVerifyCloseNcr;
            const stepMeta = getNcrMeta(step.status, t);

            return (
              <Pressable
                key={step.status}
                accessibilityRole="button"
                accessibilityState={{ selected: isCurrent }}
                onPress={() => handleNcrStepSelect(step.status)}
                style={({ pressed }) => [
                  styles.ncrStepPill,
                  {
                    backgroundColor: isCurrent
                      ? colors.primary
                      : isCompleted
                        ? colors.status.success.background
                        : pressed
                          ? colors.hover
                          : colors.card,
                    borderColor: isCurrent
                      ? colors.primary
                      : isCompleted
                        ? colors.status.success.border
                        : isLocked
                          ? colors.status.warning.border
                          : colors.border,
                    opacity: isLocked && !isCurrent ? 0.78 : 1,
                  },
                  Platform.OS === 'web' ? styles.webPointer : undefined,
                ]}
              >
                <View style={styles.ncrStepTop}>
                  <View
                    style={[
                      styles.ncrStepNum,
                      {
                        backgroundColor: isCurrent
                          ? 'rgba(255,255,255,0.18)'
                          : isCompleted
                            ? colors.status.success.solid
                            : isLocked
                              ? colors.status.warning.background
                              : colors.secondary,
                      },
                    ]}
                  >
                    {isCompleted ? (
                      <Check size={10} color="#FFFFFF" />
                    ) : isLocked ? (
                      <Lock size={10} color={colors.status.warning.solid} />
                    ) : (
                      <Text
                        style={[
                          TYPOGRAPHY.micro,
                          {
                            color: isCurrent
                              ? colors.primaryForeground
                              : colors.mutedForeground,
                            fontWeight: '700',
                            fontSize: 10,
                          },
                        ]}
                      >
                        {idx + 1}
                      </Text>
                    )}
                  </View>
                  <Text
                    numberOfLines={1}
                    style={[
                      TYPOGRAPHY.label,
                      {
                        color: isCurrent
                          ? colors.primaryForeground
                          : isCompleted
                            ? colors.status.success.foreground
                            : colors.foreground,
                        fontWeight: isCurrent ? '600' : '500',
                        fontSize: 12.5,
                        flex: 1,
                      },
                    ]}
                  >
                    {step.label}
                  </Text>
                </View>

                <Text
                  numberOfLines={1}
                  style={[
                    TYPOGRAPHY.micro,
                    {
                      color: isCurrent
                        ? colors.primaryForeground
                        : isLocked
                          ? colors.status.warning.foreground
                          : colors.mutedForeground,
                      opacity: isCurrent ? 0.8 : 1,
                      marginTop: 3,
                    },
                  ]}
                >
                  {isLocked && !isCurrent
                    ? lang === 'vi'
                      ? 'Yêu cầu Trưởng nhóm QA'
                      : 'QA Lead Required'
                    : isCurrent
                      ? `${lang === 'vi' ? 'Hiện tại' : 'Active'} · ${stepMeta.label}`
                      : step.shortDesc}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {!permissions.canVerifyCloseNcr ? (
          <Alert
            variant="warning"
            title={lang === 'vi' ? 'Giới hạn phân quyền RBAC' : 'RBAC Closure Guard Active'}
            description={t('roles.permissionDenied', {
              role: t(`roles.${aiConfig.activeRole}`),
            })}
          />
        ) : null}

        <Input
          label={
            lang === 'vi'
              ? 'Ghi chú khắc phục / nghiệm thu (Tùy chọn)'
              : 'Resolution / Verification Note (Optional)'
          }
          value={ncrNote}
          onChangeText={setNcrNote}
          placeholder={
            lang === 'vi'
              ? 'VD: Đã hàn sửa mối nối, kiểm tra siêu âm UT đạt chuẩn...'
              : 'e.g., Re-welded seam, UT NDT confirmed zero porosity...'
          }
          helperText={
            lang === 'vi'
              ? 'Ghi chú sẽ tự động lưu kèm khi nhấn chuyển giai đoạn phía trên.'
              : 'Entered note is automatically appended when clicking any lifecycle step above.'
          }
        />

        {nextWorkflowStep ? (
          <View style={styles.ncrQuickAdvanceRow}>
            <Button
              variant={isNextStepVerifyLocked ? 'outline' : 'default'}
              size="sm"
              leftIcon={
                isNextStepVerifyLocked ? (
                  <Lock size={13} color={colors.status.warning.solid} />
                ) : undefined
              }
              rightIcon={
                !isNextStepVerifyLocked ? (
                  <ChevronRight size={14} color={colors.primaryForeground} />
                ) : undefined
              }
              onPress={() => handleNcrStepSelect(nextWorkflowStep.status)}
            >
              {lang === 'vi'
                ? `Chuyển sang: ${nextWorkflowStep.label}`
                : `Advance to ${nextWorkflowStep.label}`}
            </Button>
          </View>
        ) : (
          <Alert
            variant="success"
            title={t('reports.ncr.verified')}
            description={
              lang === 'vi'
                ? 'Hành động khắc phục đã được QA nghiệm thu đóng hồ sơ.'
                : 'Corrective remediation has been verified. You can still reopen any stage above if re-inspection fails.'
            }
          />
        )}
      </CardContent>
    </Card>
  ) : null;

  const sopMatrixCard = (
    <Card variant="default" padding="none">
      <CardHeader
        bordered
        right={
          <Badge
            label={`${checklistPassed}/${record.checklistResults.length} ${t('common.pass')}`}
            variant={checklistFailed > 0 ? 'destructive' : 'success'}
            size="sm"
          />
        }
      >
        <View style={styles.cardTitleWithIcon}>
          <ClipboardList size={16} color={colors.foreground} />
          <CardTitle>{t('reports.tab.checklists')}</CardTitle>
        </View>
        <CardDescription>{record.checklistName}</CardDescription>
      </CardHeader>

      <CardContent style={{ paddingTop: 6, paddingBottom: 8 }}>
        {record.checklistResults.length === 0 ? (
          <Text
            style={[
              TYPOGRAPHY.bodySm,
              { color: colors.mutedForeground, paddingVertical: 14 },
            ]}
          >
            {lang === 'vi'
              ? 'Không có hạng mục SOP nào đính kèm biên bản này.'
              : 'No SOP checklist verification rows recorded for this certificate.'}
          </Text>
        ) : (
          record.checklistResults.map((item, idx) => {
            const passed = item.passed === true;
            const failed = item.passed === false;
            return (
              <View
                key={item.id}
                style={[
                  styles.checklistRow,
                  idx < record.checklistResults.length - 1
                    ? { borderBottomWidth: 1, borderBottomColor: colors.border }
                    : undefined,
                ]}
              >
                <View style={styles.checklistIconCol}>
                  {passed ? (
                    <CheckCircle2 size={16} color={colors.status.success.solid} />
                  ) : failed ? (
                    <XCircle size={16} color={colors.status.destructive.solid} />
                  ) : (
                    <AlertTriangle size={16} color={colors.mutedForeground} />
                  )}
                </View>

                <View style={styles.checklistBodyCol}>
                  <View style={styles.checklistCodeLine}>
                    <Text
                      style={[
                        TYPOGRAPHY.mono,
                        { color: colors.foreground, fontWeight: '700', fontSize: 11.5 },
                      ]}
                    >
                      {item.code}
                    </Text>
                    <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
                      {`· ${item.standard}`}
                    </Text>
                    {item.required ? (
                      <Badge
                        label={lang === 'vi' ? 'Bắt buộc' : 'Mandatory'}
                        variant="outline"
                        size="sm"
                        rounded="md"
                      />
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

                  {item.note ? (
                    <Text
                      style={[
                        TYPOGRAPHY.caption,
                        { color: colors.mutedForeground, marginTop: 3 },
                      ]}
                    >
                      {item.note}
                    </Text>
                  ) : null}
                </View>

                <Badge
                  label={passed ? 'PASS' : failed ? 'FAIL' : 'N/A'}
                  variant={passed ? 'success' : failed ? 'destructive' : 'secondary'}
                  size="sm"
                  rounded="md"
                />
              </View>
            );
          })
        )}
      </CardContent>
    </Card>
  );

  return (
    <AppShell
      eyebrow={
        lang === 'vi'
          ? 'Chứng nhận kiểm định chất lượng ISO'
          : 'ISO Quality Inspection Certificate'
      }
      title={record.code}
      subtitle={`${record.assetName} (${record.assetCode}) · ${record.plantName}`}
      showHeaderBorder
      badge={
        <View style={styles.headerBadgesRow}>
          <Badge label={statusMeta.label} variant={statusMeta.variant} dot />
          <Badge
            label={dispositionMeta.label}
            variant={dispositionMeta.variant}
            rounded="md"
          />
          {record.synced ? (
            <Badge
              label={lang === 'vi' ? 'Đã đồng bộ' : 'Synced'}
              variant="success"
              icon={<Cloud size={11} color={colors.status.success.foreground} />}
            />
          ) : (
            <Badge
              label={lang === 'vi' ? 'Chờ đồng bộ' : 'Pending Sync'}
              variant="warning"
              icon={<CloudOff size={11} color={colors.status.warning.foreground} />}
            />
          )}
        </View>
      }
      rightActions={
        <View style={styles.exportActionsRow}>
          <Button variant="outline" size="sm" disabled={exporting!==null || !record.synced} loading={exporting==='pdf'} onPress={async()=>{setExporting('pdf');try{await downloadProductFile(aiConfig.backendUrl,`/inspections/${encodeURIComponent(record.id)}/report.pdf`,record.code+'.pdf','application/pdf');}catch(e){showToast('PDF',String(e),'destructive');}finally{setExporting(null);}}}>PDF</Button>
          <Button
            variant="outline"
            size="sm"
            loading={exporting === 'html'}
            disabled={exporting !== null}
            leftIcon={<Download size={14} color={colors.foreground} />}
            onPress={() => void handleExport('html')}
          >
            {t('reports.exportHtml')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            loading={exporting === 'json'}
            disabled={exporting !== null}
            leftIcon={<FileCode2 size={14} color={colors.foreground} />}
            onPress={() => void handleExport('json')}
          >
            {t('reports.exportJson')}
          </Button>
          <Button
            variant="default"
            size="sm"
            loading={exporting === 'print'}
            disabled={exporting !== null}
            leftIcon={<Printer size={14} color={colors.primaryForeground} />}
            onPress={() => void handlePrint()}
          >
            {t('common.print')}
          </Button>
        </View>
      }
      headerBottom={
        <View style={styles.backBar}>
          <Button
            variant="outline"
            size="sm"
            leftIcon={<ArrowLeft size={14} color={colors.foreground} />}
            onPress={handleBack}
          >
            {t('common.back')}
          </Button>
          <View style={styles.breadcrumbTrail}>
            <Pressable
              onPress={() => router.push('/inspections')}
              style={Platform.OS === 'web' ? styles.webPointer : undefined}
            >
              <Text style={[TYPOGRAPHY.caption, { color: colors.mutedForeground }]}>
                {t('reports.title')}
              </Text>
            </Pressable>
            <ChevronRight size={13} color={colors.subtleForeground} />
            <Text style={[TYPOGRAPHY.mono, { color: colors.foreground }]}>
              {record.code}
            </Text>
          </View>
        </View>
      }
    >
      {isDesktop ? (
        <View style={styles.desktopGrid}>
          <View style={styles.desktopLeftCol}>
            {specimenCard}
            {defectFindingsCard}
            {capaCard}
          </View>
          <View style={styles.desktopRightCol}>
            {metadataCard}
            {signoffVerificationCard}
            {ncrWorkflowCard}
            {sopMatrixCard}
          </View>
        </View>
      ) : (
        <View style={styles.mobileStack}>
          {specimenCard}
          {metadataCard}
          {signoffVerificationCard}
          {ncrWorkflowCard}
          {capaCard}
          {defectFindingsCard}
          {sopMatrixCard}
        </View>
      )}
    </AppShell>
  );
}

const styles = StyleSheet.create({
  headerBadgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  exportActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  backBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    flexWrap: 'wrap',
  },
  breadcrumbTrail: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  desktopGrid: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 20,
  },
  desktopLeftCol: {
    flex: 1.25,
    minWidth: 0,
    gap: 18,
  },
  desktopRightCol: {
    flex: 0.95,
    minWidth: 0,
    gap: 18,
  },
  mobileStack: {
    gap: 16,
  },

  // Specimen Overlay Card
  overlayToggleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  specimenFrame: {
    width: '100%',
    aspectRatio: 800 / 540,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    overflow: 'hidden',
    backgroundColor: '#09090B',
    position: 'relative',
  },
  bboxOverlay: {
    position: 'absolute',
    borderRadius: RADIUS.xs,
  },
  bboxTag: {
    position: 'absolute',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: RADIUS.xs,
    maxWidth: 220,
  },
  bboxTagText: {
    color: '#FFFFFF',
    fontSize: 10.5,
    lineHeight: 14,
    fontWeight: '700',
  },
  viewportHud: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 10,
    backgroundColor: 'rgba(9, 9, 11, 0.72)',
    borderRadius: RADIUS.md,
    paddingHorizontal: 10,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  viewportLegend: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  legendDot: {
    width: 7,
    height: 7,
    borderRadius: RADIUS.full,
  },
  viewportHudText: {
    color: '#E4E4E7',
    fontSize: 11,
    fontWeight: '500',
  },
  selectionBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },

  // CAPA 5-Why / 8D Copilot Card
  capaEmptyBox: {
    padding: 14,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderStyle: 'dashed',
  },
  capaMetaPills: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  capaCategoryBox: {
    padding: 12,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  capaSectionBlock: {
    gap: 8,
  },
  fiveWhyList: {
    gap: 8,
  },
  fiveWhyRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 10,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  fiveWhyBadge: {
    width: 22,
    height: 22,
    borderRadius: RADIUS.full,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: 1,
  },
  capaActionsGrid: {
    gap: 14,
  },
  capaListCol: {
    gap: 8,
  },
  capaBulletList: {
    gap: 7,
  },
  capaBulletRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },

  // Digital Sign-Off & Verification Card
  signaturePlate: {
    minHeight: 96,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: 10,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  signatureImage: {
    width: '100%',
    height: 86,
  },
  unsignedPlaceholder: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 14,
  },
  signerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
  },
  signerTextCol: {
    flex: 1,
    minWidth: 140,
  },

  // Metadata Card
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 11,
  },
  metaLabelWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexShrink: 0,
  },
  metaIcon: {
    width: 16,
    alignItems: 'center',
  },
  metaValueWrap: {
    flex: 1,
    minWidth: 0,
    alignItems: 'flex-end',
  },
  assetLinkPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    maxWidth: '100%',
  },
  assetLinkTextCol: {
    flexShrink: 1,
    minWidth: 0,
  },
  confidenceInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    width: '100%',
    maxWidth: 180,
    justifyContent: 'flex-end',
  },
  confidenceBarWrap: {
    flex: 1,
    minWidth: 64,
  },
  summaryNoteBox: {
    marginTop: 10,
    padding: 12,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  summaryNoteHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },

  // NCR Workflow Card
  cardTitleWithIcon: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  ncrStepsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  ncrStepPill: {
    flexGrow: 1,
    flexBasis: '46%',
    minWidth: 128,
    paddingHorizontal: 11,
    paddingVertical: 10,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  ncrStepTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  ncrStepNum: {
    width: 18,
    height: 18,
    borderRadius: RADIUS.full,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  ncrQuickAdvanceRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },

  // Defect Findings Card
  defectCard: {
    borderRadius: RADIUS.lg,
    padding: 14,
    gap: 11,
  },
  defectHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
  },
  defectTitleWrap: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    flex: 1,
    minWidth: 180,
  },
  defectIndexBadge: {
    width: 24,
    height: 24,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: 1,
  },
  defectIndexText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  defectNameCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  defectNameInline: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  defectBadgesWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  metrologyStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6.5,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  defectDetailsBox: {
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: 11,
    gap: 9,
  },
  defectDetailRow: {
    gap: 1,
  },
  hitlBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
  },
  hitlButtons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },

  // Checklist Matrix Card
  checklistRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 11,
    paddingVertical: 11,
  },
  checklistIconCol: {
    marginTop: 2,
    flexShrink: 0,
  },
  checklistBodyCol: {
    flex: 1,
    minWidth: 0,
  },
  checklistCodeLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  webPointer: {
    cursor: 'pointer',
  },
});
