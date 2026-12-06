'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { format, isSameDay } from 'date-fns';
import { zhCN } from 'date-fns/locale';

import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { useModal } from '@/context/ModalContext';
import useForegroundSync from '@/hooks/useForegroundSync';
import { getCurrentUserId } from '@/services/userSession';
import { continueScheduleEvent } from '@/services/scheduleApi';
import { getCachedView, invalidateCachedView, setCachedView } from '@/utils/viewCache';

import {
  DEFAULT_EVENT_DURATION_MS,
  MIN_EVENT_DURATION_MS,
  PERIODS,
  TASK_ADD_EVENT,
  TASK_LIBRARY_REFRESH_EVENT,
} from '../constants';
import {
  buildCustomEventInitialTimeRange,
  buildDateWithTime,
  buildDroppedEventTimeRange,
  buildSwappedEvents,
  formatScheduleTime,
  getDayOfWeek,
  getDefaultPeriod,
  getNextTimerTransition,
  getPeriodLabel,
  getResolvedSourceType,
  getTimerActionTarget,
  getValidDate,
  isCompletedEvent,
  isSubtaskEvent,
  isTaskEvent,
  mergeEventIntoState,
  normalizeEvents,
  parseScheduleDateParam,
  replaceEventsInState,
  sortEventsByTime,
} from '../utils/scheduleEventUtils';
import {
  createScheduleEvent,
  deleteScheduleEvent,
  fetchDailySchedule,
  fetchDayPreference,
  generateDailySchedule,
  requestScheduleTimer,
  updateScheduleEvent,
} from '../services/scheduleService';

function ScheduleConfirmModal({
  title,
  description,
  confirmLabel,
  cancelLabel,
  tone,
  onResolve,
  onClose,
}) {
  const settledRef = useRef(false);

  const settle = useCallback(
    (result) => {
      if (settledRef.current) return;
      settledRef.current = true;
      onClose();
      onResolve(result);
    },
    [onClose, onResolve]
  );

  useEffect(
    () => () => {
      if (!settledRef.current) {
        settledRef.current = true;
        onResolve(false);
      }
    },
    [onResolve]
  );

  return (
    <ConfirmDialog
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      cancelLabel={cancelLabel}
      tone={tone}
      onConfirm={() => settle(true)}
      onCancel={() => settle(false)}
    />
  );
}

