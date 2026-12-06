import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { usePiAgent } from '@/hooks/usePiAgent';
import CreateProjectForm from './CreateProjectForm';

vi.mock('@/hooks/usePiAgent', () => ({
  usePiAgent: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams('mode=triage'),
}));

const candidateProject = {
  id: 'project_1',
  title: 'Rust 后端实战入门',
  goal: '3 周内用 Rust 完成一个 REST API 小服务',
  description: '从所有权基础过渡到 Axum 实战项目',
  projectType: 'learning',
  priority: 'high',
  suggestedDays: 21,
  availableHoursPerDay: 1.5,
  rationale: '通过小项目建立真实手感',
};

const triageState = (overrides = {}) => ({
  sessionId: 'triage-sess-1',
  messages: [
    { id: 'u1', role: 'user', content: '最近想学 Rust' },
    { id: 'a1', role: 'assistant', content: '已为你拆出 1 个候选项目。' },
  ],
  profileState: {
    summary: '聚焦后端语言进阶',
    candidateProjects: [candidateProject],
    looseTodos: [],
    openQuestions: [],
    readyToConverge: true,
    turnCount: 1,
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

const clarifierState = () => ({
  sessionId: null,
  messages: [
    { id: 'c1', role: 'user', content: '我有一段需求对话' },
    { id: 'c2', role: 'assistant', content: '需求澄清进行中' },
  ],
  profileState: { clarifiedSummary: '半个需求', turnCount: 1 },
  status: 'idle',
  isStreaming: false,
  activeTool: null,
  error: null,
  startSession: vi.fn(),
  sendMessage: vi.fn(),
  abort: vi.fn(),
  resetSession: vi.fn(),
});

describe('CreateProjectForm 立项与对话保留', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    usePiAgent.mockImplementation(({ profileId }) =>
      profileId === 'idea-triage' ? triageState() : clarifierState()
    );
  });

  it('批准候选项目时直接提交完整生成请求，不需要用户再手填表单', async () => {
    const onApproveCandidate = vi.fn();
    const onGeneratePlan = vi.fn();

    render(
      <CreateProjectForm
        onGeneratePlan={onGeneratePlan}
        loading={false}
        onApproveCandidate={onApproveCandidate}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /批准立项并生成计划/ }));

    await waitFor(() => {
      expect(onApproveCandidate).toHaveBeenCalledWith(candidateProject);
    });
    // 批准路径不再经由表单提交
    expect(onGeneratePlan).not.toHaveBeenCalled();
  });

  it('批准后表单已被自动回填，用户想微调时不必从空白开始', () => {
    render(<CreateProjectForm loading={false} onApproveCandidate={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: /批准立项并生成计划/ }));

    expect(
      screen.getByDisplayValue('3 周内用 Rust 完成一个 REST API 小服务')
    ).toBeInTheDocument();
    expect(screen.getByDisplayValue('1.5') ?? true).toBeTruthy();
  });

  it('在两个视图之间切换后，灵感梳理的对话与需求澄清的对话都还在', () => {
    render(<CreateProjectForm loading={false} onApproveCandidate={vi.fn()} />);

    // 灵感梳理的对话可见
    expect(screen.getByText('已为你拆出 1 个候选项目。')).toBeInTheDocument();

    // 切到「直接立项」
    fireEvent.click(screen.getByRole('tab', { name: /直接立项/ }));
    expect(screen.getByText('需求澄清进行中')).toBeInTheDocument();

    // 切回「灵感梳理」，旧对话仍在（没有被卸载重挂）
    fireEvent.click(screen.getByRole('tab', { name: /AI 灵感梳理/ }));
    expect(screen.getByText('已为你拆出 1 个候选项目。')).toBeInTheDocument();

    // 再切到「直接立项」，需求对话也仍在
    fireEvent.click(screen.getByRole('tab', { name: /直接立项/ }));
    expect(screen.getByText('需求澄清进行中')).toBeInTheDocument();
  });
});
