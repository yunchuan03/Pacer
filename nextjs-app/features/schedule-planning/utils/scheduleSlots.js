import { addDays, format, isSameDay, startOfDay } from 'date-fns';
import { PERIOD_START_HOURS } from '../constants';
import { buildDateWithTime, getValidDate } from './scheduleEventUtils';

const MINUTE = 60_000;
const PERIOD_END = { 上午: 12, 下午: 18, 晚上: 24 };
const PERIOD_BOUNDARY = { 上午: 0, 下午: 12, 晚上: 18 };

export const roundUpToFiveMinutes = (date) => new Date(Math.ceil(+date / (5 * MINUTE)) * 5 * MINUTE);

export function preferenceForDate(weekly, date) {
  const override = weekly?.date_overrides?.[format(date, 'yyyy-MM-dd')];
  if (!weekly && !override) return weekly;
  const window = override || weekly.flexible_window;
  if (!window) return weekly;
  return {
    ...weekly, flexible_window: window, work_slots: [window],
    ...(override ? { is_workday: override.max_daily_hours > 0, max_daily_hours: override.max_daily_hours } : {}),
  };
}

// Half-open millisecond intervals. Merge templates before subtracting meetings and breaks.
export function freeIntervals(windows, busy) {
  const ordered = (ranges) => ranges.filter(([start, end]) => end > start).sort(([a], [b]) => a - b);
  const merged = [];
  for (const [start, end] of ordered(windows)) {
    const last = merged.at(-1);
    if (last && last[1] >= start) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  const occupied = ordered(busy);
  const free = [];
  for (const [start, end] of merged) {
    let cursor = start;
    for (const [from, to] of occupied) {
      if (from >= end) break;
      if (from > cursor) free.push([cursor, from]);
      cursor = Math.max(cursor, to);
      if (cursor >= end) break;
    }
    if (cursor < end) free.push([cursor, end]);
  }
  return free;
}

function occupiesTime(event, exceptId) {
  if (event.status === 'canceled' || (exceptId != null && event.id === exceptId)) return false;
  return event.status !== 'completed' || !['task', 'subtask'].includes(event.source_type);
}

export function findConflict(events, start, end, exceptId) {
  if (!start || !end) return null;
  return events.find((event) => {
    if (!occupiesTime(event, exceptId)) return false;
    const from = getValidDate(event.start_time);
    const to = getValidDate(event.end_time);
    return from && to && from < end && to > start;
  }) || null;
}

export const taskMinutes = (hours, remaining) => Math.max(15, Number(remaining) || Math.round((Number(hours) || 1) * 60));

// Manual placement can use evenings and non-workdays. Explicit periods stay within their bounds.
export function findOpenSlot({
  date, events = [], minutes = 30, period, preference, now = new Date(), after, exceptId, allowShorter = false, workday, respectWindows = false,
}) {
  const day = startOfDay(date);
  preference = preferenceForDate(preference, day);
  const atHour = (hour) => new Date(day).setHours(hour, 0, 0, 0);
  const asRange = (slot) => [
    +buildDateWithTime(day, slot.start_time), +buildDateWithTime(day, slot.end_time),
  ];
  const bounds = period
    ? [atHour(preference?.flexible_window || workday ? PERIOD_BOUNDARY[period] : PERIOD_START_HOURS[period]), atHour(PERIOD_END[period])]
    : [atHour(9), +addDays(day, 1)];
  const earliest = Math.max(isSameDay(now, date) ? +roundUpToFiveMinutes(now) : +day, +after || 0);
  const breaks = preference?.break_slots ?? [{ start_time: '12:00', end_time: '14:00' }];
  const busy = [
    ...breaks.map(asRange),
    ...events.filter((event) => occupiesTime(event, exceptId))
      .map((event) => [+new Date(event.start_time), +new Date(event.end_time)]),
  ];
  const windows = preference?.work_slots?.length && (!period || preference.flexible_window)
    ? preference.work_slots.map(asRange)
    : [bounds];
  const duration = minutes * MINUTE;
  const search = (ranges) => {
    let best = null;
    for (const [from, end] of freeIntervals(ranges, busy)) {
      const start = Math.ceil(Math.max(earliest, from) / MINUTE) * MINUTE;
      const available = Math.min(Math.floor((end - start) / MINUTE), workday?.available ?? Infinity);
      if (available >= minutes) return { start: new Date(start), end: new Date(start + duration) };
      if (allowShorter && available >= 15 && (!best || available > best.shortMinutes)) {
        best = { start: new Date(start), end: new Date(start + available * MINUTE), shortMinutes: available };
      }
    }
    return best;
  };
  if (workday || preference?.flexible_window || respectWindows) {
    if (preference?.is_workday === false || preference?.max_daily_hours === 0) return null;
    const ranges = workday?.openWindows ?? windows;
    return search(period ? ranges.map(([start, end]) => [Math.max(start, bounds[0]), Math.min(end, bounds[1])]) : ranges);
  }
  return search(windows) || (!period ? search([bounds]) : null);
}
