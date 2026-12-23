import { enableNativeNotifications } from '@/services/nativeNotifications';
import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View, Platform, useWindowDimensions } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { AppShell } from '@/components/layout/AppShell';
import { Alert, Badge, Button, ButtonTabStrip, Card, CardContent, CardHeader, CardTitle, Input, Select, Switch } from '@/components/ui';
import { EvidencePhoto } from '@/components/inspection/EvidencePhoto';
import { useTheme } from '@/theme/ThemeProvider';
import { useI18n } from '@/i18n/I18nProvider';
import { useSession } from '@/store/SessionContext';
import { useWorkspace } from '@/store/WorkspaceContext';
import { useInspectionStore } from '@/store/InspectionContext';
import { loadTrainedSamples, prepareInspectionImage } from '@/services/trainedInspection';
import { workspaceRequest } from '@/services/workspaceApi';
import { downloadProductFile } from '@/services/productApi';
import type { DetectedDefect, TrainedInspectionMode } from '@/types/inspection';

type Preview = { code: string; status: string; defects: DetectedDefect[]; evidence: { id: string | null; angle: string; imageUri: string }[] };
type Order = { id: string; inspectionId: string; inspectionCode: string; assetId: string; assetName: string; assigneeId: string; assigneeName: string; dueAt: string; status: string; revision: number; instructions: string; plantId?:string; priority?:string; retestTaskId: string | null; retestTaskStatus?: string | null; defects: {id:string; label:string; severity:string}[]; before?: Preview; after?: Preview; repairImageUri?: string; repairNote?: string; events: { id:string; time:string; actor:string; action:string; note:string }[] };
type Counts = { predictions: number; confirmed: number; rejected: number; corrected: number; manual: number };
type Analytics = { totals: Counts; rows: (Counts & { mode: string; modelVersion: string; category: string; inspectionIds:string[] })[]; trend: (Counts & {date:string})[] };
type Feedback = { inspectionId:string; code:string; evidenceId:string; angle:string; sampleName?:string; mode:string; modelVersion:string; findings:number; manual:number; approved:boolean };
type Timeline = { hasMore:boolean; events: { time:string; title:string; detail:string; inspectionId?:string; workOrderId?:string }[]; risk:{ score:number|null; level:string; severityPoints:number; overduePoints:number; repeatPoints:number } };
const modes: TrainedInspectionMode[] = ['surface','structure','assembly','electrical'];
const options = (values: string[]) => values.map((value) => ({ value, label: value }));

