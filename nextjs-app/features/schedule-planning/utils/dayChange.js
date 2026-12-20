import { addDays, format, startOfDay } from 'date-fns';
import { buildDateWithTime } from './scheduleEventUtils';
import { roundUpToFiveMinutes } from './scheduleSlots';
import { buildRollingPlan, worsensDeadline } from './rollingPlan';
import { pickSingleStep, todayChoices } from './taskForecast';
import { voluntaryStep } from './nextStep';

const minute = 60000;
const tomorrow = (now) => +addDays(startOfDay(now), 1);
const at = (now, time) => +buildDateWithTime(now, time);
const compact = (value) => value.toLowerCase().replace(/[\s，。！]/g, '');
const namedPeriods = { 上午: ['00:00', '12:00'], 下午: ['12:00', '18:00'], 晚上: ['18:00', null] };

// Resolve only unambiguous, same-day changes locally. Never retain the sentence.
export function readIntention(text, projects) {
  const phrase = compact(text);
  if (!phrase || /明天|后天|下周|每天|每周|昨天/.test(phrase)) return null;
  if (/就这样|就到这|收工|今天不做了|今天不干了|今天休息|今天不想工作/.test(phrase)) return { type: 'stop' };
  const period = Object.keys(namedPeriods).find((name) => phrase.includes(name));
  const busy = /有事|没空|不方便|开会|占用|不排|出去|有安排/.test(phrase);
  const range = phrase.match(/(\d{1,2})[:：](\d\d)(?:到|至|[-–~～])(\d{1,2})[:：](\d\d)/);
  if (range) {
    const time = (hour, minutes) => (/下午|晚上/.test(period) && Number(hour) < 12 ? Number(hour) + 12 : hour) + ':' + minutes;
    return { type: busy ? 'away' : 'window', start: time(range[1], range[2]), end: time(range[3], range[4]) };
  }
  if (period && busy) return { type: 'away', period };
  if (/先停|暂停|等会再|临时有事|先忙别的/.test(phrase)) return { type: 'pause' };
  if (busy) return null;
  const length = phrase.match(/(\d+)(分钟|小时)/);
  const minutes = /半小时|半个小时/.test(phrase) ? 30 : /一小时|一个小时/.test(phrase) ? 60
    : length ? Number(length[1]) * (length[2] === '小时' ? 60 : 1) : null;
  if (minutes != null && !/之后|以后|后再|回来|休息|有事|没空|开会|出门|要走/.test(phrase)) return { type: 'minutes', minutes };
  if (/有点累|好累|很累|轻松点|轻一点|没精神|状态不好/.test(phrase)) return { type: 'light' };
  if (/不想|不要|不用|别做|不做/.test(phrase)) return null;
  const words = phrase.replace(/今天|我想|全力|专注|优先|先做|想做|想|主攻|准备|只做|搞|推进|处理/g, '');
  const matches = projects.filter(({ name }) => name && (phrase.includes(compact(name))
    || (words.length >= 2 && compact(name).includes(words))));
  if (matches.length === 1) return { type: 'goal', id: matches[0].id };
  if (/做点事|干点活|干活|做一件|做点活|想工作|做点工作/.test(phrase)) return { type: 'single' };
  return null;
}

export function withoutAgent(change) {
  if (!change?.agent && !change?.ai) return change;
  const local = { ...change };
  delete local.agent;
  // Migrate recommendations from the old single-project selector.
  if (local.ai) {
    delete local.ai;
    delete local.priority;
  }
  return Object.keys(local).length ? local : null;
}

export function adjustedPlan(input, now, selected, choice, change) {
  if (change?.ai) change = withoutAgent(change);
  if (change?.agent) {
    const base = adjustedPlan(input, now, selected, choice, withoutAgent(change));
    return trialPlan(input, base, change.agent, selected).plan || base;
  }
  const inputs = change ? { ...input, todayChange: change } : input;
  const tasks = change?.one ? (change.one.finished ? [] : [change.one]) : change?.priority || change?.goal ? null : choice?.tasks;
  const route = change?.one || change?.priority ? null
    : change?.goal ? { kind: 'goal', ids: [change.goal] } : choice?.route;
  const result = buildRollingPlan(inputs, now, selected, tasks, route);
  return { ...result, inputs, change };
}

