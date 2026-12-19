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
import { findOpenSlot, taskMinutes } from '../utils/scheduleSlots';
import { toTimeInputValue } from '../utils/scheduleEventUtils';
import { flattenSchedulableItems } from '../utils/scheduleTaskQuickAdd';

export default function ScheduleTaskPicker({ schedule, onClose, onAdded }) {
  const { createTaskEvent, currentDate, events, preference, error, previewTaskSlot } = schedule;
  const { tasks: unscheduledTasks, loading: tasksLoading } = useUnscheduledTasks();
  const schedulableItems = useMemo(() => flattenSchedulableItems(unscheduledTasks), [unscheduledTasks]);
  const [query, setQuery] = useState('');
  const [selectedPeriod, setSelectedPeriod] = useState(null);
  const [addingTaskId, setAddingTaskId] = useState(null);
  const visibleTasks = schedulableItems.filter((task) =>
    [task.title, task.project_name, task.parent_title].some((part) => part?.toLowerCase().includes(query.trim().toLowerCase()))
  );
  const taskSlot = previewTaskSlot || ((item, period = null) => findOpenSlot({
    date: currentDate, events, preference, period, minutes: taskMinutes(item.estimated_hours, item.remaining_minutes),
  }));

  const handlePickUnscheduledTask = async (task, targetPeriod, acceptedMinutes) => {
    if (addingTaskId) return;
    setAddingTaskId((task.kind || 'task') + ':' + task.id);
    try {
      if (await createTaskEvent(task, targetPeriod, acceptedMinutes)) onAdded(task);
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
        ) : schedulableItems.length === 0 ? (
          <div className="space-y-2 rounded-xl border border-dashed border-rule px-4 py-6 text-center text-xs text-ink-muted">
            <p>当前没有待安排的项目任务。</p>
            <p>请确认项目处于「进行中」状态，或前往项目详情展开下一阶段。</p>
          </div>
        ) : (
          <ul className="space-y-2">
            {!visibleTasks.length ? <li className="p-3 text-sm text-ink-body">没找到匹配的任务。</li> : null}
            {visibleTasks.map((task) => {
              const slot = taskSlot(task, selectedPeriod);
              const itemKey = `${task.kind || 'task'}:${task.id}`;
              return (
                <li
                  key={itemKey}
                  className="flex items-center justify-between gap-3 rounded-xl border border-rule bg-paper p-3"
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
                  {task.blocking_tasks?.length ? null : <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    disabled={Boolean(addingTaskId) || !slot}
                    onClick={() => void handlePickUnscheduledTask(task, selectedPeriod, slot?.shortMinutes)}
                    className="min-h-12 shrink-0 rounded-lg px-3 text-xs"
                  >
                    {addingTaskId === itemKey ? '加入中…' : slot?.shortMinutes
                      ? <span>{toTimeInputValue(slot.start)}<br />先排 {slot.shortMinutes} 分钟</span>
                      : slot ? `加入 ${toTimeInputValue(slot.start)}` : '空档不足'}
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
