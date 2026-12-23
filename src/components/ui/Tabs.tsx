import React, { createContext, useContext, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { cn } from '../../lib/cn';
import { useTheme } from '../../theme/ThemeProvider';
import { RADIUS, TYPOGRAPHY } from '../../theme/tokens';

interface TabsContextValue {
  value: string;
  onValueChange: (next: string) => void;
}

const TabsContext = createContext<TabsContextValue | null>(null);

export interface TabsProps {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  className?: string;
}

export function Tabs({
  value,
  defaultValue = '',
  onValueChange,
  children,
  style,
  className,
}: TabsProps): React.JSX.Element {
  const [internalValue, setInternalValue] = useState(defaultValue);
  const currentValue = value !== undefined ? value : internalValue;

  const handleChange = (next: string) => {
    if (value === undefined) {
      setInternalValue(next);
    }
    onValueChange?.(next);
  };

  return (
    <TabsContext.Provider value={{ value: currentValue, onValueChange: handleChange }}>
      <View className={cn(className)} style={[styles.tabsRoot, style]}>{children}</View>
    </TabsContext.Provider>
  );
}

export interface TabsListProps {
  children: React.ReactNode;
  scrollable?: boolean;
  fullWidth?: boolean;
  style?: StyleProp<ViewStyle>;
  className?: string;
}

export function TabsList({
  children,
  scrollable = false,
  fullWidth = false,
  style,
  className,
}: TabsListProps): React.JSX.Element {
  const { colors } = useTheme();

  const inner = (
    <View
      className={cn(className)}
      style={[
        styles.tabsList,
        {
          backgroundColor: colors.secondary,
          borderColor: colors.border,
          alignSelf: fullWidth ? 'stretch' : 'flex-start',
        },
        style,
      ]}
    >
      {children}
    </View>
  );

  if (scrollable) {
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        {inner}
      </ScrollView>
    );
  }

  return inner;
}

export interface TabsTriggerProps {
  value: string;
  children: React.ReactNode;
  icon?: React.ReactNode;
  badge?: string | number;
  disabled?: boolean;
  flex?: boolean;
  style?: StyleProp<ViewStyle>;
  className?: string;
}

