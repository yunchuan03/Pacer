import { format, isSameDay } from 'date-fns';
import { buildRollingPlan } from './rollingPlan';
import { duration, finishTime, todayChoices } from './taskForecast';

const compact = (value) => value?.trim().replace(/\s+/g, ' ');
const nameOf = (project) => compact(project.name) || '当前项目';
const clock = (time) => format(time, 'HH:mm');
const todayEnd = (end, now) => end && isSameDay(end - 1, now);

export function routeKey(route) {
  return route ? [route.kind, ...route.ids, route.phaseId].join('/') : '';
}

function describeStop(plan, project, blocks) {
  const { now } = plan;
  const name = nameOf(project);
  const minutes = blocks.reduce((sum, block) => sum + block.minutes, 0);
  const task = blocks.at(-1).task;
  const phase = compact(task.phase_title);
  const phases = new Map();
  for (const row of plan.forecasts.values()) {
    if (row.task.project_id !== project.id || !row.task.phase_id) continue;
    const last = phases.get(row.task.phase_id);
    phases.set(row.task.phase_id, !row.finish || last === null ? null : Math.max(last || 0, row.finish));
  }
  const phaseFinish = phases.get(task.phase_id) ?? null;
  const finishes = !project.hasOutline && todayEnd(project.finish, now);
  const milestone = todayEnd(phaseFinish, now);
  const phaseOnly = phase && (project.hasOutline || !project.finish);
  const target = phaseOnly ? phase : name;
  const end = phaseOnly ? phaseFinish : project.hasOutline ? null : project.finish;
  // The day may finish one phase and start another. Only promise the deliverable
  // of a phase whose last outstanding step actually fits today.
  const checkpoint = blocks.findLast((block) => todayEnd(phases.get(block.task.phase_id), now))?.task;
  const outcome = compact(checkpoint?.phase_deliverable) || compact(checkpoint?.phase_title);
  const title = finishes ? '今天完成「' + name + '」'
    : milestone ? '完成「' + phase + '」' : '推进「' + name + '」' + (phase ? '的' + phase : '');
  return { name, title, project, minutes, phase, outcome: outcome || null, end, target, milestone,
    reachesGoal: Boolean(finishes || checkpoint),
    start: clock(blocks[0].start),
    finish: end ? '预计' + finishTime(end, now) + ' 完成' :
      project.blocked ? '等待前置任务完成' : project.hasOutline ? '后续阶段待展开' : '暂时无法估算完成时间',
  };
}

// Only use real blocks to describe a journey. Two different preferences can yield
// exactly the same day, especially when the calendar has only one usable gap.
export function describeRoute(plan, route) {
  const day = plan.days[0];
  const projects = new Map(plan.projects.map((project) => [project.id, project]));
  const grouped = new Map();
  const progress = new Map();
  for (const block of day.blocks) {
    const id = block.task.project_id;
    if (!grouped.has(id)) grouped.set(id, []);
    grouped.get(id).push(block);
    const key = id + '/' + (block.task.phase_id || '');
    progress.set(key, (progress.get(key) || 0) + block.minutes);
  }
  if (!grouped.size) return null;
  const stops = [...grouped].map(([id, blocks]) => describeStop(plan, projects.get(id), blocks));
  const [first, second] = stops;
  const title = !second ? first.title : stops.length === 2
    ? '先做「' + first.name + '」，再做「' + second.name + '」'
    : '从「' + first.name + '」开始，推进 ' + stops.length + ' 个项目';
  const deficit = plan.projects.reduce((sum, project) => sum + (project.due >= day.key ? project.shortfall : 0), 0);
  return {
    route, key: routeKey(route), title, stops, projects, deficit, week: plan.days.slice(0, 7),
    signature: JSON.stringify([...progress].sort()),
    from: clock(day.blocks[0].start), to: clock(day.blocks.at(-1).end),
    minutes: day.planned, time: duration(day.planned), now: plan.now,
  };
}

