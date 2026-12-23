import React, { useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  Share,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Cpu,
  Factory,
  Hash,
  ScanSearch,
  Sparkles,
  User,
  Wrench,
} from 'lucide-react-native';
import { HealthRingGauge } from '@/components/charts/IndustrialCharts';
import { AppShell, SectionHeader } from '@/components/layout/AppShell';
import {
  Badge,
  type BadgeVariant,
  buildQrMatrix,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Progress,
  QrCodeCard,
  Separator,
} from '@/components/ui';
import { useI18n } from '@/i18n/I18nProvider';
import { useInspectionStore } from '@/store/InspectionContext';
import { useTheme } from '@/theme/ThemeProvider';
import {
  mapDomainStatusToTone,
  RADIUS,
  type SemanticTone,
  TYPOGRAPHY,
} from '@/theme/tokens';
import type {
  AppLanguage,
  AssetStatus,
  IndustrialAsset,
  InspectionRecord,
} from '@/types/inspection';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function statusToBadgeVariant(status: string): BadgeVariant {
  const tone = mapDomainStatusToTone(status);
  return tone === 'default' ? 'secondary' : tone;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatAssetStatusLabel(status: AssetStatus, lang: AppLanguage): string {
  if (lang === 'vi') {
    if (status === 'healthy') return 'Ổn định';
    if (status === 'warning') return 'Cảnh báo';
    return 'Nghiêm trọng';
  }
  return status.charAt(0).toUpperCase() + status.slice(1);
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${MONTHS[d.getMonth()] ?? 'Jan'} ${d.getDate()}, ${d.getFullYear()}`;
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${MONTHS[d.getMonth()] ?? 'Jan'} ${d.getDate()}, ${d.getFullYear()} · ${hh}:${mm}`;
}

function formatDueCountdown(iso: string, lang: AppLanguage): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const diffDays = Math.ceil((d.getTime() - Date.now()) / (24 * 60 * 60 * 1000));
  if (diffDays < 0) {
    return lang === 'vi'
      ? `Quá hạn ${Math.abs(diffDays)} ngày`
      : `Overdue by ${Math.abs(diffDays)}d`;
  }
  if (diffDays === 0) return lang === 'vi' ? 'Đến hạn hôm nay' : 'Due today';
  return lang === 'vi' ? `Còn ${diffDays} ngày` : `In ${diffDays} days`;
}

function formatShiftLabel(
  shift: InspectionRecord['shift'],
  lang: AppLanguage
): string {
  if (lang === 'vi') {
    if (shift === 'morning') return 'Ca Sáng';
    if (shift === 'afternoon') return 'Ca Chiều';
    return 'Ca Đêm';
  }
  return shift.charAt(0).toUpperCase() + shift.slice(1);
}

