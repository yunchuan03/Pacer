'use client';

import { useEffect, useState } from 'react';
import { TaskLaunchActions } from '@/components/tasks/TaskLaunchLink';
import { duration, finishTime } from '../utils/taskForecast';
import { focusQueue } from '../utils/focusQueue';
import { buildDayAgenda } from '../utils/dayAgenda';
import { taskForEvent, toTimeInputValue } from '../utils/scheduleEventUtils';
import TaskStepGuide from './TaskStepGuide';
import ScheduleQuickAdd from './ScheduleQuickAdd';
import ScheduleTaskWorkActions from './ScheduleTaskWorkActions';

function ActiveRoute({ plan, focus, onRoutes }) {
  const { route, projects, forecasts, now } = plan;
  const key = focus?.block?.key || (focus?.event && focus.event.source_type + ':' + focus.event.source_id);
  const current = forecasts.get(key);
  const destination = projects.find((project) => project.id === current?.task.project_id && route.ids.includes(project.id))
    || projects.find((project) => route.ids.includes(project.id));
  const phase = route.phaseId && [...forecasts.values()].filter((row) => row.task.phase_id === route.phaseId);
  const name = route.phaseId ? phase[0]?.task.phase_title : destination?.name;
  const end = route.phaseId ? (phase.length && phase.every((row) => row.finish) ? Math.max(...phase.map((row) => row.finish)) : null)
    : destination?.finish;
  return (
    <div className="flex min-h-12 items-center justify-between gap-3 border-b border-rule text-xs text-ink-body">
      <span className="min-w-0 break-words leading-5" aria-live="polite">
        {name ? <><span className="font-medium text-moss">{name}</span>
          {end ? ' · ' + (destination?.hasOutline && !route.phaseId ? '已展开任务' : '') + '预计' + finishTime(end, now) + ' 完成' : ' · 待重新安排'}
        </> : '这条路线已没有待办'}
      </span>
      <button type="button" className="min-h-11 shrink-0 text-slate-ink" onClick={onRoutes}>换路线</button>
    </div>
  );
}

function GoalConflict({ options, now, onPrioritize, disabled, onDismiss }) {
  return (
    <div className="mx-auto max-w-md py-10 text-center">
      <h2 className="mb-4 font-display text-xl font-semibold">两个目标只能按时完成一个，先保哪个？</h2>
      {options.map(({ project, cost }) => (
        <button key={project.id} type="button" disabled={disabled}
          className="block w-full border-b border-rule px-2 py-4 text-left hover:bg-paper-muted"
          onClick={() => onPrioritize({ type: 'priority', id: project.id })}>
          <span className="block break-words font-medium">先保「{project.name}」 · 预计{finishTime(project.finish, now)} 完成</span>
          <span className="mt-1 block break-words text-sm text-ink-body">「{cost.name}」截止前还差 {duration(cost.shortfall)}</span>
        </button>
      ))}
      <button type="button" onClick={onDismiss} className="mt-2 min-h-12 px-4 text-sm text-ink-body">先按原建议</button>
    </div>
  );
}

export default function MobileTodayFocusBar({
  events = [], currentDate, agenda, onStatusToggle, onCreateCustomEvent, stepGuides,
  isEventMutating, forceVisible = false, plan, now = currentDate || new Date(), emptyState, onIssues, onRoutes, onPrioritize, disabled,
}) {
  const [visible, setVisible] = useState(forceVisible);
  const [dismissed, setDismissed] = useState(null);
  useEffect(() => {
    if (forceVisible || !window.matchMedia) return;
    const query = window.matchMedia('(max-width: 1023px)');
    const update = () => setVisible(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, [forceVisible]);

  const day = agenda || buildDayAgenda(events, currentDate, now);
  const focus = focusQueue(day, plan, now);
  const event = focus?.event;
  const task = event ? taskForEvent(event, plan) : focus?.block?.task;
  const launchLink = event?.launch_link ?? focus?.block?.task.launch_link;
  if (!visible) return null;
  const busy = disabled || (event && isEventMutating?.(event.id));
  const label = focus?.start <= +now || (focus?.block && focus.start - now < 5 * 60000) ? '现在可做' : '下一件';
  const issues = day.issues.size;
  const clock = (item) => toTimeInputValue(item.start) + '–' + toTimeInputValue(item.end);
  const conflictKey = plan?.conflict && plan.day.key + '/' + plan.conflict.map(({ project }) => project.id).join('/');
  const destination = focus?.block && !plan.route && !plan.change?.one &&
    plan.projects?.find((item) => item.id === focus.block.task.project_id);
  if (focus?.block && conflictKey && dismissed !== conflictKey && onPrioritize) {
    return <GoalConflict options={plan.conflict} now={now} onPrioritize={onPrioritize} disabled={busy}
      onDismiss={() => setDismissed(conflictKey)} />;
  }

  return (
    <section aria-label="当前一步" className="mx-auto w-full max-w-2xl">
      {focus && plan?.route && !plan.change?.pause && onRoutes ? <ActiveRoute plan={plan} focus={focus} onRoutes={onRoutes} /> : null}
      <div className="flex min-h-[min(48dvh,26rem)] flex-col items-center justify-center gap-4 py-8 text-center sm:gap-5 sm:py-12">
        {focus ? (
          <>
            <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-sm text-ink-body">
              <span className="inline-flex items-center gap-2">
                <span aria-hidden="true" className="size-2 rounded-full bg-moss" />
                {label}
              </span>
              {focus.start && focus.end ? <span className="tabular-nums text-ink-muted">{clock(focus)}</span> : null}
            </div>
            <h2 className="max-w-full break-words font-display text-[clamp(1.65rem,4vw,2.5rem)] font-semibold leading-snug tracking-tight text-ink">
              {focus.title}
            </h2>
            {destination?.name && destination.finish && !destination.hasOutline ? (
              <p className="max-w-full break-words text-sm text-ink-body">
                {destination.name} · 预计{finishTime(destination.finish, now)} 完成
              </p>
            ) : null}
            <TaskStepGuide task={task} day={plan?.day?.key} cache={stepGuides} />
            {launchLink ? <TaskLaunchActions link={launchLink} /> : null}
            <ScheduleTaskWorkActions key={focus.block?.key ?? event?.id} focus event={event} block={focus.block}
              plan={plan}
              disabled={busy} onStatusToggle={onStatusToggle} />
          </>
        ) : emptyState}
      </div>
      {issues && (focus || issues > 1) && onIssues ? (
        <button type="button" onClick={onIssues} className="min-h-11 text-xs text-ink-body underline-offset-4 hover:underline">{issues} 项待调整</button>
      ) : null}
      {onCreateCustomEvent ? <ScheduleQuickAdd currentDate={currentDate} events={events} onCreate={onCreateCustomEvent} /> : null}
    </section>
  );
}
