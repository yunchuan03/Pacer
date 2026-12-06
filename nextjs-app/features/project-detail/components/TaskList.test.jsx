import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ModalProvider, useModal } from '@/context/ModalContext';
import TaskList from './TaskList';

vi.mock('@/components/ui/EditableField', () => ({
  default: function MockEditableField({ initialValue, renderValue, className = '' }) {
    return <div className={className}>{renderValue ? renderValue(initialValue) : initialValue}</div>;
  },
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

describe('TaskList', () => {
  it('reveals subtasks when task is expanded and toggles subtask status', async () => {
    const onSubtaskStatusChange = vi.fn().mockResolvedValue({});

    renderWithModal(
      <TaskList
        tasks={[
          {
            id: 1,
            title: '父任务',
            description: '父任务说明',
            status: 'in_progress',
            estimated_hours: 4,
            subtasks: [
              {
                id: 11,
                task_id: 1,
                title: '子任务一',
                description: '拆分说明',
                status: 'pending',
                estimated_hours: 1.5,
                order: 1,
              },
            ],
          },
        ]}
        projectId={1}
        onTaskUpdate={vi.fn()}
        onTaskDelete={vi.fn()}
        onTaskStatusChange={vi.fn()}
        onSubtaskStatusChange={onSubtaskStatusChange}
        onTaskDecompose={vi.fn()}
        refreshTasks={vi.fn()}
      />
    );

    expect(screen.queryByText('子任务一')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '展开 父任务 的子任务' }));

    expect(screen.getByText('子任务一')).toBeInTheDocument();
    expect(screen.getByText('1.5h')).toBeInTheDocument();

    const checkbox = screen.getByRole('checkbox', { name: '切换子任务 子任务一 完成状态' });
    fireEvent.click(checkbox);

    await waitFor(() => {
      expect(onSubtaskStatusChange).toHaveBeenCalledWith(1, 11, 'completed');
    });
  });

  it('offers decompose action when no subtasks exist', async () => {
    const onTaskDecompose = vi.fn().mockResolvedValue({
      task: {
        id: 2,
        subtasks: [
          {
            id: 21,
            task_id: 2,
            title: '拆出的子任务',
            status: 'pending',
            estimated_hours: 1,
          },
        ],
      },
      used_fallback_blocks: false,
    });

    renderWithModal(
      <TaskList
        tasks={[
          {
            id: 2,
            title: '待拆分任务',
            description: '较大的任务',
            status: 'pending',
            estimated_hours: 6,
            subtasks: [],
          },
        ]}
        projectId={1}
        onTaskUpdate={vi.fn()}
        onTaskDelete={vi.fn()}
        onTaskStatusChange={vi.fn()}
        onTaskDecompose={onTaskDecompose}
        refreshTasks={vi.fn()}
      />
    );

    expect(screen.getByText('尚未拆分子任务')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '拆分任务' }));

    await waitFor(() => {
      expect(onTaskDecompose).toHaveBeenCalledWith(2);
    });
  });

  it('opens ConfirmDialog when clicking delete task icon button', async () => {
    const onTaskDelete = vi.fn().mockResolvedValue(undefined);

    renderWithModal(
      <TaskList
        tasks={[
          {
            id: 3,
            title: '可删除任务',
            description: '说明',
            status: 'pending',
            estimated_hours: 2,
            subtasks: [],
          },
        ]}
        projectId={1}
        onTaskUpdate={vi.fn()}
        onTaskDelete={onTaskDelete}
        onTaskStatusChange={vi.fn()}
        onTaskDecompose={vi.fn()}
        refreshTasks={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '删除任务 可删除任务' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
    await waitFor(() => {
      expect(onTaskDelete).toHaveBeenCalledWith(3);
    });
  });

  it('renders kanban view without N/A hours or placeholder hint', () => {
    renderWithModal(
      <TaskList
        tasks={[
          {
            id: 4,
            title: '未估时任务',
            status: 'pending',
            estimated_hours: null,
            subtasks: [],
          },
        ]}
        projectId={1}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '看板' }));
    expect(screen.getByText('未估时')).toBeInTheDocument();
    expect(screen.queryByText(/N\/A/)).not.toBeInTheDocument();
    expect(screen.queryByText('看板和阶段视图仅用于查看。')).not.toBeInTheDocument();
  });

  it('groups tasks by phases and supports expanding unexpanded phase', async () => {
    const onExpandPhase = vi.fn().mockResolvedValue({});

    renderWithModal(
      <TaskList
        phases={[
          {
            id: 101,
            order: 1,
            title: '准备阶段',
            deliverable: '完成开发环境',
            estimated_hours: 3,
            status: 'active',
            is_expanded: true,
          },
          {
            id: 102,
            order: 2,
            title: '核心实现阶段',
            deliverable: '打通主业务流程',
            estimated_hours: 10,
            status: 'outline',
            is_expanded: false,
          },
        ]}
        tasks={[
          {
            id: 1,
            phase_id: 101,
            title: '初始化项目',
            status: 'pending',
            estimated_hours: 3,
            subtasks: [],
          },
        ]}
        projectId={1}
        onExpandPhase={onExpandPhase}
      />
    );

    expect(screen.getByText('准备阶段')).toBeInTheDocument();
    expect(screen.getByText('核心实现阶段')).toBeInTheDocument();
    expect(screen.getByText('初始化项目')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '展开本阶段任务' }));

    await waitFor(() => {
      expect(onExpandPhase).toHaveBeenCalledWith(102);
    });
  });
});
