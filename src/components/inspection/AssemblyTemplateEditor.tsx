import React from 'react';
import { Text, View } from 'react-native';
import { Button, Input, Select, Switch } from '../ui';
import { ComponentClasses, type AssemblyTemplate } from '../../services/trainedInspection';
import { useI18n } from '../../i18n/I18nProvider';
import { useTheme } from '../../theme/ThemeProvider';

export function AssemblyTemplateEditor({ value, onChange, disabled = false }: { value: AssemblyTemplate; onChange: (value: AssemblyTemplate) => void; disabled?: boolean }) {
  const { lang } = useI18n();
  const { colors } = useTheme();
  const vi = lang === 'vi';
  return <View style={{ gap: 12 }}>
    <Input label={vi ? 'Tên mẫu lắp ráp' : 'Assembly reference name'} value={value.name} disabled={disabled} onChangeText={(name) => onChange({ ...value, name })} />
    {value.rules.map((rule, index) => <View key={index} style={{ gap: 8, borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 12 }}>
      <Select label={vi ? 'Linh kiện' : 'Component'} disabled={disabled} value={rule.component} options={ComponentClasses.map((item) => ({ value: item, label: item.replace(/_/g, ' ') }))} onValueChange={(component) => onChange({ ...value, reference_positions: [], rules: value.rules.map((item, i) => i === index ? { ...item, component } : item) })} />
      <Input label={vi ? 'Số lượng chuẩn' : 'Expected count'} keyboardType="number-pad" disabled={disabled} value={String(rule.count)} onChangeText={(text) => onChange({ ...value, reference_positions: [], rules: value.rules.map((item, i) => i === index ? { ...item, count: Math.min(100, Math.max(0, Math.floor(Number(text) || 0))) } : item) })} />
      <Button size="sm" variant="outline" disabled={disabled || value.rules.length === 1} onPress={() => onChange({ ...value, reference_positions: [], rules: value.rules.filter((_, i) => i !== index) })}>{vi ? 'Xóa linh kiện' : 'Remove component'}</Button>
    </View>)}
    <Button variant="outline" disabled={disabled || value.rules.length >= 30} onPress={() => onChange({ ...value, reference_positions: [], rules: [...value.rules, { component: 'bolt', count: 1, region: null }] })}>{vi ? 'Thêm linh kiện' : 'Add component'}</Button>
    <Switch label={vi ? 'Báo linh kiện ngoài mẫu' : 'Flag unlisted components'} disabled={disabled} checked={value.reject_unlisted} onCheckedChange={(reject_unlisted) => onChange({ ...value, reject_unlisted })} />
    <Text style={{ color: colors.mutedForeground }}>{vi ? 'Nhân viên kiểm tra theo số lượng chuẩn này khi nhận nhiệm vụ.' : 'The assigned inspector uses these expected component counts.'}</Text>
  </View>;
}
