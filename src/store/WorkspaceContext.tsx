import { useRouter } from 'expo-router';
import { showNewNativeNotices, subscribeNotificationNavigation } from '../services/nativeNotifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { fetchInspectionRecords, fetchWorkspace, workspaceRequest, fetchTaskPage, SnapshotSchema, type WorkspaceSnapshot } from '../services/workspaceApi';
import { AuditLogEntrySchema } from '../schemas/inspectionSchemas';
import { useSession } from './SessionContext';
import { useInspectionStore } from './InspectionContext';

interface WorkspaceValue { snapshot: WorkspaceSnapshot | null; refreshing: boolean; error: string; refresh: () => Promise<void>; loadMoreTasks: () => Promise<void>; mutate: (path: string, body?: unknown, method?: string) => Promise<void> }
const WorkspaceContext = createContext<WorkspaceValue | null>(null);
export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const { base, user } = useSession()!;
  const router = useRouter();
  useEffect(() => subscribeNotificationNavigation((data) => {
    if (!user) return;
    if (data.workOrderId) router.push({pathname:'/product',params:{orderId:data.workOrderId}});
    else if (data.taskId) router.push({pathname:'/workspace',params:{taskId:data.taskId}});
  }), [user?.id, router]);
  const { applyWorkspaceData, syncOfflineQueue, syncQueue, hydrated } = useInspectionStore();
  const cacheKey = `@inspectai:workspace:${base}:${user?.id}`;
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const busy = useRef(false);
  const taskPages = useRef(1);
  const alive = useRef(true);
  const syncRef = useRef(syncOfflineQueue);
  const queueRef = useRef(syncQueue);
  syncRef.current = syncOfflineQueue; queueRef.current = syncQueue;
  const refresh = useCallback(async () => {
    if (!user || !hydrated || busy.current) return;
    busy.current = true; setRefreshing(true);
    try {
      if (queueRef.current.some((q) => q.status === 'queued' || q.status === 'failed')) await syncRef.current(true);
      const [next, records] = await Promise.all([fetchWorkspace(base), fetchInspectionRecords(base)]);
      for (let page = 1; page < taskPages.current && next.taskPage?.hasMore && next.taskPage.nextCursor; page += 1) {
        const extra = await fetchTaskPage(base, next.taskPage.nextCursor);
        const combined = new Map([...next.tasks, ...extra.tasks].map((task) => [task.id, task]));
        next.tasks = [...combined.values()];
        next.taskPage = { hasMore: extra.hasMore, nextCursor: extra.nextCursor };
      }
      if (!alive.current) return;
      setSnapshot(next);
      void showNewNativeNotices(cacheKey, next.notifications).catch(() => {});
      void AsyncStorage.setItem(cacheKey, JSON.stringify(next)).catch(() => {});
      const logs = next.auditLogs.flatMap((value) => { const result = AuditLogEntrySchema.safeParse(value); return result.success ? [result.data] : []; });
      applyWorkspaceData(next.assets, records, logs, next.sites, next.checklists);
      setError('');
    } catch (e) { if (alive.current) setError(e instanceof Error ? e.message : 'Workspace unavailable. Local drafts are preserved.'); }
    finally { busy.current = false; if (alive.current) setRefreshing(false); }
  }, [user, base, applyWorkspaceData, cacheKey, hydrated]);
  useEffect(() => {
    alive.current = true;
    void AsyncStorage.getItem(cacheKey).then((raw) => { if (raw && alive.current) { const parsed = SnapshotSchema.safeParse(JSON.parse(raw)); if (parsed.success) setSnapshot((current) => current ?? parsed.data); } }).catch(() => {});
    void refresh();
    const interval = setInterval(() => { if (AppState.currentState === 'active' || Platform.OS === 'web') void refresh(); }, 15_000);
    const listener = AppState.addEventListener('change', (state) => { if (state === 'active') void refresh(); });
    const online = () => void refresh();
    if (Platform.OS === 'web' && typeof window !== 'undefined') window.addEventListener('online', online);
    return () => { alive.current = false; clearInterval(interval); listener.remove(); if (Platform.OS === 'web' && typeof window !== 'undefined') window.removeEventListener('online', online); };
  }, [refresh, cacheKey]);
  const loadMoreTasks = useCallback(async () => {
    if (busy.current) return;
    taskPages.current += 1;
    await refresh();
  }, [refresh]);
  const mutate = useCallback(async (path: string, body?: unknown, method = 'POST') => {
    await workspaceRequest(base, path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    await refresh();
  }, [base, refresh]);
  return <WorkspaceContext.Provider value={{ snapshot, refreshing, error, refresh, loadMoreTasks, mutate }}>{children}</WorkspaceContext.Provider>;
}
export function useWorkspace() { return useContext(WorkspaceContext)!; }