function consequence(option, recommended) {
  const reference = recommended.projects;
  const today = format(option.now, 'yyyy-MM-dd');
  const projects = [...option.projects.values()];
  const late = projects.find((p) => p.due >= today && p.shortfall > (reference.get(p.id)?.shortfall || 0))
    || projects.find((p) => p.due >= today && p.shortfall && option.stops.some((stop) => stop.project.id === p.id));
  if (late) return { warning: true, text: '「' + nameOf(late) + '」截止前还差 ' + duration(late.shortfall) };
  const delayed = projects.find((p) => !p.hasOutline && p.finish && reference.get(p.id)?.finish &&
    p.finish > reference.get(p.id).finish && !option.stops.some((stop) => stop.project.id === p.id));
  if (delayed) return { text: '相比推荐，「' + nameOf(delayed) + '」将推迟到' + finishTime(delayed.finish, option.now) };
  return null;
}

// Bound the number of simulations independently of the number of tasks. A route
// can concentrate on a destination, stop at a milestone or make room for two goals.
export function dayRoutes(input, current, destination = null) {
  const { now } = current;
  const base = current.route || current.todayTasks ? buildRollingPlan(input, now) : current;
  if (base.days[0].rest || base.days[0].available < 15) return [];
  const eligible = todayChoices(base).filter((row) => !row.fixed);
  const ids = new Set(eligible.map(({ task }) => task.project_id));
  const candidates = base.projects.filter((project) => ids.has(project.id));
  if (!candidates.length) return [];
  const preferred = candidates.find((project) => project.id === destination);
  if (preferred) candidates.sort((a, b) => Number(b === preferred) - Number(a === preferred));
  const options = [];
  const add = (route, plan = buildRollingPlan(input, now, now, null, route)) => {
    const option = describeRoute(plan, route);
    if (!option || (route.kind === 'pair' && option.stops.length < 2)) return;
    const existing = options.findIndex((other) => other.signature === option.signature);
    if (existing < 0) options.push(option);
    // The same timetable can mean different things after an early finish.
    // Prefer a named destination over a general pace so it remains the stopping point.
    else if (route.phaseId || options[existing].route.kind === 'pace') options[existing] = option;
  };
  const idsToday = [...new Set(base.days[0].blocks.map((block) => block.task.project_id))];
  if (idsToday.length) add({ kind: 'pace', ids: idsToday }, base);
  const [first, second] = candidates;
  add({ kind: 'goal', ids: [first.id] });
  if (second) {
    if (idsToday.length !== 2 || (preferred && !idsToday.includes(preferred.id))) add({ kind: 'pair', ids: [first.id, second.id] });
    add({ kind: 'goal', ids: [second.id] });
  } else {
    const stages = first.items.filter((item) => item.task.phase_id);
    const phaseId = stages[0]?.task.phase_id;
    if (phaseId && stages.some((item) => item.task.phase_id !== phaseId)) {
      add({ kind: 'goal', ids: [first.id], phaseId });
    }
  }
  // Protect deadlines first. Among equally safe routes, prefer reaching an
  // actual milestone over starting work on several projects without finishing one.
  const reached = (option) => option.stops.filter((stop) => stop.reachesGoal).length;
  const rank = (option) => option.stops.length === 2 ? 0 : option.stops.length === 1 ? 1 : 2;
  options.sort((a, b) => a.deficit - b.deficit || reached(b) - reached(a) || rank(a) - rank(b));
  const recommended = options[0];
  if (!recommended) return [];
  const active = current.route && describeRoute(current, current.route);
  const routes = [recommended];
  const include = (option) => {
    if (option && !routes.some((item) => item.signature === option.signature)) routes.push(option);
  };
  const solo = (id) => options.find((option) => option.route.kind === 'goal' && option.route.ids[0] === id)
    || options.find((option) => option.stops.length === 1 && option.stops[0].project.id === id);
  if (preferred) include(solo(preferred.id));
  include(active);
  if (second) {
    include(solo(first.id));
    include(solo(second.id));
  }
  options.forEach(include);
  return routes.slice(0, 3).map((option) => {
    const selected = option.signature === active?.signature;
    return { ...option, route: selected ? current.route : option.route, active: selected,
      preferred: Boolean(preferred && option === solo(preferred.id)),
      recommended: option === recommended, impact: consequence(option, recommended) };
  });
}
