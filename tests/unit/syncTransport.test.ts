import { describe, expect, it, vi, afterEach } from 'vitest';
vi.mock('react-native', () => ({ Platform: { OS: 'web' }, Image: {} }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));
import { syncBatches, uploadInspectionBatches } from '@/services/syncTransport';
import { configureSession } from '@/services/workspaceApi';

afterEach(() => { vi.unstubAllGlobals(); configureSession(null); });

describe('inspection sync batches', () => {
  it('splits an offline backlog by count and bytes without losing records', () => {
    const records = Array.from({ length: 95 }, (_, i) => ({ id: `inspection-${i}`, note: 'kiểm tra' }));
    const groups = syncBatches(records, 40, 6_000_000);
    expect(groups.map((group) => group.length)).toEqual([40, 40, 15]);
    expect(groups.flat()).toEqual(records);
    expect(syncBatches(records, 40, 180).every((group) => group.length < 5)).toBe(true);
  });
  it('keeps acknowledgements for successful batches when a later request fails', async () => {
    const records = Array.from({ length: 55 }, (_, i) => ({ id: `inspection-${i}` }));
    const fetch = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, syncedIds: [...records.slice(0, 40).map((record) => record.id), 'not-submitted'] }), { status: 200 }))
      .mockRejectedValueOnce(new Error('Connection lost'));
    vi.stubGlobal('fetch', fetch);
    const result = await uploadInspectionBatches('http://localhost:8000', records, new AbortController().signal);
    expect(result.syncedIds).toEqual(records.slice(0, 40).map((record) => record.id));
    expect(result.error).toBe('Connection lost');
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('does not send a session token to an unrelated service', async () => {
    configureSession({ base: 'http://localhost:8000', token: 'test-session-token' });
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true, syncedIds: ['one'] }), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    await uploadInspectionBatches('https://other.example.test', [{ id: 'one' }], new AbortController().signal);
    const headers = fetch.mock.calls[0][1].headers as Headers;
    expect(headers.has('Authorization')).toBe(false);
  });
});