export function TabsTrigger({
  value,
  children,
  icon,
  badge,
  disabled = false,
  flex = false,
  style,
  className,
}: TabsTriggerProps): React.JSX.Element {
  const ctx = useContext(TabsContext);
  const { colors, shadows } = useTheme();
  const [hovered, setHovered] = useState(false);

  const isActive = ctx?.value === value;

  return (
    <Pressable
      className={cn(className)}
      accessibilityRole="tab"
      accessibilityState={{ selected: isActive, disabled }}
      disabled={disabled}
      onPress={() => ctx?.onValueChange(value)}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={[
        styles.trigger,
        isActive ? shadows.xs : undefined,
        {
          flex: flex ? 1 : undefined,
          backgroundColor: isActive
            ? colors.card
            : hovered && !disabled
              ? colors.hover
              : 'transparent',
          borderColor: isActive ? colors.border : 'transparent',
          opacity: disabled ? 0.45 : 1,
        },
        Platform.OS === 'web' && !disabled ? styles.webPointer : undefined,
        style,
      ]}
    >
      {icon ? <View style={styles.iconSlot}>{icon}</View> : null}

      {typeof children === 'string' || typeof children === 'number' ? (
        <Text
          numberOfLines={1}
          style={[
            TYPOGRAPHY.label,
            {
              color: isActive ? colors.foreground : colors.mutedForeground,
              fontWeight: isActive ? '600' : '500',
            },
          ]}
        >
          {children}
        </Text>
      ) : (
        children
      )}

      {badge !== undefined ? (
        <View
          style={[
            styles.badgePill,
            {
              backgroundColor: isActive ? colors.secondary : colors.muted,
              borderColor: colors.border,
            },
          ]}
        >
          <Text
            style={[
              TYPOGRAPHY.micro,
              {
                color: isActive ? colors.foreground : colors.mutedForeground,
                fontVariant: ['tabular-nums'],
              },
            ]}
          >
            {badge}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

export interface TabsContentProps {
  value: string;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  className?: string;
}

export function TabsContent({
  value,
  children,
  style,
  className,
}: TabsContentProps): React.JSX.Element | null {
  const ctx = useContext(TabsContext);
  if (ctx?.value !== value) {
    return null;
  }
  return <View className={cn(className)} style={[styles.content, style]}>{children}</View>;
}

export interface SegmentedTabOption<T extends string = string> {
  value: T;
  label: string;
  badge?: string | number;
  icon?: React.ReactNode;
  disabled?: boolean;
}

export interface SegmentedTabsProps<T extends string = string> {
  options: SegmentedTabOption<T>[];
  value: T;
  onValueChange: (value: T) => void;
  scrollable?: boolean;
  fullWidth?: boolean;
  style?: StyleProp<ViewStyle>;
  className?: string;
}

export function SegmentedTabs<T extends string = string>({
  options,
  value,
  onValueChange,
  scrollable = false,
  fullWidth = false,
  style,
  className,
}: SegmentedTabsProps<T>): React.JSX.Element {
  return (
    <Tabs
      value={value}
      onValueChange={(next) => onValueChange(next as T)}
      style={style}
      className={className}
    >
      <TabsList scrollable={scrollable} fullWidth={fullWidth}>
        {options.map((opt) => (
          <TabsTrigger
            key={opt.value}
            value={opt.value}
            icon={opt.icon}
            badge={opt.badge}
            disabled={opt.disabled}
            flex={fullWidth && !scrollable}
          >
            {opt.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

export interface ButtonTabItem<T extends string = string> {
  value: T;
  label: string;
  testID?: string;
  disabled?: boolean;
}

export interface ButtonTabStripProps<T extends string = string> {
  items: ButtonTabItem<T>[];
  value: T;
  onValueChange: (next: T) => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Enterprise horizontal tab bar that preserves `accessibilityRole="button"`
 * for full screen-reader and E2E button-role compatibility while presenting
 * a unified, low-noise sub-navigation surface.
 */
export function ButtonTabStrip<T extends string = string>({
  items,
  value,
  onValueChange,
  disabled = false,
  style,
}: ButtonTabStripProps<T>): React.JSX.Element {
  const { colors, shadows } = useTheme();
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  return (
    <View
      style={[
        styles.buttonStrip,
        {
          backgroundColor: colors.secondary,
          borderColor: colors.border,
        },
        style,
      ]}
    >
      {items.map((item) => {
        const active = item.value === value;
        const itemDisabled = disabled || Boolean(item.disabled);
        const hovered = hoveredKey === item.value;
        return (
          <Pressable
            key={item.value}
            testID={item.testID}
            accessibilityRole="button"
            accessibilityLabel={item.label}
            accessibilityState={{ selected: active, disabled: itemDisabled }}
            disabled={itemDisabled}
            onPress={() => onValueChange(item.value)}
            onHoverIn={() => setHoveredKey(item.value)}
            onHoverOut={() => setHoveredKey((prev) => (prev === item.value ? null : prev))}
            style={[
              styles.buttonStripItem,
              active ? shadows.xs : undefined,
              {
                backgroundColor: active
                  ? colors.card
                  : hovered && !itemDisabled
                    ? colors.hover
                    : 'transparent',
                borderColor: active ? colors.border : 'transparent',
                opacity: itemDisabled ? 0.5 : 1,
              },
              Platform.OS === 'web' && !itemDisabled ? styles.webPointer : undefined,
            ]}
          >
            <Text
              numberOfLines={1}
              style={[
                TYPOGRAPHY.label,
                {
                  color: active ? colors.primary : colors.mutedForeground,
                  fontWeight: active ? '600' : '500',
                },
              ]}
            >
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  tabsRoot: {
    gap: 12,
  },
  scrollContent: {
    flexGrow: 0,
  },
  tabsList: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 3,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    gap: 2,
  },
  buttonStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    alignSelf: 'flex-start',
    maxWidth: '100%',
    padding: 4,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    gap: 4,
  },
  buttonStripItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.md - 1,
    borderWidth: 1,
  },
  iconSlot: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgePill: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  content: {
    width: '100%',
  },
  webPointer: {
    cursor: 'pointer',
  },
});
