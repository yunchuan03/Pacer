import { addDays, differenceInCalendarDays, format, startOfDay } from 'date-fns';
import { buildDateWithTime, getDayOfWeek, parseScheduleDateParam } from './scheduleEventUtils';
import { freeIntervals, preferenceForDate, roundUpToFiveMinutes } from './scheduleSlots';
import { todayChoices } from './taskForecast';

const MINUTE = 60000;
const MIN_BLOCK = 15;
const MAX_DAYS = 366;
const priority = { urgent: 4, high: 3, medium: 2, low: 1 };
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const keyOf = (day) => format(day, 'yyyy-MM-dd');
const minutes = (start, end) => Math.max(0, Math.floor((end - start) / MINUTE));
const defaultWindows = [{ start_time: '09:00', end_time: '12:00' }, { start_time: '14:00', end_time: '18:00' }];

function readWork(events, now) {
  const work = new Map();
  for (const event of events) {
    if (!['task', 'subtask'].includes(event.source_type)) continue;
    const key = event.source_type + ':' + event.source_id;
    const entry = work.get(key) || { seconds: 0, booked: 0 };
    const log = event.work_log;
    const elapsed = Math.max(0, Number(log?.elapsed_seconds || 0));
    event.elapsed = Math.floor(elapsed / 60);
    if (log?.completion === 'segment' || event.status !== 'completed') entry.seconds += elapsed;
    if (event.status === 'pending' || event.status === 'in_progress') {
      entry.booked += Math.max(0, Math.ceil((event.to - Math.max(event.from, +now)) / MINUTE));
      if (!entry.reservation || entry.reservation.to < event.to) entry.reservation = event;
    }
    work.set(key, entry);
  }
  return work;
}

function makeDay(date, weekly, events, habits, now, change) {
  const key = keyOf(date);
  const weekday = getDayOfWeek(date);
  const preference = preferenceForDate(weekly, date);
  const window = (slot) => [+buildDateWithTime(date, slot.start_time), +buildDateWithTime(date, slot.end_time)];
  const regularRest = preference?.is_workday === false || preference?.max_daily_hours === 0;
  const rest = Boolean(change?.pause || (regularRest && !change?.window));
  const limit = rest ? 0 : Math.round((preference?.max_daily_hours ?? 8) * 60);
  // An explicitly chosen single step stays put while its window is open.
  // Automatic suggestions still move forward with the clock.
  const one = change?.one;
  const earliest = one && one.from <= +now && +now < one.to ? one.from
    : change?.window ? Math.ceil(+now / MINUTE) * MINUTE : +roundUpToFiveMinutes(now);
  // A temporary window is already an explicit offer of free time. It can open
  // a day off, but never opens breaks, habits or confirmed calendar entries.
  const windows = change?.window ? [change.window] :
    (preference?.work_slots?.length ? preference.work_slots : defaultWindows).map(window);
  const busy = (preference?.break_slots ?? []).map(window);
  if (change?.away) busy.push(...change.away);
  if (change?.agent?.away) busy.push(...change.agent.away);
  const tomorrow = +addDays(date, 1);
  const placedHabits = new Set();
  let fixed = 0;
  for (const event of events) {
    if (event.from >= tomorrow || event.to <= +date) continue;
    const from = Math.max(+date, event.from);
    const to = Math.min(tomorrow, event.to);
    const linked = event.elapsed != null;
    if (event.source_type === 'habit') placedHabits.add(event.source_id);
    // A completed work session releases its unused time. Count the actual minutes once.
    if (linked && event.status === 'completed') {
      if (event.from >= +date) fixed += event.elapsed;
      continue;
    }
    if (linked) {
      if (event.from >= +date) fixed += event.elapsed;
      fixed += minutes(Math.max(+now, from), to);
    }
    busy.push([from, to]);
  }
  const upcomingHabits = [];
  for (const habit of habits) {
    if (placedHabits.has(habit.id) || !habit.repeat_days?.includes(weekdays[weekday - 1])) continue;
    const slot = window(habit);
    if (slot[0] >= +now && slot[1] > slot[0]) upcomingHabits.push({ name: habit.name, start: slot[0], end: slot[1] });
    busy.push(slot);
  }
  const free = freeIntervals(windows, busy)
    .map(([start, end]) => [Math.max(earliest, Math.ceil(start / MINUTE) * MINUTE, change?.one?.from ?? 0),
      Math.min(end, change?.one?.to ?? Infinity)])
    .filter(([start, end]) => minutes(start, end) >= MIN_BLOCK);
  const capacity = (regularRest || one) && change?.window ? minutes(...change.window) : Math.max(0, limit - fixed);
  const available = rest ? 0 : Math.min(capacity, change?.one?.minutes ?? Infinity,
    free.reduce((sum, [start, end]) => sum + minutes(start, end), 0));
  // Free time outside the usual routine is only for an explicit, one-off start.
  // Keep it out of the automatic budget, forecasts and future days.
  const voluntaryWindows = +date <= +now && +now < tomorrow && !weekly?.date_overrides?.[key]
    && !change?.pause && !change?.window && !one && !change?.agent
    ? freeIntervals([[Math.ceil(+now / MINUTE) * MINUTE, tomorrow]], busy)
    : [];
  upcomingHabits.sort((a, b) => a.start - b.start);
  return { key, date, weekly, preference, rest, pendingHabit: upcomingHabits.length > 0, upcomingHabits, voluntaryWindows,
    free, openWindows: free.map((range) => [...range]), fixed, available, planned: 0, blocks: [] };
}

