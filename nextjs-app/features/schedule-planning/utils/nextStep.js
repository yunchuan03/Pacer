import { isSameDay } from 'date-fns';
import { findOpenSlot, taskMinutes } from './scheduleSlots';
import { pickSingleStep } from './taskForecast';

const priority = { urgent: 4, high: 3, medium: 2, low: 1 };
const byDeadline = (a, b) => (a.end_date || '9999').localeCompare(b.end_date || '9999')
  || (priority[b.priority] || 2) - (priority[a.priority] || 2);
const key = (task) => task.kind + ':' + task.id;
const byOrder = (a, b) => byDeadline(a, b)
  || (a.phase_order || 0) - (b.phase_order || 0) || (a.parent_order || 0) - (b.parent_order || 0)
  || (a.order || 0) - (b.order || 0);
const eligible = (task, day) => !task.blocking_tasks?.length
  && (!task.start_date || task.start_date <= day.key);
const available = (task, day, reserved) => !reserved.has(key(task)) && eligible(task, day);

// A previously booked task may move only as a whole, after confirmation.
// Unmarked bookings from older clients are treated as fixed.
export function advanceProposal(inputs, day, event) {
  if (!event?.is_flexible || event.status !== 'pending' || event.started || event.actual_start_time
    || event.work_log?.elapsed_seconds || isSameDay(new Date(event.start_time), day.date)) return null;
  const task = inputs.tasks.find((row) => row.kind === event.source_type && row.id === event.source_id);
  if (!task || !eligible(task, day)) return null;
  const length = +new Date(event.end_time) - new Date(event.start_time);
  const after = task.defer_until ? +new Date(task.defer_until) : 0;
  for (const [from, to] of day.voluntaryWindows) {
    const start = Math.ceil(Math.max(from, after) / 60000) * 60000;
    if (length > 0 && start + length <= to && start < +new Date(event.start_time)) {
      return { task, event, slot: { start: new Date(start), end: new Date(start + length) } };
    }
  }
  return null;
}

// Tomorrow's first task may be fixed or not yet released. Search all work
// the user can actually do today, within any destination they chose.
export function voluntaryStep({ inputs, days, todayTasks, route, change }) {
  const day = days[0];
  if (!day.voluntaryWindows.length || day.blocks.length || todayTasks?.length === 0) return null;
  const reserved = new Set(inputs.events.filter((event) => ['pending', 'in_progress'].includes(event.status))
    .map((event) => event.source_type + ':' + event.source_id));
  const chosen = todayTasks && new Map(todayTasks.map((row) => [row.key, row.minutes]));
  const rows = inputs.tasks.filter((task) => available(task, day, reserved)
    && (!chosen || chosen.has(key(task)))
    && (!route || (route.ids.includes(task.project_id) && (!route.phaseId || task.phase_id === route.phaseId)))
    && (!change?.priority || change.priority === task.project_id))
    .sort(byOrder).map((task) => ({ task, key: key(task), limit: chosen?.get(key(task)),
      remaining: taskMinutes(task.estimated_hours || inputs.default_task_duration, task.remaining_minutes) }));
  const one = pickSingleStep(rows, day.voluntaryWindows);
  return one ? { one, task: rows.find((row) => row.key === one.key).task,
    slot: { start: new Date(one.from), end: new Date(one.to) } } : null;
}

// Only consulted when the focus queue is empty. Preview an existing route
// without changing today's saved destination or adding calendar entries.
export function nextStep(plan) {
  const { inputs, day, days, now, enabled, todayTasks } = plan;
  if (enabled && todayTasks?.length === 0) return { type: 'clear' };
  if (enabled && plan.offer && plan.offer.one.from - now <= 60000) return { type: 'voluntary', ...plan.offer };
  if (enabled && !day.rest && day.pendingHabit && !plan.firstBlocks.size) return { type: 'habits' };
  if (enabled && plan.choices.some((row) => !row.fixed)) {
    const routes = plan.compareRoutes().filter((option) => option.week[0].blocks.some((block) => !block.reservation));
    if (routes.length) return { type: 'route', routes };
  }

  const tasks = new Map(inputs.tasks.map((task) => [key(task), task]));
  const reserved = new Set();
  let next;
  for (const event of inputs.events) {
    if (!['pending', 'in_progress'].includes(event.status)) continue;
    const id = event.source_type + ':' + event.source_id;
    reserved.add(id);
    const start = +new Date(event.start_time);
    const task = tasks.get(id);
    if (task && start > +now && (!next || start < next.start)) {
      next = { task, start, end: +new Date(event.end_time), fixed: true };
    }
  }
  const upcoming = days.slice(1).find((item) => item.blocks.length)?.blocks[0];
  if (upcoming && (!next || upcoming.start < next.start)) next = upcoming;

  const candidates = inputs.tasks.filter((task) => available(task, day, reserved)).sort(byOrder);

  // With automation off, only offer a single, explicit placement. Use the
  // same free windows (including habit reservations) as the full planner.
  if (!enabled && !day.rest) {
    for (const task of candidates) {
      const slot = findOpenSlot({
        date: day.date, now, workday: day, preference: day.preference, allowShorter: true,
        minutes: taskMinutes(task.estimated_hours || inputs.default_task_duration, task.remaining_minutes),
        after: task.defer_until ? new Date(task.defer_until) : undefined,
      });
      if (slot && (!task.defer_until || +new Date(task.defer_until) <= +slot.start)) return { type: 'manual', task, slot };
    }
  }
  if (plan.offer) return { type: enabled ? 'voluntary' : 'manual', ...plan.offer };
  if (next && !todayTasks && !plan.route && !plan.change?.priority && day.voluntaryWindows.length) {
    const movable = inputs.events.filter((event) => event.is_flexible && +new Date(event.start_time) > +now)
      .sort((a, b) => new Date(a.start_time) - new Date(b.start_time));
    for (const event of movable) {
      const proposal = advanceProposal(inputs, day, event);
      if (proposal) return { type: 'advance', ...proposal };
    }
  }
  if (next) return { type: 'future', next };
  const blocked = inputs.tasks.find((task) => task.blocking_tasks?.length);
  if (blocked) return { type: 'blocked', task: blocked };
  if (inputs.tasks.length) return { type: 'waiting', task: candidates[0] || inputs.tasks[0] };
  return { type: 'projects' };
}

// Query project summaries only if there really are no open tasks. Never
// silently resume a suspended project or turn a finished project into more work.
export function projectSuggestions(projects, dayKey) {
  const options = [];
  for (const project of projects) {
    if (project.start_date && project.start_date > dayKey) continue;
    if (project.status === 'pending' && project.total_tasks > project.completed_tasks) {
      options.push({ project, type: 'resume' });
    } else if (project.status === 'in_progress' && project.total_tasks === project.completed_tasks) {
      const phase = project.phases?.filter((item) => item.status !== 'completed' && !item.is_expanded)
        .sort((a, b) => a.order - b.order)[0];
      if (phase) options.push({ project, type: 'phase', phase });
      else if (project.total_tasks === 0) options.push({ project, type: 'first' });
    }
  }
  const rank = { phase: 0, resume: 1, first: 2 };
  return options.sort((a, b) => rank[a.type] - rank[b.type] || byDeadline(a.project, b.project));
}
