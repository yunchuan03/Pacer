import { afterEach, describe, expect, it } from 'vitest';
import { format } from 'date-fns';
import { adjustedPlan, changeForToday, changeLabel, deadlineChoice, readIntention } from './dayChange';
import { readDayChange, saveDayChange } from './planningPreference';
import { worsensDeadline } from './rollingPlan';
import { voluntaryStep } from './nextStep';

const day = '2026-05-01';
const time = (value) => new Date(day + 'T' + value + ':00');
const now = time('09:00');
const task = { id: 1, project_id: 3, project_name: '毕业论文', title: '检查论据', kind: 'task', estimated_hours: 1 };
const second = { ...task, id: 2, project_id: 4, project_name: '排版', title: '选字体', estimated_hours: 0.25 };
const input = { events: [], daily_preferences: [], tasks: [task, second] };
const off = { ...input, daily_preferences: [{ day_of_week: 5, is_workday: false, max_daily_hours: 0 }] };
const apply = (request, source = input, current = null) => changeForToday(source, now, null, current, request);
const plan = (change, source = input, instant = now) => adjustedPlan(source, instant, instant, null, change);
const calendar = (change, source = input, instant = now) => plan(change, source, instant).days[0];
const hour = (timestamp) => format(timestamp, 'HH:mm');

afterEach(() => window.localStorage.clear());

