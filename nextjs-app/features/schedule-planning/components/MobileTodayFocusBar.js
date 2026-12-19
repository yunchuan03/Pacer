'use client';

import { useEffect, useState } from 'react';
import { FiChevronRight } from 'react-icons/fi';
import { TaskLaunchActions } from '@/components/tasks/TaskLaunchLink';
import { Button } from '@/components/ui/button';
import { finishTime } from '../utils/taskForecast';
import { focusQueue } from '../utils/focusQueue';
import { buildDayAgenda } from '../utils/dayAgenda';
import { toTimeInputValue } from '../utils/scheduleEventUtils';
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

export default function MobileTodayFocusBar({
  events = [], currentDate, agenda, onStatusToggle, onCreateCustomEvent,
  isEventMutating, forceVisible = false, plan, now = currentDate || new Date(), onReveal, onAdd, onIssues, onRoutes, disabled,
}) {
  const [visible, setVisible] = useState(forceVisible);
  useEffect(() => {
    if (forceVisible || !window.matchMedia) return;
    const query = window.matchMedia('(max-width: 1023px)');
    const update = () => setVisible(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, [forceVisible]);

  if (!visible) return null;
  const day = agenda || buildDayAgenda(events, currentDate, now);
  const { focus, next } = focusQueue(day, plan, now);
  const event = focus?.event;
  const busy = disabled || (event && isEventMutating?.(event.id));
  const label = focus?.start <= +now ? '现在' : focus?.block && focus.start - now < 5 * 60000 ? '现在可做' : '下一件';
  const issues = day.issues.size;
  const clock = (item) => toTimeInputValue(item.start) + '–' + toTimeInputValue(item.end);

  return (
    <section aria-label="当前专注" className="mx-auto w-full max-w-2xl">
      {plan?.route && onRoutes ? <ActiveRoute plan={plan} focus={focus} onRoutes={onRoutes} /> : null}
      <div className="flex min-h-[min(48dvh,26rem)] flex-col items-center justify-center gap-5 py-12 text-center sm:gap-6 sm:py-16">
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
            {event?.launch_link ? <TaskLaunchActions link={event.launch_link} /> : null}
            <ScheduleTaskWorkActions key={focus.block?.key ?? event?.id} focus event={event} block={focus.block}
              disabled={busy} onStatusToggle={onStatusToggle} />
          </>
        ) : (
          <>
            <h2 className="font-display text-2xl font-medium tracking-tight text-ink sm:text-3xl">
              {issues ? '之前有安排需要调整' : plan?.route ? '这条路线今天没有更多安排' : day.completed.length ? '今天的安排已完成' : '今天还有空闲'}
            </h2>
            {issues ? <Button type="button" onClick={onIssues} className="min-h-12 rounded-full px-6">查看待调整事项</Button>
              : plan?.route && onRoutes ? <Button type="button" onClick={onRoutes} className="min-h-12 rounded-full px-6">查看今日路线</Button>
              : onAdd ? <Button type="button" onClick={onAdd} className="min-h-12 rounded-full px-6">添加一件事</Button> : null}
          </>
        )}
      </div>
      {!plan?.route && next && onReveal ? (
        <button type="button" onClick={() => onReveal(next)} className="flex min-h-16 w-full items-center gap-3 border-t border-rule py-4 text-left text-sm text-ink-body hover:text-ink">
          <span className="shrink-0 text-xs text-ink-muted">接下来</span>
          <span className="shrink-0 tabular-nums">{toTimeInputValue(next.start)}</span>
          <span className="min-w-0 flex-1 truncate">{next.title}</span>
          <FiChevronRight aria-hidden="true" className="shrink-0" />
        </button>
      ) : null}
      {issues && focus && onIssues ? (
        <button type="button" onClick={onIssues} className="min-h-11 text-xs text-ink-body underline-offset-4 hover:underline">{issues} 项待调整</button>
      ) : null}
      {onCreateCustomEvent ? <ScheduleQuickAdd currentDate={currentDate} events={events} onCreate={onCreateCustomEvent} /> : null}
    </section>
  );
}
