import { addDays, format } from 'date-fns';
import { getDeviceEndpoints } from '@/services/deviceEndpoints';
import { getAppVersionInfo } from '@/services/nativeBridge';
import { formatScheduleTime } from '@/features/schedule-planning/utils/scheduleEventUtils';
import { newLocalId, readWorkspaceRevision, transactWorkspace } from './workspace';

const done = (value) => ['done', 'completed'].includes(normalize(value));
const today = (date) => format(date, 'yyyy-MM-dd');
const normalize = (value) => String(value ?? '').toLowerCase();
const defaultDay = (day_of_week) => ({
  day_of_week, is_workday: day_of_week <= 5, max_daily_hours: day_of_week <= 5 ? 8 : 0,
  work_slots: [], break_slots: [],
});
const defaultPreferences = {
  user_id: 1, default_task_duration: 1, auto_schedule_enabled: true,
  daily_preferences: Array.from({ length: 7 }, (_, index) => defaultDay(index + 1)),
};
const defaultWorkSlots = [
  { start_time: '09:00', end_time: '12:00' }, { start_time: '13:00', end_time: '18:00' },
];

function find(rows, id) {
  const row = rows.find((item) => item.id === Number(id));
  if (!row) throw new Error('未找到这条记录');
  return row;
}
function workspaceEditor(db, recordChange) {
  return {
    add(table, values) {
      const now = new Date().toISOString();
      const row = { ...values, id: newLocalId(db[table]), created_at: now, updated_at: now };
      db[table].push(row);
      recordChange(table, row.id, row);
      return row;
    },
    update(table, row, changes) {
      const { id: _id, created_at: _created, ...values } = changes;
      Object.assign(row, values, { updated_at: new Date().toISOString() });
      recordChange(table, row.id, row);
      return row;
    },
    remove(table, id) {
      const index = db[table].findIndex((row) => row.id === Number(id));
      if (index < 0) throw new Error('未找到这条记录');
      const [row] = db[table].splice(index, 1);
      recordChange(table, row.id, null);
      return row;
    },
    removeWhere(table, shouldRemove) {
      const ids = new Set();
      db[table] = db[table].filter((row) => {
        if (!shouldRemove(row)) return true;
        ids.add(row.id);
        recordChange(table, row.id, null);
        return false;
      });
      return ids;
    },
  };
}
function requireText(value, label, max = 255) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > max) throw new Error(`${label}须为 1 到 ${max} 个字符`);
  return text;
}
function groupRows(rows, field) {
  const groups = new Map();
  for (const row of rows) {
    const key = row[field];
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

function taskRelations(db) {
  const placements = new Map();
  const active = db.events.filter((event) => event.status !== 'canceled' &&
    event.work_log?.completion !== 'segment' && +new Date(event.end_time) > getTodayStartMs());
  for (const event of active.sort((a, b) => +new Date(a.start_time) - +new Date(b.start_time))) {
    const key = `${event.source_type}:${event.source_id}`;
    if (!placements.has(key)) placements.set(key, event);
  }
  return {
    projects: new Map(db.projects.map((row) => [row.id, row])),
    phases: new Map(db.phases.map((row) => [row.id, row])),
    subtasks: groupRows(db.subtasks, 'task_id'),
    placements,
  };
}

function taskView(task, relations, { subtasks = relations.subtasks.get(task.id) ?? [], ...extra } = {}) {
  const project = relations.projects.get(task.project_id);
  const phase = task.phase_id ? relations.phases.get(task.phase_id) : null;
  return {
    ...task,
    project_name: project?.name ?? null,
    project_priority: project?.priority ?? null,
    phase_title: phase?.title ?? null,
    phase_order: phase?.order ?? null,
    next_schedule: relations.placements.get(`task:${task.id}`) ?? null,
    subtasks: subtasks.map((item) => ({ ...item, next_schedule: relations.placements.get(`subtask:${item.id}`) ?? null })),
    ...extra,
  };
}

function projectRelations(db) {
  const projectCounts = new Map();
  const phaseCounts = new Map();
  function count(counts, id, completed) {
    let entry = counts.get(id);
    if (!entry) {
      entry = { total: 0, completed: 0 };
      counts.set(id, entry);
    }
    entry.total += 1;
    entry.completed += completed;
  }
  for (const task of db.tasks) {
    const completed = Number(done(task.status));
    count(projectCounts, task.project_id, completed);
    if (task.phase_id != null) count(phaseCounts, task.phase_id, completed);
  }
  return { projectCounts, phaseCounts, phases: groupRows(db.phases, 'project_id') };
}

function phaseView(phase, { total = 0, completed = 0 } = {}) {
  const isExpanded = Boolean(phase.is_expanded || total > 0);
  const status =
    isExpanded && total > 0 && completed === total
      ? 'completed'
      : isExpanded
        ? 'active'
        : phase.status || 'outline';
  return {
    ...phase,
    is_expanded: isExpanded,
    status,
    total_tasks: total,
    completed_tasks: completed,
    progress: total ? Math.round((completed / total) * 100) : 0,
  };
}
function projectView(project, relations) {
  const { total, completed } = relations.projectCounts.get(project.id) ?? { total: 0, completed: 0 };
  const phases = (relations.phases.get(project.id) ?? [])
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map((phase) => phaseView(phase, relations.phaseCounts.get(phase.id)));
  return {
    ...project,
    phases,
    total_tasks: total,
    completed_tasks: completed,
    progress: total ? Math.round(completed / total * 100) : 0,
  };
}
function eventSource(db, event) {
  const collection = { task: db.tasks, subtask: db.subtasks, habit: db.habits }[normalize(event.source_type)];
  return collection?.find((row) => row.id === event.source_id);
}
function eventView(db, event) {
  const source = eventSource(db, event);
  const task = source?.task_id ? db.tasks.find(({ id }) => id === source.task_id) : source;
  const project = task?.project_id ? db.projects.find(({ id }) => id === task.project_id) : null;
  const phase = task?.phase_id ? db.phases.find(({ id }) => id === task.phase_id) : null;
  return {
    ...event,
    parent_task_id: source?.task_id ?? null,
    project_id: project?.id ?? task?.project_id ?? null,
    project_name: project?.name ?? null,
    phase_title: phase?.title ?? null,
    launch_link: task?.launch_link ?? null,
  };
}
function eventsOn(db, date) {
  return eventsForDay(db, date)
    .sort((a, b) => +new Date(a.start_time) - +new Date(b.start_time))
    .map((event) => eventView(db, event));
}
function eventsForDay(db, date) {
  const start = new Date(`${date}T00:00:00`);
  const startMs = start.getTime();
  if (!Number.isFinite(startMs) || today(start) !== date) return [];
  start.setDate(start.getDate() + 1);
  const endMs = start.setHours(0, 0, 0, 0);
  return db.events.filter((event) => {
    return +new Date(event.start_time) < endMs && +new Date(event.end_time) > startMs;
  });
}
function getTodayStartMs() {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return now.getTime();
}
function availableTaskEntries(db, relations = taskRelations(db)) {
  const todayStartMs = getTodayStartMs();
  const activeTaskIds = new Set();
  const activeSubtaskIds = new Set();
  const overdueTaskIds = new Set();
  const overdueSubtaskIds = new Set();

  for (const event of db.events) {
    if (event.source_id == null || normalize(event.status) === 'canceled' || event.work_log?.completion === 'segment') continue;
    const endMs = +new Date(event.end_time);
    const type = normalize(event.source_type);
    if (Number.isFinite(endMs) && endMs >= todayStartMs) {
      if (type === 'task') activeTaskIds.add(event.source_id);
      if (type === 'subtask') activeSubtaskIds.add(event.source_id);
    } else if (!done(event.status)) {
      if (type === 'task') overdueTaskIds.add(event.source_id);
      if (type === 'subtask') overdueSubtaskIds.add(event.source_id);
    }
  }

  const entries = [];
  for (const task of db.tasks) {
    if (done(task.status) || activeTaskIds.has(task.id)) continue;
    const project = relations.projects.get(task.project_id);
    if (project?.status !== 'in_progress') continue;

    const subtasks = relations.subtasks.get(task.id) ?? [];
    if (subtasks.length > 0) {
      const visibleSubtasks = subtasks.filter(
        (subtask) => !done(subtask.status) && !activeSubtaskIds.has(subtask.id)
      );
      if (visibleSubtasks.length > 0) {
        entries.push({
          task,
          subtasks: visibleSubtasks,
          is_overdue_scheduled:
            overdueTaskIds.has(task.id) ||
            visibleSubtasks.some((subtask) => overdueSubtaskIds.has(subtask.id)),
        });
      }
      continue;
    }

    entries.push({
      task,
      subtasks: [],
      is_overdue_scheduled: overdueTaskIds.has(task.id),
    });
  }

  return entries.sort((a, b) => Number(b.is_overdue_scheduled) - Number(a.is_overdue_scheduled));
}
function elapsedWorkSeconds(log, end) {
  const activeSeconds = log.resumed_at ? Math.max(0, Math.floor((+new Date(end) - +new Date(log.resumed_at)) / 1000)) : 0;
  return log.elapsed_seconds + activeSeconds;
}

function setTaskStatus(db, update, type, source, status, currentEventId) {
  const task = type === 'subtask' ? find(db.tasks, source.task_id) : source;
  const children = db.subtasks.filter((row) => row.task_id === task.id);
  const finishPlacements = (sourceType, ids) => {
    const now = new Date().toISOString();
    for (const event of db.events) {
      if (event.id !== currentEventId && event.source_type === sourceType && ids.includes(event.source_id) &&
          ['pending', 'in_progress'].includes(event.status) && +new Date(event.end_time) > getTodayStartMs()) {
        const updates = {
          status: 'completed',
          actual_end_time: event.actual_end_time || (event.actual_start_time ? now : null),
        };
        const log = event.work_log;
        if (event.actual_start_time && !event.actual_end_time && log?.planned_seconds != null) {
          updates.work_log = { ...log, resumed_at: null, completion: 'task', elapsed_seconds: elapsedWorkSeconds(log, now) };
        }
        update('events', event, updates);
      }
    }
  };
  if (type === 'subtask') {
    update('subtasks', source, { status });
    if (done(status)) finishPlacements('subtask', [source.id]);
    status = children.every((child) => done(child.status)) ? 'completed'
      : children.some((child) => child.status !== 'pending') ? 'in_progress' : 'pending';
  }
  update('tasks', task, { status });
  if (done(status)) {
    finishPlacements('task', [task.id]);
    for (const child of children) {
      if (!done(child.status)) update('subtasks', child, { status: 'completed' });
    }
    finishPlacements('subtask', children.map((child) => child.id));
  }
}
function setEventStatus(db, update, event, status, timerAction = null) {
  const source = eventSource(db, event);
  const linked = source && ['task', 'subtask'].includes(event.source_type);
  const log = event.work_log;
  const finishSegment = timerAction === 'finish_segment';
  if (finishSegment && (!linked || !event.actual_start_time)) throw new Error('开始任务计时后，才能结束本段');
  if (timerAction && log?.completion && ['start', 'pause'].includes(timerAction)) throw new Error('本段已记录，请续排下一段');
  if (timerAction && (log?.completion === 'task' || (log?.completion === 'segment' && finishSegment))) return eventView(db, event);
  if (event.status === 'canceled' && status !== 'canceled') throw new Error('已取消的日程事项无法操作计时器');
  if (source && done(source.status) && status === 'in_progress' && !done(event.status)) {
    throw new Error('项目任务已完成，请先在项目中重新打开任务');
  }
  const now = new Date().toISOString();
  const updates = { status };
  if (linked && timerAction && (timerAction === 'start' || event.actual_start_time)) {
    const workLog = {
      ...log,
      planned_seconds: log?.planned_seconds ?? Math.max(0, Math.floor((+new Date(event.end_time) - +new Date(event.start_time)) / 1000)),
      elapsed_seconds: log?.elapsed_seconds ?? 0,
      resumed_at: log?.planned_seconds == null && event.status === 'in_progress' ? event.actual_start_time : log?.resumed_at,
    };
    if (timerAction === 'start') {
      workLog.resumed_at ||= now;
    } else {
      workLog.elapsed_seconds = elapsedWorkSeconds(workLog, now);
      workLog.resumed_at = null;
      if (done(status)) workLog.completion = finishSegment ? 'segment' : 'task';
    }
    updates.work_log = workLog;
  }
  if (status === 'in_progress') {
    if (done(event.status) || !event.actual_start_time) event.actual_start_time = now;
    event.actual_end_time = null;
  } else if (done(status)) {
    event.actual_start_time ??= now;
    event.actual_end_time = done(event.status) ? event.actual_end_time || now : now;
  } else if (status === 'pending') {
    event.actual_end_time = null;
  }
  update('events', event, updates);
  if (linked && !finishSegment && status !== 'canceled') {
    setTaskStatus(db, update, event.source_type, source, status, event.id);
  }
  return eventView(db, event);
}
function createEvent(add, body) {
  if (!(+new Date(body.end_time) > +new Date(body.start_time))) throw new Error('结束时间须晚于开始时间');
  return add('events', {
    status: 'pending', source_type: 'custom', source_id: null, actual_start_time: null,
    actual_end_time: null, ...body, title: requireText(body.title, '事项名称'), user_id: 1,
  });
}

function continueEvent(db, add, original, notBefore) {
  if (original.work_log?.completion !== 'segment') throw new Error('请先结束任务的当前时段');
  const earliest = new Date(notBefore);
  if (!Number.isFinite(+earliest)) throw new Error('需要有效的续排时间');
  const replay = db.events.find((event) => event.status !== 'canceled' && event.work_log?.continued_from === original.id);
  if (replay) return eventView(db, replay);
  const source = eventSource(db, original);
  if (!source) throw new Error('找不到对应的项目任务');
  const task = original.source_type === 'subtask' ? find(db.tasks, source.task_id) : source;
  if (done(source.status) || done(task.status)) throw new Error('已完成的任务无需安排日程');
  if (find(db.projects, task.project_id).status !== 'in_progress') throw new Error('请先将项目设为进行中');
  if (original.source_type === 'task' && db.subtasks.some((row) => row.task_id === task.id)) {
    throw new Error('此任务已拆分，请安排其中的子任务');
  }
  const existing = db.events.find((event) => event.source_type === original.source_type &&
    event.source_id === original.source_id && ['pending', 'in_progress'].includes(event.status) &&
    +new Date(event.end_time) > +new Date(`${today(earliest)}T00:00:00`));
  if (existing) return eventView(db, existing);

  const minimum = 15 * 60000;
  const duration = Math.max(minimum, original.work_log.planned_seconds * 1000);
  for (let offset = 0; offset < 14; offset += 1) {
    const day = today(addDays(earliest, offset));
    const weekday = new Date(`${day}T12:00:00`).getDay() || 7;
    const preference = db.preferences?.daily_preferences?.find((item) => item.day_of_week === weekday) ?? defaultDay(weekday);
    if (!preference.is_workday || preference.max_daily_hours === 0) continue;
    const timestamp = (value) => +new Date(`${day}T${value}`);
    const weekdayName = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][weekday - 1];
    const busy = eventsForDay(db, day).filter((event) => event.status !== 'canceled').map((event) => [
      +new Date(event.start_time) - minimum, +new Date(event.end_time) + minimum,
    ]);
    const breaks = preference.break_slots?.length ? preference.break_slots : [{ start_time: '12:00', end_time: '13:00' }];
    busy.push(...breaks.map((slot) => [timestamp(slot.start_time), timestamp(slot.end_time)]));
    for (const habit of db.habits) {
      if (habit.repeat_days?.includes(weekdayName)) busy.push([timestamp(habit.start_time) - minimum, timestamp(habit.end_time) + minimum]);
    }
    busy.sort(([left], [right]) => left - right);
    const slots = preference.work_slots?.length ? preference.work_slots : defaultWorkSlots;
    for (const slot of [...slots].sort((a, b) => a.start_time.localeCompare(b.start_time))) {
      let start = Math.max(+earliest, timestamp(slot.start_time));
      const end = timestamp(slot.end_time);
      for (const [busyStart, busyEnd] of [...busy, [end, end]]) {
        if (start >= end) break;
        const freeEnd = Math.min(busyStart, end, start + duration);
        if (freeEnd - start >= minimum) {
          return eventView(db, createEvent(add, {
            title: original.title, description: original.description, source_type: original.source_type,
            source_id: original.source_id, start_time: formatScheduleTime(new Date(start)),
            end_time: formatScheduleTime(new Date(freeEnd)), is_flexible: true, work_log: { continued_from: original.id },
          }));
        }
        start = Math.max(start, busyEnd);
      }
    }
  }
  throw new Error('未来两周没有合适的工作空档');
}
function generateSchedule(db, add, day, force) {
  if (!day || Number.isNaN(+new Date(`${day}T00:00:00`))) throw new Error('需要有效的排程日期');
  const weekday = new Date(`${day}T12:00:00`).getDay() || 7;
  const time = (value) => +new Date(`${day}T${value}`);
  const weekdayName = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][weekday - 1];
  const dayEvents = eventsForDay(db, day);
  const existingHabits = new Set(dayEvents.filter((event) => event.source_type === 'habit').map((event) => event.source_id));
  for (const habit of db.habits) {
    if (!habit.repeat_days?.includes(weekdayName) || existingHabits.has(habit.id)) continue;
    const start = time(habit.start_time);
    const end = time(habit.end_time);
    if (!(end > start)) continue;
    dayEvents.push(createEvent(add, {
      title: habit.name, description: habit.description, source_id: habit.id, source_type: 'habit',
      start_time: formatScheduleTime(new Date(start)), end_time: formatScheduleTime(new Date(end)), is_flexible: false,
    }));
  }
  const preference = db.preferences?.daily_preferences?.find((item) => item.day_of_week === weekday) ?? defaultDay(weekday);
  if (!preference.is_workday && !force) return { events: eventsOn(db, day) };
  const slots = preference.work_slots?.length ? preference.work_slots : defaultWorkSlots;
  const workWindows = slots.map((slot) => [time(slot.start_time), time(slot.end_time)]);
  const busy = (preference.break_slots || []).map((slot) => [time(slot.start_time), time(slot.end_time)]);
  const scheduledTodayKeys = new Set();
  let used = 0;
  for (const event of dayEvents) {
      if (normalize(event.status) !== 'canceled' && event.source_id != null && event.work_log?.completion !== 'segment') {
      scheduledTodayKeys.add(`${normalize(event.source_type)}:${event.source_id}`);
    }
    if (event.status === 'canceled') continue;
    const start = +new Date(event.start_time);
    const end = +new Date(event.end_time);
    busy.push([start, end]);
    if (['task', 'subtask'].includes(event.source_type)) used += end - start;
  }
  busy.sort((a, b) => a[0] - b[0]);
  let remaining = (Number(preference.max_daily_hours) || (force ? 8 : 0)) * 3600000 - used;
  const minChunkMs = 45 * 60000;
  const minDurationMs = 15 * 60000;
  let created = 0;
  const entries = remaining >= minDurationMs ? availableTaskEntries(db) : [];
  for (const entry of entries) {
    if (remaining < minDurationMs) break;
    const sourceType = entry.subtasks.length > 0 ? 'subtask' : 'task';
    const candidates = entry.subtasks.length > 0 ? entry.subtasks : [entry.task];
    for (const candidate of candidates) {
      if (remaining < minDurationMs) break;
      if (scheduledTodayKeys.has(`${sourceType}:${candidate.id}`)) continue;
      const fullDuration = Math.max(15, (Number(candidate.estimated_hours) || 1) * 60) * 60000;
      let placement = null;
      for (const [slotStart, end] of workWindows) {
        let start = slotStart;
        for (const [begin, finish] of busy) {
          if (start + fullDuration <= begin) break;
          if (start < finish) start = finish;
        }
        const avail = Math.min(end - start, remaining);
        if (!Number.isFinite(start)) continue;
        if (avail >= fullDuration) {
          placement = { start, duration: fullDuration };
          break;
        }
        if (fullDuration >= 90 * 60000 && avail >= minChunkMs && avail > (placement?.duration ?? 0)) {
          placement = { start, duration: avail };
        }
      }
      if (!placement) continue;
      const { start, duration } = placement;
      const end = start + duration;
      createEvent(add, {
        title: candidate.title, description: candidate.description, source_id: candidate.id, source_type: sourceType,
        start_time: formatScheduleTime(new Date(start)), end_time: formatScheduleTime(new Date(end)),
        is_flexible: true,
      });
      const later = busy.findIndex(([begin]) => begin > start);
      busy.splice(later < 0 ? busy.length : later, 0, [start, end]);
      remaining -= duration;
      created += 1;
    }
  }
  return { events: eventsOn(db, day), scheduling_summary: { created_count: created, scheduled_count: created } };
}

