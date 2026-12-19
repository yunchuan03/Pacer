import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  batchDeleteCloudStates,
  cancelPendingCloudSaves,
  deleteCloudState,
  fetchCloudState,
  fetchSyncSummary,
  saveCloudState,
  scheduleCloudStateSave,
  toCloudSyncKey,
} from './syncService';

describe('syncService', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    cancelPendingCloudSaves();
  });

  it('恢复网络后补传关闭页面前保留的草稿', async () => {
    const key = 'aitask:ai:draft:idea-triage:u1';
    global.fetch = vi.fn().mockRejectedValueOnce(new Error('offline'));
    await saveCloudState(key, { text: '手机离线草稿' }, 1234);
    cancelPendingCloudSaves();

    global.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ revision: 'current' }) })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ state_key: 'draft:idea-triage', client_updated_at: 1234 }),
      });

    await fetchSyncSummary();
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(global.fetch.mock.calls[1][1].body)).toEqual({
      payload: { text: '手机离线草稿' },
      client_updated_at: 1234,
    });
    await vi.waitFor(() => expect(localStorage.length).toBe(0));
  });

  afterEach(() => {
    cancelPendingCloudSaves();
    vi.useRealTimers();
    global.fetch = originalFetch;
  });

  it('normalizes local aitask:ai:* keys into user-scoped cloud keys', () => {
    expect(toCloudSyncKey('aitask:ai:conversation:idea-triage:u1')).toBe('conversation:idea-triage');
    expect(toCloudSyncKey('aitask:ai:draft:idea-triage:u42')).toBe('draft:idea-triage');
    expect(toCloudSyncKey('aitask:ai:form:create-plan:u1')).toBe('form:create-plan');
    expect(toCloudSyncKey('other:key')).toBeNull();
  });

  it('fetches sync summary and handles network failures silently', async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({ revision: 'rev-abc123' }),
    });
    const summary = await fetchSyncSummary();
    expect(summary).toEqual({ revision: 'rev-abc123' });

    global.fetch = vi.fn().mockRejectedValueOnce(new Error('offline'));
    expect(await fetchSyncSummary()).toBeNull();
  });

  it('离线清空聊天后重新打开时忽略旧对话，允许更新的对话同步回来', async () => {
    const key = 'conversation:idea-triage';
    global.fetch = vi.fn().mockRejectedValueOnce(new Error('offline'));
    await saveCloudState(key, { cleared: true, savedAt: 2000 }, 2000);
    cancelPendingCloudSaves();

    const remote = (time) => ({
      ok: true,
      json: async () => ({ state_key: key, client_updated_at: time, payload: { sessionId: 'session' } }),
    });
    global.fetch = vi.fn().mockResolvedValueOnce(remote(1000)).mockResolvedValueOnce(remote(3000));
    expect((await fetchCloudState(key)).payload.cleared).toBe(true);
    expect((await fetchCloudState(key)).payload.sessionId).toBe('session');
  });

  it('reads, saves, debounces, and deletes cloud states cleanly', async () => {
    vi.useFakeTimers();
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        state_key: 'draft:idea-triage',
        payload: { text: 'hello' },
        client_updated_at: 1000,
      }),
    });

    const fetched = await fetchCloudState('aitask:ai:draft:idea-triage:u1');
    expect(fetched?.payload?.text).toBe('hello');
    expect(global.fetch.mock.calls[0][0]).toContain('/sync/states/draft%3Aidea-triage');

    await saveCloudState('aitask:ai:draft:idea-triage:u1', { text: 'v1' }, 1234);
    expect(global.fetch.mock.calls[1][1].method).toBe('PUT');

    // 防抖合并多次高频写入为 1 次
    scheduleCloudStateSave('aitask:ai:draft:idea-triage:u1', { text: 'a' }, { delayMs: 500 });
    scheduleCloudStateSave('aitask:ai:draft:idea-triage:u1', { text: 'ab' }, { delayMs: 500 });
    expect(global.fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(500);
    expect(global.fetch).toHaveBeenCalledTimes(3);
    expect(JSON.parse(global.fetch.mock.calls[2][1].body).payload).toEqual({ text: 'ab' });

    await deleteCloudState('aitask:ai:draft:idea-triage:u1');
    expect(global.fetch.mock.calls[3][1].method).toBe('DELETE');

    await batchDeleteCloudStates([
      'aitask:ai:conversation:idea-triage:u1',
      'aitask:ai:draft:idea-triage:u1',
    ]);
    expect(global.fetch.mock.calls[4][0]).toContain('/sync/states/batch-delete');
    expect(JSON.parse(global.fetch.mock.calls[4][1].body).keys).toEqual([
      'conversation:idea-triage',
      'draft:idea-triage',
    ]);
  });
});