function collectProjects(input, work, forecasts) {
  const projects = new Map();
  for (const task of input.tasks) {
    const key = task.kind + ':' + task.id;
    const done = work.get(key);
    const estimate = Math.max(MIN_BLOCK, Math.round((Number(task.estimated_hours) || input.default_task_duration || 1) * 60));
    const spent = Math.floor(((task.previous_seconds || 0) + (done?.seconds || 0)) / 60);
    // Historical time is informational. Only an explicit revision changes unfinished work.
    const remaining = Math.max(MIN_BLOCK, Number(task.remaining_minutes) || estimate);
    const booked = Math.min(remaining, done?.booked || 0);
    const project = projects.get(task.project_id) || {
      id: task.project_id, name: task.project_name, priority: priority[task.priority] || 2,
      hasOutline: Boolean(task.project_has_outline),
      start: task.start_date, due: task.end_date, items: [], remaining: 0, spent: 0, booked: 0,
      blocked: 0, late: 0, unplaced: 0, planned: 0, byDate: new Map(), bookedByDate: new Map(),
    };
    project.spent += spent;
    project.remaining += remaining;
    project.booked += booked;
    const reservation = done?.reservation;
    forecasts.set(key, {
      task, key, remaining, booked, reservation,
      blocked: Boolean(task.blocking_tasks?.length),
      finish: booked ? reservation.to : null,
      unplaced: remaining - booked, today: [],
    });
    if (booked) {
      const reservedDay = keyOf(new Date(reservation.from));
      project.bookedByDate.set(reservedDay, (project.bookedByDate.get(reservedDay) || 0) + booked);
    }
    if (booked && project.due && keyOf(new Date(reservation.to - 1)) > project.due) project.late += booked;
    if (task.blocking_tasks?.length) {
      project.blocked += remaining - booked;
    } else if (remaining > booked) {
      const deferred = task.defer_until ? +new Date(task.defer_until) : 0;
      const earliest = Math.ceil(Math.max(reservation?.to || 0, deferred || 0) / MINUTE) * MINUTE;
      project.items.push({ task, key, remaining: remaining - booked, spent, estimate, reservation, earliest });
    }
    projects.set(project.id, project);
  }
  const list = [...projects.values()];
  for (const project of list) {
    project.items.sort((a, b) => (a.task.phase_order || 0) - (b.task.phase_order || 0)
      || (a.task.parent_order || 0) - (b.task.parent_order || 0)
      || (a.task.order || 0) - (b.task.order || 0) || a.task.id - b.task.id);
  }
  return list.sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999')
    || (b.start || '').localeCompare(a.start || '') || b.priority - a.priority || a.id - b.id);
}

