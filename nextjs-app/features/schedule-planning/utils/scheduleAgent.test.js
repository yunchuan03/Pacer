import { afterEach, describe, expect, it, vi } from 'vitest';
import { adjustedPlan, readIntention } from './dayChange';
import { runScheduleAgent } from './scheduleAgent';
import { readDayChange, saveDayChange } from './planningPreference';
import { recentPatterns, recordAgentFeedback, reserveAutomaticRun, saveAgentSettings } from './agentMemory';

const day = '2026-12-16';
const now = new Date(day + 'T09:00:00');
const task = { id: 1, kind: 'task', title: '检查结论', description: '隐藏的描述', project_id: 2,
  project_name: '论文', estimated_hours: 1, end_date: day, launch_link: { url: 'https://private.example/document' } };
const side = { ...task, id: 2, title: '写提纲', project_name: '周报', project_id: 3, end_date: '2026-12-20' };
const calendar = {
  tasks: [task, side, { ...task, id: 3, blocking_tasks: ['未交付'] }],
  daily_preferences: [{ day_of_week: 3, is_workday: true, max_daily_hours: 2 }],
  events: [{ source_type: 'custom', title: '私密约会', start_time: day + 'T09:30:00', end_time: day + 'T10:00:00', status: 'pending' }],
};
const settings = { enabled: true, recall: true, preference: '午后尽量少排' };
const readContext = async () => ({
  progress: new Map([[2, { completed: 4, total: 6 }]]), history: { stillPending: 2 },
});
const run = (turn, options) => runScheduleAgent({ input: calendar, now, settings, readContext, turn, ...options });
const step = (id, minutes) => ({ key: 'task:' + id, minutes });
const choose = { action: 'choose', option: 1, reason: '先保论文，再写半小时周报' };
const simulate = (...steps) => ({ action: 'simulate', routes: [{ steps }] });
const sequence = (...actions) => vi.fn(async () => actions.shift());

afterEach(() => { window.localStorage.clear(); vi.restoreAllMocks(); });

