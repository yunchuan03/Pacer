import { addDays, format, startOfDay } from 'date-fns';
import { requestScheduleTurn } from '@/services/aiAssistService';
import { loadAgentContext } from './agentMemory';
import { adjustedPlan, changeForToday, deadlineChoice, trialPlan, withoutAgent } from './dayChange';
import { buildDateWithTime } from './scheduleEventUtils';
import { roundUpToFiveMinutes } from './scheduleSlots';
import { todayChoices } from './taskForecast';

const clock = (date) => format(date, 'HH:mm');
const turns = 4;
const tools = {
  inspect: '{"action":"inspect","projectId":1} 查看指定项目今天可做的任务及阶段，必要时先查。',
  simulate: '{"action":"simulate","routes":[{"steps":[{"key":"task:1","minutes":30}],"avoid":[["14:00","18:00"]]}]} 每次试排1至3条自己制定的路线。按执行顺序列出今天要做的1至12步，每步至少15分钟，不重复，不超剩余量。用 avoid 表示用户要留出的时间段。singleStepMax30 为真时只选一件，最多30分钟。其余工作自动分配到未来。根据反馈缩短、换序或更换任务。',
  choose: '{"action":"choose","option":1,"reason":"给用户一句具体的取舍理由"} 只能选择试排通过的编号。优先尊重当前意愿和重要承诺，考虑精力、过往行为和已完成进度。历史是计划时段的完成分布，不能当作实际工作时长。无需填满日程。不要复述私密记忆。最后一轮必须选择或保留原方案。',
  keep: '{"action":"keep"} 原路线已合适或所有选择均不安全时保留。明确提出变化时尽量试排。',
  clarify: '{"action":"clarify","question":"一句简短问题"} 仅涉及无法推断的关键承诺时询问，不要询问系统能算出的信息。',
};

function publicTask(row) {
  return { key: row.key, projectId: row.task.project_id, title: (row.task.title || '').slice(0, 80),
    phase: row.task.phase_title?.slice(0, 50), remaining: row.remaining,
    earliest: row.task.defer_until ? clock(new Date(row.task.defer_until)) : undefined };
}

function summarize(plan) {
  return plan.days[0].blocks.slice(0, 16).map((block) => ({
    key: block.key, from: clock(block.start), to: clock(block.end), minutes: block.minutes,
  }));
}

function proposal(route, now, allowed, single) {
  if (!Array.isArray(route?.steps) || !route.steps.length || route.steps.length > (single ? 1 : 12)) return null;
  const steps = [];
  for (const step of route.steps) {
    if (!allowed.has(step?.key) || !Number.isSafeInteger(step.minutes) || (single && step.minutes > 30)) return null;
    steps.push({ key: step.key, minutes: step.minutes });
  }
  const away = [];
  if (route.avoid != null) {
    if (!Array.isArray(route.avoid) || route.avoid.length > 4) return null;
    for (const interval of route.avoid) {
      if (!Array.isArray(interval) || interval.length !== 2 ||
        interval.some((value) => typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value))) return null;
      const [from, to] = interval.map((value) => +buildDateWithTime(now, value));
      if (from >= to) return null;
      away.push([from, to]);
    }
  }
  return { steps, away };
}

