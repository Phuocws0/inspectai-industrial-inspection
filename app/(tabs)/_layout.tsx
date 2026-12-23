import React from 'react';
import {
  Platform,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ClipboardCheck,
  Cpu,
  LayoutDashboard,
  ScanSearch,
  Settings,
} from 'lucide-react-native';
import { useI18n } from '@/i18n/I18nProvider';
import { useInspectionAnalytics } from '@/store/InspectionContext';
import { useTheme } from '@/theme/ThemeProvider';

export default function TabsLayout(): React.JSX.Element {
  const { width } = useWindowDimensions();
  const { colors } = useTheme();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const analytics = useInspectionAnalytics();

  const isDesktop = width >= 900;
  const mobileBottomInset =
    Platform.OS === 'web' ? 10 : Math.max(insets.bottom, 10);

  return (
    <View
      style={[
        styles.shellContainer,
        {
          backgroundColor: colors.background,
        },
      ]}
    >
      <View style={styles.mainContent}>
        <Tabs
          screenOptions={{
            headerShown: false,
            sceneStyle: {
              backgroundColor: colors.background,
              flex: 1,
              minHeight: 0,
            },
            tabBarActiveTintColor: colors.primary,
            tabBarInactiveTintColor: colors.mutedForeground,
            tabBarStyle: isDesktop
              ? { display: 'none' }
              : {
                  backgroundColor: colors.card,
                  borderTopColor: colors.border,
                  borderTopWidth: 1,
                  height: 62 + mobileBottomInset,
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
  mainContent: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
});