// Use the deadline as the outer bound. Fill the least loaded eligible days first, including
// fixed work and earlier deadlines in their load. Assign task titles chronologically afterwards.
function distribute(days, total, early) {
  const shares = new Map();
  let remaining = total;
  while (remaining >= MIN_BLOCK) {
    let best = null;
    let lowest = Infinity;
    for (const day of days) {
      const allocated = shares.get(day) || 0;
      if (day.available - day.planned - allocated < MIN_BLOCK) continue;
      if (early) {
        best = day;
        break;
      }
      const load = (day.fixed + day.planned + allocated + MIN_BLOCK) / (day.fixed + day.available);
      if (load < lowest) {
        best = day;
        lowest = load;
      }
    }
    if (!best) break;
    const allocated = shares.get(best) || 0;
    let share = Math.min(remaining <= 45 ? remaining : 30, best.available - best.planned - allocated);
    if (remaining > share && remaining - share < MIN_BLOCK && remaining >= 2 * MIN_BLOCK) share = remaining - MIN_BLOCK;
    shares.set(best, allocated + share);
    remaining -= share;
  }
  return shares;
}

function place(day, project, item, allowance, whole = false) {
  if (item.remaining < MIN_BLOCK || allowance < MIN_BLOCK) return 0;
  for (const range of day.free) {
    const start = Math.max(range[0], item.earliest);
    const room = Math.min(minutes(start, range[1]), day.available - day.planned);
    if (whole && room < item.remaining) continue;
    let size = Math.min(room, item.remaining, allowance);
    if (size < item.remaining && item.remaining - size < MIN_BLOCK) {
      // Keep the last piece usable, including for estimates like 50 or 75 minutes.
      size = room >= item.remaining ? item.remaining : item.remaining - MIN_BLOCK;
    }
    if (size < MIN_BLOCK) continue;
    const end = start + size * MINUTE;
    const previous = day.blocks.at(-1);
    if (previous?.key === item.key && previous.end === start) {
      previous.end = end;
      previous.minutes += size;
    } else {
      day.blocks.push({ ...item, start, end, minutes: size });
    }
    if (start > range[0] && minutes(range[0], start) >= MIN_BLOCK) {
      day.free.splice(day.free.indexOf(range), 0, [range[0], start]);
    }
    range[0] = end;
    item.remaining -= size;
    day.planned += size;
    project.planned += size;
    if (project.due && day.key > project.due) project.late += size;
    project.byDate.set(day.key, (project.byDate.get(day.key) || 0) + size);
    return size;
  }
  return 0;
}

function allocate(project, days, early) {
  const total = project.items.reduce((sum, item) => sum + item.remaining, 0);
  if (!total || !days.length) return;
  // Keep short work together whenever there is a continuous gap before the deadline.
  const pending = project.items.filter((item) => item.remaining > 0);
  if (pending.length === 1 && total <= 90) {
    const [item] = pending;
    const eligible = days.filter((day) => day.available - day.planned >= total &&
      day.free.some(([from, to]) => minutes(Math.max(from, item.earliest), to) >= total));
    if (eligible.length) {
      const load = (day) => (day.fixed + day.planned) / (day.fixed + day.available);
      const best = early ? eligible[0] : eligible.reduce((a, b) => load(b) < load(a) ? b : a);
      if (place(best, project, item, total, true)) return;
    }
  }
  const shares = distribute(days, total, early);
  for (const day of days) {
    let left = shares.get(day) || 0;
    for (const item of project.items) {
      if (left < MIN_BLOCK) break;
      let used;
      while ((used = place(day, project, item, left))) left -= used;
    }
  }
  // Small gaps or an earlier booking may prevent a day's target fitting exactly.
  for (const item of project.items) {
    if (!item.remaining) continue;
    for (const day of days) {
      while (item.remaining >= MIN_BLOCK && place(day, project, item, item.remaining)) { /* consume separate gaps */ }
      if (!item.remaining) break;
    }
  }
}

