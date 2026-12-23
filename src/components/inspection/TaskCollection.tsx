import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Badge, Button } from '../ui';
import { useTheme } from '../../theme/ThemeProvider';
import { useI18n } from '../../i18n/I18nProvider';
import type { InspectionTask, WorkspaceUser } from '../../services/workspaceApi';
import type { IndustrialAsset } from '../../types/inspection';

type Status = InspectionTask['status'];
export function TaskCollection({ tasks, assets, users, view, selected, onSelect }: { tasks: InspectionTask[]; assets: IndustrialAsset[]; users: WorkspaceUser[]; view: 'table' | 'board'; selected?: string; onSelect: (id: string) => void }) {
  const { colors } = useTheme();
  const { lang } = useI18n();
  const vi = lang === 'vi';
  const labels: Record<Status, string> = { assigned: vi ? 'Được giao' : 'Assigned', in_progress: vi ? 'Đang thực hiện' : 'In progress', submitted: vi ? 'Chờ duyệt' : 'Awaiting review', changes_requested: vi ? 'Kiểm tra lại' : 'Reinspection', approved: vi ? 'Đã duyệt' : 'Approved', cancelled: vi ? 'Đã hủy' : 'Cancelled' };
  const modes = { surface: vi ? 'Bề mặt' : 'Surface', structure: vi ? 'Cấu trúc' : 'Structure', assembly: vi ? 'Lắp ráp' : 'Assembly', electrical: vi ? 'Đầu nối điện' : 'Electrical' };
  const overdue = (task: InspectionTask) => new Date(task.dueAt).getTime() < Date.now() && ['assigned', 'in_progress', 'changes_requested'].includes(task.status);
  const badge = (task: InspectionTask) => <Badge variant={task.status === 'approved' ? 'success' : task.status === 'cancelled' ? 'secondary' : 'warning'}>{labels[task.status]}</Badge>;
  const priority = (task: InspectionTask) => <Badge variant={task.priority === 'urgent' ? 'destructive' : task.priority === 'high' ? 'warning' : 'secondary'}>{({ low: vi ? 'Thấp' : 'Low', normal: vi ? 'Thường' : 'Normal', high: vi ? 'Cao' : 'High', urgent: vi ? 'Khẩn cấp' : 'Urgent' })[task.priority ?? 'normal']}</Badge>;
  const person = (task: InspectionTask) => users.find((item) => item.id === task.assigneeId)?.name ?? '—';
  const cell = { paddingHorizontal: 14, paddingVertical: 14, justifyContent: 'center' as const };
  if (view === 'table') return <ScrollView horizontal contentContainerStyle={{ flexGrow: 1 }} style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 10 }}>
    <View style={{ minWidth: 1050, flex: 1 }}>
      <View style={{ flexDirection: 'row', backgroundColor: colors.secondary, borderBottomWidth: 1, borderColor: colors.border }}>{[
        { label: vi ? 'Nhiệm vụ / thiết bị' : 'Task / equipment', width: 320 }, { label: vi ? 'Người thực hiện' : 'Assignee', width: 170 }, { label: vi ? 'Thời hạn' : 'Deadline', width: 180 }, { label: vi ? 'Ưu tiên' : 'Priority', width: 110 }, { label: vi ? 'Trạng thái' : 'Status', width: 150 }, { label: '', width: 120 },
      ].map((column, i) => <View key={i} style={{ ...cell, width: column.width, flexGrow: i === 0 ? 1 : 0 }}><Text style={{ color: colors.mutedForeground, fontSize: 12, fontWeight: '600' }}>{column.label}</Text></View>)}</View>
      {tasks.map((task) => {
        const asset = assets.find((item) => item.id === task.assetId);
        return <View key={task.id} style={{ flexDirection: 'row', borderBottomWidth: 1, borderColor: colors.border, backgroundColor: selected === task.id ? colors.secondary : colors.card }}>
          <View style={{ ...cell, width: 320, flexGrow: 1, gap: 5 }}><Text style={{ color: colors.foreground, fontWeight: '600' }}>{task.title}</Text><Text numberOfLines={1} style={{ color: colors.mutedForeground, fontSize: 12 }}>{asset?.code} · {asset?.name}</Text></View>
          <View style={{ ...cell, width: 170, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start', gap: 8 }}><View style={{ backgroundColor: colors.secondary, width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: colors.foreground, fontSize: 11 }}>{person(task).split(' ').map((part) => part[0]).slice(-2).join('')}</Text></View><Text numberOfLines={2} style={{ color: colors.foreground, flex: 1, fontSize: 12 }}>{person(task)}</Text></View>
          <View style={{ ...cell, width: 180, gap: 4 }}><Text style={{ color: overdue(task) ? colors.destructive : colors.foreground, fontSize: 12 }}>{new Date(task.dueAt).toLocaleDateString()} · {new Date(task.dueAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</Text>{overdue(task) && <Text style={{ color: colors.destructive, fontSize: 11 }}>{vi ? 'Đã quá hạn' : 'Overdue'}</Text>}</View>
          <View style={{ ...cell, width: 110, alignItems: 'flex-start' }}>{priority(task)}</View><View style={{ ...cell, width: 150, alignItems: 'flex-start' }}>{badge(task)}</View>
          <View style={{ ...cell, width: 120 }}><Button size="sm" variant="outline" onPress={() => onSelect(task.id)}>{vi ? 'Mở nhiệm vụ' : 'Open task'}</Button></View>
        </View>;
      })}
    </View>
  </ScrollView>;
  return <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={{ gap: 14, paddingBottom: 12 }}>
    {(['assigned', 'in_progress', 'submitted', 'changes_requested', 'approved', 'cancelled'] as Status[]).map((status) => {
      const items = tasks.filter((task) => task.status === status);
      return <View key={status} style={{ width: 270, backgroundColor: colors.secondary, borderRadius: 10, padding: 12, gap: 12, alignSelf: 'flex-start', minHeight: 180 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}><Text style={{ color: colors.foreground, fontSize: 13, fontWeight: '600' }}>{labels[status]}</Text><Badge variant="secondary">{items.length}</Badge></View>
        {items.map((task) => <Pressable key={task.id} accessibilityRole="button" accessibilityLabel={`${vi ? 'Mở nhiệm vụ' : 'Open task'} ${task.title}`} onPress={() => onSelect(task.id)} style={{ backgroundColor: colors.card, borderWidth: 1, borderColor: selected === task.id ? colors.foreground : colors.border, borderRadius: 8, padding: 14, gap: 10 }}>
          <Text style={{ color: colors.foreground, fontWeight: '600' }}>{task.title}</Text><Text style={{ color: colors.mutedForeground, fontSize: 12 }}>{assets.find((asset) => asset.id === task.assetId)?.code} · {modes[task.mode]}</Text>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>{priority(task)}<Text style={{ color: overdue(task) ? colors.destructive : colors.mutedForeground, fontSize: 11 }}>{new Date(task.dueAt).toLocaleDateString()}</Text></View><Text style={{ color: colors.mutedForeground, fontSize: 12 }}>{person(task)}</Text>
        </Pressable>)}
        {!items.length && <Text style={{ color: colors.subtleForeground, fontSize: 12 }}>{vi ? 'Chưa có nhiệm vụ' : 'No tasks'}</Text>}
      </View>;
    })}
  </ScrollView>;
}
