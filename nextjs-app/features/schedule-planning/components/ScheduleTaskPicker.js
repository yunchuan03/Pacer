'use client';

import { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import InlineNotice from '@/components/ui/InlineNotice';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { StatusBadge } from '@/components/ui/StatusBadge';
import MobileBottomSheet from '@/features/mobile/components/MobileBottomSheet';
import { cn } from '@/utils/cn';
import { PERIODS } from '../constants';
import useUnscheduledTasks from '../hooks/useUnscheduledTasks';
import { flattenSchedulableItems } from '../utils/scheduleTaskQuickAdd';
import { slotLabel } from '../utils/placementOptions';

export default function ScheduleTaskPicker({ schedule, onClose, onReturn, onAdded }) {
  const { createTaskEvent, currentDate, error } = schedule;
  const { tasks: unscheduledTasks, loading: tasksLoading, error: loadError, refetch } = useUnscheduledTasks();
  const schedulableItems = useMemo(() => flattenSchedulableItems(unscheduledTasks), [unscheduledTasks]);
  const [query, setQuery] = useState('');
  const [selectedPeriod, setSelectedPeriod] = useState(null);
  const [addingTaskId, setAddingTaskId] = useState(null);
  const visibleTasks = schedulableItems.filter((task) =>
    [task.title, task.project_name, task.parent_title].some((part) => part?.toLowerCase().includes(query.trim().toLowerCase()))
  );

  const handlePickUnscheduledTask = async (task, targetPeriod, acceptedSlot) => {
    if (addingTaskId) return;
    setAddingTaskId((task.kind || 'task') + ':' + task.id);
    try {
      if (await createTaskEvent(task, targetPeriod, acceptedSlot)) onAdded(task, acceptedSlot && slotLabel(acceptedSlot));
    } finally {
      setAddingTaskId(null);
    }
  };

  return (
    <MobileBottomSheet
      open
      title="从任务库添加到日程"
      subtitle={format(currentDate, 'M月d日') + ' · 自动避开已有安排'}
      onClose={onClose}
    >
      <div className="space-y-3">
        {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
        <Input type="search" variant="boxed" aria-label="搜索任务或项目" placeholder="搜索任务或项目"
          value={query} onChange={(event) => setQuery(event.target.value)} className="min-h-12" />
        <div className="grid grid-cols-4 gap-1.5 rounded-xl border border-rule bg-paper-muted/60 p-1">
          {[null, ...PERIODS].map((period) => (
            <button
              key={period || 'auto'} aria-pressed={selectedPeriod === period}
              type="button"
              onClick={() => setSelectedPeriod(period)}
              className={cn(
                'min-h-12 rounded-lg text-xs font-medium transition-colors',
                selectedPeriod === period
                  ? 'bg-paper text-ink shadow-sm'
                  : 'text-ink-muted hover:text-ink'
              )}
            >
              {period || '自动'}
            </button>
          ))}
        </div>

        {tasksLoading ? (
          <LoadingSpinner label="正在加载待排任务..." className="min-h-[120px]" />
        ) : loadError ? (
          <InlineNotice tone="error" action={<Button type="button" variant="ghost" className="min-h-12" onClick={refetch}>重试</Button>}>
            暂时读不到待排任务。
          </InlineNotice>
        ) : schedulableItems.length === 0 ? (
          <div className="space-y-2 rounded-xl border border-dashed border-rule px-4 py-6 text-center text-xs text-ink-muted">
            <p>当前没有待安排的项目任务。</p>
            <Button type="button" variant="ghost" className="min-h-12" onClick={onReturn || onClose}>返回日程</Button>
          </div>
        ) : (
          <ul className="space-y-2">
            {!visibleTasks.length ? <li className="flex items-center justify-between gap-2 text-sm text-ink-body">没找到匹配的任务。
              <Button type="button" variant="ghost" className="min-h-12" onClick={() => setQuery('')}>清空搜索</Button>
            </li> : null}
            {visibleTasks.map((task) => {
              const choices = schedule.previewChoices?.(task, selectedPeriod);
              const itemKey = `${task.kind || 'task'}:${task.id}`;
              return (
                <li
                  key={itemKey}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rule bg-paper p-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="break-words text-sm font-medium text-ink">{task.title}</p>
                      {task.kind === 'subtask' ? (
                        <StatusBadge tone="neutral">子任务</StatusBadge>
                      ) : null}
                      {task.is_overdue_scheduled ? (
                        <StatusBadge tone="ochre">逾期回流</StatusBadge>
                      ) : null}
                    </div>
                    <p className="mt-0.5 text-[11px] text-ink-muted">
                      {task.project_name ? `${task.project_name} · ` : ''}
                      {task.phase_title ? `${task.phase_title} · ` : ''}
                      {task.remaining_minutes ? `还需 ${task.remaining_minutes} 分钟` : `约 ${task.estimated_hours || 1}h`}
                    </p>
                    {task.blocking_tasks?.length ? (
                      <p className="mt-1 text-xs text-ink-body">等待 {task.blocking_tasks.join('、')}</p>
                    ) : null}
                  </div>
                  {task.blocking_tasks?.length ? null : choices?.length ? (
                    <div className="flex flex-col items-end gap-2">
                      {choices.map((item) => <Button key={+item.start} type="button" size="sm" className="min-h-12 flex-wrap"
                        disabled={Boolean(addingTaskId)} variant={item === choices[0] ? 'primary' : 'secondary'}
                        onClick={() => handlePickUnscheduledTask(task, selectedPeriod, item)}>
                        {item.shortMinutes ? '先做 ' + item.shortMinutes + ' 分钟' : '加入'} · {slotLabel(item)}
                      </Button>)}
                    </div>
                  ) : <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    disabled={Boolean(addingTaskId) || Boolean(choices)}
                    onClick={() => void handlePickUnscheduledTask(task, selectedPeriod)}
                    className="min-h-12 shrink-0 rounded-lg px-3 text-xs"
                  >
                    {addingTaskId === itemKey ? '加入中…' : choices ? '空档不足' : '加入日程'}
                  </Button>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </MobileBottomSheet>
  );
}