export default function ProductScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ orderId?:string; assetId?:string; tab?:string }>();
  const { base, user } = useSession()!;
  const { snapshot, refresh } = useWorkspace();
  const { inspections } = useInspectionStore();
  const { lang } = useI18n();
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const vi = lang === 'vi';
  const tr = (vn:string,en:string) => vi ? vn : en;
  const manager = user?.role !== 'qc_inspector';
  const [tab, setTab] = useState(params.tab ?? 'maintenance');
  const [orders, setOrders] = useState<Order[]>([]);
  const [selected, setSelected] = useState<Order>();
  const [filter,setFilter] = useState('all');
  const [orderSite,setOrderSite] = useState('all');
  const [overdueOnly,setOverdueOnly] = useState(false);
  const [urgentOnly,setUrgentOnly] = useState(false);
  const [sourceId,setSourceId] = useState('');
  const [assignee,setAssignee] = useState('');
  const [reinspectAssignee,setReinspectAssignee] = useState('');
  const [instructions,setInstructions] = useState('');
  const timelineReq = useRef(0);
  const [note,setNote] = useState('');
  const [repairImage,setRepairImage] = useState('');
  const [beforeIndex,setBeforeIndex] = useState(0);
  const [afterIndex,setAfterIndex] = useState(0);
  const [days,setDays] = useState('2');
  const [analytics,setAnalytics] = useState<Analytics>();
  const [mode,setMode] = useState('all');
  const [plant,setPlant] = useState('all');
  const [since,setSince] = useState('');
  const [modelFilter,setModelFilter] = useState('');
  const [includeDemo,setIncludeDemo] = useState(false);
  const [feedback,setFeedback] = useState<Feedback[]>([]);
  const [verified,setVerified] = useState(false);
  const [exportMode,setExportMode] = useState<TrainedInspectionMode>('surface');
  const [assetId,setAssetId] = useState(params.assetId ?? '');
  const [timeline,setTimeline] = useState<Timeline>();
  const [ranking,setRanking] = useState<{assetId:string;code:string;name:string;score:number|null;level:string}[]>([]);
  const [demoSite,setDemoSite] = useState('');
  const [catalog,setCatalog] = useState<{ mode:TrainedInspectionMode; count:number; profile?:string }[]>([]);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const foreground = { color: colors.foreground };
  const muted = { color: colors.mutedForeground };
  const users = (snapshot?.users ?? []).filter(item => item.active);
  const assets = snapshot?.assets ?? [];
  const execute = async (action: () => Promise<void>) => {
    setBusy(true); setError(''); setNotice('');
    try { await action(); } catch (e) { setError(e instanceof Error ? e.message : 'Request failed'); }
    finally { setBusy(false); }
  };
  const orderStatusLabel = (status: string) => ({
    all: tr('Tất cả', 'All'),
    assigned: tr('Đã giao', 'Assigned'),
    in_progress: tr('Đang sửa', 'In progress'),
    awaiting_reinspection: tr('Chờ tái kiểm định', 'Awaiting reinspection'),
    reinspection: tr('Đang tái kiểm định', 'Reinspection'),
    closed: tr('Đã đóng', 'Closed'),
  } as Record<string, string>)[status] ?? status.replace(/_/g, ' ');
  const taskStatusLabel = (status: string) => ({
    assigned: tr('Chờ QC thực hiện', 'Assigned'),
    in_progress: tr('QC đang thực hiện', 'In progress'),
    submitted: tr('Chờ QA duyệt', 'Awaiting QA approval'),
    approved: tr('Đã duyệt', 'Approved'),
    changes_requested: tr('Cần kiểm tra lại', 'Changes requested'),
    cancelled: tr('Đã hủy', 'Cancelled'),
  } as Record<string, string>)[status] ?? status;
  const kpiLabel = (key: string) => ({
    predictions: tr('Dự đoán AI', 'Predictions'),
    confirmed: tr('Xác nhận đúng', 'Confirmed'),
    rejected: tr('Bác bỏ', 'Rejected'),
    corrected: tr('Hiệu chỉnh', 'Corrected'),
    manual: tr('QC bổ sung', 'Manual QC'),
  } as Record<string, string>)[key] ?? key;
  const riskLabel = (level: string) => ({
    low: tr('Thấp', 'Low'),
    medium: tr('Trung bình', 'Medium'),
    high: tr('Cao', 'High'),
    unknown: tr('Chưa có dữ liệu', 'Unknown'),
  } as Record<string, string>)[level] ?? level;
  const reloadOrders = async () => setOrders((await workspaceRequest<{ orders:Order[] }>(base, '/work-orders')).orders);
  const openOrder = async (id:string) => {
    setSelected((await workspaceRequest<{order: Order}>(base, `/work-orders/${encodeURIComponent(id)}`)).order);
    setNote(''); setRepairImage(''); setBeforeIndex(0); setAfterIndex(0); setReinspectAssignee('');
  };
  const reloadAnalytics = async () => {
    const query = new URLSearchParams();
    if (mode !== 'all') query.set('mode',mode);
    if (plant !== 'all') query.set('plant',plant);
    if (since) query.set('since',since);
    if (modelFilter) query.set('model',modelFilter);
    query.set('include_demo',String(includeDemo));
    setAnalytics(await workspaceRequest<Analytics>(base,`/analytics/ai?${query}`));
  };
  const reloadFeedback = async () => setFeedback((await workspaceRequest<{items:Feedback[]}>(base,'/feedback')).items);
  const loadTimeline = async (append=false) => {
    const token = ++timelineReq.current;
    const requestedAssetId = assetId;
    if (!append) setTimeline(undefined);
    const [nextTimeline, nextRanking] = await Promise.all([
      requestedAssetId
        ? workspaceRequest<Timeline>(base, `/assets/${encodeURIComponent(requestedAssetId)}/timeline?offset=${append ? timeline?.events.length ?? 0 : 0}`)
        : Promise.resolve(undefined),
      workspaceRequest<{assets:typeof ranking}>(base, '/assets/risk-ranking'),
    ]);
    if (token !== timelineReq.current) return;
    if (nextTimeline) {
      setTimeline((previous) => append && previous ? { ...nextTimeline, events: [...previous.events, ...nextTimeline.events] } : nextTimeline);
    }
    setRanking(nextRanking.assets);
  };
  useEffect(() => {
    void execute(async () => {
      if (tab === 'maintenance') { await reloadOrders(); if (params.orderId) await openOrder(params.orderId); }
      if (tab === 'analytics') await reloadAnalytics();
      if (tab === 'feedback' && manager) await reloadFeedback();
      if (tab === 'demo') {
        const rows = await Promise.all(modes.map(async mode=>({mode,count:(await loadTrainedSamples(base,mode)).length})));
        setCatalog([...rows,{mode:'surface',profile:'expanded',count:(await loadTrainedSamples(base,'surface','expanded')).length}]);
      }
    });
  }, [tab,base]);
  useEffect(() => {
    if (tab !== 'timeline') return;
    void execute(() => loadTimeline(false));
  }, [assetId, tab, base]);
  const createOrder = () => execute(async () => {
    if (!Number.isInteger(Number(days)) || Number(days)<1 || Number(days)>90) throw new Error('Choose 1–90 days.');
    await workspaceRequest(base,'/work-orders',{method:'POST',body:JSON.stringify({inspectionId:sourceId,assigneeId:assignee,instructions:instructions.trim(),dueAt:new Date(Date.now()+Number(days)*86400000).toISOString()})});
    await reloadOrders(); await refresh(); setInstructions(''); setSourceId('');
  });
  const action = (name:string) => execute(async () => {
    if (!selected) return;
    await workspaceRequest(base,`/work-orders/${selected.id}/actions`,{method:'POST',body:JSON.stringify({action:name,revision:selected.revision,note, ...(name==='submit' ? {repairImageUri:repairImage}:{}),...(name==='reinspect'&&reinspectAssignee?{inspectorId:reinspectAssignee}:{})})});
    await reloadOrders(); await openOrder(selected.id); await refresh();
  });
  const chooseRepair = () => execute(async () => {
    const picked = await ImagePicker.launchImageLibraryAsync({mediaTypes:['images'],quality:.85});
    if (!picked.canceled) setRepairImage((await prepareInspectionImage(picked.assets[0].uri)).uri);
  });
  const orderPreview = (preview: Preview|undefined, index:number, setIndex:(value:number)=>void, title:string) => preview && <View style={styles.panel}>
    <Text style={foreground}>{title} · {preview.code} · {preview.status}</Text>
    <Select label={tr('Góc chụp','View')} value={String(index)} options={preview.evidence.map((item,i)=>({value:String(i),label:item.angle}))} onValueChange={(value)=>setIndex(Number(value))} />
    {preview.evidence[index] && <EvidencePhoto uri={preview.evidence[index].imageUri} defects={preview.defects.filter(d => (d.evidenceId ?? null) === preview.evidence[index].id)} />}
  </View>;
  const modeLabel = (value: string) => ({
    all: tr('Tất cả nhóm', 'All modes'),
    surface: tr('Bề mặt kim loại', 'Surface'),
    structure: tr('Cấu trúc chi tiết', 'Structure'),
    assembly: tr('Kiểm tra lắp ráp', 'Assembly'),
    electrical: tr('Đầu nối điện', 'Electrical'),
  } as Record<string, string>)[value] ?? value;
  const tabs = [{value:'maintenance',label:tr('Bảo trì','Maintenance')},{value:'analytics',label:tr('Chất lượng kiểm định','AI & QC')},{value:'timeline',label:tr('Lịch sử thiết bị','Asset timeline')},...(manager?[{value:'feedback',label:tr('Dữ liệu huấn luyện','Feedback dataset')}]:[]),{value:'demo',label:tr('Bộ mẫu thử nghiệm','Demo Center')}];

  const isWideForm = width >= 860;

  return <AppShell title={tr('Kiểm định và bảo trì','Inspection & maintenance')} subtitle={tr('Quy trình chất lượng và tái kiểm định','Quality and reinspection workflow')} rightActions={<Button variant="outline" size="sm" onPress={()=>router.push('/workspace')}>{tr('Nhiệm vụ','Workspace')}</Button>}>
    <View style={styles.stack}>
      <ButtonTabStrip items={tabs} value={tab} disabled={busy} onValueChange={setTab} />
      {Platform.OS !== 'web' && <Button size="sm" variant="outline" onPress={()=>execute(async()=>{
        const status = await enableNativeNotifications(base, user?.id);
        if (!status.permissionGranted) setNotice(tr('Chưa được cấp quyền thông báo.', 'Notification permission not granted.'));
        else if (status.remotePushRegistered) setNotice(tr('Đã bật thông báo cục bộ và push thiết bị.', 'Local and remote push notifications enabled.'));
        else setNotice(tr('Đã bật thông báo cục bộ; push từ xa chưa sẵn sàng.', 'Local notifications enabled; remote push is not configured.'));
      })}>{tr('Bật thông báo trên điện thoại','Enable device notifications')}</Button>}
      {error && <Alert variant="destructive" title={tr('Không thể hoàn thành','Request failed')} description={error}/>}
      {notice && <Alert variant="success" title={tr('Đã hoàn thành','Completed')} description={notice}/>}
      {tab==='maintenance' && <>
        {manager && <Card><CardHeader bordered><CardTitle>{tr('Giao việc sửa chữa','Assign repair')}</CardTitle></CardHeader><CardContent style={[styles.stack, { paddingTop: 14 }]}>
          <View style={{ flexDirection: isWideForm ? 'row' : 'column', gap: 12, alignItems: isWideForm ? 'flex-start' : 'stretch' }}>
            <View style={{ flex: isWideForm ? 1.6 : undefined }}>
              <Select testID="repair-source" label={tr('Hồ sơ không đạt đã phê duyệt','Approved failed inspection')} value={sourceId} options={inspections.filter(r=>r.approvalStatus==='approved'&&r.status==='fail'&&r.ncrStatus!=='verified'&&!orders.some(o=>o.inspectionId===r.id)).map(r=>({value:r.id,label:`${r.code} · ${r.assetName}`}))} onValueChange={setSourceId}/>
            </View>
            <View style={{ flex: isWideForm ? 1.1 : undefined }}>
              <Select testID="repair-assignee" label={tr('Người thực hiện','Assignee')} value={assignee} options={users.map(u=>({value:u.id,label:u.name}))} onValueChange={setAssignee}/>
            </View>
            <View style={{ width: isWideForm ? 160 : '100%' }}>
              <Input label={tr('Hạn xử lý (ngày)','Due in days')} keyboardType="number-pad" value={days} onChangeText={setDays}/>
            </View>
          </View>
          <Input testID="repair-instructions" label={tr('Hướng dẫn sửa chữa','Repair instructions')} placeholder={tr('Mô tả hạng mục cần khắc phục và tiêu chí nghiệm thu…', 'Describe required remediation steps and acceptance criteria…')} value={instructions} onChangeText={setInstructions} multiline/>
          <View style={styles.row}>
            <Button testID="create-work-order" disabled={busy||!sourceId||!assignee||!instructions.trim()} onPress={createOrder}>{tr('Tạo lệnh sửa chữa','Create work order')}</Button>
          </View>
        </CardContent></Card>}
        <Card><CardHeader bordered right={<Button variant="outline" size="sm" loading={busy} onPress={()=>execute(reloadOrders)}>{tr('Làm mới','Refresh')}</Button>}><CardTitle>{tr('Lệnh sửa chữa','Work orders')} · {orders.length}</CardTitle></CardHeader><CardContent style={[styles.stack, { paddingTop: 14 }]}>
          <View style={{ flexDirection: isWideForm ? 'row' : 'column', gap: 12, alignItems: isWideForm ? 'flex-end' : 'stretch' }}>
            <View style={{ flex: isWideForm ? 1 : undefined }}>
              <Select label={tr('Trạng thái','Status')} value={filter} options={['all','assigned','in_progress','awaiting_reinspection','reinspection','closed'].map((value)=>({value,label:orderStatusLabel(value)}))} onValueChange={setFilter}/>
            </View>
            <View style={{ flex: isWideForm ? 1 : undefined }}>
              <Select label={tr('Nhà máy','Site')} value={orderSite} options={[{value:'all',label:tr('Tất cả','All')},...(snapshot?.sites??[]).map(site=>({value:site.id,label:site.name}))]} onValueChange={setOrderSite}/>
            </View>
            <View style={[styles.row, { paddingBottom: isWideForm ? 6 : 0, gap: 14 }]}>
              <Switch label={tr('Quá hạn','Overdue')} checked={overdueOnly} onCheckedChange={setOverdueOnly}/>
              <Switch label={tr('Khẩn cấp','Urgent')} checked={urgentOnly} onCheckedChange={setUrgentOnly}/>
            </View>
          </View>
          {(() => {
            const filteredOrders = orders.filter(o=>(filter==='all'||o.status===filter)&&(orderSite==='all'||o.plantId===orderSite)&&(!overdueOnly||o.status!=='closed'&&new Date(o.dueAt)<new Date())&&(!urgentOnly||o.priority==='urgent'));
            if (!orders.length) return <View style={{ paddingVertical: 14 }}><Text style={muted}>{tr('Chưa có lệnh sửa chữa','No work orders')}</Text></View>;
            if (!filteredOrders.length) return <View style={styles.row}><Text style={muted}>{tr('Không có lệnh sửa chữa khớp bộ lọc.','No work orders match the current filters.')}</Text><Button size="sm" variant="outline" onPress={()=>{setFilter('all');setOrderSite('all');setOverdueOnly(false);setUrgentOnly(false);}}>{tr('Xóa bộ lọc','Clear filters')}</Button></View>;
            return filteredOrders.map(o=><View key={o.id} style={[styles.listRow,{borderColor:colors.border}]}><View style={{flex:1,minWidth:160,gap:5}}><Text style={[foreground, { fontWeight: '600' }]}>{o.assetName} · {o.inspectionCode}</Text><Text style={muted}>{o.assigneeName} · {new Date(o.dueAt).toLocaleDateString()} · {o.priority??'normal'}</Text></View><Badge variant={o.status==='closed'?'success':'warning'}>{orderStatusLabel(o.status)}</Badge><Button size="sm" variant="outline" disabled={busy} onPress={()=>execute(()=>openOrder(o.id))}>{tr('Chi tiết','Details')}</Button></View>);
          })()}
        </CardContent></Card>
        {selected && <Card><CardHeader><CardTitle>{selected.assetName} · {orderStatusLabel(selected.status)}</CardTitle></CardHeader><CardContent style={styles.stack}>
          <Text style={foreground}>{selected.instructions}</Text>
          {selected.defects.map(d=><Text key={d.id} style={muted}>{d.severity} · {d.label}</Text>)}
          <View style={{flexDirection:width>=900?'row':'column',gap:14}}>{orderPreview(selected.before,beforeIndex,setBeforeIndex,tr('Trước sửa chữa','Before repair'))}{orderPreview(selected.after,afterIndex,setAfterIndex,tr('Tái kiểm định','Reinspection'))}</View>
          {selected.repairImageUri && <><Text style={foreground}>{tr('Ảnh sau sửa chữa','Repair evidence')} · {selected.repairNote}</Text><View style={{maxWidth:500}}><EvidencePhoto uri={selected.repairImageUri} defects={[]}/></View></>}
          <Input testID="repair-note" label={tr('Ghi chú thực hiện / xác minh','Repair / verification notes')} value={note} onChangeText={setNote} multiline/>
          {selected.assigneeId===user?.id && selected.status==='assigned' && <Button disabled={busy} onPress={()=>action('start')}>{tr('Bắt đầu sửa chữa','Start repair')}</Button>}
          {selected.assigneeId===user?.id && selected.status==='in_progress' && <><Button variant="outline" onPress={chooseRepair} disabled={busy}>{tr('Tải ảnh sau sửa','Upload repair photo')}</Button>{repairImage && <View style={{maxWidth:450}}><EvidencePhoto uri={repairImage} defects={[]}/></View>}<Button disabled={busy||!repairImage||!note.trim()} onPress={()=>action('submit')}>{tr('Gửi chờ tái kiểm định','Submit for reinspection')}</Button></>}
          {manager && (selected.status==='awaiting_reinspection' || (selected.status==='reinspection' && selected.retestTaskStatus==='cancelled')) && <><Select label={tr('Kiểm định viên (mặc định người cũ)','Reinspector (default original)')} value={reinspectAssignee} options={users.map(u=>({value:u.id,label:u.name}))} onValueChange={setReinspectAssignee}/><Button disabled={busy} onPress={()=>action('reinspect')}>{tr('Tạo nhiệm vụ tái kiểm định','Assign reinspection')}</Button></>}
          {selected.retestTaskId && <View style={styles.row}>{selected.retestTaskStatus && <Badge variant={selected.retestTaskStatus==='approved'?'success':selected.retestTaskStatus==='cancelled'?'destructive':'warning'}>{taskStatusLabel(selected.retestTaskStatus)}</Badge>}<Button variant="outline" onPress={()=>router.push({pathname:'/workspace',params:{taskId:selected.retestTaskId!}})}>{tr('Mở nhiệm vụ tái kiểm định','Open reinspection task')}</Button></View>}
          {manager && selected.status==='reinspection' && selected.retestTaskStatus!=='approved' && <Text style={muted}>{tr('Cần QA phê duyệt nhiệm vụ tái kiểm định trước khi đóng hoặc mở lại NCR.','QA must approve the reinspection task before closing or reopening this NCR.')}</Text>}
          {manager && selected.status==='reinspection' && <View style={styles.row}><Button disabled={busy||!note.trim()||selected.retestTaskStatus!=='approved'||selected.after?.status!=='pass'} onPress={()=>action('close')}>{tr('Xác minh và đóng NCR','Verify & close NCR')}</Button><Button variant="outline" disabled={busy||!note.trim()||selected.retestTaskStatus!=='approved'||selected.after?.status!=='fail'} onPress={()=>action('reopen')}>{tr('Yêu cầu sửa lại','Reopen repair')}</Button></View>}
          {selected.events.slice().reverse().map(event=><Text key={event.id} style={muted}>{new Date(event.time).toLocaleString()} · {event.actor} · {event.action} · {event.note}</Text>)}
        </CardContent></Card>}
      </>}
      {tab==='analytics' && <Card><CardHeader bordered><CardTitle>{tr('Thống kê thẩm định chất lượng','AI/QC review metrics')}</CardTitle></CardHeader><CardContent style={[styles.stack, { paddingTop: 14 }]}>
        <View style={{ flexDirection: isWideForm ? 'row' : 'column', gap: 12 }}>
          <View style={styles.panel}><Select label={tr('Nhà máy','Site')} value={plant} onValueChange={setPlant} options={[{value:'all',label:tr('Tất cả','All')},...(snapshot?.sites??[]).map(site=>({value:site.id,label:site.name}))]}/></View>
          <View style={styles.panel}><Select label={tr('Nhóm kiểm tra','Mode')} value={mode} options={['all',...modes].map((v)=>({value:v,label:modeLabel(v)}))} onValueChange={setMode}/></View>
          <View style={styles.panel}><Input label={tr('Từ ngày (YYYY-MM-DD)','From date (YYYY-MM-DD)')} placeholder="2026-12-01" value={since} onChangeText={setSince}/></View>
          {!vi && <View style={styles.panel}><Input label="Model version (exact)" placeholder="InspectAI-YOLO11/..." value={modelFilter} onChangeText={setModelFilter}/></View>}
        </View>
        <View style={[styles.row, { justifyContent: 'space-between' }]}>
          <Switch label={tr('Bao gồm dữ liệu mẫu thử nghiệm','Include demo & held-out sample records')} checked={includeDemo} onCheckedChange={setIncludeDemo}/>
          <Button size="sm" loading={busy} onPress={()=>execute(reloadAnalytics)}>{tr('Áp dụng bộ lọc','Apply filters')}</Button>
        </View>
        {analytics && <><View style={styles.row}>{Object.entries(analytics.totals).map(([key,value])=><View key={key} testID={`ai-count-${key}`} style={[styles.kpi,{borderColor:colors.border}]}><Text style={muted}>{kpiLabel(key)}</Text><Text style={[foreground,{fontSize:26,fontWeight:'700'}]}>{value}</Text></View>)}</View>
          <Text style={foreground}>{tr('AI khớp QC','AI/QC agreement')}: {analytics.totals.predictions?((analytics.totals.confirmed/analytics.totals.predictions)*100).toFixed(1)+'%':'N/A'}</Text><Text style={muted}>{tr('Thống kê hồ sơ đã QA duyệt; không phải mAP của tập test.','QA-approved operational reviews; separate from held-out test mAP.')}</Text>
          <Text style={[foreground,{fontWeight:'600'}]}>{tr('Diễn biến theo ngày','Daily review trend')}</Text>
          {analytics.trend.slice(-14).map(day=><View key={day.date} style={styles.row}><Text style={[muted,{minWidth:94}]}>{day.date}</Text><View style={{flex:1,height:12,borderRadius:4,backgroundColor:colors.muted,overflow:'hidden',flexDirection:'row'}}>{day.predictions>0&&<><View style={{width:`${day.confirmed/day.predictions*100}%`,backgroundColor:'#16a34a'}}/><View style={{width:`${day.rejected/day.predictions*100}%`,backgroundColor:'#dc2626'}}/><View style={{width:`${day.corrected/day.predictions*100}%`,backgroundColor:'#d97706'}}/></>}</View><Text style={muted}>{day.predictions} · +{day.manual}</Text></View>)}
          {analytics.rows.map(r=><View key={r.mode+r.modelVersion+r.category} style={[styles.listRow,{borderColor:colors.border}]}><View style={{flex:1}}><Text style={foreground}>{r.category.replace(/_/g,' ')}</Text><Text style={muted}>{r.mode} · {r.modelVersion}</Text></View><Text style={foreground}>{r.confirmed}/{r.predictions} · ±{r.corrected} · +{r.manual}</Text>{r.inspectionIds[0]&&<Button variant="outline" size="sm" onPress={()=>router.push(`/inspection/${r.inspectionIds[0]}`)}>{tr('Xem hồ sơ','View record')}</Button>}</View>)}
        </>}
      </CardContent></Card>}
      {tab==='timeline' && <Card><CardHeader><CardTitle>{tr('Lịch sử và rủi ro thiết bị','Asset history & risk')}</CardTitle></CardHeader><CardContent style={styles.stack}>
        <Select label={tr('Thiết bị','Equipment')} value={assetId} options={assets.map(a=>({value:a.id,label:`${a.code} · ${a.name}`}))} onValueChange={setAssetId}/>
        {ranking.length>0&&<><Text style={[foreground,{fontWeight:'600'}]}>{tr('Thiết bị ưu tiên','Risk priority')}</Text>{ranking.slice(0,10).map(item=><View key={item.assetId} style={styles.listRow}><Text style={[foreground,{flex:1}]}>{item.code} · {item.name}</Text><Badge variant={item.level==='high'?'destructive':'outline'}>{riskLabel(item.level)} · {item.score??'N/A'}</Badge><Button size="sm" variant="outline" onPress={()=>setAssetId(item.assetId)}>{tr('Lịch sử','History')}</Button></View>)}</>}
        {timeline && <><View style={styles.row}><Badge variant={timeline.risk.level==='high'?'destructive':timeline.risk.level==='unknown'?'outline':'success'}>{riskLabel(timeline.risk.level)}</Badge><Text style={[foreground,{fontWeight:'700',fontSize:24}]}>{timeline.risk.score??'N/A'}/100</Text></View><Text style={muted}>{tr('Lỗi đang mở / quá hạn / lặp lại','Open defects / overdue / repeated')}: {timeline.risk.severityPoints} / {timeline.risk.overduePoints} / {timeline.risk.repeatPoints}</Text>
          {timeline.events.map((event,i)=><View key={i} style={[styles.listRow,{borderColor:colors.border}]}><View style={{flex:1,gap:4}}><Text style={foreground}>{event.title}</Text><Text style={muted}>{new Date(event.time).toLocaleString()} · {event.detail}</Text></View>{event.inspectionId && <Button size="sm" variant="outline" onPress={()=>router.push(`/inspection/${event.inspectionId}`)}>{tr('Xem','View')}</Button>}{event.workOrderId && <Button size="sm" variant="outline" onPress={()=>{setTab('maintenance');void execute(()=>openOrder(event.workOrderId!));}}>{tr('Sửa chữa','Repair')}</Button>}</View>)}{timeline.hasMore&&<Button variant="outline" onPress={()=>execute(()=>loadTimeline(true))}>{tr('Tải thêm','Load more')}</Button>}</>}
      </CardContent></Card>}
      {tab==='feedback' && manager && <Card><CardHeader><CardTitle>{tr('Duyệt dữ liệu huấn luyện','Review training evidence')}</CardTitle></CardHeader><CardContent style={styles.stack}>
        <Alert variant="warning" title={tr('Chỉ ảnh hợp lệ để huấn luyện','Training-source verification')} description={tr('Kiểm tra toàn bộ vùng nhãn, quyền sử dụng ảnh và loại trừ tập test/demo trước khi duyệt.','Verify the complete annotations and image rights; exclude test and demo images before approval.')}/>
        <Switch checked={verified} onCheckedChange={setVerified} label={tr('Đã xác minh nguồn ảnh và toàn bộ annotation','Verified image source and complete annotations')}/>
        {feedback.map(item=><View key={item.inspectionId+item.evidenceId} style={[styles.listRow,{borderColor:colors.border}]}><View style={{flex:1,gap:4}}><Text style={foreground}>{item.code} · {item.angle}</Text><Text style={muted}>{item.mode} · {item.modelVersion} · {item.findings} findings · +{item.manual} QC</Text>{item.sampleName&&<Badge variant="warning">{tr('Tập giữ riêng/demo','Held-out/demo')}</Badge>}</View><Button size="sm" variant="outline" onPress={()=>router.push(`/inspection/${item.inspectionId}`)}>{tr('Xem','View')}</Button><Button size="sm" disabled={busy||!verified||!!item.sampleName||item.approved} onPress={()=>execute(async()=>{await workspaceRequest(base,'/feedback/review',{method:'POST',body:JSON.stringify({inspectionId:item.inspectionId,evidenceId:item.evidenceId,verifiedTrainingSource:true})});setVerified(false);await reloadFeedback();})}>{item.approved?tr('Đã duyệt','Approved'):tr('Duyệt','Approve')}</Button></View>)}
        <Select label={tr('Nhóm dữ liệu','Dataset mode')} value={exportMode} options={options(modes)} onValueChange={value=>setExportMode(value as TrainedInspectionMode)}/>
        <Button disabled={busy} onPress={()=>execute(()=>downloadProductFile(base,`/feedback/export?mode=${exportMode}`,`inspectai-feedback-${exportMode}.zip`,'application/zip'))}>{tr('Xuất YOLO/COCO + manifest','Export YOLO/COCO + manifest')}</Button>
      </CardContent></Card>}
      {tab==='demo' && <Card><CardHeader bordered><CardTitle>{tr('Bộ mẫu thử nghiệm kiểm định','Demo Center')}</CardTitle></CardHeader><CardContent style={[styles.stack, { paddingTop: 14 }]}>
        <Text style={muted}>{tr('Bộ ảnh mẫu chuẩn cho 4 nhóm nghiệp vụ để đào tạo nhân viên hoặc chạy thử quy trình duyệt và ký biên bản.','Held-out images for all four modes. Select a sample in the YOLO screen, review, sign and sync.')}</Text>
        {catalog.map(item=><View key={item.mode+(item.profile??'')} style={[styles.listRow, { borderColor: colors.border }]}><View style={{flex:1,minWidth:180}}><Text style={[foreground, { fontWeight: '500' }]}>{modeLabel(item.mode)}{item.profile?(vi?' · hợp kim mở rộng':' · expanded'):''} · {item.count} {tr('ảnh mẫu','sample images')}</Text><Text style={muted}>{item.profile?tr('Nhôm & kim loại màu','GC10 / 3CAD'):({surface:tr('Lỗi bề mặt thép cán','NEU-DET · surface defects'),structure:tr('Hư hỏng cấu trúc chi tiết','3CAD / MVTec · visible damage'),assembly:tr('Đếm số lượng & vị trí lắp ráp','MVTec Screws · count / position'),electrical:tr('Kiểm tra đầu nối & dây dẫn','MVTec LOCO · connector anomalies')}[item.mode])}</Text></View><Button size="sm" variant="outline" onPress={()=>router.push({pathname:'/trained-inspection',params:{mode:item.mode,profile:item.profile}})}>{tr('Mở kiểm thử','Try inspection')}</Button></View>)}
        {manager&&<><Select label={tr('Site demo','Demo site')} value={demoSite} options={(snapshot?.sites??[]).map(site=>({value:site.id,label:site.name}))} onValueChange={setDemoSite}/>
          <Select label={tr('Kiểm định viên demo','Demo inspector')} value={assignee} options={users.map(u=>({value:u.id,label:u.name}))} onValueChange={setAssignee}/>
          <Button disabled={busy||!demoSite||!assignee} onPress={()=>execute(async()=>{await workspaceRequest(base,'/demo/setup',{method:'POST',body:JSON.stringify({plantId:demoSite,assigneeId:assignee})});await refresh();setNotice(tr('Đã chuẩn bị 4 nhiệm vụ demo.','Four demo assignments prepared.'));})}>{tr('Tạo thiết bị và nhiệm vụ demo','Prepare demo assets and tasks')}</Button></>}
        {manager&&<Button variant="outline" disabled={busy||!demoSite||!assignee} onPress={()=>execute(async()=>{await workspaceRequest(base,'/demo/setup',{method:'POST',body:JSON.stringify({plantId:demoSite,assigneeId:assignee,newRound:true})});await refresh();setNotice(tr('Đã tạo bộ demo mới, giữ lịch sử cũ.','New demo round created; previous history preserved.'));})}>{tr('Bắt đầu lượt demo mới','Start a new demo round')}</Button>}
        <Button variant="outline" onPress={()=>router.push('/workspace')}>{tr('Mở danh sách nhiệm vụ','Open task workspace')}</Button>
      </CardContent></Card>}
    </View>
  </AppShell>;
}
const styles = StyleSheet.create({stack:{gap:14},row:{flexDirection:'row',alignItems:'center',flexWrap:'wrap',gap:8},listRow:{flexDirection:'row',alignItems:'center',flexWrap:'wrap',paddingVertical:10,borderBottomWidth:StyleSheet.hairlineWidth,gap:8},panel:{flex:1,minWidth:160,gap:8},kpi:{flex:1,minWidth:100,borderWidth:1,borderRadius:8,padding:14,gap:5}});