// An explicit checklist controls only today's flexible time. Bookings, breaks and
// deferrals are already excluded from the available windows, including on reload.
function placeSelection(day, projects, selection, forecasts, ordered = false) {
  const candidates = new Map();
  for (const project of projects) {
    if (project.start && project.start > day.key) continue;
    for (const item of project.items) candidates.set(item.key, { project, item });
  }
  for (const { key, minutes: requested } of selection) {
    const candidate = candidates.get(key);
    if (!candidate) continue;
    candidates.delete(key);
    const { project, item } = candidate;
    const forecast = forecasts.get(key);
    let left = Math.min(item.remaining, requested - forecast.booked);
    // If an estimate changed since selection, never exceed the user's chosen time
    // just to absorb a final piece that is too small to schedule on its own.
    if (left < item.remaining) left = Math.min(left, item.remaining - MIN_BLOCK);
    if (left < MIN_BLOCK) continue;
    // A proposed route has an explicit order. Use the next eligible gap, so
    // that a later step cannot jump ahead of a longer first step.
    if (ordered) item.earliest = Math.max(item.earliest, day.blocks.at(-1)?.end || 0);
    if (!ordered && left === item.remaining && left <= 90 && place(day, project, item, left, true)) continue;
    let used;
    while ((used = place(day, project, item, left))) left -= used;
  }
}

// A route remembers the destination. The next steps are resolved from live work
// every time, including tasks newly unblocked by completing a previous step.
function placeRoute(day, projects, route) {
  const stops = route.ids.map((id) => projects.find((project) => project.id === id))
    .filter((project) => project && (!project.start || project.start <= day.key));
  const visit = (project, budget) => {
    for (const item of project.items) {
      if (budget < MIN_BLOCK) break;
      if (route.phaseId && item.task.phase_id !== route.phaseId) continue;
      if (item.remaining <= budget && item.remaining <= 90) {
        const whole = place(day, project, item, item.remaining, true);
        if (whole) {
          budget -= whole;
          continue;
        }
      }
      while (budget >= MIN_BLOCK && item.remaining >= MIN_BLOCK) {
        const limit = budget < item.remaining ? Math.min(budget, item.remaining - MIN_BLOCK) : budget;
        const used = place(day, project, item, limit);
        if (!used) break;
        budget -= used;
      }
    }
  };
  // Keep a share for the second project, then return any unused minutes to the first.
  if (stops.length === 2) {
    const half = Math.floor(day.available / (2 * MIN_BLOCK)) * MIN_BLOCK;
    const second = stops[1].items.reduce((sum, item) => sum + item.remaining, 0);
    visit(stops[0], day.available - Math.min(second, half));
    visit(stops[1], day.available - day.planned);
  }
  if (stops[0]) visit(stops[0], day.available - day.planned);
}

function finishForecasts(days, projects, forecasts) {
  for (const day of days) {
    day.blocks.sort((a, b) => a.start - b.start);
    for (const block of day.blocks) {
      const row = forecasts.get(block.key);
      if (day === days[0]) row.today.push(block);
      row.unplaced -= block.minutes;
      row.finish = Math.max(row.finish || 0, block.end);
    }
  }
  const byProject = new Map(projects.map((project) => [project.id, project]));
  for (const row of forecasts.values()) {
    // A block finishing does not imply the task finishes. A partial allocation has no ETA.
    if (row.unplaced > 0 || row.blocked) row.finish = null;
    const project = byProject.get(row.task.project_id);
    project.finish = !row.finish || project.finish === null ? null : Math.max(project.finish || 0, row.finish);
  }
}

