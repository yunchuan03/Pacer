import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import AIAssistTrigger from './AIAssistTrigger';
import { requestAIAssistEdit } from '@/services/aiAssistService';
import { aiDraftKeys, readAiText } from '@/utils/aiDraftStore';

vi.mock('@/services/aiAssistService', () => ({
  requestAIAssistEdit: vi.fn(),
}));

describe('AIAssistTrigger 输入框', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('Enter 只换行，Ctrl + Enter 才生成；草稿会暂存并在重新打开时恢复', async () => {
    requestAIAssistEdit.mockResolvedValue({ scene: 'goal_framing', suggestions: [] });

    const { unmount } = render(
      <AIAssistTrigger scene="goal_framing" buttonLabel="AI 帮我想" dialogTitle="AI 帮我想目标" />
    );

    fireEvent.click(screen.getByRole('button', { name: 'AI 帮我想' }));
    const textarea = screen.getByLabelText('告诉 AI 你希望如何优化或思考');

    fireEvent.change(textarea, { target: { value: '多强调可交付' } });
    expect(readAiText(aiDraftKeys.aiAssistDraft('goal_framing'))).toBe('多强调可交付');

    // Enter 不发送
    expect(fireEvent.keyDown(textarea, { key: 'Enter' })).toBe(true);
    expect(requestAIAssistEdit).not.toHaveBeenCalled();

    // Ctrl + Enter 发送
    expect(fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true })).toBe(false);
    expect(requestAIAssistEdit).toHaveBeenCalledWith(
      expect.objectContaining({ scene: 'goal_framing', userInstruction: '多强调可交付' })
    );

    unmount();

    render(
      <AIAssistTrigger scene="goal_framing" buttonLabel="AI 帮我想" dialogTitle="AI 帮我想目标" />
    );
    fireEvent.click(screen.getByRole('button', { name: 'AI 帮我想' }));
    expect(screen.getByLabelText('告诉 AI 你希望如何优化或思考')).toHaveValue('多强调可交付');
  });
});
