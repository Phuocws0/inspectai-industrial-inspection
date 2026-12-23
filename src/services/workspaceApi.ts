import { z } from 'zod';
import { IndustrialAssetSchema, InspectionRecordSchema } from '../schemas/inspectionSchemas';
import type { ChecklistItem, ChecklistTemplate, PlantSite, TrainedInspectionMode, UserRole } from '../types/inspection';

import { DEFAULT_BACKEND_URL } from '../lib/backendUrl';
export { DEFAULT_BACKEND_URL };

export const UserSchema = z.object({ id: z.string(), email: z.string(), name: z.string(), role: z.enum(['qc_inspector', 'qa_lead', 'plant_manager']), active: z.boolean(), revision: z.number().int(), plantIds: z.array(z.string()).default([]) });
export type WorkspaceUser = z.infer<typeof UserSchema>;
export interface InspectionTask {
  id: string; title: string; assetId: string; assigneeId: string; mode: TrainedInspectionMode;
  dueAt: string; checklistId: string; checklistName: string; checklistItems: ChecklistItem[];
  instructions: string; status: 'assigned' | 'in_progress' | 'submitted' | 'approved' | 'changes_requested' | 'cancelled';
  assemblyTemplate?: unknown;
  priority?: 'low' | 'normal' | 'high' | 'urgent';
  checklistVersion?: number;
  revision: number; createdAt: string; inspectionId: string | null; reviewNote: string;
  reviewedBy?: string; reviewedAt?: string;
}
export interface WorkspaceNotice { id: string; title: string; message: string; taskId: string | null; workOrderId?: string | null; createdAt: string; readAt: string | null }
export interface WorkspaceAssetInput { code: string; name: string; type: string; plantId: string; lineName: string; serialNumber: string; manufacturer: string; imageUri: string; active: boolean; revision?: number }
export interface WorkspaceUserInput { name: string; email: string; password: string; role: UserRole }
export interface WorkspaceTaskInput { title: string; assetId: string; assigneeId: string; mode: TrainedInspectionMode; dueAt: string; checklistId: string; checklistName: string; checklistItems: ChecklistItem[]; instructions: string }

const TaskSchema: z.ZodType<InspectionTask> = z.object({
  id: z.string(), title: z.string(), assetId: z.string(), assigneeId: z.string(),
  mode: z.enum(['surface', 'structure', 'assembly', 'electrical']), dueAt: z.string(),
  checklistId: z.string(), checklistName: z.string(), checklistItems: z.array(z.object({
    id: z.string(), code: z.string(), title: z.string(), standard: z.string(), required: z.boolean(), passed: z.boolean().optional(), note: z.string().optional(),
  })), instructions: z.string(), status: z.enum(['assigned', 'in_progress', 'submitted', 'approved', 'changes_requested', 'cancelled']),
  assemblyTemplate: z.unknown().optional(), priority: z.enum(['low','normal','high','urgent']).optional(), checklistVersion: z.number().int().optional(),
  revision: z.number().int(), createdAt: z.string(), inspectionId: z.string().nullable(), reviewNote: z.string(),
  reviewedBy: z.string().optional(), reviewedAt: z.string().optional(),
});
const NoticeSchema: z.ZodType<WorkspaceNotice> = z.object({ id: z.string(), title: z.string(), message: z.string(), taskId: z.string().nullable(), workOrderId: z.string().nullable().optional(), createdAt: z.string(), readAt: z.string().nullable() });
export const SiteSchema: z.ZodType<PlantSite> = z.object({ id: z.string(), code: z.string(), name: z.string(), location: z.string(), activeLines: z.number(), status: z.enum(['operational', 'attention', 'maintenance']), active: z.boolean().optional(), revision: z.number().int().optional() });
export const ChecklistSchema: z.ZodType<ChecklistTemplate> = z.object({ id: z.string(), code: z.string().optional(), name: z.string(), standard: z.string(), category: z.string(), description: z.string(), items: z.array(z.object({ id: z.string(), code: z.string(), title: z.string(), standard: z.string(), required: z.boolean(), passed: z.boolean().optional() })), version: z.number().int().optional(), revision: z.number().int().optional(), active: z.boolean().optional(), plantId: z.string().nullable().optional() });
export const ScheduleSchema = z.object({ id: z.string(), title: z.string(), assetId: z.string(), assigneeId: z.string(), mode: z.enum(['surface', 'structure', 'assembly', 'electrical']), active: z.boolean(), revision: z.number().int(), nextRunAt: z.string(), intervalHours: z.number().int(), dueHours: z.number().int(), lastError: z.string().optional() });
export type InspectionSchedule = z.infer<typeof ScheduleSchema>;
export const SnapshotSchema = z.object({ ok: z.literal(true), sites: z.array(SiteSchema).default([]), checklists: z.array(ChecklistSchema).default([]), assets: z.array(IndustrialAssetSchema), tasks: z.array(TaskSchema), users: z.array(UserSchema), notifications: z.array(NoticeSchema), auditLogs: z.array(z.unknown()), schedules: z.array(ScheduleSchema).default([]), statistics: z.object({ taskStatuses: z.record(z.number()), overdue: z.number(), inspections: z.number() }).optional(), taskPage: z.object({ hasMore: z.boolean(), nextCursor: z.number().nullable() }).optional(), serverTimestamp: z.string() });
export type WorkspaceSnapshot = z.infer<typeof SnapshotSchema>;

