import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ModalProvider, useModal } from '@/context/ModalContext';
import DetailOverview from './DetailOverview';
import { updateTaskStatus } from '@/services/taskService';
import { deleteProject } from '@/services/projectService';

const pushMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: pushMock,
  }),
}));

vi.mock('@/services/taskService', () => ({
  updateTaskStatus: vi.fn(),
}));

vi.mock('@/services/projectService', () => ({
  deleteProject: vi.fn(),
}));

const ModalHost = () => {
  const { isOpen, modalContent } = useModal();
  return isOpen ? <div data-testid="modal-host">{modalContent}</div> : null;
};

const renderWithModal = (ui) =>
  render(
    <ModalProvider>
      {ui}
      <ModalHost />
    </ModalProvider>
  );

describe('DetailOverview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('uses task title as next action heading and can complete task', async () => {
    updateTaskStatus.mockResolvedValue({ data: { id: 11, status: 'completed' }, error: null });
    const onTaskComplete = vi.fn();

    renderWithModal(
      <DetailOverview
        project={{
          id: 1,
          name: '项目A',
          description: 'desc',
          status: 'in_progress',
          priority: 'high',
          start_date: '2026-04-01',
          end_date: '2026-04-30',
          total_tasks: 1,
          completed_tasks: 0,
          in_progress_tasks: 1,
          pending_tasks: 0,
          progress: 50,
          tasks: [
            { id: 11, title: '先做标题任务', description: 'do it', status: 'pending', priority: 'medium' },
          ],
        }}
        onTaskComplete={onTaskComplete}
      />
    );

    expect(screen.getByText('先做标题任务')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '标记为完成' }));

    await waitFor(() => {
      expect(updateTaskStatus).toHaveBeenCalledWith(11, 'completed');
      expect(onTaskComplete).toHaveBeenCalled();
    });
  });

  it('falls back to task name when title is missing and sorts next task by order', () => {
    renderWithModal(
      <DetailOverview
        project={{
          id: 2,
          name: '项目B',
          description: 'desc',
          status: 'in_progress',
          priority: 'medium',
          start_date: null,
          end_date: null,
          total_tasks: 2,
          completed_tasks: 0,
          in_progress_tasks: 1,
          pending_tasks: 1,
          progress: 10,
          tasks: [
            { id: 10, order: 2, title: '较晚顺序任务', status: 'pending', priority: 'high' },
            { id: 22, order: 1, name: '名称回退任务', description: 'fallback', status: 'pending', priority: 'low' },
          ],
        }}
      />
    );

    expect(screen.getByText('名称回退任务')).toBeInTheDocument();
    expect(screen.getByText('低优先级')).toBeInTheDocument();
    expect(screen.getByText('未设置')).toBeInTheDocument();
    expect(screen.queryByText('N/A')).not.toBeInTheDocument();
  });

  it('opens ConfirmDialog on delete and deletes project without window.confirm', async () => {
    deleteProject.mockResolvedValue({ data: null, error: null });

    renderWithModal(
      <DetailOverview
        project={{
          id: 3,
          name: '待删项目',
          status: 'pending',
          priority: 'low',
          total_tasks: 0,
          completed_tasks: 0,
          progress: 0,
          tasks: [],
        }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '删除项目' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('您确定要删除项目“待删项目”吗？此操作无法撤销。')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '确认删除' }));

    await waitFor(() => {
      expect(deleteProject).toHaveBeenCalledWith(3);
      expect(pushMock).toHaveBeenCalledWith('/');
    });
  });

  it('triggers onExpandPhase directly from phase roadmap and guides to next phase when active tasks finish', async () => {
    const onExpandPhase = vi.fn().mockResolvedValue({ created_tasks: [{ id: 101 }, { id: 102 }] });

    renderWithModal(
      <DetailOverview
        project={{
          id: 1,
          name: '滚动波测试项目',
          status: 'in_progress',
          priority: 'high',
          total_tasks: 2,
          completed_tasks: 2,
          progress: 100,
          phases: [
            {
              id: 10,
              order: 1,
              title: '阶段一：基础搭建',
              estimated_hours: 6,
              is_expanded: true,
              status: 'completed',
              completed_tasks: 2,
              total_tasks: 2,
            },
            {
              id: 11,
              order: 2,
              title: '阶段二：核心功能实现',
              deliverable: '完成核心接口',
              estimated_hours: 12,
              is_expanded: false,
              status: 'outline',
              completed_tasks: 0,
              total_tasks: 0,
            },
          ],
          tasks: [
            { id: 1, order: 1, title: '已完成任务A', status: 'completed', priority: 'medium' },
            { id: 2, order: 2, title: '已完成任务B', status: 'completed', priority: 'medium' },
          ],
        }}
        onExpandPhase={onExpandPhase}
      />
    );

    expect(screen.getByRole('link', { name: '查看今日路线' })).toHaveAttribute('href', '/schedule?project=1');
    expect(screen.queryByText('所有任务都已完成，当前没有待推进项。')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '展开下一阶段任务' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '展开本阶段任务' }));

    await waitFor(() => {
      expect(onExpandPhase).toHaveBeenCalledWith(11);
      expect(
        screen.getByText('已为「阶段二：核心功能实现」生成 2 个可执行任务，并同步到日程任务库。')
      ).toBeInTheDocument();
    });
  });

  it('allows activating pending project so its tasks appear in schedule', async () => {
    const onProjectStatusChange = vi.fn().mockResolvedValue({ id: 9, status: 'in_progress' });

    renderWithModal(
      <DetailOverview
        project={{
          id: 9,
          name: '待启用项目',
          status: 'pending',
          priority: 'medium',
          total_tasks: 1,
          completed_tasks: 0,
          progress: 0,
          tasks: [{ id: 1, title: '首任务', status: 'pending', priority: 'medium' }],
        }}
        onProjectStatusChange={onProjectStatusChange}
      />
    );

    expect(screen.getByText(/当前项目处于「待开始」状态/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '开始推进（加入日程）' }));

    await waitFor(() => {
      expect(onProjectStatusChange).toHaveBeenCalledWith('in_progress');
      expect(
        screen.getByText('项目已切换为「进行中」，未完成任务已同步至日程任务库。')
      ).toBeInTheDocument();
    });
  });

  it('guides user to AI-generate or manually add next phase when all existing phases are completed', async () => {
    const onGenerateNextPhase = vi.fn().mockResolvedValue({
      phase: { id: 20, order: 2, title: '阶段二：上线冲刺' },
      created_tasks: [{ id: 201 }],
    });
    const onCreatePhase = vi.fn().mockResolvedValue({
      phase: { id: 21, order: 2, title: '自定义复盘阶段' },
    });

    renderWithModal(
      <DetailOverview
        project={{
          id: 5,
          name: '单阶段完结项目',
          status: 'in_progress',
          priority: 'high',
          total_tasks: 1,
          completed_tasks: 1,
          progress: 100,
          phases: [
            {
              id: 19,
              order: 1,
              title: '阶段一：原型',
              is_expanded: true,
              status: 'completed',
              total_tasks: 1,
              completed_tasks: 1,
            },
          ],
          tasks: [{ id: 1, phase_id: 19, title: '完成原型', status: 'completed' }],
        }}
        onGenerateNextPhase={onGenerateNextPhase}
        onCreatePhase={onCreatePhase}
      />
    );

    expect(screen.getByText('准备进入下一阶段，或收尾归档？')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'AI 生成下一阶段' }));
    fireEvent.change(screen.getByLabelText(/上阶段复盘/), {
      target: { value: '原型已验证通过，准备上线' },
    });
    fireEvent.click(screen.getByRole('button', { name: '生成下一阶段与任务' }));

    await waitFor(() => {
      expect(onGenerateNextPhase).toHaveBeenCalledWith({
        additional_context: '原型已验证通过，准备上线',
        auto_expand: true,
      });
    });

    fireEvent.click(screen.getByRole('button', { name: '手动加一阶段' }));
    fireEvent.change(screen.getByLabelText('阶段名称'), {
      target: { value: '自定义复盘阶段' },
    });
    fireEvent.click(screen.getByRole('button', { name: '创建阶段' }));

    await waitFor(() => {
      expect(onCreatePhase).toHaveBeenCalledWith(
        expect.objectContaining({ title: '自定义复盘阶段' })
      );
    });
  });
});
