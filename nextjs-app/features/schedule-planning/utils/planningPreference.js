import { addDays, startOfDay } from 'date-fns';
import { getCurrentUserId } from '@/services/userSession';

// Save the destination, not a generated timeline. Keep older manual plans readable.
const key = () => 'schedule:today-tasks:u' + getCurrentUserId();

function validRoute(route) {
  const ids = route?.ids;
  if (!Array.isArray(ids) || !ids.length || !ids.every((id) => Number.isSafeInteger(id) && id > 0)) return false;
  if (route.kind === 'pace') return true;
  if (route.kind === 'pair') return ids.length === 2 && ids[0] !== ids[1];
  return route.kind === 'goal' && ids.length === 1 &&
    (route.phaseId == null || (Number.isSafeInteger(route.phaseId) && route.phaseId > 0));
}

export function readDayChoice(date) {
  try {
    const saved = JSON.parse(window.localStorage.getItem(key()));
    if (saved?.date !== date) return {};
    if (validRoute(saved.route)) return { route: saved.route };
    if (Array.isArray(saved.tasks) && saved.tasks.every((item) =>
      /^(task|subtask):\d+$/.test(item?.key) && Number.isInteger(item.minutes) && item.minutes > 0)) return { tasks: saved.tasks };
  } catch {
    // Use the automatic proposal when local storage is unavailable.
  }
  return {};
}

export function saveDayChoice(date, choice) {
  try {
    if (!choice.tasks && !choice.route) window.localStorage.removeItem(key());
    else window.localStorage.setItem(key(), JSON.stringify({ date, ...choice }));
  } catch {
    // The active view keeps its selection in memory.
  }
}

const changeKey = () => 'schedule:day-change:u' + getCurrentUserId();

// Keep a single undo point separate from the user's saved destination.
export function readDayChange(date, now) {
  try {
    const record = JSON.parse(window.localStorage.getItem(changeKey()));
    if (record?.date !== date) return {};
    const start = +startOfDay(now);
    const end = +addDays(start, 1);
    const interval = (pair) => Array.isArray(pair) && pair.length === 2 && pair.every(Number.isSafeInteger)
      && pair[0] >= start && pair[0] < pair[1] && pair[1] <= end;
    const valid = (value) => !value || (typeof value === 'object' && !Array.isArray(value)
      && (!value.agent || (Array.isArray(value.agent.steps) && value.agent.steps.length > 0 && value.agent.steps.length <= 12
        && value.agent.steps.every((step) => /^(task|subtask):\d+$/.test(step?.key)
          && Number.isInteger(step.minutes) && step.minutes >= 15 && step.minutes <= 1440)
        && Array.isArray(value.agent.away) && value.agent.away.length <= 4 && value.agent.away.every(interval)
        && typeof value.agent.reason === 'string' && value.agent.reason.length <= 48))
      && (!value.pause || ['pause', 'stop'].includes(value.pause))
      && (!value.window || interval(value.window))
      && (!value.away || (Array.isArray(value.away) && value.away.every(interval)))
      && (!value.one || (/^(task|subtask):\d+$/.test(value.one.key)
        && Number.isInteger(value.one.minutes) && value.one.minutes >= 15 && value.one.minutes <= 30
        && interval([value.one.from, value.one.to]) && value.one.to - value.one.from === value.one.minutes * 60000))
      && (!value.goal || Number.isSafeInteger(value.goal)) && (!value.priority || Number.isSafeInteger(value.priority)));
    if (valid(record.value) && valid(record.previous)) return record;
  } catch {
    // A corrupt record must not prevent opening today's agenda.
  }
  return {};
}

export function saveDayChange(record) {
  try {
    if (record.value || record.previous) window.localStorage.setItem(changeKey(), JSON.stringify(record));
    else window.localStorage.removeItem(changeKey());
  } catch {
    // The current view still supports undo in memory.
  }
}
