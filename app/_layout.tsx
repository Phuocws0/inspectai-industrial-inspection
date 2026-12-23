import { SessionProvider, useSession } from '@/store/SessionContext';
import { WorkspaceProvider, useWorkspace } from '@/store/WorkspaceContext';
import { SessionGate } from '@/components/SessionGate';
import { EnterpriseSidebar } from '@/components/layout/EnterpriseSidebar';
import { Badge, Button } from '@/components/ui';
import '../global.css';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Stack, usePathname, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import {
  Building2,
  ClipboardCheck,
  ClipboardList,
  Cpu,
  Download,
  FileCheck2,
  History,
  Languages,
  Layers,
  LayoutDashboard,
  Moon,
  RefreshCw,
  ScanEye,
  Settings,
  ShieldCheck,
  Sun,
  Wrench,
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

function resolveSectionLabel(pathname: string, vi: boolean): string {
  if (pathname.startsWith('/trained-inspection')) return vi ? 'Kiểm định AI thực tế' : 'AI Visual Inspection';
  if (pathname.startsWith('/workspace')) return vi ? 'Nhiệm vụ & Phê duyệt' : 'Tasks & Approvals';
  if (pathname.startsWith('/product')) return vi ? 'Bảo trì & Vòng lặp AI' : 'Maintenance & CAPA';
  if (pathname.startsWith('/enterprise')) return vi ? 'Trung tâm điều hành' : 'Operations Center';
  if (pathname.startsWith('/inspections') || pathname.startsWith('/inspection/')) return vi ? 'Sổ cái chứng nhận' : 'Compliance Ledger';
  if (pathname.startsWith('/assets') || pathname.startsWith('/asset/')) return vi ? 'Danh mục thiết bị' : 'Asset Registry';
  if (pathname.startsWith('/inspect')) return vi ? 'Phòng mẫu & Lô AQL' : 'Specimen & AQL Lab';
  if (pathname.startsWith('/settings')) return vi ? 'Cấu hình hệ thống' : 'System Settings';
  return vi ? 'Tổng quan vận hành' : 'Operations Overview';
}

function RootNavigator(): React.JSX.Element {
  const router = useRouter();
  const pathname = usePathname() || '/';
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
  const isDesktopShell = screenWidth >= 900;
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
        subtitle: lang === 'vi' ? 'YOLO11 WBF3, PatchCore & kiểm tra lắp ráp' : 'YOLO11 WBF3, PatchCore & assembly verification',
        group: quickActionsGroup,
        shortcut: 'N',
        keywords: ['new', 'scan', 'camera', 'ai', 'patchcore', 'yolo', 'kiem tra'],
        icon: <ScanEye size={15} color={colors.foreground} />,
        onSelect: () => router.push('/trained-inspection'),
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
        id: 'nav-trained-ai',
        title: lang === 'vi' ? 'Kiểm định AI thực tế' : 'AI Visual Inspection',
        subtitle: 'YOLO11 WBF3 · PatchCore',
        group: navGroup,
        keywords: ['trained', 'yolo', 'patchcore', 'surface', 'connector'],
        icon: <ScanEye size={15} color={colors.mutedForeground} />,
        onSelect: () => router.navigate('/trained-inspection'),
      },
      {
        id: 'nav-workspace',
        title: lang === 'vi' ? 'Nhiệm vụ & Phê duyệt' : 'Tasks & Approvals',
        subtitle: lang === 'vi' ? 'Giao việc, duyệt hồ sơ & quản lý nhân sự' : 'Assignments, approvals & equipment registry',
        group: navGroup,
        keywords: ['tasks', 'workspace', 'approvals', 'nhiem vu'],
        icon: <ClipboardList size={15} color={colors.mutedForeground} />,
        onSelect: () => router.navigate('/workspace'),
      },
      {
        id: 'nav-product',
        title: lang === 'vi' ? 'Bảo trì & Vòng lặp AI' : 'Maintenance & CAPA',
        subtitle: lang === 'vi' ? 'Lệnh sửa chữa, tái kiểm định & phản hồi AI' : 'Work orders, reinspection & AI analytics',
        group: navGroup,
        keywords: ['maintenance', 'repair', 'capa', 'feedback', 'bao tri'],
        icon: <Wrench size={15} color={colors.mutedForeground} />,
        onSelect: () => router.navigate('/product'),
      },
      {
        id: 'nav-enterprise',
        title: lang === 'vi' ? 'Trung tâm điều hành' : 'Operations Center',
        subtitle: lang === 'vi' ? 'Nhà máy, SOP phiên bản & lịch định kỳ' : 'Sites, versioned SOPs & recurring schedules',
        group: navGroup,
        keywords: ['enterprise', 'operations', 'sop', 'sites', 'schedules'],
        icon: <Building2 size={15} color={colors.mutedForeground} />,
        onSelect: () => router.navigate('/enterprise'),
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

  const vi = lang === 'vi';
  const unreadDot = workspace.snapshot?.notifications.some((n) => !n.readAt) ? ' •' : '';
  const roleShort =
    session.user?.role === 'plant_manager'
      ? vi ? 'Quản lý' : 'Plant Manager'
      : session.user?.role === 'qa_lead'
        ? vi ? 'Trưởng QA' : 'QA Lead'
        : vi ? 'QC' : 'QC Inspector';

  return (
    <View style={[styles.root, { backgroundColor: colors.background, flexDirection: isDesktopShell ? 'row' : 'column' }]}>
      <StatusBar style={isDark ? 'light' : 'dark'} />

      {isDesktopShell ? (
        <EnterpriseSidebar onOpenCommandPalette={openPalette} />
      ) : null}

      <View style={styles.mainColumn}>
        <View
          style={[
            styles.topHeaderBar,
            {
              backgroundColor: colors.card,
              borderBottomColor: colors.border,
              paddingHorizontal: narrowTopBar ? 10 : isDesktopShell ? 24 : 16,
              paddingTop: Platform.OS === 'web' ? 0 : insets.top,
              height: (Platform.OS === 'web' ? 0 : insets.top) + (isDesktopShell ? 54 : 48),
              gap: narrowTopBar ? 6 : 10,
            },
          ]}
        >
          {isDesktopShell ? (
            <View style={styles.breadcrumbGroup}>
              <Text style={{ fontSize: 12.5, color: colors.subtleForeground, fontWeight: '500' }}>
                InspectAI
              </Text>
              <Text style={{ fontSize: 12.5, color: colors.borderStrong }}>/</Text>
              <Text
                numberOfLines={1}
                style={{ fontSize: 13, color: colors.foreground, fontWeight: '600' }}
              >
                {resolveSectionLabel(pathname, vi)}
              </Text>
            </View>
          ) : !narrowTopBar ? (
            <View style={[styles.mobileShield, { backgroundColor: colors.primary }]}>
              <ShieldCheck size={15} strokeWidth={2.2} color={colors.primaryForeground} />
            </View>
          ) : null}

          <Button
            testID="open-workspace"
            size="sm"
            variant={pathname.startsWith('/workspace') ? 'secondary' : 'outline'}
            onPress={() => router.push('/workspace')}
          >
            {`${narrowTopBar ? (vi ? 'Nhiệm vụ' : 'Workspace') : (vi ? 'Nhiệm vụ & quản lý' : 'Tasks & management')}${unreadDot}`}
          </Button>

          <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', justifyContent: isDesktopShell ? 'flex-end' : 'flex-start', gap: 8 }}>
            <Text
              numberOfLines={1}
              style={{
                color: isDesktopShell ? colors.foreground : colors.mutedForeground,
                fontWeight: isDesktopShell ? '500' : '400',
                flexShrink: 1,
                minWidth: 0,
                fontSize: narrowTopBar ? 12 : 13,
              }}
            >
              {session.user?.name}
            </Text>
            {isDesktopShell && session.user?.role ? (
              <Badge variant="secondary" size="sm">
                {roleShort}
              </Badge>
            ) : null}
          </View>

          <Button
            size="sm"
            variant="ghost"
            style={{ flexShrink: 0 }}
            onPress={() => void session.logout().catch(() => {})}
          >
            {vi ? 'Đăng xuất' : 'Sign out'}
          </Button>
        </View>

        <View style={styles.stackContainer}>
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
        </View>
      </View>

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
  mainColumn: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  topHeaderBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    flexShrink: 0,
  },
  breadcrumbGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginRight: 6,
  },
  mobileShield: {
    width: 26,
    height: 26,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  stackContainer: {
    flex: 1,
    minHeight: 0,
    width: '100%',
  },
});
