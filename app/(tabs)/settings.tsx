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
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Cloud,
  CloudOff,
  Cpu,
  Database,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  Globe,
  HardDrive,
  KeyRound,
  Link2,
  Lock,
  Moon,
  RefreshCw,
  RotateCcw,
  Ruler,
  Server,
  Shield,
  Sparkles,
  Sun,
  Trash2,
  User,
  Wifi,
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
  Dialog,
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
import {
  buildYoloDatasetBundle,
  exportActiveLearningDataset,
  type ActiveLearningFormat,
} from '@/services/activeLearningExporter';
import {
  testAiEndpointConnection,
  type AiConnectionTestResult,
  type BackendHealthResult,
} from '@/services/aiInspectionEngine';
import { useInspectionStore } from '@/store/InspectionContext';
import { useTheme } from '@/theme/ThemeProvider';
import { RADIUS, TYPOGRAPHY, type SemanticTone, type ThemeMode } from '@/theme/tokens';
import type {
  AiProviderMode,
  AppLanguage,
  SyncQueueAction,
  SyncQueueStatus,
  UnitSystem,
} from '@/types/inspection';

const PROVIDER_DEFAULT_MODELS: Record<AiProviderMode, string> = {
  edge_local: 'InspectNet-YOLOv8s-Edge-v2.4',
  custom_yolo: 'YOLOv11-Ind-v2.4',
  gemini_vision: 'gemini-2.0-flash',
  openai_vision: 'gpt-4o',
};

const KNOWN_DEFAULT_MODELS = new Set<string>(Object.values(PROVIDER_DEFAULT_MODELS));

function formatShortTime(iso: string, lang: AppLanguage): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  if (lang === 'vi') {
    return `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')} ${hh}:${mm}`;
  }
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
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
      return { label: lang === 'vi' ? 'Thất bại' : 'Failed', variant: 'destructive' };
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

function formatKb(bytes: number): string {
  const kb = bytes / 1024;
  if (kb < 10) return `${kb.toFixed(1)} KB`;
  return `${Math.round(kb).toLocaleString()} KB`;
}

