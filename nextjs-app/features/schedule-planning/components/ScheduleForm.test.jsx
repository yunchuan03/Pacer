import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { format } from 'date-fns';

import { ModalProvider, useModal } from '@/context/ModalContext';
import { apiRequest } from '@/services/http';

import { TASK_DRAG_DATA_TYPE } from '../constants';
import ScheduleForm from './ScheduleForm';

let currentMockSearchParams = new URLSearchParams();

vi.mock('next/navigation', () => ({
  useSearchParams: () => currentMockSearchParams,
}));

vi.mock('@/hooks/useForegroundSync', () => ({ default: vi.fn() }));

vi.mock('@/services/http', () => ({
  apiRequest: vi.fn(),
  expectApiSuccess: async (promise, fallbackMessage = '请求失败') => {
    const result = await promise;
    if (result?.error) throw new Error(result.error);
    if (!result || typeof result !== 'object' || !('data' in result)) {
      throw new Error(fallbackMessage);
    }
    return result.data;
  },
}));

vi.mock('./DateNavigator', () => ({
  default: function MockDateNavigator({ currentDate, onDateChange }) {
    return (
      <button
        type="button"
        onClick={() => {
          const nextDay = new Date(currentDate);
          nextDay.setDate(nextDay.getDate() + 1);
          onDateChange(nextDay);
        }}
      >
        下一天
      </button>
    );
  },
}));

function ModalTestHost() {
  const { isOpen, modalContent } = useModal();
  if (!isOpen) return null;
  return <div data-testid="modal-host">{modalContent}</div>;
}

function renderScheduleForm() {
  return render(
    <ModalProvider>
      <ScheduleForm />
      <ModalTestHost />
    </ModalProvider>
  );
}

