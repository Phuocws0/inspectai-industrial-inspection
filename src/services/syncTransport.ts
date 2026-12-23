import { authenticatedFetch } from './workspaceApi';
import { estimateUtf8Bytes } from './imageCompressor';

export function syncBatches<T extends { id: string }>(records: T[], maxCount = 40, maxBytes = 6_000_000): T[][] {
  const batches: T[][] = [];
  let current: T[] = [];
  let bytes = 100;
  for (const record of records) {
    const size = estimateUtf8Bytes(JSON.stringify(record)) + 1;
    if (size > 18_000_000) throw new Error(`Inspection ${record.id} exceeds the upload limit`);
    if (current.length && (current.length >= maxCount || bytes + size > maxBytes)) {
      batches.push(current); current = []; bytes = 100;
    }
    current.push(record); bytes += size;
  }
  if (current.length) batches.push(current);
  return batches;
}

export async function uploadInspectionBatches<T extends { id: string }>(base: string, records: T[], signal: AbortSignal, progress?: (sent: number) => void) {
  const batches = syncBatches(records);
  const acknowledged = new Set<string>();
  let error: string | undefined;
  for (const batch of batches) {
    try {
      const response = await authenticatedFetch(`${base}/api/v1/inspections/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ inspections: batch }), signal });
      const body = await response.json();
      if (!response.ok) throw new Error(typeof body.detail === 'string' ? body.detail : `HTTP ${response.status}`);
      if (body.ok !== true || !Array.isArray(body.syncedIds)) throw new Error('Server acknowledgement missing');
      const submitted = new Set(batch.map((record) => record.id));
      for (const id of body.syncedIds) if (typeof id === 'string' && submitted.has(id)) acknowledged.add(id);
      progress?.(acknowledged.size);
    } catch (cause) { error = cause instanceof Error ? cause.message : 'Sync failed'; break; }
  }
  if (error && acknowledged.size === 0) throw new Error(error);
  return { ok: true as const, syncedIds: [...acknowledged], serverTimestamp: new Date().toISOString(), error };
}
