'use client';

import { FiCheck, FiChevronDown, FiChevronUp } from 'react-icons/fi';
import { cn } from '@/utils/cn';
import { Button } from '@/components/ui/button';
import { toTimeInputValue, isCompletedEvent, isInProgressEvent } from '../utils/scheduleEventUtils';
import ScheduleTaskWorkActions from './ScheduleTaskWorkActions';
import ScheduleEventCard from './ScheduleEventCard';

export default function AgendaList({
  agenda, schedule, filter, selected, onSelect, onEdit, mobile, onPlan, emptyState,
}) {
  const { plan } = schedule.planning || {};
  const fixed = filter === 'open' ? agenda.open : filter === 'completed' ? agenda.completed :
    filter === 'issues' ? agenda.sorted.filter((event) => agenda.issues.has(event.id)) : agenda.sorted;
  const entries = fixed.map((event) => ({ event, id: event.id, start: +new Date(event.start_time), end: +new Date(event.end_time) }));
  if (filter === 'all' || filter === 'open') {
    for (const block of plan?.day.blocks || []) {
      entries.push({ block, id: block.key + ':' + block.start, start: block.start, end: block.end });
    }
  }
  entries.sort((left, right) => left.start - right.start);
  if (!entries.length) {
    if (filter === 'all' && emptyState) return emptyState;
    return <p className="py-12 text-center text-sm text-ink-body">{filter === 'all' ? '这天还没有安排' : '这个分类下没有日程'}</p>;
  }

  return (
    <ol aria-label="当天安排" className="divide-y divide-rule">
      {entries.map(({ event, block, start, end, id }) => {
        const expanded = String(selected) === String(id);
        const issue = agenda.issues.get(id);
        const title = block ? block.task.title : event.title;
        const history = event?.work_log?.completion === 'segment';
        const completed = !history && isCompletedEvent(event);
        if (expanded && event) {
          return <ScheduleEventCard key={id} event={event} issue={issue} allEvents={schedule.events} plan={plan}
            currentDate={schedule.currentDate} focusLabel={isInProgressEvent(event) ? '进行中' : null}
            onCollapse={() => onSelect(null)} mobile={mobile}
            disabled={schedule.busy || schedule.isEventMutating?.(id)} allowTimeEditing={false}
            onReschedule={schedule.handleReschedule} onStatusToggle={schedule.handleStatusToggle}
            onEdit={onEdit} onDelete={schedule.handleDeleteEvent} />;
        }
        return (
          <li key={id} id={'event-' + id} tabIndex={-1}>
            <button type="button" aria-expanded={expanded} aria-label={'查看「' + title + '」'}
              className="flex min-h-16 w-full items-center gap-3 rounded-lg py-3 text-left hover:bg-paper-muted/60 sm:gap-6 sm:px-2"
              onClick={() => onSelect(expanded ? null : id)}>
              <span className="flex shrink-0 flex-col text-xs tabular-nums text-ink-body sm:flex-row sm:gap-1">
                <span>{toTimeInputValue(start) || '待定'}</span>
                <span className="text-ink-muted"><span className="hidden sm:inline">– </span>{toTimeInputValue(end)}</span>
              </span>
              <span className={cn('min-w-0 flex-1 break-words text-sm font-medium leading-relaxed text-ink sm:text-base',
                completed && 'text-ink-muted line-through')}>{title}</span>
              {completed ? <FiCheck className="shrink-0 text-moss" aria-label="已完成" /> :
                <span className={cn('shrink-0 text-xs', issue ? 'text-seal' : 'text-ink-body')}>
                  {block ? '弹性' : history ? '历史记录' : isInProgressEvent(event) ? '进行中' : issue ? '待调整' : event.status === 'canceled' ? '已取消' : ''}
                </span>}
              {expanded ? <FiChevronUp aria-hidden="true" /> : <FiChevronDown className="shrink-0 text-ink-muted" aria-hidden="true" />}
            </button>
            {expanded && block ? (
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 text-sm text-ink-body">
                <span className="break-words">{block.task.project_name} · {block.minutes} 分钟</span>
                {plan.firstBlocks.get(block.key) === block ? (
                  <>
                    {agenda.today ? <ScheduleTaskWorkActions block={block} plan={plan} onStatusToggle={schedule.handleStatusToggle}
                      disabled={schedule.busy || schedule.planning.refreshing} /> : null}
                    <Button type="button" variant="secondary" size="sm" className="min-h-11" disabled={schedule.busy || schedule.planning.refreshing}
                      onClick={() => { onSelect(null); void schedule.handleFixBlocks(block); }}>固定这段时间</Button>
                  </>
                ) : <Button type="button" variant="ghost" className="min-h-11" onClick={onPlan}>查看分配</Button>}
              </div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
