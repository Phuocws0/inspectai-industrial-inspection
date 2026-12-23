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
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  CloudOff,
  Cpu,
  Factory,
  History,
  Layers,
  MapPin,
  Moon,
  Plus,
  ScanSearch,
  Search,
  Server,
  Sun,
  Wifi,
  WifiOff,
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
  EmptyState,
  RoleBadge,
  SegmentedTabs,
  Select,
  type SelectOption,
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
  TYPOGRAPHY,
} from '@/theme/tokens';
import type {
  AiProviderMode,
  AppLanguage,
  AuditLogEntry,
  InspectionRecord,
  UserRole,
} from '@/types/inspection';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const CMD_PALETTE_EVENT = 'inspectai:open-cmd';

interface InspectAiGlobalBus {
  __inspectaiOpenCmdListeners?: Set<() => void>;
}

function triggerCommandPalette(): void {
  const bus = globalThis as unknown as InspectAiGlobalBus;
  if (bus.__inspectaiOpenCmdListeners) {
    bus.__inspectaiOpenCmdListeners.forEach((fn) => fn());
  }
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.dispatchEvent(new Event(CMD_PALETTE_EVENT));
  }
}

function getLiveShiftLabel(lang: AppLanguage): string {
  const hour = new Date().getHours();
  if (hour >= 6 && hour < 14) {
    return lang === 'vi' ? 'Ca Sáng · 06:00–14:00' : 'Morning Shift · 06:00–14:00';
  }
  if (hour >= 14 && hour < 22) {
    return lang === 'vi' ? 'Ca Chiều · 14:00–22:00' : 'Afternoon Shift · 14:00–22:00';
  }
  return lang === 'vi' ? 'Ca Đêm · 22:00–06:00' : 'Night Shift · 22:00–06:00';
}

function formatAiEngineLabel(provider: AiProviderMode, modelName: string, lang: AppLanguage): string {
  if (lang === 'vi') {
    return provider === 'edge_local' ? 'Chế độ mô phỏng mẫu' : 'Phân tích hình ảnh tự động';
  }
  switch (provider) {
    case 'edge_local':
      return 'Demo CV (Simulated)';
    case 'custom_yolo':
      return `Custom YOLO · ${modelName || 'Remote'}`;
    case 'gemini_vision':
      return `Gemini Vision · ${modelName || 'Cloud'}`;
    case 'openai_vision':
      return `OpenAI Vision · ${modelName || 'Cloud'}`;
  }
}

function statusToBadgeVariant(status: string): BadgeVariant {
  const tone = mapDomainStatusToTone(status);
  return tone === 'default' ? 'secondary' : tone;
}

function formatPlantStatusLabel(status: string, lang: AppLanguage): string {
  if (lang === 'vi') {
    if (status === 'operational') return 'Ổn định';
    if (status === 'attention') return 'Cần lưu ý';
    if (status === 'maintenance') return 'Bảo trì';
  }
  if (!status) return 'Unknown';
  return status.charAt(0).toUpperCase() + status.slice(1);
}

