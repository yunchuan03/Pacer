import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import EditableStatus from './EditableStatus';

describe('EditableStatus', () => {
  it('distinguishes a new project from paused work using existing progress', () => {
    const project = { id: 8, status: 'pending', total_tasks: 4, completed_tasks: 0 };
    const { rerender } = render(<EditableStatus project={project} />);
    expect(screen.getByRole('button', { name: '状态：待开始' })).toBeVisible();
    rerender(<EditableStatus project={{ ...project, in_progress_tasks: 1 }} />);
    expect(screen.getByRole('button', { name: '状态：已暂停' })).toBeVisible();
  });
  it('cycles project status from in progress to completed to pending', async () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined);

    render(
      <EditableStatus project={{ id: 3, status: 'in_progress' }} onUpdate={onUpdate} />
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '状态：进行中' }));
    });

    await waitFor(() => {
      expect(onUpdate).toHaveBeenCalledWith(3, { status: 'completed' });
    });
  });

  it('cycles project status from completed to pending', async () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined);

    render(<EditableStatus project={{ id: 3, status: 'completed' }} onUpdate={onUpdate} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '状态：已完成' }));
    });

    await waitFor(() => {
      expect(onUpdate).toHaveBeenCalledWith(3, { status: 'pending' });
    });
  });
});
