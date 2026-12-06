import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import EditableStatus from './EditableStatus';

describe('EditableStatus', () => {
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