// The provider can ask the planner to observe, simulate and revise. The only
// result that can escape this loop is an already simulated, local proposal.
export async function runScheduleAgent({
  input, now, choice, change, instruction = '', intention, settings, signal,
  turn = requestScheduleTurn, readContext = loadAgentContext,
}) {
  const check = () => {
    if (signal?.aborted) throw new Error('规划已取消。');
  };
  check();
  if (!settings.enabled || input.auto_schedule_enabled === false ||
    navigator.onLine === false) throw new Error('AI 助理未启用或当前离线，已保留本地安排。');
  let context = withoutAgent(change);
  let single = intention?.type === 'single';
  if (['window', 'minutes', 'away'].includes(intention?.type)) {
    context = changeForToday(input, now, choice, context, intention);
    if (context.one) return { change: context };
  }
  let base = adjustedPlan(input, now, now, choice, context);
  const today = base.days[0];
  const outsideHours = today.rest || (today.available < 15 && today.voluntaryWindows.length > 0);
  if (outsideHours && intention?.type === 'goal') single = true;
  if (outsideHours && single && !context?.pause && !context?.window) {
    context = { ...context, window: [+roundUpToFiveMinutes(now), +addDays(startOfDay(now), 1)] };
    base = adjustedPlan(input, now, now, choice, context);
  }
  if (base.todayTasks || base.route || context?.priority || context?.pause || base.days[0].rest) {
    throw new Error('已保留你指定的路线或休息时间。可以直接调整时间。');
  }
  const keep = () => {
    if (single) return { change: changeForToday(input, now, choice, change, intention) };
    return { change: context, keep: true };
  };
  if (deadlineChoice(base) || base.days[0].available < 15) return keep();
  const rows = todayChoices(base).filter((row) => !row.fixed);
  // A goal mentioned in a sentence need not be the only one to work on.
  // Energy, competing priorities and workload belong to the agent.
  const exclusive = intention?.type === 'goal' && (single || /只做|只想|只搞|全力/.test(instruction));
  const eligible = rows.filter(({ task }) => !exclusive || task.project_id === intention.id);
  if (!eligible.length) throw new Error('今天没有适合这次调整的任务，已保留原安排。');
  const keys = new Set(eligible.map((row) => row.key));
  const { progress, history } = await readContext(settings, now);
  check();
  const candidates = new Set(eligible.map((row) => row.task.project_id));
  const day = base.days[0];
  const projects = base.projects.filter((p) => candidates.has(p.id)).slice(0, 40).map((p) => ({
    id: p.id, name: (p.name || '').slice(0, 60), due: p.due, priority: p.priority, remaining: p.remaining,
    blockedMinutes: p.blocked, shortfall: p.shortfall, progress: progress.get(p.id),
  }));
  const observations = [];
  const state = {
    tools, date: day.key, now: clock(now), instruction: instruction.slice(0, 300),
    preference: settings.preference, history, projects, tasks: eligible.slice(0, 20).map(publicTask),
    free: day.openWindows.slice(0, 20).map((gap) => gap.map(clock)),
    available: day.available, current: summarize(base), singleStepMax30: single, observations,
    previousRoute: change?.agent?.steps.map(({ key, minutes }) => ({
      key, minutes, stillAvailable: keys.has(key), remaining: base.forecasts.get(key)?.remaining,
    })),
  };
  const options = new Map();
  for (let i = 0; i < turns; i++) {
    check();
    const action = await turn({ ...state, turnsLeft: turns - i }, settings.recall, signal);
    check();
    if (action?.action === 'keep') return keep();
    if (action?.action === 'clarify' && typeof action.question === 'string') {
      throw new Error(action.question.trim().slice(0, 80) || '请说明需要保留的安排。');
    }
    if (action?.action === 'inspect') {
      const tasks = eligible.filter(({ task }) => task.project_id === action.projectId).slice(0, 16).map(publicTask);
      observations.push({ action: 'inspect', tasks });
      continue;
    }
    if (action?.action === 'simulate' && Array.isArray(action.routes) && action.routes.length <= 3) {
      const results = action.routes.map((route) => {
        const agent = proposal(route, now, keys, single);
        if (!agent) return { error: '请使用可用的任务、分钟数和时间范围，遵守只做一件的限制。' };
        const trial = trialPlan(input, base, agent);
        if (!trial.plan) return { steps: agent.steps, ...trial };
        const option = options.size + 1;
        const plan = trial.plan;
        if (single && plan.days[0].blocks.length !== 1) return { error: '需要一段连续的时间。' };
        options.set(option, { agent, plan });
        const impacted = plan.projects.filter((p) => p.byDate.has(day.key) || p.shortfall);
        return { option, schedule: summarize(plan), reserved: agent.away.map((gap) => gap.map(clock)),
          unused: day.available - plan.days[0].planned,
          goals: impacted.slice(0, 6).map((p) => ({ id: p.id, shortfall: p.shortfall,
            finish: p.finish && !p.hasOutline ? format(p.finish, 'MM-dd HH:mm') : null })) };
      });
      observations.push({ action: 'simulate', results });
      continue;
    }
    if (action?.action === 'choose' && options.has(action.option)) {
      const { agent, plan } = options.get(action.option);
      const reason = typeof action.reason === 'string' && action.reason.trim().replace(/\s+/g, ' ').slice(0, 48);
      if (single) {
        const [block] = plan.days[0].blocks;
        const one = { key: block.key, minutes: block.minutes, from: block.start, to: block.end };
        return { change: { ...context, one, window: [one.from, one.to] } };
      }
      // User-requested exclusions must survive a completed or newly blocked
      // step. Automatic suggestions alone cannot change the user's availability.
      const preserve = instruction.trim() && agent.away.length;
      const constraints = preserve ? { ...context, away: [...(context?.away || []), ...agent.away] } : context;
      return { change: { ...constraints, agent: { steps: agent.steps, away: preserve ? [] : agent.away,
        reason: reason || '已按今天的空档调整顺序' } } };
    }
    throw new Error('AI 没有选中已验证的路线，已保留原安排。');
  }
  throw new Error('没有找到能兼顾截止日期和可用时间的路线，已保留原安排。');
}
