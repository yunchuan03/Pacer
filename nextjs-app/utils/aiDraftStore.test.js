import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  aiDraftKeys,
  compactConversationSnapshot,
  readAiText,
  writeAiText,
  clearAiText,
  readAiJson,
  writeAiJson,
  clearCompletedAiConversations,
} from './aiDraftStore';

describe('aiDraftStore', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    localStorage.clear();
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ deleted_count: 0 }) });
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('saves and restores text drafts, clearing them when content is emptied', () => {
    const key = aiDraftKeys.ideaTriageDraft(1);
    expect(readAiText(key)).toBeNull();

    writeAiText(key, '第一行\n第二行');
    expect(readAiText(key)).toBe('第一行\n第二行');

    // 行尾空白也算内容，不应被清掉
    writeAiText(key, '还有内容 ');
    expect(readAiText(key)).toBe('还有内容 ');

    writeAiText(key, '   ');
    expect(readAiText(key)).toBeNull();

    writeAiText(key, 'abc');
    clearAiText(key);
    expect(readAiText(key)).toBeNull();
  });

  it('scopes draft keys per user and per AI scene', () => {
    expect(aiDraftKeys.ideaTriageDraft(1)).not.toBe(aiDraftKeys.ideaTriageDraft(2));
    expect(aiDraftKeys.aiAssistDraft('goal_framing')).not.toBe(
      aiDraftKeys.aiAssistDraft('task_design')
    );
    expect(aiDraftKeys.conversation('idea-triage', 1)).not.toBe(
      aiDraftKeys.conversation('plan-clarifier', 1)
    );
  });

  it('clears plan-clarifier and form drafts on project creation while preserving idea-triage history', () => {
    writeAiJson(aiDraftKeys.conversation('idea-triage', 1), {
      messages: [{ role: 'user', content: '想做的多个想法' }],
      profileState: { candidateProjects: [{ id: 'p1', title: '项目A' }] },
    });
    writeAiJson(aiDraftKeys.conversation('plan-clarifier', 1), { messages: [{ role: 'user' }] });
    writeAiJson(aiDraftKeys.createPlanForm(1), { goal: '旧表单' });
    writeAiText(aiDraftKeys.ideaTriageDraft(1), '没写完的想法');
    writeAiText(aiDraftKeys.planClarifierDraft(1), '没发出去的需求');

    clearCompletedAiConversations(1);

    // 灵感助手对话、候选项目与未发送草稿必须保留，仅由用户手动删除
    expect(readAiJson(aiDraftKeys.conversation('idea-triage', 1))).toMatchObject({
      profileState: { candidateProjects: [{ id: 'p1', title: '项目A' }] },
    });
    expect(readAiText(aiDraftKeys.ideaTriageDraft(1))).toBe('没写完的想法');

    // 单项目立项表单与需求澄清对话照常清理
    expect(readAiJson(aiDraftKeys.conversation('plan-clarifier', 1))).toBeNull();
    expect(readAiJson(aiDraftKeys.createPlanForm(1))).toBeNull();
    expect(readAiText(aiDraftKeys.planClarifierDraft(1))).toBeNull();
  });

  it('compacts oversized conversation snapshots cleanly', () => {
    const manyMessages = Array.from({ length: 100 }, (_, i) => ({
      id: `m-${i}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `消息 ${i}`,
      isStreaming: false,
    }));
    const compacted = compactConversationSnapshot({
      sessionId: 'sess-1',
      profileId: 'idea-triage',
      userId: 1,
      messages: manyMessages,
      profileState: { summary: '测试' },
      savedAt: 123456,
    });
    expect(compacted.messages).toHaveLength(80);
    expect(compacted.messages[0].id).toBe('m-20');
    expect(compacted.savedAt).toBe(123456);
  });

  it('tolerates broken json payloads', () => {
    localStorage.setItem(aiDraftKeys.conversation('idea-triage', 1), '{not-json');
    expect(readAiJson(aiDraftKeys.conversation('idea-triage', 1))).toBeNull();
  });
});
