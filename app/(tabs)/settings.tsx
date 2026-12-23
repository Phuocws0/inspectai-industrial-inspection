import { useSession } from '@/store/SessionContext';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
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
  Building2,
  CheckCircle2,
  ChevronRight,
  Clock,
  Cloud,
  CloudOff,
  Eye,
  Globe,
  KeyRound,
  Moon,
  RefreshCw,
  Ruler,
  Sliders,
  Sun,
  Trash2,
  User,
  WifiOff,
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
  RoleBadge,
  SegmentedTabs,
  Select,
  type SelectOption,
  Separator,
  Slider,
  Switch,
} from '@/components/ui';
import { useI18n } from '@/i18n/I18nProvider';
import type { BackendHealthResult } from '@/services/aiInspectionEngine';
import { useInspectionStore } from '@/store/InspectionContext';
import { useTheme } from '@/theme/ThemeProvider';
import { RADIUS, TYPOGRAPHY, type ThemeMode } from '@/theme/tokens';
import type {
  AppLanguage,
  SyncQueueAction,
  SyncQueueStatus,
  UnitSystem,
} from '@/types/inspection';

function formatShortTime(iso: string, lang: AppLanguage): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  if (lang === 'vi') {
    return `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')} ${hh}:${mm}`;
  }
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[date.getMonth()]} ${date.getDate()}, ${hh}:${mm}`;
}

function getSyncBadgeMeta(
  status: SyncQueueStatus,
  lang: AppLanguage
): { label: string; variant: BadgeVariant } {
  switch (status) {
    case 'queued':
      return { label: lang === 'vi' ? 'Đang chờ' : 'Queued', variant: 'warning' };
    case 'syncing':
      return { label: lang === 'vi' ? 'Đang gửi' : 'Syncing', variant: 'info' };
    case 'synced':
      return { label: lang === 'vi' ? 'Đã đồng bộ' : 'Synced', variant: 'success' };
    case 'failed':
      return { label: lang === 'vi' ? 'Cần thử lại' : 'Retry needed', variant: 'destructive' };
  }
}

function getSyncActionLabel(action: SyncQueueAction, lang: AppLanguage): string {
  switch (action) {
    case 'create_inspection':
      return lang === 'vi' ? 'Biên bản mới' : 'New Inspection';
    case 'update_ncr':
      return lang === 'vi' ? 'Cập nhật NCR' : 'NCR Update';
  }
}

export default function SettingsScreen(): React.JSX.Element {
  const session = useSession();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const { mode, setMode, colors } = useTheme();
  const { lang, setLang, t } = useI18n();
  const vi = lang === 'vi';
  const {
    inspections,
    plants,
    syncQueue,
    aiConfig,
    backendConnected,
    isSyncing,
    syncProgress,
    updateAiConfig,
    checkBackendHealth,
    syncOfflineQueue,
    clearSyncedQueue,
    showToast,
  } = useInspectionStore();

  const isDesktop = width >= 1024;
  const [pingingBackend, setPingingBackend] = useState(false);
  const [backendResult, setBackendResult] = useState<BackendHealthResult | null>(null);

  const pulseAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!isSyncing) {
      pulseAnim.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 0.45,
          duration: 550,
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 550,
          useNativeDriver: Platform.OS !== 'web',
        }),
      ])
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [isSyncing, pulseAnim]);

  const plantOptions = useMemo<SelectOption<string>[]>(
    () => [
      {
        value: 'all',
        label: vi ? 'Tất cả nhà máy được phân quyền' : 'All Authorized Plants',
        description: vi
          ? 'Hiển thị tổng hợp số liệu và biên bản trên toàn bộ nhà máy'
          : 'View combined telemetry and records across authorized sites',
        badge: vi ? 'TẤT CẢ' : 'ALL',
        icon: <Building2 size={15} color={colors.foreground} />,
      },
      ...plants.map((plant) => ({
        value: plant.id,
        label: plant.name,
        description: vi
          ? `${plant.location} · ${plant.activeLines} dây chuyền`
          : `${plant.location} · ${plant.activeLines} active lines`,
        badge: plant.code,
        icon: <Building2 size={15} color={colors.mutedForeground} />,
      })),
    ],
    [plants, colors.foreground, colors.mutedForeground, vi]
  );

  const queueStats = useMemo(() => {
    const queuedOrSyncing = syncQueue.filter(
      (q) => q.status === 'queued' || q.status === 'syncing'
    ).length;
    const synced = syncQueue.filter((q) => q.status === 'synced').length;
    const failed = syncQueue.filter((q) => q.status === 'failed').length;
    const unsyncedRecords = inspections.filter((r) => !r.synced).length;
    const pending = Math.max(queuedOrSyncing, unsyncedRecords);
    return {
      pending,
      synced,
      failed,
      hasSyncable: pending > 0 || failed > 0,
    };
  }, [syncQueue, inspections]);

  const handleLanguageChange = (nextLang: AppLanguage) => {
    setLang(nextLang);
    updateAiConfig({ language: nextLang });
  };

  const handlePingBackend = async () => {
    setPingingBackend(true);
    try {
      const result = await checkBackendHealth(aiConfig.backendUrl);
      setBackendResult(result);
    } finally {
      setPingingBackend(false);
    }
  };

  const handleToggleOfflineMode = (checked: boolean) => {
    updateAiConfig({ offlineMode: checked });
    showToast(
      checked
        ? vi ? 'Đã bật chế độ làm việc ngoại tuyến' : 'Offline Field Mode Enabled'
        : vi ? 'Đã bật tự động đồng bộ' : 'Auto-Sync Enabled',
      checked
        ? vi
          ? 'Biên bản mới sẽ được lưu tạm trên thiết bị và đồng bộ khi có mạng.'
          : 'New inspections will be saved on this device until you reconnect.'
        : vi
          ? 'Biên bản kiểm định sẽ tự động gửi lên hệ thống ngay khi lưu.'
          : 'Inspections will synchronize automatically when saved.',
      checked ? 'warning' : 'success'
    );
  };

  const handleSyncAll = async () => {
    const summary = await syncOfflineQueue();
    if (summary.syncedCount === 0 && summary.failedCount === 0) {
      showToast(
        vi ? 'Dữ liệu đã được cập nhật' : 'All Caught Up',
        vi ? 'Không còn hồ sơ nào chờ gửi.' : 'No pending records waiting to sync.',
        'info'
      );
      return;
    }
    if (summary.failedCount > 0 && summary.syncedCount === 0) {
      showToast(
        vi ? 'Chưa thể đồng bộ' : 'Sync Unavailable',
        vi
          ? 'Chưa kết nối được máy chủ. Hồ sơ vẫn được giữ an toàn trên thiết bị.'
          : 'Could not reach the server. Your records remain safely queued.',
        'destructive'
      );
      return;
    }
    showToast(
      t('audit.sync_completed'),
      vi
        ? `Đã đồng bộ thành công ${summary.syncedCount} hồ sơ.`
        : `Synchronized ${summary.syncedCount} record${summary.syncedCount === 1 ? '' : 's'}.`,
      'success'
    );
  };

  const handleClearSynced = () => {
    clearSyncedQueue();
    showToast(
      vi ? 'Đã dọn lịch sử gửi' : 'Cleared Completed Items',
      vi
        ? 'Các mục đã đồng bộ xong đã được dọn khỏi danh sách.'
        : 'Completed items were removed from the recent sync list.',
      'info'
    );
  };

  const confidencePercent = Math.round(aiConfig.confidenceThreshold * 100);
  const activeUserRole = session?.user?.role ?? aiConfig.activeRole;
  const activeUserName = session?.user?.name ?? aiConfig.inspectorName;
  const activeUserEmail = session?.user?.email;

  // =========================================================================
  // 1. PROFILE, LANGUAGE, APPEARANCE & WORKSPACE DEFAULTS
  // =========================================================================
  const profileAndDisplayCard = (
    <Card variant="default" padding="none">
      <CardHeader
        bordered
        right={
          <RoleBadge
            role={activeUserRole}
            interactive={false}
            size="sm"
            labelOverride={t(`roles.${activeUserRole}`)}
          />
        }
      >
        <View style={styles.sectionTitleRow}>
          <User size={17} color={colors.foreground} />
          <CardTitle>{t('settings.section.rbac')}</CardTitle>
        </View>
        <CardDescription>
          {vi
            ? 'Thông tin nhân sự, ngôn ngữ hiển thị, chế độ sáng/tối và khu vực nhà máy phụ trách'
            : 'Account profile, language, color appearance, and default plant assignment'}
        </CardDescription>
      </CardHeader>

      <CardContent style={{ paddingTop: 16, gap: 16 }}>
        <View
          style={[
            styles.profileSummaryBox,
            { backgroundColor: colors.canvasSubtle, borderColor: colors.border },
          ]}
        >
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={[TYPOGRAPHY.h4, { color: colors.foreground }]}>
              {activeUserName}
            </Text>
            {activeUserEmail ? (
              <Text style={[TYPOGRAPHY.caption, { color: colors.mutedForeground }]}>
                {activeUserEmail}
              </Text>
            ) : null}
            <Text style={[TYPOGRAPHY.caption, { color: colors.mutedForeground, marginTop: 2 }]}>
              {t(`roles.${activeUserRole}.desc`)}
            </Text>
          </View>
          <Button
            variant="outline"
            size="sm"
            leftIcon={<KeyRound size={13} color={colors.foreground} />}
            onPress={() => router.push('/workspace')}
          >
            {vi ? 'Tài khoản & Mật khẩu' : 'Account & Password'}
          </Button>
        </View>

        {/* Language */}
        <View style={styles.fieldGroup}>
          <View style={styles.inlineLabelRow}>
            <Globe size={14} color={colors.mutedForeground} />
            <Text style={[TYPOGRAPHY.label, { color: colors.foreground }]}>
              {t('common.language')}
            </Text>
          </View>
          <SegmentedTabs<AppLanguage>
            value={lang}
            onValueChange={handleLanguageChange}
            fullWidth
            options={[
              { value: 'vi', label: 'Tiếng Việt' },
              { value: 'en', label: 'English' },
            ]}
          />
        </View>

        {/* Theme Mode */}
        <View style={styles.fieldGroup}>
          <Text style={[TYPOGRAPHY.label, { color: colors.foreground }]}>
            {vi ? 'Chế độ giao diện' : 'Appearance'}
          </Text>
          <SegmentedTabs<ThemeMode>
            value={mode}
            onValueChange={(nextMode) => setMode(nextMode)}
            fullWidth
            options={[
              {
                value: 'light',
                label: t('common.themeLight'),
                icon: (
                  <Sun
                    size={14}
                    color={mode === 'light' ? colors.foreground : colors.mutedForeground}
                  />
                ),
              },
              {
                value: 'dark',
                label: t('common.themeDark'),
                icon: (
                  <Moon
                    size={14}
                    color={mode === 'dark' ? colors.foreground : colors.mutedForeground}
                  />
                ),
              },
            ]}
          />
        </View>

        <Separator />

        <Select<string>
          label={vi ? 'Nhà máy làm việc mặc định' : 'Default Plant Site'}
          modalTitle={vi ? 'Chọn nhà máy mặc định' : 'Select Default Plant Site'}
          value={aiConfig.selectedPlantId}
          onValueChange={(plantId) => updateAiConfig({ selectedPlantId: plantId })}
          options={plantOptions}
        />

        <Input
          label={vi ? 'Tên người ký trên biên bản' : 'Certificate Signer Name'}
          value={aiConfig.inspectorName}
          onChangeText={(text) => updateAiConfig({ inspectorName: text })}
          placeholder={vi ? 'Ví dụ: KS. Nguyễn Minh' : 'e.g., Minh Nguyen'}
          leftIcon={<User size={15} color={colors.mutedForeground} />}
          helperText={
            vi
              ? 'Hiển thị mặc định ở mục chữ ký xác nhận khi lập biên bản mới.'
              : 'Pre-filled on inspection sign-off certificates.'
          }
        />

        <View style={styles.fieldGroup}>
          <View style={styles.inlineLabelRow}>
            <Ruler size={14} color={colors.mutedForeground} />
            <Text style={[TYPOGRAPHY.label, { color: colors.foreground }]}>
              {vi ? 'Đơn vị đo kích thước' : 'Measurement Units'}
            </Text>
          </View>
          <SegmentedTabs<UnitSystem>
            value={aiConfig.unitSystem}
            onValueChange={(unitSystem) => updateAiConfig({ unitSystem })}
            fullWidth
            options={[
              { value: 'mm', label: vi ? 'Hệ mét (mm)' : 'Metric (mm)' },
              { value: 'in', label: vi ? 'Hệ inch (in)' : 'Imperial (in)' },
            ]}
          />
        </View>
      </CardContent>
    </Card>
  );

  // =========================================================================
  // 2. INSPECTION WORKBENCH DISPLAY PREFERENCES (NO TECHNICAL INTERNALS)
  // =========================================================================
  const inspectionPreferencesCard = (
    <Card variant="default" padding="none">
      <CardHeader bordered>
        <View style={styles.sectionTitleRow}>
          <Eye size={17} color={colors.foreground} />
          <CardTitle>{t('settings.section.ai')}</CardTitle>
        </View>
        <CardDescription>
          {vi
            ? 'Tuỳ chỉnh cách hiển thị vùng nghi vấn và gợi ý hỗ trợ trên màn hình kiểm tra ảnh'
            : 'Customize how visual findings and review overlays appear during inspection'}
        </CardDescription>
      </CardHeader>

      <CardContent style={{ paddingTop: 16, gap: 16 }}>
        <View style={styles.switchesGroup}>
          <Switch
            checked={aiConfig.autoOverlayBoxes}
            onCheckedChange={(checked) =>
              updateAiConfig({ autoOverlayBoxes: checked })
            }
            label={
              vi
                ? 'Tự động hiển thị khung khoanh vùng lỗi'
                : 'Automatically show finding frames'
            }
            description={
              vi
                ? 'Hiển thị ngay khung đánh dấu vị trí nghi vấn trên ảnh sản phẩm sau khi quét'
                : 'Highlight detected regions directly on the product photo after analysis'
            }
          />

          <Switch
            checked={aiConfig.showConfidenceLabels}
            onCheckedChange={(checked) =>
              updateAiConfig({ showConfidenceLabels: checked })
            }
            label={
              vi ? 'Hiển thị mức độ tự tin (%)' : 'Show confidence percentage'
            }
            description={
              vi
                ? 'Kèm tỷ lệ phần trăm tham khảo bên cạnh tên từng loại lỗi nghi vấn'
                : 'Display reference certainty scores next to each suggested finding'
            }
          />
        </View>

        <Separator />

        <View style={styles.slidersGroup}>
          <Slider
            label={
              vi
                ? 'Mức lọc gợi ý mặc định'
                : 'Default suggestion sensitivity'
            }
            value={confidencePercent}
            min={50}
            max={95}
            step={1}
            valueSuffix="%"
            helperText={
              vi
                ? 'Chỉ hiển thị các vùng nghi vấn có độ chắc chắn từ mức này trở lên để tránh làm rối mắt kiểm định viên.'
                : 'Only highlight candidate findings at or above this certainty level.'
            }
            onValueChange={(pct) =>
              updateAiConfig({ confidenceThreshold: Number((pct / 100).toFixed(2)) })
            }
          />
        </View>
      </CardContent>
    </Card>
  );

  // =========================================================================
  // 3. OFFLINE FIELD WORK & SYNCHRONIZATION
  // =========================================================================
  const offlineSyncCard = (
    <Card variant="default" padding="none">
      <CardHeader
        bordered
        right={
          <Badge
            label={
              aiConfig.offlineMode
                ? t('nav.offline')
                : backendConnected
                  ? t('nav.backendLive')
                  : t('nav.online')
            }
            variant={aiConfig.offlineMode ? 'warning' : 'success'}
            dot
            icon={
              aiConfig.offlineMode ? (
                <WifiOff size={11} color={colors.status.warning.foreground} />
              ) : (
                <Cloud size={11} color={colors.status.success.foreground} />
              )
            }
          />
        }
      >
        <View style={styles.sectionTitleRow}>
          <CloudOff size={17} color={colors.foreground} />
          <CardTitle>{t('settings.section.sync')}</CardTitle>
        </View>
        <CardDescription>
          {vi
            ? 'Lưu tạm biên bản khi xuống khu vực xưởng mất sóng và gửi đồng bộ khi có mạng trở lại'
            : 'Keep working in low-signal plant zones and synchronize records when back online'}
        </CardDescription>
      </CardHeader>

      <CardContent style={{ paddingTop: 16, gap: 16 }}>
        <View
          style={[
            styles.offlineToggleBox,
            {
              backgroundColor: aiConfig.offlineMode
                ? colors.status.warning.background
                : colors.canvasSubtle,
              borderColor: aiConfig.offlineMode
                ? colors.status.warning.border
                : colors.border,
            },
          ]}
        >
          <Switch
            checked={aiConfig.offlineMode}
            onCheckedChange={handleToggleOfflineMode}
            label={vi ? 'Chế độ làm việc ngoại tuyến tại xưởng' : 'Shop-Floor Offline Mode'}
            description={
              vi
                ? 'Tạm hoãn gửi mạng; lưu an toàn biên bản đã ký trên máy cho tới khi bấm Đồng bộ'
                : 'Hold signed inspections on this device until you trigger synchronization'
            }
          />
        </View>

        <View style={styles.queueMetricsRow}>
          <View
            style={[
              styles.queueMetricTile,
              { backgroundColor: colors.canvasSubtle, borderColor: colors.border },
            ]}
          >
            <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
              {vi ? 'CHỜ GỬI' : 'PENDING'}
            </Text>
            <Text
              style={[
                TYPOGRAPHY.h2,
                {
                  color:
                    queueStats.pending > 0
                      ? colors.status.warning.foreground
                      : colors.foreground,
                  fontVariant: ['tabular-nums'],
                  marginTop: 4,
                },
              ]}
            >
              {queueStats.pending}
            </Text>
          </View>

          <View
            style={[
              styles.queueMetricTile,
              { backgroundColor: colors.canvasSubtle, borderColor: colors.border },
            ]}
          >
            <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
              {vi ? 'ĐÃ GỬI XONG' : 'SYNCED'}
            </Text>
            <Text
              style={[
                TYPOGRAPHY.h2,
                {
                  color: colors.status.success.foreground,
                  fontVariant: ['tabular-nums'],
                  marginTop: 4,
                },
              ]}
            >
              {queueStats.synced}
            </Text>
          </View>

          <View
            style={[
              styles.queueMetricTile,
              { backgroundColor: colors.canvasSubtle, borderColor: colors.border },
            ]}
          >
            <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
              {vi ? 'CẦN THỬ LẠI' : 'NEEDS RETRY'}
            </Text>
            <Text
              style={[
                TYPOGRAPHY.h2,
                {
                  color:
                    queueStats.failed > 0
                      ? colors.status.destructive.foreground
                      : colors.foreground,
                  fontVariant: ['tabular-nums'],
                  marginTop: 4,
                },
              ]}
            >
              {queueStats.failed}
            </Text>
          </View>
        </View>

        {isSyncing ? (
          <View
            style={[
              styles.syncProgressBox,
              {
                backgroundColor: colors.status.info.background,
                borderColor: colors.status.info.border,
              },
            ]}
          >
            <View style={styles.syncProgressHeader}>
              <Animated.View
                style={[
                  styles.syncPulseDot,
                  { backgroundColor: colors.status.info.solid, opacity: pulseAnim },
                ]}
              />
              <Text
                style={[
                  TYPOGRAPHY.caption,
                  { color: colors.status.info.foreground, fontWeight: '600', flex: 1 },
                ]}
              >
                {syncProgress?.currentCode
                  ? vi
                    ? `Đang gửi hồ sơ ${syncProgress.currentCode}...`
                    : `Uploading ${syncProgress.currentCode}...`
                  : vi
                    ? 'Đang đồng bộ dữ liệu...'
                    : 'Synchronizing records...'}
              </Text>
            </View>
            <Progress
              value={syncProgress ? syncProgress.current : 0}
              max={syncProgress ? Math.max(1, syncProgress.total) : 1}
              tone="info"
              size="md"
              showValue
              valueLabel={
                syncProgress ? `${syncProgress.current} / ${syncProgress.total}` : '...'
              }
            />
          </View>
        ) : null}

        <View style={styles.syncActionsRow}>
          <Button
            variant="default"
            size="md"
            loading={isSyncing}
            disabled={isSyncing || !queueStats.hasSyncable}
            leftIcon={<RefreshCw size={14} color={colors.primaryForeground} />}
            onPress={() => void handleSyncAll()}
            style={{ flex: 1 }}
          >
            {t('settings.syncNow')}
          </Button>
          <Button
            variant="outline"
            size="md"
            loading={pingingBackend}
            leftIcon={<Activity size={14} color={colors.foreground} />}
            onPress={() => void handlePingBackend()}
          >
            {t('settings.testBackend')}
          </Button>
          {queueStats.synced > 0 ? (
            <Button
              variant="ghost"
              size="md"
              disabled={isSyncing}
              leftIcon={<Trash2 size={14} color={colors.mutedForeground} />}
              onPress={handleClearSynced}
            >
              {vi ? 'Dọn lịch sử' : 'Clear'}
            </Button>
          ) : null}
        </View>

        {backendResult ? (
          <Alert
            variant={backendResult.ok ? 'success' : 'warning'}
            title={
              backendResult.ok
                ? t('settings.backendOnline', { latency: backendResult.latencyMs })
                : t('settings.backendOffline')
            }
            description={
              backendResult.ok
                ? vi
                  ? 'Hệ thống máy chủ nhà máy đang hoạt động bình thường và sẵn sàng nhận hồ sơ.'
                  : 'Workspace server is healthy and ready to receive inspection records.'
                : vi
                  ? 'Vui lòng kiểm tra kết nối Wi-Fi nội bộ hoặc bật chế độ ngoại tuyến để tiếp tục làm việc.'
                  : 'Check plant Wi-Fi connectivity or continue working in Offline Mode.'
            }
            onDismiss={() => setBackendResult(null)}
          />
        ) : null}

        <Separator />

        <View style={styles.queueListSection}>
          <View style={styles.queueListHeader}>
            <Text style={[TYPOGRAPHY.h4, { color: colors.foreground }]}>
              {vi ? 'Hồ sơ chờ đồng bộ trên thiết bị' : 'Queued Records on This Device'}
            </Text>
            <Text
              style={[
                TYPOGRAPHY.caption,
                { color: colors.mutedForeground, fontVariant: ['tabular-nums'] },
              ]}
            >
              {vi
                ? `${syncQueue.length} hồ sơ`
                : `${syncQueue.length} record${syncQueue.length === 1 ? '' : 's'}`}
            </Text>
          </View>

          {syncQueue.length === 0 ? (
            <EmptyState
              compact
              title={vi ? 'Tất cả hồ sơ đã đồng bộ' : 'All Records Synchronized'}
              description={
                vi
                  ? 'Không có biên bản hay cập nhật nào còn tồn đọng trên thiết bị này.'
                  : 'No pending inspections or updates remain on this device.'
              }
              icon={<CheckCircle2 size={18} color={colors.status.success.solid} />}
            />
          ) : (
            <View
              style={[
                styles.queueItemsBox,
                { borderColor: colors.border, backgroundColor: colors.card },
              ]}
            >
              {syncQueue.map((item, idx) => {
                const badgeMeta = getSyncBadgeMeta(item.status, lang);
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    onPress={() => router.push(`/inspection/${item.inspectionId}`)}
                    style={({ pressed }) => [
                      styles.queueItemRow,
                      {
                        backgroundColor: pressed ? colors.canvasSubtle : colors.card,
                        borderBottomWidth: idx === syncQueue.length - 1 ? 0 : 1,
                        borderBottomColor: colors.border,
                      },
                      Platform.OS === 'web' ? styles.webPointer : undefined,
                    ]}
                  >
                    <View style={styles.queueItemLeft}>
                      <View style={styles.queueCodeRow}>
                        <Text
                          style={[
                            TYPOGRAPHY.mono,
                            { color: colors.foreground, fontWeight: '700' },
                          ]}
                        >
                          {item.inspectionCode}
                        </Text>
                        <Badge
                          label={getSyncActionLabel(item.action, lang)}
                          variant="secondary"
                          size="sm"
                          rounded="md"
                        />
                      </View>
                      <View style={styles.queueTimeRow}>
                        <Clock size={11} color={colors.subtleForeground} />
                        <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
                          {formatShortTime(item.createdAt, lang)}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.queueItemRight}>
                      <Badge
                        label={badgeMeta.label}
                        variant={badgeMeta.variant}
                        size="sm"
                        dot
                      />
                      <ChevronRight size={14} color={colors.subtleForeground} />
                    </View>
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>
      </CardContent>
    </Card>
  );

  // Quick shortcut card for managers to reach operational administration cleanly
  const adminShortcutCard =
    activeUserRole !== 'qc_inspector' ? (
      <Card variant="subtle" padding="md">
        <View style={styles.shortcutRow}>
          <View style={styles.sectionTitleRow}>
            <Sliders size={16} color={colors.mutedForeground} />
            <View style={{ flex: 1 }}>
              <Text style={[TYPOGRAPHY.h4, { color: colors.foreground }]}>
                {vi ? 'Quản trị nghiệp vụ nhà máy' : 'Plant Operations Management'}
              </Text>
              <Text style={[TYPOGRAPHY.caption, { color: colors.mutedForeground, marginTop: 2 }]}>
                {vi
                  ? 'Quản lý danh mục nhà máy, quy trình SOP, lịch kiểm tra định kỳ và dữ liệu huấn luyện tại Trung tâm điều hành.'
                  : 'Manage sites, versioned SOP checklists, recurring schedules, and QA feedback datasets in Operations Center.'}
              </Text>
            </View>
          </View>
          <View style={styles.shortcutActions}>
            <Button
              variant="outline"
              size="sm"
              onPress={() => router.push('/enterprise')}
            >
              {vi ? 'Trung tâm điều hành' : 'Operations Center'}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onPress={() => router.push('/product')}
            >
              {vi ? 'Bảo trì & Chất lượng' : 'Maintenance & QA'}
            </Button>
          </View>
        </View>
      </Card>
    ) : null;

  return (
    <AppShell
      title={t('settings.title')}
      subtitle={t('settings.subtitle')}
      showHeaderBorder
    >
      {isDesktop ? (
        <View style={styles.desktopColumns}>
          <View style={styles.desktopColPrimary}>
            {profileAndDisplayCard}
            {adminShortcutCard}
          </View>
          <View style={styles.desktopColSecondary}>
            {offlineSyncCard}
            {inspectionPreferencesCard}
          </View>
        </View>
      ) : (
        <View style={styles.mobileStack}>
          {profileAndDisplayCard}
          {offlineSyncCard}
          {inspectionPreferencesCard}
          {adminShortcutCard}
        </View>
      )}
    </AppShell>
  );
}

const styles = StyleSheet.create({
  desktopColumns: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 20,
  },
  desktopColPrimary: {
    flex: 1.05,
    minWidth: 0,
    gap: 18,
  },
  desktopColSecondary: {
    flex: 0.95,
    minWidth: 0,
    gap: 18,
  },
  mobileStack: {
    gap: 16,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  profileSummaryBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 12,
    padding: 14,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  slidersGroup: {
    gap: 14,
  },
  switchesGroup: {
    gap: 14,
  },
  offlineToggleBox: {
    padding: 13,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  queueMetricsRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 10,
  },
  queueMetricTile: {
    flex: 1,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  syncProgressBox: {
    padding: 12,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    gap: 10,
  },
  syncProgressHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  syncPulseDot: {
    width: 8,
    height: 8,
    borderRadius: RADIUS.full,
  },
  syncActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexWrap: 'wrap',
  },
  queueListSection: {
    gap: 10,
  },
  queueListHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  queueItemsBox: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    overflow: 'hidden',
  },
  queueItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  queueItemLeft: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  queueCodeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 7,
  },
  queueTimeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  queueItemRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  fieldGroup: {
    gap: 8,
  },
  inlineLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  shortcutRow: {
    gap: 12,
  },
  shortcutActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  webPointer: {
    cursor: 'pointer',
  },
});