describe('a temporary change to today', () => {
  it.each([
    ['我现在只有半小时', { type: 'minutes', minutes: 30 }],
    ['今天就这样吧', { type: 'stop' }],
    ['今天有点累', { type: 'light' }],
    ['下午临时有事', { type: 'away', period: '下午' }],
    ['我想先停一下', { type: 'pause' }],
    ['今天想全力搞论文', { type: 'goal', id: 3 }],
    ['周末突然想干点活', { type: 'single' }],
    ['下午 2:30 到 4:00 没空', { type: 'away', start: '14:30', end: '16:00' }],
    ['明天收工', null], ['今天不想搞论文', null],
  ])('understands %s without a model', (phrase, request) => {
    expect(readIntention(phrase, [{ id: 3, name: task.project_name }])).toEqual(request);
  });

  it('never treats passing time as completion and does not slide a half-hour offer forward', () => {
    const source = { ...input, tasks: [task] };
    const change = apply({ type: 'minutes', minutes: 30 }, source);
    const result = plan(change, source);
    expect(result.days[0].planned).toBe(30);
    expect(result.forecasts.get('task:1').remaining).toBe(60);
    expect(result.days.slice(1).flatMap((item) => item.blocks).reduce((sum, block) => sum + block.minutes, 0)).toBe(30);
    const later = plan(change, source, time('09:15'));
    expect(hour(later.days[0].blocks[0].end)).toBe('09:30');
    const after = plan(change, source, time('09:31'));
    expect(after.days[0].planned).toBe(0);
    expect(after.forecasts.get('task:1').remaining).toBe(60);
    expect(after.days[1].planned).toBe(60);
  });

  it('accepts a 15-minute gap between normal five-minute grid points', () => {
    const instant = time('09:03');
    const change = changeForToday(input, instant, null, null, { type: 'minutes', minutes: 15 });
    const [block] = calendar(change, input, instant).blocks;
    expect([hour(block.start), hour(block.end)]).toEqual(['09:03', '09:18']);
  });

  it('leaves only the named period free, preserving the evening, commitments and future preferences', () => {
    const source = {
      ...input, tasks: [{ ...task, estimated_hours: 9 }], daily_preferences: [{ day_of_week: 5, max_daily_hours: 12,
        work_slots: [{ start_time: '09:00', end_time: '20:00' }] }],
      events: [{ status: 'pending', source_type: 'custom', start_time: time('10:00'), end_time: time('11:00') }],
    };
    const original = JSON.stringify(source);
    const change = apply({ type: 'away', period: '下午' }, source);
    expect(changeLabel(change)).toBe('下午不再加任务');
    expect(calendar(change, source).openWindows.map((gap) => gap.map(hour))).toEqual([
      ['09:00', '10:00'], ['11:00', '12:00'], ['18:00', '20:00'],
    ]);
    const paused = apply({ type: 'pause' }, source, change);
    expect(calendar(paused, source).available).toBe(0);
    expect(apply({ type: 'resume' }, source, paused)).toEqual(change);
    expect(plan(change, source).days[7].available).toBe(660);
    expect(JSON.stringify(source)).toBe(original);
  });

  it('keeps a one-off window inside today and out of breaks, reservations, and recurring habits', () => {
    const source = {
      ...input,
      daily_preferences: [{ day_of_week: 5, max_daily_hours: 1, break_slots: [{ start_time: '11:30', end_time: '12:30' }] }],
      events: [{ source_type: 'custom', status: 'pending', start_time: time('10:30'), end_time: time('11:00') }],
      habits: [{ repeat_days: ['Fri'], start_time: '11:00', end_time: '11:20' }],
    };
    const change = apply({ type: 'window', start: '10:00', end: '14:00' }, source);
    expect(calendar(change, source).openWindows.map((gap) => gap.map(hour))).toEqual([['10:00', '10:30'], ['12:30', '14:00']]);
    expect(calendar(change, source).available).toBe(60);
    expect(() => apply({ type: 'window', start: '08:00', end: '08:30' })).toThrow();
  });

  it('pins a single eligible task on a day off across reload and never substitutes another after completion', () => {
    const source = { ...off, tasks: [{ ...second, defer_until: time('17:00') },
      { ...second, id: 5, blocking_tasks: ['联系印厂'] }, { ...second, id: 7, start_date: '2026-05-02' }, task] };
    const change = apply({ type: 'single' }, source);
    expect(change.one).toMatchObject({ key: 'task:1', minutes: 30 });
    expect(calendar(change, source).blocks).toHaveLength(1);
    saveDayChange({ date: day, value: change, previous: { pause: 'stop' } });
    const saved = readDayChange(day, now);
    expect(saved.previous.pause).toBe('stop');
    expect(calendar(saved.value, { ...source, tasks: [second] }).blocks).toEqual([]);
    expect(readDayChange('2026-05-02', new Date('2026-05-02T09:00:00'))).toEqual({});
    expect(plan(change, source).days[7].rest).toBe(true);
    expect(calendar(null, source).rest).toBe(true);
  });

  it('can start after reaching the usual budget without counting spare time as weekly capacity', () => {
    const source = { ...input, daily_preferences: [{ day_of_week: 5, is_workday: true, max_daily_hours: 1 }],
      events: [{ source_type: 'task', source_id: 90, start_time: time('10:00'), end_time: time('11:00'), status: 'pending' }] };
    const initial = plan(null, source);
    expect(initial.days[0].available).toBe(0);
    const { one } = voluntaryStep(initial);
    expect(one).toMatchObject({ key: 'task:2', minutes: 15, from: +now });
    const change = apply({ type: 'single', offer: one }, source);
    expect(calendar(change, source).planned).toBe(15);
    expect(plan(change, source).days[7].available).toBe(60);
    expect(calendar(null, source).available).toBe(0);
  });

  it('keeps a chosen route and avoids breaks, time away and tiny remainders outside work hours', () => {
    const late = time('19:00');
    const source = { ...input, tasks: [{ ...task, remaining_minutes: 35 }, second],
      daily_preferences: [{ day_of_week: 5, break_slots: [{ start_time: '19:00', end_time: '19:15' }] }] };
    const choice = { route: { kind: 'goal', ids: [3] } };
    const away = { away: [[+time('19:15'), +time('19:25')]] };
    const { one } = voluntaryStep(adjustedPlan(source, late, late, choice, away));
    expect(one).toMatchObject({ key: 'task:1', minutes: 20, from: +time('19:25'), to: +time('19:45') });
    const change = changeForToday(source, late, choice, away, { type: 'single', offer: one });
    expect(adjustedPlan(source, late, late, choice, change).days[0].blocks[0].minutes).toBe(20);
    expect(voluntaryStep(plan(null, input, time('23:46')))).toBeNull();
    expect(voluntaryStep(plan({ pause: 'stop' }, input, late))).toBeNull();
  });

  it('rejects an obsolete offer instead of inserting another task or moving it into a later gap', () => {
    const request = { type: 'single', offer: voluntaryStep(plan(null, off)).one };
    expect(() => apply(request, { ...off, tasks: [task] })).toThrow(/空档已变化/);
    expect(() => apply(request, { ...off, events: [
      { status: 'pending', start_time: time('09:05'), end_time: time('09:30') },
    ] })).toThrow(/空档已变化/);
    expect(() => changeForToday(off, time('09:10'), null, null, request)).toThrow(/空档已变化/);
  });

  it('offers a short finish when tired and keeps an explicit project choice when time changes', () => {
    const light = apply({ type: 'light' });
    expect(calendar(light).blocks.map((block) => block.key)).toEqual(['task:2']);
    const goal = apply({ type: 'goal', id: 3 });
    const scoped = apply({ type: 'minutes', minutes: 30 }, input, goal);
    expect(calendar(scoped).blocks.map((block) => block.key)).toEqual(['task:1']);
    expect(() => apply({ type: 'goal', id: 100 })).toThrow();
    expect(() => apply({ type: 'single' }, { ...off, tasks: [] })).toThrow();
  });

  it('does not ask about an unavoidable deadline or allow a lower priority to displace a viable deadline', () => {
    const limited = { ...input, daily_preferences: [{ day_of_week: 5, max_daily_hours: 1 }],
      tasks: [{ ...task, end_date: day }, second] };
    const base = plan(null, limited);
    expect(deadlineChoice(base)).toBeNull();
    expect(worsensDeadline(base, plan({ priority: 4 }, limited))).toBe(true);
    expect(plan({ priority: 4, ai: true }, limited).days[0].blocks[0].task.id).toBe(1);
    const impossible = { ...limited, tasks: [limited.tasks[0], { ...second, estimated_hours: 3, end_date: day }] };
    expect(deadlineChoice(plan(null, impossible))).toBeNull();
  });
});