function handle(db, path, method, params, body, recordChange = () => {}) {
  const [resource, id, action, qualifier] = path.split('/').filter(Boolean);
  const { add, update, remove, removeWhere } = workspaceEditor(db, recordChange);
  if (resource === 'sync' && id === 'summary') return { revision: String(db.revision) };
  if (resource === 'auth') return { enabled: false, valid: true };
  if (resource === 'projects') {
    if (id && action === 'tasks') {
      find(db.projects, id);
      const relations = taskRelations(db);
      const status = params.get('status');
      return db.tasks.filter((row) => row.project_id === Number(id) &&
        (!status || row.status === status)).map((row) => taskView(row, relations));
    }
    if (method === 'POST' && !id) {
      const created = add('projects', {
        status: 'in_progress', type: 'other', priority: 'medium', ...body, name: requireText(body.name, '项目名称'), user_id: 1,
      });
      return projectView(created, projectRelations(db));
    }
    if (!id) {
      const relations = projectRelations(db);
      return db.projects.map((project) => projectView(project, relations));
    }
    const project = find(db.projects, id);
    if (action === 'phases') {
      if (method === 'POST' && !qualifier) {
        const existingPhases = db.phases.filter((item) => item.project_id === project.id);
        const maxOrder = existingPhases.reduce((max, item) => Math.max(max, Number(item.order) || 0), 0);
        const createdPhase = add('phases', {
          project_id: project.id,
          title: requireText(body.title, '阶段标题'),
          description: typeof body.description === 'string' ? body.description.trim() || null : null,
          deliverable: typeof body.deliverable === 'string' ? body.deliverable.trim() || null : null,
          estimated_hours: Math.max(0, Number(body.estimated_hours) || 0),
          order: Number(body.order) || maxOrder + 1,
          status: 'outline',
          is_expanded: false,
        });
        const view = projectView(project, projectRelations(db));
        return { phase: view.phases.find((phase) => phase.id === createdPhase.id), project: view };
      }
      return projectView(project, projectRelations(db)).phases;
    }
    if (method === 'DELETE') {
      const removedTaskIds = removeWhere('tasks', (row) => row.project_id === project.id);
      const removedSubtaskIds = removeWhere('subtasks', (row) => removedTaskIds.has(row.task_id));
      removeWhere('events', (event) => {
        const type = normalize(event.source_type);
        return (type === 'task' && removedTaskIds.has(event.source_id)) ||
          (type === 'subtask' && removedSubtaskIds.has(event.source_id));
      });
      removeWhere('phases', (row) => row.project_id === project.id);
      return remove('projects', id);
    }
    if (method !== 'GET') update('projects', project, body);
    return projectView(project, projectRelations(db));
  }
  if (resource === 'tasks' || resource === 'subtasks') {
    const rows = db[resource];
    if (method === 'POST' && !id) {
      if (resource === 'tasks') find(db.projects, body.project_id);
      else find(db.tasks, body.task_id);
      return add(resource, { status: 'pending', estimated_hours: 1, ...body, title: requireText(body.title, '任务名称') });
    }
    if (method === 'DELETE') {
      const removed = remove(resource, id);
      if (resource === 'tasks') removeWhere('subtasks', (item) => item.task_id === removed.id);
      return removed;
    }
    const row = find(rows, id);
    if (action === 'launch-link') {
      update(resource, row, { launch_link: body.url ? { url: body.url, fallback_url: body.fallback_url ?? null } : null });
      return row.launch_link ?? { url: null, fallback_url: null };
    }
    if (method === 'GET') return row;
    const { status, ...fields } = body;
    if (status) setTaskStatus(db, update, resource === 'tasks' ? 'task' : 'subtask', row, status);
    return Object.keys(fields).length ? update(resource, row, fields) : row;
  }
  if (resource === 'schedules') {
    if (id === 'daily') {
      return method === 'GET' ? eventsOn(db, action)
        : generateSchedule(db, add, params.get('schedule_date'), params.get('force_workday') === 'true');
    }
    if (id === 'tasks' && action === 'unscheduled') {
      const relations = taskRelations(db);
      return availableTaskEntries(db, relations).map((entry) =>
        taskView(entry.task, relations, {
          subtasks: entry.subtasks,
          is_overdue_scheduled: entry.is_overdue_scheduled,
        })
      );
    }
    if (id === 'tasks' && qualifier === 'timers') {
      const key = params.get('source_type');
      const events = db.events.filter((row) => row.source_id === Number(action) && row.source_type === key);
      const eventId = params.get('event_id');
      const event = eventId === null
        ? events.find((row) => row.status === 'in_progress') ??
          events.find((row) => today(new Date(row.start_time)) === today(new Date())) ?? events.at(-1)
        : events.find((row) => row.id === Number(eventId));
      if (!event) throw new Error('找不到相应的日程');
      const timerAction = params.get('action');
      if (timerAction === 'pause' && done(event.status)) {
        throw new Error('已完成的日程事项不支持暂停，如需重开请使用开始');
      }
      const timerStatuses = { start: 'in_progress', pause: 'pending', stop: 'completed', finish_segment: 'completed' };
      if (!Object.hasOwn(timerStatuses, timerAction)) throw new Error('不支持的计时动作');
      const nextStatus = timerStatuses[timerAction];
      const updated = setEventStatus(db, update, event, nextStatus, timerAction);
      let phaseCompletion = {};
      if (timerAction === 'stop' && updated.project_id) {
        const source = eventSource(db, event);
        const parentTask = source?.task_id ? db.tasks.find((item) => item.id === source.task_id) : source;
        if (parentTask?.phase_id) {
          const phaseTasks = db.tasks.filter((item) => item.phase_id === parentTask.phase_id);
          if (phaseTasks.length > 0 && phaseTasks.every((item) => done(item.status))) {
            const phase = db.phases.find((item) => item.id === parentTask.phase_id);
            phaseCompletion = {
              phase_completed: true,
              completed_phase_id: parentTask.phase_id,
              completed_phase_title: phase?.title ?? null,
              project_id: parentTask.project_id,
            };
          }
        }
      }
      return {
        ...updated,
        event_status: event.status,
        ...phaseCompletion,
      };
    }
    if (id === 'events') {
      if (method === 'POST' && qualifier === 'continue') {
        return continueEvent(db, add, find(db.events, action), body.not_before);
      }
      if (method === 'POST') {
        if (body.source_id && ['task', 'subtask'].includes(body.source_type)) {
          const source = eventSource(db, body);
          if (!source) throw new Error('找不到对应的项目任务');
          const task = body.source_type === 'subtask' ? find(db.tasks, source.task_id) : source;
          if (done(source.status) || done(task.status)) throw new Error('已完成的任务无需安排日程');
          if (find(db.projects, task.project_id).status !== 'in_progress') throw new Error('请先将项目设为进行中');
          if (body.source_type === 'task' && db.subtasks.some((row) => row.task_id === task.id)) {
            throw new Error('此任务已拆分，请安排其中的子任务');
          }
          const selected = today(new Date(body.start_time));
          const since = Math.min(+new Date(`${selected}T00:00:00`), getTodayStartMs());
          const existing = db.events.find((event) => event.source_id === body.source_id &&
            event.source_type === body.source_type && ['pending', 'in_progress'].includes(event.status) && +new Date(event.end_time) > since);
          if (existing) {
            if (today(new Date(existing.start_time)) === selected) return eventView(db, existing);
            throw new Error(`该任务已安排在 ${format(new Date(existing.start_time), 'M月d日 HH:mm')}，请修改原日程`);
          }
        }
        return eventView(db, createEvent(add, body));
      }
      if (method === 'DELETE') return remove('events', action);
      const event = find(db.events, action);
      const start = body.start_time ?? event.start_time;
      const end = body.end_time ?? event.end_time;
      if (!(+new Date(end) > +new Date(start))) throw new Error('结束时间须晚于开始时间');
      if (body.status && body.status !== event.status) setEventStatus(db, update, event, body.status);
      return eventView(db, method === 'GET' ? event : update('events', event, body));
    }
  }
  if (resource === 'inspirations') {
    if (method === 'POST') return add('inspirations', {
      content: requireText(body.content, '灵感', 4000), user_id: 1, summary: null, tags: [],
    });
    if (id && method === 'PATCH') {
      return update('inspirations', find(db.inspirations, id), { summary: body.summary, tags: body.tags || [] });
    }
    const status = params.get('status') || 'inbox';
    const query = normalize(params.get('query')).trim();
    const offset = Number(params.get('offset')) || 0;
    const limit = Number(params.get('limit')) || 10;
    const rows = db.inspirations.filter((row) =>
      (status === 'all' || Boolean(row.summary) === (status === 'organized')) &&
      (!query || normalize(row.content).includes(query) || normalize(row.summary).includes(query))
    ).sort((a, b) => b.created_at.localeCompare(a.created_at));
    return { items: rows.slice(offset, offset + limit), next_offset: offset + limit < rows.length ? offset + limit : null };
  }
  if (resource === 'habits') {
    if (id === 'user') return db.habits;
    if (!id && method === 'POST') return add('habits', { ...body, user_id: 1, name: requireText(body.name, '习惯名称') });
    return method === 'DELETE' ? remove('habits', id) : update('habits', find(db.habits, id), body);
  }
  if (resource === 'user-preferences-v2') {
    if (id === 'day') {
      return db.preferences?.daily_preferences?.find((row) => row.day_of_week === Number(action)) ?? defaultDay(Number(action));
    }
    if (method !== 'GET') {
      db.preferences = { ...defaultPreferences, ...body, user_id: 1 };
      recordChange('preferences', 1, { ...db.preferences, id: 1 });
    }
    return db.preferences ?? defaultPreferences;
  }
  if (resource === 'ai_project' && id === 'status') return { available: false, configured: false };
  throw new Error('此操作尚未接入本机工作台');
}

