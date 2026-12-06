import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi, beforeEach } from 'vitest';
import { aiDraftKeys, writeAiJson } from '@/utils/aiDraftStore';

import AIPlanPreview from './AIPlanPreview';

const pushMock = vi.fn();
const mockUseProjectPlan = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: pushMock,
  }),
}));

vi.mock('@/context/ProjectContext', () => ({
  useProjectPlan: () => mockUseProjectPlan(),
}));

const basePlanState = (overrides = {}) => ({
  plan: {
    project: {
      name: '阶段性计划',
      start_date: '2026-05-11',
      end_date: '2026-07-10',
      total_estimated_hours: 77,
    },
    phases: [
      {
        order: 1,
        title: '核心原型阶段',
        deliverable: '完成基础服务搭建',
        estimated_hours: 6,
        is_expanded: true,
      },
      {
        order: 2,
        title: '完善交付阶段',
        deliverable: '联调与上线',
        estimated_hours: 12,
        is_expanded: false,
      },
    ],
    tasks: [
      {
        title: '任务一',
        description: 'desc',
        estimated_hours: 6,
        order: 1,
      },
    ],
    learning_path_explanation: '请优先完成当前阶段任务；完成后再继续生成下一阶段计划。',
    warnings: [
      {
        code: 'phase_limited',
        title: '当前仅生成前两个月计划',
        message: '请先完成本阶段任务，再继续规划下一阶段。',
      },
    ],
  },
  activeCandidateMeta: null,
  loading: false,
  error: null,
  feedbackLoading: false,
  feedbackError: null,
  createProject: vi.fn(),
  revisePlanWithFeedback: vi.fn(),
  updatePlanField: vi.fn(),
  updateTaskField: vi.fn(),
  deleteTask: vi.fn(),
  addTask: vi.fn(),
  ...overrides,
});

describe('AIPlanPreview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockUseProjectPlan.mockReturnValue(basePlanState());
  });

  it('renders planning warnings and execution guidance', () => {
    render(<AIPlanPreview />);

    expect(screen.getByText('项目阶段路标')).toBeInTheDocument();
    expect(screen.getByText('核心原型阶段')).toBeInTheDocument();
    expect(screen.getByText('待后续展开')).toBeInTheDocument();
    expect(screen.getByText('规划提醒')).toBeInTheDocument();
    expect(screen.getByText('当前仅生成前两个月计划')).toBeInTheDocument();
    expect(screen.getByText('请先完成本阶段任务，再继续规划下一阶段。')).toBeInTheDocument();
    expect(screen.getByText('执行说明')).toBeInTheDocument();
    expect(screen.getByText('请优先完成当前阶段任务；完成后再继续生成下一阶段计划。')).toBeInTheDocument();
  });

  it('stays on /create with a success notice when creating a candidate while other triage items remain', async () => {
    writeAiJson(aiDraftKeys.conversation('idea-triage', 1), {
      messages: [
        { id: 'u1', role: 'user', content: '两个想法' },
        { id: 'a1', role: 'assistant', content: '拆成两个候选项目' },
      ],
      profileState: {
        candidateProjects: [
          { id: 'p1', title: '项目一' },
          { id: 'p2', title: '项目二' },
        ],
        looseTodos: [],
        createdProjectKeys: [],
        scheduledTodoKeys: [],
      },
    });

    const createProject = vi.fn().mockResolvedValue({ id: 55, name: '项目一' });
    let currentState = basePlanState({
      activeCandidateMeta: { candidateKey: 'p1', title: '项目一' },
      createProject,
    });
    mockUseProjectPlan.mockImplementation(() => currentState);

    const { rerender } = render(<AIPlanPreview />);
    fireEvent.click(screen.getByRole('button', { name: '创建项目' }));

    await waitFor(() => {
      expect(createProject).toHaveBeenCalledTimes(1);
    });
    expect(pushMock).not.toHaveBeenCalled();

    currentState = basePlanState({ plan: null, activeCandidateMeta: null, createProject });
    rerender(<AIPlanPreview />);
    expect(screen.getByText('已创建项目「项目一」')).toBeInTheDocument();
  });
});
