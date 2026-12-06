import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import PlanRequirementChat from './PlanRequirementChat';
import { aiDraftKeys, readAiText, writeAiText } from '@/utils/aiDraftStore';

const baseProps = {
  messages: [{ id: 'a1', role: 'assistant', content: '请问你当前的基础如何？' }],
  profileState: { turnCount: 1 },
  hasAssistantReply: true,
  draftStorageKey: aiDraftKeys.planClarifierDraft(1),
};

describe('PlanRequirementChat 输入框', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('Enter 只换行，Ctrl + Enter 发送并清空暂存', () => {
    const onSendMessage = vi.fn(() => true);
    render(<PlanRequirementChat {...baseProps} onSendMessage={onSendMessage} />);

    const textarea = screen.getByPlaceholderText(/补充背景、约束或交付要求/);
    fireEvent.change(textarea, { target: { value: '我有 Python 基础' } });

    expect(fireEvent.keyDown(textarea, { key: 'Enter' })).toBe(true);
    expect(onSendMessage).not.toHaveBeenCalled();
    expect(readAiText(baseProps.draftStorageKey)).toBe('我有 Python 基础');

    expect(fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true })).toBe(false);
    expect(onSendMessage).toHaveBeenCalledWith('我有 Python 基础');
    expect(textarea).toHaveValue('');
    expect(readAiText(baseProps.draftStorageKey)).toBeNull();
  });

  it('发送失败时保留已写内容，方便重试', () => {
    const onSendMessage = vi.fn(() => false);
    render(<PlanRequirementChat {...baseProps} onSendMessage={onSendMessage} />);

    const textarea = screen.getByPlaceholderText(/补充背景、约束或交付要求/);
    fireEvent.change(textarea, { target: { value: '还没填目标' } });
    fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true });

    expect(textarea).toHaveValue('还没填目标');
    expect(readAiText(baseProps.draftStorageKey)).toBe('还没填目标');
  });

  it('重新挂载时恢复未发送的草稿', () => {
    writeAiText(baseProps.draftStorageKey, '上次没发出去的要求');
    render(<PlanRequirementChat {...baseProps} />);
    expect(screen.getByPlaceholderText(/补充背景、约束或交付要求/)).toHaveValue(
      '上次没发出去的要求'
    );
  });
});
