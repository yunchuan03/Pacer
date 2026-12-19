'use client';

import StatusBadge from '@/components/ui/StatusBadge';

function durationLabel(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  if (minutes === 0) return `${remainder} 秒`;
  return remainder ? `${minutes} 分 ${remainder} 秒` : `${minutes} 分钟`;
}

export default function ScheduleWorkRecords({ events = [] }) {
  const records = events.filter((event) => event.work_log?.completion && event.work_log.elapsed_seconds > 0);
  if (!records.length) return null;
  return (
    <details className="rounded-xl border border-rule bg-paper px-3.5 py-2">
      <summary className="cursor-pointer rounded py-2 text-sm font-medium text-ink">
        历史工时 <span className="ml-1 text-ink-body">{records.length} 段</span>
      </summary>
      <ul className="list-none divide-y divide-rule">
          {records.map((event) => {
            const log = event.work_log;
            const delta = log.elapsed_seconds - (log.planned_seconds ?? log.elapsed_seconds);
            const result = delta > 0 ? `超时 ${durationLabel(delta)}`
              : delta < 0 ? `提前 ${durationLabel(-delta)}` : '按时';
            return (
              <li key={event.id} className="space-y-1.5 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="break-words text-sm font-medium text-ink">{event.title}</p>
                  {log.planned_seconds != null ? <StatusBadge tone={delta > 0 ? 'ochre' : delta < 0 ? 'moss' : 'neutral'}>{result}</StatusBadge> : null}
                </div>
                <p className="text-xs tabular-nums text-ink-body">
                  {log.completion === 'task' ? '任务完成' : '本段结束'}{log.planned_seconds != null ? ' · 计划 ' + durationLabel(log.planned_seconds) : ''} · 实际 {durationLabel(log.elapsed_seconds)}
                </p>
              </li>
            );
          })}
      </ul>
    </details>
  );
}
