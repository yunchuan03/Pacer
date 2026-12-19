import { describe, expect, it } from 'vitest';
import { buildDayAgenda, filterDayAgenda } from './dayAgenda';
import { findOpenSlot, freeIntervals } from './scheduleSlots';

const at = (clock) => new Date('2026-12-16T' + clock + ':00');
const event = (id, from, to, status = 'pending') => ({
  id, status, title: '日程' + id, start_time: at(from), end_time: at(to),
});

describe('daily agenda', () => {
  it('does not count a recorded segment or released slot as a completed task', () => {
    const segment = { ...event(1, '09:00', '09:30', 'completed'), work_log: { completion: 'segment' } };
    const released = { ...event(2, '10:00', '10:30', 'canceled'), source_type: 'task' };
    const agenda = buildDayAgenda([segment, released], at('11:00'), at('11:00'));
    expect(agenda.completed).toHaveLength(0);
    expect(agenda.open).toHaveLength(0);
    expect(agenda.sorted).toEqual([segment]);
  });
  it('prioritizes current and upcoming events regardless of historical timestamps', () => {
    const now = at('10:10');
    const missed = event(1, '09:00', '09:30');
    const current = event(2, '10:00', '10:30');
    const paused = { ...event(3, '09:30', '10:00'), actual_start_time: at('09:33') };
    const next = event(4, '11:00', '11:30');
    const running = event(5, '16:00', '16:30', 'in_progress');
    const rest = [missed, event(6, '08:00', '09:00', 'canceled'), event(7, '09:30', '09:45', 'completed')];
    const agenda = (...others) => buildDayAgenda([...rest, ...others], now, now);
    expect(agenda(next, current, running, paused).focus).toBe(current);
    expect(agenda(paused, next, current).focus).toBe(current);
    expect(agenda(next, paused).focus).toBe(next);
    expect(agenda(next).focus).toBe(next);
    expect(agenda().focusLabel).toBe('已过计划时间');
    expect(agenda().planned).toHaveLength(2);
    expect(agenda().open).toEqual([missed]);
    expect(filterDayAgenda(agenda(next), 'completed').上午.map((entry) => entry.id)).toEqual([7]);
  });

  it('reports both sides of overlaps, excludes canceled items and uses exact boundaries', () => {
    const overlapping = [event(1, '10:00', '10:45'), event(2, '10:30', '11:00')];
    const agenda = buildDayAgenda([
      ...overlapping, event(3, '11:00', '11:15'), event(4, '11:15', '11:30', 'canceled'),
    ], at('09:00'), at('09:00'));
    expect(filterDayAgenda(agenda, 'issues').上午).toEqual(overlapping);
    expect(agenda.issues.get(1).slot).toEqual({ start: at('11:15'), end: at('12:00') });
    expect(agenda.issues.get(2).conflict).toBe(overlapping[0]);
  });

  it('uses the earliest usable gap after now, respecting breaks and cross-period events', () => {
    const options = {
      date: at('00:00'), now: at('10:06'), minutes: 30,
      events: [event(1, '10:50', '14:30'), event(2, '17:30', '19:30')],
      preference: { break_slots: [{ start_time: '14:30', end_time: '15:00' }] },
    };
    expect(findOpenSlot(options)).toEqual({ start: at('10:10'), end: at('10:40') });
    expect(findOpenSlot({ ...options, period: '下午' }).start).toEqual(at('15:00'));
    expect(findOpenSlot({ ...options, period: '晚上' }).start).toEqual(at('19:30'));
    expect(findOpenSlot({ ...options, period: '上午', minutes: 45 })).toBeNull();
    expect(findOpenSlot({ ...options, now: at('23:55') })).toBeNull();
  });

  it('merges duplicate templates and handles nested busy intervals without double booking', () => {
    expect(freeIntervals([[8, 16], [2, 10], [15, 17]], [[1, 4], [5, 10], [6, 7], [14, 20]]))
      .toEqual([[4, 5], [10, 14]]);
  });
});