describe('schedule agent', () => {
  it('inspects the project, observes the cost of a bad plan, revises it and follows a validated multi-project route', async () => {
    const instruction = '今天没睡好，下午还要出去一趟，但论文周五就得交了';
    const turn = sequence({ action: 'inspect', projectId: 2 }, simulate(step(2, 60)),
      simulate(step(1, 60), step(2, 30)), choose);
    const original = JSON.stringify(calendar);
    const { change } = await run(turn, { instruction, intention: readIntention(instruction, []) });
    expect(turn).toHaveBeenCalledTimes(4);
    const state = turn.mock.calls[3][0];
    expect(state.preference).toEqual(settings.preference);
    expect(state.projects[0].progress).toEqual({ completed: 4, total: 6 });
    expect(state.history.stillPending).toBe(2);
    expect(state.free).toEqual([['09:00', '09:30'], ['10:00', '12:00']]);
    expect(state.observations[0].tasks.map((item) => item.key)).toEqual(['task:1']);
    expect(state.observations[1].results[0].risks).toEqual([{ id: 2, missing: 60 }]);
    expect(state.observations[2].results[0].option).toBe(1);
    expect(JSON.stringify(state)).not.toMatch(/私密约会|隐藏的描述|未交付|private.example/);
    saveDayChange({ date: day, value: change });
    const restored = readDayChange(day, now).value;
    const result = adjustedPlan(calendar, now, now, null, restored);
    expect(result.days[0].blocks.map(({ key, minutes }) => [key, minutes])).toEqual([
      ['task:1', 30], ['task:1', 30], ['task:2', 30],
    ]);
    expect(result.projects.find((p) => p.id === 3).remaining).toBe(60);
    expect(JSON.stringify(calendar)).toBe(original);
    const changed = { ...calendar, tasks: [task, { ...side, defer_until: day + 'T17:00:00' }] };
    const replanned = adjustedPlan(changed, now, now, null, restored);
    expect(replanned.change?.agent).toBeUndefined();
    expect(replanned.change.away).toEqual(change.away);
  });

  it('can compare alternatives and deliberately reserve time without changing the template', async () => {
    const turn = sequence({ action: 'simulate', routes: [
      { steps: [step(1, 60)] },
      { steps: [step(2, 15), step(1, 60)], avoid: [['09:00', '10:15']] },
    ] }, { ...choose, option: 2 });
    const { change } = await run(turn);
    const result = adjustedPlan(calendar, now, now, null, change);
    expect(result.days[0].blocks[0].start).toBe(+new Date(day + 'T10:15:00'));
    expect(result.days[0].blocks[0].key).toBe('task:2');
    expect(result.days[7].openWindows[0][0]).toBe(+new Date('2026-12-23T09:00:00'));
  });

  it('keeps a time constraint derived from the instruction when progress invalidates the model route', async () => {
    const turn = sequence({ action: 'simulate', routes: [
      { steps: [step(1, 60)], avoid: [['10:30', '11:30']] },
    ] }, choose);
    const { change } = await run(turn, { instruction: '十点半要出门，一个小时以后回来' });
    const updated = { ...calendar, tasks: [side] };
    const fallback = adjustedPlan(updated, now, now, null, change);
    expect(fallback.change.agent).toBeUndefined();
    expect(fallback.days[0].openWindows).toContainEqual([
      +new Date(day + 'T11:30:00'), +new Date(day + 'T12:00:00'),
    ]);
    const again = sequence({ action: 'keep' });
    await run(again, { input: updated, change });
    expect(again.mock.calls[0][0].previousRoute).toMatchObject([{ key: 'task:1', stillAvailable: false }]);
  });

  it.each([[step(55, 30)], [step(3, 30)], [step(1, 50)], [step(1, 90)], [step(1, 15), step(1, 15)]])(
    'rejects invalid steps and invented decisions', async (...steps) => {
      await expect(run(sequence(simulate(...steps), choose))).rejects.toThrow('已保留原安排');
    });

  it('stops at four turns, and cancellation prevents further inference', async () => {
    const turn = vi.fn(async () => ({ action: 'inspect', projectId: 2 }));
    await expect(run(turn)).rejects.toThrow();
    expect(turn).toHaveBeenCalledTimes(4);
    const controller = new AbortController();
    const slow = vi.fn(async () => { controller.abort(); return simulate(step(1, 60)); });
    await expect(run(slow, { signal: controller.signal })).rejects.toThrow('取消');
    expect(slow).toHaveBeenCalledTimes(1);
  });

  it('keeps explicit work and rest decisions and cannot silently activate a holiday', async () => {
    const turn = vi.fn();
    const off = { ...calendar, tasks: [side], daily_preferences: [{ day_of_week: 3, is_workday: false }] };
    await expect(run(turn, { input: off })).rejects.toThrow();
    await expect(run(turn, { change: { pause: 'stop' } })).rejects.toThrow();
    await expect(run(turn, { choice: { tasks: [] } })).rejects.toThrow();
    await expect(run(turn, { settings: { enabled: false } })).rejects.toThrow();
    expect(turn).not.toHaveBeenCalled();
    const result = await run(sequence(simulate(step(2, 30)), choose), { input: off, intention: { type: 'single' } });
    expect(result.change.one.key).toBe('task:2');
    expect(adjustedPlan(off, now, now, null, result.change).days[0].planned).toBe(30);
  });

  it('lets the agent trial a single requested step after work without filling the evening', async () => {
    const late = new Date(day + 'T19:00:00');
    const turn = sequence(simulate(step(2, 30)), choose);
    const input = { ...calendar, tasks: [side] };
    const { change } = await run(turn, { input, now: late, intention: { type: 'single' } });
    expect(turn).toHaveBeenCalledTimes(2);
    expect(change.one).toMatchObject({ key: 'task:2', minutes: 30, from: +late });
    expect(adjustedPlan(input, late, late, null, change).days[0].planned).toBe(30);
  });

  it('uses only explicit outcomes for recent patterns and supports disabling personal history', () => {
    saveAgentSettings(settings);
    recordAgentFeedback('defer', now);
    const records = ['completed', 'pending', 'canceled'].map((status) => ({ status, source_type: 'task',
      start_time: '2026-12-14T10:00:00', end_time: '2026-12-14T11:00:00' }));
    const stats = recentPatterns([...records, { ...records[0], work_log: { completion: 'segment' } }], now);
    expect(stats.completedByPlannedPeriod.morning).toBe(1);
    expect(stats.stillPending).toBe(1);
    expect(stats.recentChoices).toEqual({ defer_am: 1 });
    saveAgentSettings({ ...settings, recall: false });
    expect(recentPatterns([], now).recentChoices).toEqual({});
    expect(['a', 'a', 'b', 'c', 'd', 'e'].map((value) => reserveAutomaticRun(day, value))).toEqual(
      [true, false, true, true, true, false]);
    expect(reserveAutomaticRun('2026-12-17', 'e')).toBe(true);
  });
});