function allocatePlan(input, now, selected, todayTasks, route, early) {
  const today = startOfDay(now);
  const events = input.events.filter((event) => event.status !== 'canceled')
    .map((event) => ({ ...event, from: +new Date(event.start_time), to: +new Date(event.end_time) }));
  const forecasts = new Map();
  const projects = collectProjects(input, readWork(events, now), forecasts);
  const remainingByTask = new Map(projects.flatMap((project) => project.items.map((item) => [item.key, item.remaining])));
  const weekly = new Map(input.daily_preferences.map((pref) => [pref.day_of_week, pref]));
  const offset = (date) => differenceInCalendarDays(date, today);
  const daysWanted = projects.reduce((length, project) => {
    const end = parseScheduleDateParam(project.due);
    return end ? Math.max(length, offset(end) + 8) : length;
  }, Math.max(28, offset(selected) + 7));
  const days = Array.from({ length: Math.min(MAX_DAYS, daysWanted) }, (_, index) => {
    const date = addDays(today, index);
    return makeDay(date, weekly.get(getDayOfWeek(date)), events, input.habits || [], now, index === 0 ? input.todayChange : null);
  });
  const start = days[0].key;
  const horizon = days.at(-1).key;
  // A missed deadline must not push still-achievable commitments past their deadlines.
  const dueRank = (project) => !project.due ? 2 : project.due < start ? 1 : 0;
  projects.sort((a, b) => dueRank(a) - dueRank(b));
  if (todayTasks) placeSelection(days[0], projects, todayTasks, forecasts, Boolean(input.todayChange?.agent));
  else if (route && route.kind !== 'pace') placeRoute(days[0], projects, route);
  else if (!route && input.todayChange?.priority) placeRoute(days[0], projects, { ids: [input.todayChange.priority] });
  const fromTomorrow = days.slice(1);
  const paced = route?.kind === 'pace' ? new Set(route.ids) : null;
  const flexibleDays = (project) => todayTasks || (route && !paced?.has(project.id)) ? fromTomorrow : days;
  for (const project of projects) {
    if (project.start && project.start > horizon) continue;
    const available = flexibleDays(project).filter((day) => day.available && (!project.start || day.key >= project.start));
    const deadline = project.due && project.due >= start ? project.due : days[6].key;
    const before = available.filter((day) => day.key <= deadline);
    project.daysLeft = before.length;
    allocate(project, before, early);
  }
  // Late work can use spare time only after all on-time commitments have been considered.
  for (const project of projects) {
    const deadline = project.due && project.due >= start ? project.due : days[6].key;
    const overflow = flexibleDays(project).filter((day) => day.available && day.key > deadline && (!project.start || day.key >= project.start));
    // Viewing a later month must not shift this week's spillover into that month.
    for (let i = 0; i < overflow.length && project.items.some((item) => item.remaining >= MIN_BLOCK); i += 5) {
      allocate(project, overflow.slice(i, i + 5), early);
    }
    project.unplaced = project.items.reduce((sum, item) => sum + item.remaining, 0);
    project.shortfall = project.due && project.due <= horizon ? project.late + project.unplaced : 0;
  }
  finishForecasts(days, projects, forecasts);
  return { days, projects, horizon, remainingByTask, forecasts, todayTasks, route, now };
}

function planWithDeadlines(input, now, selected, todayTasks, route) {
  const proposed = allocatePlan(input, now, selected, todayTasks, route, false);
  const due = proposed.projects.filter((project) => project.due >= proposed.days[0].key);
  if (!due.some((project) => project.shortfall)) return proposed;

  // Spreading work can consume a later project's only eligible days. Prefer the earlier
  // layout only if it saves time before a deadline without worsening any other deadline.
  const earlier = allocatePlan(input, now, selected, todayTasks, route, true);
  const deficits = new Map(earlier.projects.map((project) => [project.id, project.shortfall]));
  const improves = due.some((project) => deficits.get(project.id) < project.shortfall);
  if (improves && due.every((project) => deficits.get(project.id) <= project.shortfall)) {
    return { ...earlier, protectedDeadline: true };
  }
  return proposed;
}

export function worsensDeadline(original, proposed) {
  const today = original.days[0].key;
  const shortfalls = new Map(original.projects.map((p) => [p.id, p.shortfall]));
  return proposed.projects.some((p) => p.due >= today && p.shortfall > shortfalls.get(p.id));
}

export function buildRollingPlan(input, now = new Date(), selected = now, todayTasks = null, route = null) {
  const plan = planWithDeadlines(input, now, selected, todayTasks, route);
  const day = plan.days[0];
  if (todayTasks || route || input.todayChange?.priority || day.planned || day.available < MIN_BLOCK) return plan;
  // Keeping a task whole on a later day can leave a useful gap empty today.
  // Offer a first step directly if it doesn't jeopardize another deadline.
  const next = todayChoices(plan).find((row) => !row.fixed);
  if (!next) return plan;
  const todayChange = { ...input.todayChange, priority: next.task.project_id };
  const alternative = planWithDeadlines({ ...input, todayChange }, now, selected, null, null);
  return alternative.days[0].planned && !worsensDeadline(plan, alternative) ? alternative : plan;
}
