import { SessionProvider, useSession } from '@/store/SessionContext';
import { WorkspaceProvider, useWorkspace } from '@/store/WorkspaceContext';
import { SessionGate } from '@/components/SessionGate';
import { Button } from '@/components/ui';
import '../global.css';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import {
  ClipboardCheck,
  Cpu,
  Download,
  FileCheck2,
  History,
  Languages,
  Layers,
  LayoutDashboard,
  Moon,
  RefreshCw,
  ScanSearch,
  Settings,
  Sun,
} from 'lucide-react-native';
import {
  CommandPalette,
  type CommandItem,
  ErrorBoundary,
  ToastBanner,
} from '@/components/ui';
import { I18nProvider, useI18n } from '@/i18n/I18nProvider';
import { exportActiveLearningDataset } from '@/services/activeLearningExporter';
import {
  InspectionProvider,
  useInspectionAnalytics,
  useInspectionStore,
} from '@/store/InspectionContext';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';

const CMD_PALETTE_EVENT = 'inspectai:open-cmd';

interface InspectAiGlobalBus {
  __inspectaiOpenCmdListeners?: Set<() => void>;
}

function getGlobalBus(): InspectAiGlobalBus {
  return globalThis as unknown as InspectAiGlobalBus;
}

export function openCommandPalette(): void {
  const bus = getGlobalBus();
  if (bus.__inspectaiOpenCmdListeners) {
    bus.__inspectaiOpenCmdListeners.forEach((fn) => fn());
  }
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.dispatchEvent(new Event(CMD_PALETTE_EVENT));
  }
}