describe('ScheduleForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentMockSearchParams = new URLSearchParams();
  });

  afterEach(() => {
    vi.useRealTimers();
    window.localStorage.clear();
  });

  it('cycles task status and displays actual timing info', async () => {
    const taskEvent = {
      id: 101,
      title: '任务A',
      description: 'desc',
      source_type: 'task',
      source_id: 7,
      status: 'pending',
      start_time: '2026-05-01T09:00:00+08:00',
      end_time: '2026-05-01T10:00:00+08:00',
    };

    apiRequest.mockImplementation((url, options = {}) => {
      if (url.startsWith('/schedules/daily/')) {
        return Promise.resolve({ data: { events: [taskEvent], scheduling_summary: null }, error: null });
      }
      if (url === '/schedules/tasks/7/timers' && options?.params?.action === 'start') {
        return Promise.resolve({
          data: {
            status: 'ok',
            action: 'start',
            event_status: 'in_progress',
            actual_start_time: '2026-05-01T09:05:00+08:00',
            actual_end_time: null,
          },
          error: null,
        });
      }
      if (url === '/schedules/tasks/7/timers' && options?.params?.action === 'stop') {
        return Promise.resolve({
          data: {
            status: 'ok',
            action: 'stop',
            event_status: 'completed',
            actual_start_time: '2026-05-01T09:05:00+08:00',
            actual_end_time: '2026-05-01T09:50:00+08:00',
            work_log: { completion: 'task', elapsed_seconds: 2700, planned_seconds: 3600 },
            total_elapsed_minutes: 45,
          },
          error: null,
        });
      }
      if (url === '/schedules/tasks/7/timers' && options?.params?.action === 'pause') {
        return Promise.resolve({ data: { event_status: 'pending' }, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    });

    renderScheduleForm();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '开始计时' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '开始计时' }));

    await waitFor(() => {
      expect(apiRequest).toHaveBeenCalledWith('/schedules/tasks/7/timers', {
        method: 'POST',
        params: { action: 'start', source_type: 'task', event_id: 101 },
      });
    });

    expect(screen.getByRole('button', { name: '暂停' })).toBeInTheDocument();
    expect(screen.getByText('开始 09:05')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '暂停' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '恢复计时' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '完成任务' }));

    await waitFor(() => {
      expect(apiRequest).toHaveBeenCalledWith('/schedules/tasks/7/timers', {
        method: 'POST',
        params: { action: 'stop', source_type: 'task', event_id: 101 },
      });
    });

    expect(screen.getByText('已完成', { exact: true })).toBeInTheDocument();
    expect(screen.getByText('开始 09:05')).toBeInTheDocument();
    expect(screen.getByText('结束 09:50')).toBeInTheDocument();
    expect(screen.getByText('耗时 45 分钟')).toBeInTheDocument();
    fireEvent.click(screen.getByText('当日投入记录'));
    expect(screen.getByText('提前 15 分钟')).toBeVisible();
  });

  it('starts subtask timer and includes subtask in taskCount', async () => {
    const subtaskEvent = {
      id: 201,
      title: '子任务A',
      description: '拆分说明',
      source_type: 'subtask',
      resolved_source_type: 'subtask',
      parent_task_id: 7,
      source_id: 31,
      status: 'pending',
      start_time: '2026-05-01T09:00:00+08:00',
      end_time: '2026-05-01T10:00:00+08:00',
    };

    apiRequest.mockImplementation((url) => {
      if (url.startsWith('/schedules/daily/')) {
        return Promise.resolve({ data: { events: [subtaskEvent], scheduling_summary: null }, error: null });
      }
      if (url === '/schedules/tasks/31/timers') {
        return Promise.resolve({
          data: {
            status: 'ok',
            action: 'start',
            event_status: 'in_progress',
            actual_start_time: '2026-05-01T09:10:00+08:00',
            actual_end_time: null,
          },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    });

    renderScheduleForm();

    await waitFor(() => {
      expect(screen.getByText('子任务')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '开始计时' })).toBeInTheDocument();
    });

    expect(screen.getByText('1 项项目任务')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '开始计时' }));

    await waitFor(() => {
      expect(apiRequest).toHaveBeenCalledWith('/schedules/tasks/31/timers', {
        method: 'POST',
        params: { action: 'start', source_type: 'subtask', event_id: 201 },
      });
    });
  });

  it('shows an ended work record and offers a link to the continued schedule', async () => {
    currentMockSearchParams = new URLSearchParams({ date: '2026-05-04' });
    const first = {
      id: 501, title: '整理报告', source_type: 'task', source_id: 91, status: 'in_progress',
      start_time: '2026-05-04T09:00:00', end_time: '2026-05-04T09:50:00',
      actual_start_time: '2026-05-04T09:00:00+08:00',
    };
    const second = { ...first, id: 502, status: 'pending', start_time: '2026-05-05T09:00:00', end_time: '2026-05-05T09:50:00' };
    apiRequest.mockImplementation(async (url, options) => {
      if (url === '/schedules/daily/2026-05-04') return { data: [first], error: null };
      if (url === '/schedules/tasks/91/timers' && options.params.action === 'finish_segment') {
        return { data: {
          event_status: 'completed', actual_end_time: '2026-05-04T10:10:00+08:00',
          work_log: { completion: 'segment', elapsed_seconds: 4200, planned_seconds: 3000 },
        }, error: null };
      }
      if (url === '/schedules/events/501/continue') return { data: second, error: null };
      return { data: [], error: null };
    });

    renderScheduleForm();
    fireEvent.click(await screen.findByRole('button', { name: '结束本段' }));
    expect(await screen.findByText('本段已结束')).toBeInTheDocument();
    fireEvent.click(screen.getByText('当日投入记录'));
    expect(screen.getByText('超时 20 分钟')).toBeVisible();
    expect(screen.getByText('本段结束 · 计划 50 分钟 · 实际 70 分钟')).toBeVisible();
    expect(apiRequest).toHaveBeenCalledWith('/schedules/tasks/91/timers', {
      method: 'POST', params: { action: 'finish_segment', source_type: 'task', event_id: 501 },
    });
    fireEvent.click(screen.getByRole('button', { name: '续排下一段' }));
    expect(await screen.findByRole('link', { name: '查看安排' })).toHaveAttribute('href', '/schedule?date=2026-05-05&event=502');
  });

  it('starts habit timer through schedule timer api with Chinese label', async () => {
    const habitEvent = {
      id: 202,
      title: '跑步',
      description: '晨间有氧',
      source_type: 'habit',
      source_id: 21,
      status: 'pending',
      start_time: '2026-05-01T07:00:00+08:00',
      end_time: '2026-05-01T08:00:00+08:00',
    };

    apiRequest.mockImplementation((url) => {
      if (url.startsWith('/schedules/daily/')) {
        return Promise.resolve({ data: { events: [habitEvent], scheduling_summary: null }, error: null });
      }
      if (url === '/schedules/tasks/21/timers') {
        return Promise.resolve({
          data: {
            status: 'ok',
            action: 'start',
            event_status: 'in_progress',
            actual_start_time: '2026-05-01T07:05:00+08:00',
            actual_end_time: null,
          },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    });

    renderScheduleForm();

    await waitFor(() => {
      expect(screen.getByText('习惯')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '开始计时' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '开始计时' }));

    await waitFor(() => {
      expect(apiRequest).toHaveBeenCalledWith('/schedules/tasks/21/timers', {
        method: 'POST',
        params: { action: 'start', source_type: 'habit', event_id: 202 },
      });
    });
  });

  it('restarts completed event after ConfirmDialog confirmation', async () => {
    const completedEvent = {
      id: 301,
      title: '任务B',
      description: 'desc',
      source_type: 'task',
      source_id: 17,
      status: 'completed',
      actual_start_time: '2026-05-01T09:00:00+08:00',
      actual_end_time: '2026-05-01T10:00:00+08:00',
      start_time: '2026-05-01T09:00:00+08:00',
      end_time: '2026-05-01T10:00:00+08:00',
    };

    apiRequest.mockImplementation((url) => {
      if (url.startsWith('/schedules/daily/')) {
        return Promise.resolve({ data: { events: [completedEvent], scheduling_summary: null }, error: null });
      }
      if (url === '/schedules/tasks/17/timers') {
        return Promise.resolve({
          data: {
            status: 'ok',
            action: 'start',
            event_status: 'in_progress',
            actual_start_time: '2026-05-01T10:10:00+08:00',
            actual_end_time: null,
          },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    });

    renderScheduleForm();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '重新计时' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '重新计时' }));

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('确认重新开始计时')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '重新开始' }));

    await waitFor(() => {
      expect(apiRequest).toHaveBeenCalledWith('/schedules/tasks/17/timers', {
        method: 'POST',
        params: { action: 'start', source_type: 'task', event_id: 301 },
      });
    });
  });

  it('adds task by quick click event and by HTML5 drag-and-drop', async () => {
    apiRequest.mockImplementation((url, options = {}) => {
      if (url.startsWith('/schedules/daily/')) {
        return Promise.resolve({ data: { events: [], scheduling_summary: null }, error: null });
      }
      if (url === '/schedules/events' && options.method === 'POST') {
        const body = JSON.parse(options.body);
        return Promise.resolve({
          data: {
            id: body.source_id === 88 ? 7001 : 7002,
            status: 'pending',
            ...body,
          },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    });

    renderScheduleForm();

    await waitFor(() => {
      expect(apiRequest).toHaveBeenCalled();
    });

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('schedule:add-task', {
          detail: {
            task: {
              id: 88,
              title: '点选任务',
              description: 'desc',
              estimated_hours: 1,
            },
            period: '下午',
          },
        })
      );
    });

    await waitFor(() => {
      expect(screen.getByText('点选任务')).toBeInTheDocument();
    });

    const eveningSection = screen.getByRole('region', { name: '晚上时段' });
    const droppedPayload = JSON.stringify({
      id: 99,
      title: '拖拽子任务',
      description: 'dragged',
      estimated_hours: 1,
      kind: 'subtask',
    });

    fireEvent.drop(eveningSection, {
      dataTransfer: {
        getData: (type) => (type === TASK_DRAG_DATA_TYPE ? droppedPayload : ''),
      },
    });

    await waitFor(() => {
      expect(screen.getByText('拖拽子任务')).toBeInTheDocument();
    });

    const postCalls = apiRequest.mock.calls.filter(
      ([url, options]) => url === '/schedules/events' && options?.method === 'POST'
    );
    expect(postCalls).toHaveLength(2);
    const draggedBody = JSON.parse(postCalls[1][1].body);
    expect(draggedBody.source_type).toBe('subtask');
    expect(new Date(draggedBody.start_time).getHours()).toBeGreaterThanOrEqual(19);
  });

  it('reorders events inside a period with move controls', async () => {
    const firstEvent = {
      id: 401,
      title: '先做',
      description: 'A',
      source_type: 'task',
      source_id: 41,
      status: 'in_progress',
      start_time: '2026-05-01T09:00:00',
      end_time: '2026-05-01T10:00:00',
    };
    const secondEvent = {
      id: 402,
      title: '后做',
      description: 'B',
      source_type: 'task',
      source_id: 42,
      status: 'in_progress',
      start_time: '2026-05-01T10:00:00',
      end_time: '2026-05-01T12:00:00',
    };

    apiRequest.mockImplementation((url, options = {}) => {
      if (url.startsWith('/schedules/daily/')) {
        return Promise.resolve({ data: { events: [firstEvent, secondEvent], scheduling_summary: null }, error: null });
      }

      if (
        (url === '/schedules/events/401' || url === '/schedules/events/402') &&
        options.method === 'PUT'
      ) {
        return Promise.resolve({ data: { id: Number(url.split('/').pop()), ...JSON.parse(options.body) }, error: null });
      }

      return Promise.resolve({ data: null, error: null });
    });

    renderScheduleForm();

    await waitFor(() => {
      expect(screen.getByText('先做')).toBeInTheDocument();
      expect(screen.getByText('后做')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '下移 先做' }));

    await waitFor(() => {
      const titles = screen.getAllByRole('heading', { level: 3 }).map((node) => node.textContent);
      expect(titles[0]).toBe('后做');
      expect(titles[1]).toBe('先做');
    });

    expect(apiRequest).toHaveBeenCalledWith('/schedules/events/401', {
      method: 'PUT',
      body: JSON.stringify({
        start_time: '2026-05-01T11:00:00',
        end_time: '2026-05-01T12:00:00',
      }),
    });
    expect(apiRequest).toHaveBeenCalledWith('/schedules/events/402', {
      method: 'PUT',
      body: JSON.stringify({
        start_time: '2026-05-01T09:00:00',
        end_time: '2026-05-01T11:00:00',
      }),
    });
  });

  it('creates a custom temporary event in a period', async () => {
    apiRequest.mockImplementation((url, options = {}) => {
      if (url.startsWith('/schedules/daily/')) {
        return Promise.resolve({ data: { events: [], scheduling_summary: null }, error: null });
      }

      if (url === '/schedules/events' && options.method === 'POST') {
        return Promise.resolve({
          data: {
            id: 9001,
            status: 'pending',
            ...JSON.parse(options.body),
          },
          error: null,
        });
      }

      return Promise.resolve({ data: null, error: null });
    });

    renderScheduleForm();

    await waitFor(() => {
      expect(apiRequest).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole('button', { name: '在上午添加临时事项' }));
    fireEvent.change(screen.getByPlaceholderText('临时事项'), {
      target: { value: '临时复盘' },
    });
    fireEvent.change(screen.getByLabelText('开始时间'), { target: { value: '09:00' } });
    fireEvent.change(screen.getByLabelText('结束时间'), { target: { value: '09:30' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      const postCall = apiRequest.mock.calls.find(
        ([url, options]) => url === '/schedules/events' && options?.method === 'POST'
      );

      expect(postCall).toBeTruthy();
      const payload = JSON.parse(postCall[1].body);
      expect(payload.source_type).toBe('custom');
      expect(payload.title).toBe('临时复盘');
    });

    const morningSection = screen.getByRole('region', { name: '上午时段' });
    expect(within(morningSection).getByText('临时复盘')).toBeInTheDocument();
  });

  it('prefills custom event time from last event in the selected period', async () => {
    const afternoonEvent = {
      id: 9101,
      title: '下午会议',
      description: 'desc',
      source_type: 'custom',
      source_id: null,
      status: 'pending',
      start_time: '2026-05-01T14:00:00+08:00',
      end_time: '2026-05-01T15:30:00+08:00',
    };

    apiRequest.mockImplementation((url) => {
      if (url.startsWith('/schedules/daily/')) {
        return Promise.resolve({ data: { events: [afternoonEvent], scheduling_summary: null }, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    });

    renderScheduleForm();

    await waitFor(() => {
      expect(screen.getByText('下午会议')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '在下午添加临时事项' }));

    expect(screen.getByLabelText('开始时间')).toHaveValue('15:30');
    expect(screen.getByLabelText('结束时间')).toHaveValue('16:00');
  });

  it('prefills default period start and end time when selected period has no events', async () => {
    apiRequest.mockImplementation((url) => {
      if (url.startsWith('/schedules/daily/')) {
        return Promise.resolve({ data: { events: [], scheduling_summary: null }, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    });

    renderScheduleForm();

    await waitFor(() => {
      expect(apiRequest).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole('button', { name: '在晚上添加临时事项' }));

    expect(screen.getByLabelText('开始时间')).toHaveValue('19:00');
    expect(screen.getByLabelText('结束时间')).toHaveValue('19:30');
  });

  it('renders scheduling summary and focus project progress after generating schedule', async () => {
    apiRequest.mockImplementation((url, options = {}) => {
      if (url.startsWith('/schedules/daily/') && options.method === 'GET') {
        return Promise.resolve({ data: { events: [], scheduling_summary: null }, error: null });
      }
      if (url === '/schedules/daily' && options.method === 'POST') {
        return Promise.resolve({
          data: {
            events: [],
            scheduling_summary: {
              scheduled_count: 3,
              needs_decomposition_count: 1,
              blocked_count: 2,
              overflow_count: 1,
              non_workday_count: 4,
              focus_project_name: '深度学习实战',
              focus_project_scheduled_hours: 2,
              focus_project_target_hours: 3,
              unscheduled: [{ source_type: 'task', source_id: 72, title: '训练模型', reason: '等待 准备数据' }],
            },
          },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    });

    renderScheduleForm();

    await waitFor(() => {
      expect(apiRequest).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole('button', { name: '生成日程' }));

    await waitFor(() => {
      expect(screen.getByText('1 项待拆分')).toBeInTheDocument();
      expect(screen.getByText('本次安排 3 项')).toBeInTheDocument();
      expect(screen.getByText('主推 深度学习实战 · 已排 2 / 3 小时')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText('1 项未安排'));
    expect(screen.getByText('训练模型')).toBeVisible();
    expect(screen.getByText('等待 准备数据')).toBeVisible();
  });

  it('prompts with ConfirmDialog before scheduling on configured rest day and can force schedule', async () => {
    apiRequest.mockImplementation((url, options = {}) => {
      if (url.startsWith('/schedules/daily/') && options.method === 'GET') {
        return Promise.resolve({ data: { events: [], scheduling_summary: null }, error: null });
      }
      if (url === '/user-preferences-v2/day/5' && options.method === 'GET') {
        return Promise.resolve({
          data: { day_of_week: 5, is_workday: false, max_daily_hours: 0 },
          error: null,
        });
      }
      if (url === '/schedules/daily' && options.method === 'POST') {
        return Promise.resolve({
          data: {
            events: [],
            scheduling_summary: {
              scheduled_count: 1,
              needs_decomposition_count: 0,
              blocked_count: 0,
              overflow_count: 0,
              non_workday_count: 0,
              forced_workday: true,
            },
          },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    });

    vi.setSystemTime(new Date('2026-05-01T09:00:00+08:00'));
    renderScheduleForm();

    await waitFor(() => {
      expect(apiRequest).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole('button', { name: '生成日程' }));

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('确认在休息日安排日程')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '继续安排' }));

    await waitFor(() => {
      expect(apiRequest).toHaveBeenCalledWith('/user-preferences-v2/day/5', {
        method: 'GET',
      });
      expect(apiRequest).toHaveBeenCalledWith('/schedules/daily', {
        method: 'POST',
        params: { schedule_date: '2026-05-01', force_workday: true },
      });
      expect(screen.getByText('已按休息日继续安排工作日程。')).toBeInTheDocument();
    });
  });

  it('initializes date from valid ?date=YYYY-MM-DD query param and falls back on invalid date', async () => {
    currentMockSearchParams = new URLSearchParams('date=2026-06-15');
    apiRequest.mockResolvedValue({ data: { events: [], scheduling_summary: null }, error: null });

    const { unmount } = renderScheduleForm();

    await waitFor(() => {
      expect(apiRequest).toHaveBeenCalledWith('/schedules/daily/2026-06-15', { method: 'GET' });
    });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('6月15日');

    unmount();
    vi.clearAllMocks();

    currentMockSearchParams = new URLSearchParams('date=2026-02-30');
    renderScheduleForm();
    const todayStr = format(new Date(), 'yyyy-MM-dd');

    await waitFor(() => {
      expect(apiRequest).toHaveBeenCalledWith(`/schedules/daily/${todayStr}`, { method: 'GET' });
    });
  });

  it('shows dismissible InlineNotice on API error', async () => {
    apiRequest.mockResolvedValue({ data: null, error: '加载每日日程失败' });

    renderScheduleForm();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('加载每日日程失败');

    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