function formatCompactTimestamp(iso: string, lang: AppLanguage): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const diffMs = Date.now() - d.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin >= 0 && diffMin < 60) {
    if (diffMin <= 1) return lang === 'vi' ? 'Vừa xong' : 'Just now';
    return lang === 'vi' ? `${diffMin} phút trước` : `${diffMin}m ago`;
  }
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs >= 0 && diffHrs < 24) {
    return lang === 'vi' ? `${diffHrs} giờ trước` : `${diffHrs}h ago`;
  }
  const mon = MONTHS[d.getMonth()] ?? 'Jan';
  const day = d.getDate();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${mon} ${day}, ${hh}:${mm}`;
}

interface RecentInspectionRowProps {
  record: InspectionRecord;
  isTableLayout: boolean;
  isLast: boolean;
  lang: AppLanguage;
  statusLabel: string;
  onPress: () => void;
}

function RecentInspectionRow({
  record,
  isTableLayout,
  isLast,
  lang,
  statusLabel,
  onPress,
}: RecentInspectionRowProps): React.JSX.Element {
  const { colors } = useTheme();
  const [hovered, setHovered] = useState(false);

  const activeDefectCount = record.defects.filter(
    (d) => d.reviewState !== 'rejected'
  ).length;
  const confidencePct = Math.round(record.overallConfidence * 100);
  const syncedText = record.synced
    ? lang === 'vi'
      ? 'Đã sync'
      : 'Synced'
    : lang === 'vi'
      ? 'Chờ sync'
      : 'Queued';

  if (isTableLayout) {
    return (
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        style={({ pressed }) => [
          styles.tableRow,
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
        <View style={styles.colCode}>
          <Text
            numberOfLines={1}
            style={[TYPOGRAPHY.mono, { color: colors.foreground, fontWeight: '600' }]}
          >
            {record.code}
          </Text>
          <Text
            numberOfLines={1}
            style={[TYPOGRAPHY.micro, { color: colors.mutedForeground, marginTop: 2 }]}
          >
            {formatCompactTimestamp(record.createdAt, lang)}
          </Text>
        </View>

        <View style={styles.colAsset}>
          <Text
            numberOfLines={1}
            style={[TYPOGRAPHY.bodySm, { color: colors.foreground, fontWeight: '500' }]}
          >
            {record.assetName}
          </Text>
          <Text
            numberOfLines={1}
            style={[TYPOGRAPHY.caption, { color: colors.mutedForeground, marginTop: 1 }]}
          >
            {`${record.plantName} · ${record.lineName}`}
          </Text>
        </View>

        <View style={styles.colStatus}>
          <Badge
            variant={statusToBadgeVariant(record.status)}
            size="sm"
            dot
            label={statusLabel}
          />
        </View>

        <View style={styles.colDefects}>
          <Text
            style={[
              TYPOGRAPHY.bodySm,
              {
                color:
                  activeDefectCount > 0
                    ? colors.status.destructive.foreground
                    : colors.mutedForeground,
                fontWeight: activeDefectCount > 0 ? '600' : '400',
                fontVariant: ['tabular-nums'],
              },
            ]}
          >
            {activeDefectCount === 0
              ? '0'
              : lang === 'vi'
                ? `${activeDefectCount} lỗi`
                : `${activeDefectCount} ${activeDefectCount === 1 ? 'defect' : 'defects'}`}
          </Text>
        </View>

        <View style={styles.colConfidence}>
          <Text
            style={[
              TYPOGRAPHY.bodySm,
              {
                color: colors.foreground,
                fontWeight: '500',
                fontVariant: ['tabular-nums'],
              },
            ]}
          >
            {`${confidencePct}%`}
          </Text>
        </View>

        <View style={styles.colSync}>
          <View style={styles.syncDotRow}>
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
              {syncedText}
            </Text>
          </View>
          <ChevronRight size={15} color={colors.subtleForeground} />
        </View>
      </Pressable>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.mobileInspectionRow,
        {
          backgroundColor: pressed ? colors.secondary : 'transparent',
          borderBottomColor: colors.border,
          borderBottomWidth: isLast ? 0 : 1,
        },
      ]}
    >
      <View style={styles.mobileRowTop}>
        <View style={styles.mobileRowTitleWrap}>
          <Text
            numberOfLines={1}
            style={[TYPOGRAPHY.mono, { color: colors.foreground, fontWeight: '600' }]}
          >
            {record.code}
          </Text>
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
            {formatCompactTimestamp(record.createdAt, lang)}
          </Text>
        </View>
        <Badge
          variant={statusToBadgeVariant(record.status)}
          size="sm"
          dot
          label={statusLabel}
        />
      </View>

      <Text
        numberOfLines={1}
        style={[TYPOGRAPHY.body, { color: colors.foreground, fontWeight: '500' }]}
      >
        {record.assetName}
      </Text>

      <View style={styles.mobileRowMeta}>
        <Text
          numberOfLines={1}
          style={[TYPOGRAPHY.caption, { color: colors.mutedForeground, flex: 1 }]}
        >
          {`${record.plantName} · ${record.lineName}`}
        </Text>
        <View style={styles.mobileRowStats}>
          <Text
            style={[
              TYPOGRAPHY.caption,
              {
                color:
                  activeDefectCount > 0
                    ? colors.status.destructive.foreground
                    : colors.mutedForeground,
                fontWeight: activeDefectCount > 0 ? '600' : '400',
                fontVariant: ['tabular-nums'],
              },
            ]}
          >
            {lang === 'vi' ? `${activeDefectCount} lỗi` : `${activeDefectCount} def`}
          </Text>
          <Text style={[TYPOGRAPHY.caption, { color: colors.subtleForeground }]}>·</Text>
          <Text
            style={[
              TYPOGRAPHY.caption,
              {
                color: colors.foreground,
                fontWeight: '500',
                fontVariant: ['tabular-nums'],
              },
            ]}
          >
            {`${confidencePct}% AI`}
          </Text>
          <ChevronRight size={14} color={colors.subtleForeground} />
        </View>
      </View>
    </Pressable>
  );
}

interface AuditActivityRowProps {
  entry: AuditLogEntry;
  actionLabel: string;
  roleLabel: string;
  lang: AppLanguage;
  isLast: boolean;
  onPress: () => void;
}

function AuditActivityRow({
  entry,
  actionLabel,
  roleLabel,
  lang,
  isLast,
  onPress,
}: AuditActivityRowProps): React.JSX.Element {
  const { colors } = useTheme();
  const [hovered, setHovered] = useState(false);

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => [
        styles.auditRow,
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
      <View style={styles.auditTopRow}>
        <View style={styles.auditActorGroup}>
          <Text
            numberOfLines={1}
            style={[TYPOGRAPHY.label, { color: colors.foreground, fontWeight: '600' }]}
          >
            {entry.actorName}
          </Text>
          <RoleBadge
            role={entry.actorRole}
            interactive={false}
            labelOverride={roleLabel}
            size="sm"
          />
          <View
            style={[
              styles.auditCodePill,
              {
                backgroundColor: colors.secondary,
                borderColor: colors.border,
              },
            ]}
          >
            <Text
              numberOfLines={1}
              style={[TYPOGRAPHY.mono, { color: colors.foreground, fontSize: 11 }]}
            >
              {entry.targetCode}
            </Text>
          </View>
        </View>

        <Text
          style={[
            TYPOGRAPHY.micro,
            { color: colors.mutedForeground, flexShrink: 0 },
          ]}
        >
          {formatCompactTimestamp(entry.timestamp, lang)}
        </Text>
      </View>

      <Text
        numberOfLines={2}
        style={[TYPOGRAPHY.bodySm, { color: colors.mutedForeground }]}
      >
        <Text style={{ color: colors.foreground, fontWeight: '500' }}>
          {`${actionLabel}: `}
        </Text>
        {entry.summary}
      </Text>
    </Pressable>
  );
}

export default function DashboardScreen(): React.JSX.Element {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const { colors, isDark, toggleTheme } = useTheme();
  const { lang, t } = useI18n();
  const {
    plants,
    assets,
    inspections,
    auditLogs,
    backendConnected,
    aiConfig,
    updateAiConfig,
    setActiveRole,
    showToast,
  } = useInspectionStore();
  const analytics = useInspectionAnalytics();

  const [trendMode, setTrendMode] = useState<'stacked' | 'grouped'>('stacked');

  const isDesktop = width >= 1024;
  const isTabletUp = width >= 768;
  const isCompact = width < 640;

  const liveShift = useMemo(() => getLiveShiftLabel(lang), [lang]);

  const plantOptions = useMemo<SelectOption<string>[]>(
    () => [
      {
        value: 'all',
        label: t('dashboard.allPlants'),
        description:
          lang === 'vi'
            ? 'Toàn bộ thông số chất lượng tại mọi nhà máy'
            : 'Global quality telemetry across all sites',
        badge: lang === 'vi' ? `${plants.length} nhà máy` : `${plants.length} sites`,
      },
      ...plants.map((plant) => ({
        value: plant.id,
        label: plant.name,
        description: plant.location,
        badge: plant.code,
      })),
    ],
    [plants, t, lang]
  );

  const recentInspections = useMemo(
    () =>
      [...analytics.filteredByPlant.inspections]
        .sort(
          (a, b) =>
            new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        )
        .slice(0, 6),
    [analytics.filteredByPlant.inspections]
  );

  const recentAuditEntries = useMemo(
    () =>
      [...auditLogs]
        .sort(
          (a, b) =>
            new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
        )
        .slice(0, 5),
    [auditLogs]
  );

  const totalParetoFindings = useMemo(
    () => analytics.defectPareto.reduce((sum, item) => sum + item.count, 0),
    [analytics.defectPareto]
  );

  const plantMetricsMap = useMemo(() => {
    const map = new Map<
      string,
      { assetCount: number; passRate: number; openNcrs: number }
    >();
    for (const plant of plants) {
      const pAssets = assets.filter((a) => a.plantId === plant.id);
      const pInspections = inspections.filter((r) => r.plantId === plant.id);
      const pPass = pInspections.filter((r) => r.status === 'pass').length;
      const pOpenNcrs = pInspections.filter(
        (r) => r.ncrStatus === 'open' || r.ncrStatus === 'in_progress'
      ).length;
      const passRate =
        pInspections.length > 0
          ? Math.round((pPass / pInspections.length) * 100)
          : 100;
      map.set(plant.id, {
        assetCount: pAssets.length,
        passRate,
        openNcrs: pOpenNcrs,
      });
    }
    return map;
  }, [plants, assets, inspections]);

  const handleMobileRoleChange = (nextRole: UserRole) => {
    setActiveRole(nextRole);
    showToast(
      t('audit.role_switched'),
      `${t('roles.activeRole')}: ${t(`roles.${nextRole}`)}`,
      'info'
    );
  };

  const handleAuditPress = (entry: AuditLogEntry) => {
    if (entry.targetType === 'inspection') {
      router.push(`/inspection/${entry.targetId}`);
    } else if (entry.targetType === 'asset') {
      router.push(`/asset/${entry.targetId}`);
    } else {
      router.push({ pathname: '/inspections', params: { tab: 'audit' } });
    }
  };

  const activePlantLabel =
    analytics.filteredByPlant.plantId === 'all'
      ? t('dashboard.allPlants')
      : analytics.filteredByPlant.plantName;

  const kpiCards = [
    <StatCard
      key="pass-rate"
      title={t('dashboard.kpi.passRate')}
      value={analytics.totalInspections > 0 ? `${analytics.passRate}%` : '—'}
      tone={
        analytics.totalInspections === 0
          ? 'default'
          : analytics.passRate >= 80
            ? 'success'
            : analytics.passRate >= 60
              ? 'warning'
              : 'destructive'
      }
      icon={
        <CheckCircle2
          size={16}
          color={
            analytics.totalInspections === 0
              ? colors.mutedForeground
              : analytics.passRate >= 80
                ? colors.status.success.solid
                : analytics.passRate >= 60
                  ? colors.status.warning.solid
                  : colors.status.destructive.solid
          }
        />
      }
      trend={
        analytics.passRateDelta7d === null
          ? undefined
          : {
              value: `${analytics.passRateDelta7d > 0 ? '+' : ''}${analytics.passRateDelta7d}% 7d`,
              direction:
                analytics.passRateDelta7d > 0
                  ? 'up'
                  : analytics.passRateDelta7d < 0
                    ? 'down'
                    : 'neutral',
              positive: analytics.passRateDelta7d >= 0,
            }
      }
      subtitle={
        analytics.totalInspections === 0
          ? lang === 'vi'
            ? 'Chưa có dữ liệu'
            : 'No data yet'
          : lang === 'vi'
            ? `${analytics.passCount} đạt / ${analytics.totalInspections} lượt`
            : `${analytics.passCount} passed of ${analytics.totalInspections}`
      }
      onPress={() => router.push('/inspections')}
      style={styles.kpiFlex}
    />,
    <StatCard
      key="open-ncr"
      title={t('dashboard.kpi.openNcr')}
      value={analytics.openNcrCount}
      tone={
        analytics.openNcrCount >= 3
          ? 'destructive'
          : analytics.openNcrCount > 0
            ? 'warning'
            : 'success'
      }
      icon={
        <AlertTriangle
          size={16}
          color={
            analytics.openNcrCount >= 3
              ? colors.status.destructive.solid
              : analytics.openNcrCount > 0
                ? colors.status.warning.solid
                : colors.status.success.solid
          }
        />
      }
      trend={
        analytics.totalInspections === 0
          ? undefined
          : analytics.openNcrCount > 0
            ? {
                value:
                  lang === 'vi'
                    ? `${analytics.failCount} lỗi`
                    : `${analytics.failCount} failed`,
                direction: 'up',
                positive: false,
              }
            : {
                value: lang === 'vi' ? 'Ổn định' : 'Clear',
                direction: 'neutral',
                positive: true,
              }
      }
      subtitle={
        lang === 'vi'
          ? `${analytics.criticalDefectCount} lỗi nghiêm trọng`
          : `${analytics.criticalDefectCount} critical findings`
      }
      onPress={() => router.push('/inspections')}
      style={styles.kpiFlex}
    />,
    <StatCard
      key="today"
      title={lang === 'vi' ? 'Kiểm tra hôm nay' : 'Inspected Today'}
      value={analytics.totalInspectedToday}
      tone="info"
      icon={<ScanSearch size={16} color={colors.status.info.solid} />}
      subtitle={`${t('dashboard.kpi.fleetHealth')} ${analytics.fleetAvgHealth}%`}
      onPress={() => router.push('/assets')}
      style={styles.kpiFlex}
    />,
    <StatCard
      key="confidence"
      title={lang === 'vi' ? 'Độ tin cậy AI' : 'AI Confidence'}
      value={analytics.totalInspections > 0 ? `${analytics.avgConfidencePercent}%` : '—'}
      tone="default"
      icon={<Cpu size={16} color={colors.mutedForeground} />}
      subtitle={
        analytics.totalInspections === 0
          ? lang === 'vi'
            ? 'Chưa có lượt chạy'
            : 'No runs yet'
          : `${t('dashboard.kpi.avgLatency')}: ${analytics.avgInferenceMs}ms`
      }
      onPress={() => router.push('/settings')}
      style={styles.kpiFlex}
    />,
  ];

  const aiEngineLabel =
    backendConnected
      ? lang === 'vi'
        ? 'Kiểm định quang học sẵn sàng'
        : 'Optical Inspection Ready'
      : formatAiEngineLabel(aiConfig.provider, aiConfig.modelName, lang);

  return (
    <AppShell
      title={t('dashboard.title')}
      subtitle={`${activePlantLabel} · ${liveShift}`}
      rightActions={
        <View
          style={[
            styles.headerToolbar,
            isCompact ? styles.headerToolbarCompact : undefined,
          ]}
        >
          <View
            style={
              isCompact ? styles.plantSelectCompact : styles.plantSelectDesktop
            }
          >
            <Select
              value={aiConfig.selectedPlantId || 'all'}
              onValueChange={(nextPlant) =>
                updateAiConfig({ selectedPlantId: nextPlant })
              }
              options={plantOptions}
              modalTitle={
                lang === 'vi'
                  ? 'Lọc theo nhà máy sản xuất'
                  : 'Filter Manufacturing Plant'
              }
              placeholder={t('dashboard.allPlants')}
              size="md"
            />
          </View>

          <Button
            variant="outline"
            size="icon"
            accessibilityLabel={t('nav.commandHint')}
            onPress={triggerCommandPalette}
            style={styles.iconBtn38}
          >
            <Search size={16} color={colors.foreground} />
          </Button>

          <Button
            variant="outline"
            size="icon"
            accessibilityLabel="Toggle color theme"
            onPress={toggleTheme}
            style={styles.iconBtn38}
          >
            {isDark ? (
              <Sun size={16} color={colors.foreground} />
            ) : (
              <Moon size={16} color={colors.foreground} />
            )}
          </Button>

          <Button
            variant="outline"
            size="md"
            leftIcon={<Layers size={15} color={colors.foreground} />}
            onPress={() =>
              router.push({ pathname: '/inspect', params: { mode: 'batch' } })
            }
          >
            {t('dashboard.quickBatch')}
          </Button>

          <Button
            variant="default"
            size="md"
            leftIcon={<Plus size={15} color={colors.primaryForeground} />}
            onPress={() => router.push('/trained-inspection')}
          >
            {t('dashboard.quickInspect')}
          </Button>
        </View>
      }
    >
      {/* Live Operational Status Strip */}
      <View style={styles.statusStrip}>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/settings')}
          style={[
            styles.stripPressable,
            Platform.OS === 'web' ? styles.webPointer : undefined,
          ]}
        >
          <Badge
            variant="secondary"
            icon={<Cpu size={12} color={colors.foreground} />}
            label={lang === 'vi' ? aiEngineLabel : `AI: ${aiEngineLabel}`}
          />
        </Pressable>

        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/settings')}
          style={[
            styles.stripPressable,
            Platform.OS === 'web' ? styles.webPointer : undefined,
          ]}
        >
          <Badge
            variant={backendConnected ? 'success' : 'secondary'}
            dot
            icon={
              <Server
                size={12}
                color={
                  backendConnected
                    ? colors.status.success.foreground
                    : colors.mutedForeground
                }
              />
            }
            label={
              backendConnected ? t('nav.backendLive') : t('nav.backendOffline')
            }
          />
        </Pressable>

        <Badge
          variant={aiConfig.offlineMode ? 'warning' : 'success'}
          dot
          icon={
            aiConfig.offlineMode ? (
              <WifiOff size={12} color={colors.status.warning.foreground} />
            ) : (
              <Wifi size={12} color={colors.status.success.foreground} />
            )
          }
          label={aiConfig.offlineMode ? t('nav.offline') : t('nav.online')}
        />

        {analytics.pendingSyncCount > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="View pending offline sync queue"
            onPress={() => router.push('/settings')}
            style={({ pressed }) => [
              styles.pendingSyncPill,
              {
                backgroundColor: colors.status.warning.background,
                borderColor: colors.status.warning.border,
                opacity: pressed ? 0.82 : 1,
              },
              Platform.OS === 'web' ? styles.webPointer : undefined,
            ]}
          >
            <CloudOff size={12} color={colors.status.warning.foreground} />
            <Text
              style={[
                TYPOGRAPHY.micro,
                {
                  color: colors.status.warning.foreground,
                  fontWeight: '600',
                  fontVariant: ['tabular-nums'],
                },
              ]}
            >
              {t('nav.pendingSync', { count: analytics.pendingSyncCount })}
            </Text>
            <ChevronRight size={12} color={colors.status.warning.foreground} />
          </Pressable>
        ) : null}

        {!isTabletUp ? (
          <RoleBadge
            role={aiConfig.activeRole}
            onRoleChange={handleMobileRoleChange}
            labelOverride={t(`roles.${aiConfig.activeRole}`)}
            size="sm"
          />
        ) : null}
      </View>

      {/* 4 KPI StatCards (4-col desktop, 2x2 tablet/phone, 1-col very narrow) */}
      {isDesktop ? (
        <View style={styles.kpiRow}>{kpiCards}</View>
      ) : width < 390 ? (
        <View style={styles.kpiStackedGrid}>{kpiCards}</View>
      ) : (
        <View style={styles.kpiStackedGrid}>
          <View style={styles.kpiRow}>{kpiCards.slice(0, 2)}</View>
          <View style={styles.kpiRow}>{kpiCards.slice(2, 4)}</View>
        </View>
      )}

      {/* Charts Row (2-col on desktop, stacked on mobile) */}
      <View
        style={[
          styles.chartsGrid,
          { flexDirection: isDesktop ? 'row' : 'column' },
        ]}
      >
        <Card style={isDesktop ? styles.chartColLeft : styles.fullWidth}>
          <CardHeader
            right={
              <SegmentedTabs
                value={trendMode}
                onValueChange={setTrendMode}
                options={[
                  { value: 'stacked', label: lang === 'vi' ? 'Chồng' : 'Stacked' },
                  { value: 'grouped', label: lang === 'vi' ? 'Nhóm' : 'Grouped' },
                ]}
              />
            }
          >
            <CardTitle>{t('dashboard.trend7d')}</CardTitle>
            <CardDescription>
              {lang === 'vi'
                ? 'Phân bổ đạt, cần duyệt và lỗi theo các ca sản xuất'
                : 'Pass, review, and fail volume across production shifts'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <InspectionTrendChart
              data={analytics.trend7Days}
              mode={trendMode}
              height={220}
            />
          </CardContent>
        </Card>

        <Card style={isDesktop ? styles.chartColRight : styles.fullWidth}>
          <CardHeader
            right={
              <Badge
                variant="secondary"
                size="sm"
                label={
                  lang === 'vi'
                    ? `${totalParetoFindings} lỗi`
                    : `${totalParetoFindings} active`
                }
              />
            }
          >
            <CardTitle>{t('dashboard.pareto')}</CardTitle>
            <CardDescription>
              {lang === 'vi'
                ? 'Nhóm lỗi phát hiện nhiều nhất & tỷ lệ đồng thuận kiểm định'
                : 'Top recurring defect classes by active count'}
            </CardDescription>
          </CardHeader>
          <CardContent style={styles.paretoCardBody}>
            <DefectParetoChart data={analytics.defectPareto} maxItems={5} />

            <Separator style={styles.paretoDivider} />

            <View
              style={[
                styles.agreementStrip,
                {
                  backgroundColor: colors.canvasSubtle,
                  borderColor: colors.border,
                },
              ]}
            >
              <HealthRingGauge
                value={analytics.aiHumanAgreementRate}
                size={60}
                strokeWidth={6}
              />
              <View style={styles.agreementTextCol}>
                <View style={styles.agreementTitleRow}>
                  <Text style={[TYPOGRAPHY.h4, { color: colors.foreground }]}>
                    {lang === 'vi' ? 'Đồng thuận AI – Kỹ sư' : 'AI–Human Agreement'}
                  </Text>
                  <Badge variant="success" size="sm" label={lang === 'vi' ? 'QC xác minh' : 'QC Verified'} />
                </View>
                <Text
                  style={[
                    TYPOGRAPHY.caption,
                    { color: colors.mutedForeground, marginTop: 3 },
                  ]}
                >
                  {lang === 'vi'
                    ? `${analytics.confirmedAiDefectsCount} xác nhận · ${analytics.rejectedAiDefectsCount} bác bỏ trên ${analytics.reviewedAiDefectsCount} lỗi đã duyệt`
                    : `${analytics.confirmedAiDefectsCount} confirmed · ${analytics.rejectedAiDefectsCount} overridden of ${analytics.reviewedAiDefectsCount} reviewed AI detections`}
                </Text>
              </View>
            </View>
          </CardContent>
        </Card>
      </View>

      {/* Plant & Production Lines */}
      <View style={styles.sectionBlock}>
        <SectionHeader
          title={
            lang === 'vi'
              ? 'Nhà máy & Dây chuyền Sản xuất'
              : 'Plants & Production Lines'
          }
          subtitle={
            lang === 'vi'
              ? 'Trạng thái sẵn sàng theo nhà máy và khởi chạy kiểm định nhanh'
              : 'Operational line readiness and rapid line inspection launch'
          }
          right={
            <Badge
              variant="outline"
              size="sm"
              label={
                lang === 'vi'
                  ? `${plants.length} Nhà máy`
                  : `${plants.length} Facilities`
              }
            />
          }
        />

        <View
          style={[
            styles.plantsGrid,
            { flexDirection: isDesktop ? 'row' : 'column' },
          ]}
        >
          {plants.map((plant) => {
            const metrics = plantMetricsMap.get(plant.id) ?? {
              assetCount: 0,
              passRate: 100,
              openNcrs: 0,
            };
            const isSelectedPlant = aiConfig.selectedPlantId === plant.id;

            return (
              <Card
                key={plant.id}
                style={[
                  isDesktop ? styles.plantCardDesktop : styles.fullWidth,
                  isSelectedPlant ? { borderColor: colors.borderStrong } : undefined,
                ]}
              >
                <CardHeader
                  right={
                    <Badge
                      variant={statusToBadgeVariant(plant.status)}
                      size="sm"
                      dot
                      label={formatPlantStatusLabel(plant.status, lang)}
                    />
                  }
                >
                  <View style={styles.plantCodeRow}>
                    <Factory size={14} color={colors.mutedForeground} />
                    <Text
                      style={[
                        TYPOGRAPHY.mono,
                        { color: colors.mutedForeground, fontSize: 11.5 },
                      ]}
                    >
                      {plant.code}
                    </Text>
                  </View>
                  <CardTitle numberOfLines={1} style={{ marginTop: 4 }}>
                    {plant.name}
                  </CardTitle>
                  <View style={styles.locationRow}>
                    <MapPin size={12} color={colors.subtleForeground} />
                    <Text
                      numberOfLines={1}
                      style={[
                        TYPOGRAPHY.caption,
                        { color: colors.mutedForeground, flexShrink: 1 },
                      ]}
                    >
                      {plant.location}
                    </Text>
                  </View>
                </CardHeader>

                <CardContent style={styles.plantStatsContent}>
                  <View
                    style={[
                      styles.plantMetricsRow,
                      {
                        backgroundColor: colors.canvasSubtle,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <View style={styles.plantMetricCell}>
                      <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
                        {lang === 'vi' ? 'Chuyền' : 'Active Lines'}
                      </Text>
                      <Text
                        style={[
                          TYPOGRAPHY.h4,
                          { color: colors.foreground, fontVariant: ['tabular-nums'] },
                        ]}
                      >
                        {plant.activeLines}
                      </Text>
                    </View>
                    <Separator orientation="vertical" />
                    <View style={styles.plantMetricCell}>
                      <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
                        {t('nav.assets')}
                      </Text>
                      <Text
                        style={[
                          TYPOGRAPHY.h4,
                          { color: colors.foreground, fontVariant: ['tabular-nums'] },
                        ]}
                      >
                        {metrics.assetCount}
                      </Text>
                    </View>
                    <Separator orientation="vertical" />
                    <View style={styles.plantMetricCell}>
                      <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
                        {lang === 'vi' ? 'Tỷ lệ đạt' : 'Pass Rate'}
                      </Text>
                      <Text
                        style={[
                          TYPOGRAPHY.h4,
                          { color: colors.foreground, fontVariant: ['tabular-nums'] },
                        ]}
                      >
                        {`${metrics.passRate}%`}
                      </Text>
                    </View>
                  </View>
                </CardContent>

                <CardFooter bordered>
                  <Button
                    variant={isSelectedPlant ? 'secondary' : 'ghost'}
                    size="sm"
                    onPress={() =>
                      updateAiConfig({
                        selectedPlantId: isSelectedPlant ? 'all' : plant.id,
                      })
                    }
                  >
                    {isSelectedPlant
                      ? lang === 'vi'
                        ? 'Đang lọc'
                        : 'Filtering Site'
                      : lang === 'vi'
                        ? 'Lọc nhà máy'
                        : 'Filter Site'}
                  </Button>

                  <Button
                    variant="outline"
                    size="sm"
                    leftIcon={<ScanSearch size={13} color={colors.foreground} />}
                    onPress={() =>
                      router.push({
                        pathname: '/trained-inspection',
                        params: { plantId: plant.id },
                      })
                    }
                  >
                    {lang === 'vi' ? 'Kiểm tra chuyền' : 'Inspect Line'}
                  </Button>
                </CardFooter>
              </Card>
            );
          })}
        </View>
      </View>

      {/* Recent Inspections */}
      <View style={styles.sectionBlock}>
        <SectionHeader
          title={t('dashboard.recentInspections')}
          subtitle={
            lang === 'vi'
              ? `6 biên bản mới nhất · ${activePlantLabel}`
              : `Latest 6 records · ${activePlantLabel}`
          }
          right={
            <Button
              variant="ghost"
              size="sm"
              rightIcon={<ArrowRight size={14} color={colors.foreground} />}
              onPress={() => router.push('/inspections')}
            >
              {lang === 'vi' ? 'Xem tất cả' : 'View All'}
            </Button>
          }
        />

        <Card padding="none">
          {recentInspections.length === 0 ? (
            <View style={styles.emptyWrap}>
              <EmptyState
                title={
                  lang === 'vi'
                    ? 'Chưa có lượt kiểm tra tại nhà máy này'
                    : 'No inspections recorded for this site'
                }
                description={
                  lang === 'vi'
                    ? 'Chụp mẫu hoặc chạy quét AI thị giác để tạo biên bản chứng nhận đầu tiên.'
                    : 'Capture a component frame or run an Edge AI inspection to populate live quality telemetry.'
                }
                actionLabel={t('dashboard.quickInspect')}
                onAction={() => router.push('/trained-inspection')}
                compact
                bordered={false}
              />
            </View>
          ) : (
            <>
              {isTabletUp ? (
                <View
                  style={[
                    styles.tableHeader,
                    {
                      backgroundColor: colors.canvasSubtle,
                      borderBottomColor: colors.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      TYPOGRAPHY.micro,
                      styles.tableTh,
                      styles.colCode,
                      { color: colors.mutedForeground },
                    ]}
                  >
                    {lang === 'vi' ? 'MÃ BIÊN BẢN' : 'INSPECTION'}
                  </Text>
                  <Text
                    style={[
                      TYPOGRAPHY.micro,
                      styles.tableTh,
                      styles.colAsset,
                      { color: colors.mutedForeground },
                    ]}
                  >
                    {lang === 'vi' ? 'THIẾT BỊ & DÂY CHUYỀN' : 'ASSET & LINE'}
                  </Text>
                  <Text
                    style={[
                      TYPOGRAPHY.micro,
                      styles.tableTh,
                      styles.colStatus,
                      { color: colors.mutedForeground },
                    ]}
                  >
                    {lang === 'vi' ? 'KẾT QUẢ' : 'STATUS'}
                  </Text>
                  <Text
                    style={[
                      TYPOGRAPHY.micro,
                      styles.tableTh,
                      styles.colDefects,
                      { color: colors.mutedForeground },
                    ]}
                  >
                    {lang === 'vi' ? 'PHÁT HIỆN' : 'FINDINGS'}
                  </Text>
                  <Text
                    style={[
                      TYPOGRAPHY.micro,
                      styles.tableTh,
                      styles.colConfidence,
                      { color: colors.mutedForeground },
                    ]}
                  >
                    {lang === 'vi' ? 'TIN CẬY AI' : 'AI CONF.'}
                  </Text>
                  <Text
                    style={[
                      TYPOGRAPHY.micro,
                      styles.tableTh,
                      styles.colSync,
                      { color: colors.mutedForeground },
                    ]}
                  >
                    {lang === 'vi' ? 'ĐỒNG BỘ' : 'SYNC'}
                  </Text>
                </View>
              ) : null}

              {recentInspections.map((rec, index) => (
                <RecentInspectionRow
                  key={rec.id}
                  record={rec}
                  isTableLayout={isTabletUp}
                  isLast={index === recentInspections.length - 1}
                  lang={lang}
                  statusLabel={t(`common.${rec.status}`)}
                  onPress={() => router.push(`/inspection/${rec.id}`)}
                />
              ))}
            </>
          )}
        </Card>
      </View>

      {/* Recent Audit Activity (v2.0 Compliance Feed) */}
      <View style={styles.sectionBlock}>
        <SectionHeader
          title={
            lang === 'vi' ? 'Hoạt động Kiểm toán Gần đây' : 'Recent Audit Activity'
          }
          subtitle={t('reports.audit.title')}
          right={
            <Button
              variant="ghost"
              size="sm"
              rightIcon={<ArrowRight size={14} color={colors.foreground} />}
              onPress={() =>
                router.push({ pathname: '/inspections', params: { tab: 'audit' } })
              }
            >
              {lang === 'vi' ? 'Xem toàn bộ nhật ký' : 'View Full Trail'}
            </Button>
          }
        />

        <Card padding="none">
          {recentAuditEntries.length === 0 ? (
            <View style={styles.emptyWrap}>
              <EmptyState
                title={t('reports.audit.empty')}
                icon={<History size={18} color={colors.mutedForeground} />}
                compact
                bordered={false}
              />
            </View>
          ) : (
            recentAuditEntries.map((entry, idx) => (
              <AuditActivityRow
                key={entry.id}
                entry={entry}
                actionLabel={t(`audit.${entry.action}`)}
                roleLabel={t(`roles.${entry.actorRole}`)}
                lang={lang}
                isLast={idx === recentAuditEntries.length - 1}
                onPress={() => handleAuditPress(entry)}
              />
            ))
          )}
        </Card>
      </View>
    </AppShell>
  );
}

const styles = StyleSheet.create({
  headerToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  headerToolbarCompact: {
    width: '100%',
  },
  plantSelectDesktop: {
    width: 205,
  },
  plantSelectCompact: {
    flex: 1,
    minWidth: 150,
  },
  iconBtn38: {
    width: 38,
    height: 38,
  },
  statusStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  stripPressable: {
    alignSelf: 'flex-start',
  },
  pendingSyncPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  kpiStackedGrid: {
    gap: 12,
  },
  kpiRow: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
  },
  kpiFlex: {
    flex: 1,
    minWidth: 0,
  },
  chartsGrid: {
    gap: 14,
    width: '100%',
  },
  chartColLeft: {
    flex: 1.22,
    minWidth: 0,
  },
  chartColRight: {
    flex: 1,
    minWidth: 0,
  },
  fullWidth: {
    width: '100%',
  },
  paretoCardBody: {
    gap: 14,
  },
  paretoDivider: {
    marginVertical: 2,
  },
  agreementStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 12,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  agreementTextCol: {
    flex: 1,
    minWidth: 0,
  },
  agreementTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  sectionBlock: {
    gap: 12,
  },
  plantsGrid: {
    gap: 12,
    width: '100%',
  },
  plantCardDesktop: {
    flex: 1,
    minWidth: 0,
  },
  plantCodeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  locationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
  },
  plantStatsContent: {
    paddingTop: 2,
  },
  plantMetricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    gap: 10,
  },
  plantMetricCell: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  emptyWrap: {
    padding: 12,
  },
  tableHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderBottomWidth: 1,
    gap: 12,
  },
  tableTh: {
    fontWeight: '600',
    letterSpacing: 0.5,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 13,
    gap: 12,
  },
  colCode: {
    width: 136,
    flexShrink: 0,
  },
  colAsset: {
    flex: 1,
    minWidth: 0,
  },
  colStatus: {
    width: 88,
    flexShrink: 0,
    alignItems: 'flex-start',
  },
  colDefects: {
    width: 88,
    flexShrink: 0,
  },
  colConfidence: {
    width: 70,
    flexShrink: 0,
  },
  colSync: {
    width: 96,
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  syncDotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  syncDot: {
    width: 7,
    height: 7,
    borderRadius: RADIUS.full,
  },
  mobileInspectionRow: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 6,
  },
  mobileRowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  mobileRowTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flex: 1,
    minWidth: 0,
  },
  mobileRowMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  mobileRowStats: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 0,
  },
  auditRow: {
    paddingHorizontal: 18,
    paddingVertical: 13,
    gap: 6,
  },
  auditTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  auditActorGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 7,
    flex: 1,
    minWidth: 0,
  },
  auditCodePill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
  },
  webPointer: {
    cursor: 'pointer',
  },
});