export default function useScheduleEvents() {
  const searchParams = useSearchParams();
  const dateParam = searchParams?.get('date') ?? null;
  const eventParam = searchParams?.get('event') ?? null;
  const { openModal, closeModal } = useModal();

  const [currentDate, setCurrentDate] = useState(
    () => parseScheduleDateParam(dateParam) || new Date()
  );
  const initialDateKey = `schedule:u${getCurrentUserId()}:${format(
    parseScheduleDateParam(dateParam) || new Date(),
    'yyyy-MM-dd'
  )}`;
  const initialCachedSchedule = getCachedView(initialDateKey);
  const [events, setEvents] = useState(() => initialCachedSchedule?.events || []);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [schedulingSummary, setSchedulingSummary] = useState(
    () => initialCachedSchedule?.schedulingSummary ?? null
  );
  const [expandedPeriods, setExpandedPeriods] = useState({
    上午: true,
    下午: true,
    晚上: true,
  });
  const [composerPeriod, setComposerPeriod] = useState(null);
  const [mutatingEventIds, setMutatingEventIds] = useState({});
  const [phaseCompletedNotice, setPhaseCompletedNotice] = useState(null);
  const [continuationNotice, setContinuationNotice] = useState(null);
  const scrolledEventRef = useRef(null);
  const loadSequence = useRef(0);

  useEffect(() => {
    if (!eventParam || scrolledEventRef.current === eventParam) return;
    const target = `event-${eventParam}`;
    const element = document.getElementById(target);
    if (element) {
      element.scrollIntoView?.({ block: 'center' });
      element.focus({ preventScroll: true });
      scrolledEventRef.current = eventParam;
    }
  }, [eventParam, events, loading]);

  useEffect(() => {
    const parsedDate = parseScheduleDateParam(dateParam);
    if (!parsedDate) {
      return;
    }
    setCurrentDate(parsedDate);
    setComposerPeriod(null);
  }, [dateParam]);

  const confirmWithDialog = useCallback(
    ({ title, description, confirmLabel = '确认', cancelLabel = '取消', tone = 'danger' }) =>
      new Promise((resolve) => {
        openModal(
          <ScheduleConfirmModal
            title={title}
            description={description}
            confirmLabel={confirmLabel}
            cancelLabel={cancelLabel}
            tone={tone}
            onResolve={resolve}
            onClose={closeModal}
          />
        );
      }),
    [closeModal, openModal]
  );

  const clearError = useCallback(() => {
    setError('');
  }, []);

  const setEventMutating = useCallback((eventId, isMutating) => {
    if (!eventId) return;
    setMutatingEventIds((currentState) => {
      const nextState = { ...currentState };
      if (isMutating) {
        nextState[eventId] = true;
      } else {
        delete nextState[eventId];
      }
      return nextState;
    });
  }, []);

  const isEventMutating = useCallback((eventId) => Boolean(mutatingEventIds[eventId]), [mutatingEventIds]);

  const refreshSchedule = useCallback(
    async (targetDate = currentDate, showLoading = false, { preserveEvents = false } = {}) => {
      const sequence = ++loadSequence.current;
      const scheduleDate = format(targetDate, 'yyyy-MM-dd');
      const cacheKey = `schedule:u${getCurrentUserId()}:${scheduleDate}`;
      const cached = preserveEvents ? undefined : getCachedView(cacheKey);
      if (cached) {
        setEvents(cached.events || []);
        setSchedulingSummary(cached.schedulingSummary ?? null);
      }

      const shouldShowLoading = showLoading && !cached;
      if (showLoading) setLoading(shouldShowLoading);

      const { data, error: requestError } = await fetchDailySchedule(scheduleDate);
      if (sequence !== loadSequence.current) return false;

      if (requestError) {
        setError(requestError);
        if (!cached && !preserveEvents) {
          setEvents([]);
          setSchedulingSummary(null);
        }
        setLoading(false);
        return false;
      }

      const nextEvents = sortEventsByTime(normalizeEvents(data));
      const nextSummary = data?.scheduling_summary ?? getCachedView(cacheKey)?.schedulingSummary ?? null;
      setCachedView(cacheKey, { events: nextEvents, schedulingSummary: nextSummary });
      setError('');
      setEvents(nextEvents);
      setSchedulingSummary(nextSummary);
      setLoading(false);
    },
    [currentDate]
  );

  useEffect(() => {
    void refreshSchedule(currentDate, true);
  }, [currentDate, refreshSchedule]);

  useForegroundSync(
    useCallback(() => refreshSchedule(currentDate, false), [currentDate, refreshSchedule]),
    { enabled: true, pollIntervalMs: 8000 }
  );

  const groupedEvents = useMemo(
    () =>
      events.reduce(
        (accumulator, event) => {
          const key = getPeriodLabel(event);
          accumulator[key].push(event);
          return accumulator;
        },
        { 上午: [], 下午: [], 晚上: [], 待安排: [] }
      ),
    [events]
  );

  const eventStats = useMemo(
    () => ({
      totalCount: events.length,
      taskCount: events.filter((event) => isTaskEvent(event) || isSubtaskEvent(event)).length,
      completedCount: events.filter((event) => isCompletedEvent(event)).length,
    }),
    [events]
  );

  const persistEventUpdate = useCallback(
    async (event, updates, options = {}) => {
      const { optimisticEvent = null, refreshTaskLibrary = false, targetDate = null } = options;
      if (!event?.id) {
        return false;
      }

      setError('');
      setEventMutating(event.id, true);
      const nextEvent = optimisticEvent ?? { ...event, ...updates };

      if (optimisticEvent) {
        setEvents((currentEvents) => mergeEventIntoState(currentEvents, nextEvent));
      }

      try {
        const { data, error: updateEventError } = await updateScheduleEvent(event.id, updates);
        if (updateEventError) {
          throw new Error(updateEventError);
        }

        const updatedEvent = { ...nextEvent, ...data };
        setEvents((currentEvents) => (
          targetDate && !isSameDay(targetDate, currentDate)
            ? currentEvents.filter(({ id }) => id !== event.id)
            : mergeEventIntoState(currentEvents, updatedEvent)
        ));

        if (targetDate) {
          const cachePrefix = `schedule:u${getCurrentUserId()}:`;
          invalidateCachedView(`${cachePrefix}${format(currentDate, 'yyyy-MM-dd')}`);
          invalidateCachedView(`${cachePrefix}${format(targetDate, 'yyyy-MM-dd')}`);
          await refreshSchedule(currentDate, false, { preserveEvents: true });
        }

        if (refreshTaskLibrary && typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent(TASK_LIBRARY_REFRESH_EVENT, {
              detail: { taskId: event.source_id, reason: 'task_status_changed' },
            })
          );
        }

        return true;
      } catch (updateError) {
        await refreshSchedule(currentDate);
        setError(updateError instanceof Error ? updateError.message : '事件更新失败');
        return false;
      } finally {
        setEventMutating(event.id, false);
      }
    },
    [currentDate, refreshSchedule, setEventMutating]
  );

  const persistMultipleEvents = useCallback(
    async (updatedEvents) => {
      if (!updatedEvents.length) {
        return false;
      }

      setError('');
      updatedEvents.forEach((event) => setEventMutating(event.id, true));
      setEvents((currentEvents) => replaceEventsInState(currentEvents, updatedEvents));

      try {
        const results = await Promise.all(
          updatedEvents.map((event) =>
            updateScheduleEvent(event.id, {
              start_time: event.start_time,
              end_time: event.end_time,
            })
          )
        );

        const failedResult = results.find((result) => result.error);
        if (failedResult?.error) {
          throw new Error(failedResult.error);
        }

        return true;
      } catch (updateError) {
        setError(updateError instanceof Error ? updateError.message : '顺序更新失败');
        await refreshSchedule(currentDate);
        return false;
      } finally {
        updatedEvents.forEach((event) => setEventMutating(event.id, false));
      }
    },
    [currentDate, refreshSchedule, setEventMutating]
  );

  const createTaskEvent = useCallback(
    async (task, periodLabel = getDefaultPeriod(currentDate)) => {
      const normalizedPeriod = PERIODS.includes(periodLabel) ? periodLabel : getDefaultPeriod(currentDate);
      const periodEvents = groupedEvents[normalizedPeriod] || [];
      const { start, end } = buildDroppedEventTimeRange(
        currentDate,
        task?.estimated_hours,
        normalizedPeriod,
        periodEvents
      );

      const payload = {
        user_id: getCurrentUserId(),
        title: task?.title || '未命名任务',
        description: task?.description || '',
        start_time: formatScheduleTime(start),
        end_time: formatScheduleTime(end),
        is_flexible: true,
        source_type:
          String(task?.kind || task?.source_type || 'task').toLowerCase() === 'subtask' ? 'subtask' : 'task',
        source_id: task?.id || null,
        status: 'pending',
      };

      const idempotencyKey = payload.source_id
        ? `task-placement:${format(currentDate, 'yyyy-MM-dd')}:${payload.source_type}:${payload.source_id}`
        : undefined;
      const { data, error: requestError } = await createScheduleEvent(payload, { idempotencyKey });
      if (requestError) {
        setError(requestError);
        return false;
      }

      setError('');
      setEvents((currentEvents) =>
        mergeEventIntoState(currentEvents, {
          ...payload,
          ...(data || {}),
          source_type: data?.source_type || payload.source_type,
          source_id: data?.source_id ?? payload.source_id,
          launch_link: data?.launch_link ?? task?.launch_link ?? null,
          status: data?.status || payload.status,
        })
      );

      if (task?.id && typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent(TASK_LIBRARY_REFRESH_EVENT, {
            detail: { taskId: task.id, reason: 'task_scheduled', sourceType: payload.source_type },
          })
        );
      }

      return true;
    },
    [currentDate, groupedEvents]
  );

  const createCustomEvent = useCallback(
    async ({ title, description, startTime, endTime, periodLabel }) => {
      const fallbackRange = buildCustomEventInitialTimeRange(
        groupedEvents[periodLabel] || [],
        periodLabel,
        currentDate
      );
      const startDate =
        buildDateWithTime(currentDate, startTime, fallbackRange.start) ??
        (fallbackRange.start ? new Date(fallbackRange.start) : null);
      let endDate =
        buildDateWithTime(currentDate, endTime, fallbackRange.end) ??
        (fallbackRange.end ? new Date(fallbackRange.end) : null);

      if (!startDate || !endDate) {
        setError('请先填写开始时间和结束时间');
        return false;
      }

      if (endDate.getTime() <= startDate.getTime()) {
        endDate = new Date(startDate.getTime() + MIN_EVENT_DURATION_MS);
      }

      const payload = {
        user_id: getCurrentUserId(),
        title: title.trim(),
        description: description?.trim() || '',
        start_time: formatScheduleTime(startDate),
        end_time: formatScheduleTime(endDate),
        is_flexible: true,
        source_type: 'custom',
        source_id: null,
        status: 'pending',
      };

      const { data, error: requestError } = await createScheduleEvent(payload);
      if (requestError) {
        setError(requestError);
        return false;
      }

      setError('');
      setEvents((currentEvents) =>
        mergeEventIntoState(currentEvents, {
          ...payload,
          ...(data || {}),
        })
      );
      setComposerPeriod(null);
      return true;
    },
    [currentDate, groupedEvents]
  );

  useEffect(() => {
    const handleQuickAdd = (browserEvent) => {
      const { task, period } = browserEvent?.detail || {};
      if (!task) {
        return;
      }
      void createTaskEvent(task, period);
    };

    window.addEventListener(TASK_ADD_EVENT, handleQuickAdd);
    return () => {
      window.removeEventListener(TASK_ADD_EVENT, handleQuickAdd);
    };
  }, [createTaskEvent]);

  const handleDateChange = (newDate) => {
    setCurrentDate(newDate);
    setComposerPeriod(null);
  };

  const shouldPromptRestDay = useCallback(async () => {
    const dayOfWeek = getDayOfWeek(currentDate);
    const { data, error: requestError } = await fetchDayPreference(dayOfWeek);

    if (requestError || !data) {
      return false;
    }

    const maxDailyHours = Number(data?.max_daily_hours ?? 0);
    return data?.is_workday === false || maxDailyHours <= 0;
  }, [currentDate]);

  const handleGenerateDaily = async (forceWorkday = false) => {
    const shouldForceWorkday = typeof forceWorkday === 'boolean' ? forceWorkday : false;
    setError('');
    let nextForceWorkday = shouldForceWorkday;

    if (!nextForceWorkday) {
      const needsRestDayConfirm = await shouldPromptRestDay();
      if (needsRestDayConfirm) {
        const scheduleLabel = format(currentDate, 'M月d日 EEEE', { locale: zhCN });
        const confirmed = await confirmWithDialog({
          title: '确认在休息日安排日程',
          description: `${scheduleLabel} 被设定为休息日，是否继续安排工作日程？`,
          confirmLabel: '继续安排',
          cancelLabel: '取消',
          tone: 'danger',
        });
        if (!confirmed) {
          return;
        }
        nextForceWorkday = true;
      }
    }

    setLoading(true);
    try {
      const scheduleDate = format(currentDate, 'yyyy-MM-dd');
      const { data, error: requestError } = await generateDailySchedule(scheduleDate, nextForceWorkday);

      if (requestError) {
        setError(requestError);
        setSchedulingSummary(null);
        return;
      }

      const nextEvents = sortEventsByTime(normalizeEvents(data));
      const nextSummary = data?.scheduling_summary ?? null;
      setCachedView(`schedule:u${getCurrentUserId()}:${scheduleDate}`, { events: nextEvents, schedulingSummary: nextSummary });
      setEvents(nextEvents);
      setSchedulingSummary(nextSummary);

      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent(TASK_LIBRARY_REFRESH_EVENT, {
            detail: { reason: 'schedule_generated' },
          })
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const applyLinkedTimerAction = async (event, action, optimisticUpdates) => {
    const timerTargetId = getTimerActionTarget(event);
    const shouldRefreshTaskLibrary = action === 'pause' || isTaskEvent(event) || isSubtaskEvent(event);

    setError('');
    setEventMutating(event.id, true);
    setEvents((currentEvents) => mergeEventIntoState(currentEvents, { ...event, ...optimisticUpdates }));

    try {
      const timerSourceType = getResolvedSourceType(event) || null;
      const timerResult = await requestScheduleTimer(timerTargetId, action, timerSourceType, event.id);
      if (timerResult?.error) {
        throw new Error(timerResult.error);
      }

      const timerData = timerResult.data || {};
      if (timerData.phase_completed && timerData.project_id) {
        setPhaseCompletedNotice({
          projectId: timerData.project_id,
          phaseTitle: timerData.completed_phase_title || '当前阶段',
        });
      }
      setEvents((currentEvents) =>
        mergeEventIntoState(currentEvents, {
          ...event,
          ...optimisticUpdates,
          status: timerData.event_status || optimisticUpdates.status,
          actual_start_time:
            timerData.actual_start_time ?? optimisticUpdates.actual_start_time ?? event.actual_start_time ?? null,
          actual_end_time:
            timerData.actual_end_time ?? optimisticUpdates.actual_end_time,
          work_log: timerData.work_log ?? event.work_log,
        })
      );

      if (shouldRefreshTaskLibrary && typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent(TASK_LIBRARY_REFRESH_EVENT, {
            detail: { taskId: event.source_id, reason: 'task_status_changed' },
          })
        );
      }
      return true;
    } catch (updateError) {
      await refreshSchedule(currentDate);
      setError(updateError instanceof Error ? updateError.message : '状态更新失败');
      return false;
    } finally {
      setEventMutating(event.id, false);
    }
  };

  const handleStatusToggle = async (event, { complete = false } = {}) => {
    if (event.status === 'canceled' || event.work_log?.completion === 'task' || isEventMutating(event.id)) return;
    if (complete || event.work_log?.completion === 'segment') {
      return applyLinkedTimerAction(event, 'stop', {
        status: 'completed', actual_end_time: event.actual_end_time || new Date().toISOString(),
      });
    }
    const transition = getNextTimerTransition(event);
    if (transition.action === 'restart') {
      const confirmed = await confirmWithDialog({
        title: '确认重新开始计时',
        description: '该事项已完成。若刚才是误触，确认后将重新开始计时。是否继续？',
        confirmLabel: '重新开始',
        cancelLabel: '取消',
        tone: 'danger',
      });
      if (!confirmed) return;
    }

    const now = new Date().toISOString();
    if (!getTimerActionTarget(event)) {
      const updates = { status: transition.nextStatus };
      if (transition.action === 'restart') updates.actual_start_time = now;
      return persistEventUpdate(event, updates, {
        optimisticEvent: { ...event, ...updates },
      });
    }
    if (transition.action === 'stop') {
      await applyLinkedTimerAction(event, 'stop', {
        status: 'completed',
        actual_end_time: now,
      });
    } else {
      await applyLinkedTimerAction(event, 'start', {
        status: 'in_progress',
        actual_start_time: transition.action === 'start' ? event.actual_start_time || now : now,
        actual_end_time: null,
      });
    }
  };

  const handleFinishSegment = (event) => {
    if (isEventMutating(event.id)) return false;
    return applyLinkedTimerAction(event, 'finish_segment', {
      status: 'completed', actual_end_time: new Date().toISOString(),
    });
  };

  const handleContinueEvent = async (event) => {
    if (isEventMutating(event.id)) return false;
    setError('');
    setEventMutating(event.id, true);
    try {
      const { data, error: requestError } = await continueScheduleEvent(event.id, formatScheduleTime(new Date()));
      if (requestError || !data?.id) {
        setError(requestError || '续排失败，请重试');
        return false;
      }
      const start = getValidDate(data.start_time);
      if (start && isSameDay(start, currentDate)) {
        setEvents((previous) => mergeEventIntoState(previous, data));
      }
      setContinuationNotice(data);
      window.dispatchEvent(new CustomEvent(TASK_LIBRARY_REFRESH_EVENT, { detail: { taskId: data.source_id } }));
      return true;
    } finally {
      setEventMutating(event.id, false);
    }
  };

  const handlePauseEvent = (event) => {
    if (!event?.id || isEventMutating(event.id)) return false;
    if (getTimerActionTarget(event)) {
      return applyLinkedTimerAction(event, 'pause', { status: 'pending', actual_end_time: null });
    }
    return persistEventUpdate(event, { status: 'pending' }, {
      optimisticEvent: { ...event, status: 'pending', actual_end_time: null },
      refreshTaskLibrary: true,
    });
  };

  const handleEditEvent = (event, updates, date) => {
    const targetDate = parseScheduleDateParam(date);
    if (!targetDate || !event?.id || isEventMutating(event.id)) return false;
    return persistEventUpdate(event, updates, { targetDate });
  };

  const handleDeleteEvent = async (event) => {
    if (!event?.id) {
      return;
    }

    setError('');
    setEventMutating(event.id, true);
    setEvents((currentEvents) => currentEvents.filter((currentEvent) => currentEvent.id !== event.id));

    try {
      const { error: requestError } = await deleteScheduleEvent(event.id);
      if (requestError) {
        throw new Error(requestError);
      }

      if ((isTaskEvent(event) || isSubtaskEvent(event)) && typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent(TASK_LIBRARY_REFRESH_EVENT, {
            detail: { taskId: event.source_id, reason: 'task_unscheduled' },
          })
        );
      }
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : '删除事件失败');
      await refreshSchedule(currentDate);
    } finally {
      setEventMutating(event.id, false);
    }
  };

  const handleMoveStep = async (event, direction) => {
    const periodLabel = getPeriodLabel(event);
    const periodEvents = groupedEvents[periodLabel] || [];
    const currentIndex = periodEvents.findIndex((currentEvent) => currentEvent.id === event.id);
    const targetIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1;

    if (currentIndex < 0 || targetIndex < 0 || targetIndex >= periodEvents.length) {
      return;
    }

    const updatedEvents = buildSwappedEvents(periodEvents, currentIndex, targetIndex);
    await persistMultipleEvents(updatedEvents);
  };

  const handleTimeChange = async (event, { startTime, endTime, targetDate }) => {
    if (!startTime || !endTime) {
      return;
    }

    const fallbackStart = getValidDate(event.start_time) ?? new Date(targetDate);
    const fallbackEnd = getValidDate(event.end_time) ?? new Date(fallbackStart.getTime() + DEFAULT_EVENT_DURATION_MS);
    const nextStartDate = buildDateWithTime(targetDate, startTime, fallbackStart) ?? new Date(fallbackStart);
    let nextEndDate = buildDateWithTime(targetDate, endTime, fallbackEnd) ?? new Date(fallbackEnd);

    if (nextEndDate.getTime() <= nextStartDate.getTime()) {
      nextEndDate = new Date(nextStartDate.getTime() + MIN_EVENT_DURATION_MS);
    }

    await persistEventUpdate(
      event,
      {
        start_time: formatScheduleTime(nextStartDate),
        end_time: formatScheduleTime(nextEndDate),
      },
      {
        optimisticEvent: {
          ...event,
          start_time: formatScheduleTime(nextStartDate),
          end_time: formatScheduleTime(nextEndDate),
        },
      }
    );
  };

  const handleToggleExpand = (label) => {
    setExpandedPeriods((currentState) => ({
      ...currentState,
      [label]: !currentState[label],
    }));
  };

  const handleToggleComposer = (label) => {
    setComposerPeriod((currentValue) => (currentValue === label ? null : label));
  };

  return {
    clearError,
    composerPeriod,
    continuationNotice,
    dismissContinuationNotice: () => setContinuationNotice(null),
    createCustomEvent,
    createTaskEvent,
    currentDate,
    error,
    eventStats,
    events,
    expandedPeriods,
    groupedEvents,
    handleContinueEvent,
    handleDateChange,
    handleDeleteEvent,
    handleEditEvent,
    handleFinishSegment,
    handleGenerateDaily,
    handleMoveStep,
    handlePauseEvent,
    handleStatusToggle,
    handleTimeChange,
    handleToggleComposer,
    handleToggleExpand,
    isEventMutating,
    loading,
    phaseCompletedNotice,
    dismissPhaseCompletedNotice: () => setPhaseCompletedNotice(null),
    schedulingSummary,
  };
}
