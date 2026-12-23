import React, { useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type GestureResponderEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Minus, TrendingDown, TrendingUp } from 'lucide-react-native';
import { cn } from '../../lib/cn';
import { useTheme } from '../../theme/ThemeProvider';
import {
  getStatusColors,
  RADIUS,
  type SemanticTone,
  TYPOGRAPHY,
} from '../../theme/tokens';

export interface StatTrend {
  value: string;
  direction?: 'up' | 'down' | 'neutral';
  /** Controls whether the pill is emerald (true), rose (false), or neutral (undefined). */
  positive?: boolean;
}

export interface StatCardProps {
  title: string;
  value: string | number;
  subtitle?: string;
  icon?: React.ReactNode;
  trend?: StatTrend;
  tone?: SemanticTone;
  onPress?: (event: GestureResponderEvent) => void;
  style?: StyleProp<ViewStyle>;
  className?: string;
  testID?: string;
}

export function StatCard({
  title,
  value,
  subtitle,
  icon,
  trend,
  tone = 'default',
  onPress,
  style,
  className,
  testID,
}: StatCardProps): React.JSX.Element {
  const { colors, shadows } = useTheme();
  const { width } = useWindowDimensions();
  const [hovered, setHovered] = useState(false);

  const tonePalette = getStatusColors(colors, tone);

  const trendTone: SemanticTone =
    trend?.positive === true
      ? 'success'
      : trend?.positive === false
        ? 'destructive'
        : trend?.direction === 'up'
          ? 'success'
          : trend?.direction === 'down'
            ? 'destructive'
            : 'default';
  const trendPalette = getStatusColors(colors, trendTone);

  const renderTrendIcon = () => {
    if (!trend) return null;
    if (trend.direction === 'up') {
      return <TrendingUp size={11} color={trendPalette.foreground} />;
    }
    if (trend.direction === 'down') {
      return <TrendingDown size={11} color={trendPalette.foreground} />;
    }
    return <Minus size={11} color={trendPalette.foreground} />;
  };

  const inner = (
    <>
      <View style={styles.topRow}>
        <Text
          numberOfLines={2}
          style={[
            TYPOGRAPHY.label,
            styles.title,
            { color: colors.mutedForeground },
          ]}
        >
          {title}
        </Text>

        {icon ? (
          <View
            style={[
              styles.iconBox,
              {
                backgroundColor:
                  tone === 'default' ? colors.secondary : tonePalette.background,
                borderColor:
                  tone === 'default' ? colors.border : tonePalette.border,
              },
            ]}
          >
            {icon}
          </View>
        ) : null}
      </View>

      <Text
        numberOfLines={1}
        style={[
          TYPOGRAPHY.display,
          styles.metricValue,
          {
            color: colors.foreground,
            fontVariant: ['tabular-nums'],
          },
        ]}
      >
        {value}
      </Text>

      {trend || subtitle ? (
        <View style={styles.bottomRow}>
          {trend ? (
            <View
              style={[
                styles.trendPill,
                {
                  backgroundColor: trendPalette.background,
                  borderColor: trendPalette.border,
                },
              ]}
            >
              {renderTrendIcon()}
              <Text
                style={[
                  TYPOGRAPHY.micro,
                  {
                    color: trendPalette.foreground,
                    fontWeight: '600',
                    fontVariant: ['tabular-nums'],
                  },
                ]}
              >
                {trend.value}
              </Text>
            </View>
          ) : null}

          {subtitle ? (
            <Text
              numberOfLines={1}
              style={[
                TYPOGRAPHY.caption,
                styles.subtitle,
                { color: colors.mutedForeground },
              ]}
            >
              {subtitle}
            </Text>
          ) : null}
        </View>
      ) : null}
    </>
  );

  const cardStyle: ViewStyle = {
    backgroundColor: colors.card,
    borderColor: onPress && hovered ? colors.borderStrong : colors.border,
    borderWidth: 1,
    borderRadius: RADIUS.xl,
    padding: width < 400 ? 14 : 18,
  };

  if (onPress) {
    return (
      <Pressable
        testID={testID}
        className={cn(className)}
        accessibilityRole="button"
        onPress={onPress}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        style={({ pressed }) => [
          cardStyle,
          hovered ? shadows.sm : shadows.xs,
          pressed ? { opacity: 0.95 } : undefined,
          Platform.OS === 'web' ? styles.webPointer : undefined,
          style,
        ]}
      >
        {inner}
      </Pressable>
    );
  }

  return (
    <View testID={testID} className={cn(className)} style={[cardStyle, shadows.xs, style]}>
      {inner}
    </View>
  );
}

const styles = StyleSheet.create({
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  title: {
    flex: 1,
    minWidth: 0,
  },
  iconBox: {
    width: 32,
    height: 32,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  metricValue: {
    fontSize: 26,
    lineHeight: 32,
    marginTop: 10,
  },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 7,
    marginTop: 10,
  },
  trendPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  subtitle: {
    flexShrink: 1,
  },
  webPointer: {
    cursor: 'pointer',
  },
});
