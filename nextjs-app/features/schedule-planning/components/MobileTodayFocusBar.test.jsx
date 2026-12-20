import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import MobileTodayFocusBar from './MobileTodayFocusBar';

describe('MobileTodayFocusBar', () => {
  it('stays unmounted on desktop viewports when matchMedia does not match narrow screen', () => {
    const { container } = render(
      <MobileTodayFocusBar
        events={[]}
        currentDate={new Date('2026-11-28T09:00:00.000Z')}
        onStatusToggle={vi.fn()}
        onCreateCustomEvent={vi.fn()}
        isEventMutating={() => false}
      />
    );
    expect(container.firstChild).toBeNull();
  });

  it('displays current plan for an in-progress event and triggers completion toggle', () => {
    const onStatusToggle = vi.fn();
    const activeEvent = {
      id: 11,
      title: '完成 API 联调',
      status: 'in_progress',
      start_time: '2026-11-28T09:00:00.000Z',
      end_time: '2026-11-28T10:30:00.000Z',
      actual_start_time: new Date(Date.now() - 65 * 1000).toISOString(),
    };

    render(
      <MobileTodayFocusBar
        forceVisible
        events={[activeEvent]}
        currentDate={new Date('2026-11-28T09:00:00.000Z')}
        onStatusToggle={onStatusToggle}
        onCreateCustomEvent={vi.fn()}
        isEventMutating={() => false}
      />
    );

    expect(screen.getByText('现在可做')).toBeInTheDocument();
    expect(screen.getByText('完成 API 联调')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '完成' }));
    expect(onStatusToggle).toHaveBeenCalledWith(activeEvent, expect.objectContaining({ action: 'complete' }));
  });

  it('highlights next pending event and supports quick custom todo capture', async () => {
    const onStatusToggle = vi.fn();
    const onCreateCustomEvent = vi.fn().mockResolvedValue(true);
    const pendingEvent = {
      id: 22,
      title: '阅读系统设计章节',
      status: 'pending',
      start_time: '2026-11-28T14:00:00.000Z',
      end_time: '2026-11-28T15:00:00.000Z',
    };

    render(
      <MobileTodayFocusBar
        forceVisible
        events={[pendingEvent]}
        currentDate={new Date('2026-11-28T14:00:00.000Z')}
        onStatusToggle={onStatusToggle}
        onCreateCustomEvent={onCreateCustomEvent}
        isEventMutating={() => false}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '稍后处理' }));
    expect(onStatusToggle).toHaveBeenCalledWith(pendingEvent, expect.objectContaining({ action: 'defer' }));

    fireEvent.change(screen.getByLabelText('速记今日待办'), {
      target: { value: '取快递并买咖啡豆' },
    });
    fireEvent.click(screen.getByRole('button', { name: '记下' }));

    await waitFor(() => {
      expect(onCreateCustomEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          title: '取快递并买咖啡豆',
        })
      );
      expect(screen.getByLabelText('速记今日待办')).toHaveValue('');
    });
  });
});