async function getDeviceAppVersion(endpoint, { signal } = {}) {
  const offline = globalThis.navigator?.onLine === false;
  const manifestUrl = process.env.NEXT_PUBLIC_APP_RELEASE_MANIFEST_URL;
  if (manifestUrl && !offline) {
    const response = await fetch(manifestUrl, {
      cache: 'no-store', credentials: 'omit', redirect: 'error', signal,
    });
    if (!response.ok) return { data: null, error: '无法读取发布信息' };
    const release = await response.json();
    if (!Number.isSafeInteger(release?.latest_version_code) || release.latest_version_code < 1 ||
        typeof release.download_url !== 'string' || !release.download_url.startsWith('https://')) {
      return { data: null, error: '发布信息格式不正确' };
    }
    return { data: release, error: null };
  }
  if (endpoint?.apiUrl && !offline) {
    const response = await fetch(`${endpoint.apiUrl}/app/version`, {
      cache: 'no-store',
      redirect: 'error',
      signal,
    });
    if (!response.ok) return { data: null, error: '无法读取云端版本信息' };
    return { data: await response.json(), error: null };
  }

  const { version, versionCode } = await getAppVersionInfo();
  return {
    data: {
      latest_version: version,
      latest_version_code: versionCode,
      min_supported_version_code: versionCode,
      download_url: null,
      release_notes: '',
    },
    error: null,
    versionCheckUnavailable: offline ? 'offline' : endpoint?.provider === 'supabase' ? 'release-unconfigured' : 'unconfigured',
  };
}

