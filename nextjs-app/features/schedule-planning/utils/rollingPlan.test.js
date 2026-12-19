import { describe, expect, it } from 'vitest';
import { format } from 'date-fns';
import { buildRollingPlan } from './rollingPlan';
import { changeTodayTasks, finishTime, todayChoices } from './taskForecast';
import { findOpenSlot } from './scheduleSlots';
import { deferProposal, placementOptions, slotLabel } from './placementOptions';

const monday = '2026-12-14';
const makeTime = (time, date = monday) => new Date(date + 'T' + time);
const now = makeTime('09:00');
const task = {
  id: 1, kind: 'task', title: '写报告', project_id: 8, project_name: '报告', priority: 'medium',
  estimated_hours: 6, end_date: '2026-12-16',
};
const weekly = Array.from({ length: 7 }, (_, i) => ({
  day_of_week: i + 1, is_workday: i < 5, max_daily_hours: 6,
  work_slots: [{ start_time: '09:00', end_time: '12:00' }, { start_time: '14:00', end_time: '17:00' }],
  break_slots: [{ start_time: '12:00', end_time: '14:00' }],
}));
const plan = (extra = {}, at = now) => buildRollingPlan({
  tasks: [task], daily_preferences: weekly, events: [], ...extra,
}, at);
const loads = (result) => result.days.slice(0, 3).map((day) => day.planned);

