import { describe, expect, it } from 'vitest';
import { buildRollingPlan } from './rollingPlan';
import { dayRoutes, describeRoute } from './dayRoutes';

const date = '2026-12-23';
const at = (clock) => new Date(date + 'T' + clock);
const now = at('09:00');
const project = {
  kind: 'task', id: 1, title: '选图', project_id: 1, project_name: '作品集',
  end_date: '2026-12-25', estimated_hours: 6,
};
const extra = { ...project, project_name: '上线准备', project_id: 2, id: 2, title: '确认文案', estimated_hours: 0.5 };
const meeting = { status: 'pending', source_type: 'custom', start_time: at('14:00'), end_time: at('15:00') };
const input = { tasks: [project, extra], daily_preferences: [], events: [meeting] };
const follow = (data, route, time = now) => buildRollingPlan(data, time, time, null, route);
const compare = (data) => dayRoutes(data, buildRollingPlan(data, now));

describe('daily routes', () => {
  it('offers two destinations and a joint route, with the same forecast before and after following', () => {
    const options = compare(input);
    expect(options.map((option) => option.route.ids)).toEqual([[1, 2], [1], [2]]);
    expect(options[0]).toMatchObject({ recommended: true, minutes: 360, from: '09:00', to: '18:00' });
    expect(options[1].stops[0].finish).toBe('预计今天 18:00 完成');
    expect(options[1].impact.text).toMatch(/上线准备.*推迟到明天/);
    expect(options[2].stops[0].finish).toBe('预计今天 09:30 完成');
    for (const option of options) {
      const plan = follow(input, option.route);
      expect(describeRoute(plan, option.route).signature).toBe(option.signature);
      expect(plan.days[0].blocks.every((block) => block.end <= +at('14:00') || block.start >= +at('15:00'))).toBe(true);
      expect(plan.days[0].planned).toBeLessThanOrEqual(plan.days[0].available);
      expect(dayRoutes(input, plan).find((item) => item.active).route).toEqual(option.route);
    }
    expect(input.events).toEqual([meeting]);
  });

  it('recalculates around new meetings, remaining work, deferrals and newly available steps toward a goal', () => {
    const route = { kind: 'goal', ids: [1] };
    const original = follow(input, route);
    const data = { ...input, tasks: [{ ...project, remaining_minutes: 45, defer_until: at('10:30') }, extra],
      events: [...input.events, { ...meeting, start_time: at('10:00'), end_time: at('11:00') }] };
    const changed = follow(data, route);
    expect(original.projects[0].finish).toBe(+at('18:00'));
    expect(changed.days[0].blocks).toMatchObject([{ key: 'task:1', start: +at('11:00'), end: +at('11:45') }]);
    expect(changed.projects[0].finish).toBe(+at('11:45'));
    const next = { ...project, id: 3, title: '交付', estimated_hours: 1 };
    expect(follow({ ...data, tasks: [next, extra] }, route).days[0].blocks).toMatchObject([{ key: 'task:3' }]);
    expect(follow({ ...data, tasks: [extra] }, route).days[0].blocks).toEqual([]);
  });

  it('shows a real phase deliverable, scopes incomplete projects, and avoids claiming a blocked phase', () => {
    const stage = { ...project, phase_id: 5, phase_order: 1, phase_title: '首页', phase_deliverable: '首页初稿',
      estimated_hours: 1, project_has_outline: true };
    const details = { ...input, tasks: [stage] };
    const [only] = compare(details);
    expect(compare(details)).toHaveLength(1);
    expect(only.title).toBe('完成「首页」');
    expect(only.stops[0]).toMatchObject({ outcome: '首页初稿', target: '首页', end: +at('10:00') });
    const withTwoSteps = compare({ ...details, tasks: [stage, { ...stage, id: 2, title: '整理首屏版式' }] });
    expect(withTwoSteps.length).toBeGreaterThan(1);
    expect(withTwoSteps[0].stops[0].outcome).toBe('首页初稿');
    expect(withTwoSteps[0].to).toBe('11:00');
    const blocked = { ...stage, id: 5, blocking_tasks: ['选图'] };
    const pending = compare({ ...details, tasks: [stage, blocked] })[0];
    expect(pending.stops[0]).toMatchObject({ outcome: null, end: null });
    expect(pending.title).not.toMatch(/完成/);
    expect(compare({ ...details, tasks: [blocked] })).toEqual([]);
  });

  it('can stop after one phase and projects the remaining phases without inventing tasks', () => {
    const a = { ...project, estimated_hours: 1, phase_id: 4, phase_title: '初稿', phase_order: 1 };
    const b = { ...project, id: 2, estimated_hours: 3, phase_id: 5, phase_title: '定稿', phase_order: 2 };
    const data = { ...input, tasks: [b, a] };
    const stop = compare(data).find((choice) => choice.route.phaseId === 4);
    expect(stop.title).toBe('完成「初稿」');
    const plan = follow(data, stop.route);
    expect(plan.days[0].blocks.map(({ key }) => key)).toEqual(['task:1']);
    expect(plan.projects[0].finish).toBeGreaterThan(+at('18:00'));
    expect(follow({ ...data, tasks: [b] }, stop.route).days[0].planned).toBe(0);
  });

  it('reports the milestone actually reached when the next phase is only partially started', () => {
    const tasks = [
      { ...project, phase_id: 7, phase_title: '设计', phase_deliverable: '可评审的线框图', phase_order: 1, estimated_hours: 1 },
      { ...project, id: 2, phase_id: 8, phase_title: '开发', phase_deliverable: '测试版本', phase_order: 2, estimated_hours: 10 },
    ];
    const plan = follow({ ...input, tasks }, { kind: 'goal', ids: [1] });
    const summary = describeRoute(plan, plan.route);
    expect(summary.stops[0]).toMatchObject({ phase: '开发', outcome: '可评审的线框图' });
    expect(summary.title).not.toMatch(/今天完成/);
  });

  it('protects a deadline in its recommendation and shows the cost of going somewhere else', () => {
    const urgent = { ...project, end_date: date };
    const options = compare({ ...input, tasks: [urgent, extra] });
    expect(options[0].route.ids).toEqual([1]);
    expect(options[0].deficit).toBe(0);
    expect(options.find((option) => option.route.ids[0] === 2).impact).toMatchObject({ warning: true });
    expect(options.find((option) => option.route.kind === 'pair').impact.text).toMatch(/作品集.*截止前还差 30 分钟/);
  });

  it('respects rest, future starts, reservations and lack of alternatives', () => {
    expect(compare({ ...input, daily_preferences: [{ day_of_week: 3, is_workday: false }] })).toEqual([]);
    expect(compare({ ...input, tasks: [{ ...project, start_date: '2026-12-25' }] })).toEqual([]);
    const fixed = { source_type: 'task', status: 'pending', source_id: 1, start_time: now, end_time: at('11:00') };
    const data = { ...input, events: [fixed] };
    const chosen = follow(data, { kind: 'goal', ids: [2] });
    expect(chosen.days[0].blocks).toMatchObject([{ key: 'task:2', start: +at('11:00') }]);
    expect(chosen.projects[0].booked).toBe(120);
    expect(compare({ ...input, tasks: [extra] })).toHaveLength(1);
  });

  it('allows a destination beyond the first two projects without returning a long menu of routes', () => {
    const later = { ...extra, project_id: 3, id: 3, project_name: '新产品' };
    const data = { ...input, tasks: [...input.tasks, later] };
    const options = dayRoutes(data, buildRollingPlan(data, now), 3);
    expect(options).toHaveLength(3);
    expect(options.find((option) => option.preferred).route.ids).toEqual([3]);
  });
});
