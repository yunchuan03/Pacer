import { isSameDay, startOfDay } from 'date-fns';
import {
  getEventDurationMs, getPeriodLabel, getValidDate, isCompletedEvent, sortEventsByTime,
} from './scheduleEventUtils';
import { findConflict, findOpenSlot } from './scheduleSlots';

export function buildDayAgenda(events, date, now = new Date(), preference) {
  const sorted = sortEventsByTime(events.filter((event) => event.status !== 'canceled' || !['task', 'subtask'].includes(event.source_type)));
  const planned = sorted.filter((event) => event.status !== 'canceled');
  const open = planned.filter((event) => !isCompletedEvent(event));
  const issues = new Map();
  const today = isSameDay(date, now);
  const past = startOfDay(date) < startOfDay(now);
  let current = null;
  let upcoming = null;
  let missed = null;

  for (const event of open) {
    const start = getValidDate(event.start_time);
    const end = getValidDate(event.end_time);
    const pending = ['pending', 'in_progress'].includes(event.status);
    const overdue = pending && end && end <= now;
    const conflict = findConflict(planned, start, end, event.id);
    if (pending) {
      if (overdue) missed ??= event;
      else if (today && start && start <= now) current ??= event;
      else upcoming ??= event;
    }
    if (overdue || conflict) {
      const slot = pending && !past ? findOpenSlot({
        date, events: planned, minutes: getEventDurationMs(event) / 60_000,
        preference, now, exceptId: event.id, after: start,
      }) : null;
      issues.set(event.id, { overdue, conflict, slot });
    }
  }
  const focus = current || upcoming || missed;
  const focusLabel = current ? '当前时段'
    : upcoming ? '下一件待办'
    : missed ? '已过计划时间' : '';
  return {
    focus, focusLabel, issues, open,
    completed: planned.filter((event) => isCompletedEvent(event) && event.work_log?.completion !== 'segment'),
    planned, sorted, today, past,
  };
}

export function filterDayAgenda(agenda, filter) {
  const filtered = filter === 'issues' ? agenda.sorted.filter((event) => agenda.issues.has(event.id))
    : filter === 'open' ? agenda.open
    : filter === 'completed' ? agenda.completed
    : agenda.sorted;
  const grouped = { 上午: [], 下午: [], 晚上: [], 待安排: [] };
  for (const event of filtered) grouped[getPeriodLabel(event)].push(event);
  return grouped;
}
