import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { usePiAgent } from './usePiAgent';
import { aiDraftKeys, readAiJson, writeAiJson, clearCompletedAiConversations } from '@/utils/aiDraftStore';
import { cancelPendingCloudSaves } from '@/services/syncService';

describe('usePiAgent 未完成对话暂存', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    cancelPendingCloudSaves();
    localStorage.clear();
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({}) });
  });

  afterEach(() => {
    cancelPendingCloudSaves();
    global.fetch = originalFetch;
  });

  it('persistConversation 关闭时不写任何暂存', async () => {
    renderHook(() =>
      usePiAgent({
        profileId: 'plan-clarifier',
        userId: 9,
        initialProfileState: { turnCount: 0 },
      })
    );

    await act(async () => {});

    expect(readAiJson(aiDraftKeys.conversation('plan-clarifier', 9))).toBeNull();
  });

  it('重新挂载后恢复未完成的对话（消息 + 画像状态 + 会话 ID）', async () => {
    writeAiJson(aiDraftKeys.conversation('idea-triage', 1), {
      sessionId: 'sess-restored',
      messages: [
        { id: 'u1', role: 'user', content: '最近想学 Rust' },
        { id: 'a1', role: 'assistant', content: '先把它拆成一个小项目？' },
      ],
      profileState: { summary: '后端语言进阶', turnCount: 1 },
      savedAt: Date.now(),
    });

    const { result } = renderHook(() =>
      usePiAgent({
        profileId: 'idea-triage',
        userId: 1,
        initialProfileState: { turnCount: 0 },
        persistConversation: true,
      })
    );

    await waitFor(() => {
      expect(result.current.messages).toHaveLength(2);
    });
    expect(result.current.sessionId).toBe('sess-restored');
    expect(result.current.messages[1]).toMatchObject({
      role: 'assistant',
      content: '先把它拆成一个小项目？',
      isStreaming: false,
    });
    expect(result.current.profileState).toMatchObject({ summary: '后端语言进阶' });
  });

  it('只有用户提问、没有 AI 回复的半截会话会被丢弃', async () => {
    const key = aiDraftKeys.conversation('plan-clarifier', 1);
    writeAiJson(key, {
      sessionId: 'sess-half',
      messages: [{ id: 'u1', role: 'user', content: '还没等到回复' }],
      profileState: {},
    });

    const { result } = renderHook(() =>
      usePiAgent({
        profileId: 'plan-clarifier',
        userId: 1,
        initialProfileState: { turnCount: 0 },
        persistConversation: true,
      })
    );

    await waitFor(() => {
      expect(readAiJson(key)).toBeNull();
    });
    expect(result.current.messages).toEqual([]);
  });
});

