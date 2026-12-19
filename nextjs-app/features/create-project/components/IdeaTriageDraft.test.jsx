import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { usePiAgent } from '@/hooks/usePiAgent';
import IdeaTriageWorkspace from './IdeaTriageWorkspace';
import { aiDraftKeys, readAiText, writeAiText } from '@/utils/aiDraftStore';

vi.mock('@/hooks/usePiAgent', () => ({
  usePiAgent: vi.fn(),
}));

vi.mock('@/services/scheduleApi', () => ({
  createScheduleEvent: vi.fn(),
}));

const createEmptyTriageState = (overrides = {}) => ({
  sessionId: null,
  messages: [],
  profileState: {
    summary: '',
    candidateProjects: [],
    looseTodos: [],
    openQuestions: [],
    readyToConverge: false,
    turnCount: 0,
  },
  status: 'idle',
  isStreaming: false,
  activeTool: null,
  error: null,
  startSession: vi.fn(),
  sendMessage: vi.fn(),
  abort: vi.fn(),
  resetSession: vi.fn(),
  ...overrides,
});

describe('IdeaTriageWorkspace 输入框', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    usePiAgent.mockImplementation(() => createEmptyTriageState());
  });

  it('Enter 只换行，不发送', () => {
    const state = createEmptyTriageState();
    usePiAgent.mockImplementation(() => state);
    render(<IdeaTriageWorkspace />);

    const textarea = screen.getByLabelText('灵感倾倒输入框');
    fireEvent.change(textarea, { target: { value: '第一行' } });

    const notPrevented = fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(notPrevented).toBe(true);
    expect(state.sendMessage).not.toHaveBeenCalled();
  });

  it('Ctrl + Enter 发送并清空草稿', () => {
    const state = createEmptyTriageState();
    usePiAgent.mockImplementation(() => state);
    render(<IdeaTriageWorkspace />);

    const textarea = screen.getByLabelText('灵感倾倒输入框');
    fireEvent.change(textarea, { target: { value: '想学 Rust\n顺便报销发票' } });

    const notPrevented = fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true });
    expect(notPrevented).toBe(false);
    expect(state.sendMessage).toHaveBeenCalledWith('想学 Rust\n顺便报销发票', {
      source: 'idea-triage-workspace',
    });
    expect(textarea).toHaveValue('');
  });

  it('未发送的草稿会被暂存，并在重新挂载后恢复', () => {
    const userId = 1;
    const key = aiDraftKeys.ideaTriageDraft(userId);

    const { unmount } = render(<IdeaTriageWorkspace />);
    fireEvent.change(screen.getByLabelText('灵感倾倒输入框'), {
      target: { value: '写到一半的灵感' },
    });
    expect(readAiText(key)).toBe('写到一半的灵感');

    unmount();

    render(<IdeaTriageWorkspace />);
    expect(screen.getByLabelText('灵感倾倒输入框')).toHaveValue('写到一半的灵感');
  });

  it.each([false, true])('清空对话时保留草稿，是否同时清除候选项由用户决定（%s）', (removeItems) => {
    const state = createEmptyTriageState({
      messages: [{ id: 'a1', role: 'assistant', content: '准备好候选项了' }],
      profileState: { looseTodos: [{ id: 't1', title: '报销' }] },
    });
    usePiAgent.mockReturnValue(state);
    const key = aiDraftKeys.ideaTriageDraft(1);
    writeAiText(key, '未发送的灵感');
    render(<IdeaTriageWorkspace />);
    fireEvent.click(screen.getByRole('button', { name: '清空对话' }));
    const checkbox = screen.getByRole('checkbox', { name: '同时清除候选项目和零散待办' });
    expect(checkbox).not.toBeChecked();
    if (removeItems) fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: '确认清空' }));
    expect(state.resetSession).toHaveBeenCalledWith({ keepTriageItems: !removeItems });
    expect(readAiText(key)).toBe('未发送的灵感');
    expect(screen.getByLabelText('灵感倾倒输入框')).toHaveValue('未发送的灵感');
  });

  it('已经有了上次草稿时优先展示暂存内容', () => {
    writeAiText(aiDraftKeys.ideaTriageDraft(1), '上次没写完的想法');
    render(<IdeaTriageWorkspace />);
    expect(screen.getByLabelText('灵感倾倒输入框')).toHaveValue('上次没写完的想法');
  });
});
