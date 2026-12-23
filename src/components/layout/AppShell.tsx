import React, { useContext } from 'react';
import {
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { cn } from '../../lib/cn';
import { useTheme } from '../../theme/ThemeProvider';
import { DESIGN_TOKENS, TYPOGRAPHY } from '../../theme/tokens';

export interface AppShellProps {
  title?: string;
  subtitle?: string;
  eyebrow?: string;
  badge?: React.ReactNode;
  rightActions?: React.ReactNode;
  headerBottom?: React.ReactNode;
  showHeaderBorder?: boolean;
  children: React.ReactNode;
  scrollable?: boolean;
  maxWidth?: number;
  safeTop?: boolean;
  safeBottom?: boolean;
  bottomPadding?: number;
  refreshing?: boolean;
  onRefresh?: () => void;
  style?: StyleProp<ViewStyle>;
  contentContainerStyle?: StyleProp<ViewStyle>;
  className?: string;
}

export function AppShell({
  title,
  subtitle,
  eyebrow,
  badge,
  rightActions,
  headerBottom,
  showHeaderBorder = false,
  children,
  scrollable = true,
  maxWidth = DESIGN_TOKENS.maxContentWidth,
  safeTop = true,
  safeBottom = true,
  bottomPadding = 32,
  refreshing = false,
  onRefresh,
  style,
  contentContainerStyle,
  className,
}: AppShellProps): React.JSX.Element {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const safeInsets = useContext(SafeAreaInsetsContext) ?? {
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
  };

  const isCompact = width < 640;
  const isDesktop = width >= 1024;
  const horizontalPadding = isDesktop ? 32 : isCompact ? 16 : 24;

  const topPadding =
    Platform.OS === 'web'
      ? isDesktop
        ? 26
        : 18
      : (safeTop ? safeInsets.top : 0) + 14;

  const resolvedBottomPadding =
    (safeBottom && Platform.OS !== 'web' ? safeInsets.bottom : 0) + bottomPadding;

  const hasHeader = Boolean(title || subtitle || eyebrow || rightActions || headerBottom);

  const innerContent = (
    <View
      style={[
        styles.innerContainer,
        {
          maxWidth,
          paddingHorizontal: horizontalPadding,
          paddingTop: topPadding,
          paddingBottom: resolvedBottomPadding,
        },
        contentContainerStyle,
      ]}
    >
      {hasHeader ? (
        <View
          style={[
            styles.headerBlock,
            showHeaderBorder
              ? {
                  borderBottomWidth: 1,
                  borderBottomColor: colors.border,
                  paddingBottom: 16,
                }
              : undefined,
          ]}
        >
          <View
            style={[
              styles.headerMainRow,
              isCompact ? styles.headerMainColCompact : undefined,
            ]}
          >
            <View style={styles.titleColumn}>
              {eyebrow ? (
                <Text
                  numberOfLines={1}
                  style={[
                    TYPOGRAPHY.micro,
                    styles.eyebrow,
                    { color: colors.mutedForeground },
                  ]}
                >
                  {eyebrow.toUpperCase()}
                </Text>
              ) : null}

              {title ? (
                <View style={styles.titleRow}>
                  <Text
                    style={[
                      isCompact ? TYPOGRAPHY.h2 : TYPOGRAPHY.h1,
                      { color: colors.foreground, flexShrink: 1 },
                    ]}
                  >
                    {title}
                  </Text>
                  {badge ? <View style={styles.badgeWrap}>{badge}</View> : null}
                </View>
              ) : null}

              {subtitle ? (
                <Text
                  style={[
                    TYPOGRAPHY.bodySm,
                    styles.subtitle,
                    { color: colors.mutedForeground },
                  ]}
                >
                  {subtitle}
                </Text>
              ) : null}
            </View>

            {rightActions ? (
              <View
                style={[
                  styles.actionsRow,
                  isCompact ? styles.actionsRowCompact : undefined,
                ]}
              >
                {rightActions}
              </View>
            ) : null}
          </View>

          {headerBottom ? (
            <View style={styles.headerBottom}>{headerBottom}</View>
          ) : null}
        </View>
      ) : null}

      <View style={styles.body}>{children}</View>
    </View>
  );

  if (!scrollable) {
    return (
      <View
        className={cn(className)}
        style={[
          styles.root,
          { backgroundColor: colors.background },
          style,
        ]}
      >
        {innerContent}
      </View>
    );
  }

  return (
    <View
      className={cn(className)}
      style={[
        styles.root,
        { backgroundColor: colors.background },
        style,
      ]}
    >
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={Platform.OS === 'web'}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.primary}
              colors={[colors.primary]}
            />
          ) : undefined
        }
      >
        {innerContent}
      </ScrollView>
    </View>
  );
}

export interface SectionHeaderProps {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  className?: string;
}

export function SectionHeader({
  title,
  subtitle,
  right,
  style,
  className,
}: SectionHeaderProps): React.JSX.Element {
  const { colors } = useTheme();
  return (
    <View className={cn(className)} style={[styles.sectionHeader, style]}>
      <View style={styles.sectionTextCol}>
        <Text style={[TYPOGRAPHY.h3, { color: colors.foreground }]}>{title}</Text>
        {subtitle ? (
          <Text
            style={[
              TYPOGRAPHY.caption,
              { color: colors.mutedForeground, marginTop: 2 },
            ]}
          >
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right ? <View style={styles.sectionRight}>{right}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
  },
  scroll: {
    flex: 1,
    width: '100%',
  },
  scrollContent: {
    flexGrow: 1,
  },
  innerContainer: {
    width: '100%',
    alignSelf: 'center',
    flexGrow: 1,
  },
  headerBlock: {
    marginBottom: 20,
    gap: 14,
  },
  headerMainRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 16,
  },
  headerMainColCompact: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: 12,
  },
  titleColumn: {
    flex: 1,
    minWidth: 0,
  },
  eyebrow: {
    letterSpacing: 0.8,
    marginBottom: 4,
    fontWeight: '600',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
  },
  badgeWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  subtitle: {
    marginTop: 4,
    maxWidth: 680,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    flexShrink: 1,
    minWidth: 0,
    maxWidth: '100%',
  },
  actionsRowCompact: {
    width: '100%',
    justifyContent: 'flex-start',
  },
  headerBottom: {
    width: '100%',
  },
  body: {
    flex: 1,
    gap: 18,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  sectionTextCol: {
    flex: 1,
    minWidth: 0,
  },
  sectionRight: {
    flexShrink: 0,
  },
});
