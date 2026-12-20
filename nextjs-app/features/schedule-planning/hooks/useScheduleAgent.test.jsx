import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { requestScheduleTurn } from '@/services/aiAssistService';
import { saveAgentSettings } from '../utils/agentMemory';
import { adjustedPlan } from '../utils/dayChange';
import { todayChoices } from '../utils/taskForecast';
import useScheduleAgent from './useScheduleAgent';

vi.mock('@/services/aiAssistService', () => ({ requestScheduleTurn: vi.fn() }));
vi.mock('@/services/projectService', () => ({ getProjects: vi.fn(async () => []) }));

const date = '2026-12-16';
const now = new Date(date + 'T09:00:00');
const task = { kind: 'task', id: 1, project_id: 1, project_name: '月报', title: '校对', estimated_hours: 1 };
const step = { key: 'task:1', minutes: 30 };
const simulate = { action: 'simulate', routes: [{ steps: [step] }] };
const choose = { action: 'choose', option: 1, reason: '先校对关键数字' };
const saveChange = vi.fn();
function props(events = []) {
  const input = { events, daily_preferences: [], tasks: [task], auto_schedule_enabled: true };
  const plan = adjustedPlan(input, now, now, null, null);
  return {
    input, plan: { ...plan, day: plan.days[0], enabled: true, choices: todayChoices(plan) },
    change: null, choice: null, today: date, dateKey: date, saveChange,
  };
}
const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(1000); });
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.clearAllMocks();
  requestScheduleTurn.mockImplementation(async (state) => state.observations.length ? choose : simulate);
});
afterEach(() => {
  vi.useRealTimers();
  window.localStorage.clear();
});

it('starts on opt-in, does not re-run on a remount or undo, and reacts to a new booking', async () => {
  const initialProps = props();
  const first = renderHook(useScheduleAgent, { initialProps });
  await tick();
  expect(requestScheduleTurn).not.toHaveBeenCalled();
  act(() => { saveAgentSettings({ enabled: true }); });
  await tick();
  expect(requestScheduleTurn).toHaveBeenCalledTimes(2);
  expect(saveChange).toHaveBeenCalledWith({ agent: { steps: [step], away: [], reason: choose.reason } }, null);
  act(() => first.result.current.dismiss());
  first.unmount();
  const second = renderHook(useScheduleAgent, { initialProps: props() });
  await tick();
  expect(requestScheduleTurn).toHaveBeenCalledTimes(2);
  second.rerender(props([{ id: 5, status: 'pending', source_type: 'custom', start_time: date + 'T09:00:00', end_time: date + 'T10:00:00' }]));
  await tick();
  expect(requestScheduleTurn).toHaveBeenCalledTimes(4);
  expect(requestScheduleTurn.mock.calls[2][0].free[0][0]).toBe('10:00');
});

it('drops an in-flight model response when a person takes over the route', async () => {
  saveAgentSettings({ enabled: true });
  let release;
  requestScheduleTurn.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
  const initialProps = props();
  const view = renderHook(useScheduleAgent, { initialProps });
  await tick();
  expect(view.result.current.thinking).toBe(true);
  view.rerender({ ...initialProps, choice: { tasks: [] } });
  await act(async () => { release(simulate); });
  await tick();
  expect(requestScheduleTurn).toHaveBeenCalledTimes(1);
  expect(saveChange).not.toHaveBeenCalled();
  expect(view.result.current.thinking).toBeFalsy();
});

it('avoids automatic calls during rest, offline and with automation off', async () => {
  saveAgentSettings({ enabled: true });
  const initialProps = props();
  const view = renderHook(useScheduleAgent, { initialProps: { ...initialProps, plan: { ...initialProps.plan, enabled: false } } });
  await tick();
  view.rerender({ ...initialProps, plan: { ...initialProps.plan, day: { ...initialProps.plan.day, rest: true } } });
  await tick();
  const online = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
  try {
    view.rerender(initialProps);
    await tick();
    expect(requestScheduleTurn).not.toHaveBeenCalled();
  } finally {
    online.mockRestore();
  }
});
