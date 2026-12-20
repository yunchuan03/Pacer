import { format, isSameDay, startOfDay } from 'date-fns';
import { getPlanningInputs } from '@/services/scheduleApi';
import { buildRollingPlan } from './rollingPlan';
import { findOpenSlot, taskMinutes } from './scheduleSlots';
import { readDayChange } from './planningPreference';
import { finishTime } from './taskForecast';

export const slotLabel = (slot, now = new Date()) =>
  finishTime(slot.start, now) + '–' + format(slot.end, 'HH:mm');

export async function readCalendar(now = new Date()) {
  const day = format(now, 'yyyy-MM-dd');
  const { data, error } = await getPlanningInputs(day);
  if (error || !Array.isArray(data?.daily_preferences) || !Array.isArray(data?.events) || !Array.isArray(data?.tasks)) {
    throw new Error(error || '暂时读不到可用时间，请重试。');
  }
  const change = data.auto_schedule_enabled !== false && readDayChange(day, now).value;
  return change ? { ...data, todayChange: change } : data;
}

// Reuse the rolling calendar's real capacity, habits, breaks and per-date overrides.
// Flexible suggestions can move around a new booking. Fixed events cannot.
export function placementOptions(input, {
  task, minutes, date = new Date(), now = new Date(), period, preferPeriod, after, exceptId,
  split = true, days,
}) {
  const kind = task?.kind || task?.source_type || 'task';
  const live = task && input.tasks.find((row) => row.id === task.id && row.kind === kind);
  if (task && (!live || live.blocking_tasks?.length)) return [];
  const events = input.events.filter((event) => event.id !== exceptId || exceptId == null);
  if (live && events.some((event) => event.source_type === kind && event.source_id === task.id
    && ['pending', 'in_progress'].includes(event.status))) return [];
  const size = minutes ?? taskMinutes(live?.estimated_hours || input.default_task_duration, live?.remaining_minutes);
  const earliest = Math.max(+after || 0, +new Date(live?.defer_until || 0));
  const calendar = days || buildRollingPlan({ ...input, events, tasks: [] }, now, date).days;
  const first = +startOfDay(date);
  const answers = [];
  for (const day of calendar) {
    if (+day.date < first || day.rest || day.available < Math.min(size, 15) || live?.start_date > day.key) continue;
    const options = { date: day.date, minutes: size, now, preference: day.preference, workday: day,
      allowShorter: split && !answers.length, after: earliest };
    const preferred = period && findOpenSlot({ ...options, period });
    const slot = period && (!preferPeriod || (preferred && !preferred.shortMinutes))
      ? preferred : findOpenSlot(options);
    if (!slot) continue;
    if (slot.shortMinutes) {
      if (!answers.length) answers.push(slot);
      continue;
    }
    answers.push(slot);
    break;
  }
  return answers;
}

export const sameSlot = (a, b) => a && b && +a.start === +b.start && +a.end === +b.end;

// Keep an appointment's duration. For elastic work, preview the very same
// reallocation the planner will perform after changing the earliest start.
export function deferProposal(input, plan, event, block, now = new Date()) {
  const end = block?.end ?? +new Date(event.end_time);
  const after = new Date(Math.max(+now, end));
  if (!block) {
    const minutes = (end - new Date(event.start_time)) / 60000;
    const [slot] = placementOptions(input, { date: now, now, minutes, after, exceptId: event.id, split: false });
    return slot;
  }
  const tasks = input.tasks.map((task) => task.kind + ':' + task.id === block.key ? { ...task, defer_until: after } : task);
  const result = buildRollingPlan({ ...input, tasks }, now, now, plan.todayTasks, plan.route);
  for (const day of result.days) {
    const next = day.blocks.find((item) => item.key === block.key && !item.reservation);
    if (next) return { start: new Date(next.start), end: new Date(next.end) };
  }
}

export async function choosePlacement(options, choose, acceptedSlot) {
  const slots = placementOptions(await readCalendar(), options);
  const validate = (available, slot) => available.some((item) => sameSlot(item, slot))
    ? { data: slot } : { error: '可用时间已变化，请重新选择。' };
  if (acceptedSlot) return validate(slots, acceptedSlot);
  if (!slots.length) return { error: '近期没有合适的空档，请检查任务状态或调整可用时间。' };
  if (!slots[0].shortMinutes && isSameDay(slots[0].start, options.date)) return { data: slots[0] };
  if (!choose) return { choices: slots };
  const slot = await choose(options.title, slots);
  if (!slot) return { canceled: true };
  const fresh = placementOptions(await readCalendar(), options);
  return validate(fresh, slot);
}