describe('rolling workload', () => {
  it('offers a short start and the next full slot, respecting pauses, habits and rest days', () => {
    const friday = makeTime('16:35', '2026-12-18');
    const pending = { ...task, remaining_minutes: 60 };
    const input = { daily_preferences: weekly, events: [], tasks: [pending],
      habits: [{ id: 5, name: '早会', repeat_days: ['Mon'], start_time: '09:00', end_time: '09:20' }] };
    const find = () => placementOptions(input, { task, now: friday, date: friday }).map((slot) => slotLabel(slot, friday));
    expect(find()).toEqual(['今天 16:35–17:00', '12月21日 09:20–10:20']);
    pending.defer_until = '2026-12-21T15:00:00';
    expect(find()).toEqual(['12月21日 15:00–16:00']);
    pending.blocking_tasks = ['审批'];
    expect(find()).toEqual([]);
  });

  it('forecasts a flexible deferral with the same algorithm as a real replan', () => {
    const input = { daily_preferences: weekly, tasks: [{ ...task, remaining_minutes: 30 }], events: [] };
    const before = buildRollingPlan(input, now);
    const proposal = deferProposal(input, before, null, before.days[0].blocks[0], now);
    expect(+proposal.start).toBe(+makeTime('09:30'));
    expect(input.tasks[0].defer_until).toBeUndefined();
    input.tasks[0].defer_until = proposal.start;
    expect(buildRollingPlan(input, now).days[0].blocks[0].start).toBe(+proposal.start);
  });

  it('uses the chosen minutes only today and forecasts when the entire task will finish', () => {
    const input = { tasks: [task], daily_preferences: weekly, events: [] };
    const choose = (minutes) => buildRollingPlan(input, now, now, minutes ? [{ key: 'task:1', minutes }] : []);
    const automatic = buildRollingPlan(input, now);
    expect(loads(automatic)).toEqual([120, 120, 120]);
    expect(automatic.forecasts.get('task:1')).toMatchObject({
      today: [{ end: +makeTime('11:00') }], finish: +makeTime('11:00', '2026-12-16'), unplaced: 0,
    });
    expect(loads(choose(0))).toEqual([0, 180, 180]);
    expect(loads(choose(60))).toEqual([60, 150, 150]);
    expect(finishTime(choose(60).projects[0].finish, now)).toBe('12月16日 11:30');
    expect(loads(choose(360))).toEqual([360, 0, 0]);
    expect(finishTime(choose(360).forecasts.get('task:1').finish, now)).toBe('今天 17:00');
    expect(input.tasks[0].estimated_hours).toBe(6);
  });

  it('keeps task IDs distinct, excludes ineligible work and moves unchecked work to tomorrow', () => {
    const input = { daily_preferences: weekly, events: [], tasks: [
      task, { ...task, kind: 'subtask', title: '画图', estimated_hours: 0.5 },
      { ...task, project_id: 2, id: 2, start_date: '2026-12-15' },
      { ...task, project_id: 3, id: 3, blocking_tasks: ['前置'] },
      { ...task, project_id: 4, id: 4, defer_until: makeTime('17:00') },
    ] };
    const choose = (selection) => buildRollingPlan(input, now, now, selection);
    const rows = todayChoices(choose([{ key: 'task:1', minutes: 60 }]));
    expect(rows.map((row) => [row.key, row.checked])).toEqual([['task:1', true], ['subtask:1', false]]);
    const both = choose(changeTodayTasks(rows, 'subtask:1', 30));
    expect(both.days[0].blocks.map((block) => block.key)).toEqual(['task:1', 'subtask:1']);
    expect(both.forecasts.get('subtask:1').finish).toBe(+makeTime('10:30'));
    const onlySubtask = choose(changeTodayTasks(todayChoices(both), 'task:1', 0));
    expect(onlySubtask.days[0].planned).toBe(30);
    expect(onlySubtask.forecasts.get('task:1').today).toEqual([]);
    expect(onlySubtask.forecasts.get('subtask:1').finish).toBe(+makeTime('09:30'));
    expect(onlySubtask.forecasts.get('task:3').finish).toBeNull();
    expect(onlySubtask.projects.find(({ id }) => id === 3).finish).toBeNull();
  });

  it('counts fixed minutes once, works around appointments and leaves unknown finish dates blank', () => {
    const input = { tasks: [task], daily_preferences: weekly, events: [
      { source_type: 'task', source_id: 1, status: 'pending', start_time: now, end_time: makeTime('10:00') },
      { source_type: 'custom', status: 'pending', start_time: makeTime('10:00'), end_time: makeTime('11:00') },
    ] };
    const result = buildRollingPlan(input, now, now, [{ key: 'task:1', minutes: 120 }]);
    expect(result.days[0]).toMatchObject({ fixed: 60, planned: 60, blocks: [{ start: +makeTime('11:00') }] });
    expect(todayChoices(result)[0]).toMatchObject({ checked: true, fixed: true, assigned: 60, target: 120 });
    expect(result.projects[0].finish).toBe(+makeTime('11:00', '2026-12-16'));
    const partial = plan({ tasks: [{ ...task, estimated_hours: 1000 }] });
    expect(partial.forecasts.get('task:1').today).not.toHaveLength(0);
    expect(partial.forecasts.get('task:1').finish).toBeNull();
    expect(partial.projects[0].finish).toBeNull();
  });

  it('keeps a usable final piece after a revision without exceeding the selected time', () => {
    const input = { tasks: [{ ...task, remaining_minutes: 50 }], daily_preferences: weekly, events: [] };
    const result = buildRollingPlan(input, now, now, [{ key: 'task:1', minutes: 45 }]);
    expect(loads(result)).toEqual([35, 15, 0]);
    expect(finishTime(result.forecasts.get('task:1').finish, now)).toBe('明天 09:15');
    expect(finishTime(+makeTime('10:00', '2027-01-01'), now)).toBe('2027年1月1日 10:00');
  });

  it('honors deferral and explicit remaining work', () => {
    const until = makeTime('15:15');
    const items = [{ ...task, remaining_minutes: 40, defer_until: until, end_date: monday },
      { ...task, id: 2, project_id: 2, estimated_hours: 10, end_date: '2026-12-13' }];
    const result = buildRollingPlan({ tasks: items, daily_preferences: weekly, events: [] }, now);
    const blocks = result.days[0].blocks;
    expect(blocks.find((block) => block.task.id === 1)).toMatchObject({ start: +until, minutes: 40 });
    expect(result.projects.find((project) => project.id === 8)).toMatchObject({ remaining: 40, shortfall: 0 });
    expect(blocks[0].task.id).toBe(2);
    expect(result.days[0].planned).toBeLessThanOrEqual(360);
  });
  it('protects a later deadline with a narrow start window', () => {
    const tasks = [
      { ...task, estimated_hours: 5, end_date: '2026-12-15' },
      { ...task, id: 2, project_id: 9, start_date: '2026-12-15', estimated_hours: 12 },
    ];
    const result = buildRollingPlan({ tasks, daily_preferences: weekly, events: [] }, now);
    expect(result.protectedDeadline).toBe(true);
    expect(result.projects.map((item) => item.shortfall)).toEqual([0, 0]);
    expect(loads(result)).toEqual([300, 360, 360]);
  });

  it('keeps undated work actionable by default', () => {
    const input = { tasks: [{ ...task, end_date: null, estimated_hours: 1 }], daily_preferences: weekly, events: [] };
    expect(buildRollingPlan(input, now).days[0].planned).toBe(60);
  });

  it('keeps short work in one sitting and lets the user fit part of a long task into an available gap', () => {
    const result = plan({ tasks: [{ ...task, estimated_hours: 1 }],
      events: [{ start_time: makeTime('09:20'), end_time: makeTime('10:00'), status: 'pending' }] });
    expect(result.days.flatMap((day) => day.blocks)).toMatchObject([{ minutes: 60, start: +makeTime('10:00') }]);
    const slot = findOpenSlot({ date: now, now, workday: result.days[0], preference: weekly[0],
      minutes: 300, allowShorter: true, period: '上午' });
    expect(slot).toMatchObject({ start: makeTime('10:00'), end: makeTime('12:00'), shortMinutes: 120 });
  });
  it('works backwards from the inclusive deadline and redistributes an unavailable day without touching next week', () => {
    expect(loads(plan())).toEqual([120, 120, 120]);
    const days = structuredClone(weekly);
    days[1].date_overrides = { '2026-12-15': { start_time: '10:00', end_time: '18:00', max_daily_hours: 0 } };
    const result = plan({ daily_preferences: days });
    expect(loads(result)).toEqual([180, 0, 180]);
    expect(result.days[8].available).toBe(360);
    expect(result.days[5].planned).toBe(0);
    expect(result.projects[0].shortfall).toBe(0);
  });

  it('retains past logs without assuming elapsed time was progress', () => {
    const recorded = {
      status: 'completed', source_type: 'task', source_id: 1,
      start_time: makeTime('09:00'), end_time: makeTime('12:00'),
      work_log: { completion: 'segment', planned_seconds: 10800, elapsed_seconds: 1800 },
    };
    const result = plan({ tasks: [{ ...task, previous_seconds: 3600, end_date: monday }], events: [recorded] }, makeTime('09:30'));
    expect(result.projects[0]).toMatchObject({ spent: 90, remaining: 360, planned: 360 });
    expect(result.days[0].fixed).toBe(30);
    expect(result.days[0].blocks[0].start).toBe(+makeTime('09:30'));
    expect(result.days[0].blocks[0].end).toBe(+makeTime('12:00'));
  });

  it('uses flexible hours across former slot boundaries, keeping breaks, habits and meetings clear', () => {
    const days = structuredClone(weekly);
    days[0].flexible_window = { start_time: '10:00', end_time: '20:00' };
    const events = [{ start_time: makeTime('14:00'), end_time: makeTime('17:30'), status: 'pending' }];
    const habits = [{ id: 42, repeat_days: ['Mon'], start_time: '18:00', end_time: '18:30' }];
    const result = plan({ daily_preferences: days, tasks: [{ ...task, end_date: monday }], events, habits });
    expect(result.days[0].blocks.map(({ start, end }) => [format(start, 'HH:mm'), format(end, 'HH:mm')]))
      .toEqual([['10:00', '12:00'], ['17:30', '18:00'], ['18:30', '20:00']]);
    expect(result.projects[0].shortfall).toBe(120);
    expect(findOpenSlot({ date: now, preference: days[0], now: makeTime('19:40') })).toBeNull();
  });

  it('protects earlier deadlines, reports deficits and waits for prerequisites and project start dates', () => {
    const tasks = [
      { ...task, id: 2, project_id: 2, priority: 'urgent', start_date: '2026-12-15', estimated_hours: 12 },
      { ...task, id: 3, project_id: 3, blocking_tasks: ['前置任务'] },
      { ...task, end_date: monday, estimated_hours: 8 },
    ];
    const result = plan({ tasks });
    expect(result.days[0].blocks.every((item) => item.task.id === 1)).toBe(true);
    expect(result.projects[0]).toMatchObject({ shortfall: 120, remaining: 480 });
    expect(result.projects.find((item) => item.id === 2).shortfall).toBe(0);
    expect(result.projects.find((item) => item.id === 3)).toMatchObject({ blocked: 360, planned: 0 });
    expect(result.days.slice(1, 3).every((day) => day.planned === 360)).toBe(true);
  });

  it('keeps fixed work in place, ignores unfinished historical intervals and plans only the remainder after it', () => {
    const active = {
      status: 'in_progress', source_type: 'task', source_id: 1, start_time: now, end_time: makeTime('11:00'),
      work_log: { elapsed_seconds: 600, resumed_at: makeTime('09:10') },
    };
    const result = plan({ events: [active] }, makeTime('09:30'));
    expect(result.projects[0]).toMatchObject({ spent: 10, remaining: 360, booked: 90, planned: 270 });
    expect(result.days[0].fixed).toBe(100);
    expect(result.days.flatMap((day) => day.blocks).every((block) => block.start >= +makeTime('11:00'))).toBe(true);
    expect(result.days[1].planned).toBeGreaterThan(result.days[0].planned);
  });

  it('keeps overdue work visible and does not double count task and subtask IDs', () => {
    const result = plan({
      tasks: [{ ...task, kind: 'subtask', previous_seconds: 3600, estimated_hours: 1, end_date: '2026-12-13' }],
      events: [{ source_type: 'task', source_id: 1, status: 'completed', start_time: now, end_time: makeTime('10:30'),
        work_log: { completion: 'segment', elapsed_seconds: 1200 } }],
    });
    expect(result.projects[0]).toMatchObject({ spent: 60, remaining: 60, shortfall: 60 });
    expect(result.days.flatMap((day) => day.blocks)[0].task.kind).toBe('subtask');
  });

  it('does not lose an awkward final fragment or spend the same minutes twice', () => {
    const tasks = [0.83, 1.13, 0.33, 2.2, 0.75].map((estimated_hours, index) =>
      ({ ...task, estimated_hours, id: index + 1, order: index + 1 }));
    const result = plan({ tasks });
    const [project] = result.projects;
    expect(project.unplaced).toBe(0);
    expect(project.planned).toBe(project.remaining);
    for (const day of result.days) {
      expect(day.planned).toBeLessThanOrEqual(day.available);
      const blocks = [...day.blocks].sort((a, b) => a.start - b.start);
      for (const [index, block] of blocks.entries()) {
        expect(block.minutes).toBeGreaterThanOrEqual(15);
        if (index) expect(block.start).toBeGreaterThanOrEqual(blocks[index - 1].end);
      }
    }
  });
});
