'use client';

import Link from 'next/link';
import { format } from 'date-fns';
import InlineNotice from '@/components/ui/InlineNotice';
import StatusBadge from '@/components/ui/StatusBadge';
import { getScheduleEventPath, getValidDate } from '../utils/scheduleEventUtils';

function durationLabel(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  if (minutes === 0) return `${remainder} 秒`;
  return remainder ? `${minutes} 分 ${remainder} 秒` : `${minutes} 分钟`;
}

export function ScheduleContinuationNotice({ event, mobile = false, onDismiss }) {
  const start = getValidDate(event?.start_time);
  if (!start) return null;
  return (
    <InlineNotice tone="success" onDismiss={onDismiss}
      action={<Link className="font-medium underline underline-offset-2" href={getScheduleEventPath(mobile ? '/m' : '/schedule', event)}>查看安排</Link>}>
      「{event.title}」下一段安排在 {format(start, 'M月d日 HH:mm')}
    </InlineNotice>
  );
}

export default function ScheduleWorkRecords({ events = [] }) {
  const records = events.filter((event) => event.work_log?.completion);
  return (
    <details className="rounded-xl border border-rule bg-paper px-3.5 py-2">
      <summary className="cursor-pointer rounded py-2 text-sm font-medium text-ink">
        当日投入记录 <span className="ml-1 text-ink-body">{records.length} 段</span>
      </summary>
      {records.length === 0 ? <p className="pb-2 text-xs text-ink-body">结束一段任务后，这里会显示计划时长和实际投入。</p> : (
        <ul className="list-none divide-y divide-rule">
          {records.map((event) => {
            const log = event.work_log;
            const delta = log.elapsed_seconds - log.planned_seconds;
            const result = delta > 0 ? `超时 ${durationLabel(delta)}`
              : delta < 0 ? `提前 ${durationLabel(-delta)}` : '按时';
            return (
              <li key={event.id} className="space-y-1.5 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="break-words text-sm font-medium text-ink">{event.title}</p>
                  <StatusBadge tone={delta > 0 ? 'ochre' : delta < 0 ? 'moss' : 'neutral'}>{result}</StatusBadge>
                </div>
                <p className="text-xs tabular-nums text-ink-body">
                  {log.completion === 'task' ? '任务完成' : '本段结束'} · 计划 {durationLabel(log.planned_seconds)} · 实际 {durationLabel(log.elapsed_seconds)}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </details>
  );
}
