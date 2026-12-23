import React, { useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { cn } from '../../lib/cn';
import { useTheme } from '../../theme/ThemeProvider';
import { RADIUS, TYPOGRAPHY } from '../../theme/tokens';

export type ButtonVariant =
  | 'default'
  | 'secondary'
  | 'outline'
  | 'ghost'
  | 'destructive'
  | 'subtle';

export type ButtonSize = 'sm' | 'md' | 'lg' | 'icon';

export interface ButtonProps {
  children?: React.ReactNode;
  label?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  onPress?: (event: GestureResponderEvent) => void;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  className?: string;
  accessibilityLabel?: string;
  testID?: string;
}

interface SizeMetrics {
  height: number;
  paddingHorizontal: number;
  fontSize: number;
  lineHeight: number;
  borderRadius: number;
  gap: number;
  width?: number;
}

const SIZE_METRICS: Record<ButtonSize, SizeMetrics> = {
  sm: {
    height: 32,
    paddingHorizontal: 12,
    fontSize: 12.5,
    lineHeight: 16,
    borderRadius: RADIUS.sm + 1,
    gap: 6,
  },
  md: {
    height: 38,
    paddingHorizontal: 15,
    fontSize: 13.5,
    lineHeight: 18,
    borderRadius: RADIUS.md,
    gap: 8,
  },
  lg: {
    height: 44,
    paddingHorizontal: 20,
    fontSize: 14.5,
    lineHeight: 20,
    borderRadius: RADIUS.lg - 1,
    gap: 8,
  },
  icon: {
    height: 36,
    width: 36,
    paddingHorizontal: 0,
    fontSize: 14,
    lineHeight: 18,
    borderRadius: RADIUS.md,
    gap: 0,
  },
};

export function Button({
  children,
  label,
  variant = 'default',
  size = 'md',
  loading = false,
  disabled = false,
  fullWidth = false,
  leftIcon,
  rightIcon,
  onPress,
  style,
  textStyle,
  className,
  accessibilityLabel,
  testID,
}: ButtonProps): React.JSX.Element {
  const { colors, shadows, isDark } = useTheme();
  const [hovered, setHovered] = useState(false);

  const isDisabled = disabled || loading;
  const metrics = SIZE_METRICS[size];
  const content = children ?? label;

  const resolveColors = (pressed: boolean) => {
    switch (variant) {
      case 'default':
        return {
          backgroundColor: pressed
            ? colors.primaryPressed
            : hovered
              ? isDark
                ? '#3B82F6'
                : '#1D4ED8'
              : colors.primary,
          borderColor: 'transparent',
          borderWidth: 0,
          textColor: colors.primaryForeground,
          shadow: shadows.xs,
        };
      case 'secondary':
        return {
          backgroundColor: pressed
            ? colors.border
            : hovered
              ? colors.hover
              : colors.secondary,
          borderColor: colors.border,
          borderWidth: 1,
          textColor: colors.secondaryForeground,
          shadow: shadows.none,
        };
      case 'outline':
        return {
          backgroundColor: pressed
            ? colors.secondary
            : hovered
              ? colors.canvasSubtle
              : colors.card,
          borderColor: hovered || pressed ? colors.borderStrong : colors.border,
          borderWidth: 1,
          textColor: colors.foreground,
          shadow: shadows.xs,
        };
      case 'subtle':
        return {
          backgroundColor: pressed
            ? colors.border
            : hovered
              ? colors.hover
              : colors.muted,
          borderColor: 'transparent',
          borderWidth: 0,
          textColor: colors.secondaryForeground,
          shadow: shadows.none,
        };
      case 'ghost':
        return {
          backgroundColor: pressed
            ? colors.secondary
            : hovered
              ? colors.hover
              : 'transparent',
          borderColor: 'transparent',
          borderWidth: 0,
          textColor: colors.foreground,
          shadow: shadows.none,
        };
      case 'destructive':
        return {
          backgroundColor: pressed
            ? colors.destructivePressed
            : hovered
              ? '#B91C1C'
              : colors.destructive,
          borderColor: 'transparent',
          borderWidth: 0,
          textColor: colors.destructiveForeground,
          shadow: shadows.xs,
        };
    }
  };

  return (
    <Pressable
      testID={testID}
      className={cn(className)}
      accessibilityRole="button"
      accessibilityLabel={
        accessibilityLabel ?? (typeof content === 'string' ? content : undefined)
      }
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => {
        const resolved = resolveColors(pressed && !isDisabled);
        return [
          styles.base,
          resolved.shadow,
          {
            height: metrics.height,
            width: fullWidth ? '100%' : metrics.width,
            paddingHorizontal: metrics.paddingHorizontal,
            borderRadius: metrics.borderRadius,
            gap: metrics.gap,
            backgroundColor: resolved.backgroundColor,
            borderColor: resolved.borderColor,
            borderWidth: resolved.borderWidth,
            opacity: isDisabled ? 0.52 : 1,
            transform: [{ scale: pressed && !isDisabled ? 0.985 : 1 }],
          },
          Platform.OS === 'web' && !isDisabled ? styles.webPointer : undefined,
          style,
        ];
      }}
    >
      {({ pressed }) => {
        const { textColor } = resolveColors(pressed && !isDisabled);
        return (
          <>
            {loading ? (
              <ActivityIndicator size="small" color={textColor} />
            ) : leftIcon ? (
              <View style={styles.iconSlot}>{leftIcon}</View>
            ) : null}

            {content !== undefined && content !== null ? (
              typeof content === 'string' || typeof content === 'number' ? (
                <Text
                  numberOfLines={1}
                  style={[
                    TYPOGRAPHY.label,
                    {
                      color: textColor,
                      fontSize: metrics.fontSize,
                      lineHeight: metrics.lineHeight,
                      fontWeight: '500',
                    },
                    textStyle,
                  ]}
                >
                  {content}
                </Text>
              ) : (
                content
              )
            ) : null}

            {!loading && rightIcon ? (
              <View style={styles.iconSlot}>{rightIcon}</View>
            ) : null}
          </>
        );
      }}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  iconSlot: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  webPointer: {
    cursor: 'pointer',
  },
});
