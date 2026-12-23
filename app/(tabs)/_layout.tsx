import React, { useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Tabs, usePathname, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ClipboardCheck,
  Cpu,
  Factory,
  Globe,
  LayoutDashboard,
  type LucideIcon,
  Moon,
  ScanSearch,
  Search,
  Settings,
  ShieldCheck,
  Sun,
} from 'lucide-react-native';
import { RoleBadge } from '@/components/ui';
import { useI18n } from '@/i18n/I18nProvider';
import {
  useInspectionAnalytics,
  useInspectionStore,
} from '@/store/InspectionContext';
import { useTheme } from '@/theme/ThemeProvider';
import { RADIUS, TYPOGRAPHY } from '@/theme/tokens';

type NavRouteHref = '/' | '/inspect' | '/inspections' | '/assets' | '/settings';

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

interface SidebarNavItem {
  id: 'index' | 'inspect' | 'inspections' | 'assets' | 'settings';
  label: string;
  href: NavRouteHref;
  icon: LucideIcon;
  badgeCount?: number;
  badgeTone?: 'destructive' | 'warning';
}

interface SidebarNavGroup {
  title: string;
  items: SidebarNavItem[];
}

function isRouteActive(pathname: string, id: SidebarNavItem['id']): boolean {
  const normalized = pathname || '/';
  switch (id) {
    case 'index':
      return normalized === '/' || normalized === '/index';
    case 'inspect':
      return normalized === '/inspect' || normalized.startsWith('/inspect/');
    case 'inspections':
      return (
        normalized === '/inspections' ||
        normalized.startsWith('/inspections/') ||
        normalized.startsWith('/inspection/')
      );
    case 'assets':
      return (
        normalized === '/assets' ||
        normalized.startsWith('/assets/') ||
        normalized.startsWith('/asset/')
      );
    case 'settings':
      return normalized === '/settings' || normalized.startsWith('/settings/');
  }
}

interface SidebarItemButtonProps {
  item: SidebarNavItem;
  active: boolean;
  onPress: () => void;
}

