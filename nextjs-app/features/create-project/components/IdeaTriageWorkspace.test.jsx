import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { usePiAgent } from '@/hooks/usePiAgent';
import { createScheduleEvent } from '@/services/scheduleApi';
import { notifyCandidateProjectCreated } from '@/utils/aiDraftStore';
import CreateProjectForm from './CreateProjectForm';

vi.mock('@/hooks/usePiAgent', () => ({
  usePiAgent: vi.fn(),
}));

vi.mock('@/services/scheduleApi', () => ({
  createScheduleEvent: vi.fn(),
  getPlanningInputs: vi.fn().mockResolvedValue({ data: { tasks: [], daily_preferences: [], events: [
    { id: 1, status: 'pending', start_time: '2026-12-16T14:00:00', end_time: '2026-12-16T15:30:00' },
  ] } }),
  getDailySchedule: vi.fn().mockResolvedValue({ data: [
    { id: 1, title: '评审', status: 'pending', start_time: '2026-12-16T14:00:00', end_time: '2026-12-16T15:30:00' },
  ] }),
  getDayPreference: vi.fn().mockResolvedValue({ data: null }),
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams('mode=triage'),
}));

const createTriageAgentState = (overrides = {}) => ({
  sessionId: 'triage-sess-1',
  messages: [
    { id: 'u1', role: 'user', content: '最近想学 Rust，顺便还要报销差旅发票' },
    { id: 'a1', role: 'assistant', content: '已为你拆出 1 个候选项目和 1 条零散待办。' },
  ],
  profileState: {
    summary: '聚焦后端语言进阶，并清理行政琐事',
    candidateProjects: [
      {
        id: 'project_1',
        title: 'Rust 后端实战入门',
        goal: '3 周内用 Rust 完成一个 REST API 小服务',
        description: '从所有权基础过渡到 Axum 实战项目',
        projectType: 'learning',
        priority: 'high',
        suggestedDays: 21,
        availableHoursPerDay: 1.5,
        rationale: '通过小项目建立真实手感',
      },
    ],
    looseTodos: [
      {
        id: 'todo_1',
        title: '提交本月差旅报销单',
        description: '整理电子发票并在系统提交',
        estimatedMinutes: 30,
        suggestedPeriod: '下午',
      },
    ],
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

const createClarifierAgentState = () => ({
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
});

describe('CreateProjectForm + IdeaTriageWorkspace', () => {
  afterEach(() => vi.useRealTimers());
  beforeEach(() => {
    vi.clearAllMocks();
    usePiAgent.mockImplementation(({ profileId }) =>
      profileId === 'idea-triage' ? createTriageAgentState() : createClarifierAgentState()
    );
    createScheduleEvent.mockResolvedValue({ data: { id: 99 }, error: null });
  });

  it('offers a short start or a full slot before booking and keeps the rest of the todo', async () => {
    vi.setSystemTime(new Date('2026-12-16T17:35:00'));
    const agent = createTriageAgentState({ updateProfileState: vi.fn() });
    agent.profileState.looseTodos[0].estimatedMinutes = 60;
    usePiAgent.mockImplementation(({ profileId }) => profileId === 'idea-triage' ? agent : createClarifierAgentState());
    render(<CreateProjectForm onGeneratePlan={vi.fn()} loading={false} />);
    fireEvent.click(screen.getByRole('button', { name: '加入今日日程' }));
    const short = await screen.findByRole('button', { name: /今天 17:35–18:00 · 先做 25 分钟/ });
    expect(screen.getByRole('button', { name: /明天 .*完整安排/ })).toBeVisible();
    expect(createScheduleEvent).not.toHaveBeenCalled();
    fireEvent.click(short);
    await waitFor(() => expect(createScheduleEvent).toHaveBeenCalledTimes(1));
    expect(agent.updateProfileState.mock.calls.at(-1)[0](agent.profileState).looseTodos[0].estimatedMinutes).toBe(35);
    expect(screen.queryByText('已加入日程')).not.toBeInTheDocument();
  });

  it('adds a loose todo directly to today schedule and fills candidate project into unlocked GoalForm', async () => {
    vi.setSystemTime(new Date('2026-12-16T14:15:00'));
    const onGeneratePlan = vi.fn();

    render(<CreateProjectForm onGeneratePlan={onGeneratePlan} loading={false} />);

    // 1. 验证灵感梳理工作区展示了候选项目和零散待办
    expect(screen.getByText('Rust 后端实战入门')).toBeInTheDocument();
    expect(screen.getByText('提交本月差旅报销单')).toBeInTheDocument();

    // 2. 零散待办一键加入今日日程
    fireEvent.click(screen.getByRole('button', { name: '加入今日日程' }));
    await waitFor(() => {
      expect(createScheduleEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          title: '提交本月差旅报销单',
          start_time: '2026-12-16T15:30:00',
          end_time: '2026-12-16T16:00:00',
          source_type: 'custom',
          status: 'pending',
        })
      );
    });
    expect(screen.getByText('已加入日程')).toBeInTheDocument();

    // 3. 候选项目「先调到表单微调」会填入表单并自动切换至 GoalForm，且无需强制对话即可直接生成
    fireEvent.click(screen.getByRole('button', { name: '先调到表单微调' }));

    expect(
      screen.getByDisplayValue('3 周内用 Rust 完成一个 REST API 小服务')
    ).toBeInTheDocument();

    const submitButton = screen.getByRole('button', { name: '直接生成计划' });
    expect(submitButton).not.toBeDisabled();
    fireEvent.click(submitButton);

    expect(onGeneratePlan).toHaveBeenCalledTimes(1);
    expect(onGeneratePlan.mock.calls[0][0]).toMatchObject({
      goal: '3 周内用 Rust 完成一个 REST API 小服务',
      priority: 'high',
      project_type: 'learning',
      available_hours_per_day: 1.5,
    });
    expect(onGeneratePlan.mock.calls[0][0].additional_context).toContain('通过小项目建立真实手感');
  });

  it('syncs project list and shows notice when assistant mutates a project', async () => {
    const onProjectMutated = vi.fn();
    let currentTriageState = createTriageAgentState({ activeTool: 'create_project' });
    usePiAgent.mockImplementation(({ profileId }) =>
      profileId === 'idea-triage' ? currentTriageState : createClarifierAgentState()
    );

    const { rerender } = render(
      <CreateProjectForm
        onGeneratePlan={vi.fn()}
        loading={false}
        onProjectMutated={onProjectMutated}
      />
    );

    expect(screen.getByText('正在创建项目...')).toBeInTheDocument();
    expect(onProjectMutated).not.toHaveBeenCalled();

    currentTriageState = createTriageAgentState({
      activeTool: null,
      profileState: {
        ...createTriageAgentState().profileState,
        projectMutationVersion: 1,
        lastProjectMutation: {
          action: 'create',
          projectId: 42,
          projectName: 'Rust 后端实战',
          updatedAt: Date.now(),
        },
      },
    });

    rerender(
      <CreateProjectForm
        onGeneratePlan={vi.fn()}
        loading={false}
        onProjectMutated={onProjectMutated}
      />
    );

    await waitFor(() => {
      expect(onProjectMutated).toHaveBeenCalledTimes(1);
    });
    expect(
      screen.getByText('已通过灵感助手创建项目 「Rust 后端实战」，项目列表已同步更新。')
    ).toBeInTheDocument();
  });

  it('supports deleting candidate projects, batch approving all projects, and manual reset confirmation without clearing history', async () => {
    const updateProfileState = vi.fn();
    const resetSession = vi.fn();
    const multiProjectState = createTriageAgentState({
      updateProfileState,
      resetSession,
      profileState: {
        summary: '同时推进两个小项目并处理差旅报销',
        candidateProjects: [
          {
            id: 'project_1',
            title: 'Rust 后端实战入门',
            goal: '3 周内用 Rust 完成一个 REST API 小服务',
            description: 'Axum 实战项目',
            projectType: 'learning',
            priority: 'high',
            suggestedDays: 21,
            availableHoursPerDay: 1.5,
            rationale: '建立手感',
          },
          {
            id: 'project_2',
            title: '个人知识库迁移',
            goal: '两周内把零散笔记整理成结构化知识库',
            description: '统一标签与检索',
            projectType: 'personal',
            priority: 'medium',
            suggestedDays: 14,
            availableHoursPerDay: 1,
            rationale: '降低信息查找成本',
          },
          {
            id: 'project_3',
            title: '临时不想做的点子',
            goal: '先删掉这个候选项',
            projectType: 'personal',
            priority: 'low',
            suggestedDays: 7,
            availableHoursPerDay: 1,
          },
        ],
        looseTodos: [
          {
            id: 'todo_1',
            title: '提交本月差旅报销单',
            description: '整理电子发票并在系统提交',
            estimatedMinutes: 30,
            suggestedPeriod: '下午',
          },
        ],
        openQuestions: [],
        createdProjectKeys: [],
        scheduledTodoKeys: [],
        readyToConverge: true,
        turnCount: 1,
      },
    });

    usePiAgent.mockImplementation(({ profileId }) =>
      profileId === 'idea-triage' ? multiProjectState : createClarifierAgentState()
    );

    const onApproveAllCandidates = vi.fn(async (projects, callbacks) => {
      const succeeded = [];
      for (const project of projects) {
        callbacks?.onItemSuccess?.(project, { id: 100, name: project.title }, project.id);
        succeeded.push({ project, candidateKey: project.id, title: project.title });
      }
      return { total: projects.length, succeeded, failed: [] };
    });

    render(
      <CreateProjectForm
        onGeneratePlan={vi.fn()}
        loading={false}
        onApproveAllCandidates={onApproveAllCandidates}
      />
    );

    // 1. 删除第 3 个不需要的候选项目
    fireEvent.click(screen.getByRole('button', { name: '删除候选项目 临时不想做的点子' }));
    expect(screen.queryByText('临时不想做的点子')).not.toBeInTheDocument();
    expect(screen.getByText('候选项目（2）')).toBeInTheDocument();
    expect(updateProfileState).toHaveBeenCalled();

    // 2. 点击「一键批准所有项目」，仅对剩余 2 个未创建项目执行批量立项，且对话与待办保留
    fireEvent.click(screen.getByRole('button', { name: '一键批准所有项目' }));
    await waitFor(() => {
      expect(onApproveAllCandidates).toHaveBeenCalledTimes(1);
    });
    expect(onApproveAllCandidates.mock.calls[0][0].map((p) => p.id)).toEqual([
      'project_1',
      'project_2',
    ]);
    expect(
      await screen.findByText('已一键批准并创建全部 2 个项目，灵感助手的对话记录与待办已保留。')
    ).toBeInTheDocument();
    expect(screen.getByText('已为你拆出 1 个候选项目和 1 条零散待办。')).toBeInTheDocument();
    expect(screen.getByText('提交本月差旅报销单')).toBeInTheDocument();

    // 3. 单个项目创建事件仅标记状态，不清空历史
    await act(async () => {
      notifyCandidateProjectCreated({
        userId: 1,
        candidateKey: 'project_1',
        projectId: 101,
        projectName: 'Rust 后端实战入门',
      });
    });
    expect(screen.getByText('已为你拆出 1 个候选项目和 1 条零散待办。')).toBeInTheDocument();
    expect(resetSession).not.toHaveBeenCalled();

    // 4. 只有用户手动点「清空对话」并二次确认才会清空
    fireEvent.click(screen.getByRole('button', { name: '清空对话' }));
    expect(resetSession).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '确认清空' }));
    expect(resetSession).toHaveBeenCalledTimes(1);
  });

  it('does not render empty assistant bubbles for tool-call-only or json-only messages', () => {
    usePiAgent.mockImplementation(({ profileId }) =>
      profileId === 'idea-triage'
        ? createTriageAgentState({
            messages: [
              { id: 'u1', role: 'user', content: '帮我查一下现有项目并梳理一下' },
              { id: 'tool-empty-1', role: 'assistant', content: '' },
              { id: 'tool-empty-2', role: 'assistant', content: '   ' },
              {
                id: 'json-only',
                role: 'assistant',
                content: '```json\n{"summary":"仅结构化块"}\n```',
              },
              { id: 'a-final', role: 'assistant', content: '已为你查完现有项目并整理好候选项。' },
            ],
          })
        : createClarifierAgentState()
    );

    render(<CreateProjectForm onGeneratePlan={vi.fn()} loading={false} />);

    // 只应渲染 1 个有效的「灵感梳理助手」气泡，空消息与纯 JSON 块不会产生空气泡
    expect(screen.getAllByText('灵感梳理助手')).toHaveLength(1);
    expect(screen.getByText('已为你查完现有项目并整理好候选项。')).toBeInTheDocument();
  });
});
