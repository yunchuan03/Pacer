'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { format } from 'date-fns';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getCurrentUserId } from '@/services/userSession';
import { pendingLabel, startLabel } from '@/utils/projectStatus';
import { getDeviceEndpoints } from '@/services/deviceEndpoints';
import { getProjects, updateProjectStatus, expandProjectPhase } from '@/services/projectService';
import { createTask } from '@/services/taskService';
import { nextStep, projectSuggestions } from '../utils/nextStep';
import { duration, finishTime } from '../utils/taskForecast';
import { findConflict, findOpenSlot } from '../utils/scheduleSlots';
import { getEventDurationMs, taskForEvent } from '../utils/scheduleEventUtils';
import TaskStepGuide from './TaskStepGuide';
import ScheduleQuickAdd from './ScheduleQuickAdd';

const clock = (time) => format(time, 'HH:mm');
const range = (slot) => clock(slot.start) + '–' + clock(slot.end);

function Prompt({ label, title, detail, guide, action, onClick, disabled, children }) {
  return (
    <div className="mx-auto flex w-full max-w-lg flex-col items-center gap-3 py-5 text-center">
      <div className="w-full space-y-2" aria-live="polite">
        {label ? <p className="text-sm tabular-nums text-ink-body">{label}</p> : null}
        <h2 className="break-words font-display text-2xl font-medium leading-snug text-ink sm:text-3xl">{title}</h2>
        {detail ? <p className="break-words text-sm leading-6 text-ink-body">{detail}</p> : null}
      </div>
      {guide}
      {action ? <Button type="button" disabled={disabled} className="mt-2 min-h-12 rounded-full px-6"
        onClick={onClick}>{action}</Button> : null}
      {children}
    </div>
  );
}

function ProjectPrompt({ schedule, disabled, onFocus, finished, recentProject, children }) {
  const { plan, retry } = schedule.planning;
  const [options, setOptions] = useState(null);
  const [index, setIndex] = useState(0);
  const [title, setTitle] = useState('');
  const [manual, setManual] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let disposed = false;
    getProjects(getCurrentUserId()).then((projects) => {
      if (disposed) return;
      const choices = projectSuggestions(projects, plan.day.key);
      setOptions(finished ? choices.filter((item) => item.type === 'phase' &&
        (item.project.id === recentProject || plan.route?.ids.includes(item.project.id))) : choices);
    }).catch(() => { if (!disposed) setOptions(false); });
    return () => { disposed = true; };
  }, [plan.inputs, plan.day.key, plan.route, finished, recentProject, revision]);

  if (options === null) return <p role="status">正在查看项目…</p>;
  if (!options) return <Prompt title="暂时读不到项目" action="重新加载" onClick={() => {
    setOptions(null);
    setRevision((value) => value + 1);
  }} />;
  if (!options.length) return children;
  const { project, type, phase } = options[index] || options[0];
  const locked = disabled || saving;
  const writeStep = type === 'first' || (phase && (manual || navigator.onLine === false || getDeviceEndpoints()?.provider === 'supabase'));
  const submit = async () => {
    if (locked || (writeStep && !title.trim())) return;
    setSaving(true);
    setError('');
    try {
      const result = type === 'resume' ? await updateProjectStatus(project.id, 'in_progress')
        : !writeStep ? await expandProjectPhase(project.id, phase.id)
        : await createTask({ project_id: project.id, phase_id: phase?.id, title: title.trim(), status: 'pending',
          estimated_hours: plan.inputs.default_task_duration || 1 });
      if (result?.error || !result?.data) throw new Error(result?.error || '保存失败，请重试。');
      setTitle('');
      schedule.dismissPhaseCompletedNotice?.();
      retry();
      onFocus();
    } catch (cause) {
      setError(cause.message);
      if (phase) setManual(true);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Prompt label={phase ? project.name + ' · 下一阶段' : type === 'resume' ? pendingLabel(project) + '的项目' : '给项目加上第一步'}
      title={phase?.title || project.name}
      detail={phase?.deliverable || (type === 'resume' ? '还有 ' + (project.total_tasks - project.completed_tasks) + ' 项任务，开始后会重新排程。' : null)}
      action={writeStep ? null : saving ? '处理中…' : phase ? '用 AI 拆成任务' : startLabel(project) + '这个项目'}
      onClick={submit} disabled={locked}>
      {writeStep ? (
        <form className="flex w-full gap-2" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          <Input aria-label="项目第一步" variant="boxed" className="min-h-12 min-w-0 flex-1" maxLength={255}
            placeholder="第一步想做什么？" value={title} disabled={saving} onChange={(event) => setTitle(event.target.value)} />
          <Button type="submit" disabled={!title.trim() || locked}>加入项目</Button>
        </form>
      ) : null}
      {phase && !writeStep ? <Button type="button" variant="ghost" className="min-h-12" disabled={locked}
        onClick={() => setManual(true)}>直接写第一步</Button> : null}
      {error ? <p className="text-sm text-seal" role="alert">{error}</p> : null}
      {options.length > 1 && !title ? <Button type="button" variant="ghost" className="min-h-12" disabled={locked}
        onClick={() => { setManual(false); setError(''); setIndex((index + 1) % options.length); }}>换个项目</Button> : null}
    </Prompt>
  );
}

