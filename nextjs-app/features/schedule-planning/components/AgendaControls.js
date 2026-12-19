'use client';

import { FiAlertCircle, FiArrowRight } from 'react-icons/fi';
import { Button } from '@/components/ui/button';
import { cn } from '@/utils/cn';
import { toTimeInputValue } from '../utils/scheduleEventUtils';

export function AgendaFilters({ agenda, filter, onChange }) {
  const choices = [
    ['all', '全部', agenda.sorted.length],
    ['open', '待办', agenda.open.length],
    ['issues', '待调整', agenda.issues.size],
    ['completed', '已完成', agenda.completed.length],
  ];
  return (
    <div role="group" aria-label="筛选日程" className="flex flex-wrap gap-1 border-b border-rule">
      {choices.map(([key, label, count]) => (
        <button key={key} type="button" aria-pressed={filter === key} onClick={() => onChange(key)}
          className={cn(
            '-mb-px inline-flex min-h-12 flex-1 items-center justify-center gap-1 whitespace-nowrap border-b-2 px-1 text-sm transition-colors sm:flex-none sm:gap-2 sm:px-3',
            filter === key ? 'border-ink font-semibold text-ink' : 'border-transparent text-ink-body hover:bg-paper-muted',
            key === 'issues' && count > 0 && 'text-seal',
          )}>
          {label} <span className="font-mono text-xs tabular-nums">{count}</span>
        </button>
      ))}
    </div>
  );
}

export function ScheduleIssue({ event, issue, disabled, onReschedule }) {
  if (!issue) return null;
  const { conflict, overdue, slot } = issue;
  return (
    <div className="flex w-full flex-wrap items-center justify-between gap-x-2 rounded-lg bg-ochre-soft/60 px-2.5 py-1 text-xs text-ink-body">
      <span className="min-w-0 break-words py-1.5">
        <FiAlertCircle className="mr-1 inline text-ochre" aria-hidden="true" />
        {overdue ? '已过计划时间' : ''}{overdue && conflict ? ' · ' : ''}
        {conflict ? '与「' + conflict.title + '」冲突' : ''}
      </span>
      {event.status === 'pending' && onReschedule ? (
        <Button variant="ghost" size="sm" disabled={disabled} type="button"
          className="min-h-11 px-1 text-slate-ink sm:min-h-9" onClick={() => onReschedule(event, slot)}>
          {slot ? '移至 ' + toTimeInputValue(slot.start) + '–' + toTimeInputValue(slot.end) : '找次日空档'}
          <FiArrowRight aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
}