let session: { base: string; token: string } | null = null;
let onUnauthorized: (() => void) | null = null;
export function configureSession(value: typeof session, expired?: () => void) { session = value; onUnauthorized = expired ?? null; }
export function sessionBackend() { return session?.base; }
export async function authenticatedFetch(url: string, init?: RequestInit): Promise<Response> {
  const active = session;
  const headers = new Headers(init?.headers);
  const owned = active && url.startsWith(`${active.base}/api/v1/`);
  if (owned) headers.set('Authorization', `Bearer ${active.token}`);
  const response = await fetch(url, { ...init, headers });
  if (owned && response.status === 401 && session === active) onUnauthorized?.();
  return response;
}
export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }
export function normalizeBackend(value: string) {
  const base = value.trim().replace(/\/+$/, '');
  const url = new URL(base);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('Enter a valid backend HTTP/HTTPS URL.');
  return base;
}
export async function workspaceRequest<T = unknown>(base: string, path: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await authenticatedFetch(`${normalizeBackend(base)}/api/v1${path}`, { ...init, signal: controller.signal, headers: { 'Content-Type': 'application/json', ...init?.headers } });
    const body = await response.json();
    if (!response.ok) throw new ApiError(response.status, typeof body.detail === 'string' ? body.detail : `Request failed (${response.status}). Check the form fields.`);
    return body as T;
  } finally { clearTimeout(timer); }
}
export async function fetchWorkspace(base: string) { return SnapshotSchema.parse(await workspaceRequest(base, '/workspace')); }
export async function fetchInspectionRecords(base: string) {
  const schema = z.object({ inspections: z.array(InspectionRecordSchema), hasMore: z.boolean().optional(), nextCursor: z.number().nullable().optional() });
  const records = [];
  let cursor = 0;
  for (let page = 0; page < 1000; page += 1) {
    const result = schema.parse(await workspaceRequest(base, `/inspections?summaries=true&limit=200&after=${cursor}`));
    records.push(...result.inspections);
    if (!result.hasMore) return records;
    if (!result.nextCursor || result.nextCursor <= cursor) throw new Error('Invalid inspection page cursor');
    cursor = result.nextCursor;
  }
  throw new Error('Too many inspection pages. Narrow the reporting period.');
}
export async function fetchInspectionEvidence(base: string, id: string) {
  return z.object({ inspection: InspectionRecordSchema }).parse(await workspaceRequest(base, `/inspections/${encodeURIComponent(id)}`)).inspection;
}
export const SessionListSchema = z.object({ sessions: z.array(z.object({ id: z.string(), device: z.string(), createdAt: z.string(), lastSeenAt: z.string(), expiresAt: z.string(), current: z.boolean() })) });
export const OperationsSchema = z.object({ database: z.string(), migrations: z.array(z.object({ version: z.number(), name: z.string(), installedAt: z.string() })), counts: z.record(z.number()), activeSessions: z.number(), blockedLoginKeys: z.number(), worker: z.object({ healthy: z.boolean(), lastSeenAt: z.string().nullable(), lastResult: z.unknown() }), serverTimestamp: z.string() });

export async function fetchTaskPage(base: string, before: number) {
  return z.object({ tasks: z.array(TaskSchema), hasMore: z.boolean(), nextCursor: z.number().nullable() })
    .parse(await workspaceRequest(base, `/enterprise/tasks?limit=100&before=${before}`));
}