export default function SettingsScreen(): React.JSX.Element {
  const session = useSession();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const { mode, setMode, colors } = useTheme();
  const { lang, setLang, t } = useI18n();
  const {
    inspections,
    assets,
    checklists,
    plants,
    syncQueue,
    aiConfig,
    storageStats,
    backendConnected,
    permissions,
    isSyncing,
    syncProgress,
    updateAiConfig,
    checkBackendHealth,
    refreshStorageStats,
    appendAuditLog,
    syncOfflineQueue,
    clearSyncedQueue,
    resetDemoData,
    showToast,
  } = useInspectionStore();

  const isDesktop = width >= 1024;

  const [showApiKey, setShowApiKey] = useState(false);
  const [testingConnection, setTestingConnection] = useState(false);
  const [connectionResult, setConnectionResult] =
    useState<AiConnectionTestResult | null>(null);
  const [pingingBackend, setPingingBackend] = useState(false);
  const [backendResult, setBackendResult] = useState<BackendHealthResult | null>(null);
  const [exportingDataset, setExportingDataset] =
    useState<ActiveLearningFormat | null>(null);
  const [refreshingStorage, setRefreshingStorage] = useState(false);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  // Subtle animated pulse for active sync bar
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

  const yoloBundle = useMemo(
    () => buildYoloDatasetBundle(inspections),
    [inspections]
  );

  const classesUsedCount = useMemo(
    () =>
      Object.values(yoloBundle.stats.classCounts).filter((count) => count > 0)
        .length,
    [yoloBundle.stats.classCounts]
  );

  const nonZeroClasses = useMemo(
    () =>
      Object.entries(yoloBundle.stats.classCounts).filter(
        ([, count]) => count > 0
      ),
    [yoloBundle.stats.classCounts]
  );

  const providerOptions = useMemo<SelectOption<AiProviderMode>[]>(
    () => [
      {
        value: 'edge_local',
        label:
          lang === 'vi'
            ? 'Edge Local CV (Cục bộ / Ngoại tuyến)'
            : 'Edge Local CV (On-Device / Offline)',
        description:
          lang === 'vi'
            ? 'Quét Sobel + NMS độ trễ bằng 0. Hoạt động 100% ngoại tuyến, không cần API key.'
            : 'Zero-latency local Sobel + NMS edge scanner. 100% offline, no API key required.',
        badge: lang === 'vi' ? 'Ngoại tuyến' : 'Offline',
        icon: <Cpu size={15} color={colors.foreground} />,
      },
      {
        value: 'custom_yolo',
        label: 'Custom YOLO / FastAPI Server',
        description:
          lang === 'vi'
            ? 'Kết nối tới máy chủ YOLOv8 / YOLOv11 REST tự triển khai.'
            : 'Connect to your self-hosted YOLOv8 / YOLOv11 REST inference endpoint.',
        badge: 'REST',
        icon: <Server size={15} color={colors.foreground} />,
      },
      {
        value: 'gemini_vision',
        label: 'Google Gemini Vision',
        description:
          lang === 'vi'
            ? 'Phát hiện lỗi thị giác đa phương thức qua Google AI Studio API.'
            : 'Multimodal visual defect detection via Google AI Studio API.',
        badge: 'Cloud',
        icon: <Sparkles size={15} color={colors.foreground} />,
      },
      {
        value: 'openai_vision',
        label: 'OpenAI GPT-4o Vision',
        description:
          lang === 'vi'
            ? 'Kiểm định tọa độ lỗi công nghiệp qua OpenAI Vision API.'
            : 'Structured industrial bounding-box inspection via OpenAI Vision API.',
        badge: 'Cloud',
        icon: <Sparkles size={15} color={colors.foreground} />,
      },
    ],
    [colors.foreground, lang]
  );

  const plantOptions = useMemo<SelectOption<string>[]>(
    () => [
      {
        value: 'all',
        label:
          lang === 'vi'
            ? 'Tất cả nhà máy (Toàn hệ thống)'
            : 'All Plants (Global Fleet)',
        description:
          lang === 'vi'
            ? 'Tổng hợp chỉ số và biên bản trên toàn bộ nhà máy'
            : 'Aggregate analytics and records across all manufacturing sites',
        badge: 'ALL',
        icon: <Building2 size={15} color={colors.foreground} />,
      },
      ...plants.map((plant) => ({
        value: plant.id,
        label: plant.name,
        description:
          lang === 'vi'
            ? `${plant.location} · ${plant.activeLines} dây chuyền`
            : `${plant.location} · ${plant.activeLines} active lines`,
        badge: plant.code,
        icon: <Building2 size={15} color={colors.mutedForeground} />,
      })),
    ],
    [plants, colors.foreground, colors.mutedForeground, lang]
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

  const permissionChips = useMemo(
    () => [
      {
        key: 'create',
        label: lang === 'vi' ? 'Tạo kiểm tra' : 'Create Inspection',
        allowed: permissions.canCreateInspection,
      },
      {
        key: 'approve',
        label: lang === 'vi' ? 'Duyệt NCR' : 'Approve NCR',
        allowed: permissions.canApproveNcr,
      },
      {
        key: 'verify',
        label: lang === 'vi' ? 'Nghiệm thu & Đóng' : 'Verify & Close',
        allowed: permissions.canVerifyCloseNcr,
      },
      {
        key: 'configAi',
        label: lang === 'vi' ? 'Cấu hình AI' : 'Config AI',
        allowed: permissions.canConfigureAi,
      },
      {
        key: 'reset',
        label: lang === 'vi' ? 'Đặt lại dữ liệu' : 'Reset Data',
        allowed: permissions.canResetData,
      },
    ],
    [permissions, lang]
  );

  const storagePercent = Math.min(100, Math.max(0, storageStats.percentUsed));
  const storageTone: SemanticTone =
    storagePercent >= 85 ? 'destructive' : storagePercent >= 60 ? 'warning' : 'success';

  const handleProviderChange = (nextProvider: AiProviderMode) => {
    const currentModel = aiConfig.modelName.trim();
    const shouldSwapModel =
      !currentModel || KNOWN_DEFAULT_MODELS.has(currentModel);

    updateAiConfig({
      provider: nextProvider,
      ...(shouldSwapModel
        ? { modelName: PROVIDER_DEFAULT_MODELS[nextProvider] }
        : {}),
    });
    setConnectionResult(null);
  };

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

  const handleTestConnection = async () => {
    setTestingConnection(true);
    try {
      const result = await testAiEndpointConnection(aiConfig);
      setConnectionResult(result);
    } finally {
      setTestingConnection(false);
    }
  };

  const handleExportDataset = async (format: ActiveLearningFormat) => {
    setExportingDataset(format);
    try {
      const result = await exportActiveLearningDataset(inspections, format, aiConfig);
      if (result.ok) {
        appendAuditLog({
          action: 'dataset_exported',
          targetType: 'system',
          targetId: `settings-dataset-${format}`,
          targetCode: format === 'yolo' ? 'YOLO-TXT' : 'COCO-JSON',
          summary: `Exported ${format.toUpperCase()} Active Learning dataset (${result.exportedBoxes} confirmed boxes across ${result.exportedImages} images).`,
        });
      }
      showToast(
        result.ok
          ? lang === 'vi'
            ? `Đã xuất tập dữ liệu ${format.toUpperCase()}`
            : `${format.toUpperCase()} Dataset Exported`
          : lang === 'vi'
            ? 'Không thể xuất tập dữ liệu'
            : 'Dataset Export Failed',
        result.message,
        result.ok ? 'success' : 'warning'
      );
    } finally {
      setExportingDataset(null);
    }
  };

  const handleRefreshStorage = async () => {
    setRefreshingStorage(true);
    try {
      const stats = await refreshStorageStats();
      showToast(
        t('settings.section.storage'),
        `${formatKb(stats.usedBytes)} / ${formatKb(stats.budgetBytes)} (${stats.percentUsed.toFixed(1)}%)`,
        'info'
      );
    } finally {
      setRefreshingStorage(false);
    }
  };

  const handleToggleOfflineMode = (checked: boolean) => {
    updateAiConfig({ offlineMode: checked });
    showToast(
      checked
        ? lang === 'vi'
          ? 'Đã bật chế độ Ngoại tuyến'
          : 'Offline Field Mode Enabled'
        : lang === 'vi'
          ? 'Đã bật tự động đồng bộ'
          : 'Online Auto-Sync Active',
      checked
        ? lang === 'vi'
          ? 'Biên bản và cập nhật NCR mới sẽ được xếp hàng cục bộ chờ đồng bộ.'
          : 'New inspections and NCR updates will queue locally until synced.'
        : lang === 'vi'
          ? 'Biên bản kiểm định sẽ đồng bộ trực tiếp khi lưu.'
          : 'Inspections will synchronize directly when saved.',
      checked ? 'warning' : 'success'
    );
  };

  const handleSyncAll = async () => {
    const summary = await syncOfflineQueue();
    if (summary.syncedCount === 0 && summary.failedCount === 0) {
      showToast(
        lang === 'vi' ? 'Dữ liệu đã đồng bộ đầy đủ' : 'Already Up to Date',
        lang === 'vi'
          ? 'Không còn mục nào chờ trong hàng đợi ngoại tuyến.'
          : 'No pending items in the offline queue.',
        'info'
      );
      return;
    }
    if (summary.failedCount > 0 && summary.syncedCount === 0) {
      showToast(
        lang === 'vi' ? 'Đồng bộ trực tiếp thất bại' : 'Live Sync Failed',
        summary.message ?? 'Backend unreachable; items kept in queue.',
        'destructive'
      );
      return;
    }
    showToast(
      t('audit.sync_completed'),
      summary.message ??
        `Synced ${summary.syncedCount} record${summary.syncedCount === 1 ? '' : 's'}.`,
      'success'
    );
  };

  const handleClearSynced = () => {
    clearSyncedQueue();
    showToast(
      lang === 'vi' ? 'Đã dọn lịch sử đồng bộ' : 'Synced History Cleared',
      lang === 'vi'
        ? 'Các bản ghi đã tải lên thành công đã được xóa khỏi danh sách chờ.'
        : 'Completed upload entries were removed from the local sync queue.',
      'info'
    );
  };

  const handleResetTriggerPress = () => {
    if (!permissions.canResetData) {
      showToast(
        lang === 'vi' ? 'Yêu cầu quyền Giám đốc nhà máy' : 'Plant Manager Required',
        lang === 'vi'
          ? `Vai trò ${t(`roles.${aiConfig.activeRole}`)} không có quyền đặt lại dữ liệu mẫu. Hãy chuyển sang Giám đốc nhà máy.`
          : `Reset Demo Dataset is restricted for ${t(`roles.${aiConfig.activeRole}`)}. Switch Active RBAC Role to Plant Manager.`,
        'warning'
      );
      return;
    }
    setResetDialogOpen(true);
  };

  const handleConfirmReset = async () => {
    setResetting(true);
    try {
      await resetDemoData();
      setConnectionResult(null);
      setBackendResult(null);
      setResetDialogOpen(false);
    } finally {
      setResetting(false);
    }
  };

  const needsApiKey = aiConfig.provider !== 'edge_local';
  const needsEndpointUrl = aiConfig.provider === 'custom_yolo';

  const confidencePercent = Math.round(aiConfig.confidenceThreshold * 100);
  const iouPercent = Math.round(aiConfig.iouThreshold * 100);

  // =========================================================================
  // LIVE AI & SYNC BACKEND CARD (v2.0)
  // =========================================================================
  const liveBackendCard = (
    <Card variant="default" padding="none">
      <CardHeader
        bordered
        right={
          <Badge
            label={backendConnected ? t('nav.backendLive') : t('nav.backendOffline')}
            variant={backendConnected ? 'success' : 'secondary'}
            dot
          />
        }
      >
        <View style={styles.sectionTitleRow}>
          <Server size={17} color={colors.foreground} />
          <CardTitle>{t('settings.section.backend')}</CardTitle>
        </View>
        <CardDescription>
          {lang === 'vi'
            ? 'Kết nối máy chủ InspectAI cục bộ/mạng nội bộ để suy luận AI, đồng bộ & tạo CAPA trực tiếp'
            : 'Connect to the InspectAI local/LAN vision server for live inference, HTTP sync & CAPA'}
        </CardDescription>
      </CardHeader>

      <CardContent style={{ paddingTop: 16, gap: 14 }}>
        <Input
          label={t('settings.backendUrl')}
          value={aiConfig.backendUrl}
          onChangeText={(text) => updateAiConfig({ backendUrl: text })}
          placeholder="http://127.0.0.1:8000"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          leftIcon={<Link2 size={15} color={colors.mutedForeground} />}
          helperText="GET /api/v1/health · POST /api/v1/predict · POST /api/v1/inspections/sync"
        />

        <View
          style={[
            styles.offlineToggleBox,
            {
              backgroundColor: aiConfig.useLiveBackendSync
                ? colors.status.info.background
                : colors.canvasSubtle,
              borderColor: aiConfig.useLiveBackendSync
                ? colors.status.info.border
                : colors.border,
            },
          ]}
        >
          <Switch
            checked={aiConfig.useLiveBackendSync}
            onCheckedChange={(checked) =>
              updateAiConfig({ useLiveBackendSync: checked })
            }
            label={
              lang === 'vi'
                ? t('settings.useLiveBackendSync')
                : 'Enable Live Backend Sync'
            }
            description={
              lang === 'vi'
                ? 'Đẩy hàng đợi đồng bộ, truy vấn CAPA và xuất dataset qua máy chủ HTTP trực tiếp'
                : 'Route offline queue sync, 5-Why CAPA generation, and dataset exports to the live backend'
            }
          />
        </View>

        <View style={styles.connectionActionRow}>
          <Button
            variant="default"
            size="md"
            loading={pingingBackend}
            leftIcon={<Activity size={15} color={colors.primaryForeground} />}
            onPress={() => void handlePingBackend()}
          >
            {lang === 'vi' ? t('settings.testBackend') : 'Ping Live Backend'}
          </Button>
          <Text style={[TYPOGRAPHY.caption, { color: colors.mutedForeground, flex: 1 }]}>
            {lang === 'vi'
              ? 'Kiểm tra /api/v1/health, độ trễ và thống kê CSDL máy chủ.'
              : 'Probes /api/v1/health for latency, active CV model & DB telemetry.'}
          </Text>
        </View>

        {backendResult ? (
          <Alert
            variant={backendResult.ok ? 'success' : 'destructive'}
            title={
              backendResult.ok
                ? `${t('settings.backendOnline', { latency: backendResult.latencyMs })}${
                    backendResult.version ? ` · v${backendResult.version}` : ''
                  }`
                : `${t('settings.backendOffline')} (${backendResult.latencyMs}ms)`
            }
            description={backendResult.message}
            onDismiss={() => setBackendResult(null)}
          >
            {backendResult.ok && (backendResult.model || backendResult.dbStats) ? (
              <View style={styles.backendStatsPills}>
                {backendResult.model ? (
                  <Badge
                    label={`Model: ${backendResult.model}`}
                    variant="outline"
                    size="sm"
                    rounded="md"
                    textStyle={TYPOGRAPHY.mono}
                  />
                ) : null}
                {backendResult.dbStats ? (
                  <>
                    <Badge
                      label={`${backendResult.dbStats.inspections} ${lang === 'vi' ? 'biên bản' : 'inspections'}`}
                      variant="secondary"
                      size="sm"
                      rounded="md"
                    />
                    <Badge
                      label={`${backendResult.dbStats.confirmedDefects} ${lang === 'vi' ? 'lỗi xác nhận' : 'confirmed defects'}`}
                      variant="success"
                      size="sm"
                      rounded="md"
                    />
                    <Badge
                      label={`${backendResult.dbStats.auditLogs} ${lang === 'vi' ? 'nhật ký' : 'audit logs'}`}
                      variant="info"
                      size="sm"
                      rounded="md"
                    />
                  </>
                ) : null}
              </View>
            ) : null}
          </Alert>
        ) : null}
      </CardContent>
    </Card>
  );

  // =========================================================================
  // AI VISION ENGINE CONFIGURATION CARD
  // =========================================================================
  const aiEngineCard = (
    <Card variant="default" padding="none">
      <CardHeader
        bordered
        right={
          <Badge
            label={
              aiConfig.provider === 'edge_local'
                ? lang === 'vi'
                  ? 'Edge sẵn sàng'
                  : 'On-Device Ready'
                : aiConfig.offlineMode
                  ? lang === 'vi'
                    ? 'Dự phòng cục bộ'
                    : 'Offline Fallback'
                  : lang === 'vi'
                    ? 'API từ xa'
                    : 'Remote Provider'
            }
            variant={
              aiConfig.provider === 'edge_local'
                ? 'success'
                : aiConfig.offlineMode
                  ? 'warning'
                  : 'info'
            }
            dot
          />
        }
      >
        <View style={styles.sectionTitleRow}>
          <Cpu size={17} color={colors.foreground} />
          <CardTitle>{t('settings.section.ai')}</CardTitle>
        </View>
        <CardDescription>
          {lang === 'vi'
            ? 'Chọn suy luận cục bộ trên thiết bị hoặc kết nối API YOLO / Vision đám mây'
            : 'Select on-device edge inference or connect an external YOLO / Multimodal Vision API'}
        </CardDescription>
      </CardHeader>

      <CardContent style={{ paddingTop: 16, gap: 16 }}>
        <Select<AiProviderMode>
          label={lang === 'vi' ? 'Nhà cung cấp Thị giác AI' : 'Vision Inference Provider'}
          modalTitle={
            lang === 'vi' ? 'Chọn nhà cung cấp AI Vision' : 'Select AI Vision Provider'
          }
          value={aiConfig.provider}
          onValueChange={handleProviderChange}
          options={providerOptions}
          helperText={
            lang === 'vi'
              ? 'Tự động chuyển về Edge Local CV khi nhà cung cấp từ xa không phản hồi.'
              : 'Remote providers automatically fall back to Edge Local CV if unreachable.'
          }
        />

        <Input
          label={lang === 'vi' ? 'Tên mô hình (Model)' : 'Model Name'}
          value={aiConfig.modelName}
          onChangeText={(text) => updateAiConfig({ modelName: text })}
          placeholder="e.g., YOLOv11-Ind-v2.4, gemini-2.0-flash, gpt-4o"
          autoCapitalize="none"
          autoCorrect={false}
          leftIcon={<Sparkles size={15} color={colors.mutedForeground} />}
        />

        {needsEndpointUrl ? (
          <Input
            label={
              lang === 'vi'
                ? 'URL Endpoint suy luận YOLO'
                : 'Custom Inference Endpoint URL'
            }
            value={aiConfig.endpointUrl}
            onChangeText={(text) => updateAiConfig({ endpointUrl: text })}
            placeholder="http://localhost:8000/api/v1/predict"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            leftIcon={<Link2 size={15} color={colors.mutedForeground} />}
            helperText="Expects JSON POST { image_uri, confidence_threshold, iou_threshold, asset_type }."
          />
        ) : null}

        {needsApiKey ? (
          <Input
            label={
              aiConfig.provider === 'custom_yolo'
                ? 'Bearer Token (Optional)'
                : aiConfig.provider === 'gemini_vision'
                  ? 'Google AI Studio API Key'
                  : 'OpenAI API Key'
            }
            value={aiConfig.apiKey}
            onChangeText={(text) => updateAiConfig({ apiKey: text })}
            placeholder={
              aiConfig.provider === 'custom_yolo'
                ? 'Optional Bearer token for FastAPI auth'
                : 'Paste API key...'
            }
            secureTextEntry={!showApiKey}
            autoCapitalize="none"
            autoCorrect={false}
            leftIcon={<KeyRound size={15} color={colors.mutedForeground} />}
            rightElement={
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={showApiKey ? 'Hide API key' : 'Show API key'}
                onPress={() => setShowApiKey((prev) => !prev)}
                hitSlop={8}
                style={Platform.OS === 'web' ? styles.webPointer : undefined}
              >
                {showApiKey ? (
                  <EyeOff size={16} color={colors.mutedForeground} />
                ) : (
                  <Eye size={16} color={colors.mutedForeground} />
                )}
              </Pressable>
            }
            helperText={
              lang === 'vi'
                ? 'Chỉ lưu cục bộ trên thiết bị này.'
                : 'Stored locally on this device only.'
            }
          />
        ) : null}

        <Separator />

        <View style={styles.slidersGroup}>
          <Slider
            label={
              lang === 'vi'
                ? 'Ngưỡng tin cậy mặc định'
                : 'Default Confidence Threshold'
            }
            value={confidencePercent}
            min={50}
            max={95}
            step={1}
            valueSuffix="%"
            helperText={
              lang === 'vi'
                ? 'Độ chắc chắn tối thiểu để AI đánh dấu lỗi'
                : 'Minimum AI certainty to flag a defect'
            }
            onValueChange={(pct) =>
              updateAiConfig({ confidenceThreshold: Number((pct / 100).toFixed(2)) })
            }
          />

          <Slider
            label={lang === 'vi' ? 'Ngưỡng NMS IoU' : 'NMS IoU Threshold'}
            value={iouPercent}
            min={30}
            max={80}
            step={1}
            valueSuffix="%"
            helperText={
              lang === 'vi'
                ? 'Ngưỡng loại bỏ khung chồng lấn Non-Maximum Suppression'
                : 'Overlap cutoff for Non-Maximum Suppression'
            }
            onValueChange={(pct) =>
              updateAiConfig({ iouThreshold: Number((pct / 100).toFixed(2)) })
            }
          />
        </View>

        <Separator />

        <View style={styles.switchesGroup}>
          <Switch
            checked={aiConfig.autoOverlayBoxes}
            onCheckedChange={(checked) =>
              updateAiConfig({ autoOverlayBoxes: checked })
            }
            label={
              lang === 'vi'
                ? 'Tự động hiển thị khung lỗi'
                : 'Auto-display Bounding Boxes'
            }
            description={
              lang === 'vi'
                ? 'Tự động bật khung khoanh vùng lỗi theo mức độ trên ảnh mẫu'
                : 'Automatically enable severity bounding boxes on specimen frames'
            }
          />

          <Switch
            checked={aiConfig.showConfidenceLabels}
            onCheckedChange={(checked) =>
              updateAiConfig({ showConfidenceLabels: checked })
            }
            label={
              lang === 'vi' ? 'Hiển thị nhãn % độ tin cậy' : 'Show Confidence Labels'
            }
            description={
              lang === 'vi'
                ? 'Hiển thị phần trăm tin cậy AI trên từng nhãn khung lỗi'
                : 'Render per-defect AI percentage scores on bounding box tags'
            }
          />
        </View>

        <Separator />

        <View style={styles.connectionActionRow}>
          <Button
            variant="default"
            size="md"
            loading={testingConnection}
            leftIcon={<Wifi size={15} color={colors.primaryForeground} />}
            onPress={() => void handleTestConnection()}
          >
            {lang === 'vi' ? 'Kiểm tra kết nối AI' : 'Test AI Connection'}
          </Button>
          <Text style={[TYPOGRAPHY.caption, { color: colors.mutedForeground, flex: 1 }]}>
            {lang === 'vi'
              ? 'Đo độ trễ và xác minh trạng thái nhà cung cấp AI đang chọn.'
              : 'Probes endpoint health & latency using your active configuration.'}
          </Text>
        </View>

        {connectionResult ? (
          <Alert
            variant={connectionResult.ok ? 'success' : 'destructive'}
            title={
              connectionResult.ok
                ? `${lang === 'vi' ? 'Kết nối thành công' : 'Connection Verified'} · ${connectionResult.latencyMs} ms`
                : `${lang === 'vi' ? 'Kiểm tra thất bại' : 'Connection Check Failed'} · ${connectionResult.latencyMs} ms`
            }
            description={connectionResult.message}
            onDismiss={() => setConnectionResult(null)}
          />
        ) : null}
      </CardContent>
    </Card>
  );

  // =========================================================================
  // ACTIVE LEARNING DATASET CENTER CARD (v2.0)
  // =========================================================================
  const activeLearningCard = (
    <Card variant="default" padding="none">
      <CardHeader
        bordered
        right={
          <Badge
            label={`${yoloBundle.stats.exportedBoxes} ${lang === 'vi' ? 'mẫu chuẩn' : 'boxes'}`}
            variant="success"
            dot
          />
        }
      >
        <View style={styles.sectionTitleRow}>
          <Database size={17} color={colors.foreground} />
          <CardTitle>{t('settings.section.activeLearning')}</CardTitle>
        </View>
        <CardDescription>
          {lang === 'vi'
            ? 'Chuyển hóa lỗi đã xác nhận (HITL) thành tập huấn luyện YOLOv8/v11 & COCO 1.0 (loại trừ báo giả)'
            : 'Convert confirmed HITL bounding boxes into YOLOv8/v11 & COCO 1.0 retraining datasets (excluding rejected FP)'}
        </CardDescription>
      </CardHeader>

      <CardContent style={{ paddingTop: 16, gap: 14 }}>
        <View style={styles.alMetricsGrid}>
          <View
            style={[
              styles.alMetricTile,
              { backgroundColor: colors.canvasSubtle, borderColor: colors.border },
            ]}
          >
            <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
              {lang === 'vi' ? 'KHUNG XÁC NHẬN' : 'CONFIRMED BOXES'}
            </Text>
            <Text
              style={[
                TYPOGRAPHY.h2,
                {
                  color: colors.status.success.foreground,
                  fontVariant: ['tabular-nums'],
                  marginTop: 3,
                },
              ]}
            >
              {yoloBundle.stats.exportedBoxes}
            </Text>
          </View>

          <View
            style={[
              styles.alMetricTile,
              { backgroundColor: colors.canvasSubtle, borderColor: colors.border },
            ]}
          >
            <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
              {lang === 'vi' ? 'ẢNH XUẤT' : 'EXPORTED IMAGES'}
            </Text>
            <Text
              style={[
                TYPOGRAPHY.h2,
                {
                  color: colors.foreground,
                  fontVariant: ['tabular-nums'],
                  marginTop: 3,
                },
              ]}
            >
              {yoloBundle.stats.exportedImages}
            </Text>
          </View>

          <View
            style={[
              styles.alMetricTile,
              { backgroundColor: colors.canvasSubtle, borderColor: colors.border },
            ]}
          >
            <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
              {lang === 'vi' ? 'BÁO GIẢ ĐÃ LOẠI' : 'SKIPPED REJECTED'}
            </Text>
            <Text
              style={[
                TYPOGRAPHY.h2,
                {
                  color: colors.status.warning.foreground,
                  fontVariant: ['tabular-nums'],
                  marginTop: 3,
                },
              ]}
            >
              {yoloBundle.stats.skippedRejected}
            </Text>
          </View>

          <View
            style={[
              styles.alMetricTile,
              { backgroundColor: colors.canvasSubtle, borderColor: colors.border },
            ]}
          >
            <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
              {lang === 'vi' ? 'LỚP LỖI CÓ DỮ LIỆU' : 'CLASSES USED'}
            </Text>
            <Text
              style={[
                TYPOGRAPHY.h2,
                {
                  color: colors.foreground,
                  fontVariant: ['tabular-nums'],
                  marginTop: 3,
                },
              ]}
            >
              {`${classesUsedCount}/7`}
            </Text>
          </View>
        </View>

        {nonZeroClasses.length > 0 ? (
          <View style={styles.classChipsRow}>
            {nonZeroClasses.map(([cat, count]) => (
              <Badge
                key={cat}
                label={`${cat.replace(/_/g, ' ')} · ${count}`}
                variant="secondary"
                size="sm"
                rounded="md"
              />
            ))}
          </View>
        ) : null}

        <View style={styles.datasetButtonsRow}>
          <Button
            variant="default"
            size="md"
            loading={exportingDataset === 'yolo'}
            disabled={exportingDataset !== null}
            leftIcon={<Download size={14} color={colors.primaryForeground} />}
            onPress={() => void handleExportDataset('yolo')}
            style={{ flex: 1 }}
          >
            {lang === 'vi'
              ? 'Xuất YOLOv8/v11 (.txt + yaml)'
              : 'Export YOLOv8/v11 (.txt + yaml)'}
          </Button>
          <Button
            variant="outline"
            size="md"
            loading={exportingDataset === 'coco'}
            disabled={exportingDataset !== null}
            leftIcon={<FileCode2 size={14} color={colors.foreground} />}
            onPress={() => void handleExportDataset('coco')}
            style={{ flex: 1 }}
          >
            {lang === 'vi' ? 'Xuất COCO 1.0 (.json)' : 'Export COCO 1.0 (.json)'}
          </Button>
        </View>
      </CardContent>
    </Card>
  );

  // =========================================================================
  // APPEARANCE, LANGUAGE, RBAC & STORAGE CARD (v2.0)
  // =========================================================================
  const workspaceRbacStorageCard = (
    <Card variant="default" padding="none">
      <CardHeader
        bordered
        right={
          <RoleBadge
            role={aiConfig.activeRole}
            size="sm"
            labelOverride={t(`roles.${aiConfig.activeRole}`)}
          />
        }
      >
        <View style={styles.sectionTitleRow}>
          <Shield size={17} color={colors.foreground} />
          <CardTitle>{t('settings.section.rbac')}</CardTitle>
        </View>
        <CardDescription>
          {lang === 'vi'
            ? 'Giao diện Sáng/Tối, ngôn ngữ EN/VI, vai trò phân quyền RBAC & giám sát bộ nhớ'
            : 'Theme surface, bilingual UI, active RBAC persona, workspace defaults & local storage'}
        </CardDescription>
      </CardHeader>

      <CardContent style={{ paddingTop: 16, gap: 16 }}>
        {/* Theme Mode */}
        <View style={styles.fieldGroup}>
          <Text style={[TYPOGRAPHY.label, { color: colors.foreground }]}>
            {lang === 'vi' ? 'Chế độ giao diện' : 'Theme Mode'}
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

        {/* Language (English | Tiếng Việt) */}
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
              { value: 'en', label: 'English' },
              { value: 'vi', label: 'Tiếng Việt' },
            ]}
          />
        </View>

        <Separator />

        {/* Active RBAC Role + Live Permission Chips */}
        <View style={styles.fieldGroup}>
          <Text style={[TYPOGRAPHY.label, { color: colors.foreground }]}>
            {t('roles.activeRole')}
          </Text>
          <RoleBadge role={aiConfig.activeRole} labelOverride={t(`roles.${aiConfig.activeRole}`)} />
          <Text style={[TYPOGRAPHY.caption, { color: colors.mutedForeground }]}>
            {t(`roles.${aiConfig.activeRole}.desc`)}
          </Text>

          <View style={styles.permissionChipsRow}>
            {permissionChips.map((chip) => (
              <Badge
                key={chip.key}
                label={chip.label}
                variant={chip.allowed ? 'success' : 'secondary'}
                size="sm"
                rounded="md"
                icon={
                  chip.allowed ? (
                    <Check size={11} color={colors.status.success.foreground} />
                  ) : (
                    <Lock size={10} color={colors.mutedForeground} />
                  )
                }
              />
            ))}
          </View>
        </View>

        <Separator />

        <Select<string>
          label={lang === 'vi' ? 'Nhà máy mặc định' : 'Default Plant Site'}
          modalTitle={
            lang === 'vi' ? 'Chọn nhà máy mặc định' : 'Select Default Plant Site'
          }
          value={aiConfig.selectedPlantId}
          onValueChange={(plantId) => updateAiConfig({ selectedPlantId: plantId })}
          options={plantOptions}
        />

        <Input
          label={lang === 'vi' ? 'Tên Kỹ sư kiểm định' : 'Inspector Name'}
          value={aiConfig.inspectorName}
          onChangeText={(text) => updateAiConfig({ inspectorName: text })}
          placeholder="e.g., Eng. Minh Nguyen"
          leftIcon={<User size={15} color={colors.mutedForeground} />}
          helperText={
            lang === 'vi'
              ? 'Tự động điền sẵn trên các biên bản kiểm định mới.'
              : 'Auto-populated on newly created inspection certificates.'
          }
        />

        <View style={styles.fieldGroup}>
          <View style={styles.inlineLabelRow}>
            <Ruler size={14} color={colors.mutedForeground} />
            <Text style={[TYPOGRAPHY.label, { color: colors.foreground }]}>
              {lang === 'vi' ? 'Đơn vị đo lường' : 'Measurement Units'}
            </Text>
          </View>
          <SegmentedTabs<UnitSystem>
            value={aiConfig.unitSystem}
            onValueChange={(unitSystem) => updateAiConfig({ unitSystem })}
            fullWidth
            options={[
              { value: 'mm', label: 'Metric (mm)' },
              { value: 'in', label: 'Imperial (in)' },
            ]}
          />
        </View>

        <Separator />

        {/* Storage Usage Monitor */}
        <View
          style={[
            styles.storageBox,
            {
              backgroundColor: colors.canvasSubtle,
              borderColor: colors.border,
            },
          ]}
        >
          <View style={styles.storageHeaderRow}>
            <View style={styles.inlineLabelRow}>
              <HardDrive size={14} color={colors.foreground} />
              <Text style={[TYPOGRAPHY.label, { color: colors.foreground, fontWeight: '600' }]}>
                {t('settings.section.storage')}
              </Text>
            </View>

            <Button
              variant="outline"
              size="sm"
              loading={refreshingStorage}
              leftIcon={<RefreshCw size={12} color={colors.foreground} />}
              onPress={() => void handleRefreshStorage()}
            >
              {lang === 'vi' ? 'Làm mới' : 'Refresh'}
            </Button>
          </View>

          <Progress
            value={storagePercent}
            max={100}
            tone={storageTone}
            size="md"
            label={`${formatKb(storageStats.usedBytes)} / ${formatKb(storageStats.budgetBytes)}`}
            showValue
            valueLabel={`${storagePercent.toFixed(1)}%`}
          />

          <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
            {`${t('settings.storageUsed', { percent: storagePercent.toFixed(1) })} · ${storageStats.itemCount} AsyncStorage keys`}
          </Text>
        </View>
      </CardContent>
    </Card>
  );

  // =========================================================================
  // OFFLINE-FIRST FIELD MODE & SYNC QUEUE CENTER CARD
  // =========================================================================
  const offlineSyncCard = (
    <Card variant="default" padding="none">
      <CardHeader
        bordered
        right={
          <Badge
            label={aiConfig.offlineMode ? t('nav.offline') : t('nav.online')}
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
          {lang === 'vi'
            ? 'Xếp hàng biên bản tại xưởng khi không có Wi-Fi/LTE và đồng bộ theo lô'
            : 'Queue shop-floor inspections locally when plant Wi-Fi/LTE is unavailable'}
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
            label={lang === 'vi' ? 'Chế độ Hiện trường Ngoại tuyến' : 'Offline Field Mode'}
            description={
              lang === 'vi'
                ? 'Lưu biên bản & cập nhật NCR vào hàng đợi AsyncStorage cục bộ'
                : 'Store new inspections & NCR transitions in local AsyncStorage queue'
            }
          />
        </View>

        {/* Queue Metrics Row: Pending / Synced / Failed */}
        <View style={styles.queueMetricsRow}>
          <View
            style={[
              styles.queueMetricTile,
              {
                backgroundColor: colors.canvasSubtle,
                borderColor: colors.border,
              },
            ]}
          >
            <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
              {lang === 'vi' ? 'ĐANG CHỜ' : 'PENDING'}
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
              {
                backgroundColor: colors.canvasSubtle,
                borderColor: colors.border,
              },
            ]}
          >
            <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
              {lang === 'vi' ? 'ĐÃ ĐỒNG BỘ' : 'SYNCED'}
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
              {
                backgroundColor: colors.canvasSubtle,
                borderColor: colors.border,
              },
            ]}
          >
            <Text style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}>
              {lang === 'vi' ? 'THẤT BẠI' : 'FAILED'}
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

        {/* Animated Progress Bar while Syncing */}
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
                  {
                    backgroundColor: colors.status.info.solid,
                    opacity: pulseAnim,
                  },
                ]}
              />
              <Text
                style={[
                  TYPOGRAPHY.caption,
                  { color: colors.status.info.foreground, fontWeight: '600', flex: 1 },
                ]}
              >
                {syncProgress?.currentCode
                  ? lang === 'vi'
                    ? `Đang tải lên ${syncProgress.currentCode}...`
                    : `Uploading ${syncProgress.currentCode} to plant MES cloud...`
                  : lang === 'vi'
                    ? 'Đang đồng bộ hàng đợi...'
                    : 'Synchronizing queued records...'}
              </Text>
            </View>
            <Progress
              value={syncProgress ? syncProgress.current : 0}
              max={syncProgress ? Math.max(1, syncProgress.total) : 1}
              tone="info"
              size="md"
              showValue
              valueLabel={
                syncProgress
                  ? `${syncProgress.current} / ${syncProgress.total}`
                  : 'Syncing'
              }
            />
          </View>
        ) : null}

        {/* Batch Sync Actions */}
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
            {lang === 'vi' ? t('settings.syncNow') : 'Sync All Now'}
          </Button>
          <Button
            variant="outline"
            size="md"
            disabled={isSyncing || queueStats.synced === 0}
            leftIcon={<Trash2 size={14} color={colors.foreground} />}
            onPress={handleClearSynced}
          >
            {lang === 'vi' ? 'Dọn đã gửi' : 'Clear Synced'}
          </Button>
        </View>

        <Separator />

        {/* Sync Queue List */}
        <View style={styles.queueListSection}>
          <View style={styles.queueListHeader}>
            <Text style={[TYPOGRAPHY.h4, { color: colors.foreground }]}>
              {lang === 'vi' ? 'Danh sách hàng đợi cục bộ' : 'Local Sync Queue'}
            </Text>
            <Text
              style={[
                TYPOGRAPHY.caption,
                { color: colors.mutedForeground, fontVariant: ['tabular-nums'] },
              ]}
            >
              {lang === 'vi'
                ? `${syncQueue.length} mục`
                : `${syncQueue.length} item${syncQueue.length === 1 ? '' : 's'}`}
            </Text>
          </View>

          {syncQueue.length === 0 ? (
            <EmptyState
              compact
              title={lang === 'vi' ? 'Hàng đợi đã trống' : 'Sync Queue Clear'}
              description={
                lang === 'vi'
                  ? 'Tất cả biên bản kiểm định và cập nhật NCR đã được đồng bộ.'
                  : 'All field inspection records and NCR updates are synchronized.'
              }
              icon={<CheckCircle2 size={18} color={colors.status.success.solid} />}
            />
          ) : (
            <View
              style={[
                styles.queueItemsBox,
                {
                  borderColor: colors.border,
                  backgroundColor: colors.card,
                },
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
                        <Text
                          style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}
                        >
                          {formatShortTime(item.createdAt, lang)}
                        </Text>
                      </View>
                      {item.lastError ? (
                        <Text
                          style={[
                            TYPOGRAPHY.micro,
                            {
                              color: colors.status.destructive.foreground,
                              marginTop: 2,
                            },
                          ]}
                        >
                          {item.lastError}
                        </Text>
                      ) : null}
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

  // =========================================================================
  // DEMO DATA & RESET CARD (WITH RBAC GUARD: permissions.canResetData)
  // =========================================================================
  const resetCard = (
    <Card variant="default" padding="none">
      <CardHeader
        bordered
        right={
          !permissions.canResetData ? (
            <Badge
              label={
                lang === 'vi' ? 'Yêu cầu Giám đốc' : 'Plant Manager Required'
              }
              variant="warning"
              size="sm"
              icon={<Lock size={10} color={colors.status.warning.foreground} />}
            />
          ) : null
        }
      >
        <View style={styles.sectionTitleRow}>
          <RotateCcw size={17} color={colors.foreground} />
          <CardTitle>{t('settings.section.danger')}</CardTitle>
        </View>
        <CardDescription>
          {lang === 'vi'
            ? 'Khôi phục dữ liệu mẫu công nghiệp ban đầu (12 biên bản, 8 thiết bị, 4 SOP)'
            : 'Manage local AsyncStorage persistence or restore the baseline industrial dataset'}
        </CardDescription>
      </CardHeader>

      <CardContent style={{ paddingTop: 14, gap: 14 }}>
        <View
          style={[
            styles.datasetStatsStrip,
            {
              backgroundColor: colors.canvasSubtle,
              borderColor: colors.border,
            },
          ]}
        >
          <Text
            style={[
              TYPOGRAPHY.caption,
              { color: colors.mutedForeground, fontVariant: ['tabular-nums'] },
            ]}
          >
            {lang === 'vi'
              ? `${inspections.length} Biên bản · ${assets.length} Thiết bị · ${checklists.length} Quy trình SOP · ${plants.length} Nhà máy`
              : `${inspections.length} Inspections · ${assets.length} Industrial Assets · ${checklists.length} SOP Templates · ${plants.length} Plant Sites`}
          </Text>
        </View>

        <View style={styles.resetActionRow}>
          <View style={{ flex: 1, minWidth: 180 }}>
            <Text style={[TYPOGRAPHY.label, { color: colors.foreground }]}>
              {lang === 'vi'
                ? 'Khôi phục tập dữ liệu mẫu gốc'
                : 'Restore Baseline Seed Dataset'}
            </Text>
            <Text
              style={[
                TYPOGRAPHY.caption,
                { color: colors.mutedForeground, marginTop: 2 },
              ]}
            >
              {lang === 'vi'
                ? 'Xóa các biên bản mới, cập nhật NCR và cấu hình AI tùy chỉnh về mặc định ban đầu.'
                : 'Clears custom inspections, NCR updates, and AI config overrides back to factory demo defaults.'}
            </Text>
          </View>

          <Button
            variant="outline"
            size="md"
            leftIcon={
              permissions.canResetData ? (
                <RotateCcw size={14} color={colors.status.destructive.foreground} />
              ) : (
                <Lock size={14} color={colors.mutedForeground} />
              )
            }
            style={
              permissions.canResetData
                ? {
                    borderColor: colors.status.destructive.border,
                    backgroundColor: colors.status.destructive.background,
                  }
                : {
                    borderColor: colors.border,
                    opacity: 0.78,
                  }
            }
            textStyle={{
              color: permissions.canResetData
                ? colors.status.destructive.foreground
                : colors.mutedForeground,
            }}
            onPress={handleResetTriggerPress}
          >
            {lang === 'vi' ? t('settings.resetDemo') : 'Reset Demo Dataset'}
          </Button>
        </View>
      </CardContent>
    </Card>
  );

  return (
    <AppShell
      title={t('settings.title')}
      subtitle={t('settings.subtitle')}
      showHeaderBorder
    >
      {isDesktop ? (
        <View style={styles.desktopColumns}>
          <View style={styles.desktopColPrimary}>
            {liveBackendCard}
            {aiEngineCard}
            {activeLearningCard}
          </View>
          <View style={styles.desktopColSecondary}>
            {workspaceRbacStorageCard}
            {offlineSyncCard}
            {!session?.user && resetCard}
          </View>
        </View>
      ) : (
        <View style={styles.mobileStack}>
          {liveBackendCard}
          {aiEngineCard}
          {offlineSyncCard}
          {activeLearningCard}
          {workspaceRbacStorageCard}
          {!session?.user && resetCard}
        </View>
      )}

      {/* Confirmation Dialog for Resetting Demo Dataset */}
      <Dialog
        open={resetDialogOpen}
        onOpenChange={(open) => {
          if (!resetting) setResetDialogOpen(open);
        }}
        title={
          lang === 'vi' ? 'Khôi phục dữ liệu mẫu?' : 'Reset Demo Dataset?'
        }
        description={
          lang === 'vi'
            ? 'Thao tác này sẽ xóa toàn bộ biên bản tùy chỉnh, nhật ký kiểm toán, cập nhật NCR và cấu hình AI cục bộ để khôi phục 12 biên bản, 8 thiết bị và 4 quy trình SOP mặc định.'
            : 'This will erase locally saved inspections, defect reviews, NCR status updates, audit logs, and custom AI settings, restoring the original 12 inspections, 8 assets, and 4 SOP templates.'
        }
        footer={
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={resetting}
              onPress={() => setResetDialogOpen(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              size="sm"
              loading={resetting}
              leftIcon={<RotateCcw size={13} color={colors.destructiveForeground} />}
              onPress={() => void handleConfirmReset()}
            >
              {lang === 'vi' ? 'Xác nhận khôi phục' : 'Reset Dataset'}
            </Button>
          </>
        }
      >
        <Alert
          variant="warning"
          title={
            lang === 'vi'
              ? 'Dữ liệu cục bộ sẽ bị ghi đè'
              : 'Local changes will be overwritten'
          }
          description={
            lang === 'vi'
              ? 'Các biên bản chưa đồng bộ trong Hàng đợi Ngoại tuyến sẽ được thay thế bằng dữ liệu mẫu mặc định.'
              : 'Any unsynced inspections currently in your Offline Queue will be replaced by the default demo seed records.'
          }
        />
      </Dialog>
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
    flex: 1.1,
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
  slidersGroup: {
    gap: 16,
  },
  switchesGroup: {
    gap: 14,
  },
  connectionActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 12,
  },
  backendStatsPills: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },

  // Active Learning Dataset Center
  alMetricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  alMetricTile: {
    flexGrow: 1,
    flexBasis: '44%',
    minWidth: 120,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  classChipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  datasetButtonsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
  },

  // Offline Sync Center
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

  // Workspace, RBAC & Storage
  fieldGroup: {
    gap: 8,
  },
  inlineLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  permissionChipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  storageBox: {
    padding: 13,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    gap: 10,
  },
  storageHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },

  // Reset Card
  datasetStatsStrip: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  resetActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 14,
  },
  webPointer: {
    cursor: 'pointer',
  },
});
