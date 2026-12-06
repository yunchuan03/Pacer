import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import EditablePriority from './EditablePriority';

describe('EditablePriority', () => {
  it('cycles project priority with a single color chip', async () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined);

    render(
      <EditablePriority project={{ id: 8, priority: 'medium' }} onUpdate={onUpdate} />
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '优先级：中' }));
    });

    await waitFor(() => {
      expect(onUpdate).toHaveBeenCalledWith(8, { priority: 'high' });
    });
  });

  it('cycles urgent priority down to low', async () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined);

    render(<EditablePriority project={{ id: 8, priority: 'urgent' }} onUpdate={onUpdate} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '优先级：急' }));
    });

    await waitFor(() => {
      expect(onUpdate).toHaveBeenCalledWith(8, { priority: 'low' });
    });
  });
});
