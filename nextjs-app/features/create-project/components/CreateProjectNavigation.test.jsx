import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { usePiAgent } from '@/hooks/usePiAgent';
import CreateProjectForm from './CreateProjectForm';
import { aiDraftKeys } from '@/utils/aiDraftStore';

vi.mock('@/hooks/usePiAgent', () => ({
  usePiAgent: vi.fn(),
}));

// 模拟「离开创建页去了日程页，再回到创建页」：整个组件树被卸载后重新挂载
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams('mode=form'),
}));

const agentState = (overrides = {}) => ({
  sessionId: null,
  messages: [],
  profileState: {
    clarifiedSummary: '',
    currentLevel: null,
    preferredLearningStyle: null,
    constraints: [],
    deliverables: [],
    openQuestions: [],
    proposedOutline: [],
    readyForApproval: false,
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

describe('离开创建页再回来的续填', () => {
  let state;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    state = agentState();
    usePiAgent.mockImplementation(() => state);
  });

  it('中途去看日程再回来，手填的目标 / 日期 / 优先级 / 类型都还在', () => {
    const { unmount } = render(<CreateProjectForm loading={false} />);

    fireEvent.change(screen.getByLabelText('目标'), {
      target: { value: '我想做一个可上线的 AI 项目管理器' },
    });
    fireEvent.change(screen.getByLabelText('目标完成日期'), {
      target: { value: '2026-06-01' },
    });
    fireEvent.click(screen.getByRole('button', { name: /高/ }));
    fireEvent.click(screen.getByRole('button', { name: /工作/ }));

    unmount(); // ← 点到「日程」页面

    render(<CreateProjectForm loading={false} />); // ← 回到创建页

    expect(screen.getByLabelText('目标')).toHaveValue('我想做一个可上线的 AI 项目管理器');
    expect(screen.getByLabelText('目标完成日期')).toHaveValue('2026-06-01');
    expect(screen.getByRole('button', { name: /高/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /工作/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('中途去看日程再回来，需求对话输入框里没发出去的半句话还在', () => {
    const { unmount } = render(<CreateProjectForm loading={false} />);

    fireEvent.change(screen.getByLabelText('目标'), {
      target: { value: '做一个可上线的 AI 项目管理器' },
    });
    fireEvent.change(screen.getByLabelText('目标完成日期'), {
      target: { value: '2026-06-01' },
    });
    fireEvent.change(screen.getByPlaceholderText(/补充背景、约束或交付要求/), {
      target: { value: '希望偏重实战，还要包含部署' },
    });

    unmount();
    render(<CreateProjectForm loading={false} />);

    expect(screen.getByPlaceholderText(/补充背景、约束或交付要求/)).toHaveValue(
      '希望偏重实战，还要包含部署'
    );
  });

  it('跨页面导航回来后，已应用过的候选项目草稿不会被重复应用，避免把恢复的对话清掉', async () => {
    const draft = {
      id: 'draft-keep-chat',
      title: '个人知识库迁移',
      goal: '两周内将零散笔记迁移到统一结构',
      endDate: '2026-03-15',
      priority: 'high',
      projectType: 'personal',
      availableHoursPerDay: 1.5,
      additionalContext: '聚焦高频工作笔记',
    };
    const pendingKey = aiDraftKeys.pendingProjectDraft(1);
    localStorage.setItem(pendingKey, JSON.stringify(draft));

    const first = render(<CreateProjectForm loading={false} />);
    fireEvent.change(screen.getByLabelText('目标完成日期'), { target: { value: '2026-03-15' } });

    // 首次应用草稿：resetSession 会被调用一次
    await waitFor(() => {
      expect(state.resetSession).toHaveBeenCalled();
    });
    const resetCountAfterFirstApply = state.resetSession.mock.calls.length;

    // 模拟离开去日程页再回来（草稿仍在 localStorage 里被重新读出）
    first.unmount();
    render(<CreateProjectForm loading={false} />);

    await waitFor(() => {
      expect(screen.getByLabelText('目标')).toHaveValue('两周内将零散笔记迁移到统一结构');
    });

    // 关键：回来后不应再次 resetSession，否则会把刚恢复的对话清空
    expect(state.resetSession.mock.calls.length).toBe(resetCountAfterFirstApply);
  });

  it('创建项目成功后表单暂存被清空，下次进来是干净的新建', async () => {
    const { unmount } = render(<CreateProjectForm loading={false} />);
    fireEvent.change(screen.getByLabelText('目标'), { target: { value: '上一个项目' } });
    unmount();

    // 模拟 ProjectContext 在创建成功后做的清理
    const { clearCompletedAiConversations } = await import('@/utils/aiDraftStore');
    clearCompletedAiConversations(1);

    render(<CreateProjectForm loading={false} />);
    expect(screen.getByLabelText('目标')).toHaveValue('');
  });

  it('灵感梳理那侧：离开页面再回来，输入框草稿仍能续写', () => {
    usePiAgent.mockImplementation(() => agentState());
    const { unmount } = render(<CreateProjectForm loading={false} />);
    fireEvent.click(screen.getByRole('tab', { name: /AI 灵感梳理/ }));

    fireEvent.change(screen.getByLabelText('灵感倾倒输入框'), {
      target: { value: '写到一半的灵感，等会再聊' },
    });
    unmount();

    render(<CreateProjectForm loading={false} />);
    expect(screen.getByLabelText('灵感倾倒输入框')).toHaveValue('写到一半的灵感，等会再聊');
  });
});