export default function ScheduleSuggestion({ schedule, agenda, mobile, adding, onDateChange, onFocus, onFollow, onRoutes, onStart, quickAdd, stepGuides }) {
  const { planning, busy, currentDate, events, preference } = schedule;
  const plan = planning?.plan;
  const disabled = busy || planning?.refreshing;
  const missed = agenda.open.find((event) => agenda.issues.get(event.id)?.overdue);
  const guide = (task) => <TaskStepGuide task={task} day={plan?.day?.key} cache={stepGuides} />;
  const step = useMemo(() => plan && !missed ? nextStep(plan) : null, [plan, missed]);
  const [preview, setPreview] = useState(null);
  if (schedule.loadFailed) return <Prompt title="暂时读不到今天的日程" action="重新加载" onClick={schedule.retryDay} />;
  if (!plan && (planning?.refreshing || !planning?.error)) return <p role="status">正在查找合适的安排…</p>;
  if (plan?.change?.pause) {
    const paused = plan.change.pause === 'pause';
    return <Prompt title={paused ? '先忙你的' : '今天就到这儿'} detail={paused ? '回来后会按剩下的时间重新排。' : '没做完的事会在之后的空档里重排。'}
      action={agenda.open.length ? null : paused ? '从现在继续' : '撤销收工'} disabled={disabled}
      onClick={() => paused ? planning.adjust({ type: 'resume' }) : planning.undoChange()} />;
  }
  if (plan?.change?.one) {
    const one = plan.change.one;
    const row = plan.forecasts.get(one.key);
    if (!one.finished && row && !row.blocked && !row.reservation && +plan.now >= one.to
      && (!row.task.defer_until || +new Date(row.task.defer_until) <= one.from)
      && !findConflict(plan.inputs.events, one.from, one.to)) {
      const block = { ...one, start: one.from, end: one.to, task: row.task };
      return <Prompt label="刚才这一件 · 还没记为完成" title={row.task.title} guide={guide(row.task)}
        action={row.remaining > one.minutes ? '整项已完成' : '已经完成'}
        disabled={disabled} onClick={() => schedule.handleStatusToggle(null, { block })}>
        <Button type="button" variant="ghost" className="min-h-12" disabled={disabled}
          onClick={() => planning.finishOne(one.key)}>留到下次</Button>
      </Prompt>;
    }
    return <Prompt title={one.finished || !row ? '这次就到这里' : '这段时间已经没有合适的空档'}
      detail="今天不再追加任务。" />;
  }
  if (missed) {
    const minutes = getEventDurationMs(missed) / 60000;
    const regular = plan ? findOpenSlot({ date: currentDate, events, preference, now: plan.now,
      minutes, exceptId: missed.id, workday: plan.day }) : agenda.issues.get(missed.id).slot;
    const gap = !regular && plan?.day.voluntaryWindows.find(([from, to]) => to - from >= minutes * 60000);
    const slot = gap ? { start: new Date(gap[0]), end: new Date(gap[0] + minutes * 60000) } : regular;
    return (
      <Prompt label="已过计划时间" title={missed.title} guide={guide(taskForEvent(missed, plan))} action={slot ? '移至 ' + range(slot) : '找次日空档'}
        onClick={() => schedule.handleReschedule(missed, slot)} disabled={disabled}>
        <Button type="button" variant="ghost" disabled={disabled} className="min-h-12"
          onClick={() => schedule.handleStatusToggle(missed)}>已经完成</Button>
      </Prompt>
    );
  }
  if (!plan) return <Prompt title="暂时读不到项目进度" action="重新加载" onClick={planning?.retry} />;
  if (step.type === 'clear') return <Prompt title="今天已留白" action="恢复推荐"
    disabled={disabled} onClick={() => { planning.chooseTasks(null); onFocus(); }} />;
  if (step.type === 'habits') {
    const [first, ...others] = plan.day.upcomingHabits;
    return <Prompt label={'今天的习惯 · ' + range(first)} title={first.name || '今天的习惯'}
      action={others.length ? '加入今天的 ' + (others.length + 1) + ' 个习惯' : '加入今天'}
      disabled={disabled} onClick={() => schedule.handleFixBlocks()} />;
  }
  if (step.type === 'route') {
    const route = step.routes.find((item) => item.key === preview) || step.routes[0];
    const first = route.week[0].blocks.find((block) => !block.reservation);
    return (
      <Prompt label={(plan.route ? '换条路线' : '建议路线') + ' · ' + route.from + '–' + route.to + ' · 共 ' + route.time}
        title={route.title} detail={'第一步 · ' + first.task.title} action="按这条走"
        onClick={() => onFollow(route.route)} disabled={disabled}>
        {route.impact?.warning ? <p className="text-sm text-seal">{route.impact.text}</p> : null}
        {step.routes.length > 1 ? <Button type="button" variant="ghost" className="min-h-12" disabled={disabled}
          onClick={() => setPreview(step.routes[(step.routes.indexOf(route) + 1) % step.routes.length].key)}>换一条</Button> : null}
      </Prompt>
    );
  }
  if (step.type === 'voluntary') {
    const { task, slot, one } = step;
    const now = one.from - plan.now <= 60000;
    const outcome = one.whole ? '预计 ' + clock(slot.end) + ' 完成' : '先做 ' + duration(one.minutes);
    return <Prompt label={(now ? '现在有空' : '今天 ' + range(slot)) + ' · ' + outcome}
      title={task.title} detail={task.project_name} guide={guide(task)} action={now ? '现在就做' : '只安排这一件'}
      disabled={disabled} onClick={() => onStart({ type: 'single', offer: one })} />;
  }
  const completed = agenda.completed.length > 0;
  const reason = completed ? '今天的安排已完成' : plan.day.rest ? '今天休息' : plan.route ? '这条路线今天告一段落' : '接下来';
  const accept = async (task, slot) => {
    if (await schedule.acceptSuggestion(task, slot)) onFocus();
  };
  if (step.type === 'advance') {
    const { task, event, slot } = step;
    const original = new Date(event.start_time);
    return <Prompt label={'原定' + finishTime(original, plan.now)} title={task.title} detail={task.project_name} guide={guide(task)}
      action={'提前到今天 ' + range(slot)} disabled={disabled} onClick={() => schedule.advanceEvent(event, task.title, slot)}>
      <Button type="button" variant="ghost" className="min-h-12" disabled={disabled}
        onClick={() => onDateChange(original)}>查看原安排</Button>
    </Prompt>;
  }
  if (step.type === 'future') {
    const { next } = step;
    const when = finishTime(next.start, plan.now) + '–' + clock(next.end);
    return (
      <Prompt label={reason + ' · ' + when} title={next.task.title} detail={next.task.project_name} guide={guide(next.task)}
        action="查看那天的安排" disabled={disabled} onClick={() => onDateChange(new Date(next.start))} />
    );
  }
  if (step.type === 'manual') return (
    <Prompt label={plan.day.rest ? '今天休息 · 可选' : '建议时段'} title={step.task.title} guide={guide(step.task)}
      detail={[step.task.project_name, duration((step.slot.end - step.slot.start) / 60000)].filter(Boolean).join(' · ')}
      action={'安排在 ' + range(step.slot)} disabled={disabled} onClick={() => accept(step.task, step.slot)} />
  );
  if (step.type === 'blocked') return (
    <Prompt label={'「' + step.task.title + '」需要先完成'} title={step.task.blocking_tasks[0]}>
      <Link className="inline-flex min-h-12 items-center text-sm text-moss underline underline-offset-4"
        href={(mobile ? '/m' : '') + '/projects/' + step.task.project_id}>查看{step.task.project_name || '项目'}</Link>
    </Prompt>
  );
  if (step.type === 'waiting') return <Prompt label={step.task.project_name} title={step.task.title}
    detail={step.task.defer_until && +new Date(step.task.defer_until) > +plan.now
      ? '已推迟至' + finishTime(new Date(step.task.defer_until), plan.now)
      : step.task.start_date > plan.day.key ? step.task.start_date + ' 开始' : '当前没有合适的工作时段'}
    action={onRoutes && '查看可用时间'} onClick={onRoutes} disabled={disabled} />;
  const recentProject = schedule.phaseCompletedNotice?.projectId || agenda.completed.findLast((event) => event.project_id)?.project_id;
  if (completed && !recentProject && !plan.route) return <Prompt title={reason} />;
  if (adding) return null;
  const slot = findOpenSlot({ date: currentDate, events, preference, workday: plan.day, now: plan.now });
  return (
    <ProjectPrompt schedule={schedule} disabled={disabled} onFocus={onFocus} finished={completed} recentProject={recentProject}>
      {completed ? <Prompt title={reason} /> : <Prompt label={slot ? range(slot) + ' 有空' : plan.day.rest ? '今天休息' : null} title="今天最想完成什么？">
        <div className="w-full text-left">
          <ScheduleQuickAdd {...quickAdd} workday={slot ? plan.day : undefined} />
        </div>
      </Prompt>}
    </ProjectPrompt>
  );
}
