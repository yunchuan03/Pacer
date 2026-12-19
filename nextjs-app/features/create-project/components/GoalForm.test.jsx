import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { usePiAgent } from '@/hooks/usePiAgent';
import GoalForm from './GoalForm';

vi.mock('@/hooks/usePiAgent', () => ({
  usePiAgent: vi.fn(),
}));

const createDefaultAgentState = (overrides = {}) => ({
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

describe('GoalForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // GoalForm 会把未完成的表单暂存到 localStorage，用例之间必须隔离
    localStorage.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-01T00:00:00.000Z'));
    usePiAgent.mockReturnValue(createDefaultAgentState());
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('can clarify an undated goal and only sets the estimate when accepted', () => {
    const agent = createDefaultAgentState();
    usePiAgent.mockReturnValue(agent);
    render(<GoalForm generatePlan={vi.fn()} loading={false} />);
    fireEvent.change(screen.getByLabelText('目标'), { target: { value: '完成 10 小时课程' } });
    expect(screen.getByRole('button', { name: /采用建议 · 3月6日/ })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: '暂不确定' }));
    expect(agent.sendMessage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '开始需求对话' }));
    expect(agent.sendMessage).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ endDate: '' }));
    expect(screen.getByRole('button', { name: '直接生成计划' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '估算日期' }));
    fireEvent.click(screen.getByRole('button', { name: /采用建议/ }));
    expect(screen.getByLabelText('目标完成日期')).toHaveValue('2026-03-06');
  });

  it('unlocks direct plan submission as soon as goal and endDate are filled without forcing chat', () => {
    const generatePlan = vi.fn();
    const agentState = createDefaultAgentState();
    usePiAgent.mockReturnValue(agentState);

    render(<GoalForm generatePlan={generatePlan} loading={false} />);

    const submitButton = screen.getByRole('button', { name: '直接生成计划' });
    expect(submitButton).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: '开始需求对话' }));
    expect(agentState.sendMessage).not.toHaveBeenCalled();
    expect(
      screen.getByText('写下目标就可以开始需求对话。')
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('目标'), {
      target: { value: '4 周完成系统设计复习' },
    });
    fireEvent.change(screen.getByLabelText('目标完成日期'), {
      target: { value: '2026-04-01' },
    });

    expect(submitButton).not.toBeDisabled();
    fireEvent.click(submitButton);

    expect(generatePlan).toHaveBeenCalledTimes(1);
    expect(generatePlan).toHaveBeenCalledWith({
      user_id: 1,
      goal: '4 周完成系统设计复习',
      end_date: '2026-04-01',
      priority: 'medium',
      project_type: 'learning',
      available_hours_per_day: 2,
      additional_context: null,
      current_level: null,
      preferred_learning_style: null,
    });
  });

  it('prefills fields from an idea-triage draft and carries draft context on submit', () => {
    const generatePlan = vi.fn();
    const onClearDraft = vi.fn();

    render(
      <GoalForm
        generatePlan={generatePlan}
        loading={false}
        onClearDraft={onClearDraft}
        draft={{
          id: 'draft-1',
          title: '个人知识库迁移',
          goal: '两周内将零散笔记迁移到统一结构',
          endDate: '2026-03-15',
          priority: 'high',
          projectType: 'personal',
          availableHoursPerDay: 1.5,
          additionalContext: '聚焦高频工作笔记，避免一次性全量搬运',
        }}
      />
    );

    expect(screen.getByDisplayValue('两周内将零散笔记迁移到统一结构')).toBeInTheDocument();
    expect(screen.getByDisplayValue('2026-03-15')).toBeInTheDocument();
    expect(screen.getByText(/已从「AI 灵感梳理」填入：个人知识库迁移/)).toBeInTheDocument();

    const submitButton = screen.getByRole('button', { name: '直接生成计划' });
    expect(submitButton).not.toBeDisabled();
    fireEvent.click(submitButton);

    expect(generatePlan).toHaveBeenCalledTimes(1);
    const submitted = generatePlan.mock.calls[0][0];
    expect(submitted).toMatchObject({
      goal: '两周内将零散笔记迁移到统一结构',
      end_date: '2026-03-15',
      priority: 'high',
      project_type: 'personal',
      available_hours_per_day: 1.5,
    });
    expect(submitted.additional_context).toContain('聚焦高频工作笔记');
  });

  it('sends requirement chat messages with form context including quarter-hour budget', () => {
    const generatePlan = vi.fn();
    const agentState = createDefaultAgentState();
    usePiAgent.mockReturnValue(agentState);

    render(<GoalForm generatePlan={generatePlan} loading={false} />);

    fireEvent.change(screen.getByLabelText('目标'), {
      target: { value: '做一个可上线的 AI 项目管理器' },
    });
    fireEvent.change(screen.getByLabelText('目标完成日期'), {
      target: { value: '2026-06-01' },
    });
    fireEvent.change(screen.getByLabelText('每天投入时间'), {
      target: { value: '2.25' },
    });
    fireEvent.click(screen.getByRole('button', { name: /高/ }));
    fireEvent.click(screen.getByRole('button', { name: /工作/ }));

    fireEvent.change(screen.getByLabelText('需求对话澄清（可选）'), {
      target: { value: '希望偏重实战，并包含部署与文档交付。' },
    });
    fireEvent.click(screen.getByRole('button', { name: '发送要求' }));

    expect(agentState.sendMessage).toHaveBeenCalledWith(
      '希望偏重实战，并包含部署与文档交付。',
      {
        goal: '做一个可上线的 AI 项目管理器',
        endDate: '2026-06-01',
        priority: 'high',
        projectType: 'work',
        availableHoursPerDay: 2.25,
      }
    );
  });

  it('supports optional manual approval toggle and submits compiled brief', () => {
    const generatePlan = vi.fn();
    const agentState = createDefaultAgentState({
      sessionId: 'sess-1',
      messages: [
        { id: 'm1', role: 'user', content: '我想做全栈实战项目' },
        { id: 'm2', role: 'assistant', content: '了解，请问你目前的前端与部署基础如何？' },
      ],
      profileState: {
        clarifiedSummary: '构建并上线全栈 AI 项目管理器',
        currentLevel: '有 React 基础',
        preferredLearningStyle: '实战驱动',
        constraints: ['仅工作日晚间推进'],
        deliverables: ['线上可访问版本', '部署文档'],
        openQuestions: [],
        proposedOutline: ['阶段一：后端接口', '阶段二：前端与部署'],
        readyForApproval: false,
        turnCount: 1,
      },
    });
    usePiAgent.mockReturnValue(agentState);

    render(<GoalForm generatePlan={generatePlan} loading={false} />);

    fireEvent.change(screen.getByLabelText('目标'), {
      target: { value: '做一个可上线的 AI 项目管理器' },
    });
    fireEvent.change(screen.getByLabelText('目标完成日期'), {
      target: { value: '2026-06-01' },
    });

    const manualCheckbox = screen.getByRole('checkbox', { name: '信息已充分，标记为已批准并生成' });
    fireEvent.click(manualCheckbox);

    const approveButton = screen.getByRole('button', { name: '批准计划并生成' });
    expect(approveButton).not.toBeDisabled();
    fireEvent.click(approveButton);

    expect(generatePlan).toHaveBeenCalledTimes(1);
    const submitted = generatePlan.mock.calls[0][0];
    expect(submitted).toMatchObject({
      user_id: 1,
      goal: '做一个可上线的 AI 项目管理器',
      end_date: '2026-06-01',
      priority: 'medium',
      project_type: 'learning',
      available_hours_per_day: 2,
      current_level: '有 React 基础',
      preferred_learning_style: '实战驱动',
    });
    expect(submitted.additional_context).toContain('构建并上线全栈 AI 项目管理器');
    expect(submitted.additional_context).toContain('线上可访问版本');
  });

  it('allows approval directly when readyForApproval is true and forwards quarter-hour budget', () => {
    const generatePlan = vi.fn();
    const agentState = createDefaultAgentState({
      sessionId: 'sess-2',
      messages: [
        { id: 'm1', role: 'user', content: '偏实战、包含部署与文档交付' },
        { id: 'm2', role: 'assistant', content: '已整理完成，可以批准生成计划。' },
      ],
      profileState: {
        clarifiedSummary: '偏重实战与上线交付的项目管理器开发',
        currentLevel: '熟悉 Next.js 与 FastAPI',
        preferredLearningStyle: '先跑通核心链路再迭代',
        constraints: ['每天 2.25 小时'],
        deliverables: ['生产部署', '运维文档'],
        openQuestions: [],
        proposedOutline: ['核心服务搭建', '上线验证'],
        readyForApproval: true,
        turnCount: 2,
      },
    });
    usePiAgent.mockReturnValue(agentState);

    render(<GoalForm generatePlan={generatePlan} loading={false} />);

    expect(screen.getByText('信息已充分，可批准生成')).toBeInTheDocument();
    expect(screen.getByText('待批准生成')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('目标'), {
      target: { value: '做一个可上线的 AI 项目管理器' },
    });
    fireEvent.change(screen.getByLabelText('目标完成日期'), {
      target: { value: '2026-06-01' },
    });
    fireEvent.change(screen.getByLabelText('每天投入时间'), {
      target: { value: '2.25' },
    });
    fireEvent.click(screen.getByRole('button', { name: /高/ }));
    fireEvent.click(screen.getByRole('button', { name: /工作/ }));

    const approveButton = screen.getByRole('button', { name: '批准计划并生成' });
    expect(approveButton).not.toBeDisabled();
    fireEvent.click(approveButton);

    expect(generatePlan).toHaveBeenCalledTimes(1);
    const submitted = generatePlan.mock.calls[0][0];
    expect(submitted).toMatchObject({
      user_id: 1,
      goal: '做一个可上线的 AI 项目管理器',
      end_date: '2026-06-01',
      priority: 'high',
      project_type: 'work',
      available_hours_per_day: 2.25,
      current_level: '熟悉 Next.js 与 FastAPI',
      preferred_learning_style: '先跑通核心链路再迭代',
    });
    expect(submitted.additional_context).toContain('偏重实战与上线交付的项目管理器开发');
  });

  it('renders streaming tool indicator, abort button and reset action', () => {
    const generatePlan = vi.fn();
    const agentState = createDefaultAgentState({
      sessionId: 'sess-3',
      messages: [{ id: 'm1', role: 'assistant', content: '正在分析' }],
      isStreaming: true,
      activeTool: 'update_plan_brief',
    });
    usePiAgent.mockReturnValue(agentState);

    render(<GoalForm generatePlan={generatePlan} loading={false} />);

    expect(screen.getByText('正在整理计划要点...')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '停止生成' }));
    expect(agentState.abort).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '重置对话' }));
    expect(agentState.resetSession).toHaveBeenCalledTimes(1);
  });

  it('shows long-horizon notice for very long projects', () => {
    const generatePlan = vi.fn();

    render(<GoalForm generatePlan={generatePlan} loading={false} />);

    fireEvent.change(screen.getByLabelText('目标完成日期'), {
      target: { value: '2026-12-31' },
    });

    expect(screen.getByText(/系统会优先只规划前两个月的阶段任务/)).toBeInTheDocument();
  });
});