function RootNavigator(): React.JSX.Element {
  const router = useRouter();
  const session = useSession()!;
  const workspace = useWorkspace();
  const { isDark, colors, toggleTheme } = useTheme();
  const { lang, setLang, t } = useI18n();
  const {
    inspections,
    assets,
    checklists,
    aiConfig,
    permissions,
    toast,
    dismissToast,
    showToast,
    updateAiConfig,
    appendAuditLog,
  } = useInspectionStore();
  const analytics = useInspectionAnalytics();
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const narrowTopBar = screenWidth < 380;
  const [cmdOpen, setCmdOpen] = useState(false);

  const topOffset = Platform.OS === 'web' ? 18 : Math.max(insets.top + 10, 18);

  const openPalette = useCallback(() => {
    setCmdOpen(true);
  }, []);

  // Subscribe to cross-platform global Command Palette open requests
  useEffect(() => {
    const bus = getGlobalBus();
    if (!bus.__inspectaiOpenCmdListeners) {
      bus.__inspectaiOpenCmdListeners = new Set();
    }
    bus.__inspectaiOpenCmdListeners.add(openPalette);

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const handleCustomOpen = () => setCmdOpen(true);
      window.addEventListener(CMD_PALETTE_EVENT, handleCustomOpen);
      return () => {
        bus.__inspectaiOpenCmdListeners?.delete(openPalette);
        window.removeEventListener(CMD_PALETTE_EVENT, handleCustomOpen);
      };
    }

    return () => {
      bus.__inspectaiOpenCmdListeners?.delete(openPalette);
    };
  }, [openPalette]);

  // Global Web Ctrl+K / Cmd+K shortcut listener
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') {
      return undefined;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCmdOpen((prev) => !prev);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleToggleLanguage = useCallback(() => {
    const nextLang = lang === 'en' ? 'vi' : 'en';
    setLang(nextLang);
    updateAiConfig({ language: nextLang });
    showToast(
      nextLang === 'vi' ? 'Đã chuyển sang Tiếng Việt' : 'Switched to English',
      nextLang === 'vi'
        ? 'Giao diện InspectAI đã cập nhật sang ngôn ngữ Tiếng Việt.'
        : 'InspectAI interface updated to English.',
      'info'
    );
  }, [lang, setLang, updateAiConfig, showToast]);

  const handleExportYolo = useCallback(() => {
    if (!permissions.canExportDataset) {
      showToast(
        lang === 'vi' ? 'Không đủ quyền truy cập' : 'Permission Restricted',
        t('roles.permissionDenied', {
          role: t(`roles.${aiConfig.activeRole}`),
        }),
        'warning'
      );
      return;
    }

    void exportActiveLearningDataset(inspections, 'yolo', aiConfig).then(
      (res) => {
        if (res.ok) {
          appendAuditLog({
            action: 'dataset_exported',
            targetType: 'system',
            targetId: 'dataset-yolo',
            targetCode: 'YOLO-V11',
            summary: `Exported ${res.exportedBoxes} confirmed boxes across ${res.exportedImages} inspections (YOLO format).`,
          });
          showToast(
            lang === 'vi' ? 'Đã xuất tập dữ liệu YOLO' : 'YOLO Dataset Exported',
            res.message,
            'success'
          );
        } else {
          showToast(
            lang === 'vi' ? 'Xuất dữ liệu thất bại' : 'Export Failed',
            res.message,
            'destructive'
          );
        }
      }
    );
  }, [
    permissions.canExportDataset,
    lang,
    t,
    aiConfig,
    inspections,
    appendAuditLog,
    showToast,
  ]);

  const commandItems = useMemo<CommandItem[]>(() => {
    const quickActionsGroup = t('command.group.actions');
    const navGroup = t('command.group.navigation');
    const inspectionsGroup = t('command.group.inspections');
    const assetsGroup = t('command.group.assets');
    const checklistsGroup = t('reports.tab.checklists');

    const quickActions: CommandItem[] = [
      {
        id: 'action-new-inspection',
        title: t('dashboard.quickInspect'),
        subtitle: t('inspect.subtitle'),
        group: quickActionsGroup,
        shortcut: 'N',
        keywords: ['new', 'scan', 'camera', 'ai', 'kiem tra'],
        icon: <ScanSearch size={15} color={colors.foreground} />,
        onSelect: () => router.push('/inspect'),
      },
      {
        id: 'action-batch-aql',
        title: t('dashboard.quickBatch'),
        subtitle: t('batch.title'),
        group: quickActionsGroup,
        badge: 'AQL',
        keywords: ['batch', 'lot', 'aql', 'iso 2859', 'lo'],
        icon: <Layers size={15} color={colors.foreground} />,
        onSelect: () =>
          router.push({ pathname: '/inspect', params: { mode: 'batch' } }),
      },
      {
        id: 'action-toggle-theme',
        title: t('command.action.toggleTheme'),
        subtitle: isDark ? t('common.themeLight') : t('common.themeDark'),
        group: quickActionsGroup,
        badge: isDark ? 'Light' : 'Dark',
        keywords: ['theme', 'dark', 'light', 'zinc', 'giao dien'],
        icon: isDark ? (
          <Sun size={15} color={colors.foreground} />
        ) : (
          <Moon size={15} color={colors.foreground} />
        ),
        onSelect: toggleTheme,
      },
      {
        id: 'action-toggle-lang',
        title: t('command.action.toggleLanguage'),
        subtitle: lang === 'en' ? 'Switch to Tiếng Việt (VI)' : 'Chuyển sang English (EN)',
        group: quickActionsGroup,
        badge: lang === 'en' ? 'VI' : 'EN',
        keywords: ['language', 'vietnamese', 'english', 'vi', 'en', 'ngon ngu'],
        icon: <Languages size={15} color={colors.foreground} />,
        onSelect: handleToggleLanguage,
      },
      {
        id: 'action-sync-queue',
        title: t('command.action.runSync'),
        subtitle: t('settings.section.sync'),
        group: quickActionsGroup,
        badge:
          analytics.pendingSyncCount > 0
            ? `${analytics.pendingSyncCount} queued`
            : 'Synced',
        keywords: ['sync', 'offline', 'queue', 'dong bo'],
        icon: <RefreshCw size={15} color={colors.foreground} />,
        onSelect: () => router.push('/settings'),
      },
      {
        id: 'action-export-yolo',
        title: t('command.action.exportYolo'),
        subtitle: t('settings.section.activeLearning'),
        group: quickActionsGroup,
        badge: 'YOLOv11',
        keywords: ['yolo', 'dataset', 'export', 'training', 'active learning'],
        icon: <Download size={15} color={colors.foreground} />,
        onSelect: handleExportYolo,
      },
    ];

    const navItems: CommandItem[] = [
      {
        id: 'nav-dashboard',
        title: t('nav.dashboard'),
        subtitle: t('dashboard.title'),
        group: navGroup,
        keywords: ['home', 'overview', 'kpi', 'tong quan'],
        icon: <LayoutDashboard size={15} color={colors.mutedForeground} />,
        onSelect: () => router.navigate('/'),
      },
      {
        id: 'nav-reports',
        title: t('nav.reports'),
        subtitle: t('reports.title'),
        group: navGroup,
        badge: analytics.openNcrCount > 0 ? `${analytics.openNcrCount} NCR` : undefined,
        keywords: ['reports', 'ncr', 'ledger', 'bao cao'],
        icon: <ClipboardCheck size={15} color={colors.mutedForeground} />,
        onSelect: () => router.navigate('/inspections'),
      },
      {
        id: 'nav-audit',
        title: t('reports.tab.audit'),
        subtitle: t('reports.audit.title'),
        group: navGroup,
        keywords: ['audit', 'trail', 'log', 'nhat ky'],
        icon: <History size={15} color={colors.mutedForeground} />,
        onSelect: () =>
          router.push({ pathname: '/inspections', params: { tab: 'audit' } }),
      },
      {
        id: 'nav-assets',
        title: t('nav.assets'),
        subtitle: t('assets.title'),
        group: navGroup,
        keywords: ['assets', 'fleet', 'qr', 'thiet bi'],
        icon: <Cpu size={15} color={colors.mutedForeground} />,
        onSelect: () => router.navigate('/assets'),
      },
      {
        id: 'nav-settings',
        title: t('nav.settings'),
        subtitle: t('settings.title'),
        group: navGroup,
        keywords: ['settings', 'backend', 'ai', 'rbac', 'cai dat'],
        icon: <Settings size={15} color={colors.mutedForeground} />,
        onSelect: () => router.navigate('/settings'),
      },
    ];

    const inspectionItems: CommandItem[] = inspections.map((rec) => ({
      id: `insp-${rec.id}`,
      title: `${rec.code} · ${rec.assetName}`,
      subtitle: `${rec.plantName} · ${rec.lineName} · ${rec.inspectorName}`,
      group: inspectionsGroup,
      badge: rec.status.toUpperCase(),
      keywords: [
        rec.code,
        rec.assetCode,
        rec.assetName,
        rec.plantName,
        rec.status,
        rec.ncrStatus ?? '',
        rec.checklistName,
      ],
      icon: <FileCheck2 size={15} color={colors.mutedForeground} />,
      onSelect: () => router.push(`/inspection/${rec.id}`),
    }));

    const assetItems: CommandItem[] = assets.map((asset) => ({
      id: `asset-${asset.id}`,
      title: `${asset.code} · ${asset.name}`,
      subtitle: `${asset.type} · ${asset.manufacturer} · ${asset.lineName}`,
      group: assetsGroup,
      badge: `${asset.healthScore}%`,
      keywords: [
        asset.code,
        asset.serialNumber,
        asset.manufacturer,
        asset.type,
        asset.status,
        `inspectai://asset/${asset.code}`,
      ],
      icon: <Cpu size={15} color={colors.mutedForeground} />,
      onSelect: () => router.push(`/asset/${asset.id}`),
    }));

    const checklistItems: CommandItem[] = checklists.map((chk) => ({
      id: `chk-${chk.id}`,
      title: chk.name,
      subtitle: `${chk.standard} · ${chk.items.length} checks`,
      group: checklistsGroup,
      badge: chk.category,
      keywords: [chk.name, chk.standard, chk.category, 'sop', 'checklist'],
      icon: <ClipboardCheck size={15} color={colors.mutedForeground} />,
      onSelect: () =>
        router.push({
          pathname: '/inspect',
          params: { checklistId: chk.id },
        }),
    }));

    return [
      ...quickActions,
      ...navItems,
      ...inspectionItems,
      ...assetItems,
      ...checklistItems,
    ];
  }, [
    t,
    colors.foreground,
    colors.mutedForeground,
    isDark,
    lang,
    toggleTheme,
    handleToggleLanguage,
    handleExportYolo,
    analytics.pendingSyncCount,
    analytics.openNcrCount,
    inspections,
    assets,
    checklists,
    router,
  ]);

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <StatusBar style={isDark ? 'light' : 'dark'} />

      <View style={{ paddingHorizontal: narrowTopBar ? 10 : 16, paddingTop: Platform.OS === 'web' ? 8 : insets.top + 4, paddingBottom: 8, flexDirection: 'row', gap: narrowTopBar ? 6 : 8, alignItems: 'center', borderBottomWidth: 1, borderColor: colors.border }}>
        <Button testID="open-workspace" size="sm" variant="outline" onPress={() => router.push('/workspace')}>{narrowTopBar ? (lang === 'vi' ? 'Nhiệm vụ' : 'Workspace') : (lang === 'vi' ? 'Nhiệm vụ & quản lý' : 'Tasks & management')}{workspace.snapshot?.notifications.some((n) => !n.readAt) ? ' •' : ''}</Button>
        <Text numberOfLines={1} style={{ color: colors.mutedForeground, flex: 1, minWidth: 0, fontSize: narrowTopBar ? 12 : 14 }}>{session.user?.name}</Text>
        <Button size="sm" variant="ghost" style={{ flexShrink: 0 }} onPress={() => void session.logout().catch(() => {})}>{lang === 'vi' ? 'Đăng xuất' : 'Sign out'}</Button>
      </View>
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
          animation: Platform.OS === 'web' ? 'none' : 'default',
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="enterprise" options={{ headerShown: false }} />
        <Stack.Screen name="workspace" options={{ headerShown: false }} />
        <Stack.Screen name="product" options={{ headerShown: false }} />
        <Stack.Screen name="trained-inspection" options={{ headerShown: false }} />
        <Stack.Screen name="inspection/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="asset/[id]" options={{ headerShown: false }} />
      </Stack>

      <CommandPalette
        open={cmdOpen}
        onOpenChange={setCmdOpen}
        items={commandItems}
        placeholder={t('command.placeholder')}
        emptyText={t('command.empty')}
      />

      <ToastBanner
        visible={Boolean(toast)}
        title={toast?.title ?? ''}
        description={toast?.description}
        variant={toast?.variant ?? 'default'}
        onDismiss={dismissToast}
        topOffset={topOffset}
      />
    </View>
  );
}

function AuthenticatedWorkspace() {
  const session = useSession()!;
  return <InspectionProvider key={`${session.base}:${session.user?.id}`}><WorkspaceProvider><RootNavigator /></WorkspaceProvider></InspectionProvider>;
}

export default function RootLayout(): React.JSX.Element {
  return (
    <ErrorBoundary>
      <SafeAreaProvider>
        <ThemeProvider initialMode="light">
          <I18nProvider initialLang="en">
            <SessionProvider>
              <SessionGate>
                <AuthenticatedWorkspace />
              </SessionGate>
            </SessionProvider>
          </I18nProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </ErrorBoundary>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    minHeight: 0,
    width: '100%',
  },
});
