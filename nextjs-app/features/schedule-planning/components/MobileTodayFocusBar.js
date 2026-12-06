'use client';

import { TaskLaunchActions } from '@/components/tasks/TaskLaunchLink';

import { useEffect, useMemo, useState } from 'react';
import { FiCheckCircle, FiPlay, FiPlus } from 'react-icons/fi';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import LiveStopwatch from './LiveStopwatch';
import ScheduleTaskWorkActions, { canFinishTaskWork } from './ScheduleTaskWorkActions';
import {
  getDefaultPeriod,
  isCompletedEvent,
  isInProgressEvent,
  toTimeInputValue,
} from '../utils/scheduleEventUtils';

export default function MobileTodayFocusBar({
  events = [],
  currentDate,
  onStatusToggle,
  onPause,
  onFinishSegment,
  onCreateCustomEvent,
  isEventMutating,
  forceVisible = false,
}) {
  const [isMobileViewport, setIsMobileViewport] = useState(Boolean(forceVisible));
  const [quickTitle, setQuickTitle] = useState('');
  const [submittingQuick, setSubmittingQuick] = useState(false);

  useEffect(() => {
    if (forceVisible) {
      setIsMobileViewport(true);
      return undefined;
    }
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      setIsMobileViewport(false);
      return undefined;
    }

    const mediaQuery = window.matchMedia('(max-width: 1023px)');
    const syncViewport = () => setIsMobileViewport(Boolean(mediaQuery.matches));
    syncViewport();

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', syncViewport);
      return () => mediaQuery.removeEventListener('change', syncViewport);
    }
    mediaQuery.addListener?.(syncViewport);
    return () => mediaQuery.removeListener?.(syncViewport);
  }, [forceVisible]);

  const activeEvent = useMemo(
    () => events.find((item) => isInProgressEvent(item)) || null,
    [events]
  );

  const nextPendingEvent = useMemo(
    () => events.find((item) => item.status === 'pending') || null,
    [events]
  );

  const completedCount = useMemo(
    () => events.filter((item) => isCompletedEvent(item)).length,
    [events]
  );

  if (!isMobileViewport) {
    return null;
  }

  const targetEvent = activeEvent || nextPendingEvent;
  const isTargetMutating = targetEvent ? Boolean(isEventMutating?.(targetEvent.id)) : false;

  const handleQuickCapture = async (event) => {
    event.preventDefault();
    const trimmed = quickTitle.trim();
    if (!trimmed || submittingQuick) {
      return;
    }
    setSubmittingQuick(true);
    try {
      const periodLabel = getDefaultPeriod(currentDate || new Date());
      const ok = await onCreateCustomEvent?.({
        title: trimmed,
        description: '',
        startTime: '',
        endTime: '',
        periodLabel,
      });
      if (ok !== false) {
        setQuickTitle('');
      }
    } finally {
      setSubmittingQuick(false);
    }
  };

  return (
    <section
      aria-label="手机端今日专注打卡"
      className="space-y-3 rounded-xl border border-rule bg-paper-muted/60 p-4 lg:hidden"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className={`h-2 w-2 rounded-full ${
              activeEvent ? 'animate-pulse bg-seal' : 'bg-moss'
            }`}
          />
          <span className="font-sans text-xs font-semibold tracking-[0.04em] text-ink">
            {activeEvent ? '正在专注计时' : '今日打卡台'}
          </span>
        </div>
        <span className="font-mono text-xs tabular-nums text-ink-muted">
          已完成 {completedCount}/{events.length}
        </span>
      </div>

      {targetEvent ? (
        <div className="rounded-lg border border-rule bg-paper p-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-[11px] font-medium text-ink-muted">
                {activeEvent ? '当前进行中' : '下一件待办'}
                {toTimeInputValue(targetEvent.start_time)
                  ? ` · ${toTimeInputValue(targetEvent.start_time)}–${toTimeInputValue(targetEvent.end_time)}`
                  : ''}
              </p>
              <h2 className="break-words text-base font-semibold leading-snug text-ink">
                {targetEvent.title}
              </h2>
              <TaskLaunchActions link={targetEvent.launch_link} />
            </div>
            {activeEvent ? (
              <LiveStopwatch startTime={activeEvent.actual_start_time} workLog={activeEvent.work_log}
                className="shrink-0 rounded-md border border-seal/30 bg-seal-soft px-2.5 py-1 font-mono text-sm font-semibold tabular-nums text-seal" />
            ) : null}
          </div>

          <div className="mt-3 flex items-center gap-2">
            {canFinishTaskWork(targetEvent) && onFinishSegment ? (
              <ScheduleTaskWorkActions event={targetEvent} disabled={isTargetMutating} mobile onPause={onPause}
                onFinishSegment={onFinishSegment} onStatusToggle={onStatusToggle} />
            ) : <Button
              type="button"
              variant="primary"
              disabled={isTargetMutating}
              onClick={() => onStatusToggle?.(targetEvent)}
              className={`min-h-[42px] flex-1 gap-2 rounded-lg text-sm ${
                activeEvent
                  ? 'border-moss bg-moss text-paper hover:bg-moss/90'
                  : 'border-seal bg-seal text-paper hover:bg-seal/90'
              }`}
            >
              {activeEvent ? (
                <>
                  <FiCheckCircle className="h-4 w-4" aria-hidden="true" />
                  <span>完成打卡</span>
                </>
              ) : (
                <>
                  <FiPlay className="h-4 w-4" aria-hidden="true" />
                  <span>开始计时</span>
                </>
              )}
            </Button>}
          </div>
        </div>
      ) : (
        <div className="rounded-lg border border-dashed border-rule bg-paper px-3.5 py-2.5 text-center text-xs text-ink-muted">
          今日暂无待办
        </div>
      )}

      <form onSubmit={handleQuickCapture} className="flex items-center gap-2">
        <Input
          type="text"
          variant="boxed"
          aria-label="速记今日待办"
          value={quickTitle}
          onChange={(e) => setQuickTitle(e.target.value)}
          placeholder="速记一条今日待办…"
          className="min-h-[40px] flex-1 bg-paper text-sm"
          disabled={submittingQuick}
        />
        <Button
          type="submit"
          variant="secondary"
          size="sm"
          disabled={submittingQuick || !quickTitle.trim()}
          className="min-h-[40px] shrink-0 gap-1 rounded-lg px-3"
        >
          <FiPlus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>记下</span>
        </Button>
      </form>
    </section>
  );
}
