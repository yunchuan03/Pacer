import { format, subDays } from 'date-fns';
import { getPlanningInputs } from '@/services/scheduleApi';
import { getProjects } from '@/services/projectService';
import { getCurrentUserId } from '@/services/userSession';
import { readDayChange, saveDayChange } from './planningPreference';

const key = (name) => 'schedule:agent:' + name + ':u' + getCurrentUserId();
const read = (name) => {
  try { return JSON.parse(window.localStorage.getItem(key(name))); }
  catch { return null; }
};
function write(name, value) {
  try {
    if (value == null) window.localStorage.removeItem(key(name));
    else window.localStorage.setItem(key(name), JSON.stringify(value));
    return true;
  } catch { return false; }
}

export function readAgentSettings() {
  const saved = read('settings');
  return { enabled: saved?.enabled === true, recall: saved?.recall === true,
    preference: typeof saved?.preference === 'string' ? saved.preference.slice(0, 300) : '' };
}

export function saveAgentSettings(settings) {
  if (!write('settings', settings)) return false;
  if (!settings.enabled || !settings.recall) write('feedback', null);
  if (!settings.enabled) {
    const now = new Date();
    const record = readDayChange(format(now, 'yyyy-MM-dd'), now);
    if (record.value?.agent || record.previous?.agent) {
      const value = { ...record.value };
      delete value.agent;
      saveDayChange({ date: record.date, value: Object.keys(value).length ? value : null });
    }
  }
  window.dispatchEvent(new Event('schedule-agent-settings'));
  return true;
}

// Never persist raw instructions, task titles or model conversations. Only
// explicit user actions are feedback. Silence is not a successful session.
export function recordAgentFeedback(kind, now = new Date()) {
  if (!['pause', 'stop', 'single', 'light', 'defer', 'undo'].includes(kind)) return;
  const settings = readAgentSettings();
  if (!settings.enabled || !settings.recall) return;
  const rows = read('feedback');
  const date = format(now, 'yyyy-MM-dd');
  const recent = Array.isArray(rows) ? rows.filter((row) => row?.date >= format(subDays(now, 14), 'yyyy-MM-dd')) : [];
  write('feedback', [...recent.slice(-39), { date, hour: now.getHours(), kind }]);
}

export const dailyLimit = 4;

// Claim a meaningful revision before sending, including across remounts. If
// storage isn't available, automatic requests are disabled rather than repeated.
export function reserveAutomaticRun(date, revision) {
  const previous = read('usage');
  const today = previous?.date === date ? previous : { date, count: 0 };
  if (today.count >= dailyLimit || today.revision === revision) return false;
  return write('usage', { date, count: today.count + 1, revision });
}

export function rememberRevision(date, revision) {
  const previous = read('usage');
  write('usage', { date, count: previous?.date === date ? previous.count : 0, revision });
}

export function recentPatterns(events, now) {
  const today = format(now, 'yyyy-MM-dd');
  const since = format(subDays(now, 14), 'yyyy-MM-dd');
  const stats = { completedByPlannedPeriod: { morning: 0, afternoon: 0, evening: 0 }, stillPending: 0 };
  for (const event of events) {
    if (!['task', 'subtask'].includes(event.source_type)) continue;
    const date = new Date(event.start_time);
    if (!Number.isFinite(+date)) continue;
    const day = format(date, 'yyyy-MM-dd');
    if (day < since || day >= today || +new Date(event.end_time) > +now) continue;
    if (event.status === 'pending') stats.stillPending++;
    if (event.status !== 'completed' || event.work_log?.completion === 'segment') continue;
    const hour = date.getHours();
    stats.completedByPlannedPeriod[hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening']++;
  }
  const feedback = read('feedback');
  const counts = {};
  for (const row of Array.isArray(feedback) ? feedback : []) {
    if (row?.date < since || row?.date > today || !['pause', 'stop', 'single', 'light', 'defer', 'undo'].includes(row?.kind)) continue;
    const name = row.kind + (row.hour < 12 ? '_am' : row.hour < 18 ? '_pm' : '_evening');
    counts[name] = (counts[name] || 0) + 1;
  }
  return { ...stats, recentChoices: counts };
}

export async function loadAgentContext(settings, now) {
  const [projects, calendar] = await Promise.allSettled([
    getProjects(getCurrentUserId(), 'in_progress'),
    settings.recall ? getPlanningInputs(format(subDays(now, 14), 'yyyy-MM-dd')) : null,
  ]);
  const events = calendar.value?.data?.events;
  return {
    progress: new Map((projects.value || []).map((p) => [p.id, { completed: p.completed_tasks, total: p.total_tasks }])),
    history: settings.recall && Array.isArray(events) ? recentPatterns(events, now) : undefined,
  };
}
