import React, { useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import {
  Activity,
  BarChart3,
  Calendar,
  CheckCircle2,
  Cpu,
  Factory,
  Gauge,
  type LucideIcon,
  Moon,
  Plus,
  QrCode,
  ScanSearch,
  Search,
  Sun,
  Sunrise,
  Wrench,
  X,
} from 'lucide-react-native';
import {
  DefectParetoChart,
  HealthRingGauge,
  InspectionTrendChart,
} from '@/components/charts/IndustrialCharts';
import { AppShell, SectionHeader } from '@/components/layout/AppShell';
import {
  Badge,
  type BadgeVariant,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Dialog,
  EmptyState,
  Input,
  Progress,
  QrCodeSvg,
  SegmentedTabs,
  Separator,
  StatCard,
} from '@/components/ui';
import { useI18n } from '@/i18n/I18nProvider';
import {
  useInspectionAnalytics,
  useInspectionStore,
} from '@/store/InspectionContext';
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
  InspectorShift,
} from '@/types/inspection';

type AssetsTabKey = 'registry' | 'analytics';
type StatusFilterKey = 'all' | AssetStatus;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function statusToBadgeVariant(status: string): BadgeVariant {
  const tone = mapDomainStatusToTone(status);
  return tone === 'default' ? 'secondary' : tone;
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
  const mon = MONTHS[d.getMonth()] ?? 'Jan';
  return `${mon} ${d.getDate()}, ${d.getFullYear()}`;
}

function formatMaintenanceHorizon(iso: string, lang: AppLanguage): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const diffDays = Math.ceil((d.getTime() - Date.now()) / (24 * 60 * 60 * 1000));
  if (diffDays < 0) {
    return lang === 'vi'
      ? `Quá hạn ${Math.abs(diffDays)} ngày`
      : `Overdue ${Math.abs(diffDays)}d`;
  }
  if (diffDays === 0) return lang === 'vi' ? 'Hôm nay' : 'Due today';
  if (diffDays <= 7) {
    return lang === 'vi'
      ? `Còn ${diffDays} ngày (${MONTHS[d.getMonth()]} ${d.getDate()})`
      : `In ${diffDays}d (${MONTHS[d.getMonth()]} ${d.getDate()})`;
  }
  return formatShortDate(iso);
}

function normalizeQrPayload(raw: string): string {
  const trimmed = raw.trim();
  const prefixMatch = /^inspectai:\/\/asset\/(.+)$/i.exec(trimmed);
  return (prefixMatch ? prefixMatch[1] : trimmed).trim().toLowerCase();
}

interface ShiftQualityRow {
  shift: InspectorShift;
  label: string;
  window: string;
  total: number;
  pass: number;
  review: number;
  fail: number;
  passRate: number;
  defects: number;
  avgConfidencePct: number;
  openNcrs: number;
}

const SHIFT_META: Record<
  InspectorShift,
  {
    enLabel: string;
    viLabel: string;
    window: string;
    icon: LucideIcon;
  }
> = {
  morning: {
    enLabel: 'Morning Shift',
    viLabel: 'Ca Sáng',
    window: '06:00 – 14:00',
    icon: Sunrise,
  },
  afternoon: {
    enLabel: 'Afternoon Shift',
    viLabel: 'Ca Chiều',
    window: '14:00 – 22:00',
    icon: Sun,
  },
  night: {
    enLabel: 'Night Shift',
    viLabel: 'Ca Đêm',
    window: '22:00 – 06:00',
    icon: Moon,
  },
};