function SidebarItemButton({
  item,
  active,
  onPress,
}: SidebarItemButtonProps): React.JSX.Element {
  const { colors } = useTheme();
  const [hovered, setHovered] = useState(false);
  const Icon = item.icon;

  const badgePalette =
    item.badgeTone === 'destructive'
      ? colors.status.destructive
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
            ? colors.secondary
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
      <View style={styles.navItemLeft}>
        <Icon
          size={17}
          strokeWidth={active ? 2.1 : 1.85}
          color={active ? colors.foreground : colors.mutedForeground}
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

function DesktopSidebar(): React.JSX.Element {
  const { colors, isDark, toggleTheme } = useTheme();
  const { lang, toggleLang, t } = useI18n();
  const {
    aiConfig,
    backendConnected,
    updateAiConfig,
  } = useInspectionStore();
  const analytics = useInspectionAnalytics();
  const pathname = usePathname();
  const router = useRouter();
  const [searchHovered, setSearchHovered] = useState(false);
  const [themeHovered, setThemeHovered] = useState(false);
  const [langHovered, setLangHovered] = useState(false);
  const [plantHovered, setPlantHovered] = useState(false);

  const navGroups: SidebarNavGroup[] = [
    {
      title: lang === 'vi' ? 'Vận hành' : 'Workspace',
      items: [
        {
          id: 'index',
          label: t('nav.dashboard'),
          href: '/',
          icon: LayoutDashboard,
        },
        {
          id: 'inspect',
          label: t('nav.inspect'),
          href: '/inspect',
          icon: ScanSearch,
        },
        {
          id: 'inspections',
          label: t('nav.reports'),
          href: '/inspections',
          icon: ClipboardCheck,
          badgeCount: analytics.openNcrCount,
          badgeTone: 'destructive',
        },
      ],
    },
    {
      title: lang === 'vi' ? 'Thiết bị & Chất lượng' : 'Fleet & Quality',
      items: [
        {
          id: 'assets',
          label: t('nav.assets'),
          href: '/assets',
          icon: Cpu,
        },
      ],
    },
    {
      title: lang === 'vi' ? 'Hệ thống' : 'System',
      items: [
        {
          id: 'settings',
          label: t('nav.settings'),
          href: '/settings',
          icon: Settings,
          badgeCount: analytics.pendingSyncCount,
          badgeTone: 'warning',
        },
      ],
    },
  ];

  const handleNavigate = (href: NavRouteHref) => {
    router.navigate(href);
  };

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
        onPress={() => handleNavigate('/')}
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
            Industrial QA · v2.0
          </Text>
        </View>
      </Pressable>

      {/* Command Palette Trigger (Search... Ctrl+K) */}
      <View style={styles.searchTriggerWrap}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open command palette"
          onPress={triggerCommandPalette}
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
            <Search size={14} color={colors.mutedForeground} />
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
                <SidebarItemButton
                  key={item.id}
                  item={item}
                  active={isRouteActive(pathname, item.id)}
                  onPress={() => handleNavigate(item.href)}
                />
              ))}
            </View>
          </View>
        ))}
      </ScrollView>

      {/* Sidebar Footer: Interactive RBAC RoleBadge + Live Backend/Plant + EN/VI & Theme */}
      <View
        style={[styles.sidebarFooter, { borderTopColor: colors.border }]}
      >
        {/* RBAC Interactive Role Switcher */}
        <View
          style={[
            styles.rbacBox,
            {
              backgroundColor: colors.canvasSubtle,
              borderColor: colors.border,
            },
          ]}
        >
          <Text
            numberOfLines={1}
            style={[
              TYPOGRAPHY.micro,
              {
                color: colors.subtleForeground,
                fontSize: 10,
                fontWeight: '600',
                letterSpacing: 0.4,
              },
            ]}
          >
            {t('roles.activeRole').toUpperCase()}
          </Text>
          <RoleBadge
            role={aiConfig.activeRole}
            onRoleChange={undefined}
            labelOverride={t(`roles.${aiConfig.activeRole}`)}
            size="sm"
            style={styles.roleBadgeFull}
          />
        </View>

        {/* Active Plant + Live Backend Status Indicator */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Active plant and backend status"
          onPress={() => handleNavigate('/settings')}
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
              ? `${t('nav.backendLive')} · ${analytics.filteredByPlant.assets.length} assets`
              : aiConfig.offlineMode
                ? `${t('nav.offline')} · ${t('nav.backendOffline')}`
                : `${t('nav.backendOffline')} · ${analytics.filteredByPlant.assets.length} assets`}
          </Text>
        </Pressable>

        {/* 1-Click EN/VI Switch + Theme Toggle */}
        <View style={styles.footerControlsRow}>
          <Pressable
            accessibilityRole="button"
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
            <Text style={[TYPOGRAPHY.micro, { color: colors.borderStrong }]}>
              /
            </Text>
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
            accessibilityRole="button"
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
              <Sun size={14} color={colors.foreground} />
            ) : (
              <Moon size={14} color={colors.foreground} />
            )}
            <Text
              numberOfLines={1}
              style={[
                TYPOGRAPHY.micro,
                { color: colors.foreground, fontWeight: '600', flexShrink: 1 },
              ]}
            >
              {isDark ? t('common.themeLight') : t('common.themeDark')}
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

