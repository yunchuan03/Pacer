import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { requestTaskSteps } from '@/services/aiAssistService';
import MobileTodayFocusBar from './MobileTodayFocusBar';

vi.mock('@/services/aiAssistService', () => ({ requestTaskSteps: vi.fn() }));

const now = new Date('2026-11-28T09:00:00.000Z');
const booking = {
  id: 11, source_type: 'subtask', source_id: 21, title: '校稿', status: 'pending',
  start_time: now.toISOString(), end_time: '2026-11-28T10:30:00.000Z',
};

describe('MobileTodayFocusBar', () => {
  it('does not transfer pending replies to another task with the same title', async () => {
    let resolve;
    requestTaskSteps.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const props = { forceVisible: true, currentDate: now, onStatusToggle: vi.fn() };
    const { rerender } = render(<MobileTodayFocusBar {...props} events={[booking]} />);
    fireEvent.click(screen.getByRole('button', { name: 'AI 帮我想第一步' }));
    expect(screen.getByRole('status')).toHaveTextContent('正在整理步骤');
    const signal = requestTaskSteps.mock.lastCall[2];
    rerender(<MobileTodayFocusBar {...props} events={[{ ...booking, id: 16, source_id: 22 }]} />);
    expect(signal.aborted).toBe(true);
    await act(async () => resolve(['上个任务的动作', '上个任务的后续']));
    expect(screen.queryByText('上个任务的动作')).toBeNull();
    expect(screen.getByRole('button', { name: 'AI 帮我想第一步' })).toBeEnabled();
    expect(props.onStatusToggle).not.toHaveBeenCalled();
  });

  it('retains the description and current step when retrying, and lets the user finish independently', async () => {
    const onStatusToggle = vi.fn();
    const event = { ...booking, description: '检查第三页的引用' };
    requestTaskSteps.mockRejectedValueOnce(new Error('当前离线，联网后可再试。'))
      .mockResolvedValueOnce(['找出第一处引用', '对照文末的书目'])
      .mockRejectedValueOnce(new Error('模型暂不可用'))
      .mockResolvedValueOnce(['打开参考文献表', '找到第一位作者']);
    render(<MobileTodayFocusBar forceVisible currentDate={now} events={[event]} onStatusToggle={onStatusToggle} />);
    const click = (name) => fireEvent.click(screen.getByRole('button', { name }));
    click('AI 细化这一步');
    expect(await screen.findByRole('alert')).toHaveTextContent('当前离线');
    expect(screen.getByText(event.description)).toBeVisible();
    click('重试');
    await screen.findByText('找出第一处引用');
    click('下一步');
    click('再细一点');
    expect(await screen.findByRole('alert')).toHaveTextContent('模型暂不可用');
    expect(screen.getByText('对照文末的书目')).toBeVisible();
    click('重试');
    expect(await screen.findByText('打开参考文献表')).toBeVisible();
    expect(requestTaskSteps.mock.lastCall[1]).toBe('对照文末的书目');
    expect(onStatusToggle).not.toHaveBeenCalled();
    click('完成');
    expect(onStatusToggle).toHaveBeenCalledWith(event, expect.objectContaining({ action: 'complete' }));
  });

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