function buildPrintableQrTagHtml(
  asset: IndustrialAsset,
  plantName: string,
  payload: string
): string {
  const matrix = buildQrMatrix(payload);
  const quiet = 1;
  const cells = matrix.length + quiet * 2;
  const rects: string[] = [];
  for (let r = 0; r < matrix.length; r += 1) {
    for (let c = 0; c < matrix[r].length; c += 1) {
      if (matrix[r][c]) {
        rects.push(`<rect x="${c + quiet}" y="${r + quiet}" width="1" height="1" fill="#09090B" />`);
      }
    }
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>InspectAI QR Asset Tag — ${escapeHtml(asset.code)}</title>
  <style>
    body { margin: 0; padding: 32px; background: #F8FAFC; font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #09090B; display: flex; justify-content: center; }
    .tag { width: 420px; background: #FFFFFF; border: 1.5px solid #18181B; border-radius: 14px; padding: 22px; box-sizing: border-box; }
    .head { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #E4E4E7; padding-bottom: 12px; margin-bottom: 16px; }
    .brand { font-weight: 700; font-size: 14px; letter-spacing: -0.2px; }
    .badge { font-family: ui-monospace, Menlo, monospace; font-size: 12px; font-weight: 700; background: #F4F4F5; border: 1px solid #D4D4D8; border-radius: 6px; padding: 3px 8px; }
    .grid { display: flex; gap: 18px; align-items: center; }
    .qr { border: 1px solid #E4E4E7; border-radius: 10px; padding: 8px; background: #FFFFFF; flex-shrink: 0; }
    .meta h1 { margin: 0 0 6px 0; font-size: 16px; line-height: 1.3; }
    .meta p { margin: 3px 0; font-size: 12px; color: #52525B; }
    .mono { font-family: ui-monospace, Menlo, monospace; color: #09090B !important; font-weight: 600; }
    .foot { margin-top: 16px; padding-top: 10px; border-top: 1px dashed #D4D4D8; font-family: ui-monospace, Menlo, monospace; font-size: 11px; color: #71717A; display: flex; justify-content: space-between; }
    @media print { body { background: #FFFFFF; padding: 0; } }
  </style>
</head>
<body>
  <div class="tag">
    <div class="head">
      <div class="brand">InspectAI · Industrial QA Tag</div>
      <div class="badge">${escapeHtml(asset.code)}</div>
    </div>
    <div class="grid">
      <div class="qr">
        <svg xmlns="http://www.w3.org/2000/svg" width="136" height="136" viewBox="0 0 ${cells} ${cells}">
          <rect x="0" y="0" width="${cells}" height="${cells}" fill="#FFFFFF" />
          ${rects.join('')}
        </svg>
      </div>
      <div class="meta">
        <h1>${escapeHtml(asset.name)}</h1>
        <p class="mono">S/N: ${escapeHtml(asset.serialNumber)}</p>
        <p>${escapeHtml(asset.manufacturer)} · ${escapeHtml(asset.type)}</p>
        <p>${escapeHtml(plantName)} · ${escapeHtml(asset.lineName)}</p>
      </div>
    </div>
    <div class="foot">
      <span>${escapeHtml(payload)}</span>
      <span>ISO 9001 VERIFIED</span>
    </div>
  </div>
  <script>window.onload = function(){ try { window.print(); } catch(e) {} };</script>
</body>
</html>`;
}

interface SpecCellProps {
  icon: React.ReactNode;
  label: string;
  value: string;
  subvalue?: string;
  mono?: boolean;
  valueColor?: string;
}

function SpecCell({
  icon,
  label,
  value,
  subvalue,
  mono = false,
  valueColor,
}: SpecCellProps): React.JSX.Element {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.specCell,
        {
          backgroundColor: colors.canvasSubtle,
          borderColor: colors.border,
        },
      ]}
    >
      <View style={styles.specLabelRow}>
        {icon}
        <Text
          numberOfLines={1}
          style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}
        >
          {label}
        </Text>
      </View>
      <Text
        numberOfLines={2}
        style={[
          mono ? TYPOGRAPHY.mono : TYPOGRAPHY.bodySm,
          {
            color: valueColor ?? colors.foreground,
            fontWeight: '600',
            marginTop: 4,
          },
        ]}
      >
        {value}
      </Text>
      {subvalue ? (
        <Text
          numberOfLines={1}
          style={[TYPOGRAPHY.micro, { color: colors.mutedForeground, marginTop: 2 }]}
        >
          {subvalue}
        </Text>
      ) : null}
    </View>
  );
}

interface HistoryRowProps {
  record: InspectionRecord;
  isLast: boolean;
  lang: AppLanguage;
  statusLabel: string;
  ncrLabel?: string;
  onPress: () => void;
}

function InspectionHistoryRow({
  record,
  isLast,
  lang,
  statusLabel,
  ncrLabel,
  onPress,
}: HistoryRowProps): React.JSX.Element {
  const { colors } = useTheme();
  const [hovered, setHovered] = useState(false);

  const activeDefects = record.defects.filter((d) => d.reviewState !== 'rejected');
  const criticalCount = activeDefects.filter((d) => d.severity === 'critical').length;
  const confidencePct = Math.round(record.overallConfidence * 100);

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => [
        styles.historyRow,
        {
          backgroundColor: pressed
            ? colors.secondary
            : hovered
              ? colors.canvasSubtle
              : 'transparent',
          borderBottomColor: colors.border,
          borderBottomWidth: isLast ? 0 : 1,
        },
        Platform.OS === 'web' ? styles.webPointer : undefined,
      ]}
    >
      <View style={styles.historyTopRow}>
        <View style={styles.historyCodeGroup}>
          <Text
            style={[
              TYPOGRAPHY.mono,
              { color: colors.foreground, fontWeight: '600' },
            ]}
          >
            {record.code}
          </Text>
          <Badge
            variant={statusToBadgeVariant(record.status)}
            size="sm"
            dot
            label={statusLabel}
          />
          {record.ncrStatus && ncrLabel ? (
            <Badge
              variant={statusToBadgeVariant(record.ncrStatus)}
              size="sm"
              label={`NCR: ${ncrLabel}`}
            />
          ) : null}
        </View>

        <View style={styles.historyRightMeta}>
          <View style={styles.syncChip}>
            <View
              style={[
                styles.syncDot,
                {
                  backgroundColor: record.synced
                    ? colors.status.success.dot
                    : colors.status.warning.dot,
                },
              ]}
            />
            <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
              {record.synced
                ? lang === 'vi'
                  ? 'Đã sync'
                  : 'Synced'
                : lang === 'vi'
                  ? 'Chờ sync'
                  : 'Queued'}
            </Text>
          </View>
          <ChevronRight size={15} color={colors.subtleForeground} />
        </View>
      </View>

      <View style={styles.historyMetaLine}>
        <View style={styles.metaChip}>
          <Clock size={12} color={colors.subtleForeground} />
          <Text style={[TYPOGRAPHY.caption, { color: colors.mutedForeground }]}>
            {formatDateTime(record.createdAt)}
          </Text>
        </View>
        <Text style={[TYPOGRAPHY.caption, { color: colors.subtleForeground }]}>·</Text>
        <View style={styles.metaChip}>
          <User size={12} color={colors.subtleForeground} />
          <Text style={[TYPOGRAPHY.caption, { color: colors.mutedForeground }]}>
            {`${record.inspectorName} (${formatShiftLabel(record.shift, lang)})`}
          </Text>
        </View>
        <Text style={[TYPOGRAPHY.caption, { color: colors.subtleForeground }]}>·</Text>
        <View style={styles.metaChip}>
          <ClipboardCheck size={12} color={colors.subtleForeground} />
          <Text style={[TYPOGRAPHY.caption, { color: colors.mutedForeground }]}>
            {record.checklistName}
          </Text>
        </View>
      </View>

      {record.summaryNote ? (
        <Text
          numberOfLines={2}
          style={[TYPOGRAPHY.bodySm, { color: colors.foreground, marginTop: 2 }]}
        >
          {record.summaryNote}
        </Text>
      ) : null}

      <View style={styles.historyFooterPills}>
        <Badge
          variant={
            activeDefects.length === 0
              ? 'success'
              : criticalCount > 0
                ? 'destructive'
                : 'warning'
          }
          size="sm"
          label={
            activeDefects.length === 0
              ? lang === 'vi'
                ? '0 Lỗi'
                : '0 Defects'
              : lang === 'vi'
                ? `${activeDefects.length} lỗi${criticalCount > 0 ? ` (${criticalCount} nghiêm trọng)` : ''}`
                : `${activeDefects.length} ${activeDefects.length === 1 ? 'Defect' : 'Defects'}${criticalCount > 0 ? ` (${criticalCount} Critical)` : ''}`
          }
        />
        <Badge
          variant="secondary"
          size="sm"
          icon={<Sparkles size={11} color={colors.mutedForeground} />}
          label={`AI ${confidencePct}% · ${record.inferenceMs}ms`}
        />
      </View>
    </Pressable>
  );
}

export default function AssetDetailScreen(): React.JSX.Element {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const { width } = useWindowDimensions();
  const { colors } = useTheme();
  const { lang, t } = useI18n();
  const { getAssetById, getPlantById, inspections, showToast } =
    useInspectionStore();

  const assetId = Array.isArray(id) ? id[0] : id;
  const asset = assetId ? getAssetById(assetId) : undefined;
  const plant = asset ? getPlantById(asset.plantId) : undefined;

  const isWide = width >= 820;

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/assets');
    }
  };

  const assetInspections = useMemo(() => {
    if (!asset) return [];
    return inspections
      .filter((rec) => rec.assetId === asset.id)
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
  }, [asset, inspections]);

  const historySummary = useMemo(() => {
    const total = assetInspections.length;
    const passed = assetInspections.filter((r) => r.status === 'pass').length;
    const passRate = total > 0 ? Math.round((passed / total) * 100) : 100;
    return { total, passed, passRate };
  }, [assetInspections]);

  if (!asset) {
    return (
      <AppShell
        title={lang === 'vi' ? 'Không tìm thấy thiết bị' : 'Asset Not Found'}
        subtitle={
          lang === 'vi'
            ? 'Không tìm thấy hồ sơ thiết bị yêu cầu trong kho dữ liệu cục bộ.'
            : 'The requested equipment record could not be located in the local registry.'
        }
        rightActions={
          <Button
            variant="outline"
            size="sm"
            leftIcon={<ArrowLeft size={14} color={colors.foreground} />}
            onPress={handleBack}
          >
            {t('common.back')}
          </Button>
        }
      >
        <EmptyState
          title={
            lang === 'vi'
              ? 'Hồ sơ thiết bị không tồn tại'
              : 'Equipment record unavailable'
          }
          description={
            lang === 'vi'
              ? 'Thiết bị có thể đã bị đặt lại. Quay về Danh mục Thiết bị để chọn thiết bị khác.'
              : 'It may have been removed or reset. Return to the Asset Registry to browse monitored fleet assets.'
          }
          actionLabel={lang === 'vi' ? 'Về Danh mục Thiết bị' : 'Back to Assets'}
          onAction={() => router.replace('/assets')}
        />
      </AppShell>
    );
  }

  const qrPayload = `inspectai://asset/${asset.code}`;
  const plantDisplayName = plant?.name ?? asset.plantId;

  const handleCopyQrLink = () => {
    if (
      Platform.OS === 'web' &&
      typeof navigator !== 'undefined' &&
      navigator.clipboard?.writeText
    ) {
      navigator.clipboard.writeText(qrPayload).catch(() => {});
    }
    showToast(t('common.copied'), qrPayload, 'success');
  };

  const handlePrintQrTag = () => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const html = buildPrintableQrTagHtml(asset, plantDisplayName, qrPayload);
      const printWin = window.open('', '_blank', 'width=560,height=440');
      if (printWin) {
        printWin.document.open();
        printWin.document.write(html);
        printWin.document.close();
        showToast(
          t('assets.printQrTag'),
          `${asset.code} · ${asset.name}`,
          'success'
        );
        return;
      }

      // Popup-blocked fallback: download printable HTML tag file
      try {
        const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
        const url = window.URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `InspectAI-QR-${asset.code}.html`;
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        window.URL.revokeObjectURL(url);
        showToast(
          t('assets.printQrTag'),
          lang === 'vi'
            ? `Đã tải tệp tem in QR cho ${asset.code}.`
            : `Downloaded printable QR tag HTML for ${asset.code}.`,
          'success'
        );
      } catch {
        showToast(
          t('assets.printQrTag'),
          lang === 'vi'
            ? 'Không thể mở cửa sổ in. Vui lòng cho phép pop-up.'
            : 'Unable to open print window. Please allow pop-ups.',
          'warning'
        );
      }
      return;
    }

    void Share.share({
      title: `InspectAI QR Tag — ${asset.code}`,
      message: `${asset.name}\nCode: ${asset.code}\nS/N: ${asset.serialNumber}\nPlant: ${plantDisplayName} · ${asset.lineName}\nQR Payload: ${qrPayload}`,
    }).catch(() => {});
  };

  const passRateTone: SemanticTone =
    historySummary.passRate >= 80
      ? 'success'
      : historySummary.passRate >= 60
        ? 'warning'
        : 'destructive';

  return (
    <AppShell
      eyebrow={`${t('nav.assets')} · ${asset.code}`}
      title={asset.name}
      subtitle={`${asset.type} · ${plantDisplayName} · ${asset.lineName}`}
      badge={
        <Badge
          variant={statusToBadgeVariant(asset.status)}
          dot
          label={formatAssetStatusLabel(asset.status, lang)}
        />
      }
      rightActions={
        <View style={styles.headerActions}>
          <Button
            variant="outline"
            size="md"
            leftIcon={<ArrowLeft size={15} color={colors.foreground} />}
            onPress={handleBack}
          >
            {t('common.back')}
          </Button>

          <Button variant="outline" size="md" onPress={()=>router.push({pathname:'/product',params:{tab:'timeline',assetId:asset.id}})}>{lang==='vi'?'Lịch sử & rủi ro':'Timeline & risk'}</Button>
          <Button
            variant="default"
            size="md"
            leftIcon={<ScanSearch size={15} color={colors.primaryForeground} />}
            onPress={() =>
              router.push({
                pathname: '/trained-inspection',
                params: { assetId: asset.id },
              })
            }
          >
            {t('inspect.runAiScan')}
          </Button>
        </View>
      }
    >
      {/* Top Asset Overview Card */}
      <Card>
        <CardHeader
          bordered
          right={
            <Badge
              variant={
                asset.openDefects === 0
                  ? 'success'
                  : asset.status === 'critical'
                    ? 'destructive'
                    : 'warning'
              }
              size="sm"
              label={
                asset.openDefects > 0
                  ? `${asset.openDefects} ${t('assets.openDefects')}`
                  : lang === 'vi'
                    ? 'Không có lỗi mở'
                    : 'Zero Open Defects'
              }
            />
          }
        >
          <CardTitle>
            {lang === 'vi'
              ? 'Chỉ số Sức khỏe & Hồ sơ Kỹ thuật'
              : 'Asset Health & Technical Profile'}
          </CardTitle>
        </CardHeader>

        <CardContent style={styles.overviewBody}>
          <View
            style={[
              styles.overviewTopLayout,
              { flexDirection: isWide ? 'row' : 'column' },
            ]}
          >
            {/* Left Health Ring Panel */}
            <View
              style={[
                styles.gaugePanel,
                {
                  backgroundColor: colors.canvasSubtle,
                  borderColor: colors.border,
                  width: isWide ? 210 : '100%',
                },
              ]}
            >
              <HealthRingGauge
                value={asset.healthScore}
                size={116}
                strokeWidth={10}
                label={lang === 'vi' ? 'Chỉ số Sức khỏe' : 'Health Index'}
                sublabel={formatAssetStatusLabel(asset.status, lang).toUpperCase()}
              />
              <Separator style={{ marginVertical: 10 }} />
              <Progress
                value={historySummary.passRate}
                tone={passRateTone}
                size="sm"
                label={lang === 'vi' ? 'Tỷ lệ đạt lịch sử' : 'Recorded Pass Rate'}
                showValue
                valueLabel={
                  historySummary.total > 0
                    ? `${historySummary.passRate}%`
                    : 'N/A'
                }
              />
            </View>

            {/* Right Specs Grid */}
            <View style={styles.specsGrid}>
              <View style={styles.specRow}>
                <SpecCell
                  icon={<Hash size={12} color={colors.subtleForeground} />}
                  label={t('assets.serialNumber')}
                  value={asset.serialNumber}
                  mono
                />
                <SpecCell
                  icon={<Cpu size={12} color={colors.subtleForeground} />}
                  label={t('assets.manufacturer')}
                  value={asset.manufacturer}
                  subvalue={asset.type}
                />
              </View>

              <View style={styles.specRow}>
                <SpecCell
                  icon={<Factory size={12} color={colors.subtleForeground} />}
                  label={lang === 'vi' ? 'Nhà máy & Dây chuyền' : 'Plant & Line'}
                  value={plantDisplayName}
                  subvalue={asset.lineName}
                />
                <SpecCell
                  icon={<ClipboardCheck size={12} color={colors.subtleForeground} />}
                  label={t('dashboard.kpi.total')}
                  value={String(asset.totalInspections)}
                  subvalue={
                    lang === 'vi'
                      ? `${historySummary.total} trong nhật ký hiện tại`
                      : `${historySummary.total} in active log`
                  }
                />
              </View>

              <View style={styles.specRow}>
                <SpecCell
                  icon={<AlertTriangle size={12} color={colors.subtleForeground} />}
                  label={t('assets.openDefects')}
                  value={String(asset.openDefects)}
                  subvalue={
                    asset.openDefects > 0
                      ? lang === 'vi'
                        ? 'Cần QA xử lý khắc phục'
                        : 'Requires QA resolution'
                      : lang === 'vi'
                        ? 'Tất cả tiêu chí đạt chuẩn'
                        : 'All checks clear'
                  }
                  valueColor={
                    asset.openDefects > 0
                      ? colors.status.destructive.foreground
                      : colors.status.success.foreground
                  }
                />
                <SpecCell
                  icon={<Calendar size={12} color={colors.subtleForeground} />}
                  label={t('assets.lastInspected')}
                  value={formatShortDate(asset.lastInspectedAt)}
                  subvalue={formatDateTime(asset.lastInspectedAt).split(' · ')[1]}
                />
              </View>

              <View style={styles.specRow}>
                <SpecCell
                  icon={<Wrench size={12} color={colors.subtleForeground} />}
                  label={t('assets.nextMaintenance')}
                  value={formatShortDate(asset.nextMaintenanceAt)}
                  subvalue={formatDueCountdown(asset.nextMaintenanceAt, lang)}
                />
                <SpecCell
                  icon={<Hash size={12} color={colors.subtleForeground} />}
                  label={lang === 'vi' ? 'Mã Thiết bị' : 'Asset Code'}
                  value={asset.code}
                  subvalue={plant?.code ?? 'FLEET'}
                  mono
                />
              </View>
            </View>
          </View>
        </CardContent>
      </Card>

      {/* Asset QR Identification Tag (v2.0) */}
      <View style={styles.sectionBlock}>
        <SectionHeader
          title={t('assets.qrTagTitle')}
          subtitle={
            lang === 'vi'
              ? 'Quét tại hiện trường để mở nhanh hồ sơ thiết bị hoặc khởi chạy kiểm tra AI'
              : 'Scan on the shop floor to open this asset profile or start an instant AI inspection'
          }
        />
        <QrCodeCard
          payload={qrPayload}
          title={asset.name}
          subtitle={asset.serialNumber}
          codeLabel={asset.code}
          onCopyLink={handleCopyQrLink}
          onPrintTag={handlePrintQrTag}
        />
      </View>

      {/* Chronological Inspection History */}
      <View style={styles.sectionBlock}>
        <SectionHeader
          title={t('assets.history')}
          subtitle={
            lang === 'vi'
              ? `Các chứng nhận kiểm định theo dòng thời gian của ${asset.code}`
              : `Chronological quality certificates recorded for ${asset.code}`
          }
          right={
            <Badge
              variant="secondary"
              size="sm"
              label={
                lang === 'vi'
                  ? `${assetInspections.length} Biên bản`
                  : `${assetInspections.length} ${assetInspections.length === 1 ? 'Record' : 'Records'}`
              }
            />
          }
        />

        <Card padding="none">
          {assetInspections.length === 0 ? (
            <View style={styles.emptyWrap}>
              <EmptyState
                title={
                  lang === 'vi'
                    ? 'Chưa có lịch sử kiểm tra'
                    : 'No inspections recorded yet'
                }
                description={
                  lang === 'vi'
                    ? `Chạy kiểm tra thị giác AI trên ${asset.name} để ghi nhận dữ liệu tuân thủ chuẩn ISO.`
                    : `Run an AI visual inspection on ${asset.name} to log baseline findings and ISO compliance checks.`
                }
                actionLabel={t('inspect.runAiScan')}
                onAction={() =>
                  router.push({
                    pathname: '/trained-inspection',
                    params: { assetId: asset.id },
                  })
                }
                bordered={false}
              />
            </View>
          ) : (
            assetInspections.map((rec, idx) => (
              <InspectionHistoryRow
                key={rec.id}
                record={rec}
                isLast={idx === assetInspections.length - 1}
                lang={lang}
                statusLabel={t(`common.${rec.status}`)}
                ncrLabel={
                  rec.ncrStatus ? t(`reports.ncr.${rec.ncrStatus}`) : undefined
                }
                onPress={() => router.push(`/inspection/${rec.id}`)}
              />
            ))
          )}
        </Card>
      </View>
    </AppShell>
  );
}

const styles = StyleSheet.create({
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  overviewBody: {
    paddingTop: 16,
  },
  overviewTopLayout: {
    gap: 16,
    alignItems: 'stretch',
  },
  gaugePanel: {
    padding: 16,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  specsGrid: {
    flex: 1,
    minWidth: 0,
    gap: 10,
  },
  specRow: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
  },
  specCell: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  specLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  sectionBlock: {
    gap: 12,
  },
  emptyWrap: {
    padding: 12,
  },
  historyRow: {
    paddingHorizontal: 18,
    paddingVertical: 15,
    gap: 8,
  },
  historyTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  historyCodeGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  historyRightMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  syncChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  syncDot: {
    width: 7,
    height: 7,
    borderRadius: RADIUS.full,
  },
  historyMetaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  metaChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  historyFooterPills: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 7,
    marginTop: 2,
  },
  webPointer: {
    cursor: 'pointer',
  },
});
