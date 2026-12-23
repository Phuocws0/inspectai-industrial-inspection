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
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { cn } from '../../lib/cn';
import { useTheme } from '../../theme/ThemeProvider';
import { RADIUS, TYPOGRAPHY } from '../../theme/tokens';

export type CardVariant = 'default' | 'subtle' | 'outline' | 'interactive';
export type CardPadding = 'none' | 'sm' | 'md' | 'lg';

const PADDING_MAP: Record<CardPadding, number> = {
  none: 0,
  sm: 12,
  md: 18,
  lg: 24,
};

export interface CardProps {
  children: React.ReactNode;
  variant?: CardVariant;
  padding?: CardPadding;
  onPress?: (event: GestureResponderEvent) => void;
  style?: StyleProp<ViewStyle>;
  className?: string;
  testID?: string;
}

export function Card({
  children,
  variant = 'default',
  padding = 'none',
  onPress,
  style,
  className,
  testID,
}: CardProps): React.JSX.Element {
  const { colors, shadows } = useTheme();
  const [hovered, setHovered] = useState(false);

  const isInteractive = variant === 'interactive' || Boolean(onPress);

  const backgroundColor =
    variant === 'subtle' ? colors.canvasSubtle : colors.card;
  const borderColor =
    isInteractive && hovered ? colors.borderStrong : colors.border;
  const shadowStyle =
    variant === 'outline' || variant === 'subtle'
      ? shadows.none
      : isInteractive && hovered
        ? shadows.sm
        : shadows.xs;

  const baseStyle: ViewStyle = {
    backgroundColor,
    borderColor,
    borderWidth: 1,
    borderRadius: RADIUS.xl,
    padding: PADDING_MAP[padding],
    overflow: 'hidden',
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
          baseStyle,
          shadowStyle,
          pressed ? { opacity: 0.96, borderColor: colors.borderStrong } : undefined,
          Platform.OS === 'web' ? styles.webPointer : undefined,
          style,
        ]}
      >
        {children}
      </Pressable>
    );
  }

  return (
    <View testID={testID} className={cn(className)} style={[baseStyle, shadowStyle, style]}>
      {children}
    </View>
  );
}

export interface CardHeaderProps {
  children: React.ReactNode;
  right?: React.ReactNode;
  bordered?: boolean;
  style?: StyleProp<ViewStyle>;
  className?: string;
}

export function CardHeader({
  children,
  right,
  bordered = false,
  style,
  className,
}: CardHeaderProps): React.JSX.Element {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const stacked = Boolean(right) && width < 640;
  return (
    <View
      className={cn(className)}
      style={[
        styles.header,
        stacked ? styles.headerStacked : undefined,
        bordered
          ? { borderBottomWidth: 1, borderBottomColor: colors.border, paddingBottom: 14 }
          : undefined,
        style,
      ]}
    >
      <View style={[styles.headerTextColumn, stacked ? styles.headerTextFull : undefined]}>{children}</View>
      {right ? <View style={[styles.headerRight, stacked ? styles.headerRightStacked : undefined]}>{right}</View> : null}
    </View>
  );
}

export interface CardTitleProps {
  children: React.ReactNode;
  style?: StyleProp<TextStyle>;
  className?: string;
  numberOfLines?: number;
}

export function CardTitle({
  children,
  style,
  className,
  numberOfLines,
}: CardTitleProps): React.JSX.Element {
  const { colors } = useTheme();
  return (
    <Text
      className={cn(className)}
      numberOfLines={numberOfLines}
      style={[TYPOGRAPHY.h3, { color: colors.foreground }, style]}
    >
      {children}
    </Text>
  );
}

export interface CardDescriptionProps {
  children: React.ReactNode;
  style?: StyleProp<TextStyle>;
  className?: string;
  numberOfLines?: number;
}

export function CardDescription({
  children,
  style,
  className,
  numberOfLines,
}: CardDescriptionProps): React.JSX.Element {
  const { colors } = useTheme();
  return (
    <Text
      className={cn(className)}
      numberOfLines={numberOfLines}
      style={[
        TYPOGRAPHY.bodySm,
        { color: colors.mutedForeground, marginTop: 3 },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

export interface CardContentProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  className?: string;
}

export function CardContent({
  children,
  style,
  className,
}: CardContentProps): React.JSX.Element {
  return <View className={cn(className)} style={[styles.content, style]}>{children}</View>;
}

export interface CardFooterProps {
  children: React.ReactNode;
  bordered?: boolean;
  style?: StyleProp<ViewStyle>;
  className?: string;
}

export function CardFooter({
  children,
  bordered = false,
  style,
  className,
}: CardFooterProps): React.JSX.Element {
  const { colors } = useTheme();
  return (
    <View
      className={cn(className)}
      style={[
        styles.footer,
        bordered
          ? {
              borderTopWidth: 1,
              borderTopColor: colors.border,
              backgroundColor: colors.canvasSubtle,
            }
          : undefined,
        style,
      ]}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 12,
  },
  headerStacked: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: 10,
  },
  headerTextColumn: {
    flex: 1,
    minWidth: 0,
  },
  headerTextFull: {
    flex: 0,
    width: '100%',
  },
  headerRight: {
    flexShrink: 0,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  headerRightStacked: {
    width: '100%',
    flexShrink: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  content: {
    paddingHorizontal: 18,
    paddingBottom: 18,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 18,
    paddingVertical: 14,
  },
  webPointer: {
    cursor: 'pointer',
  },
});
