import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ProjectItem from './ProjectItem';

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('./EditablePriority', () => ({
  default: function MockEditablePriority() {
    return <div>优先级控件</div>;
  },
}));

vi.mock('./EditableStatus', () => ({
  default: function MockEditableStatus() {
    return <div>状态控件</div>;
  },
}));

vi.mock('@/services/taskService', () => ({
  getTasks: vi.fn(),
  updateTaskStatus: vi.fn(),
}));

vi.mock('@/services/projectService', () => ({
  deleteProject: vi.fn().mockResolvedValue({ data: { message: '项目已删除' }, error: null }),
  updateProject: vi.fn(),
  updateProjectStatus: vi.fn().mockResolvedValue({ data: {}, error: null }),
}));

const { getTasks, updateTaskStatus } = await import('@/services/taskService');
const { deleteProject, updateProjectStatus } = await import('@/services/projectService');

const project = {
  id: 11,
  name: '晨间项目',
  description: '用于测试任务预览',
  priority: 'medium',
  status: 'pending',
  total_tasks: 2,
  completed_tasks: 0,
  progress: 0,
  end_date: '2026-04-25T00:00:00.000Z',
};

describe('ProjectItem', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('does not auto-expand on mouse hover and expands only via explicit button click', async () => {
    getTasks.mockResolvedValue({
      tasks: [
        { id: 2, title: '第二项任务', order: 2, status: 'pending' },
        { id: 1, title: '第一项任务', order: 1, status: 'pending' },
      ],
    });

    const { container } = render(<ProjectItem project={project} onProjectUpdate={vi.fn()} />);

    const article = container.querySelector('article');
    expect(article).toBeTruthy();

    // 悬停不应自动展开或发起请求
    fireEvent.mouseEnter(article);
    expect(screen.getByRole('button', { name: '展开任务' })).toHaveAttribute('aria-expanded', 'false');
    expect(getTasks).not.toHaveBeenCalled();

    // 仅显式点击按钮时展开并请求一次任务
    fireEvent.click(screen.getByRole('button', { name: '展开任务' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '收起任务' })).toHaveAttribute('aria-expanded', 'true');
    });

    const taskTitles = screen.getAllByText(/项任务/).map((element) => element.textContent);
    expect(taskTitles[0]).toContain('第一项任务');
    expect(taskTitles[1]).toContain('第二项任务');
    expect(getTasks).toHaveBeenCalledTimes(1);

    // 移出鼠标不会收起已展开的任务列表
    fireEvent.mouseLeave(article);
    expect(screen.getByRole('button', { name: '收起任务' })).toHaveAttribute('aria-expanded', 'true');

    // 再次点击显式按钮收起
    fireEvent.click(screen.getByRole('button', { name: '收起任务' }));
    expect(screen.getByRole('button', { name: '展开任务' })).toHaveAttribute('aria-expanded', 'false');

    // 再次展开复用缓存，不重复请求
    fireEvent.click(screen.getByRole('button', { name: '展开任务' }));
    expect(screen.getByRole('button', { name: '收起任务' })).toHaveAttribute('aria-expanded', 'true');
    expect(getTasks).toHaveBeenCalledTimes(1);
  });

  it('keeps the preview open after toggling a task status', async () => {
    updateTaskStatus.mockResolvedValue({});
    getTasks
      .mockResolvedValueOnce({
        tasks: [{ id: 1, title: '第一项任务', order: 1, status: 'pending' }],
      })
      .mockResolvedValueOnce({
        tasks: [{ id: 1, title: '第一项任务', order: 1, status: 'completed' }],
      });

    const onProjectUpdate = vi.fn();
    render(<ProjectItem project={project} onProjectUpdate={onProjectUpdate} />);

    fireEvent.click(screen.getByRole('button', { name: '展开任务' }));

    await waitFor(() => {
      expect(screen.getByText('第一项任务')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /第一项任务/ }));

    await waitFor(() => {
      expect(updateTaskStatus).toHaveBeenCalledWith(1, 'completed');
    });

    expect(screen.getByRole('button', { name: '收起任务' })).toHaveAttribute('aria-expanded', 'true');
    expect(onProjectUpdate).toHaveBeenCalledWith({ silent: true });
  });

  it('supports archiving and confirming deletion from the desktop project card', async () => {
    const onProjectUpdate = vi.fn();
    render(<ProjectItem project={project} onProjectUpdate={onProjectUpdate} />);

    fireEvent.click(screen.getByRole('button', { name: '归档项目 晨间项目' }));
    await waitFor(() => {
      expect(updateProjectStatus).toHaveBeenCalledWith(11, 'archived');
      expect(onProjectUpdate).toHaveBeenCalledWith({ silent: true });
    });

    fireEvent.click(screen.getByRole('button', { name: '删除项目 晨间项目' }));
    expect(await screen.findByText(/您确定要永久删除项目“晨间项目”吗/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }));

    await waitFor(() => {
      expect(deleteProject).toHaveBeenCalledWith(11);
    });
  });
});