export function createDeviceRequest(transaction = transactWorkspace) {
  const getRevision = transaction === transactWorkspace
    ? readWorkspaceRevision
    : () => transaction((db) => String(db.revision));
  return async (path, options = {}) => {
    try {
      const url = new URL(path, 'https://workspace.local');
      for (const [name, value] of Object.entries(options.params || {})) {
        if (value != null) url.searchParams.set(name, value);
      }
      const method = options.method ?? 'GET';
      if (method === 'GET' && /^\/sync\/summary\/?$/.test(url.pathname)) {
        return { data: { revision: await getRevision() }, error: null };
      }
      const endpoint = getDeviceEndpoints();
      if (method === 'GET' && url.pathname === '/app/version') {
        return await getDeviceAppVersion(endpoint, options);
      }
      const onlinePhaseAi =
        method === 'POST' &&
        /^\/projects\/\d+\/phases\/(\d+\/expand|generate-next)$/.test(url.pathname);
      const onlineAi =
        onlinePhaseAi ||
        (method === 'POST' &&
          /^\/(ai_project\/(generate_plan|revise_plan|generate-and-create-project)|ai-assist\/edit)$/.test(
            url.pathname
          ));
      if (onlineAi) {
        if (endpoint?.provider === 'supabase') throw new Error('此功能需要项目 AI 服务。Supabase 连接仅用于数据同步。');
        if (!endpoint?.apiUrl || navigator.onLine === false) throw new Error('联网并关联工作区后可使用 AI');
        const response = await fetch(`${endpoint.apiUrl}${url.pathname}${url.search}`, {
          method,
          headers: { 'Content-Type': 'application/json', 'X-Access-Passcode': endpoint.passcode },
          body: options.body,
          signal: options.signal,
          redirect: 'error',
        });
        const data = await response.json();
        if (!response.ok) return { data: null, error: data.detail || 'AI 请求失败' };
        if (onlinePhaseAi && data?.phase) {
          await transaction((db) => {
            const existingIdx = db.phases.findIndex((item) => item.id === data.phase.id);
            if (existingIdx >= 0) db.phases[existingIdx] = { ...db.phases[existingIdx], ...data.phase };
            else db.phases.push(data.phase);
            for (const task of data.created_tasks || []) {
              if (!db.tasks.some((item) => item.id === task.id)) {
                db.tasks.push(task);
              }
            }
          }, { write: true, trackChanges: false });
        }
        return { data, error: null };
      }
      const body = options.body ? JSON.parse(options.body) : {};
      const data = await transaction(
        (db, recordChange) => handle(db, url.pathname, method, url.searchParams, body, recordChange),
        { write: method !== 'GET' && !url.pathname.startsWith('/auth/') }
      );
      return { data, error: null };
    } catch (error) {
      return { data: null, error: error.message || '本机工作台暂时不可用' };
    }
  };
}
