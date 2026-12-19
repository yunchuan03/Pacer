'use client';

import { addDays, format, startOfDay } from 'date-fns';
import { FiArrowDown } from 'react-icons/fi';
import { cn } from '@/utils/cn';
import { getValidDate, isCompletedEvent, isInProgressEvent, isSubtaskEvent, isTaskEvent, toTimeInputValue } from '../utils/scheduleEventUtils';

const hour = 3600000;

export default function DayTimeline({ agenda, currentDate, now, onJump }) {
  const day = startOfDay(currentDate);
  const tomorrow = addDays(day, 1);
  const periods = agenda.planned.flatMap((event) => {
    const start = Math.max(+day, getValidDate(event.start_time)?.getTime());
    const end = Math.min(+tomorrow, getValidDate(event.end_time)?.getTime());
    return end > start ? [{ start, end, event }] : [];
  });
  if (!periods.length) return null;
  const taskCount = agenda.planned.filter((event) => isTaskEvent(event) || isSubtaskEvent(event)).length;
  const from = Math.max(+day, Math.min(+new Date(day).setHours(8), ...periods.map(({ start }) => start)));
  const to = Math.min(+tomorrow, Math.max(+new Date(day).setHours(22), ...periods.map(({ end }) => end)));
  const percent = (duration) => (duration / (to - from)) * 100 + '%';
  const offset = (time) => percent(time - from);
  const minutes = Math.round(periods.reduce((total, { start, end }) => total + end - start, 0) / 60000);
  const focus = agenda.focus;
  const ticks = [];
  const step = to - from > 16 * hour ? 4 * hour : 2 * hour;
  for (let value = from; value <= to - 1.5 * hour; value += step) ticks.push(value);
  ticks.push(to);

  return (
    <section aria-label="全天时间分布" className="hidden text-xs text-ink-body lg:block">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <span className="tabular-nums">
          计划 {minutes >= 60 ? Math.floor(minutes / 60) + ' 小时 ' : ''}
          {minutes % 60 ? minutes % 60 + ' 分钟' : ''} · <span>{taskCount} 项项目任务</span>
        </span>
        {focus && agenda.today ? (
          <button type="button" className="flex min-h-8 items-center gap-1 rounded px-1.5 font-medium text-slate-ink hover:bg-paper-muted"
            onClick={() => onJump(focus)}>
            {agenda.focusLabel} · {toTimeInputValue(focus.start_time)} <FiArrowDown aria-hidden="true" />
          </button>
        ) : null}
      </div>
      <div className="relative mt-2 h-10" aria-hidden="true">
        <div className="absolute inset-x-0 top-0 h-3 overflow-hidden rounded bg-paper-muted">
          {periods.map(({ start, end, event }) => (
            <span key={event.id} title={event.title + ' · ' + format(start, 'HH:mm') + '–' + format(end, 'HH:mm')}
              className={cn('absolute inset-y-0 border-r border-paper',
                isInProgressEvent(event) ? 'bg-seal' : isCompletedEvent(event) ? 'bg-moss' :
                agenda.issues.has(event.id) ? 'bg-ochre' : 'bg-slate-ink')}
              style={{ left: offset(start), width: percent(end - start) }} />
          ))}
        </div>
        {ticks.map((time, index) => (
          <span key={time} style={{ left: offset(time) }}
            className={cn('absolute bottom-0 font-mono tabular-nums', index === ticks.length - 1 ? '-translate-x-full' : index > 0 && '-translate-x-1/2')}>
            {time === +tomorrow ? '24:00' : format(time, 'HH:mm')}
          </span>
        ))}
        {now >= from && now <= to ? <span style={{ left: offset(+now) }}
          className="absolute -top-1 h-5 w-0.5 bg-seal ring-1 ring-paper" /> : null}
      </div>
    </section>
  );
}
