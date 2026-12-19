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
