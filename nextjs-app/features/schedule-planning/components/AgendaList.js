'use client';

import { FiCheck, FiChevronDown, FiChevronUp } from 'react-icons/fi';
import { cn } from '@/utils/cn';
import { Button } from '@/components/ui/button';
import { toTimeInputValue, isCompletedEvent, isInProgressEvent } from '../utils/scheduleEventUtils';
import ScheduleTaskWorkActions from './ScheduleTaskWorkActions';
import ScheduleEventCard from './ScheduleEventCard';

export default function AgendaList({
  agenda, schedule, filter, selected, onSelect, onEdit, mobile, onPlan, now,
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
    if (schedule.loadFailed) return <div className="py-12 text-center text-sm text-ink-body">
      暂时读不到当天安排
      <Button type="button" variant="ghost" className="min-h-12" onClick={schedule.retryDay}>重新加载</Button>
    </div>;
    if (schedule.planning?.refreshing) return <p role="status" className="py-12 text-center text-sm text-ink-body">正在查看当天安排…</p>;
    const empty = agenda.today ? '今天还没有安排' : '这天还没有安排';
    return <p className="py-12 text-center text-sm text-ink-body">{filter === 'all' ? empty : '这个分类下没有日程'}</p>;
  }

  return (
    <ol aria-label="当天安排" className="py-2">
      {entries.map(({ event, block, start, end, id }) => {
        const expanded = String(selected) === String(id);
        const issue = agenda.issues.get(id);
        const title = block ? block.task.title : event.title;
        const history = event?.work_log?.completion === 'segment';
        const completed = !history && isCompletedEvent(event);
        const current = agenda.today && !completed && !history && event?.status !== 'canceled' && start <= +now && +now < end;
        if (expanded && event) {
          return <ScheduleEventCard key={id} event={event} issue={issue} allEvents={schedule.events} plan={plan}
            currentDate={schedule.currentDate} focusLabel={isInProgressEvent(event) ? '进行中' : null}
            onCollapse={() => onSelect(null)} mobile={mobile}
            disabled={schedule.busy || schedule.isEventMutating?.(id)} allowTimeEditing={false}
            onReschedule={schedule.handleReschedule} onStatusToggle={schedule.handleStatusToggle}
            onEdit={onEdit} onDelete={schedule.handleDeleteEvent} />;
        }
        return (
          <li key={id} id={'event-' + id} tabIndex={-1} aria-current={current ? 'time' : undefined}>
            <button type="button" aria-expanded={expanded} aria-label={'查看「' + title + '」'}
              className="flex min-h-16 w-full items-stretch gap-3 rounded-lg text-left hover:bg-paper-muted/60 sm:gap-5 sm:px-2"
              onClick={() => onSelect(expanded ? null : id)}>
              <span className={cn('flex w-11 shrink-0 flex-col justify-center text-right text-xs tabular-nums',
                current ? 'font-semibold text-moss' : 'text-ink-body')}>
                <span>{toTimeInputValue(start) || '待定'}</span>
                <span className="text-ink-muted">{toTimeInputValue(end)}</span>
              </span>
              <span aria-hidden="true" className="relative flex w-3 shrink-0 items-center justify-center">
                <span className="absolute inset-y-0 w-px bg-rule" />
                <span className={cn('relative rounded-full ring-2 ring-paper',
                  current ? 'size-3 bg-moss' : 'size-2 border border-ink-muted bg-paper')} />
              </span>
              <span className={cn('min-w-0 flex-1 self-center break-words py-3 text-sm font-medium leading-relaxed text-ink sm:text-base',
                completed && 'text-ink-muted line-through')}>{title}</span>
              {completed ? <FiCheck className="shrink-0 self-center text-moss" aria-label="已完成" /> :
                <span className={cn('shrink-0 self-center text-xs', issue ? 'text-seal' : current ? 'text-moss' : 'text-ink-body')}>
                  {issue ? '待调整' : current ? '当前' : block ? '弹性' : history ? '历史记录' : isInProgressEvent(event) ? '进行中' : event.status === 'canceled' ? '已取消' : ''}
                </span>}
              {expanded ? <FiChevronUp className="shrink-0 self-center" aria-hidden="true" />
                : <FiChevronDown className="shrink-0 self-center text-ink-muted" aria-hidden="true" />}
            </button>
            {expanded && block ? (
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 text-sm text-ink-body">
                {block.task.description ? <p className="w-full whitespace-pre-wrap break-words leading-6">{block.task.description}</p> : null}
                <span className="break-words">{block.task.project_name} · {block.minutes} 分钟</span>
                {plan.firstBlocks.get(block.key) === block ? (
                  <>
                    {agenda.today ? <ScheduleTaskWorkActions block={block} plan={plan} onStatusToggle={schedule.handleStatusToggle}
                      disabled={schedule.busy || schedule.planning.refreshing} /> : null}
                      {!plan.change?.window && !plan.change?.one ? <Button type="button" variant="secondary" size="sm"
                        className="min-h-11" disabled={schedule.busy || schedule.planning.refreshing}
                        onClick={() => { onSelect(null); void schedule.handleFixBlocks(block); }}>固定这段时间</Button> : null}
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
