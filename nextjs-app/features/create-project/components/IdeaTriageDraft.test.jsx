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

  it('已经有了上次草稿时优先展示暂存内容', () => {
    writeAiText(aiDraftKeys.ideaTriageDraft(1), '上次没写完的想法');
    render(<IdeaTriageWorkspace />);
    expect(screen.getByLabelText('灵感倾倒输入框')).toHaveValue('上次没写完的想法');
  });
});
