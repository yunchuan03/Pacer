import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TASK_ADD_EVENT, TASK_DRAG_DATA_TYPE } from '../constants';
import TaskLibrary from './TaskLibrary';

const mockUseUnscheduledTasks = vi.fn();
const mockDecomposeScheduleTask = vi.fn();

vi.mock('../services/scheduleService', () => ({
  decomposeScheduleTask: (...args) => mockDecomposeScheduleTask(...args),
}));

vi.mock('../hooks/useUnscheduledTasks', () => ({
  default: () => mockUseUnscheduledTasks(),
}));

describe('TaskLibrary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows decomposed subtask preview when expanded and stops propagation', () => {
    const addListener = vi.fn();
    window.addEventListener(TASK_ADD_EVENT, addListener);

    mockUseUnscheduledTasks.mockReturnValue({
      tasks: [
        {
          id: 1,
          title: '父任务',
          description: '父任务说明',
          estimated_hours: 4,
          order: 1,
          subtasks: [
            {
              id: 11,
              task_id: 1,
              title: '子任务一',
              description: '拆分后的事项',
              status: 'pending',
              estimated_hours: 1,
            },
          ],
        },
      ],
      loading: false,
      error: null,
      refetch: vi.fn(),
      removeTaskById: vi.fn(),
    });

    render(<TaskLibrary />);

    expect(screen.getByText('已拆分 1 个子任务')).toBeInTheDocument();
    expect(screen.queryByText('子任务一')).not.toBeInTheDocument();

    const expandButton = screen.getByRole('button', { name: '展开 父任务 的子任务' });
    fireEvent.click(expandButton);

    expect(screen.getByText('子任务一')).toBeInTheDocument();
    expect(screen.getByText('拆分后的事项')).toBeInTheDocument();
    expect(addListener).not.toHaveBeenCalled();

    const subtaskItem = screen.getByText('子任务一').closest('li');
    expect(subtaskItem).toHaveAttribute('draggable', 'true');

    const setData = vi.fn();
    fireEvent.dragStart(subtaskItem, {
      dataTransfer: { setData, effectAllowed: '' },
    });
    expect(setData).toHaveBeenCalledWith(
      TASK_DRAG_DATA_TYPE,
      expect.stringContaining('"kind":"subtask"')
    );

    window.removeEventListener(TASK_ADD_EVENT, addListener);
  });

  it('finds a nested task by name and can send it for automatic placement', () => {
    mockUseUnscheduledTasks.mockReturnValue({
      tasks: [
        { id: 1, title: '开发工作台', project_name: '项目 A', subtasks: [{ id: 21, title: '对接 API' }] },
        { id: 2, title: '修订文档', project_name: '项目 B' },
      ],
      loading: false, refetch: vi.fn(), removeTaskById: vi.fn(),
    });
    const add = vi.fn();
    window.addEventListener(TASK_ADD_EVENT, add);
    try {
      render(<TaskLibrary />);
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'api' } });
      expect(screen.getByText('对接 API')).toBeVisible();
      expect(screen.queryByText('修订文档')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: '自动' }));
      expect(add.mock.calls[0][0].detail).toMatchObject({ task: { kind: 'subtask', id: 21 }, period: null });
    } finally {
      window.removeEventListener(TASK_ADD_EVENT, add);
    }
  });

  it('can decompose a task from task library', async () => {
    const refetch = vi.fn();
    mockUseUnscheduledTasks.mockReturnValue({
      tasks: [
        {
          id: 2,
          title: '待拆分任务',
          description: '父任务说明',
          estimated_hours: 6,
          order: 2,
          subtasks: [],
        },
      ],
      loading: false,
      error: null,
      refetch,
      removeTaskById: vi.fn(),
    });
    mockDecomposeScheduleTask.mockResolvedValue({
      task: {
        id: 2,
        subtasks: [
          {
            id: 21,
            task_id: 2,
            title: '子任务A',
            description: '先完成第一步',
            status: 'pending',
            estimated_hours: 1,
          },
        ],
      },
    });

    render(<TaskLibrary />);

    fireEvent.click(screen.getByRole('button', { name: '拆分任务' }));

    await waitFor(() => {
      expect(mockDecomposeScheduleTask).toHaveBeenCalledWith(2);
      expect(refetch).toHaveBeenCalled();
    });
  });

  it('supports both quick click buttons and HTML5 drag for plain tasks', () => {
    const addListener = vi.fn();
    window.addEventListener(TASK_ADD_EVENT, addListener);

    mockUseUnscheduledTasks.mockReturnValue({
      tasks: [
        {
          id: 3,
          title: '可加入任务',
          description: 'desc',
          estimated_hours: 2,
          subtasks: [],
        },
      ],
      loading: false,
      error: null,
      refetch: vi.fn(),
      removeTaskById: vi.fn(),
    });

    render(<TaskLibrary />);

    const buttons = screen.getAllByRole('button');
    const labels = buttons.map((button) => button.textContent);
    expect(labels.indexOf('上午')).toBeLessThan(labels.indexOf('拆分任务'));
    expect(labels.indexOf('下午')).toBeLessThan(labels.indexOf('拆分任务'));
    expect(labels.indexOf('晚上')).toBeLessThan(labels.indexOf('拆分任务'));

    fireEvent.click(screen.getByRole('button', { name: '下午' }));
    expect(addListener).toHaveBeenCalledTimes(1);
    expect(addListener.mock.calls[0][0].detail).toEqual({
      task: expect.objectContaining({ id: 3, title: '可加入任务' }),
      period: '下午',
    });

    const taskItem = screen.getByText('可加入任务').closest('li');
    expect(taskItem).toHaveAttribute('draggable', 'true');

    const setData = vi.fn();
    fireEvent.dragStart(taskItem, {
      dataTransfer: { setData, effectAllowed: '' },
    });
    expect(setData).toHaveBeenCalledWith(
      TASK_DRAG_DATA_TYPE,
      expect.stringContaining('"title":"可加入任务"')
    );

    window.removeEventListener(TASK_ADD_EVENT, addListener);
  });
});
