import React, { useMemo, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { Check, ChevronDown, Search, X } from 'lucide-react-native';
import { cn } from '../../lib/cn';
import { useI18n } from '../../i18n/I18nProvider';
import { useTheme } from '../../theme/ThemeProvider';
import { RADIUS, TYPOGRAPHY } from '../../theme/tokens';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
  badge?: string;
  icon?: React.ReactNode;
  disabled?: boolean;
}

export interface SelectProps<T extends string = string> {
  label?: string;
  placeholder?: string;
  modalTitle?: string;
  value?: T;
  onValueChange: (value: T) => void;
  options: SelectOption<T>[];
  searchable?: boolean;
  searchPlaceholder?: string;
  helperText?: string;
  error?: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
  style?: StyleProp<ViewStyle>;
  className?: string;
  testID?: string;
}

export function Select<T extends string = string>({
  label,
  placeholder,
  modalTitle,
  value,
  onValueChange,
  options,
  searchable,
  searchPlaceholder,
  helperText,
  error,
  disabled = false,
  size = 'md',
  style,
  className,
  testID,
}: SelectProps<T>): React.JSX.Element {
  const { colors, shadows } = useTheme();
  const { lang } = useI18n();
  const resolvedPlaceholder = placeholder ?? (lang === 'vi' ? 'Chọn một mục…' : 'Select an option...');
  const resolvedSearchPlaceholder = searchPlaceholder ?? (lang === 'vi' ? 'Lọc tùy chọn…' : 'Filter options...');
  const [open, setOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [query, setQuery] = useState('');

  const selectedOption = useMemo(
    () => options.find((o) => o.value === value),
    [options, value]
  );

  const shouldShowSearch = searchable ?? options.length > 6;

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.description && o.description.toLowerCase().includes(q)) ||
        (o.badge && o.badge.toLowerCase().includes(q))
    );
  }, [options, query]);

  const handleClose = () => {
    setOpen(false);
    setQuery('');
  };

  const handleSelect = (option: SelectOption<T>) => {
    if (option.disabled) return;
    onValueChange(option.value);
    handleClose();
  };

  const hasError = Boolean(error);

  return (
    <View className={cn(className)} style={[styles.container, style]}>
      {label ? (
        <Text style={[TYPOGRAPHY.label, styles.label, { color: colors.foreground }]}>
          {label}
        </Text>
      ) : null}

      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityState={{ expanded: open, disabled }}
        disabled={disabled}
        onPress={() => setOpen(true)}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        style={({ pressed }) => [
          styles.trigger,
          shadows.xs,
          {
            height: size === 'sm' ? 34 : 38,
            backgroundColor: disabled
              ? colors.muted
              : pressed
                ? colors.canvasSubtle
                : colors.card,
            borderColor: hasError
              ? colors.status.destructive.solid
              : open || hovered
                ? colors.borderStrong
                : colors.input,
            opacity: disabled ? 0.6 : 1,
          },
          Platform.OS === 'web' && !disabled ? styles.webPointer : undefined,
        ]}
      >
        <View style={styles.triggerLeft}>
          {selectedOption?.icon ? (
            <View style={styles.iconSlot}>{selectedOption.icon}</View>
          ) : null}
          <Text
            numberOfLines={1}
            style={[
              size === 'sm' ? TYPOGRAPHY.bodySm : TYPOGRAPHY.body,
              {
                color: selectedOption ? colors.foreground : colors.subtleForeground,
                fontWeight: selectedOption ? '500' : '400',
              },
            ]}
          >
            {selectedOption ? selectedOption.label : resolvedPlaceholder}
          </Text>
        </View>
        <ChevronDown size={15} color={colors.mutedForeground} />
      </Pressable>

      {hasError ? (
        <Text
          style={[
            TYPOGRAPHY.caption,
            styles.helper,
            { color: colors.status.destructive.foreground },
          ]}
        >
          {error}
        </Text>
      ) : helperText ? (
        <Text
          style={[
            TYPOGRAPHY.caption,
            styles.helper,
            { color: colors.mutedForeground },
          ]}
        >
          {helperText}
        </Text>
      ) : null}

      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={handleClose}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay }]}
            onPress={handleClose}
          />
          <View
            style={[
              styles.sheet,
              shadows.lg,
              {
                backgroundColor: colors.popover,
                borderColor: colors.border,
              },
            ]}
          >
            <View
              style={[
                styles.sheetHeader,
                { borderBottomColor: colors.border },
              ]}
            >
              <Text style={[TYPOGRAPHY.h4, { color: colors.foreground }]}>
                {modalTitle ?? label ?? (lang === 'vi' ? 'Chọn tùy chọn' : 'Select Option')}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close selector"
                onPress={handleClose}
                style={({ pressed }) => [
                  styles.closeBtn,
                  {
                    backgroundColor: pressed ? colors.secondary : 'transparent',
                  },
                  Platform.OS === 'web' ? styles.webPointer : undefined,
                ]}
              >
                <X size={16} color={colors.mutedForeground} />
              </Pressable>
            </View>

            {shouldShowSearch ? (
              <View
                style={[
                  styles.searchWrap,
                  { borderBottomColor: colors.border },
                ]}
              >
                <Search size={15} color={colors.mutedForeground} />
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  placeholder={resolvedSearchPlaceholder}
                  placeholderTextColor={colors.subtleForeground}
                  autoFocus={Platform.OS === 'web'}
                  style={[
                    TYPOGRAPHY.bodySm,
                    styles.searchInput,
                    { color: colors.foreground },
                    Platform.OS === 'web' ? styles.webNoOutline : undefined,
                  ]}
                />
                {query.length > 0 ? (
                  <Pressable onPress={() => setQuery('')}>
                    <X size={14} color={colors.mutedForeground} />
                  </Pressable>
                ) : null}
              </View>
            ) : null}

            <ScrollView
              style={styles.optionsList}
              contentContainerStyle={styles.optionsContent}
              keyboardShouldPersistTaps="handled"
            >
              {filteredOptions.length === 0 ? (
                <View style={styles.emptyBox}>
                  <Text
                    style={[TYPOGRAPHY.bodySm, { color: colors.mutedForeground }]}
                  >
                    {lang === 'vi' ? 'Không tìm thấy tùy chọn phù hợp.' : 'No matching options found.'}
                  </Text>
                </View>
              ) : (
                filteredOptions.map((option) => {
                  const isSelected = option.value === value;
                  return (
                    <Pressable
                      key={option.value}
                      accessibilityRole="menuitem"
                      accessibilityState={{
                        selected: isSelected,
                        disabled: option.disabled,
                      }}
                      disabled={option.disabled}
                      onPress={() => handleSelect(option)}
                      style={({ pressed }) => [
                        styles.optionRow,
                        {
                          backgroundColor: isSelected
                            ? colors.secondary
                            : pressed
                              ? colors.hover
                              : 'transparent',
                          opacity: option.disabled ? 0.45 : 1,
                        },
                        Platform.OS === 'web' && !option.disabled
                          ? styles.webPointer
                          : undefined,
                      ]}
                    >
                      <View style={styles.optionLeft}>
                        {option.icon ? (
                          <View style={styles.iconSlot}>{option.icon}</View>
                        ) : null}
                        <View style={styles.optionTextCol}>
                          <View style={styles.optionLabelRow}>
                            <Text
                              style={[
                                TYPOGRAPHY.body,
                                {
                                  color: colors.foreground,
                                  fontWeight: isSelected ? '600' : '400',
                                },
                              ]}
                            >
                              {option.label}
                            </Text>
                            {option.badge ? (
                              <View
                                style={[
                                  styles.optionBadge,
                                  {
                                    backgroundColor: colors.muted,
                                    borderColor: colors.border,
                                  },
                                ]}
                              >
                                <Text
                                  style={[
                                    TYPOGRAPHY.micro,
                                    { color: colors.mutedForeground },
                                  ]}
                                >
                                  {option.badge}
                                </Text>
                              </View>
                            ) : null}
                          </View>
                          {option.description ? (
                            <Text
                              style={[
                                TYPOGRAPHY.caption,
                                { color: colors.mutedForeground, marginTop: 2 },
                              ]}
                            >
                              {option.description}
                            </Text>
                          ) : null}
                        </View>
                      </View>
                      {isSelected ? (
                        <Check size={16} color={colors.primary} />
                      ) : null}
                    </Pressable>
                  );
                })
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  label: {
    marginBottom: 6,
  },
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 12,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  triggerLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconSlot: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  helper: {
    marginTop: 5,
  },
  modalBackdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  sheet: {
    width: '100%',
    maxWidth: 440,
    maxHeight: '78%',
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    overflow: 'hidden',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderBottomWidth: 1,
  },
  closeBtn: {
    width: 28,
    height: 28,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 2,
  },
  optionsList: {
    maxHeight: 340,
  },
  optionsContent: {
    padding: 6,
    gap: 2,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
  },
  optionLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  optionTextCol: {
    flex: 1,
    minWidth: 0,
  },
  optionLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  optionBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  emptyBox: {
    paddingVertical: 28,
    alignItems: 'center',
  },
  webPointer: {
    cursor: 'pointer',
  },
  webNoOutline: {
    outlineWidth: 0,
  } as TextStyle,
});