describe('usePiAgent 清理已完成对话', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    cancelPendingCloudSaves();
    localStorage.clear();
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({}) });
  });

  afterEach(() => {
    cancelPendingCloudSaves();
    global.fetch = originalFetch;
  });

  it('项目创建后广播清理事件仅重置 plan-clarifier，不清空 idea-triage 对话与候选列表', async () => {
    writeAiJson(aiDraftKeys.conversation('plan-clarifier', 1), {
      sessionId: 'sess-clarifier',
      messages: [
        { id: 'u1', role: 'user', content: '想学 Rust' },
        { id: 'a1', role: 'assistant', content: '已明确需求' },
      ],
      profileState: { clarifiedSummary: 'Rust 需求' },
    });
    writeAiJson(aiDraftKeys.conversation('idea-triage', 1), {
      sessionId: 'sess-triage',
      messages: [
        { id: 'u2', role: 'user', content: '脑子里有三个想法' },
        { id: 'a2', role: 'assistant', content: '已拆出 3 个候选项目' },
      ],
      profileState: {
        candidateProjects: [{ id: 'p1', title: 'Rust 入门' }, { id: 'p2', title: '个人博客' }],
        looseTodos: [{ id: 't1', title: '报销发票' }],
      },
    });

    const clarifierHook = renderHook(() =>
      usePiAgent({
        profileId: 'plan-clarifier',
        userId: 1,
        initialProfileState: { clarifiedSummary: '' },
        persistConversation: true,
      })
    );
    const triageHook = renderHook(() =>
      usePiAgent({
        profileId: 'idea-triage',
        userId: 1,
        initialProfileState: { candidateProjects: [], looseTodos: [] },
        persistConversation: true,
        clearOnProjectCreated: false,
      })
    );

    await waitFor(() => {
      expect(clarifierHook.result.current.messages).toHaveLength(2);
      expect(triageHook.result.current.messages).toHaveLength(2);
    });

    await act(async () => {
      clearCompletedAiConversations(1);
    });

    // plan-clarifier 被自动清空
    expect(clarifierHook.result.current.messages).toEqual([]);
    expect(clarifierHook.result.current.sessionId).toBeNull();
    expect(readAiJson(aiDraftKeys.conversation('plan-clarifier', 1))).toBeNull();

    // idea-triage 对话、候选项目、待办均保持原样，必须用户手动清空
    expect(triageHook.result.current.messages).toHaveLength(2);
    expect(triageHook.result.current.sessionId).toBe('sess-triage');
    expect(triageHook.result.current.profileState.candidateProjects).toHaveLength(2);
    expect(triageHook.result.current.profileState.looseTodos).toHaveLength(1);
    expect(readAiJson(aiDraftKeys.conversation('idea-triage', 1))).not.toBeNull();
  });

  it('首屏从本地恢复会话时不会反向重写云端，且 updateProfileState 会持久化本地与同步远端会话', async () => {
    const originalSavedAt = 1700000000000;
    writeAiJson(aiDraftKeys.conversation('idea-triage', 1), {
      sessionId: 'sess-local-1',
      messages: [
        { id: 'u1', role: 'user', content: '想法' },
        { id: 'a1', role: 'assistant', content: '拆出了两个候选项目' },
      ],
      profileState: {
        candidateProjects: [
          { id: 'p1', title: '项目 A' },
          { id: 'p2', title: '项目 B' },
        ],
      },
      savedAt: originalSavedAt,
    });

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ revision: 'rev-1' }),
    });
    global.fetch = fetchMock;

    const { result } = renderHook(() =>
      usePiAgent({
        profileId: 'idea-triage',
        userId: 1,
        initialProfileState: { candidateProjects: [] },
        persistConversation: true,
        clearOnProjectCreated: false,
      })
    );

    await waitFor(() => {
      expect(result.current.messages).toHaveLength(2);
    });

    // 首屏恢复不应覆写 savedAt，也不应发起 PUT 回写
    expect(readAiJson(aiDraftKeys.conversation('idea-triage', 1))?.savedAt).toBe(originalSavedAt);
    expect(
      fetchMock.mock.calls.some(([, opts]) => opts?.method === 'PUT')
    ).toBe(false);

    // 主动修改 profileState（例如删除一个候选项目）才触发持久化与 PATCH 同步
    await act(async () => {
      result.current.updateProfileState((prev) => ({
        ...prev,
        candidateProjects: prev.candidateProjects.filter((item) => item.id !== 'p1'),
      }));
    });

    await waitFor(() => {
      expect(
        readAiJson(aiDraftKeys.conversation('idea-triage', 1))?.profileState?.candidateProjects
      ).toEqual([{ id: 'p2', title: '项目 B' }]);
    });
    expect(
      fetchMock.mock.calls.some(
        ([url, opts]) =>
          String(url).includes('/api/pi/sessions/sess-local-1') && opts?.method === 'PATCH'
      )
    ).toBe(true);
  });

  it('本地为空或较旧时自动从云端恢复另一端同步的较新对话', async () => {
    global.fetch = vi.fn().mockImplementation(async (url) => {
      if (String(url).includes('/sync/states/conversation%3Aidea-triage')) {
        return {
          ok: true,
          json: async () => ({
            state_key: 'conversation:idea-triage',
            client_updated_at: 9999999999999,
            payload: {
              sessionId: 'sess-from-phone',
              messages: [
                { id: 'u1', role: 'user', content: '在 Android 手机上记的灵感' },
                { id: 'a1', role: 'assistant', content: '已为你整理出 1 个候选项目' },
              ],
              profileState: { summary: '跨端同步灵感', turnCount: 1 },
              savedAt: 9999999999999,
            },
          }),
        };
      }
      return { ok: true, json: async () => ({ revision: 'rev-cloud-1' }) };
    });

    const { result } = renderHook(() =>
      usePiAgent({
        profileId: 'idea-triage',
        userId: 1,
        initialProfileState: { summary: '', turnCount: 0 },
        persistConversation: true,
      })
    );

    await waitFor(() => {
      expect(result.current.messages).toHaveLength(2);
    });
    expect(result.current.sessionId).toBe('sess-from-phone');
    expect(result.current.messages[0].content).toBe('在 Android 手机上记的灵感');
    expect(result.current.profileState).toMatchObject({ summary: '跨端同步灵感' });
  });

  it('只清聊天会丢弃旧会话和摘要，保留候选项并在重新挂载后可继续管理', async () => {
    const key = aiDraftKeys.conversation('idea-triage', 1);
    const items = {
      candidateProjects: [{ id: 'p1', title: '写博客' }],
      looseTodos: [{ id: 't1', title: '报销' }],
      scheduledTodoKeys: ['t1'],
    };
    writeAiJson(key, {
      sessionId: 'old-session',
      messages: [{ id: 'a1', role: 'assistant', content: '旧对话' }],
      profileState: { ...items, summary: '旧摘要', turnCount: 3 },
      savedAt: 1000,
    });
    const mount = () => renderHook(() => usePiAgent({
      profileId: 'idea-triage',
      userId: 1,
      initialProfileState: { summary: '', turnCount: 0, candidateProjects: [], looseTodos: [] },
      persistConversation: true,
      clearOnProjectCreated: false,
    }));
    const first = mount();
    await waitFor(() => expect(first.result.current.sessionId).toBe('old-session'));
    await act(async () => first.result.current.resetSession({ keepTriageItems: true }));
    const cleared = {
      sessionId: null,
      messages: [],
      profileState: { ...items, summary: '', turnCount: 0 },
    };
    expect(first.result.current).toMatchObject(cleared);
    expect(readAiJson(key)).toMatchObject(cleared);
    const put = global.fetch.mock.calls.find(([, opts]) => opts?.method === 'PUT');
    expect(JSON.parse(put[1].body).payload).toMatchObject(cleared);
    expect(global.fetch).toHaveBeenCalledWith(
      '/api/pi/sessions/old-session', expect.objectContaining({ method: 'DELETE' })
    );
    first.unmount();

    const second = mount();
    await waitFor(() => expect(second.result.current).toMatchObject(cleared));
    act(() => { second.result.current.updateProfileState({ candidateProjects: [] }); });
    expect(readAiJson(key).profileState.candidateProjects).toEqual([]);
    expect(readAiJson(key).messages).toEqual([]);
  });

  it('一端清空对话会写入云端清空墓碑，另一端拉取到墓碑后同步清空内存与本地缓存', async () => {
    const key = aiDraftKeys.conversation('idea-triage', 1);
    const initialSavedAt = 1700000001000;
    writeAiJson(key, {
      sessionId: 'sess-desktop',
      messages: [
        { id: 'u1', role: 'user', content: '旧对话' },
        { id: 'a1', role: 'assistant', content: '旧回复' },
      ],
      profileState: { summary: '旧摘要', candidateProjects: [{ id: 'p1', title: '旧项目' }] },
      savedAt: initialSavedAt,
    });

    // 1. 模拟另一端（手机）写入了更新的清空墓碑，电脑端挂载同步后应立刻同步清空
    global.fetch = vi.fn().mockImplementation(async (url) => {
      if (String(url).includes('/sync/states/conversation%3Aidea-triage')) {
        return {
          ok: true,
          json: async () => ({
            state_key: 'conversation:idea-triage',
            client_updated_at: initialSavedAt + 5000,
            payload: {
              cleared: true,
              clearedAt: initialSavedAt + 5000,
              savedAt: initialSavedAt + 5000,
            },
          }),
        };
      }
      return { ok: true, json: async () => ({ revision: 'rev-cleared' }) };
    });

    const { result } = renderHook(() =>
      usePiAgent({
        profileId: 'idea-triage',
        userId: 1,
        initialProfileState: { summary: '', candidateProjects: [] },
        persistConversation: true,
        clearOnProjectCreated: false,
      })
    );

    await waitFor(() => {
      expect(result.current.messages).toEqual([]);
      expect(readAiJson(key)).toBeNull();
    });
    expect(result.current.sessionId).toBeNull();
    expect(result.current.profileState).toEqual({ summary: '', candidateProjects: [] });

    // 2. 本端手动 resetSession 时应向云端 PUT 清空墓碑，而不是仅删除
    const putMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    global.fetch = putMock;
    await act(async () => {
      await result.current.resetSession();
    });
    const putCall = putMock.mock.calls.find(
      ([url, opts]) =>
        String(url).includes('/sync/states/conversation%3Aidea-triage') && opts?.method === 'PUT'
    );
    expect(putCall).toBeTruthy();
    const putBody = JSON.parse(putCall[1].body);
    expect(putBody.payload.cleared).toBe(true);
    expect(putBody.client_updated_at).toBeGreaterThan(initialSavedAt + 5000);
  });
});
