import { findOpenSlot, taskMinutes } from './scheduleSlots';

const priority = { urgent: 4, high: 3, medium: 2, low: 1 };
const byDeadline = (a, b) => (a.end_date || '9999').localeCompare(b.end_date || '9999')
  || (priority[b.priority] || 2) - (priority[a.priority] || 2);
const key = (task) => task.kind + ':' + task.id;

// Only consulted when the focus queue is empty. Preview an existing route
// without changing today's saved destination or adding calendar entries.
export function nextStep(plan) {
  const { inputs, day, days, now, enabled, todayTasks } = plan;
  if (enabled && todayTasks?.length === 0) return { type: 'clear' };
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

  const available = (task) => !reserved.has(key(task)) && !task.blocking_tasks?.length
    && (!task.start_date || task.start_date <= day.key);
  const released = (task, start) => !task.defer_until || +new Date(task.defer_until) <= +start;
  const candidates = inputs.tasks.filter(available).sort((a, b) => byDeadline(a, b)
    || (a.phase_order || 0) - (b.phase_order || 0) || (a.parent_order || 0) - (b.parent_order || 0)
    || (a.order || 0) - (b.order || 0));

  // With automation off, only offer a single, explicit placement. Use the
  // same free windows (including habit reservations) as the full planner.
  if (!enabled && !day.rest) {
    for (const task of candidates) {
      const slot = findOpenSlot({
        date: day.date, now, workday: day, preference: day.preference, allowShorter: true,
        minutes: taskMinutes(task.estimated_hours || inputs.default_task_duration, task.remaining_minutes),
        after: task.defer_until ? new Date(task.defer_until) : undefined,
      });
      if (slot && released(task, slot.start)) return { type: 'manual', task, slot };
    }
  }
  if (next) {
    const slot = day.optionalSlot && !plan.route && !todayTasks && available(next.task)
      && released(next.task, day.optionalSlot.start) ? day.optionalSlot : null;
    return { type: 'future', next, slot };
  }
  if (!enabled && day.optionalSlot) {
    const task = candidates.find((item) => released(item, day.optionalSlot.start));
    if (task) return { type: 'manual', task, slot: day.optionalSlot };
  }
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
