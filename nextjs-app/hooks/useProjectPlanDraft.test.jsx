import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import useProjectPlanDraft from './useProjectPlanDraft';
import { fetchCloudState, saveCloudState, scheduleCloudStateSave } from '@/services/syncService';
import { aiDraftKeys, writeAiJson } from '@/utils/aiDraftStore';

vi.mock('./useForegroundSync', () => ({ default: vi.fn() }));
vi.mock('@/services/syncService', () => ({
  batchDeleteCloudStates: vi.fn(),
  fetchCloudState: vi.fn(),
  saveCloudState: vi.fn(),
  scheduleCloudStateSave: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});

it('从云端续接规划，确认后保存带时间戳的清空记录', async () => {
  const draft = {
    plan: { project: { name: '移动端作品集' }, tasks: [{ title: '走查核心流程' }] },
    creationKey: 'plan:resume',
  };
  let remote;
  fetchCloudState.mockImplementation(async () => remote);
  scheduleCloudStateSave.mockImplementation((_key, payload, { clientUpdatedAt }) => {
    remote = { payload, client_updated_at: clientUpdatedAt };
  });
  saveCloudState.mockImplementation(async (_key, payload, clientUpdatedAt) => {
    remote = { payload, client_updated_at: clientUpdatedAt };
  });

  const desktop = renderHook(() => useProjectPlanDraft(1, false));
  act(() => desktop.result.current[1](draft));
  const firstSavedAt = remote.client_updated_at;
  desktop.unmount();
  localStorage.clear();

  const mobile = renderHook(() => useProjectPlanDraft(1, false));
  await waitFor(() => expect(mobile.result.current[0]).toEqual(draft));
  act(() => mobile.result.current[1](null));
  expect(remote.payload).toEqual({ draft: null });
  expect(remote.client_updated_at).toBeGreaterThan(firstSavedAt);
  mobile.unmount();

  writeAiJson(aiDraftKeys.planPreview(1), { draft, savedAt: firstSavedAt });
  const desktopAgain = renderHook(() => useProjectPlanDraft(1, false));
  await waitFor(() => expect(desktopAgain.result.current[0]).toBeNull());
});
