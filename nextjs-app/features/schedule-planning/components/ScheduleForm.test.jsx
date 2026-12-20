import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { format } from 'date-fns';

import { ModalProvider, useModal } from '@/context/ModalContext';
import { apiRequest } from '@/services/http';

import { TASK_DRAG_DATA_TYPE } from '../constants';
import { readDayChoice, saveDayChoice } from '../utils/planningPreference';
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

function renderScheduleForm(mobile = false) {
  return render(
    <ModalProvider>
      <ScheduleForm mobile={mobile} />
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

  describe('an empty schedule has a next step', () => {
    const task = { kind: 'subtask', id: 72, title: '确认封面', project_id: 4, project_name: '春季画册',
      estimated_hours: 0.5, end_date: '2026-05-04' };
    const rest = { day_of_week: 5, is_workday: false, max_daily_hours: 0 };
    const writes = () => apiRequest.mock.calls.filter(([, options]) => (options?.method || 'GET') !== 'GET');
    function mockWorkspace(input = {}, projects = [], { aiError, taskSteps } = {}) {
      const snapshot = { tasks: [task], daily_preferences: [], events: [], ...input };
      apiRequest.mockImplementation(async (url, options) => {
        if (taskSteps && url === '/ai-assist/task-steps') return taskSteps(JSON.parse(options.body));
        if (url === '/schedules/planning') return { data: snapshot };
        if (url.startsWith('/schedules/daily/')) return { data: snapshot.events.filter(
          (event) => event.start_time.startsWith(url.split('/').at(-1))) };
        if (url.startsWith('/projects/?')) return { data: { projects } };
        if (aiError && url === '/projects/4/phases/32/expand') return { error: aiError };
        if (url === '/projects/4/status' || url === '/projects/4/phases/32/expand' || url === '/tasks') {
          snapshot.tasks = [{ ...task, title: JSON.parse(options.body).title || task.title }];
          return { data: { id: 4 } };
        }
        if (url === '/schedules/events') {
          const event = { id: 54, ...JSON.parse(options.body) };
          snapshot.events.push(event);
          return { data: event };
        }
        if (url === '/schedules/events/55') {
          Object.assign(snapshot.events[0], JSON.parse(options.body));
          return { data: snapshot.events[0] };
        }
        return { data: null };
      });
    }

    it('shows the saved description and one step, retaining progress across views without changing the plan', async () => {
      const description = '对照目录核对封面文字，然后检查图片。';
      const taskSteps = vi.fn().mockResolvedValueOnce({ data: { steps: ['逐字核对标题', '检查封面图片', '记录修改意见'] } })
        .mockResolvedValueOnce({ data: { steps: ['放大到原始尺寸', '查看边缘有没有锯齿'] } });
      mockWorkspace({ tasks: [{ ...task, description }] }, [], { taskSteps });
      renderScheduleForm(true);
      const click = (name) => fireEvent.click(screen.getByRole('button', { name }));
      expect(await screen.findByText(description)).toBeVisible();
      expect(writes()).toEqual([]);
      click('AI 细化这一步');
      expect(await screen.findByText('逐字核对标题')).toBeVisible();
      expect(taskSteps).toHaveBeenCalledWith({ title: task.title, description, project_name: task.project_name });
      expect(screen.queryByText('检查封面图片')).toBeNull();
      click('下一步');
      expect(screen.getByText('第 2 / 3 步')).toBeVisible();
      click('再细一点');
      expect(await screen.findByText('放大到原始尺寸')).toBeVisible();
      expect(taskSteps).toHaveBeenLastCalledWith({ step: '检查封面图片' });
      expect(screen.getByText(description)).toBeVisible();
      click('收起 AI 建议');
      click('全天');
      expect(screen.queryByText(description)).toBeNull();
      click('查看「确认封面」');
      expect(screen.getByText(description)).toBeVisible();
      expect(screen.queryByText('再细一点')).toBeNull();
      click('现在');
      click('查看上次细化');
      expect(screen.getByText('检查封面图片')).toBeVisible();
      expect(screen.getByText('放大到原始尺寸')).toBeVisible();
      click('收起');
      click('展开');
      expect(screen.getByText('查看边缘有没有锯齿')).toBeVisible();
      click('上一步');
      expect(screen.getByText('逐字核对标题')).toBeVisible();
      expect(screen.queryByText('查看边缘有没有锯齿')).toBeNull();
      click('下一步');
      click('下一步');
      click('收起建议');
      expect(screen.getByRole('button', { name: '完成' })).toBeEnabled();
      expect(writes().map(([path]) => path)).toEqual(['/ai-assist/task-steps', '/ai-assist/task-steps']);
    });

    it('looks up the matching subtask description for title-only bookings even when automatic planning is off', async () => {
      const event = { id: 21, title: task.title, source_type: 'task', resolved_source_type: task.kind, source_id: task.id, status: 'pending',
        start_time: '2026-05-01T08:55:00', end_time: '2026-05-01T10:30:00' };
      mockWorkspace({ events: [event], auto_schedule_enabled: false,
        tasks: [{ ...task, kind: 'task', description: '另一件事' }, { ...task, description: '核对书名和署名' }] });
      renderScheduleForm();
      expect(await screen.findByText('核对书名和署名')).toBeVisible();
      expect(screen.queryByText('另一件事')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: '全天' }));
      fireEvent.click(screen.getByRole('button', { name: '查看「确认封面」' }));
      expect(screen.getByText('核对书名和署名')).toBeVisible();
      expect(writes()).toEqual([]);
    });

    it('keeps guidance for a voluntary step when the user starts it', async () => {
      const taskSteps = vi.fn().mockResolvedValue({ data: { steps: ['核对标题', '核对署名'] } });
      mockWorkspace({ daily_preferences: [rest] }, [], { taskSteps });
      renderScheduleForm(true);
      fireEvent.click(await screen.findByRole('button', { name: 'AI 帮我想第一步' }));
      expect(await screen.findByText('核对标题')).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: '现在就做' }));
      expect(await screen.findByRole('button', { name: '完成' })).toBeEnabled();
      expect(screen.getByText('核对标题')).toBeVisible();
      expect(taskSteps).toHaveBeenCalledTimes(1);
    });

    const changeToday = async () => {
      const button = await screen.findByRole('button', { name: '计划有变' });
      await waitFor(() => expect(button).toBeEnabled());
      fireEvent.click(button);
    };

    it('pauses flexible work, reopens from the current time and undoes a stop without writes', async () => {
      mockWorkspace();
      const first = renderScheduleForm(true);
      await changeToday();
      fireEvent.click(screen.getByRole('button', { name: '先停一下，回来再排' }));
      expect(screen.queryByText(task.title)).not.toBeInTheDocument();
      first.unmount();
      vi.setSystemTime(new Date('2026-05-01T10:32:00'));
      renderScheduleForm(true);
      fireEvent.click(await screen.findByRole('button', { name: '从现在继续' }));
      expect(await screen.findByText('10:35–11:05')).toBeInTheDocument();
      await changeToday();
      fireEvent.click(screen.getByRole('button', { name: '今天就到这儿' }));
      expect(screen.queryByText(task.title)).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: '撤销收工' }));
      expect(screen.getByRole('heading', { name: task.title })).toBeInTheDocument();
      expect(writes()).toHaveLength(0);
    });

    it('keeps appointments visible and avoids adding a second task after a voluntary rest-day step', async () => {
      const appointment = { id: 23, status: 'pending', title: '接人', source_type: 'custom',
        start_time: '2026-05-01T11:00:00', end_time: '2026-05-01T11:30:00' };
      mockWorkspace({ events: [appointment], daily_preferences: [rest], tasks: [task, { ...task, title: '第二件', id: 74 }] });
      const first = renderScheduleForm(true);
      await changeToday();
      fireEvent.click(screen.getByRole('button', { name: '有空，想做一件事' }));
      expect(screen.getByRole('heading', { name: task.title })).toBeVisible();
      expect(screen.queryByText('接人')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: '全天' }));
      expect(screen.getByText('接人')).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: '现在' }));
      expect(writes()).toHaveLength(0);
      fireEvent.click(screen.getByRole('button', { name: '完成' }));
      await waitFor(() => expect(screen.getByRole('heading', { name: '接人' })).toBeVisible());
      first.unmount();
      renderScheduleForm(true);
      await screen.findByText('今天只做这一件');
      expect(screen.queryByText('第二件')).not.toBeInTheDocument();
      expect(writes().map(([path]) => path)).toEqual(['/schedules/progress']);
    });

    it('uses a one-off window around a live appointment without replacing the saved route', async () => {
      const route = { kind: 'goal', ids: [4] };
      saveDayChoice('2026-05-01', { route });
      mockWorkspace({ tasks: [{ ...task, estimated_hours: 1 }], events: [{
        id: 82, title: '电话', status: 'pending', source_type: 'custom',
        start_time: '2026-05-01T14:30:00', end_time: '2026-05-01T15:00:00',
      }] });
      renderScheduleForm(true);
      await changeToday();
      fireEvent.click(screen.getByRole('button', { name: '我知道什么时候有空' }));
      fireEvent.change(screen.getByLabelText('有空开始时间'), { target: { value: '14:00' } });
      fireEvent.change(screen.getByLabelText('有空结束时间'), { target: { value: '15:00' } });
      fireEvent.click(screen.getByRole('button', { name: '只排这段时间' }));
      expect(screen.getByText('14:00–14:30')).toBeVisible();
      expect(screen.getByRole('button', { name: '整项完成' })).toBeVisible();
      expect(readDayChoice('2026-05-01')).toEqual({ route });
      fireEvent.click(screen.getByRole('button', { name: '撤销' }));
      expect(screen.getByText('09:00–10:00')).toBeVisible();
      expect(writes()).toHaveLength(0);
    });

    it('keeps a voluntary step stable and lets me confirm it after the gap without assuming completion', async () => {
      mockWorkspace({ daily_preferences: [rest] });
      const first = renderScheduleForm(true);
      await changeToday();
      fireEvent.click(screen.getByRole('button', { name: '有空，想做一件事' }));
      expect(screen.getByText('09:00–09:30')).toBeVisible();
      vi.setSystemTime(new Date('2026-05-01T09:25:00'));
      fireEvent(document, new Event('visibilitychange'));
      expect(screen.getByText('09:00–09:30')).toBeVisible();
      first.unmount();
      vi.setSystemTime(new Date('2026-05-01T10:00:00'));
      renderScheduleForm(true);
      const confirm = await screen.findByRole('button', { name: '已经完成' });
      expect(writes()).toHaveLength(0);
      fireEvent.click(confirm);
      await screen.findByText('这次就到这里');
      expect(writes()).toHaveLength(1);
      expect(JSON.parse(writes()[0][1].body)).toMatchObject({ action: 'complete', source_id: 72,
        start_time: '2026-05-01T09:00:00', end_time: '2026-05-01T09:30:00' });
    });

    function modelRoutes(steps) {
      const local = apiRequest.getMockImplementation();
      apiRequest.mockImplementation(async (url, options) => {
        if (url !== '/ai-assist/schedule-agent') return local(url, options);
        const state = JSON.parse(JSON.parse(options.body).state);
        if (!state.observations.length) return { data: { action: 'simulate', routes: [{ steps }] } };
        return { data: { action: 'choose', option: 1, reason: '先校对论文，给下午留空' } };
      });
    }
    function enableAgent() {
      fireEvent.click(screen.getByText('AI 日程助理'));
      fireEvent.click(screen.getByRole('checkbox', { name: '在本机启用 AI 日程助理' }));
    }
    it('uses plain language locally, preserves a draft on error and applies a simulated agent plan after opt-in', async () => {
      const second = { ...task, id: 74, project_id: 5, title: '检查论据', project_name: '论文' };
      mockWorkspace({ tasks: [task, second] });
      modelRoutes([{ key: 'subtask:74', minutes: 30 }]);
      renderScheduleForm();
      await changeToday();
      const sentence = screen.getByRole('textbox', { name: '说说今天的变化' });
      fireEvent.change(sentence, { target: { value: '明天有点累' } });
      fireEvent.click(screen.getByRole('button', { name: '调整' }));
      expect(screen.getByRole('alert')).toHaveTextContent('没听懂');
      expect(sentence).toHaveValue('明天有点累');
      fireEvent.change(sentence, { target: { value: '我现在只有半小时' } });
      fireEvent.click(screen.getByRole('button', { name: '调整' }));
      expect(screen.getByText('今天只排 09:00–09:30')).toBeVisible();
      expect(writes()).toHaveLength(0);
      fireEvent.click(screen.getByRole('button', { name: '撤销' }));
      await changeToday();
      enableAgent();
      expect(writes()).toHaveLength(0);
      fireEvent.click(screen.getByRole('button', { name: '帮我排' }));
      await screen.findByText('AI · 先校对论文，给下午留空');
      expect(screen.getByRole('heading', { name: '检查论据' })).toBeVisible();
      expect(writes().map(([path]) => path)).toEqual(['/ai-assist/schedule-agent', '/ai-assist/schedule-agent']);
      fireEvent.click(screen.getByRole('button', { name: '撤销' }));
      expect(screen.getByRole('heading', { name: task.title })).toBeVisible();
    });

    it('retains the original route and the typed preference if the AI would cause a missed deadline', async () => {
      mockWorkspace({ tasks: [{ ...task, end_date: '2026-05-01' },
        { ...task, id: 81, title: '查看格式', project_id: 7, project_name: '论文' }],
        daily_preferences: [{ day_of_week: 5, is_workday: true, max_daily_hours: 0.5 }] });
      modelRoutes([{ key: 'subtask:81', minutes: 30 }]);
      renderScheduleForm();
      await changeToday();
      const field = screen.getByRole('textbox', { name: '说说今天的变化' });
      fireEvent.change(field, { target: { value: '按难度选' } });
      enableAgent();
      fireEvent.click(screen.getByRole('button', { name: '帮我排' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('已保留原安排');
      expect(field).toHaveValue('按难度选');
      fireEvent.click(screen.getByRole('button', { name: '关闭调整' }));
      expect(screen.getByRole('heading', { name: task.title })).toBeVisible();
      expect(writes().map(([url]) => url)).toEqual(['/ai-assist/schedule-agent', '/ai-assist/schedule-agent']);
    });

    it('asks which goal to protect only when one can meet its deadline at the expense of the other', async () => {
      const due = { ...task, end_date: '2026-05-01' };
      mockWorkspace({ tasks: [due, { ...due, id: 74, project_id: 5, title: '检查论据', project_name: '论文' }],
        daily_preferences: [{ day_of_week: 5, is_workday: true, max_daily_hours: 0.5 }] });
      renderScheduleForm();
      const pick = await screen.findByRole('button', { name: /先保「论文」/ });
      expect(pick).toHaveTextContent('「春季画册」截止前还差 30 分钟');
      fireEvent.click(pick);
      expect(screen.getByRole('heading', { name: '检查论据' })).toBeVisible();
      expect(writes()).toHaveLength(0);
    });

    it('previews the requested project without replacing the route until accepted', async () => {
      currentMockSearchParams.set('project', '5');
      const old = { kind: 'goal', ids: [4] };
      saveDayChoice('2026-05-01', { route: old });
      mockWorkspace({ tasks: [task, { ...task, project_id: 5, project_name: '展览', id: 73, title: '打印展签' }] });
      renderScheduleForm(true);
      const route = await screen.findByRole('radio', { checked: true });
      expect(route).toHaveAccessibleName(/展览/);
      expect(readDayChoice('2026-05-01').route).toEqual(old);
      expect(writes()).toHaveLength(0);
      fireEvent.click(screen.getByRole('button', { name: '按这条走' }));
      await waitFor(() => expect(readDayChoice('2026-05-01').route.ids).toEqual([5]));
    });

    it('offers a single project slot in manual mode and only schedules on acceptance', async () => {
      currentMockSearchParams.set('project', '4');
      mockWorkspace({ auto_schedule_enabled: false, tasks: [task] });
      renderScheduleForm();
      const book = await screen.findByRole('button', { name: /安排 · 今天 09:00–09:30/ });
      expect(writes()).toHaveLength(0);
      fireEvent.click(book);
      await waitFor(() => expect(writes()).toHaveLength(1));
      expect(JSON.parse(writes()[0][1].body)).toMatchObject({ source_type: 'subtask', source_id: 72 });
    });

    it('explains a project blocker without substituting an unrelated route', async () => {
      currentMockSearchParams.set('project', '4');
      mockWorkspace({ tasks: [{ ...task, blocking_tasks: ['补齐图片'] }] });
      renderScheduleForm();
      expect(await screen.findByText('先完成「补齐图片」，再做「确认封面」。')).toBeVisible();
      expect(writes()).toHaveLength(0);
    });

    it('previews the next free time and moves the same event back on undo', async () => {
      const event = { id: 55, status: 'pending', title: '取件', source_type: 'custom',
        start_time: '2026-05-01T09:00:00', end_time: '2026-05-01T09:30:00' };
      mockWorkspace({ tasks: [], events: [event, { ...event, id: 56, title: '开会',
        start_time: event.end_time, end_time: '2026-05-01T10:20:00' }] });
      renderScheduleForm(true);
      fireEvent.click(await screen.findByRole('button', { name: '推至今天 10:20' }));
      const undo = await screen.findByRole('button', { name: '撤销推迟' });
      expect(event.start_time).toBe('2026-05-01T10:20:00');
      await waitFor(() => expect(undo).toBeEnabled());
      fireEvent.click(undo);
      await waitFor(() => expect(event.start_time).toBe('2026-05-01T09:00:00'));
      expect(writes()).toHaveLength(2);
    });

    it('requires confirmation when deferring past today and honors cancellation', async () => {
      const event = { id: 55, status: 'pending', title: '取件', source_type: 'custom',
        start_time: '2026-05-01T17:30:00', end_time: '2026-05-01T18:00:00' };
      mockWorkspace({ tasks: [], events: [event] });
      renderScheduleForm(true);
      fireEvent.click(await screen.findByRole('button', { name: '推至明天 09:00' }));
      expect(await screen.findByText('将「取件」移至明天 09:00–09:30？')).toBeVisible();
      expect(writes()).toHaveLength(0);
      fireEvent.click(screen.getByRole('button', { name: '取消' }));
      await waitFor(() => expect(screen.getByRole('button', { name: '推至明天 09:00' })).toBeEnabled());
      expect(writes()).toHaveLength(0);
    });

    it('refuses undo when the previous window has been taken', async () => {
      const event = { id: 55, status: 'pending', title: '取件', source_type: 'custom',
        start_time: '2026-05-01T09:00:00', end_time: '2026-05-01T09:30:00' };
      const original = { ...event, id: 57, title: '会议' };
      const events = [event];
      mockWorkspace({ tasks: [], events });
      renderScheduleForm(true);
      fireEvent.click(await screen.findByRole('button', { name: '推至今天 09:30' }));
      const undo = await screen.findByRole('button', { name: '撤销推迟' });
      await waitFor(() => expect(undo).toBeEnabled());
      events.push(original);
      fireEvent.click(undo);
      expect(await screen.findByText(/原时间已被占用/)).toBeVisible();
      expect(writes()).toHaveLength(1);
      expect(event.start_time).toBe('2026-05-01T09:30:00');
    });

    it('suggests a real alternative when a saved destination is exhausted, only switching on acceptance', async () => {
      const old = { kind: 'goal', ids: [13] };
      saveDayChoice('2026-05-01', { route: old });
      mockWorkspace({ tasks: [task, { ...task, project_id: 5, project_name: '展览', id: 73, title: '打印展签' }] });
      renderScheduleForm(true);
      const follow = await screen.findByRole('button', { name: '按这条走' });
      expect(screen.getByText(/第一步 · 确认封面/)).toBeInTheDocument();
      const original = screen.getByRole('heading', { level: 2 }).textContent;
      fireEvent.click(screen.getByRole('button', { name: '换一条' }));
      expect(screen.getByRole('heading', { level: 2 }).textContent).not.toBe(original);
      expect(readDayChoice('2026-05-01').route).toEqual(old);
      fireEvent.click(follow);
      expect(readDayChoice('2026-05-01').route).not.toEqual(old);
      expect(screen.getByRole('button', { name: '完成' })).toBeEnabled();
      expect(writes()).toHaveLength(0);
    });

    it('preserves deliberate blank days until the user restores suggestions', async () => {
      saveDayChoice('2026-05-01', { tasks: [] });
      mockWorkspace();
      renderScheduleForm();
      await screen.findByText('今天已留白');
      expect(screen.queryByText(task.title)).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: '恢复推荐' }));
      await screen.findByRole('heading', { name: task.title });
      expect(readDayChoice('2026-05-01')).toEqual({});
      expect(writes()).toHaveLength(0);
    });

    it('shows an optional step only in Now and keeps the timeline empty until accepted', async () => {
      mockWorkspace({ daily_preferences: [rest] });
      renderScheduleForm(true);
      await screen.findByRole('button', { name: '现在就做' });
      expect(screen.getByRole('heading', { name: task.title })).toBeVisible();
      expect(screen.queryByText(/明天/)).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: '全天' }));
      expect(screen.getByText('今天还没有安排')).toBeVisible();
      expect(screen.queryByText(task.title)).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: '规划' }));
      expect(screen.queryByRole('heading', { name: task.title })).not.toBeInTheDocument();
      expect(screen.queryByText('现在就做')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: '手动安排' }));
      expect(screen.getByRole('button', { name: '生成日程' })).toBeEnabled();
      fireEvent.click(screen.getByRole('button', { name: '现在' }));
      fireEvent.click(screen.getByRole('button', { name: '现在就做' }));
      expect(screen.getByRole('button', { name: '完成' })).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: '全天' }));
      expect(screen.getByRole('button', { name: '查看「确认封面」' })).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: '撤销' }));
      expect(screen.getByText('今天还没有安排')).toBeVisible();
      expect(writes()).toHaveLength(0);
    });

    it('offers available work after hours even if the earliest future appointment is already booked', async () => {
      vi.setSystemTime(new Date('2026-05-01T20:07:00'));
      const fixed = { id: 11, source_type: 'subtask', source_id: 75, title: '明天签收', status: 'pending',
        start_time: '2026-05-02T08:00:00', end_time: '2026-05-02T08:30:00' };
      mockWorkspace({ tasks: [{ ...task, id: 75, title: fixed.title },
        { ...task, launch_link: { url: 'https://example.com/cover' } }], events: [fixed] });
      renderScheduleForm();
      fireEvent.click(await screen.findByRole('button', { name: '现在就做' }));
      expect(screen.getByText('20:07–20:37')).toBeVisible();
      expect(screen.getByRole('link', { name: '打开链接' })).toHaveAttribute('href', 'https://example.com/cover');
      expect(screen.getByRole('heading', { name: task.title })).toBeVisible();
      expect(screen.queryByText(fixed.title)).not.toBeInTheDocument();
      expect(writes()).toHaveLength(0);
    });

    it('offers a gap after a recurring habit and never labels it as available now', async () => {
      mockWorkspace({ daily_preferences: [rest], habits: [{ id: 4, repeat_days: ['Fri'], start_time: '09:00', end_time: '09:45' }] });
      renderScheduleForm();
      const later = await screen.findByRole('button', { name: '只安排这一件' });
      expect(screen.queryByText('现在就做')).not.toBeInTheDocument();
      expect(screen.getByText(/今天 09:45–10:15/)).toBeVisible();
      fireEvent.click(later);
      expect(screen.getByText('09:45–10:15')).toBeVisible();
      expect(writes()).toHaveLength(0);
    });

    it('can use the time before a later appointment even after finishing another task', async () => {
      vi.setSystemTime(new Date('2026-05-01T19:00:00'));
      mockWorkspace({ events: [
        { id: 52, title: '刚写完', source_type: 'task', source_id: 50, status: 'completed',
          start_time: '2026-05-01T18:00:00', end_time: '2026-05-01T19:00:00' },
        { id: 54, title: '接人', source_type: 'custom', status: 'pending',
          start_time: '2026-05-01T19:20:00', end_time: '2026-05-01T20:00:00' },
      ] });
      renderScheduleForm(true);
      fireEvent.click(await screen.findByRole('button', { name: '现在就做' }));
      expect(screen.getByText('19:00–19:15')).toBeVisible();
      expect(screen.getByRole('button', { name: '整项完成' })).toBeEnabled();
      fireEvent.click(screen.getByRole('button', { name: '全天' }));
      expect(screen.getAllByRole('listitem').map((item) => item.querySelector('button').getAttribute('aria-label')))
        .toEqual(['查看「刚写完」', '查看「确认封面」', '查看「接人」']);
      expect(writes()).toHaveLength(0);
    });

    it('offers an explicit after-hours placement when automatic scheduling is off', async () => {
      vi.setSystemTime(new Date('2026-05-01T20:00:00'));
      mockWorkspace({ auto_schedule_enabled: false });
      renderScheduleForm();
      const place = await screen.findByRole('button', { name: '安排在 20:00–20:30' });
      expect(writes()).toHaveLength(0);
      fireEvent.click(place);
      await screen.findByRole('button', { name: '完成' });
      expect(writes().map(([path]) => path)).toEqual(['/schedules/events']);
    });

    it('shows the next actual fixed segment and navigates to the date without booking it again', async () => {
      mockWorkspace({ daily_preferences: [rest], events: [{ id: 43, title: task.title, source_type: task.kind,
        source_id: task.id, status: 'pending', start_time: '2026-05-04T14:00:00', end_time: '2026-05-04T14:30:00' }] });
      renderScheduleForm();
      await screen.findByText('今天休息 · 5月4日 14:00–14:30');
      expect(screen.queryByRole('button', { name: /现在就做|只安排这一件/ })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: '查看那天的安排' }));
      await screen.findByRole('button', { name: '查看「确认封面」' });
      expect(writes()).toHaveLength(0);
    });

    it('can bring a movable booking forward after confirmation and undo it without creating a copy', async () => {
      vi.setSystemTime(new Date('2026-05-01T20:00:00'));
      const event = { id: 55, title: task.title, source_type: task.kind, source_id: task.id, status: 'pending', is_flexible: true,
        start_time: '2026-05-02T09:00:00', end_time: '2026-05-02T09:45:00' };
      mockWorkspace({ events: [event] });
      renderScheduleForm(true);
      const move = await screen.findByRole('button', { name: '提前到今天 20:00–20:45' });
      fireEvent.click(move);
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('明天 09:00–09:45');
      expect(writes()).toHaveLength(0);
      fireEvent.click(within(dialog).getByRole('button', { name: '确认改期' }));
      const undo = await screen.findByRole('button', { name: '撤销提前' });
      expect(event.start_time).toBe('2026-05-01T20:00:00');
      expect(event.end_time).toBe('2026-05-01T20:45:00');
      await waitFor(() => expect(undo).toBeEnabled());
      fireEvent.click(undo);
      await waitFor(() => expect(event.start_time).toBe('2026-05-02T09:00:00'));
      expect(event.end_time).toBe('2026-05-02T09:45:00');
      expect(writes().map(([path]) => path)).toEqual(['/schedules/events/55', '/schedules/events/55']);
      expect(JSON.parse(writes()[0][1].body).expected_start_time).toBe('2026-05-02T09:00:00');
    });

    it.each(['fixed', 'occupied'])('abandons an advance when availability changes during confirmation (%s)', async (reason) => {
      const event = { id: 55, source_type: task.kind, source_id: task.id, status: 'pending', is_flexible: true,
        start_time: '2026-05-02T09:00:00', end_time: '2026-05-02T09:45:00' };
      const events = [event];
      mockWorkspace({ daily_preferences: [rest], events });
      renderScheduleForm();
      fireEvent.click(await screen.findByRole('button', { name: '提前到今天 09:00–09:45' }));
      const dialog = await screen.findByRole('dialog');
      if (reason === 'fixed') event.is_flexible = false;
      else events.push({ id: 54, title: '临时会议', status: 'pending', source_type: 'custom',
        start_time: '2026-05-01T09:10:00', end_time: '2026-05-01T10:00:00' });
      fireEvent.click(within(dialog).getByRole('button', { name: '确认改期' }));
      await screen.findByText(/空档已变化/);
      expect(writes()).toHaveLength(0);
    });

    it('offers a single explicit placement without turning automation on or ignoring a deferral', async () => {
      mockWorkspace({ auto_schedule_enabled: false, tasks: [{ ...task, defer_until: '2026-05-01T10:30:00' }] });
      renderScheduleForm();
      const place = await screen.findByRole('button', { name: '安排在 10:30–11:00' });
      expect(writes()).toHaveLength(0);
      fireEvent.click(place);
      await screen.findByRole('button', { name: '完成' });
      expect(writes().map(([path]) => path)).toEqual(['/schedules/events']);
    });

    it('offers a specific replacement for a missed event without opening the all-day list', async () => {
      mockWorkspace({ tasks: [], events: [{ id: 55, status: 'pending', title: '取件', source_type: 'custom',
        start_time: '2026-05-01T08:00:00', end_time: '2026-05-01T08:25:00' }] });
      renderScheduleForm();
      fireEvent.click(await screen.findByRole('button', { name: '移至 09:00–09:25' }));
      await screen.findByRole('button', { name: '完成' });
      expect(writes().map(([url]) => url)).toEqual(['/schedules/events/55']);
      expect(screen.getByRole('button', { name: '现在' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('offers today before moving a missed event to tomorrow after work', async () => {
      vi.setSystemTime(new Date('2026-05-01T20:10:00'));
      mockWorkspace({ tasks: [], events: [{ id: 55, status: 'pending', title: '取件', source_type: 'custom',
        start_time: '2026-05-01T08:00:00', end_time: '2026-05-01T08:25:00' }] });
      renderScheduleForm(true);
      expect(await screen.findByRole('button', { name: '移至 20:10–20:35' })).toBeVisible();
      expect(screen.queryByText('找次日空档')).not.toBeInTheDocument();
      expect(writes()).toHaveLength(0);
    });

    it('previews the earliest remaining habit and discloses how many would be added', async () => {
      mockWorkspace({ tasks: [], habits: [
        { id: 1, name: '散步', repeat_days: ['Fri'], start_time: '15:00', end_time: '15:30' },
        { id: 2, name: '读书', repeat_days: ['Fri'], start_time: '09:30', end_time: '09:50' },
        { id: 3, name: '喝水', repeat_days: ['Fri'], start_time: '08:00', end_time: '08:05' },
      ] });
      renderScheduleForm(true);
      await screen.findByRole('heading', { name: '读书' });
      expect(screen.getByText('今天的习惯 · 09:30–09:50')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '加入今天的 2 个习惯' })).toBeEnabled();
      expect(writes()).toHaveLength(0);
    });

    it('continues the last completed project without reviving other projects', async () => {
      mockWorkspace({ tasks: [], events: [{ id: 19, project_id: 4, title: '试印', status: 'completed',
        start_time: '2026-05-01T08:00:00', end_time: '2026-05-01T08:30:00' }] }, [
        { id: 11, name: '另一个项目', status: 'pending', total_tasks: 2, completed_tasks: 1 },
        { id: 4, name: '画册', status: 'in_progress', total_tasks: 1, completed_tasks: 1,
          phases: [{ id: 32, title: '交付成品', is_expanded: false }] },
      ]);
      renderScheduleForm(true);
      await screen.findByRole('heading', { name: '交付成品' });
      expect(screen.queryByText('换个项目')).not.toBeInTheDocument();
      expect(writes()).toHaveLength(0);
    });

    it('shows the actual prerequisite and links to the right mobile project', async () => {
      mockWorkspace({ tasks: [{ ...task, blocking_tasks: ['补齐图片'] }] });
      renderScheduleForm(true);
      await screen.findByRole('heading', { name: '补齐图片' });
      expect(screen.getByRole('link', { name: /春季画册/ })).toHaveAttribute('href', '/m/projects/4');
      expect(writes()).toHaveLength(0);
    });

    it.each([
      [{ status: 'pending', total_tasks: 1 }, '开始推进这个项目', '/projects/4/status'],
      [{ phases: [{ id: 32, title: '终稿', is_expanded: false }] }, '用 AI 拆成任务', '/projects/4/phases/32/expand'],
    ])('only acts on a project after explicit acceptance (%s)', async (props, label, url) => {
      mockWorkspace({ tasks: [] }, [{ id: 4, name: '春季画册', status: 'in_progress', total_tasks: 0, completed_tasks: 0, ...props }]);
      renderScheduleForm();
      const accept = await screen.findByRole('button', { name: label });
      expect(writes()).toHaveLength(0);
      fireEvent.click(accept);
      await screen.findByRole('heading', { name: task.title });
      expect(writes().map(([path]) => path)).toEqual([url]);
    });

    it('attaches a first step to the visible empty project without a second form', async () => {
      mockWorkspace({ tasks: [] }, [{ id: 4, name: '春季画册', status: 'in_progress', total_tasks: 0, completed_tasks: 0 }]);
      renderScheduleForm(true);
      fireEvent.change(await screen.findByLabelText('项目第一步'), { target: { value: '核对出版日期' } });
      fireEvent.click(screen.getByRole('button', { name: '加入项目' }));
      await screen.findByRole('heading', { name: '核对出版日期' });
      expect(JSON.parse(writes()[0][1].body)).toMatchObject({ project_id: 4, title: '核对出版日期' });
    });

    it('offers a time and inline entry on a genuine empty day, leaving archived projects alone', async () => {
      mockWorkspace({ tasks: [] }, [{ id: 8, name: '去年的目标', status: 'archived', total_tasks: 7, completed_tasks: 1 }]);
      renderScheduleForm();
      await screen.findByText('09:00–09:30 有空');
      expect(screen.queryByText('去年的目标')).not.toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('速记今日待办'), { target: { value: '确认样品' } });
      fireEvent.click(screen.getByRole('button', { name: '记下' }));
      await screen.findByRole('heading', { name: '确认样品' });
      expect(writes()).toHaveLength(1);
    });

    it('retains the draft when looking for time tomorrow or changing views', async () => {
      vi.setSystemTime(new Date('2026-05-01T23:55:00'));
      mockWorkspace({ tasks: [] });
      renderScheduleForm(true);
      fireEvent.change(await screen.findByLabelText('速记今日待办'), { target: { value: '看样稿' } });
      fireEvent.click(screen.getByRole('button', { name: '查看明天空档' }));
      await waitFor(() => expect(screen.getByLabelText('速记今日待办')).toHaveValue('看样稿'));
      await waitFor(() => expect(screen.getByRole('button', { name: '记下' })).toBeEnabled());
      expect(writes()).toHaveLength(0);
    });

    it('keeps the phase on a manual first step if the AI service is unavailable', async () => {
      mockWorkspace({ tasks: [] }, [{ id: 4, name: '春季画册', status: 'in_progress', total_tasks: 2, completed_tasks: 2,
        phases: [{ id: 32, title: '终稿', is_expanded: false }] }], { aiError: '暂时无法使用 AI' });
      renderScheduleForm(true);
      fireEvent.click(await screen.findByRole('button', { name: '用 AI 拆成任务' }));
      fireEvent.change(await screen.findByLabelText('项目第一步'), { target: { value: '填入刊号' } });
      fireEvent.click(screen.getByRole('button', { name: '加入项目' }));
      await screen.findByRole('heading', { name: '填入刊号' });
      expect(writes().map(([path]) => path)).toEqual(['/projects/4/phases/32/expand', '/tasks']);
      expect(JSON.parse(writes()[1][1].body)).toMatchObject({ phase_id: 32, project_id: 4, title: '填入刊号' });
    });

    it.each([
      { daily_preferences: [{ ...rest, date_overrides: { '2026-05-01': { max_daily_hours: 0, start_time: '09:00', end_time: '16:00' } } }] },
      { daily_preferences: [rest], tasks: [{ ...task, defer_until: '2026-05-02T10:00:00' }] },
      { daily_preferences: [rest], tasks: [{ ...task, start_date: '2026-05-02' }] },
    ])('does not squeeze a session into a protected time (%s)', async (input) => {
      mockWorkspace(input);
      renderScheduleForm();
      await screen.findByRole('button', { name: '查看那天的安排' });
      expect(screen.queryByRole('button', { name: /现在就做|只安排这一件/ })).not.toBeInTheDocument();
      expect(writes()).toHaveLength(0);
    });

    it('retries failed planning reads instead of saying there is nothing to do', async () => {
      apiRequest.mockImplementation(async (url) => url === '/schedules/planning' ? { error: '网络错误' } : { data: [] });
      renderScheduleForm();
      await screen.findByText('暂时读不到项目进度');
      mockWorkspace();
      fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
      await screen.findByRole('heading', { name: task.title });
      expect(writes()).toHaveLength(0);
    });
  });

  it('shows only the current step in Now and a chronological, collapsed timeline in All Day', async () => {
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
    expect(screen.queryByText('第一次评审')).not.toBeInTheDocument();
    expect(screen.queryByText('第二次评审')).not.toBeInTheDocument();
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '弹性计划' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /删除|固定|调整工作量/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: '完成' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '全天' }));
    const timeline = within(screen.getByRole('list', { name: '当天安排' }));
    expect(timeline.getAllByRole('button').map((item) => item.getAttribute('aria-label')))
      .toEqual(['查看「整理需求」', '查看「第一次评审」', '查看「第二次评审」']);
    expect(timeline.getAllByRole('listitem')[0]).toHaveAttribute('aria-current', 'time');
    expect(screen.queryByRole('button', { name: '完成' })).not.toBeInTheDocument();
    fireEvent.click(timeline.getByText('第一次评审'));
    expect(screen.getByRole('button', { name: '全天' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('button', { name: /^删除/ })).toHaveLength(1);
    expect(screen.getByText('第二次评审')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '现在' }));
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
    const historic = await screen.findByRole('button', { name: '查看「分段任务」' });
    expect(screen.queryByText(/实际 30 分钟/)).not.toBeInTheDocument();
    fireEvent.click(historic);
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
    fireEvent.click(screen.getByRole('button', { name: '现在' }));
    expect(screen.getByRole('heading', { name: '校对数字' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '规划' }));
    fireEvent.click(screen.getByRole('radio', { name: /今天完成「月报」/ }));
    expect(screen.getByText('预计今天 17:00 完成')).toBeInTheDocument();
    expect(window.localStorage.length).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: '按这条走' }));
    expect(screen.getByRole('button', { name: '现在' })).toHaveAttribute('aria-pressed', 'true');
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

  it('never guesses a task slot when calendar constraints cannot be read', async () => {
    apiRequest.mockImplementation(async (url) => url === '/schedules/planning'
      ? { error: '暂时读不到可用时间，请重试。' } : { data: [] });
    await renderPeriodEditor();
    await act(async () => {
      window.dispatchEvent(new CustomEvent('schedule:add-task', {
        detail: { task: { id: 88, title: '点选任务' }, period: '下午' },
      }));
    });
    expect(await screen.findByText('暂时读不到可用时间，请重试。')).toBeVisible();
    expect(apiRequest.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
  });

  it('adds task by quick click event and by HTML5 drag-and-drop', async () => {
    vi.setSystemTime(new Date('2026-05-01T09:00:00'));
    apiRequest.mockImplementation((url, options = {}) => {
      if (url === '/schedules/planning') {
        return Promise.resolve({ data: { events: [], tasks: [
          { kind: 'task', id: 88, title: '点选任务', project_id: 1, estimated_hours: 1 },
          { kind: 'subtask', id: 99, title: '拖拽子任务', project_id: 1, estimated_hours: 1 },
        ], daily_preferences: [{ day_of_week: 5, is_workday: true, work_slots: [
          { start_time: '14:00', end_time: '18:00' }, { start_time: '19:00', end_time: '21:00' },
        ] }] } });
      }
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
