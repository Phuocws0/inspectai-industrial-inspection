import { TaskCollection } from '@/components/inspection/TaskCollection';
import { AssemblyTemplateEditor } from '@/components/inspection/AssemblyTemplateEditor';
import React, { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { AppShell } from '@/components/layout/AppShell';
import { Alert, Badge, Button, ButtonTabStrip, Card, CardContent, CardHeader, CardTitle, Dialog, Input, QrCodeSvg, Select, Switch, StatCard } from '@/components/ui';
import { AssetScanner } from '@/components/inspection/AssetScanner';
import { useI18n } from '@/i18n/I18nProvider';
import { useTheme } from '@/theme/ThemeProvider';
import { useSession } from '@/store/SessionContext';
import { useWorkspace } from '@/store/WorkspaceContext';
import { useInspectionStore } from '@/store/InspectionContext';
import { prepareInspectionImage, TemplateSchema, type AssemblyTemplate } from '@/services/trainedInspection';
import { workspaceRequest, type InspectionTask, type WorkspaceAssetInput, type WorkspaceUser } from '@/services/workspaceApi';
import type { IndustrialAsset, TrainedInspectionMode, UserRole } from '@/types/inspection';

const EMPTY_ASSET: WorkspaceAssetInput = { code: '', name: '', type: '', plantId: 'plant-hcm', lineName: '', serialNumber: '', manufacturer: '', imageUri: '', active: true };
const ASSEMBLY_EXAMPLE: AssemblyTemplate = { name: 'Fastener fixture', rules: [{ component: 'bolt', count: 4, region: null }], reject_unlisted: false };
const ROLES: UserRole[] = ['qc_inspector', 'qa_lead', 'plant_manager'];
const MODES: TrainedInspectionMode[] = ['surface', 'structure', 'assembly', 'electrical'];
export default function WorkspaceScreen() {
  const router = useRouter();
  const routeParams = useLocalSearchParams<{ taskId?: string }>();
  const { width } = useWindowDimensions();
  const { colors } = useTheme();
  const { lang } = useI18n();
  const vi = lang === 'vi';
  const tr = (vn: string, en: string) => vi ? vn : en;
  const session = useSession()!;
  const user = session.user!;
  const manager = user.role !== 'qc_inspector';
  const admin = user.role === 'plant_manager';
  const { snapshot, refreshing, error: connectionError, refresh, loadMoreTasks, mutate } = useWorkspace();
  const { plants, checklists, inspections, syncQueue } = useInspectionStore();
  const [tab, setTab] = useState('tasks');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [search, setSearch] = useState('');
  const [taskFilter, setTaskFilter] = useState('all');
  const [taskView, setTaskView] = useState<'cards' | 'table' | 'board'>(() => width >= 1000 ? 'table' : 'cards');
  const [taskSearch, setTaskSearch] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [siteFilter, setSiteFilter] = useState('all');
  const [selectedTaskId, setSelectedTaskId] = useState<string | undefined>(routeParams.taskId);
  const [focusedTaskId,setFocusedTaskId] = useState<string>(routeParams.taskId ?? '');
  const [fetchedTask, setFetchedTask] = useState<InspectionTask | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [assetForm, setAssetForm] = useState<WorkspaceAssetInput>(EMPTY_ASSET);
  const [editingAsset, setEditingAsset] = useState<string>();
  const [assetFormOpen, setAssetFormOpen] = useState(false);
  const [deletingAsset, setDeletingAsset] = useState<IndustrialAsset>();
  const [editingUser, setEditingUser] = useState<WorkspaceUser>();
  const [userForm, setUserForm] = useState({ name: '', email: '', password: '', role: 'qc_inspector' as UserRole, active: true, plantIds: ['plant-hcm'] });
  const [userFormOpen, setUserFormOpen] = useState(false);
  const [taskFormOpen, setTaskFormOpen] = useState(false);
  const [taskForm, setTaskForm] = useState({ title: '', assetId: '', assigneeId: '', mode: 'surface' as TrainedInspectionMode, due: '', checklistId: checklists[0]?.id ?? '', instructions: '', priority: 'normal' as 'low' | 'normal' | 'high' | 'urgent' });
  const [assemblyTemplate, setAssemblyTemplate] = useState<AssemblyTemplate>(ASSEMBLY_EXAMPLE);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  useEffect(() => {
    if (checklists.length && !checklists.some((item) => item.id === taskForm.checklistId)) setTaskForm((previous) => ({ ...previous, checklistId: checklists[0].id }));
  }, [checklists, taskForm.checklistId]);
  const assets = snapshot?.assets ?? [];
  const loadedTasks = snapshot?.tasks ?? [];
  const tasks = fetchedTask && !loadedTasks.some((item) => item.id === fetchedTask.id) ? [fetchedTask, ...loadedTasks] : loadedTasks;
  useEffect(()=>{if(routeParams.taskId){setFocusedTaskId(routeParams.taskId);setSelectedTaskId(routeParams.taskId);setTab('tasks');setTaskFilter('all');setSiteFilter('all');setPriorityFilter('all');setTaskSearch('');}},[routeParams.taskId]);
  useEffect(() => {
    if (!focusedTaskId || loadedTasks.some((item) => item.id === focusedTaskId)) {
      if (!focusedTaskId) setFetchedTask(null);
      return;
    }
    let active = true;
    void workspaceRequest<{ task: InspectionTask }>(session.base, `/tasks/${encodeURIComponent(focusedTaskId)}`)
      .then((res) => { if (active) setFetchedTask(res.task); })
      .catch(() => { if (active) setFetchedTask(null); });
    return () => { active = false; };
  }, [focusedTaskId, loadedTasks, session.base]);
  const users = snapshot?.users ?? [];
  const unread = snapshot?.notifications.filter((item) => !item.readAt).length ?? 0;
  const priorities = { low: tr('Thấp', 'Low'), normal: tr('Thường', 'Normal'), high: tr('Cao', 'High'), urgent: tr('Khẩn cấp', 'Urgent') };
  const modes = { surface: tr('Bề mặt', 'Surface'), structure: tr('Cấu trúc', 'Structure'), assembly: tr('Lắp ráp', 'Assembly'), electrical: tr('Đầu nối điện', 'Electrical') };
  const statuses = { assigned: tr('Được giao', 'Assigned'), in_progress: tr('Đang làm', 'In progress'), submitted: tr('Chờ duyệt', 'Awaiting review'), approved: tr('Đã duyệt', 'Approved'), changes_requested: tr('Cần kiểm tra lại', 'Reinspection requested'), cancelled: tr('Đã hủy', 'Cancelled') };
  const roleLabel = (role: UserRole) => role === 'plant_manager' ? tr('Quản lý', 'Plant manager') : role === 'qa_lead' ? tr('Trưởng QA', 'QA lead') : tr('Nhân viên kiểm định', 'QC inspector');
  const textStyle = { color: colors.foreground };
  const mutedStyle = { color: colors.mutedForeground };
  const execute = async (action: () => Promise<void>, success: string) => {
    setBusy(true); setError(''); setMessage('');
    try { await action(); setMessage(success); }
    catch (e) { setError(e instanceof Error ? e.message : 'Request failed'); }
    finally { setBusy(false); }
  };
  const editAsset = (asset?: IndustrialAsset) => {
    setEditingAsset(asset?.id);
    setAssetForm(asset ? { code: asset.code, name: asset.name, type: asset.type, plantId: asset.plantId, lineName: asset.lineName, serialNumber: asset.serialNumber, manufacturer: asset.manufacturer, imageUri: asset.imageUri ?? '', active: asset.active !== false, revision: asset.revision } : EMPTY_ASSET);
    setAssetFormOpen(true);
  };
  const saveAsset = () => execute(async () => {
    await mutate(editingAsset ? `/assets/${editingAsset}` : '/assets', assetForm, editingAsset ? 'PUT' : 'POST');
    setAssetFormOpen(false); setEditingAsset(undefined); setAssetForm(EMPTY_ASSET);
  }, tr('Đã lưu thiết bị.', 'Equipment saved.'));
  const saveUser = () => execute(async () => {
    const body = editingUser ? { name: userForm.name, role: userForm.role, active: userForm.active, plantIds: userForm.plantIds, revision: editingUser.revision, ...(userForm.password ? { password: userForm.password } : {}) } : { name: userForm.name, email: userForm.email, role: userForm.role, password: userForm.password, plantIds: userForm.plantIds };
    await mutate(editingUser ? `/users/${editingUser.id}` : '/users', body, editingUser ? 'PATCH' : 'POST');
    setUserFormOpen(false); setUserForm({ name: '', email: '', password: '', role: 'qc_inspector', active: true, plantIds: ['plant-hcm'] }); setEditingUser(undefined);
  }, tr('Đã lưu tài khoản.', 'Account saved.'));
  const saveTask = () => execute(async () => {
    const checklist = checklists.find((item) => item.id === taskForm.checklistId);
    const due = new Date(taskForm.due);
    if (!checklist || !Number.isFinite(due.getTime())) throw new Error(tr('Chọn checklist và nhập hạn hợp lệ.', 'Choose a checklist and enter a valid deadline.'));
    await mutate('/tasks', { title: taskForm.title, assetId: taskForm.assetId, assigneeId: taskForm.assigneeId, mode: taskForm.mode, priority: taskForm.priority, dueAt: due.toISOString(), instructions: taskForm.instructions,
      checklistId: checklist.id, checklistVersion: checklist.version, checklistName: checklist.name, checklistItems: checklist.items.map(({ passed: _passed, ...item }) => item),
      assemblyTemplate: taskForm.mode === 'assembly' ? TemplateSchema.parse(assemblyTemplate) : null,
    });
    setTaskFormOpen(false);
  }, tr('Đã giao nhiệm vụ.', 'Task assigned.'));
  const action = (task: InspectionTask, next: string) => execute(async () => {
    await mutate(`/tasks/${task.id}/actions`, { action: next, revision: task.revision, note: notes[task.id] ?? '' });
  }, tr('Đã cập nhật nhiệm vụ.', 'Task updated.'));
  const openTask = (task: InspectionTask) => router.push({ pathname: '/trained-inspection', params: { taskId: task.id, assetId: task.assetId, mode: task.mode } });
  const tabs = [{ value: 'tasks', label: tr('Nhiệm vụ', 'Tasks') }, { value: 'equipment', label: tr('Thiết bị', 'Equipment') }, ...(admin ? [{ value: 'users', label: tr('Tài khoản', 'Users') }] : []), { value: 'notifications', label: `${tr('Thông báo', 'Notifications')} (${unread})` }, { value: 'account', label: tr('Tài khoản của tôi', 'My account') }];
  const filteredTasks = tasks.filter((task) => {
    const asset = assets.find((item) => item.id === task.assetId);
    const query = taskSearch.trim().toLocaleLowerCase();
    return (!focusedTaskId || task.id===focusedTaskId) && (taskFilter !== 'mine' || task.assigneeId === user.id)
      && (taskFilter !== 'submitted' || task.status === 'submitted')
      && (taskFilter !== 'overdue' || (new Date(task.dueAt).getTime() < Date.now() && !['approved', 'cancelled', 'submitted'].includes(task.status)))
      && (priorityFilter === 'all' || (task.priority ?? 'normal') === priorityFilter)
      && (siteFilter === 'all' || asset?.plantId === siteFilter)
      && (!query || [task.title, task.checklistName, asset?.code, asset?.name, users.find((item) => item.id === task.assigneeId)?.name].some((value) => value?.toLocaleLowerCase().includes(query)));
  }).sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
  const displayedTasks = taskView === 'cards' ? filteredTasks : filteredTasks.filter((task) => task.id === selectedTaskId);
  const taskStats = snapshot?.statistics;

  return <AppShell title={tr('Nhiệm vụ & quản lý', 'Tasks & management')} subtitle={`${user.name} · ${roleLabel(user.role)}`} rightActions={<View style={[styles.row, styles.headerActions]}><Button variant="outline" size="sm" loading={refreshing} onPress={refresh}>{tr('Làm mới', 'Refresh')}</Button><Button testID="open-enterprise" variant="outline" size="sm" onPress={() => router.push('/enterprise')}>{tr('Điều hành', 'Operations center')}</Button><Button testID="open-product" variant="outline" size="sm" onPress={() => router.push('/product')}>{tr('Bảo trì & AI', 'Maintenance & AI')}</Button><Button variant="ghost" size="sm" onPress={() => router.replace('/')}>{tr('Tổng quan', 'Dashboard')}</Button></View>}>
    <View style={styles.stack}>
      <ButtonTabStrip items={tabs} value={tab} onValueChange={(next) => { setTab(next); setError(''); setMessage(''); }} />
      {connectionError && <Alert variant="warning" title={tr('Chưa cập nhật được dữ liệu', 'Could not refresh workspace')} description={connectionError} />}
      {error && <Alert variant="destructive" title={tr('Không thể hoàn thành', 'Action failed')} description={error} />}
      {message && <Alert variant="success" title={tr('Hoàn tất', 'Done')} description={message} />}
      {tab === 'tasks' && <>
        <View style={styles.row}>
          <StatCard title={tr('Đang thực hiện', 'Open work')} value={(taskStats?.taskStatuses.assigned ?? 0) + (taskStats?.taskStatuses.in_progress ?? 0) + (taskStats?.taskStatuses.changes_requested ?? 0)} style={{ flex: 1, minWidth: 145 }} />
          <StatCard title={tr('Chờ duyệt', 'Awaiting review')} value={taskStats?.taskStatuses.submitted ?? 0} tone="warning" onPress={() => setTaskFilter('submitted')} style={{ flex: 1, minWidth: 145 }} />
          <StatCard title={tr('Quá hạn', 'Overdue')} value={taskStats?.overdue ?? 0} tone="destructive" onPress={() => setTaskFilter('overdue')} style={{ flex: 1, minWidth: 145 }} />
          <StatCard title={tr('Đã duyệt', 'Approved')} value={taskStats?.taskStatuses.approved ?? 0} tone="success" style={{ flex: 1, minWidth: 145 }} />
        </View>
        <Card padding="sm">
          <View style={styles.stack}>
            <View style={[styles.row, { justifyContent: 'space-between' }]}>
              <ButtonTabStrip
                value={taskView}
                onValueChange={(view) => { setTaskView(view); setSelectedTaskId(undefined); }}
                items={[
                  { value: 'cards', label: tr('Thẻ', 'Cards') },
                  { value: 'table', label: tr('Bảng', 'Table') },
                  { value: 'board', label: tr('Board tiến độ', 'Board') },
                ]}
              />
              <View style={styles.row}>
                <Text style={{ ...mutedStyle, fontSize: 12 }}>{filteredTasks.length} / {tasks.length} {tr('nhiệm vụ đã tải', 'loaded tasks')}</Text>
                {manager && <Button testID="create-task" size="sm" onPress={() => setTaskFormOpen(true)}>{tr('Giao nhiệm vụ', 'Assign inspection')}</Button>}
              </View>
            </View>
            <View style={{ flexDirection: width >= 1000 ? 'row' : 'column', gap: 10, alignItems: width >= 1000 ? 'center' : 'stretch' }}>
              <View style={{ flex: width >= 1000 ? 1.4 : undefined }}>
                <Input testID="task-search" placeholder={tr('Tìm nhiệm vụ, thiết bị hoặc người thực hiện…', 'Search tasks, equipment or assignees…')} value={taskSearch} onChangeText={setTaskSearch} />
              </View>
              <Select style={{ width: width >= 1000 ? 175 : '100%' }} value={taskFilter} onValueChange={setTaskFilter} options={[{ value: 'all', label: tr('Tất cả', 'All tasks') }, { value: 'mine', label: tr('Việc của tôi', 'My tasks') }, { value: 'submitted', label: tr('Chờ duyệt', 'Awaiting review') }, { value: 'overdue', label: tr('Quá hạn', 'Overdue') }]} />
              <Select style={{ width: width >= 1000 ? 160 : '100%' }} value={priorityFilter} onValueChange={setPriorityFilter} options={[{ value: 'all', label: tr('Mọi ưu tiên', 'All priorities') }, ...(Object.keys(priorities) as (keyof typeof priorities)[]).map((value) => ({ value, label: priorities[value] }))]} />
              <Select style={{ width: width >= 1000 ? 220 : '100%' }} value={siteFilter} onValueChange={setSiteFilter} options={[{ value: 'all', label: tr('Mọi nhà máy được phép', 'All authorized sites') }, ...plants.map((plant) => ({ value: plant.id, label: plant.name }))]} />
              {(focusedTaskId || taskSearch || taskFilter !== 'all' || priorityFilter !== 'all' || siteFilter !== 'all') && <Button size="sm" variant="ghost" onPress={() => { setFocusedTaskId(''); setTaskSearch(''); setTaskFilter('all'); setPriorityFilter('all'); setSiteFilter('all'); }}>{tr('Xóa bộ lọc', 'Clear filters')}</Button>}
            </View>
          </View>
        </Card>
        {!filteredTasks.length && (
          <Card variant="subtle" padding="lg">
            <View style={{ alignItems: 'center', gap: 6, paddingVertical: 12 }}>
              <Text style={{ ...textStyle, fontWeight: '600', fontSize: 15 }}>{tr('Chưa có nhiệm vụ phù hợp.', 'No matching tasks.')}</Text>
              <Text style={{ ...mutedStyle, fontSize: 13, textAlign: 'center' }}>{tr('Giao nhiệm vụ kiểm định mới hoặc điều chỉnh bộ lọc tìm kiếm.', 'Assign a new inspection task or clear active search filters.')}</Text>
            </View>
          </Card>
        )}
        {taskView !== 'cards' && filteredTasks.length > 0 && <TaskCollection tasks={filteredTasks} assets={assets} users={users} view={taskView} selected={selectedTaskId} onSelect={setSelectedTaskId} />}
        {taskView !== 'cards' && displayedTasks.length > 0 && <View style={styles.row}><Text style={{ ...textStyle, fontSize: 16, fontWeight: '600' }}>{tr('Chi tiết và xử lý nhiệm vụ', 'Task details & actions')}</Text><Button size="sm" variant="ghost" onPress={() => setSelectedTaskId(undefined)}>{tr('Đóng chi tiết', 'Close details')}</Button></View>}
        {displayedTasks.map((task) => {
          const asset = assets.find((item) => item.id === task.assetId);
          const overdue = new Date(task.dueAt).getTime() < Date.now() && !['approved', 'cancelled', 'submitted'].includes(task.status);
          const own = task.assigneeId === user.id;
          const pending = inspections.find((item) => item.taskId === task.id && !item.synced);
          return <Card key={task.id}><CardHeader><CardTitle>{task.title}</CardTitle></CardHeader><CardContent style={styles.stack}>
            <View style={styles.row}><Badge variant={task.status === 'approved' ? 'success' : overdue ? 'destructive' : 'warning'}>{statuses[task.status]}</Badge>{overdue && <Badge variant="destructive">{tr('Quá hạn', 'Overdue')}</Badge>}<Text style={mutedStyle}>{priorities[task.priority ?? 'normal']} · {modes[task.mode]} · {new Date(task.dueAt).toLocaleString()}</Text></View>
            <Text style={textStyle}>{asset?.code} · {asset?.name}</Text><Text style={mutedStyle}>{tr('Người thực hiện', 'Assigned to')}: {users.find((item) => item.id === task.assigneeId)?.name ?? user.name}</Text>
            <Text style={mutedStyle}>{task.checklistName} · {task.checklistItems.length} {tr('tiêu chí', 'checks')}</Text>
            {task.instructions ? <Text style={textStyle}>{task.instructions}</Text> : null}
            {task.reviewNote ? <Alert variant="info" title={tr('Ý kiến xử lý', 'Review note')} description={`${task.reviewedBy ?? ''}: ${task.reviewNote}`} /> : null}
            {pending && <Alert variant="warning" title={tr('Hồ sơ đang chờ đồng bộ', 'Submission queued')} description={tr('Đã lưu trên máy. Nhiệm vụ chuyển sang chờ duyệt khi server nhận hồ sơ.', 'Saved on this device. The task moves to review after the server receives it.')} />}
            <View style={styles.row}>
              {own && ['assigned', 'changes_requested'].includes(task.status) && <Button disabled={busy || Boolean(pending)} variant="outline" onPress={() => action(task, 'start')}>{tr('Bắt đầu', 'Start')}</Button>}
              {own && ['assigned', 'in_progress', 'changes_requested'].includes(task.status) && <Button disabled={Boolean(pending)} onPress={() => openTask(task)}>{tr('Thực hiện kiểm định', 'Perform inspection')}</Button>}
              {task.inspectionId && <Button variant="outline" onPress={() => router.push(`/inspection/${task.inspectionId}`)}>{tr('Xem hồ sơ', 'View submission')}</Button>}
            </View>
            {manager && !['approved', 'cancelled'].includes(task.status) && <><Input label={tr('Ý kiến duyệt / lý do kiểm tra lại hoặc hủy', 'Review note / reason for reinspection or cancellation')} value={notes[task.id] ?? ''} onChangeText={(value) => setNotes((previous) => ({ ...previous, [task.id]: value }))} multiline />
              <View style={styles.row}>{task.status === 'submitted' && !own && <><Button disabled={busy} onPress={() => action(task, 'approve')}>{tr('Duyệt hồ sơ', 'Approve inspection')}</Button><Button disabled={busy || !notes[task.id]?.trim()} variant="outline" onPress={() => action(task, 'request_changes')}>{tr('Yêu cầu kiểm tra lại', 'Request reinspection')}</Button></>}<Button disabled={busy || !notes[task.id]?.trim()} variant="destructive" onPress={() => action(task, 'cancel')}>{tr('Hủy nhiệm vụ', 'Cancel task')}</Button></View>
            </>}
          </CardContent></Card>;
        })}
        {snapshot?.taskPage?.hasMore && <Button variant="outline" loading={refreshing} onPress={loadMoreTasks}>{tr('Tải nhiệm vụ cũ hơn', 'Load older tasks')}</Button>}
      </>}
      {tab === 'equipment' && <>
        <View style={styles.row}>{manager && <Button testID="create-asset" onPress={() => editAsset()}>{tr('Thêm thiết bị', 'Add equipment')}</Button>}<AssetScanner onCode={(code) => setSearch(code)} /></View>
        <Input label={tr('Tìm theo mã, tên, serial hoặc vị trí', 'Search code, name, serial or location')} value={search} onChangeText={setSearch} />
        {!assets.length && <Text style={mutedStyle}>{tr('Tạo thiết bị đầu tiên để bắt đầu giao việc.', 'Register the first asset to begin assigning inspections.')}</Text>}
        {assets.filter((asset) => [asset.code, asset.name, asset.serialNumber, asset.lineName].some((value) => value.toLowerCase().includes(search.toLowerCase()))).map((asset) => <Card key={asset.id}><CardHeader><CardTitle>{asset.code} · {asset.name}</CardTitle></CardHeader><CardContent style={styles.stack}>
          <View style={styles.row}><QrCodeSvg payload={`inspectai://asset/${asset.code}`} size={112} /><View style={{ flex: 1, minWidth: 160, gap: 6 }}><Text style={textStyle}>{asset.type} · {asset.lineName}</Text><Text style={mutedStyle}>{asset.serialNumber} · {asset.manufacturer}</Text><Badge variant={asset.active === false ? 'secondary' : 'success'}>{asset.active === false ? tr('Ngừng sử dụng', 'Retired') : tr('Đang sử dụng', 'Active')}</Badge></View></View>
          {asset.imageUri ? <Image source={{ uri: asset.imageUri }} style={{ width: '100%', height: 180 }} resizeMode="contain" /> : null}
          <View style={styles.row}><Button variant="outline" onPress={() => router.push(`/asset/${asset.id}`)}>{tr('Chi tiết & lịch sử', 'Details & history')}</Button>{manager && <Button variant="outline" onPress={() => editAsset(asset)}>{tr('Sửa / ngừng sử dụng', 'Edit / retire')}</Button>}{admin && <Button variant="destructive" disabled={busy} onPress={() => setDeletingAsset(asset)}>{tr('Xóa đăng ký', 'Delete registration')}</Button>}</View>
        </CardContent></Card>)}
      </>}
      {tab === 'users' && admin && <>
        <Button testID="create-user" onPress={() => { setEditingUser(undefined); setUserForm({ name: '', email: '', password: '', role: 'qc_inspector', active: true, plantIds: ['plant-hcm'] }); setUserFormOpen(true); }}>{tr('Thêm tài khoản', 'Add account')}</Button>
        {users.map((item) => <Card key={item.id}><CardContent style={{ ...styles.stack, paddingTop: 16 }}><Text style={textStyle}>{item.name} · {item.email}</Text><Text style={mutedStyle}>{roleLabel(item.role)} · {item.active ? tr('Hoạt động', 'Active') : tr('Đã khóa', 'Disabled')}</Text><Button variant="outline" onPress={() => { setEditingUser(item); setUserForm({ name: item.name, email: item.email, password: '', role: item.role, active: item.active, plantIds: item.plantIds }); setUserFormOpen(true); }}>{tr('Sửa quyền / khóa / đặt lại mật khẩu', 'Edit role / disable / reset password')}</Button></CardContent></Card>)}
      </>}
      {tab === 'notifications' && <>
        <Text style={mutedStyle}>{tr('Thông báo trong ứng dụng được cập nhật khi có mạng; danh sách tự làm mới mỗi 15 giây.', 'In-app notifications refresh every 15 seconds while connected.')}</Text>
        <Button variant="outline" disabled={busy || !unread} onPress={() => execute(() => mutate('/notifications/read'), tr('Đã đánh dấu đã đọc.', 'Notifications marked read.'))}>{tr('Đánh dấu tất cả đã đọc', 'Mark all as read')}</Button>
        {!snapshot?.notifications.length && <Text style={mutedStyle}>{tr('Chưa có thông báo.', 'No notifications.')}</Text>}
        {snapshot?.notifications.map((notice) => <Card key={notice.id}><CardHeader><CardTitle>{!notice.readAt ? '● ' : ''}{notice.title}</CardTitle></CardHeader><CardContent style={styles.stack}><Text style={textStyle}>{notice.message}</Text><Text style={mutedStyle}>{new Date(notice.createdAt).toLocaleString()}</Text>{notice.workOrderId && <Button variant="outline" onPress={() => router.push({ pathname: '/product', params: { orderId: notice.workOrderId! } })}>{tr('Mở lệnh sửa chữa','Open repair')}</Button>}{notice.taskId && <Button variant="outline" onPress={() => { setTab('tasks'); setTaskFilter('all'); setPriorityFilter('all'); setSiteFilter('all'); setTaskSearch(''); setFocusedTaskId(notice.taskId!); setSelectedTaskId(notice.taskId!); }}>{tr('Mở nhiệm vụ', 'Open task')}</Button>}</CardContent></Card>)}
      </>}
      {tab === 'account' && <Card><CardHeader><CardTitle>{user.name}</CardTitle></CardHeader><CardContent style={styles.stack}><Text style={mutedStyle}>{user.email} · {roleLabel(user.role)}</Text><Text style={mutedStyle}>{session.base}</Text>
        <Text style={textStyle}>{syncQueue.filter((item) => item.status !== 'synced').length} {tr('hồ sơ chờ đồng bộ', 'pending sync items')}</Text>
        <Input label={tr('Mật khẩu hiện tại', 'Current password')} secureTextEntry value={currentPassword} onChangeText={setCurrentPassword} />
        <Input label={tr('Mật khẩu mới (tối thiểu 10 ký tự)', 'New password (at least 10 characters)')} secureTextEntry value={newPassword} onChangeText={setNewPassword} />
        <Button disabled={busy || !currentPassword || newPassword.length < 10} onPress={() => execute(async () => { await workspaceRequest(session.base, '/auth/password', { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) }); await session.logout().catch(() => {}); }, tr('Đã đổi mật khẩu. Đăng nhập lại.', 'Password changed. Sign in again.'))}>{tr('Đổi mật khẩu & đăng xuất', 'Change password & sign out')}</Button>
      </CardContent></Card>}
    </View>
    <Dialog open={assetFormOpen} onOpenChange={setAssetFormOpen} title={editingAsset ? tr('Sửa thiết bị', 'Edit equipment') : tr('Thêm thiết bị', 'Add equipment')}>
      <View style={styles.stack}>
        {(['code', 'name', 'type', 'lineName', 'serialNumber', 'manufacturer'] as const).map((key) => <Input key={key} testID={`asset-${key}`} label={({ code: tr('Mã thiết bị', 'Asset code'), name: tr('Tên thiết bị', 'Name'), type: tr('Loại thiết bị', 'Equipment type'), lineName: tr('Vị trí / dây chuyền', 'Location / line'), serialNumber: 'Serial', manufacturer: tr('Hãng sản xuất', 'Manufacturer') })[key]} value={assetForm[key]} onChangeText={(value) => setAssetForm((previous) => ({ ...previous, [key]: value }))} />)}
        <Select label={tr('Nhà máy', 'Plant')} value={assetForm.plantId} options={plants.map((plant) => ({ value: plant.id, label: plant.name }))} onValueChange={(plantId) => setAssetForm((previous) => ({ ...previous, plantId }))} />
        <Switch checked={assetForm.active} onCheckedChange={(active) => setAssetForm((previous) => ({ ...previous, active }))} label={tr('Đang sử dụng', 'Active equipment')} />
        <Button variant="outline" disabled={busy} onPress={() => execute(async () => { const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.75 }); if (!picked.canceled && picked.assets[0]) { const photo = await prepareInspectionImage(picked.assets[0].uri); setAssetForm((previous) => ({ ...previous, imageUri: photo.uri })); } }, '')}>{tr('Chọn ảnh thiết bị', 'Choose equipment photo')}</Button>
        {assetForm.imageUri ? <Image source={{ uri: assetForm.imageUri }} style={{ height: 120, width: '100%' }} resizeMode="contain" /> : null}
        {error ? <Alert variant="destructive" title={tr('Lỗi', 'Error')} description={error} /> : null}
        <Button testID="save-asset" loading={busy} disabled={!assetForm.code || !assetForm.name || !assetForm.type || !assetForm.lineName} onPress={saveAsset}>{tr('Lưu thiết bị', 'Save equipment')}</Button>
      </View>
    </Dialog>
    <Dialog open={Boolean(deletingAsset)} onOpenChange={(open) => { if (!open) setDeletingAsset(undefined); }} title={tr('Xác nhận xóa đăng ký', 'Confirm registration deletion')}><View style={styles.stack}><Text style={textStyle}>{deletingAsset?.code} · {deletingAsset?.name}</Text><Text style={mutedStyle}>{tr('Thiết bị đã có lịch sử hoặc nhiệm vụ sẽ được giữ lại; hãy dùng ngừng sử dụng.', 'Equipment with tasks or inspection history is retained; retire it instead.')}</Text>{error && <Alert variant="destructive" title={tr('Lỗi', 'Error')} description={error} />}<Button loading={busy} variant="destructive" onPress={() => execute(async () => { if (!deletingAsset) return; await mutate(`/assets/${deletingAsset.id}?revision=${deletingAsset.revision}`, undefined, 'DELETE'); setDeletingAsset(undefined); }, tr('Đã xóa đăng ký.', 'Registration deleted.'))}>{tr('Xác nhận xóa', 'Confirm deletion')}</Button></View></Dialog>
    <Dialog open={userFormOpen} onOpenChange={setUserFormOpen} title={editingUser ? tr('Sửa tài khoản', 'Edit account') : tr('Thêm tài khoản', 'Add account')}><View style={styles.stack}>
      <Input testID="user-name" label={tr('Họ tên', 'Full name')} value={userForm.name} onChangeText={(name) => setUserForm((previous) => ({ ...previous, name }))} />
      <Input testID="user-email" label="Email" disabled={Boolean(editingUser)} autoCapitalize="none" value={userForm.email} onChangeText={(email) => setUserForm((previous) => ({ ...previous, email }))} />
      <Input testID="user-password" label={editingUser ? tr('Mật khẩu mới (để trống nếu giữ nguyên)', 'New password (leave blank to keep current)') : tr('Mật khẩu (tối thiểu 10 ký tự)', 'Password (at least 10 characters)')} secureTextEntry value={userForm.password} onChangeText={(password) => setUserForm((previous) => ({ ...previous, password }))} />
      <Select label={tr('Vai trò', 'Role')} value={userForm.role} options={ROLES.map((role) => ({ value: role, label: roleLabel(role) }))} onValueChange={(role) => setUserForm((previous) => ({ ...previous, role }))} />
      <Text style={textStyle}>{tr('Phạm vi nhà máy được phép', 'Authorized sites')}</Text>
      {plants.filter((site) => site.active !== false).map((site) => <Switch key={site.id} label={site.name} checked={userForm.plantIds.includes(site.id)} onCheckedChange={(checked) => setUserForm((previous) => ({ ...previous, plantIds: checked ? [...previous.plantIds, site.id] : previous.plantIds.filter((id) => id !== site.id) }))} />)}
      {editingUser && <Switch checked={userForm.active} onCheckedChange={(active) => setUserForm((previous) => ({ ...previous, active }))} label={tr('Tài khoản hoạt động', 'Account active')} />}
      {error && <Alert variant="destructive" title={tr('Lỗi', 'Error')} description={error} />}<Button testID="save-user" loading={busy} disabled={!userForm.name || !userForm.email || !userForm.plantIds.length || (!editingUser && userForm.password.length < 10)} onPress={saveUser}>{tr('Lưu tài khoản', 'Save account')}</Button>
    </View></Dialog>
    <Dialog open={taskFormOpen} onOpenChange={setTaskFormOpen} title={tr('Giao nhiệm vụ kiểm định', 'Assign an inspection')}><View style={styles.stack}>
      <Input testID="task-title" label={tr('Tên nhiệm vụ', 'Task title')} value={taskForm.title} onChangeText={(title) => setTaskForm((previous) => ({ ...previous, title }))} />
      <Select testID="task-asset" label={tr('Thiết bị', 'Equipment')} value={taskForm.assetId} options={assets.filter((asset) => asset.active !== false).map((asset) => ({ value: asset.id, label: `${asset.code} · ${asset.name}` }))} onValueChange={(assetId) => setTaskForm((previous) => ({ ...previous, assetId }))} />
      <Select testID="task-assignee" label={tr('Người thực hiện', 'Inspector')} value={taskForm.assigneeId} options={users.filter((item) => item.active).map((item) => ({ value: item.id, label: `${item.name} · ${roleLabel(item.role)}` }))} onValueChange={(assigneeId) => setTaskForm((previous) => ({ ...previous, assigneeId }))} />
      <Select testID="task-mode" label={tr('Nhóm kiểm tra', 'Inspection mode')} value={taskForm.mode} options={MODES.map((mode) => ({ value: mode, label: modes[mode] }))} onValueChange={(mode) => setTaskForm((previous) => ({ ...previous, mode }))} />
      <Select label={tr('Mức ưu tiên', 'Priority')} value={taskForm.priority} options={(Object.keys(priorities) as (keyof typeof priorities)[]).map((value) => ({ value, label: priorities[value] }))} onValueChange={(priority) => setTaskForm((previous) => ({ ...previous, priority }))} />
      <Input testID="task-deadline" label={tr('Hạn (giờ địa phương, YYYY-MM-DDTHH:mm)', 'Deadline (local time, YYYY-MM-DDTHH:mm)')} placeholder="2026-12-22T15:30" value={taskForm.due} onChangeText={(due) => setTaskForm((previous) => ({ ...previous, due }))} />
      <Select testID="task-checklist" label="Checklist" value={taskForm.checklistId} options={checklists.map((item) => ({ value: item.id, label: `${item.name} · v${item.version ?? 1}` }))} onValueChange={(checklistId) => setTaskForm((previous) => ({ ...previous, checklistId }))} />
      <Input label={tr('Hướng dẫn', 'Instructions')} value={taskForm.instructions} onChangeText={(instructions) => setTaskForm((previous) => ({ ...previous, instructions }))} multiline />
      {taskForm.mode === 'assembly' && <AssemblyTemplateEditor value={assemblyTemplate} onChange={setAssemblyTemplate} disabled={busy} />}
      {error && <Alert variant="destructive" title={tr('Lỗi', 'Error')} description={error} />}<Button testID="save-task" loading={busy} disabled={!taskForm.title || !taskForm.assetId || !taskForm.assigneeId || !taskForm.due} onPress={saveTask}>{tr('Giao nhiệm vụ', 'Assign task')}</Button>
    </View></Dialog>
  </AppShell>;
}
const styles = StyleSheet.create({ stack: { gap: 12 }, row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10 }, headerActions: { maxWidth: '100%', flexShrink: 1, gap: 8 } });
