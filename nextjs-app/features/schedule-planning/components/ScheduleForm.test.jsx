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

async function renderPeriodEditor() {
  renderScheduleForm();
  fireEvent.click(screen.getByRole('button', { name: '全天' }));
  const edit = await screen.findByRole('button', { name: '分时段编辑' });
  await act(async () => { fireEvent.click(edit); });
}

describe('ScheduleForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.setSystemTime(new Date('2026-05-01T09:00:00'));
    currentMockSearchParams = new URLSearchParams();
  });

  afterEach(() => {
    vi.useRealTimers();
    window.localStorage.clear();
  });

  it('prioritizes one actionable suggestion and one upcoming appointment, keeping the rest behind named views', async () => {
    const tasks = [{ id: 1, title: '整理需求', kind: 'task', estimated_hours: 1, project_id: 6,
      project_name: '迭代计划', end_date: '2026-05-01' }];
    const events = ['第一次评审', '第二次评审'].map((title, index) => ({
      id: index + 4, title, status: 'pending', source_type: 'custom',
      start_time: '2026-05-01T1' + (4 + index) + ':00:00', end_time: '2026-05-01T1' + (5 + index) + ':00:00',
    }));
    apiRequest.mockImplementation(async (url) => {
      if (url === '/schedules/planning') return { data: { tasks, events, daily_preferences: [{
        day_of_week: 5, is_workday: true, max_daily_hours: 4, work_slots: [], break_slots: [],
      }] } };
      if (url.startsWith('/schedules/daily/')) return { data: events };
      return { data: null };
    });
    renderScheduleForm();
    await screen.findByRole('heading', { name: '整理需求' });
    expect(screen.getByText('第一次评审')).toBeInTheDocument();
    expect(screen.queryByText('第二次评审')).not.toBeInTheDocument();
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '弹性计划' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /删除|固定|调整工作量/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: '完成' })).toHaveLength(1);
    fireEvent.click(screen.getByText('第一次评审'));
    expect(screen.getByRole('button', { name: '全天' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('button', { name: /^删除/ })).toHaveLength(1);
    expect(screen.getByText('第二次评审')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '专注' }));
    expect(screen.queryByText('第二次评审')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '规划' }));
    expect(screen.getByRole('button', { name: '调整工作量' })).toBeInTheDocument();
  });

  it.each(['task', 'subtask'])('completes a linked %s in one click and keeps the phase notification', async (kind) => {
    const event = { id: 101, title: '任务A', source_type: kind, source_id: 7, status: 'pending',
      start_time: '2026-05-01T09:00:00', end_time: '2026-05-01T10:00:00' };
    apiRequest.mockImplementation(async (url) => {
      if (url.startsWith('/schedules/daily/')) return { data: [{ ...event }] };
      if (url === '/schedules/progress') {
        event.status = 'completed';
        return { data: { phase_completed: true, project_id: 6, completed_phase_title: '阶段甲' } };
      }
      return { data: null };
    });
    renderScheduleForm();
    fireEvent.click(await screen.findByRole('button', { name: '完成' }));
    await screen.findByText(/阶段甲/);
    const writes = apiRequest.mock.calls.filter(([, options]) => options.method !== 'GET');
    expect(writes.map(([path, options]) => [path, JSON.parse(options.body)])).toEqual([
      ['/schedules/progress', { source_type: kind, source_id: 7, event_id: 101, action: 'complete' }],
    ]);
    expect(screen.queryByText(/计时|打卡/)).not.toBeInTheDocument();
  });

  it('uses an explicit remainder for a flexible suggestion without fixing it or starting a clock', async () => {
    const task = { id: 31, kind: 'subtask', title: '起草', project_id: 2, estimated_hours: 1, end_date: '2026-05-01' };
    apiRequest.mockImplementation(async (url) => {
      if (url === '/schedules/planning') return { data: { tasks: [task], daily_preferences: [], events: [] } };
      if (url === '/schedules/progress') task.remaining_minutes = 35;
      return { data: [] };
    });
    renderScheduleForm();
    fireEvent.click(await screen.findByRole('button', { name: '没做完' }));
    fireEvent.change(screen.getByLabelText('剩余分钟数'), { target: { value: '35' } });
    fireEvent.click(screen.getByRole('button', { name: '确定' }));
    await screen.findByText(/已按剩余 35/);
    await screen.findByText('09:00–09:35');
    const writes = apiRequest.mock.calls.filter(([, options]) => options.method !== 'GET');
    expect(writes.map(([path, options]) => [path, JSON.parse(options.body)])).toEqual([
      ['/schedules/progress', { action: 'remaining', source_type: 'subtask', source_id: 31, remaining_minutes: 35,
        start_time: '2026-05-01T09:00:00', end_time: '2026-05-01T10:00:00' }],
    ]);
  });

  it('displays the historic partial record without offering timer controls', async () => {
    const event = { id: 3, title: '分段任务', status: 'completed', source_type: 'task', source_id: 12,
      start_time: '2026-05-01T08:00:00', end_time: '2026-05-01T09:00:00',
      work_log: { elapsed_seconds: 1800, planned_seconds: 3600, completion: 'segment' } };
    apiRequest.mockImplementation(async (url) => ({ data: url.startsWith('/schedules/daily/') ? [event] : null }));
    renderScheduleForm();
    fireEvent.click(screen.getByRole('button', { name: '全天' }));
    await screen.findByText(/实际 30 分钟/);
    expect(screen.queryByText(/续排|计时/)).not.toBeInTheDocument();
  });

  it('completes and reopens a habit without writing timestamps', async () => {
    const event = { id: 3, title: '阅读', status: 'pending', source_type: 'habit', source_id: 7,
      start_time: '2026-05-01T09:00:00', end_time: '2026-05-01T10:00:00' };
    apiRequest.mockImplementation(async (url, options) => {
      if (url.startsWith('/schedules/daily/')) return { data: [event] };
      if (url === '/schedules/events/3') return { data: JSON.parse(options.body) };
      return { data: null };
    });
    await renderPeriodEditor();
    fireEvent.click(screen.getByRole('button', { name: '完成' }));
    fireEvent.click(await screen.findByRole('button', { name: '撤销完成' }));
    await screen.findByRole('button', { name: '完成' });
    expect(apiRequest.mock.calls.filter(([, options]) => options.method === 'PUT').map(([, options]) =>
      JSON.parse(options.body))).toEqual([{ status: 'completed' }, { status: 'pending' }]);
  });

  it('offers goal routes before tasks, previews without writes and follows the chosen project across reloads', async () => {
    const tasks = [
      { id: 1, title: '校对数字', kind: 'task', project_name: '月报', project_id: 1, estimated_hours: 6, end_date: '2026-05-03' },
      { id: 2, title: '改商品图', kind: 'task', project_name: '店铺', project_id: 2, estimated_hours: 1, end_date: '2026-05-03' },
    ];
    apiRequest.mockImplementation(async (url) => ({
      data: url === '/schedules/planning' ? { tasks, daily_preferences: [], events: [] } : [],
    }));
    const first = renderScheduleForm();
    await screen.findByRole('heading', { name: '校对数字' });
    fireEvent.click(screen.getByRole('button', { name: '规划' }));
    const choices = within(screen.getByRole('radiogroup', { name: '今日路线' }));
    expect(choices.getAllByRole('radio').length).toBeGreaterThan(1);
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByText('改商品图')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('一周安排与项目进度'));
    fireEvent.click(choices.getByRole('radio', { name: /今天完成「店铺」/ }));
    expect(screen.getByRole('button', { name: '5月1日 1 小时' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '专注' }));
    expect(screen.getByRole('heading', { name: '校对数字' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '规划' }));
    fireEvent.click(screen.getByRole('radio', { name: /今天完成「月报」/ }));
    expect(screen.getByText('预计今天 17:00 完成')).toBeInTheDocument();
    expect(window.localStorage.length).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: '按这条走' }));
    expect(screen.getByRole('button', { name: '专注' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('09:00–12:00')).toBeInTheDocument();
    expect(screen.queryByText('改商品图')).not.toBeInTheDocument();
    first.unmount();
    renderScheduleForm();
    await screen.findByText('09:00–12:00');
    fireEvent.click(screen.getByRole('button', { name: '换路线' }));
    expect(screen.getByRole('radio', { name: /今天完成「月报」/ })).toBeChecked();
    expect(screen.getByRole('button', { name: '继续这条路线' })).toBeEnabled();
    fireEvent.click(screen.getByRole('radio', { name: /先做「月报」/ }));
    fireEvent.click(screen.getByRole('button', { name: '按这条走' }));
    expect(screen.getByRole('heading', { name: '校对数字' })).toBeInTheDocument();
    expect(apiRequest.mock.calls.every(([, options]) => options.method === 'GET')).toBe(true);
  });

  it('keeps task choices behind manual adjustment and saves the chosen time for today', async () => {
    const tasks = [{ id: 7, kind: 'task', title: '设计', project_id: 6, estimated_hours: 6, end_date: '2026-05-03' }];
    apiRequest.mockImplementation(async (url) => {
      if (url === '/schedules/planning') return { data: { tasks, daily_preferences: [], events: [] } };
      if (url === '/schedules/placements') return { data: { events: [] } };
      return { data: [] };
    });
    const first = renderScheduleForm();
    await screen.findByRole('heading', { name: '设计' });
    expect(screen.queryByText('今天准备做什么？')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '规划' }));
    expect(screen.getByRole('heading', { name: '今天想推进到哪一步？' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '微调任务与固定时段' }));
    expect(screen.getByRole('checkbox', { name: '设计' })).toBeChecked();
    expect(screen.getByText('预计5月3日 11:00 完成')).toBeInTheDocument();
    const time = () => screen.getByRole('combobox', { name: '今天为「设计」安排多久' });
    expect(time()).toHaveValue('120');
    fireEvent.change(time(), { target: { value: '360' } });
    expect(screen.getByText('预计今天 17:00 完成')).toBeInTheDocument();
    expect(apiRequest.mock.calls.every(([, options]) => options.method === 'GET')).toBe(true);
    first.unmount();
    const second = renderScheduleForm();
    await screen.findByRole('heading', { name: '设计' });
    fireEvent.click(screen.getByRole('button', { name: '规划' }));
    fireEvent.click(screen.getByRole('button', { name: '微调任务与固定时段' }));
    expect(time()).toHaveValue('360');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '固定第一段' })); });
    const payload = JSON.parse(apiRequest.mock.calls.find(([url]) => url === '/schedules/placements')[1].body);
    expect(payload.today_tasks).toEqual([{ key: 'task:7', minutes: 360 }]);
    expect(payload.blocks).toEqual([expect.objectContaining({ start_time: '2026-05-01T09:00:00', end_time: '2026-05-01T12:00:00' })]);
    second.unmount();
    vi.setSystemTime(new Date('2026-05-02T09:00:00'));
    renderScheduleForm();
    await screen.findByRole('heading', { name: '设计' });
    fireEvent.click(screen.getByRole('button', { name: '规划' }));
    fireEvent.click(screen.getByRole('button', { name: '微调任务与固定时段' }));
    expect(time()).toHaveValue('180');
    expect(screen.queryByRole('button', { name: '恢复推荐' })).not.toBeInTheDocument();
  });

  it('recalculates individual and combined finishes on selection and makes an empty day reversible', async () => {
    const tasks = ['校对', '发稿'].map((title, index) => ({
      id: index + 1, kind: 'task', title, project_id: index + 1, estimated_hours: 0.5, end_date: '2026-05-01',
    }));
    apiRequest.mockImplementation(async (url) => ({
      data: url === '/schedules/planning' ? { tasks, daily_preferences: [], events: [] } : [],
    }));
    renderScheduleForm();
    fireEvent.click(screen.getByRole('button', { name: '规划' }));
    fireEvent.click(await screen.findByRole('button', { name: '微调任务与固定时段' }));
    const choices = within(await screen.findByRole('region', { name: '今天准备做什么' }));
    const toggle = (name) => fireEvent.click(choices.getByRole('checkbox', { name }));
    expect(choices.getByText('2 项预计今天 10:00 全部完成')).toBeInTheDocument();
    toggle('校对');
    expect(choices.getByText('预计今天 09:30 完成')).toBeInTheDocument();
    expect(choices.getByRole('checkbox', { name: '校对' })).not.toBeChecked();
    toggle('发稿');
    expect(choices.getByText('勾选想做的任务，查看时间安排。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '固定当天安排' })).toBeDisabled();
    toggle('发稿');
    toggle('校对');
    expect(choices.getByText('2 项预计今天 10:00 全部完成')).toBeInTheDocument();
    fireEvent.click(choices.getByRole('button', { name: '恢复推荐' }));
    expect(choices.getAllByRole('checkbox', { checked: true })).toHaveLength(2);
    expect(apiRequest.mock.calls.every(([, options]) => options.method === 'GET')).toBe(true);
  });

  it('distinguishes finishing for today from finishing all selected work and warns about an overfull day', async () => {
    const tasks = [
      { id: 1, title: '配图', kind: 'task', project_id: 1, estimated_hours: 6, end_date: '2026-05-03' },
      { id: 2, title: '确认发布文案', kind: 'task', project_id: 2, estimated_hours: 0.5, end_date: '2026-05-03' },
    ];
    const daily_preferences = Array.from({ length: 7 }, (_, day) => ({ day_of_week: day + 1, max_daily_hours: 6 }));
    apiRequest.mockImplementation(async (url) => ({
      data: url === '/schedules/planning' ? { tasks, daily_preferences, events: [] } : [],
    }));
    renderScheduleForm();
    fireEvent.click(screen.getByRole('button', { name: '规划' }));
    fireEvent.click(await screen.findByRole('button', { name: '微调任务与固定时段' }));
    const choices = within(await screen.findByRole('region', { name: '今天准备做什么' }));
    const extra = choices.getByRole('checkbox', { name: '确认发布文案' });
    if (extra.checked) fireEvent.click(extra);
    const time = choices.getByRole('combobox', { name: '今天为「配图」安排多久' });
    fireEvent.change(time, { target: { value: '360' } });
    fireEvent.click(extra);
    expect(choices.getByText(/有任务今天排不下/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '固定第一段' })).toBeDisabled();
    fireEvent.change(time, { target: { value: '330' } });
    expect(choices.getByText('所选任务今天排到 17:00')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '固定每项首段' })).toBeEnabled();
    fireEvent.change(time, { target: { value: '120' } });
    expect(choices.getByText('所选任务今天排到 11:30')).toBeInTheDocument();
    expect(choices.getByText('2 项预计5月3日 11:00 全部完成')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '固定当天安排' })).toBeEnabled();
    expect(apiRequest.mock.calls.every(([, options]) => options.method === 'GET')).toBe(true);
  });

  it('adds task by quick click event and by HTML5 drag-and-drop', async () => {
    vi.setSystemTime(new Date('2026-05-01T09:00:00'));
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

    await renderPeriodEditor();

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

    await renderPeriodEditor();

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

    await renderPeriodEditor();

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
    vi.setSystemTime(new Date('2026-05-01T09:00:00'));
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

    await renderPeriodEditor();

    await waitFor(() => {
      expect(screen.getByText('下午会议')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '在下午添加临时事项' }));

    expect(screen.getByLabelText('开始时间')).toHaveValue('15:30');
    expect(screen.getByLabelText('结束时间')).toHaveValue('16:00');
  });

  it('prefills default period start and end time when selected period has no events', async () => {
    vi.setSystemTime(new Date('2026-05-01T09:00:00'));
    apiRequest.mockImplementation((url) => {
      if (url.startsWith('/schedules/daily/')) {
        return Promise.resolve({ data: { events: [], scheduling_summary: null }, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    });

    await renderPeriodEditor();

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
    fireEvent.click(screen.getByRole('button', { name: '规划' }));

    await waitFor(() => {
      expect(apiRequest).toHaveBeenCalled();
    });

    await waitFor(() => expect(screen.getByRole('button', { name: '生成日程' })).toBeEnabled());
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
    fireEvent.click(screen.getByRole('button', { name: '规划' }));

    await waitFor(() => {
      expect(apiRequest).toHaveBeenCalled();
    });

    await waitFor(() => expect(screen.getByRole('button', { name: '生成日程' })).toBeEnabled());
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
        params: { schedule_date: '2026-05-01', force_workday: true, not_before: '2026-05-01T09:00:00' },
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

  it('previews a timed quick entry, shifts a conflict and keeps the draft on failure', async () => {
    const meeting = { id: 51, status: 'pending', title: '周会',
      start_time: '2026-05-01T14:00:00', end_time: '2026-05-01T14:45:00' };
    let retry = false;
    apiRequest.mockImplementation(async (url, options) => {
      if (url.startsWith('/schedules/daily/')) return { data: [meeting] };
      if (url === '/schedules/events') {
        if (!retry) return { error: '暂时无法保存' };
        return { data: { ...JSON.parse(options.body), id: 52 } };
      }
      return { data: null };
    });
    renderScheduleForm();
    fireEvent.click(screen.getByRole('button', { name: '全天' }));
    await screen.findByText('周会');
    fireEvent.click(screen.getByRole('button', { name: '添加日程' }));
    const form = within(screen.getByRole('form', { name: '快速添加日程' }));
    const input = form.getByLabelText('速记今日待办');
    fireEvent.change(input, { target: { value: '14:15-15:00 复核笔记' } });
    expect(form.getByRole('alert')).toHaveTextContent('周会');
    expect(form.getByRole('button', { name: '记下' })).toBeDisabled();
    fireEvent.click(form.getByRole('button', { name: '改到 14:45' }));
    expect(form.getByLabelText('速记时长')).toHaveValue('45');
    fireEvent.click(form.getByRole('button', { name: '记下' }));
    await screen.findByText('暂时无法保存');
    expect(input.value).toContain('复核笔记');
    retry = true;
    fireEvent.click(form.getByRole('button', { name: '记下' }));
    await screen.findByText('复核笔记');
    expect(screen.queryByRole('form', { name: '快速添加日程' })).not.toBeInTheDocument();
    const post = apiRequest.mock.calls.filter(([url]) => url === '/schedules/events').at(-1);
    expect(JSON.parse(post[1].body)).toMatchObject({
      title: '复核笔记', start_time: '2026-05-01T14:45:00', end_time: '2026-05-01T15:30:00',
    });
  });

  it('balances a project across dates, changes only today and fixes an explicit segment', async () => {
    vi.setSystemTime(new Date('2026-05-04T09:00:00'));
    const daily_preferences = Array.from({ length: 7 }, (_, i) => ({
      day_of_week: i + 1, is_workday: i < 5, max_daily_hours: 4,
      work_slots: [{ start_time: '09:00', end_time: '13:00' }], break_slots: [],
    }));
    const events = [];
    const task = { id: 1, title: '修改图表', kind: 'task', estimated_hours: 4, project_id: 11, project_name: '月报', end_date: '2026-05-05' };
    apiRequest.mockImplementation(async (url, options) => {
      if (url === '/schedules/planning') return { data: { tasks: [task], events, daily_preferences } };
      if (url === '/schedules/capacity/2026-05-04') {
        daily_preferences[0] = { ...daily_preferences[0], date_overrides: { '2026-05-04': JSON.parse(options.body).budget } };
        return { data: daily_preferences[0] };
      }
      if (url === '/schedules/placements') {
        const { blocks } = JSON.parse(options.body);
        events.push({ ...blocks[0], title: task.title, id: 99, status: 'pending' });
        return { data: { events } };
      }
      return { data: [] };
    });
    renderScheduleForm();
    fireEvent.click(screen.getByRole('button', { name: '规划' }));
    const section = within(await screen.findByRole('region', { name: '弹性计划' }));
    fireEvent.click(section.getByRole('button', { name: '微调任务与固定时段' }));
    expect(section.getByText('09:00–11:00')).toBeInTheDocument();
    fireEvent.click(section.getByText('一周安排与项目进度'));
    expect(section.getByRole('button', { name: '5月5日 2 小时' })).toBeEnabled();
    fireEvent.click(section.getByRole('button', { name: '调整工作量' }));
    fireEvent.change(section.getByLabelText('工作上限（小时）'), { target: { value: '1' } });
    fireEvent.click(section.getByRole('button', { name: '应用到这一天' }));
    await section.findByRole('button', { name: '5月5日 3 小时' });
    expect(section.getByText('09:00–10:00')).toBeInTheDocument();
    expect(apiRequest.mock.calls.some(([url]) => url === '/schedules/placements')).toBe(false);
    fireEvent.click(section.getByRole('button', { name: /查看今天的时段/ }));
    fireEvent.click(section.getByRole('button', { name: '固定「修改图表」' }));
    await screen.findByText(/已固定「修改图表」/);
    expect(events).toMatchObject([{
      source_type: 'task', source_id: 1, start_time: '2026-05-04T09:00:00', end_time: '2026-05-04T10:00:00',
    }]);
    await waitFor(() => expect(section.queryByRole('button', { name: '固定「修改图表」' })).not.toBeInTheDocument());
    expect(section.getByRole('button', { name: '5月5日 3 小时' })).toBeEnabled();
  });

  it('generates from local time today and uses the whole day tomorrow', async () => {
    vi.setSystemTime(new Date('2026-05-01T14:06:20'));
    apiRequest.mockImplementation(async (url) => {
      if (url.startsWith('/user-preferences-v2/day/')) {
        return { data: { is_workday: true, max_daily_hours: 8 } };
      }
      return { data: [] };
    });
    renderScheduleForm();
    fireEvent.click(screen.getByRole('button', { name: '规划' }));
    await screen.findByRole('button', { name: '生成日程' });
    await waitFor(() => expect(screen.getByRole('button', { name: '生成日程' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '生成日程' }));
    await waitFor(() => expect(apiRequest).toHaveBeenCalledWith('/schedules/daily', {
      method: 'POST', params: { schedule_date: '2026-05-01', force_workday: undefined, not_before: '2026-05-01T14:10:00' },
    }));
    fireEvent.click(screen.getByRole('button', { name: '下一天' }));
    await screen.findByRole('button', { name: '生成日程' });
    await waitFor(() => expect(screen.getByRole('button', { name: '生成日程' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '生成日程' }));
    await waitFor(() => expect(apiRequest).toHaveBeenCalledWith('/schedules/daily', {
      method: 'POST', params: { schedule_date: '2026-05-02', force_workday: undefined },
    }));
  });

  it('reschedules only the missed event, preserves its length and completes it without a timer', async () => {
    vi.setSystemTime(new Date('2026-05-01T10:01:34'));
    const missed = { id: 55, status: 'pending', title: '寄件', source_type: 'custom',
      start_time: '2026-05-01T09:00:00', end_time: '2026-05-01T09:25:00' };
    apiRequest.mockImplementation(async (url, options) => {
      if (url.startsWith('/schedules/daily/')) return { data: [missed, {
        id: 56, title: '站会', status: 'pending', start_time: '2026-05-01T10:00:00', end_time: '2026-05-01T10:15:00',
      }] };
      if (url === '/schedules/events/55') return { data: JSON.parse(options.body) };
      return { data: null };
    });
    await renderPeriodEditor();
    fireEvent.click(await screen.findByRole('button', { name: /待调整 1/ }));
    expect(screen.queryByText('站会')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '移至 10:15–10:40' }));
    await screen.findByText(/已移至/);
    expect(screen.getByRole('button', { name: /待调整 0/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /全部 2/ }));
    fireEvent.click(within(screen.getByText('寄件').closest('li')).getByRole('button', { name: '完成' }));
    await waitFor(() => expect(screen.getByRole('button', { name: /已完成 1/ })).toBeInTheDocument());
    const writes = apiRequest.mock.calls.filter(([, options]) => options.method !== 'GET');
    expect(writes.map(([url, options]) => [url, JSON.parse(options.body)])).toEqual([
      ['/schedules/events/55', { start_time: '2026-05-01T10:15:00', end_time: '2026-05-01T10:40:00' }],
      ['/schedules/events/55', { status: 'completed' }],
    ]);
  });

  it('checks tomorrow before offering a move, and canceling it or a deletion never writes', async () => {
    vi.setSystemTime(new Date('2026-05-01T23:54:00'));
    apiRequest.mockImplementation(async (url) => {
      if (url === '/schedules/daily/2026-05-01') return { data: [
        { id: 55, title: '整理报表', status: 'pending', start_time: '2026-05-01T09:00:00', end_time: '2026-05-01T09:30:00' },
      ] };
      if (url === '/schedules/daily/2026-05-02') return { data: [
        { id: 56, title: '会议', status: 'pending', start_time: '2026-05-02T09:00:00', end_time: '2026-05-02T10:00:00' },
      ] };
      return { data: null };
    });
    await renderPeriodEditor();
    fireEvent.click(await screen.findByRole('button', { name: '找次日空档' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('5月2日 10:00–10:30');
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '删除 整理报表' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '删除 整理报表' }));
    fireEvent.click(await screen.findByRole('button', { name: '取消' }));
    expect(apiRequest.mock.calls.every(([, options]) => options.method === 'GET')).toBe(true);
    expect(screen.getByText('整理报表')).toBeInTheDocument();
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