export default function TabsLayout(): React.JSX.Element {
  const { width } = useWindowDimensions();
  const { colors } = useTheme();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const analytics = useInspectionAnalytics();

  const isDesktop = width >= 768;
  const mobileBottomInset =
    Platform.OS === 'web' ? 10 : Math.max(insets.bottom, 10);

  return (
    <View
      style={[
        styles.shellContainer,
        {
          flexDirection: isDesktop ? 'row' : 'column',
          backgroundColor: colors.background,
        },
      ]}
    >
      {isDesktop ? <DesktopSidebar /> : null}

      <View style={styles.mainContent}>
        <Tabs
          screenOptions={{
            headerShown: false,
            sceneStyle: {
              backgroundColor: colors.background,
              flex: 1,
              minHeight: 0,
            },
            tabBarActiveTintColor: colors.foreground,
            tabBarInactiveTintColor: colors.mutedForeground,
            tabBarStyle: isDesktop
              ? { display: 'none' }
              : {
                  backgroundColor: colors.card,
                  borderTopColor: colors.border,
                  borderTopWidth: 1,
                  height: 64 + mobileBottomInset,
                  paddingTop: 6,
                  paddingBottom: mobileBottomInset,
                  elevation: 0,
                },
            tabBarItemStyle: {
              paddingVertical: 2,
            },
            tabBarIconStyle: {
              marginTop: 1,
            },
            tabBarLabelStyle: {
              fontSize: 11,
              fontWeight: '500',
              lineHeight: 14,
              marginTop: 1,
              marginBottom: 2,
            },
            tabBarBadgeStyle: {
              fontSize: 10,
              fontWeight: '600',
              minWidth: 17,
              height: 17,
              lineHeight: 16,
            },
          }}
        >
          <Tabs.Screen
            name="index"
            options={{
              title: t('nav.dashboard'),
              tabBarIcon: ({ color, focused }) => (
                <LayoutDashboard
                  size={20}
                  strokeWidth={focused ? 2.2 : 1.8}
                  color={color}
                />
              ),
            }}
          />

          <Tabs.Screen
            name="inspect"
            options={{
              title: t('nav.inspect'),
              tabBarIcon: ({ color, focused }) => (
                <ScanSearch
                  size={20}
                  strokeWidth={focused ? 2.2 : 1.8}
                  color={color}
                />
              ),
            }}
          />

          <Tabs.Screen
            name="inspections"
            options={{
              title: t('nav.reports'),
              tabBarBadge:
                analytics.openNcrCount > 0 ? analytics.openNcrCount : undefined,
              tabBarBadgeStyle: {
                backgroundColor: colors.status.destructive.solid,
                color: '#FFFFFF',
                fontSize: 10,
                fontWeight: '600',
              },
              tabBarIcon: ({ color, focused }) => (
                <ClipboardCheck
                  size={20}
                  strokeWidth={focused ? 2.2 : 1.8}
                  color={color}
                />
              ),
            }}
          />

          <Tabs.Screen
            name="assets"
            options={{
              title: t('nav.assets'),
              tabBarIcon: ({ color, focused }) => (
                <Cpu
                  size={20}
                  strokeWidth={focused ? 2.2 : 1.8}
                  color={color}
                />
              ),
            }}
          />

          <Tabs.Screen
            name="settings"
            options={{
              title: t('nav.settings'),
              tabBarBadge:
                analytics.pendingSyncCount > 0
                  ? analytics.pendingSyncCount
                  : undefined,
              tabBarBadgeStyle: {
                backgroundColor: colors.status.warning.solid,
                color: '#FFFFFF',
                fontSize: 10,
                fontWeight: '600',
              },
              tabBarIcon: ({ color, focused }) => (
                <Settings
                  size={20}
                  strokeWidth={focused ? 2.2 : 1.8}
                  color={color}
                />
              ),
            }}
          />
        </Tabs>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  shellContainer: {
    flex: 1,
    minHeight: 0,
    width: '100%',
  },
  sidebar: {
    width: 248,
    flexShrink: 0,
    borderRightWidth: 1,
    alignSelf: 'stretch',
    minHeight: 0,
  },
  brandHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 16,
    paddingVertical: 15,
    borderBottomWidth: 1,
  },
  brandMark: {
    width: 34,
    height: 34,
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
    paddingVertical: 8,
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
    borderRadius: RADIUS.xs + 1,
    borderWidth: 1,
    flexShrink: 0,
  },
  sidebarScroll: {
    flex: 1,
    minHeight: 0,
  },
  sidebarScrollContent: {
    paddingHorizontal: 12,
    paddingVertical: 12,
    gap: 16,
  },
  navGroup: {
    gap: 4,
  },
  navGroupLabel: {
    paddingHorizontal: 10,
    marginBottom: 2,
    fontSize: 10.5,
    fontWeight: '600',
    letterSpacing: 0.7,
  },
  navGroupItems: {
    gap: 3,
  },
  navItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8.5,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  navItemLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 0,
  },
  navBadge: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 6,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sidebarFooter: {
    padding: 12,
    gap: 8,
    borderTopWidth: 1,
  },
  rbacBox: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    gap: 6,
  },
  roleBadgeFull: {
    alignSelf: 'flex-start',
  },
  plantBox: {
    paddingHorizontal: 10,
    paddingVertical: 8.5,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    gap: 3,
  },
  plantTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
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
    gap: 7,
  },
  langSwitchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    height: 33,
    paddingHorizontal: 9,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexShrink: 0,
  },
  themeToggleBtn: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 33,
    paddingHorizontal: 9,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  mainContent: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  webPointer: {
    cursor: 'pointer',
  },
});
