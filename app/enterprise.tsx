import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { AppShell } from '@/components/layout/AppShell';
import { Alert, Badge, Button, ButtonTabStrip, Card, CardContent, CardHeader, CardTitle, Dialog, Input, Select, StatCard, Switch } from '@/components/ui';
import { AssemblyTemplateEditor } from '@/components/inspection/AssemblyTemplateEditor';
import { useSession } from '@/store/SessionContext';
import { useWorkspace } from '@/store/WorkspaceContext';
import { useInspectionStore } from '@/store/InspectionContext';
import { useI18n } from '@/i18n/I18nProvider';
import { useTheme } from '@/theme/ThemeProvider';
import { OperationsSchema, SessionListSchema, workspaceRequest } from '@/services/workspaceApi';
import { TemplateSchema, type AssemblyTemplate } from '@/services/trainedInspection';
import type { ChecklistTemplate, PlantSite, TrainedInspectionMode } from '@/types/inspection';
import type { z } from 'zod';

const MODES: TrainedInspectionMode[] = ['surface', 'structure', 'assembly', 'electrical'];
const DEFAULT_REFERENCE: AssemblyTemplate = { name: 'Assembly reference', rules: [{ component: 'bolt', count: 4, region: null }], reject_unlisted: false };
export default function EnterpriseScreen() {
  const router = useRouter();
  const session = useSession()!;
  const user = session.user!;
  const manager = user.role !== 'qc_inspector';
  const admin = user.role === 'plant_manager';
  const workspace = useWorkspace();
  const { plants, checklists } = useInspectionStore();
  const { colors } = useTheme();
  const { lang } = useI18n();
  const vi = lang === 'vi';
  const tr = (vn: string, en: string) => vi ? vn : en;
  const [tab, setTab] = useState('overview');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sessions, setSessions] = useState<z.infer<typeof SessionListSchema>['sessions']>([]);
  const [operations, setOperations] = useState<z.infer<typeof OperationsSchema> | null>(null);
  const [siteOpen, setSiteOpen] = useState(false);
  const [editingSite, setEditingSite] = useState<PlantSite>();
  const [siteForm, setSiteForm] = useState({ code: '', name: '', location: '', active: true });
  const [sopOpen, setSopOpen] = useState(false);
  const [editingSop, setEditingSop] = useState<ChecklistTemplate>();
  const [sopForm, setSopForm] = useState({ code: '', name: '', plantId: 'global', standard: 'Internal QC', category: 'visual', description: '', active: true, titles: [''] });
  const [versions, setVersions] = useState<{ version: number; publishedAt: string; data: { name: string } }[]>([]);
  const [versionOpen, setVersionOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleForm, setScheduleForm] = useState({ title: '', assetId: '', assigneeId: '', mode: 'surface' as TrainedInspectionMode, checklistId: '', firstRun: '', intervalHours: '24', dueHours: '8', instructions: '', priority: 'normal' as 'low' | 'normal' | 'high' | 'urgent' });
  const [reference, setReference] = useState(DEFAULT_REFERENCE);
  const statistics = workspace.snapshot?.statistics;
  const assets = workspace.snapshot?.assets ?? [];
  const users = workspace.snapshot?.users ?? [];
  const schedules = workspace.snapshot?.schedules ?? [];
  const muted = { color: colors.mutedForeground };
  const text = { color: colors.foreground };
  const execute = async (action: () => Promise<void>, success = tr('Đã lưu thay đổi.', 'Changes saved.')) => {
    setBusy(true); setError(''); setNotice('');
    try { await action(); setNotice(success); }
    catch (e) { setError(e instanceof Error ? e.message : 'Request failed'); }
    finally { setBusy(false); }
  };
  const refreshSessions = async () => setSessions(SessionListSchema.parse(await workspaceRequest(session.base, '/enterprise/sessions')).sessions);
  const refreshOperations = async () => setOperations(OperationsSchema.parse(await workspaceRequest(session.base, '/enterprise/operations')));
  useEffect(() => {
    if (tab === 'sessions') void refreshSessions().catch((e) => setError(String(e)));
    if (tab === 'service' && admin) void refreshOperations().catch((e) => setError(String(e)));
  }, [tab, admin]);
  const saveSite = () => execute(async () => {
    await workspace.mutate(editingSite ? `/enterprise/sites/${editingSite.id}` : '/enterprise/sites', { ...siteForm, ...(editingSite ? { revision: editingSite.revision } : {}) }, editingSite ? 'PUT' : 'POST');
    setSiteOpen(false);
  });
  const editSop = (sop?: ChecklistTemplate) => {
    setEditingSop(sop);
    setSopForm(sop ? { code: sop.code ?? '', name: sop.name, plantId: sop.plantId ?? 'global', standard: sop.standard, category: sop.category, description: sop.description, active: sop.active !== false, titles: sop.items.map((item) => item.title) }
      : { code: '', name: '', plantId: admin ? 'global' : plants[0]?.id ?? '', standard: 'Internal QC', category: 'visual', description: '', active: true, titles: [''] });
    setSopOpen(true);
  };
  const saveSop = () => execute(async () => {
    const items = sopForm.titles.map((title, index) => ({ id: editingSop?.items[index]?.id ?? `item-${index + 1}`, code: `QC-${index + 1}`, title: title.trim(), standard: sopForm.standard, required: true }));
    if (items.some((item) => !item.title)) throw new Error(tr('Nhập nội dung cho từng tiêu chí.', 'Enter a title for every checklist item.'));
    const { titles: _titles, ...fields } = sopForm;
    await workspace.mutate(editingSop ? `/enterprise/checklists/${editingSop.id}` : '/enterprise/checklists', { ...fields, plantId: sopForm.plantId === 'global' ? null : sopForm.plantId, items, ...(editingSop ? { revision: editingSop.revision } : {}) }, editingSop ? 'PUT' : 'POST');
    setSopOpen(false);
  }, tr('Đã xuất bản phiên bản checklist mới. Hồ sơ cũ được giữ nguyên.', 'Published a checklist version. Existing task snapshots are retained.'));
  const saveSchedule = () => execute(async () => {
    const checklist = checklists.find((item) => item.id === scheduleForm.checklistId);
    const deadline = new Date(scheduleForm.firstRun);
    if (!checklist || !Number.isFinite(deadline.getTime())) throw new Error(tr('Chọn checklist và thời điểm hợp lệ.', 'Choose a checklist and valid first run time.'));
    await workspace.mutate('/enterprise/schedules', { title: scheduleForm.title, assetId: scheduleForm.assetId, assigneeId: scheduleForm.assigneeId, mode: scheduleForm.mode, dueAt: deadline.toISOString(), intervalHours: Number(scheduleForm.intervalHours), dueHours: Number(scheduleForm.dueHours), priority: scheduleForm.priority, instructions: scheduleForm.instructions, checklistId: checklist.id, checklistVersion: checklist.version, checklistName: checklist.name, checklistItems: checklist.items.map(({ passed: _passed, ...item }) => item), assemblyTemplate: scheduleForm.mode === 'assembly' ? TemplateSchema.parse(reference) : null });
    setScheduleOpen(false);
  });
  const statusTitle = (key: string) => ({
    assigned: tr('Được giao', 'Assigned'),
    in_progress: tr('Đang thực hiện', 'In Progress'),
    submitted: tr('Chờ QA phê duyệt', 'Awaiting QA Review'),
    approved: tr('Đã phê duyệt', 'Approved'),
    changes_requested: tr('Yêu cầu kiểm tra lại', 'Reinspection Requested'),
    cancelled: tr('Đã hủy', 'Cancelled'),
  } as Record<string, string>)[key] ?? key.replace(/_/g, ' ');
  const statusVariant = (key: string): 'success' | 'warning' | 'destructive' | 'info' | 'secondary' =>
    key === 'approved' ? 'success' : key === 'submitted' || key === 'changes_requested' ? 'warning' : key === 'cancelled' ? 'destructive' : key === 'in_progress' ? 'info' : 'secondary';
  const tabs = [{ key: 'overview', label: tr('Tổng quan', 'Overview') }, { key: 'sites', label: tr('Nhà máy', 'Sites') }, ...(manager ? [{ key: 'sops', label: tr('Quy trình SOP', 'SOP / Checklists') }, { key: 'schedules', label: tr('Lịch định kỳ', 'Recurring inspections') }] : []), { key: 'sessions', label: tr('Phiên đăng nhập', 'Sessions') }, ...(admin ? [{ key: 'service', label: tr('Trạng thái dịch vụ', 'Service health') }] : [])];
  return <AppShell title={tr('Trung tâm điều hành', 'Operations center')} subtitle={tr('Vận hành theo phạm vi nhà máy và vai trò được cấp', 'Operations within your authorized sites and role')} rightActions={<View style={styles.row}><Button variant="outline" size="sm" loading={workspace.refreshing} onPress={workspace.refresh}>{tr('Làm mới', 'Refresh')}</Button><Button variant="ghost" size="sm" onPress={() => router.replace('/workspace')}>{tr('Nhiệm vụ', 'Tasks')}</Button></View>}>
    <View style={styles.stack}>
      <ButtonTabStrip
        value={tab}
        onValueChange={(next) => { setTab(next); setError(''); setNotice(''); }}
        items={tabs.map((item) => ({ value: item.key, label: item.label, testID: `enterprise-tab-${item.key}` }))}
      />
      {error && <Alert variant="destructive" title={tr('Thao tác thất bại', 'Action failed')} description={error} />}
      {notice && <Alert variant="success" title={tr('Hoàn tất', 'Done')} description={notice} />}
      {workspace.error && <Alert variant="warning" title={tr('Kết nối', 'Connection')} description={workspace.error} />}
      {tab === 'overview' && <>
        <View style={styles.row}>
          <StatCard title={tr('Nhà máy được phép', 'Authorized sites')} value={plants.length} tone="info" style={{ flex: 1, minWidth: 150 }} />
          <StatCard title={tr('Hồ sơ', 'Inspections')} value={statistics?.inspections ?? 0} style={{ flex: 1, minWidth: 150 }} />
          <StatCard title={tr('Chờ duyệt', 'Awaiting review')} value={statistics?.taskStatuses.submitted ?? 0} tone={(statistics?.taskStatuses.submitted ?? 0) > 0 ? 'warning' : 'default'} style={{ flex: 1, minWidth: 150 }} />
          <StatCard title={tr('Quá hạn', 'Overdue')} value={statistics?.overdue ?? 0} tone={(statistics?.overdue ?? 0) > 0 ? 'destructive' : 'success'} style={{ flex: 1, minWidth: 150 }} />
        </View>
        <Card><CardHeader bordered><CardTitle>{tr('Phân bổ trạng thái nhiệm vụ', 'Task pipeline breakdown')}</CardTitle></CardHeader><CardContent style={{ paddingTop: 14 }}><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>{Object.entries(statistics?.taskStatuses ?? {}).map(([status, count]) => <View key={status} style={{ flexGrow: 1, flexBasis: 240, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 11, borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.canvasSubtle }}><Text style={{ ...text, fontWeight: '500' }}>{statusTitle(status)}</Text><Badge variant={statusVariant(status)} dot>{count}</Badge></View>)}</View></CardContent></Card>
        <Alert variant="info" title={tr('Hồ sơ và truy vết', 'Evidence and traceability')} description={tr('Nhiệm vụ giữ snapshot checklist và số phiên bản. Bằng chứng đã ký không bị sửa khi xuất bản SOP mới. Kết quả AI cần QC xác nhận.', 'Tasks retain their checklist snapshot and version. Publishing a new SOP preserves signed evidence. AI findings require independent QC review.')} />
      </>}
      {tab === 'sites' && <>
        {admin && <Button testID="create-site" onPress={() => { setEditingSite(undefined); setSiteForm({ code: '', name: '', location: '', active: true }); setSiteOpen(true); }}>{tr('Thêm nhà máy', 'Add site')}</Button>}
        {plants.map((site) => <Card key={site.id}><CardHeader><CardTitle>{site.code} · {site.name}</CardTitle></CardHeader><CardContent style={styles.stack}><Text style={muted}>{site.location}</Text><Badge variant={site.active === false ? 'secondary' : 'success'}>{site.active === false ? tr('Đã lưu trữ', 'Archived') : tr('Hoạt động', 'Active')}</Badge>{admin && <Button variant="outline" onPress={() => { setEditingSite(site); setSiteForm({ code: site.code, name: site.name, location: site.location, active: site.active !== false }); setSiteOpen(true); }}>{tr('Sửa / lưu trữ', 'Edit / archive')}</Button>}</CardContent></Card>)}
      </>}
      {tab === 'sops' && manager && <>
        <Button testID="create-checklist" onPress={() => editSop()}>{tr('Tạo checklist', 'Create checklist')}</Button>
        {(workspace.snapshot?.checklists ?? []).map((sop) => <Card key={sop.id}><CardHeader><CardTitle>{sop.code} · {sop.name}</CardTitle></CardHeader><CardContent style={styles.stack}><Text style={muted}>v{sop.version} · {sop.items.length} {tr('tiêu chí', 'items')} · {plants.find((site) => site.id === sop.plantId)?.name ?? tr('Toàn tổ chức', 'Organization-wide')}</Text><Badge variant={sop.active === false ? 'secondary' : 'success'}>{sop.active === false ? tr('Ngừng dùng', 'Retired') : tr('Đã xuất bản', 'Published')}</Badge><View style={styles.row}>{(admin || sop.plantId) && <Button variant="outline" onPress={() => editSop(sop)}>{tr('Xuất bản phiên bản mới', 'Publish new version')}</Button>}<Button variant="outline" onPress={() => execute(async () => { const response = await workspaceRequest<{ versions: typeof versions }>(session.base, `/enterprise/checklists/${sop.id}/versions`); setVersions(response.versions); setVersionOpen(true); }, '')}>{tr('Lịch sử phiên bản', 'Version history')}</Button></View></CardContent></Card>)}
      </>}
      {tab === 'schedules' && manager && <>
        <Button testID="create-schedule" onPress={() => { setScheduleForm((previous) => ({ ...previous, checklistId: checklists[0]?.id ?? '' })); setScheduleOpen(true); }}>{tr('Lập lịch kiểm tra', 'Schedule recurring inspection')}</Button>
        <Text style={muted}>{tr('Lịch dùng giờ UTC; thời gian dưới đây hiển thị theo giờ thiết bị. Mỗi lần sinh việc lấy checklist đang xuất bản. Worker sẽ gộp các kỳ đã bỏ lỡ thành kỳ gần nhất.', 'Times display in your device timezone. Each generated task uses the current published checklist. Missed intervals coalesce to the latest due slot.')}</Text>
        {!schedules.length && <Text style={muted}>{tr('Chưa có lịch định kỳ.', 'No recurring schedules.')}</Text>}
        {schedules.map((schedule) => <Card key={schedule.id}><CardHeader><CardTitle>{schedule.title}</CardTitle></CardHeader><CardContent style={styles.stack}><Badge variant={schedule.active ? 'success' : 'secondary'}>{schedule.active ? tr('Đang chạy', 'Active') : tr('Tạm dừng', 'Paused')}</Badge><Text style={muted}>{tr('Kỳ tiếp theo', 'Next run')}: {new Date(schedule.nextRunAt).toLocaleString()} · {schedule.intervalHours}h · {tr('Hạn sau', 'Due after')} {schedule.dueHours}h</Text>{schedule.lastError && <Alert variant="warning" title={tr('Cần xử lý cấu hình', 'Configuration requires attention')} description={schedule.lastError} />}<Button variant="outline" disabled={busy} onPress={() => execute(() => workspace.mutate(`/enterprise/schedules/${schedule.id}`, { active: !schedule.active, revision: schedule.revision }, 'PATCH'))}>{schedule.active ? tr('Tạm dừng', 'Pause') : tr('Tiếp tục', 'Resume')}</Button></CardContent></Card>)}
      </>}
      {tab === 'sessions' && <>
        <Button variant="outline" disabled={busy} onPress={() => execute(refreshSessions, '')}>{tr('Cập nhật phiên', 'Refresh sessions')}</Button>
        {sessions.map((item) => <Card key={item.id}><CardContent style={{ ...styles.stack, paddingTop: 18 }}><Text style={text}>{item.device}</Text>{item.current && <Badge variant="success">{tr('Phiên hiện tại', 'Current session')}</Badge>}<Text style={muted}>{tr('Đăng nhập', 'Signed in')}: {new Date(item.createdAt).toLocaleString()}</Text><Text style={muted}>{tr('Hoạt động gần nhất', 'Last seen')}: {new Date(item.lastSeenAt).toLocaleString()}</Text><Button variant="destructive" disabled={busy} onPress={() => execute(async () => { await workspaceRequest(session.base, `/enterprise/sessions/${item.id}`, { method: 'DELETE' }); if (item.current) await session.logout().catch(() => {}); else await refreshSessions(); }, tr('Đã thu hồi phiên.', 'Session revoked.'))}>{tr('Thu hồi phiên', 'Revoke session')}</Button></CardContent></Card>)}
      </>}
      {tab === 'service' && admin && <>
        <Button variant="outline" disabled={busy} onPress={() => execute(refreshOperations, '')}>{tr('Cập nhật trạng thái', 'Refresh service status')}</Button>
        {operations && <Card><CardHeader bordered><CardTitle>{vi ? 'Trạng thái dịch vụ vận hành' : 'FastAPI · PostgreSQL'}</CardTitle></CardHeader><CardContent style={[styles.stack, { paddingTop: 14 }]}><Badge variant={operations.worker.healthy ? 'success' : 'warning'}>{operations.worker.healthy ? tr('Tiến trình lịch định kỳ hoạt động tốt', 'Worker healthy') : tr('Tiến trình lịch định kỳ tạm dừng', 'Worker heartbeat missing')}</Badge><Text style={muted}>{tr('Cập nhật gần nhất', 'Last heartbeat')}: {operations.worker.lastSeenAt ? new Date(operations.worker.lastSeenAt).toLocaleString() : '—'}</Text><Text style={text}>{operations.activeSessions} {tr('phiên đăng nhập đang mở', 'active sessions')}</Text>{Object.entries(operations.counts).map(([key, count]) => <View key={key} style={styles.row}><Text style={{ ...muted, flex: 1 }}>{vi ? ({ users: 'Tài khoản nhân sự', assets: 'Thiết bị đã đăng ký', tasks: 'Nhiệm vụ kiểm định', inspections: 'Biên bản đã lưu', audit: 'Sự kiện nhật ký' } as Record<string, string>)[key] ?? key : key}</Text><Text style={text}>{count}</Text></View>)}{!vi && <><Text style={text}>Database migrations</Text>{operations.migrations.map((item) => <Text key={item.version} style={muted}>v{item.version} · {item.name} · {new Date(item.installedAt).toLocaleString()}</Text>)}</>}</CardContent></Card>}
      </>}
    </View>
    <Dialog open={siteOpen} onOpenChange={setSiteOpen} title={tr('Nhà máy', 'Site')}><View style={styles.stack}>{(['code', 'name', 'location'] as const).map((key) => <Input key={key} testID={`site-${key}`} label={key === 'code' ? tr('Mã', 'Code') : key === 'name' ? tr('Tên', 'Name') : tr('Địa điểm', 'Location')} value={siteForm[key]} onChangeText={(value) => setSiteForm((previous) => ({ ...previous, [key]: value }))} />)}<Switch label={tr('Đang hoạt động', 'Active')} checked={siteForm.active} onCheckedChange={(active) => setSiteForm((previous) => ({ ...previous, active }))} />{error && <Alert variant="destructive" title="Error" description={error} />}<Button testID="save-site" loading={busy} onPress={saveSite}>{tr('Lưu nhà máy', 'Save site')}</Button></View></Dialog>
    <Dialog open={sopOpen} onOpenChange={setSopOpen} title={tr('Xuất bản checklist', 'Publish checklist')}><View style={styles.stack}>
      {(['code', 'name', 'standard', 'description'] as const).map((key) => <Input key={key} testID={`sop-${key}`} label={key} value={sopForm[key]} onChangeText={(value) => setSopForm((previous) => ({ ...previous, [key]: value }))} />)}
      <Select label={tr('Phạm vi', 'Scope')} value={sopForm.plantId} disabled={Boolean(editingSop)} options={[...(admin ? [{ value: 'global', label: tr('Toàn tổ chức', 'Organization-wide') }] : []), ...plants.filter((site) => site.active !== false).map((site) => ({ value: site.id, label: site.name }))]} onValueChange={(plantId) => setSopForm((previous) => ({ ...previous, plantId }))} />
      {sopForm.titles.map((title, index) => <Input key={index} testID={`sop-item-${index}`} label={`${tr('Tiêu chí bắt buộc', 'Required check')} ${index + 1}`} value={title} onChangeText={(value) => setSopForm((previous) => ({ ...previous, titles: previous.titles.map((item, i) => i === index ? value : item) }))} />)}
      <Button variant="outline" disabled={sopForm.titles.length >= 40} onPress={() => setSopForm((previous) => ({ ...previous, titles: [...previous.titles, ''] }))}>{tr('Thêm tiêu chí', 'Add check')}</Button><Switch label={tr('Cho phép dùng cho nhiệm vụ mới', 'Available for new assignments')} checked={sopForm.active} onCheckedChange={(active) => setSopForm((previous) => ({ ...previous, active }))} />{error && <Alert variant="destructive" title="Error" description={error} />}<Button testID="save-checklist" loading={busy} onPress={saveSop}>{tr('Xuất bản', 'Publish')}</Button>
    </View></Dialog>
    <Dialog open={versionOpen} onOpenChange={setVersionOpen} title={tr('Lịch sử phiên bản', 'Checklist version history')}><View style={styles.stack}>{versions.map((item) => <Text key={item.version} style={text}>v{item.version} · {item.data.name} · {new Date(item.publishedAt).toLocaleString()}</Text>)}</View></Dialog>
    <Dialog open={scheduleOpen} onOpenChange={setScheduleOpen} title={tr('Lịch kiểm tra định kỳ', 'Recurring inspection')}><View style={styles.stack}>
      <Input testID="schedule-title" label={tr('Tên lịch', 'Schedule title')} value={scheduleForm.title} onChangeText={(title) => setScheduleForm((previous) => ({ ...previous, title }))} />
      <Select testID="schedule-asset" label={tr('Thiết bị / mẫu', 'Equipment / specimen')} value={scheduleForm.assetId} options={assets.filter((item) => item.active !== false).map((item) => ({ value: item.id, label: `${item.code} · ${item.name}` }))} onValueChange={(assetId) => setScheduleForm((previous) => ({ ...previous, assetId }))} />
      <Select testID="schedule-assignee" label={tr('Nhân viên', 'Inspector')} value={scheduleForm.assigneeId} options={users.filter((item) => item.active).map((item) => ({ value: item.id, label: item.name }))} onValueChange={(assigneeId) => setScheduleForm((previous) => ({ ...previous, assigneeId }))} />
      <Select label={tr('Nhóm AI', 'Inspection mode')} value={scheduleForm.mode} options={MODES.map((mode) => ({ value: mode, label: mode }))} onValueChange={(mode) => setScheduleForm((previous) => ({ ...previous, mode }))} />
      <Select label="Checklist" value={scheduleForm.checklistId} options={checklists.map((item) => ({ value: item.id, label: `${item.name} · v${item.version}` }))} onValueChange={(checklistId) => setScheduleForm((previous) => ({ ...previous, checklistId }))} />
      <Input testID="schedule-first-run" label={tr('Lần đầu (YYYY-MM-DDTHH:mm, giờ địa phương)', 'First run (YYYY-MM-DDTHH:mm, local time)')} value={scheduleForm.firstRun} onChangeText={(firstRun) => setScheduleForm((previous) => ({ ...previous, firstRun }))} />
      <Input label={tr('Lặp lại sau (giờ)', 'Repeat every (hours)')} keyboardType="number-pad" value={scheduleForm.intervalHours} onChangeText={(intervalHours) => setScheduleForm((previous) => ({ ...previous, intervalHours }))} />
      <Input label={tr('Hạn hoàn thành sau khi giao (giờ)', 'Due after assignment (hours)')} keyboardType="number-pad" value={scheduleForm.dueHours} onChangeText={(dueHours) => setScheduleForm((previous) => ({ ...previous, dueHours }))} />
      {scheduleForm.mode === 'assembly' && <AssemblyTemplateEditor value={reference} onChange={setReference} disabled={busy} />}
      {error && <Alert variant="destructive" title="Error" description={error} />}<Button testID="save-schedule" loading={busy} disabled={!scheduleForm.title || !scheduleForm.assetId || !scheduleForm.assigneeId} onPress={saveSchedule}>{tr('Lưu lịch', 'Save schedule')}</Button>
    </View></Dialog>
  </AppShell>;
}
const styles = StyleSheet.create({ stack: { gap: 14 }, row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 } });
