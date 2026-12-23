import React, { useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { usePathname, useRouter } from 'expo-router';
import {
  Building2,
  ClipboardCheck,
  ClipboardList,
  Cpu,
  Factory,
  FlaskConical,
  Globe,
  LayoutDashboard,
  type LucideIcon,
  Moon,
  ScanEye,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  Wrench,
} from 'lucide-react-native';
import { useI18n } from '@/i18n/I18nProvider';
import {
  useInspectionAnalytics,
  useInspectionStore,
} from '@/store/InspectionContext';
import { useWorkspace } from '@/store/WorkspaceContext';
import { useTheme } from '@/theme/ThemeProvider';
import { RADIUS, TYPOGRAPHY } from '@/theme/tokens';

type NavHref =
  | '/'
  | '/trained-inspection'
  | '/workspace'
  | '/product'
  | '/inspections'
  | '/assets'
  | '/inspect'
  | '/enterprise'
  | '/settings';

interface SidebarItem {
  id: string;
  label: string;
  href: NavHref;
  icon: LucideIcon;
  badgeCount?: number;
  badgeTone?: 'destructive' | 'warning' | 'info';
  match: (pathname: string) => boolean;
}

interface SidebarGroup {
  title: string;
  items: SidebarItem[];
}

interface EnterpriseSidebarProps {
  onOpenCommandPalette: () => void;
}

function SidebarLink({
  item,
  active,
  onPress,
}: {
  item: SidebarItem;
  active: boolean;
  onPress: () => void;
}): React.JSX.Element {
  const { colors } = useTheme();
  const [hovered, setHovered] = useState(false);
  const Icon = item.icon;

  const badgePalette =
    item.badgeTone === 'destructive'
      ? colors.status.destructive
      : item.badgeTone === 'info'
        ? colors.status.info
        : colors.status.warning;

  return (
    <Pressable
      accessibilityRole="link"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => [
        styles.navItem,
        {
          backgroundColor: active
            ? colors.accent
            : pressed
              ? colors.secondary
              : hovered
                ? colors.hover
                : 'transparent',
          borderColor: active ? colors.border : 'transparent',
        },
        Platform.OS === 'web' ? styles.webPointer : undefined,
      ]}
    >
      {active ? (
        <View
          style={[
            styles.activeAccentBar,
            { backgroundColor: colors.primary },
          ]}
        />
      ) : null}

      <View style={styles.navItemLeft}>
        <Icon
          size={16.5}
          strokeWidth={active ? 2.15 : 1.85}
          color={active ? colors.primary : colors.mutedForeground}
        />
        <Text
          numberOfLines={1}
          style={[
            TYPOGRAPHY.label,
            {
              color: active ? colors.foreground : colors.mutedForeground,
              fontWeight: active ? '600' : '500',
              flexShrink: 1,
            },
          ]}
        >
          {item.label}
        </Text>
      </View>

      {item.badgeCount && item.badgeCount > 0 ? (
        <View
          style={[
            styles.navBadge,
            {
              backgroundColor: badgePalette.background,
              borderColor: badgePalette.border,
            },
          ]}
        >
          <Text
            style={[
              TYPOGRAPHY.micro,
              {
                color: badgePalette.foreground,
                fontWeight: '600',
                fontVariant: ['tabular-nums'],
              },
            ]}
          >
            {item.badgeCount}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

export function EnterpriseSidebar({
  onOpenCommandPalette,
}: EnterpriseSidebarProps): React.JSX.Element {
  const { colors, isDark, toggleTheme } = useTheme();
  const { lang, toggleLang, t } = useI18n();
  const { aiConfig, backendConnected, updateAiConfig } = useInspectionStore();
  const analytics = useInspectionAnalytics();
  const workspace = useWorkspace();
  const pathname = usePathname() || '/';
  const router = useRouter();

  const [searchHovered, setSearchHovered] = useState(false);
  const [themeHovered, setThemeHovered] = useState(false);
  const [langHovered, setLangHovered] = useState(false);
  const [plantHovered, setPlantHovered] = useState(false);

  const vi = lang === 'vi';
  const unreadNotifications =
    workspace.snapshot?.notifications.filter((n) => !n.readAt).length ?? 0;
  const registeredAssetCount =
    (workspace.snapshot?.assets.length ?? 0) ||
    analytics.filteredByPlant.assets.length;

  const navGroups: SidebarGroup[] = [
    {
      title: vi ? 'Vận hành & Kiểm định' : 'Operations & QC',
      items: [
        {
          id: 'overview',
          label: t('nav.dashboard'),
          href: '/',
          icon: LayoutDashboard,
          match: (p) => p === '/' || p === '/index',
        },
        {
          id: 'trained-ai',
          label: vi ? 'Kiểm định AI thực tế' : 'AI Visual Inspection',
          href: '/trained-inspection',
          icon: ScanEye,
          match: (p) => p.startsWith('/trained-inspection'),
        },
        {
          id: 'workspace',
          label: vi ? 'Nhiệm vụ & Phê duyệt' : 'Tasks & Approvals',
          href: '/workspace',
          icon: ClipboardList,
          badgeCount: unreadNotifications,
          badgeTone: 'info',
          match: (p) => p.startsWith('/workspace'),
        },
        {
          id: 'product',
          label: vi ? 'Bảo trì & Vòng lặp AI' : 'Maintenance & CAPA',
          href: '/product',
          icon: Wrench,
          match: (p) => p.startsWith('/product'),
        },
      ],
    },
    {
      title: vi ? 'Hồ sơ & Thiết bị' : 'Records & Fleet',
      items: [
        {
          id: 'reports',
          label: vi ? 'Sổ cái chứng nhận' : 'Compliance Ledger',
          href: '/inspections',
          icon: ClipboardCheck,
          badgeCount: analytics.openNcrCount,
          badgeTone: 'destructive',
          match: (p) => p.startsWith('/inspections') || p.startsWith('/inspection/'),
        },
        {
          id: 'assets',
          label: vi ? 'Danh mục thiết bị' : 'Asset Registry',
          href: '/assets',
          icon: Cpu,
          match: (p) => p.startsWith('/assets') || p.startsWith('/asset/'),
        },
        {
          id: 'studio',
          label: vi ? 'Phòng mẫu & Lô AQL' : 'Specimen & AQL Lab',
          href: '/inspect',
          icon: FlaskConical,
          match: (p) => p === '/inspect' || p.startsWith('/inspect/'),
        },
      ],
    },
    {
      title: vi ? 'Quản trị hệ thống' : 'Administration',
      items: [
        {
          id: 'enterprise',
          label: vi ? 'Trung tâm điều hành' : 'Operations Center',
          href: '/enterprise',
          icon: Building2,
          match: (p) => p.startsWith('/enterprise'),
        },
        {
          id: 'settings',
          label: t('nav.settings'),
          href: '/settings',
          icon: Settings,
          badgeCount: analytics.pendingSyncCount,
          badgeTone: 'warning',
          match: (p) => p.startsWith('/settings'),
        },
      ],
    },
  ];

  const handleToggleLanguage = () => {
    const nextLang = lang === 'en' ? 'vi' : 'en';
    toggleLang();
    updateAiConfig({ language: nextLang });
  };

  return (
    <View
      style={[
        styles.sidebar,
        {
          backgroundColor: colors.card,
          borderRightColor: colors.border,
        },
      ]}
    >
      {/* Brand Header */}
      <Pressable
        accessibilityRole="link"
        onPress={() => router.navigate('/')}
        style={[
          styles.brandHeader,
          { borderBottomColor: colors.border },
          Platform.OS === 'web' ? styles.webPointer : undefined,
        ]}
      >
        <View style={[styles.brandMark, { backgroundColor: colors.primary }]}>
          <ShieldCheck
            size={18}
            strokeWidth={2.2}
            color={colors.primaryForeground}
          />
        </View>
        <View style={styles.brandTextCol}>
          <Text
            numberOfLines={1}
            style={[
              TYPOGRAPHY.h4,
              {
                color: colors.foreground,
                fontWeight: '700',
                letterSpacing: -0.25,
              },
            ]}
          >
            InspectAI
          </Text>
          <Text
            numberOfLines={1}
            style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}
          >
            {vi ? 'Hệ thống QMS & Thị giác' : 'Enterprise QMS & Vision'}
          </Text>
        </View>
      </Pressable>

      {/* Command Palette Trigger */}
      <View style={styles.searchTriggerWrap}>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Open command palette"
          onPress={onOpenCommandPalette}
          onHoverIn={() => setSearchHovered(true)}
          onHoverOut={() => setSearchHovered(false)}
          style={({ pressed }) => [
            styles.searchTrigger,
            {
              backgroundColor:
                pressed || searchHovered ? colors.secondary : colors.canvasSubtle,
              borderColor: searchHovered ? colors.borderStrong : colors.border,
            },
            Platform.OS === 'web' ? styles.webPointer : undefined,
          ]}
        >
          <View style={styles.searchTriggerLeft}>
            <Search size={13.5} color={colors.mutedForeground} />
            <Text
              numberOfLines={1}
              style={[
                TYPOGRAPHY.caption,
                { color: colors.mutedForeground, flexShrink: 1 },
              ]}
            >
              {t('nav.commandHint')}
            </Text>
          </View>
          <View
            style={[
              styles.kbdBadge,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
              },
            ]}
          >
            <Text
              style={[
                TYPOGRAPHY.mono,
                { color: colors.mutedForeground, fontSize: 10 },
              ]}
            >
              {t('nav.commandShortcut')}
            </Text>
          </View>
        </Pressable>
      </View>

      {/* Navigation Groups */}
      <ScrollView
        style={styles.sidebarScroll}
        contentContainerStyle={styles.sidebarScrollContent}
        showsVerticalScrollIndicator={false}
      >
        {navGroups.map((group) => (
          <View key={group.title} style={styles.navGroup}>
            <Text
              style={[
                TYPOGRAPHY.micro,
                styles.navGroupLabel,
                { color: colors.subtleForeground },
              ]}
            >
              {group.title.toUpperCase()}
            </Text>
            <View style={styles.navGroupItems}>
              {group.items.map((item) => (
                <SidebarLink
                  key={item.id}
                  item={item}
                  active={item.match(pathname)}
                  onPress={() => router.navigate(item.href)}
                />
              ))}
            </View>
          </View>
        ))}
      </ScrollView>

      {/* Sidebar Footer: Site Telemetry + EN/VI & Theme */}
      <View style={[styles.sidebarFooter, { borderTopColor: colors.border }]}>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Active plant and backend status"
          onPress={() => router.navigate('/settings')}
          onHoverIn={() => setPlantHovered(true)}
          onHoverOut={() => setPlantHovered(false)}
          style={[
            styles.plantBox,
            {
              backgroundColor: plantHovered ? colors.hover : colors.canvasSubtle,
              borderColor: colors.border,
            },
            Platform.OS === 'web' ? styles.webPointer : undefined,
          ]}
        >
          <View style={styles.plantTopRow}>
            <View style={styles.plantTitleRow}>
              <Factory size={13.5} color={colors.mutedForeground} />
              <Text
                numberOfLines={1}
                style={[
                  TYPOGRAPHY.caption,
                  { color: colors.foreground, fontWeight: '600', flexShrink: 1 },
                ]}
              >
                {analytics.filteredByPlant.plantId === 'all'
                  ? t('dashboard.allPlants')
                  : analytics.filteredByPlant.plantName}
              </Text>
            </View>
            <View
              style={[
                styles.statusDot,
                {
                  backgroundColor: backendConnected
                    ? colors.status.success.dot
                    : aiConfig.offlineMode
                      ? colors.status.warning.dot
                      : colors.subtleForeground,
                },
              ]}
            />
          </View>
          <Text
            numberOfLines={1}
            style={[TYPOGRAPHY.micro, { color: colors.mutedForeground }]}
          >
            {backendConnected
              ? `${t('nav.backendLive')} · ${registeredAssetCount} ${vi ? 'thiết bị' : 'assets'}`
              : aiConfig.offlineMode
                ? `${t('nav.offline')} · ${t('nav.backendOffline')}`
                : `${t('nav.backendOffline')} · ${registeredAssetCount} ${vi ? 'thiết bị' : 'assets'}`}
          </Text>
        </Pressable>

        <View style={styles.footerControlsRow}>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={t('common.switchLang')}
            onPress={handleToggleLanguage}
            onHoverIn={() => setLangHovered(true)}
            onHoverOut={() => setLangHovered(false)}
            style={({ pressed }) => [
              styles.langSwitchBtn,
              {
                backgroundColor:
                  pressed || langHovered ? colors.secondary : colors.card,
                borderColor: colors.border,
              },
              Platform.OS === 'web' ? styles.webPointer : undefined,
            ]}
          >
            <Globe size={13.5} color={colors.mutedForeground} />
            <Text
              style={[
                TYPOGRAPHY.micro,
                {
                  color: lang === 'en' ? colors.foreground : colors.subtleForeground,
                  fontWeight: lang === 'en' ? '700' : '500',
                },
              ]}
            >
              EN
            </Text>
            <Text style={[TYPOGRAPHY.micro, { color: colors.borderStrong }]}>/</Text>
            <Text
              style={[
                TYPOGRAPHY.micro,
                {
                  color: lang === 'vi' ? colors.foreground : colors.subtleForeground,
                  fontWeight: lang === 'vi' ? '700' : '500',
                },
              ]}
            >
              VI
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="link"
            accessibilityLabel="Toggle light or dark appearance"
            onPress={toggleTheme}
            onHoverIn={() => setThemeHovered(true)}
            onHoverOut={() => setThemeHovered(false)}
            style={({ pressed }) => [
              styles.themeToggleBtn,
              {
                backgroundColor:
                  pressed || themeHovered ? colors.secondary : colors.card,
                borderColor: colors.border,
              },
              Platform.OS === 'web' ? styles.webPointer : undefined,
            ]}
          >
            {isDark ? (
              <Sun size={13.5} color={colors.foreground} />
            ) : (
              <Moon size={13.5} color={colors.foreground} />
            )}
            <Text
              numberOfLines={1}
              style={[
                TYPOGRAPHY.micro,
                { color: colors.foreground, fontWeight: '600', flexShrink: 1 },
              ]}
            >
              {isDark ? (vi ? 'Sáng' : 'Light') : (vi ? 'Tối' : 'Dark')}
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sidebar: {
    width: 244,
    flexShrink: 0,
    borderRightWidth: 1,
    alignSelf: 'stretch',
    minHeight: 0,
  },
  brandHeader: {
    height: 54,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
  },
  brandMark: {
    width: 32,
    height: 32,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  brandTextCol: {
    flex: 1,
    minWidth: 0,
  },
  searchTriggerWrap: {
    paddingHorizontal: 12,
    paddingTop: 12,
    paddingBottom: 2,
  },
  searchTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  searchTriggerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flex: 1,
    minWidth: 0,
  },
  kbdBadge: {
    paddingHorizontal: 5.5,
    paddingVertical: 1.5,
    borderRadius: RADIUS.xs,
    borderWidth: 1,
    flexShrink: 0,
  },
  sidebarScroll: {
    flex: 1,
    minHeight: 0,
  },
  sidebarScrollContent: {
    paddingHorizontal: 10,
    paddingVertical: 12,
    gap: 16,
  },
  navGroup: {
    gap: 4,
  },
  navGroupLabel: {
    paddingHorizontal: 8,
    marginBottom: 2,
    fontSize: 10.5,
    fontWeight: '600',
    letterSpacing: 0.6,
  },
  navGroupItems: {
    gap: 2,
  },
  navItem: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    overflow: 'hidden',
  },
  activeAccentBar: {
    position: 'absolute',
    left: 0,
    top: 5,
    bottom: 5,
    width: 3,
    borderTopRightRadius: 3,
    borderBottomRightRadius: 3,
  },
  navItemLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    flex: 1,
    minWidth: 0,
  },
  navBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    flexShrink: 0,
  },
  sidebarFooter: {
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderTopWidth: 1,
    gap: 8,
  },
  plantBox: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    gap: 3,
  },
  plantTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  plantTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: RADIUS.full,
    flexShrink: 0,
  },
  footerControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  langSwitchBtn: {
    flex: 1,
    height: 30,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: 8,
  },
  themeToggleBtn: {
    flex: 1,
    height: 30,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: 8,
  },
  webPointer: {
    cursor: 'pointer',
  },
});
