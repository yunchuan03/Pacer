import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import useForegroundSync from './useForegroundSync';
import { fetchSyncSummary } from '@/services/syncService';

vi.mock('@/services/syncService', () => ({
  fetchSyncSummary: vi.fn(),
}));

describe('useForegroundSync', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('establishes baseline revision on mount and triggers sync only when revision changes', async () => {
    const onSyncNeeded = vi.fn();
    fetchSyncSummary
      .mockResolvedValueOnce({ revision: 'rev-1' })
      .mockResolvedValueOnce({ revision: 'rev-1' })
      .mockResolvedValueOnce({ revision: 'rev-2' });

    renderHook(() => useForegroundSync(onSyncNeeded, { minIntervalMs: 0 }));

    // 首次挂载只记录基线，不额外触发刷新
    await act(async () => {});
    expect(fetchSyncSummary).toHaveBeenCalledTimes(1);
    expect(onSyncNeeded).not.toHaveBeenCalled();

    // 切回前台但 revision 没变：不刷新
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(fetchSyncSummary).toHaveBeenCalledTimes(2);
    expect(onSyncNeeded).not.toHaveBeenCalled();

    // 另一端修改了数据导致 revision 变化：切回前台自动刷新
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    expect(fetchSyncSummary).toHaveBeenCalledTimes(3);
    expect(onSyncNeeded).toHaveBeenCalledTimes(1);
    expect(onSyncNeeded).toHaveBeenCalledWith({ revision: 'rev-2' });
  });

  it('refreshes a committed phone snapshot even during an in-flight baseline read', async () => {
    let finish;
    fetchSyncSummary.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValueOnce({ revision: '2' });
    const refresh = vi.fn();
    renderHook(() => useForegroundSync(refresh));
    await act(async () => {
      window.dispatchEvent(new Event('pathwise:workspace-synced'));
      finish({ revision: '1' });
    });
    expect(fetchSyncSummary).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenLastCalledWith({ revision: '2' });
  });

  it('retries a failed data refresh on the next foreground check', async () => {
    fetchSyncSummary.mockResolvedValueOnce({ revision: '1' }).mockResolvedValue({ revision: '2' });
    const refresh = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(true);
    renderHook(() => useForegroundSync(refresh));
    await act(async () => {});
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('does nothing when disabled', async () => {
    const onSyncNeeded = vi.fn();
    renderHook(() => useForegroundSync(onSyncNeeded, { enabled: false }));
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(fetchSyncSummary).not.toHaveBeenCalled();
    expect(onSyncNeeded).not.toHaveBeenCalled();
  });
});