export default function AssetsAndAnalyticsScreen(): React.JSX.Element {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const { colors } = useTheme();
  const { lang, t } = useI18n();
  const { assets: allAssets, getPlantById } = useInspectionStore();
  const analytics = useInspectionAnalytics();

  const [activeTab, setActiveTab] = useState<AssetsTabKey>('registry');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilterKey>('all');

  // QR Scan / Lookup Dialog state
  const [qrDialogOpen, setQrDialogOpen] = useState(false);
  const [qrInput, setQrInput] = useState('');

  const isDesktopTwoCol = width >= 900;
  const isWideCharts = width >= 1024;
  const isThreeColStats = width >= 820;

  const plantAssets = analytics.filteredByPlant.assets;

  const statusCounts = useMemo(() => {
    const counts: Record<StatusFilterKey, number> = {
      all: plantAssets.length,
      healthy: 0,
      warning: 0,
      critical: 0,
    };
    for (const asset of plantAssets) {
      counts[asset.status] += 1;
    }
    return counts;
  }, [plantAssets]);

  const filteredAssets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return plantAssets.filter((asset) => {
      if (statusFilter !== 'all' && asset.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      const plantName = getPlantById(asset.plantId)?.name.toLowerCase() ?? '';
      return (
        asset.code.toLowerCase().includes(q) ||
        asset.name.toLowerCase().includes(q) ||
        asset.type.toLowerCase().includes(q) ||
        asset.manufacturer.toLowerCase().includes(q) ||
        asset.lineName.toLowerCase().includes(q) ||
        plantName.includes(q)
      );
    });
  }, [plantAssets, searchQuery, statusFilter, getPlantById]);

  const matchedQrAsset = useMemo<IndustrialAsset | null>(() => {
    const token = normalizeQrPayload(qrInput);
    if (!token) return null;
    const exact = allAssets.find(
      (a) =>
        a.code.toLowerCase() === token ||
        a.id.toLowerCase() === token ||
        a.serialNumber.toLowerCase() === token
    );
    if (exact) return exact;
    return (
      allAssets.find(
        (a) =>
          a.code.toLowerCase().includes(token) ||
          a.name.toLowerCase().includes(token) ||
          a.serialNumber.toLowerCase().includes(token)
      ) ?? null
    );
  }, [qrInput, allAssets]);

  const assetRows = useMemo(() => {
    if (!isDesktopTwoCol) {
      return filteredAssets.map((a) => [a]);
    }
    const rows: IndustrialAsset[][] = [];
    for (let i = 0; i < filteredAssets.length; i += 2) {
      rows.push(filteredAssets.slice(i, i + 2));
    }
    return rows;
  }, [filteredAssets, isDesktopTwoCol]);

  const shiftBreakdown = useMemo<ShiftQualityRow[]>(() => {
    const shifts: InspectorShift[] = ['morning', 'afternoon', 'night'];
    const scopedInspections = analytics.filteredByPlant.inspections;

    return shifts.map((shift) => {
      const records = scopedInspections.filter((r) => r.shift === shift);
      const total = records.length;
      const pass = records.filter((r) => r.status === 'pass').length;
      const review = records.filter((r) => r.status === 'review').length;
      const fail = records.filter((r) => r.status === 'fail').length;
      const passRate = total > 0 ? Math.round((pass / total) * 100) : 0;

      let defects = 0;
      let confSum = 0;
      let openNcrs = 0;
      for (const rec of records) {
        confSum += rec.overallConfidence;
        defects += rec.defects.filter((d) => d.reviewState !== 'rejected').length;
        if (rec.ncrStatus === 'open' || rec.ncrStatus === 'in_progress') {
          openNcrs += 1;
        }
      }

      const avgConfidencePct =
        total > 0 ? Math.round((confSum / total) * 100) : 0;

      return {
        shift,
        label: lang === 'vi' ? SHIFT_META[shift].viLabel : SHIFT_META[shift].enLabel,
        window: SHIFT_META[shift].window,
        total,
        pass,
        review,
        fail,
        passRate,
        defects,
        avgConfidencePct,
        openNcrs,
      };
    });
  }, [analytics.filteredByPlant.inspections, lang]);

  const statusFilterPills: Array<{ key: StatusFilterKey; label: string }> = [
    { key: 'all', label: t('common.all') },
    { key: 'healthy', label: formatAssetStatusLabel('healthy', lang) },
    { key: 'warning', label: formatAssetStatusLabel('warning', lang) },
    { key: 'critical', label: formatAssetStatusLabel('critical', lang) },
  ];

  const fleetHealthTone: SemanticTone =
    analytics.fleetAvgHealth >= 85
      ? 'success'
      : analytics.fleetAvgHealth >= 68
        ? 'warning'
        : 'destructive';

  const activePlantLabel =
    analytics.filteredByPlant.plantId === 'all'
      ? t('dashboard.allPlants')
      : analytics.filteredByPlant.plantName;

  const handleOpenQrDetails = (asset: IndustrialAsset) => {
    setQrDialogOpen(false);
    setQrInput('');
    router.push(`/asset/${asset.id}`);
  };

  const handleOpenQrInspect = (asset: IndustrialAsset) => {
    setQrDialogOpen(false);
    setQrInput('');
    router.push({ pathname: '/trained-inspection', params: { assetId: asset.id } });
  };

  const renderAssetCard = (asset: IndustrialAsset) => {
    const plant = getPlantById(asset.plantId);
    const openDefectVariant: BadgeVariant =
      asset.openDefects === 0
        ? 'success'
        : asset.status === 'critical'
          ? 'destructive'
          : 'warning';

    return (
      <Card
        key={asset.id}
        style={isDesktopTwoCol ? styles.assetCardHalf : styles.fullWidth}
      >
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push(`/asset/${asset.id}`)}
          style={Platform.OS === 'web' ? styles.webPointer : undefined}
        >
          <CardHeader
            right={
              <HealthRingGauge
                value={asset.healthScore}
                size={54}
                strokeWidth={5.5}
              />
            }
          >
            <View style={styles.assetCodeBar}>
              <View
                style={[
                  styles.codePill,
                  {
                    backgroundColor: colors.secondary,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    TYPOGRAPHY.mono,
                    { color: colors.foreground, fontSize: 11.5 },
                  ]}
                >
                  {asset.code}
                </Text>
              </View>
              <Badge
                variant={statusToBadgeVariant(asset.status)}
                size="sm"
                dot
                label={formatAssetStatusLabel(asset.status, lang)}
              />
            </View>

            <CardTitle numberOfLines={2} style={{ marginTop: 8 }}>
              {asset.name}
            </CardTitle>

            <CardDescription numberOfLines={1}>
              {`${asset.type} · ${asset.manufacturer}`}
            </CardDescription>
          </CardHeader>

          <CardContent style={styles.assetBody}>
            <View style={styles.assetLocationRow}>
              <Factory size={13} color={colors.mutedForeground} />
              <Text
                numberOfLines={1}
                style={[
                  TYPOGRAPHY.caption,
                  { color: colors.mutedForeground, flex: 1 },
                ]}
              >
                {`${plant?.name ?? asset.plantId} · ${asset.lineName}`}
              </Text>
              <Badge
                variant={openDefectVariant}
                size="sm"
                label={
                  asset.openDefects > 0
                    ? lang === 'vi'
                      ? `${asset.openDefects} lỗi mở`
                      : `${asset.openDefects} Open`
                    : lang === 'vi'
                      ? '0 Lỗi'
                      : '0 Defects'
                }
              />
            </View>

            <View
              style={[
                styles.assetDateStrip,
                {
                  backgroundColor: colors.canvasSubtle,
                  borderColor: colors.border,
                },
              ]}
            >
              <View style={styles.dateItem}>
                <View style={styles.dateLabelRow}>
                  <Calendar size={11.5} color={colors.subtleForeground} />
                  <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
                    {t('assets.lastInspected')}
                  </Text>
                </View>
                <Text
                  numberOfLines={1}
                  style={[
                    TYPOGRAPHY.caption,
                    { color: colors.foreground, fontWeight: '500' },
                  ]}
                >
                  {formatShortDate(asset.lastInspectedAt)}
                </Text>
              </View>

              <Separator orientation="vertical" />

              <View style={styles.dateItem}>
                <View style={styles.dateLabelRow}>
                  <Wrench size={11.5} color={colors.subtleForeground} />
                  <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
                    {t('assets.nextMaintenance')}
                  </Text>
                </View>
                <Text
                  numberOfLines={1}
                  style={[
                    TYPOGRAPHY.caption,
                    { color: colors.foreground, fontWeight: '500' },
                  ]}
                >
                  {formatMaintenanceHorizon(asset.nextMaintenanceAt, lang)}
                </Text>
              </View>
            </View>
          </CardContent>
        </Pressable>

        <CardFooter bordered>
          <Button
            variant="outline"
            size="sm"
            onPress={() => router.push(`/asset/${asset.id}`)}
          >
            {t('common.viewDetails')}
          </Button>
          <Button
            variant="default"
            size="sm"
            leftIcon={<ScanSearch size={13} color={colors.primaryForeground} />}
            onPress={() =>
              router.push({
                pathname: '/trained-inspection',
                params: { assetId: asset.id },
              })
            }
          >
            {t('nav.inspect')}
          </Button>
        </CardFooter>
      </Card>
    );
  };

  return (
    <AppShell
      title={t('assets.title')}
      subtitle={`${activePlantLabel} · ${plantAssets.length} ${lang === 'vi' ? 'thiết bị đang giám sát' : 'registered industrial assets'}`}
      rightActions={
        <View style={styles.headerActions}>
          <Button
            variant="outline"
            size="md"
            leftIcon={<QrCode size={15} color={colors.foreground} />}
            onPress={() => setQrDialogOpen(true)}
          >
            {lang === 'vi' ? 'Quét / Tra cứu QR' : 'Scan / Lookup QR'}
          </Button>

          <Button
            variant="default"
            size="md"
            leftIcon={<Plus size={15} color={colors.primaryForeground} />}
            onPress={() => router.push('/inspect')}
          >
            {lang === 'vi' ? 'Kiểm tra thiết bị' : 'Inspect Asset'}
          </Button>
        </View>
      }
      headerBottom={
        <SegmentedTabs
          value={activeTab}
          onValueChange={setActiveTab}
          options={[
            {
              value: 'registry',
              label: lang === 'vi' ? 'Danh mục thiết bị' : 'Asset Registry',
              badge: plantAssets.length,
              icon: (
                <Cpu
                  size={14}
                  color={
                    activeTab === 'registry'
                      ? colors.foreground
                      : colors.mutedForeground
                  }
                />
              ),
            },
            {
              value: 'analytics',
              label: lang === 'vi' ? 'Phân tích chất lượng' : 'Quality Analytics',
              icon: (
                <BarChart3
                  size={14}
                  color={
                    activeTab === 'analytics'
                      ? colors.foreground
                      : colors.mutedForeground
                  }
                />
              ),
            },
          ]}
        />
      }
    >
      {activeTab === 'registry' ? (
        <View style={styles.tabStack}>
          {/* Search & Status Filter Controls */}
          <View
            style={[
              styles.filterBar,
              { flexDirection: isDesktopTwoCol ? 'row' : 'column' },
            ]}
          >
            <View
              style={
                isDesktopTwoCol ? styles.searchWrapDesktop : styles.fullWidth
              }
            >
              <Input
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder={
                  lang === 'vi'
                    ? 'Tìm mã thiết bị, tên, hãng sản xuất hoặc dây chuyền...'
                    : 'Search code, asset name, manufacturer, or line...'
                }
                leftIcon={<Search size={15} color={colors.mutedForeground} />}
                rightElement={
                  searchQuery.length > 0 ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Clear search"
                      onPress={() => setSearchQuery('')}
                      hitSlop={6}
                    >
                      <X size={14} color={colors.mutedForeground} />
                    </Pressable>
                  ) : undefined
                }
              />
            </View>

            <View style={styles.filterPillsRow}>
              {statusFilterPills.map((pill) => {
                const active = statusFilter === pill.key;
                const count = statusCounts[pill.key];
                return (
                  <Pressable
                    key={pill.key}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => setStatusFilter(pill.key)}
                    style={({ pressed }) => [
                      styles.filterPill,
                      {
                        backgroundColor: active
                          ? colors.primary
                          : pressed
                            ? colors.secondary
                            : colors.card,
                        borderColor: active ? colors.primary : colors.border,
                      },
                      Platform.OS === 'web' ? styles.webPointer : undefined,
                    ]}
                  >
                    <Text
                      style={[
                        TYPOGRAPHY.caption,
                        {
                          color: active
                            ? colors.primaryForeground
                            : colors.foreground,
                          fontWeight: active ? '600' : '500',
                        },
                      ]}
                    >
                      {pill.label}
                    </Text>
                    <Text
                      style={[
                        TYPOGRAPHY.micro,
                        {
                          color: active
                            ? colors.primaryForeground
                            : colors.mutedForeground,
                          opacity: active ? 0.85 : 1,
                          fontVariant: ['tabular-nums'],
                        },
                      ]}
                    >
                      {count}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Asset Cards Grid */}
          {filteredAssets.length === 0 ? (
            plantAssets.length === 0 && !searchQuery.trim() && statusFilter === 'all' ? (
              <EmptyState
                title={
                  lang === 'vi'
                    ? 'Chưa đăng ký thiết bị nào'
                    : 'No equipment registered yet'
                }
                description={
                  lang === 'vi'
                    ? 'Đăng ký thiết bị dây chuyền và tạo tem QR định danh trong mục Nhiệm vụ & quản lý để bắt đầu giao kiểm định.'
                    : 'Register plant equipment and generate QR identification tags in Tasks & management to start assigning inspections.'
                }
                actionLabel={
                  lang === 'vi' ? 'Đăng ký thiết bị' : 'Register Equipment'
                }
                onAction={() => router.push('/workspace')}
              />
            ) : (
              <EmptyState
                title={
                  lang === 'vi'
                    ? 'Không tìm thấy thiết bị phù hợp'
                    : 'No assets match your filter'
                }
                description={
                  lang === 'vi'
                    ? 'Thử thay đổi từ khóa tìm kiếm hoặc đặt lại bộ lọc trạng thái sức khỏe.'
                    : 'Adjust your search query or reset the health status filter to inspect all plant equipment.'
                }
                actionLabel={lang === 'vi' ? 'Đặt lại bộ lọc' : 'Reset Filters'}
                onAction={() => {
                  setSearchQuery('');
                  setStatusFilter('all');
                }}
              />
            )
          ) : (
            <View style={styles.assetGrid}>
              {assetRows.map((row, rowIdx) => (
                <View key={`row-${rowIdx}`} style={styles.assetGridRow}>
                  {row.map((asset) => renderAssetCard(asset))}
                  {isDesktopTwoCol && row.length === 1 ? (
                    <View style={styles.assetCardHalf} />
                  ) : null}
                </View>
              ))}
            </View>
          )}
        </View>
      ) : (
        <View style={styles.tabStack}>
          {/* 3 Quality Analytics KPI StatCards */}
          <View
            style={[
              styles.analyticsKpiGrid,
              { flexDirection: isThreeColStats ? 'row' : 'column' },
            ]}
          >
            <StatCard
              title={
                lang === 'vi' ? 'Đồng thuận AI – Kỹ sư' : 'AI–Human Agreement'
              }
              value={`${analytics.aiHumanAgreementRate}%`}
              tone="success"
              icon={
                <CheckCircle2 size={16} color={colors.status.success.solid} />
              }
              trend={{
                value:
                  lang === 'vi'
                    ? `${analytics.reviewedAiDefectsCount} đã duyệt`
                    : `${analytics.reviewedAiDefectsCount} reviewed`,
                direction: 'up',
                positive: true,
              }}
              subtitle={
                lang === 'vi'
                  ? `${analytics.confirmedAiDefectsCount} xác nhận · ${analytics.rejectedAiDefectsCount} loại bỏ`
                  : `${analytics.confirmedAiDefectsCount} confirmed · ${analytics.rejectedAiDefectsCount} rejected`
              }
              style={isThreeColStats ? styles.flexCol : styles.fullWidth}
            />

            <StatCard
              title={t('dashboard.kpi.fleetHealth')}
              value={`${analytics.fleetAvgHealth}%`}
              tone={fleetHealthTone}
              icon={
                <Activity
                  size={16}
                  color={
                    fleetHealthTone === 'success'
                      ? colors.status.success.solid
                      : fleetHealthTone === 'warning'
                        ? colors.status.warning.solid
                        : colors.status.destructive.solid
                  }
                />
              }
              subtitle={
                lang === 'vi'
                  ? `${statusCounts.critical} nghiêm trọng · ${statusCounts.warning} cảnh báo`
                  : `${statusCounts.critical} critical · ${statusCounts.warning} warning assets`
              }
              style={isThreeColStats ? styles.flexCol : styles.fullWidth}
            />

            <StatCard
              title={t('dashboard.kpi.avgLatency')}
              value={`${analytics.avgInferenceMs}ms`}
              tone="info"
              icon={<Gauge size={16} color={colors.status.info.solid} />}
              subtitle={
                lang === 'vi'
                  ? `Độ tin cậy TB ${analytics.avgConfidencePercent}%`
                  : `Mean confidence ${analytics.avgConfidencePercent}%`
              }
              style={isThreeColStats ? styles.flexCol : styles.fullWidth}
            />
          </View>

          {/* Pareto + Grouped Trend Charts */}
          <View
            style={[
              styles.chartsRow,
              { flexDirection: isWideCharts ? 'row' : 'column' },
            ]}
          >
            <Card style={isWideCharts ? styles.flexCol : styles.fullWidth}>
              <CardHeader>
                <CardTitle>{t('dashboard.pareto')}</CardTitle>
                <CardDescription>
                  {lang === 'vi'
                    ? 'Tần suất lỗi hiện hành xếp hạng theo phân loại'
                    : 'Active defect frequency ranked by failure category'}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <DefectParetoChart
                  data={analytics.defectPareto}
                  maxItems={7}
                />
              </CardContent>
            </Card>

            <Card style={isWideCharts ? styles.flexCol : styles.fullWidth}>
              <CardHeader>
                <CardTitle>{t('dashboard.trend7d')}</CardTitle>
                <CardDescription>
                  {lang === 'vi'
                    ? 'Số lượt kiểm tra Đạt / Lỗi gom nhóm theo từng ngày'
                    : 'Grouped daily inspection counts across active shifts'}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <InspectionTrendChart
                  data={analytics.trend7Days}
                  mode="grouped"
                  height={230}
                />
              </CardContent>
            </Card>
          </View>

          {/* Shift Quality Breakdown */}
          <View style={styles.sectionBlock}>
            <SectionHeader
              title={
                lang === 'vi'
                  ? 'Phân tích Chất lượng theo Ca làm việc'
                  : 'Shift Quality Breakdown'
              }
              subtitle={
                lang === 'vi'
                  ? `Tỷ lệ đạt & thống kê lỗi theo ca tại ${activePlantLabel}`
                  : `Dynamic pass rate & defect telemetry by shift for ${activePlantLabel}`
              }
              right={
                <Badge
                  variant="outline"
                  size="sm"
                  label={`${analytics.filteredByPlant.inspections.length} ${lang === 'vi' ? 'Biên bản' : 'Inspections'}`}
                />
              }
            />

            <View
              style={[
                styles.shiftGrid,
                { flexDirection: isThreeColStats ? 'row' : 'column' },
              ]}
            >
              {shiftBreakdown.map((row) => {
                const ShiftIcon = SHIFT_META[row.shift].icon;
                const progressTone: SemanticTone =
                  row.total === 0
                    ? 'default'
                    : row.passRate >= 80
                      ? 'success'
                      : row.passRate >= 60
                        ? 'warning'
                        : 'destructive';

                return (
                  <Card
                    key={row.shift}
                    style={isThreeColStats ? styles.flexCol : styles.fullWidth}
                  >
                    <CardHeader
                      right={
                        <Badge
                          variant={
                            row.total === 0
                              ? 'secondary'
                              : row.passRate >= 80
                                ? 'success'
                                : row.passRate >= 60
                                  ? 'warning'
                                  : 'destructive'
                          }
                          size="sm"
                          label={
                            row.total > 0
                              ? `${row.passRate}% ${t('common.pass')}`
                              : lang === 'vi'
                                ? 'Chưa có lượt'
                                : 'No Runs'
                          }
                        />
                      }
                    >
                      <View style={styles.shiftTitleRow}>
                        <View
                          style={[
                            styles.shiftIconBox,
                            {
                              backgroundColor: colors.secondary,
                              borderColor: colors.border,
                            },
                          ]}
                        >
                          <ShiftIcon size={15} color={colors.foreground} />
                        </View>
                        <View style={styles.shiftTitleCol}>
                          <CardTitle style={{ fontSize: 15 }}>
                            {row.label}
                          </CardTitle>
                          <Text
                            style={[
                              TYPOGRAPHY.micro,
                              { color: colors.mutedForeground, marginTop: 1 },
                            ]}
                          >
                            {row.window}
                          </Text>
                        </View>
                      </View>
                    </CardHeader>

                    <CardContent style={styles.shiftBody}>
                      <Progress
                        value={row.passRate}
                        tone={progressTone}
                        size="md"
                        label={
                          lang === 'vi'
                            ? `${row.total} tổng lượt kiểm tra`
                            : `${row.total} total inspections`
                        }
                        showValue
                        valueLabel={`${row.pass}P / ${row.review}R / ${row.fail}F`}
                      />

                      <View
                        style={[
                          styles.shiftStatsRow,
                          {
                            backgroundColor: colors.canvasSubtle,
                            borderColor: colors.border,
                          },
                        ]}
                      >
                        <View style={styles.shiftStatCell}>
                          <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
                            {lang === 'vi' ? 'Số lỗi' : 'Defects'}
                          </Text>
                          <Text
                            style={[
                              TYPOGRAPHY.h4,
                              {
                                color:
                                  row.defects > 0
                                    ? colors.status.destructive.foreground
                                    : colors.foreground,
                                fontVariant: ['tabular-nums'],
                              },
                            ]}
                          >
                            {row.defects}
                          </Text>
                        </View>
                        <Separator orientation="vertical" />
                        <View style={styles.shiftStatCell}>
                          <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
                            {t('dashboard.kpi.openNcr')}
                          </Text>
                          <Text
                            style={[
                              TYPOGRAPHY.h4,
                              {
                                color:
                                  row.openNcrs > 0
                                    ? colors.status.warning.foreground
                                    : colors.foreground,
                                fontVariant: ['tabular-nums'],
                              },
                            ]}
                          >
                            {row.openNcrs}
                          </Text>
                        </View>
                        <Separator orientation="vertical" />
                        <View style={styles.shiftStatCell}>
                          <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
                            {lang === 'vi' ? 'Tin cậy AI' : 'AI Conf.'}
                          </Text>
                          <Text
                            style={[
                              TYPOGRAPHY.h4,
                              {
                                color: colors.foreground,
                                fontVariant: ['tabular-nums'],
                              },
                            ]}
                          >
                            {row.total > 0 ? `${row.avgConfidencePct}%` : '—'}
                          </Text>
                        </View>
                      </View>
                    </CardContent>
                  </Card>
                );
              })}
            </View>
          </View>
        </View>
      )}

      {/* Asset QR Lookup & Quick Scanner Dialog */}
      <Dialog
        open={qrDialogOpen}
        onOpenChange={setQrDialogOpen}
        title={
          lang === 'vi'
            ? 'Quét / Tra cứu Tem QR Thiết bị'
            : 'Scan / Lookup Asset QR Tag'
        }
        description={
          lang === 'vi'
            ? 'Nhập mã thiết bị (VD: GT-01-BLD), chuỗi inspectai://asset/... hoặc chọn nhanh từ danh sách nhà máy.'
            : 'Enter an Asset Code (e.g. GT-01-BLD), an inspectai://asset/... QR payload, or quick-pick a shop-floor tag below.'
        }
        footer={
          <Button
            variant="outline"
            size="sm"
            onPress={() => setQrDialogOpen(false)}
          >
            {t('common.close')}
          </Button>
        }
      >
        <View style={styles.qrDialogBody}>
          <Input
            label={
              lang === 'vi'
                ? 'Mã QR hoặc Mã Thiết bị'
                : 'Asset QR Payload or Code'
            }
            value={qrInput}
            onChangeText={setQrInput}
            placeholder="inspectai://asset/GT-01-BLD or GT-01-BLD"
            leftIcon={<QrCode size={15} color={colors.mutedForeground} />}
            rightElement={
              qrInput.length > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Clear QR lookup"
                  onPress={() => setQrInput('')}
                  hitSlop={6}
                >
                  <X size={14} color={colors.mutedForeground} />
                </Pressable>
              ) : undefined
            }
          />

          {/* Quick-Pick Asset QR Chips */}
          <View style={styles.quickPickSection}>
            <Text
              style={[
                TYPOGRAPHY.micro,
                { color: colors.mutedForeground, fontWeight: '600' },
              ]}
            >
              {lang === 'vi'
                ? 'CHỌN NHANH TEM QR HIỆN TRƯỜNG'
                : 'QUICK-PICK SHOP-FLOOR QR TAGS'}
            </Text>
            <View style={styles.quickPickGrid}>
              {allAssets.slice(0, 6).map((asset) => {
                const selected = matchedQrAsset?.id === asset.id;
                return (
                  <Pressable
                    key={asset.id}
                    accessibilityRole="button"
                    onPress={() =>
                      setQrInput(`inspectai://asset/${asset.code}`)
                    }
                    style={({ pressed }) => [
                      styles.qrChip,
                      {
                        backgroundColor: selected
                          ? colors.primary
                          : pressed
                            ? colors.secondary
                            : colors.canvasSubtle,
                        borderColor: selected ? colors.primary : colors.border,
                      },
                      Platform.OS === 'web' ? styles.webPointer : undefined,
                    ]}
                  >
                    <QrCode
                      size={12}
                      color={
                        selected
                          ? colors.primaryForeground
                          : colors.mutedForeground
                      }
                    />
                    <Text
                      style={[
                        TYPOGRAPHY.mono,
                        {
                          fontSize: 11.5,
                          color: selected
                            ? colors.primaryForeground
                            : colors.foreground,
                          fontWeight: '600',
                        },
                      ]}
                    >
                      {asset.code}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Live Matched QR Preview Card */}
          {matchedQrAsset ? (
            <View
              style={[
                styles.qrMatchBox,
                {
                  backgroundColor: colors.canvasSubtle,
                  borderColor: colors.borderStrong,
                },
              ]}
            >
              <View style={styles.qrMatchTop}>
                <View
                  style={[
                    styles.qrMiniFrame,
                    { borderColor: colors.border },
                  ]}
                >
                  <QrCodeSvg
                    payload={`inspectai://asset/${matchedQrAsset.code}`}
                    size={58}
                  />
                </View>

                <View style={styles.qrMatchInfo}>
                  <View style={styles.qrMatchTitleRow}>
                    <Text
                      style={[
                        TYPOGRAPHY.mono,
                        { color: colors.foreground, fontWeight: '700', fontSize: 12 },
                      ]}
                    >
                      {matchedQrAsset.code}
                    </Text>
                    <Badge
                      variant={statusToBadgeVariant(matchedQrAsset.status)}
                      size="sm"
                      dot
                      label={`${matchedQrAsset.healthScore}%`}
                    />
                  </View>
                  <Text
                    numberOfLines={2}
                    style={[
                      TYPOGRAPHY.h4,
                      { color: colors.foreground, marginTop: 3 },
                    ]}
                  >
                    {matchedQrAsset.name}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[
                      TYPOGRAPHY.caption,
                      { color: colors.mutedForeground, marginTop: 2 },
                    ]}
                  >
                    {`${getPlantById(matchedQrAsset.plantId)?.name ?? matchedQrAsset.plantId} · ${matchedQrAsset.lineName}`}
                  </Text>
                </View>
              </View>

              <View style={styles.qrMatchActions}>
                <Button
                  variant="outline"
                  size="sm"
                  onPress={() => handleOpenQrDetails(matchedQrAsset)}
                  style={styles.flexCol}
                >
                  {t('common.viewDetails')}
                </Button>
                <Button
                  variant="default"
                  size="sm"
                  leftIcon={
                    <ScanSearch size={13} color={colors.primaryForeground} />
                  }
                  onPress={() => handleOpenQrInspect(matchedQrAsset)}
                  style={styles.flexCol}
                >
                  {t('nav.inspect')}
                </Button>
              </View>
            </View>
          ) : qrInput.trim().length > 0 ? (
            <View
              style={[
                styles.qrNoMatchBox,
                {
                  backgroundColor: colors.status.warning.background,
                  borderColor: colors.status.warning.border,
                },
              ]}
            >
              <Text
                style={[
                  TYPOGRAPHY.caption,
                  { color: colors.status.warning.foreground, fontWeight: '500' },
                ]}
              >
                {lang === 'vi'
                  ? `Không tìm thấy thiết bị khớp với "${qrInput.trim()}". Vui lòng kiểm tra mã QR.`
                  : `No asset matched "${qrInput.trim()}". Verify the QR code or select a quick-pick tag above.`}
              </Text>
            </View>
          ) : null}
        </View>
      </Dialog>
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
  tabStack: {
    gap: 16,
  },
  filterBar: {
    gap: 12,
    alignItems: 'stretch',
    justifyContent: 'space-between',
  },
  searchWrapDesktop: {
    flex: 1,
    maxWidth: 420,
  },
  fullWidth: {
    width: '100%',
  },
  flexCol: {
    flex: 1,
    minWidth: 0,
  },
  filterPillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 7,
  },
  filterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 12,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  assetGrid: {
    gap: 14,
  },
  assetGridRow: {
    flexDirection: 'row',
    gap: 14,
    width: '100%',
  },
  assetCardHalf: {
    flex: 1,
    minWidth: 0,
  },
  assetCodeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  codePill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
  },
  assetBody: {
    gap: 12,
  },
  assetLocationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  assetDateStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    gap: 12,
  },
  dateItem: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  dateLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  analyticsKpiGrid: {
    gap: 12,
    width: '100%',
  },
  chartsRow: {
    gap: 14,
    width: '100%',
  },
  sectionBlock: {
    gap: 12,
  },
  shiftGrid: {
    gap: 12,
    width: '100%',
  },
  shiftTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  shiftIconBox: {
    width: 32,
    height: 32,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  shiftTitleCol: {
    flex: 1,
    minWidth: 0,
  },
  shiftBody: {
    gap: 14,
  },
  shiftStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    gap: 8,
  },
  shiftStatCell: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  qrDialogBody: {
    gap: 14,
  },
  quickPickSection: {
    gap: 8,
  },
  quickPickGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  qrChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  qrMatchBox: {
    padding: 13,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    gap: 12,
  },
  qrMatchTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  qrMiniFrame: {
    backgroundColor: '#FFFFFF',
    padding: 4,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexShrink: 0,
  },
  qrMatchInfo: {
    flex: 1,
    minWidth: 0,
  },
  qrMatchTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexWrap: 'wrap',
  },
  qrMatchActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  qrNoMatchBox: {
    padding: 11,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  webPointer: {
    cursor: 'pointer',
  },
});
