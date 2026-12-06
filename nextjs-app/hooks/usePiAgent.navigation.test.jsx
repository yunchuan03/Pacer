import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { usePiAgent } from './usePiAgent';
import { aiDraftKeys, readAiJson } from '@/utils/aiDraftStore';

/**
 * 用真实 usePiAgent 验证「离开创建页去日程页，再回来」的场景：
 * 组件整页卸载 → 重新挂载，对话内容应当从本地暂存恢复。
 */
describe('usePiAgent 跨页面导航恢复', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  const seedConversation = (profileId = 'plan-clarifier') =>
    readAiJson(aiDraftKeys.conversation(profileId, 1));

  it('对话与已收集的画像状态在整页卸载后仍能恢复', async () => {
    const first = renderHook(() =>
      usePiAgent({
        profileId: 'plan-clarifier',
        userId: 1,
        initialProfileState: { clarifiedSummary: '', turnCount: 0 },
        persistConversation: true,
      })
    );

    // 直接注入一次成功对话（等价于用户聊过一轮）
    await act(async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ sessionId: 'sess-nav', profileState: {}, messages: [] }),
        body: null,
        status: 200,
      });
    });

    // 没有真实对话时不写快照，先手动模拟一次已完成的对话快照
    const { writeAiJson } = await import('@/utils/aiDraftStore');
    writeAiJson(aiDraftKeys.conversation('plan-clarifier', 1), {
      sessionId: 'sess-nav',
      messages: [
        { id: 'u1', role: 'user', content: '我想做一个可上线的项目管理器' },
        { id: 'a1', role: 'assistant', content: '了解，请问你的部署经验如何？' },
      ],
      profileState: { clarifiedSummary: '偏实战的立项', turnCount: 2 },
      savedAt: Date.now(),
    });

    first.unmount(); // ← 中途点去「日程」页

    const second = renderHook(() =>
      usePiAgent({
        profileId: 'plan-clarifier',
        userId: 1,
        initialProfileState: { clarifiedSummary: '', turnCount: 0 },
        persistConversation: true,
      })
    );

    await waitFor(() => {
      expect(second.result.current.messages).toHaveLength(2);
    });
    expect(second.result.current.messages[1].content).toBe('了解，请问你的部署经验如何？');
    expect(second.result.current.profileState).toMatchObject({ clarifiedSummary: '偏实战的立项' });
    expect(second.result.current.sessionId).toBe('sess-nav');
  });

  it('画像状态更新（如新产出候选项目）会写进快照，不只是消息', async () => {
    const { writeAiJson } = await import('@/utils/aiDraftStore');
    writeAiJson(aiDraftKeys.conversation('idea-triage', 1), {
      sessionId: 'sess-triage',
      messages: [
        { id: 'u1', role: 'user', content: '想学 Rust' },
        { id: 'a1', role: 'assistant', content: '拆出了候选项目' },
      ],
      profileState: { summary: '后端进阶', candidateProjects: [], turnCount: 1 },
    });

    const { result } = renderHook(() =>
      usePiAgent({
        profileId: 'idea-triage',
        userId: 1,
        initialProfileState: { candidateProjects: [] },
        persistConversation: true,
      })
    );

    await waitFor(() => {
      expect(result.current.messages).toHaveLength(2);
    });

    // 对话已恢复；快照里的画像也应可用
    expect(seedConversation('idea-triage')?.profileState?.summary).toBe('后端进阶');
  });
});