// Run the same checks in the model loop, on acceptance and on every live
// calendar refresh. The model never supplies a calendar entry or a task status.
export function trialPlan(input, base, agent, selected = base.now) {
  if (input.auto_schedule_enabled === false || base.days[0].rest || base.change?.one || base.change?.priority
    || base.todayTasks || base.route || deadlineChoice(base)) return { error: '保留用户选择或已有的截止冲突。' };
  const { steps } = agent;
  const seen = new Set();
  for (const step of steps) {
    const row = base.forecasts.get(step.key);
    if (!row || row.blocked || row.reservation || row.task.start_date > base.days[0].key || seen.has(step.key)
      || !Number.isSafeInteger(step.minutes) || step.minutes < 15 || step.minutes > row.remaining) {
      return { error: '任务不可用、重复或时长无效', key: step.key };
    }
    seen.add(step.key);
  }
  const change = { ...base.change, agent };
  const inputs = { ...input, todayChange: change };
  const result = buildRollingPlan(inputs, base.now, selected, steps);
  const blocks = result.days[0].blocks;
  if (!blocks.length || steps.some(({ key, minutes }, i) => {
    const parts = result.forecasts.get(key).today;
    const previous = i && result.forecasts.get(steps[i - 1].key).today.at(-1);
    return parts.reduce((sum, block) => sum + block.minutes, 0) !== minutes ||
      (previous && parts[0].start < previous.end);
  })) return { error: '空档不足、顺序冲突或切分会留下不足 15 分钟的尾段，请缩短或换序。' };
  if (worsensDeadline(base, result)) {
    const before = new Map(base.projects.map((p) => [p.id, p.shortfall]));
    const risks = result.projects.filter((p) => p.due >= base.days[0].key && p.shortfall > before.get(p.id));
    return { error: '截止前缺口增加', risks: risks.map((p) => ({ id: p.id, missing: p.shortfall })).slice(0, 5) };
  }
  return { plan: { ...result, inputs, change } };
}

function offeredWindow(request, now) {
  const earliest = Math.ceil(+now / minute) * minute;
  const start = request.type === 'window' ? at(now, request.start) : earliest;
  const end = request.type === 'window' ? at(now, request.end)
    : Math.min(tomorrow(now), earliest + request.minutes * minute);
  if (!start || !end || end - Math.max(earliest, start) < 15 * minute) {
    throw new Error('今天还需要至少 15 分钟的空档，请调整时间。');
  }
  return [Math.max(earliest, start), end];
}

// Pin the identity and the end of the gap. Neither a clock tick nor a task
// disappearing upon completion may promote a second task into this session.
function singleStep(input, now, change, choice, light) {
  const trial = adjustedPlan(input, now, now, null, change);
  const day = trial.days[0];
  const allowed = light && choice?.tasks ? new Map(choice.tasks.map((item) => [item.key, item.minutes])) : null;
  const candidates = todayChoices(trial).filter((row) => !row.fixed && (!change.goal || row.task.project_id === change.goal)
    && (!allowed || allowed.has(row.key))
    && (!light || !choice?.route || (choice.route.ids.includes(row.task.project_id)
      && (!choice.route.phaseId || choice.route.phaseId === row.task.phase_id))));
  const rows = allowed ? candidates.map((row) => ({ ...row, limit: allowed.get(row.key) })) : candidates;
  const one = pickSingleStep(rows, day.openWindows, day.available, light);
  if (one) return { ...change, ...(change.window ? { window: [one.from, one.to] } : {}), one };
  throw new Error('暂时没有能放进空档的任务，原来的安排已保留。');
}

