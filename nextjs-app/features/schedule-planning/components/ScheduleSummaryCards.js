'use client';

import Link from 'next/link';
import InlineNotice from '@/components/ui/InlineNotice';

export default function ScheduleSummaryCards({ events, schedulingSummary, mobile = false }) {
  const skipped = schedulingSummary?.unscheduled || [];

  return (
    <div className="space-y-2 text-sm text-ink-body">
      {events ? (
        <p className="flex flex-wrap gap-x-4 gap-y-1 border-y border-rule py-2.5 text-xs">
          <span>{events.totalCount} 项安排</span>
          <span>{events.taskCount} 项项目任务</span>
          <span>{events.completedCount} 项已完成</span>
        </p>
      ) : null}
      {schedulingSummary?.forced_workday ? (
        <InlineNotice tone="warning">已按休息日继续安排工作日程。</InlineNotice>
      ) : null}
      {schedulingSummary ? (
        <div className="rounded-lg border border-rule bg-paper-muted/50 px-3 py-2.5">
          <p className="text-xs font-medium text-ink">
            本次安排 {schedulingSummary.scheduled_count ?? 0} 项
          </p>
          {schedulingSummary.focus_project_name ? (
            <p className="mt-1 break-words text-xs">
              主推 {schedulingSummary.focus_project_name} · 已排 {schedulingSummary.focus_project_scheduled_hours ?? 0} / {schedulingSummary.focus_project_target_hours ?? 0} 小时
            </p>
          ) : null}
          {schedulingSummary.needs_decomposition_count > 0 ? (
            <p className="mt-1 text-xs">{schedulingSummary.needs_decomposition_count} 项待拆分</p>
          ) : null}
          {skipped.length ? (
            <details className="mt-2">
              <summary className="cursor-pointer text-xs font-medium text-slate-ink">{skipped.length} 项未安排</summary>
              <ul className="mt-2 list-none divide-y divide-rule">
                {skipped.map((item) => (
                  <li key={`${item.source_type}:${item.source_id}`} className="flex flex-wrap items-baseline gap-x-2 py-1.5 text-xs">
                    {item.project_id ? (
                      <Link href={`${mobile ? '/m' : ''}/projects/${item.project_id}`} className="font-medium text-ink underline underline-offset-2">
                        {item.title}
                      </Link>
                    ) : <span className="font-medium text-ink">{item.title}</span>}
                    <span>{item.reason}</span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
