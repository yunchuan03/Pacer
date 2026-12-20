'use client';

import { TaskLaunchActions } from '@/components/tasks/TaskLaunchLink';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { FaArrowDown, FaArrowUp, FaRegTrashAlt } from 'react-icons/fa';
import { FiCalendar } from 'react-icons/fi';

import { Input } from '@/components/ui/input';
import StatusBadge from '@/components/ui/StatusBadge';
import { Button } from '@/components/ui/button';
import MobileEventEditorSheet from '@/features/mobile/components/MobileEventEditorSheet';
import ScheduleTaskWorkActions from './ScheduleTaskWorkActions';
import ScheduleWorkRecords from './ScheduleWorkRecords';
import { ScheduleIssue } from './AgendaControls';
import { cn } from '@/utils/cn';

import {
  formatActualTimingInfo,
  getSchedulingStatusLabel,
  getSchedulingStatusTone,
  getSourceTypeLabel,
  isCompletedEvent,
  isInProgressEvent,
  taskForEvent,
  toTimeInputValue,
} from '../utils/scheduleEventUtils';

export default function ScheduleEventCard({
  event,
  plan,
  issue,
  focusLabel,
  onReschedule,
  allEvents,
  currentDate,
  canMoveUp,
  canMoveDown,
  disabled,
  allowTimeEditing = true,
  onStatusToggle,
  onEdit,
  onDelete,
  onCollapse,
  mobile = false,
  onMoveStep,
  onTimeChange,
}) {
  const [startTime, setStartTime] = useState(toTimeInputValue(event.start_time));
  const { description } = taskForEvent(event, plan);
  const [endTime, setEndTime] = useState(toTimeInputValue(event.end_time));
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    setStartTime(toTimeInputValue(event.start_time));
    setEndTime(toTimeInputValue(event.end_time));
  }, [event.end_time, event.start_time]);

  const handleCommitTimeChange = async (blurEvent) => {
    if (!allowTimeEditing || blurEvent.currentTarget.contains(blurEvent.relatedTarget)) {
      return;
    }

    const currentStartTime = toTimeInputValue(event.start_time);
    const currentEndTime = toTimeInputValue(event.end_time);
    if (currentStartTime === startTime && currentEndTime === endTime) {
      return;
    }

    const saved = startTime && endTime && await onTimeChange(event, {
      startTime,
      endTime,
      targetDate: currentDate,
    });
    if (!saved) {
      setStartTime(currentStartTime);
      setEndTime(currentEndTime);
    }
  };

  const handleTimeKeyDown = (keyboardEvent) => {
    if (keyboardEvent.key === 'Enter') {
      keyboardEvent.currentTarget.blur();
    }
  };

  const titleClasses = isCompletedEvent(event)
    ? 'text-base font-semibold leading-snug text-ink-muted line-through decoration-rule'
    : 'text-base font-semibold leading-snug text-ink';

  const actualTiming = formatActualTimingInfo(event);
  const schedulingLabel = getSchedulingStatusLabel(event);
  const completed = isCompletedEvent(event);
  const active = isInProgressEvent(event);
  const canceled = event.status === 'canceled';
  const recorded = event.work_log?.completion;

  return (
    <li id={`event-${event.id}`} tabIndex={-1} className={cn(
      'scroll-mt-5 space-y-2 border-b border-rule px-3 py-3 last:border-b-0 focus:rounded-lg focus:bg-ochre-soft/50',
      active ? 'rounded-xl border border-seal/30 bg-seal-soft/35' : focusLabel && 'rounded-xl bg-paper-muted/70'
    )}>
      {onCollapse ? <button type="button" onClick={onCollapse} aria-label={`收起「${event.title}」`}
        className="float-right min-h-11 px-2 text-xs text-ink-body hover:underline">收起</button> : null}
      {active || (focusLabel && !issue?.overdue) ? (
        <div className="flex items-center gap-3 text-xs font-medium text-ink-body">
          {focusLabel || '进行中'}
        </div>
      ) : null}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-[min(100%,16rem)] flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className={`min-w-0 break-words ${titleClasses}`}>{event.title}</h3>
            <StatusBadge tone="neutral">{getSourceTypeLabel(event)}</StatusBadge>
            {event.project_name ? (
              event.project_id ? (
                <Link
                  href={`${mobile ? '/m' : ''}/projects/${event.project_id}`}
                  className="inline-flex items-center rounded-full border border-rule bg-paper-muted/70 px-2 py-0.5 text-[11px] text-ink-body transition-colors hover:border-ink hover:text-ink"
                >
                  {event.project_name}
                </Link>
              ) : (
                <StatusBadge tone="neutral">{event.project_name}</StatusBadge>
              )
            ) : null}
            <TaskLaunchActions link={event.launch_link} />
          </div>
          {description ? (
            <p className="w-full whitespace-pre-wrap break-words text-sm leading-6 text-ink-body">{description}</p>
          ) : null}
          {!allowTimeEditing && startTime ? <p className="text-sm tabular-nums text-ink-body">{startTime}–{endTime}</p> : null}
          {allowTimeEditing ? (
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted" onBlur={handleCommitTimeChange}>
              <Input
                type="time"
                aria-label={`${event.title} 开始时间`}
                value={startTime}
                onChange={(changeEvent) => setStartTime(changeEvent.target.value)}
                onKeyDown={handleTimeKeyDown}
                disabled={disabled}
                variant="underline"
                className="w-[96px] py-1 font-sans text-sm tabular-nums text-ink-body"
              />
              <span className="text-ink-muted">—</span>
              <Input
                type="time"
                aria-label={`${event.title} 结束时间`}
                value={endTime}
                onChange={(changeEvent) => setEndTime(changeEvent.target.value)}
                onKeyDown={handleTimeKeyDown}
                disabled={disabled}
                variant="underline"
                className="w-[96px] py-1 font-sans text-sm tabular-nums text-ink-body"
              />
            </div>
          ) : null}
          {actualTiming ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-sans text-xs tabular-nums text-ink-muted">
              {actualTiming.startLabel ? <span>{actualTiming.startLabel}</span> : null}
              {actualTiming.endLabel ? <span>{actualTiming.endLabel}</span> : null}
              {actualTiming.durationLabel ? <span>{actualTiming.durationLabel}</span> : null}
            </div>
          ) : null}
          {schedulingLabel ? (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <StatusBadge tone={getSchedulingStatusTone(event)} dot>
                {schedulingLabel}
              </StatusBadge>
              {event?.scheduling_reason ? (
                <span className="break-words text-ink-muted">{event.scheduling_reason}</span>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-end">
          <div className="flex flex-wrap items-center gap-2">
            {completed || canceled ? <StatusBadge tone={completed ? 'moss' : 'neutral'}>{recorded === 'segment' ? '本段已结束' : completed ? '已完成' : '已取消'}</StatusBadge> : null}
            {!completed && !canceled ? (
              <ScheduleTaskWorkActions event={event} plan={plan} disabled={disabled} onStatusToggle={onStatusToggle} />
            ) : completed && !recorded ? (
              <Button type="button" size="sm" className="min-h-11" variant="ghost" disabled={disabled}
                onClick={() => onStatusToggle(event)}>撤销完成</Button>
            ) : null}
          </div>
          <div className="flex items-center gap-1">
            {onEdit ? (
              <button type="button" disabled={disabled} onClick={() => setEditing(true)} aria-label={mobile ? `编辑日程「${event.title}」` : `调整 ${event.title} 的安排`} className="min-h-11 rounded-md px-2 text-xs text-slate-ink hover:bg-paper-muted">
                <FiCalendar className="mr-1 inline" aria-hidden="true" />调整时间
              </button>
            ) : null}
            {onMoveStep ? (
              <>
                <button
                  type="button"
                  onClick={() => onMoveStep(event, 'up')}
                  disabled={!canMoveUp || disabled}
                  aria-label={`上移 ${event.title}`}
                  className="rounded-md p-1.5 text-sm text-ink-muted transition-colors hover:bg-paper-muted hover:text-ink disabled:opacity-25"
                >
                  <FaArrowUp />
                </button>
                <button
                  type="button"
                  onClick={() => onMoveStep(event, 'down')}
                  disabled={!canMoveDown || disabled}
                  aria-label={`下移 ${event.title}`}
                  className="rounded-md p-1.5 text-sm text-ink-muted transition-colors hover:bg-paper-muted hover:text-ink disabled:opacity-25"
                >
                  <FaArrowDown />
                </button>
              </>
            ) : null}
            <button
              type="button"
              onClick={() => onDelete(event)}
              disabled={disabled}
              aria-label={mobile ? `删除「${event.title}」` : `删除 ${event.title}`}
              className="grid min-h-11 min-w-11 place-items-center rounded-md text-sm text-ink-muted transition-colors hover:bg-seal-soft hover:text-seal disabled:opacity-25"
            >
              <FaRegTrashAlt />
            </button>
          </div>
        </div>
      </div>
      <ScheduleIssue event={event} issue={issue} onReschedule={onReschedule} disabled={disabled} />
      {onCollapse && event.work_log ? <ScheduleWorkRecords events={[event]} /> : null}
      {editing ? (
        <MobileEventEditorSheet
          event={event}
          events={allEvents}
          currentDate={currentDate}
          onClose={() => setEditing(false)}
          onSave={async (updates, date) => {
            if (!(await onEdit(event, updates, date))) throw new Error('日程保存失败，请重试。');
          }}
        />
      ) : null}
    </li>
  );
}