export function changeForToday(input, now, choice, current, request) {
  const change = { ...withoutAgent(current) };
  if (request.type === 'pause' || request.type === 'stop') return { ...change, pause: request.type };
  delete change.pause;
  if (request.type === 'resume') return Object.keys(change).length ? change : null;
  if (request.type === 'away') {
    const [start, end] = namedPeriods[request.period] || [request.start, request.end];
    const interval = [at(now, start), end ? at(now, end) : tomorrow(now)];
    if (!interval[0] || interval[0] >= interval[1]) throw new Error('请检查开始和结束时间。');
    if (interval[1] <= +now) throw new Error('这个时段已经过去，今天的安排没有变。');
    change.away = [...(change.away || []).filter(([from, to]) => from !== interval[0] || to !== interval[1]), interval];
    return change;
  }
  if (request.type === 'single' && request.offer) {
    // Recheck the exact card the user saw. Never silently substitute another
    // task, start after a new appointment, or persist task details locally.
    const fresh = voluntaryStep(adjustedPlan(input, now, now, choice, current));
    const shown = request.offer;
    if (!fresh || fresh.one.key !== shown.key || fresh.one.minutes !== shown.minutes
      || Math.abs(fresh.one.from - shown.from) > minute) {
      throw new Error('刚才的空档已变化，正在更新建议。');
    }
    const { one } = fresh;
    return { ...change, window: [one.from, one.to], one };
  }
  const normal = buildRollingPlan(input, now).days[0];
  delete change.one;
  if (request.type === 'minutes' || request.type === 'window') {
    change.window = offeredWindow(request, now);
    if (normal.rest || (request.minutes === 15 && !choice?.tasks && !choice?.route)) {
      return singleStep(input, now, change, choice, false);
    }
    return change;
  }
  if (request.type === 'single' || request.type === 'light') {
    if (request.type === 'single' && !change.window && normal.available < 15) {
      const offer = voluntaryStep(adjustedPlan(input, now, now, choice, change));
      if (offer) return { ...change, window: [offer.one.from, offer.one.to], one: offer.one };
    }
    if (normal.rest && !change.window) {
      if (request.type === 'light') throw new Error('今天已经留给休息了。');
      change.window = [+roundUpToFiveMinutes(now), tomorrow(now)];
    }
    return singleStep(input, now, change, choice, request.type === 'light');
  }
  if (request.type !== 'goal' && request.type !== 'priority') throw new Error('请换个说法，或直接选下面的操作。');
  delete change.goal;
  delete change.priority;
  delete change.ai;
  change[request.type] = request.id;
  if (normal.rest && request.type === 'goal') {
    if (!change.window) change.window = [+roundUpToFiveMinutes(now), tomorrow(now)];
    return singleStep(input, now, change, choice, false);
  }
  const trial = adjustedPlan(input, now, now, choice, change);
  if (!trial.days[0].blocks.some((block) => !block.reservation && block.task.project_id === request.id)) {
    throw new Error('这个目标今天没有合适的空档，已保留原来的安排。');
  }
  return change;
}

export function changeLabel(change) {
  if (change.pause) return change.pause === 'stop' ? '今天收工了' : '已暂停，回来再排';
  if (change.agent) return 'AI · ' + change.agent.reason;
  if (change.one) return '今天只做这一件';
  if (change.window) return '今天只排 ' + change.window.map((time) => format(time, 'HH:mm')).join('–');
  if (change.away?.length) {
    const [from, to] = change.away.at(-1);
    const period = Object.entries(namedPeriods).find(([, [start, end]]) =>
      from === at(from, start) && to === (end ? at(from, end) : tomorrow(from)));
    return (period?.[0] || format(from, 'HH:mm') + '–' + format(to, 'HH:mm')) + '不再加任务';
  }
  return '已调整今天的目标';
}

// Ask only if two real, individually achievable commitments compete for
// today's time. A blocked goal or an unavoidable delay is not a choice.
export function deadlineChoice(plan) {
  const day = plan.days[0];
  if (plan.route || plan.todayTasks || plan.change?.priority || !day.planned) return null;
  const due = plan.projects.filter((p) => p.due >= day.key && !p.blocked && !p.hasOutline);
  const safe = due.filter((p) => !p.shortfall && p.finish && p.byDate.has(day.key));
  if (!safe.length) return null;
  for (const other of due.filter((p) => p.shortfall && p.shortfall <= day.available).slice(0, 3)) {
    const alternative = adjustedPlan(plan.inputs, plan.now, plan.now, null, { ...plan.change, priority: other.id });
    const rescued = alternative.projects.find((p) => p.id === other.id);
    if (rescued.shortfall || !rescued.finish) continue;
    const lost = alternative.projects.find((p) => p.shortfall && safe.some((item) => item.id === p.id));
    if (!lost) continue;
    const first = safe.find((p) => p.id === lost.id);
    return [{ project: first, cost: other }, { project: rescued, cost: lost }];
  }
  return null;
}
