'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { addDays, format, isSameDay, isToday, startOfDay } from 'date-fns';
import { zhCN } from 'date-fns/locale';

import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { useModal } from '@/context/ModalContext';
import useForegroundSync from '@/hooks/useForegroundSync';
import { getCurrentUserId } from '@/services/userSession';
import { fixPlannedBlocks, saveDayBudget, updateTaskProgress } from '@/services/scheduleApi';
import useRollingPlan from './useRollingPlan';
import { recordAgentFeedback } from '../utils/agentMemory';
import { advanceProposal } from '../utils/nextStep';
import { buildRollingPlan } from '../utils/rollingPlan';
import useSlotPicker from './useSlotPicker';
import { choosePlacement, placementOptions, readCalendar, sameSlot, slotLabel, deferProposal } from '../utils/placementOptions';
import { getCachedView, invalidateCachedView, setCachedView } from '@/utils/viewCache';

import {
  DEFAULT_EVENT_DURATION_MS,
  PERIODS,
  TASK_ADD_EVENT,
  TASK_LIBRARY_REFRESH_EVENT,
} from '../constants';
import {
  buildDateWithTime,
  buildSwappedEvents,
  formatScheduleTime,
  getDayOfWeek,
  getEventDurationMs,
  getPeriodLabel,
  getResolvedSourceType,
  getValidDate,
  isSubtaskEvent,
  isTaskEvent,
  mergeEventIntoState,
  normalizeEvents,
  parseScheduleDateParam,
  replaceEventsInState,
  sortEventsByTime,
} from '../utils/scheduleEventUtils';
import { findConflict, findOpenSlot, preferenceForDate, roundUpToFiveMinutes } from '../utils/scheduleSlots';
import {
  createScheduleEvent,
  deleteScheduleEvent,
  fetchDailySchedule,
  fetchDayPreference,
  generateDailySchedule,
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

  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // StrictMode remounts the dialog immediately. Only a real dismissal cancels the action.
      queueMicrotask(() => {
        if (!mounted.current && !settledRef.current) onResolve(false);
      });
    };
  }, [onResolve]);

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
  const projectParam = Number(searchParams?.get('project'));
  const { openModal, closeModal } = useModal();

  const [currentDate, setCurrentDate] = useState(
    () => parseScheduleDateParam(dateParam) || new Date()
  );
  const dateKey = format(currentDate, 'yyyy-MM-dd');
  const dayCacheKey = `schedule:u${getCurrentUserId()}:${dateKey}`;
  const initialCachedSchedule = getCachedView(dayCacheKey);
  const [events, setEvents] = useState(() => initialCachedSchedule?.events || []);
  const [loading, setLoading] = useState(() => !initialCachedSchedule);
  const [loadFailed, setLoadFailed] = useState(false);
  const [weekly, setPreference] = useState(null);
  const [placing, setPlacing] = useState(false);
  const { choose: chooseSlot, dialog: slotDialog } = useSlotPicker();
  const [generating, setGenerating] = useState(false);
  const [placementNotice, setPlacementNotice] = useState('');
  const [lastMove, setLastMove] = useState(null);
  const writing = useRef(false);
  const queuedTask = useRef(null);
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
  const scrolledEventRef = useRef(null);
  const loadSequence = useRef(0);
  const selectedDay = useRef(dateKey);

  const handleDateChange = useCallback((newDate) => {
    if (!newDate || isSameDay(newDate, currentDate)) return;
    selectedDay.current = format(newDate, 'yyyy-MM-dd');
    ++loadSequence.current;
    setEvents([]);
    setPreference(null);
    setSchedulingSummary(null);
    setPlacementNotice('');
    setError('');
    setLoading(true);
    setCurrentDate(newDate);
    setComposerPeriod(null);
    setPhaseCompletedNotice(null);
    setExpandedPeriods({ 上午: true, 下午: true, 晚上: true });
  }, [currentDate]);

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

  const previousParam = useRef(dateParam);
  useEffect(() => {
    if (previousParam.current === dateParam) return;
    previousParam.current = dateParam;
    handleDateChange(parseScheduleDateParam(dateParam) || new Date());
  }, [dateParam, handleDateChange]);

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
    if (isMutating) {
      ++loadSequence.current;
      invalidateCachedView(dayCacheKey);
      setPlacementNotice('');
    }
    setMutatingEventIds((currentState) => {
      const nextState = { ...currentState };
      if (isMutating) {
        nextState[eventId] = true;
      } else {
        delete nextState[eventId];
      }
      return nextState;
    });
  }, [dayCacheKey]);

  const isEventMutating = useCallback((eventId) => Boolean(mutatingEventIds[eventId]), [mutatingEventIds]);

  const refreshSchedule = useCallback(
    async (targetDate = currentDate, showLoading = false, { preserveEvents = false } = {}) => {
      const scheduleDate = format(targetDate, 'yyyy-MM-dd');
      if (selectedDay.current !== scheduleDate) return false;
      const sequence = ++loadSequence.current;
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

      setLoadFailed(Boolean(requestError));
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
    let disposed = false;
    Promise.resolve(fetchDayPreference(getDayOfWeek(currentDate))).then((result) => {
      if (!disposed) setPreference(result?.data ?? null);
    });
    return () => { disposed = true; };
  }, [currentDate, refreshSchedule]);

  const busy = placing || generating || Object.keys(mutatingEventIds).length > 0;
  const planning = useRollingPlan({ currentDate, busy, loading, events });
  const retryPlanning = planning.retry;
  const preference = useMemo(() => planning.plan?.day.preference ?? preferenceForDate(weekly, currentDate),
    [currentDate, planning.plan, weekly]);
  useForegroundSync(
    useCallback(async () => {
      if (busy || loading) return false;
      const refreshed = await refreshSchedule(currentDate, false, { preserveEvents: true });
      if (refreshed === false) return false;
      window.dispatchEvent(new Event(TASK_LIBRARY_REFRESH_EVENT));
      return true;
    }, [busy, currentDate, loading, refreshSchedule]),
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
        if (dateKey !== selectedDay.current) return true;
        setEvents((currentEvents) => (
          targetDate && !isSameDay(targetDate, currentDate)
            ? currentEvents.filter(({ id }) => id !== event.id)
            : mergeEventIntoState(currentEvents, updatedEvent)
        ));

        if (targetDate && !isSameDay(targetDate, currentDate)) {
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
    [currentDate, dateKey, refreshSchedule, setEventMutating]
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
        await refreshSchedule(currentDate);
        setError(updateError instanceof Error ? updateError.message : '顺序更新失败');
        return false;
      } finally {
        updatedEvents.forEach((event) => setEventMutating(event.id, false));
      }
    },
    [currentDate, refreshSchedule, setEventMutating]
  );

  const createPlacement = useCallback(async (payload, task) => {
    if (writing.current || loading) return false;
    writing.current = true;
    setPlacing(true);
    setPlacementNotice('');
    setError('');
    const target = payload.start_time.slice(0, 10);
    const idempotencyKey = payload.source_id
      ? `task-placement:${target}:${payload.source_type}:${payload.source_id}`
      : undefined;
    try {
      const { data, error: requestError } = await createScheduleEvent(payload, { idempotencyKey });
      if (requestError) {
        if (dateKey === selectedDay.current) setError(requestError);
        return false;
      }
      invalidateCachedView('schedule:u' + getCurrentUserId() + ':' + target);
      if (dateKey === selectedDay.current) {
        ++loadSequence.current;
        const created = { ...payload, ...data, launch_link: data?.launch_link ?? task?.launch_link ?? null };
        if (target === dateKey) setEvents((current) => mergeEventIntoState(current, created));
        const period = getPeriodLabel(created);
        setExpandedPeriods((current) => ({ ...current, [period]: true }));
        setSchedulingSummary(null);
        setPlacementNotice('已安排「' + created.title + '」 · ' + slotLabel({ start: new Date(created.start_time), end: new Date(created.end_time) }));
        if (!task) setComposerPeriod(null);
      }
      if (task?.id) {
        window.dispatchEvent(new CustomEvent(TASK_LIBRARY_REFRESH_EVENT, {
          detail: { taskId: task.id, reason: 'task_scheduled', sourceType: payload.source_type },
        }));
      }
      return true;
    } finally {
      writing.current = false;
      setPlacing(false);
    }
  }, [dateKey, loading]);

  const previewChoices = useCallback((task, periodLabel) => {
    const plan = planning.plan;
    if (!plan) return null;
    return placementOptions(plan.inputs, {
      task, date: currentDate, now: plan.now, days: plan.days,
      period: PERIODS.includes(periodLabel) ? periodLabel : null,
    });
  }, [currentDate, planning.plan]);

  const placeTask = useCallback((task, slot) => createPlacement({
    user_id: getCurrentUserId(),
    title: task?.title || '未命名任务',
    description: task?.description || '',
    start_time: formatScheduleTime(slot.start),
    end_time: formatScheduleTime(slot.end),
    is_flexible: true,
    source_type: String(task?.kind || task?.source_type || 'task').toLowerCase() === 'subtask' ? 'subtask' : 'task',
    source_id: task?.id || null,
    status: 'pending',
  }, task), [createPlacement]);

  const acceptSuggestion = (task, slot) => {
    if (busy || loading || loadFailed || planning.refreshing || selectedDay.current !== dateKey) return false;
    if (!isToday(slot.start) || +slot.start < Date.now() - 60000 || findConflict(events, slot.start, slot.end)) {
      planning.retry();
      setError('刚才的空档已变化，正在更新建议。');
      return false;
    }
    return placeTask(task, slot);
  };

  const createTaskEvent = useCallback(async (task, periodLabel, acceptedSlot) => {
    if (writing.current || loading || selectedDay.current !== dateKey) return false;
    try {
      const result = await choosePlacement({
        task, date: currentDate, title: task.title, period: PERIODS.includes(periodLabel) ? periodLabel : null,
      }, chooseSlot, acceptedSlot);
      if (result.canceled || selectedDay.current !== dateKey) return false;
      if (result.error) throw new Error(result.error);
      return placeTask(task, result.data);
    } catch (cause) {
      if (selectedDay.current === dateKey) {
        setError(cause.message);
        retryPlanning();
      }
      return false;
    }
  }, [loading, placeTask, dateKey, currentDate, chooseSlot, retryPlanning]);

  const createCustomEvent = useCallback(async ({ title, description, startTime, endTime, endsAtMidnight }) => {
    const start = buildDateWithTime(currentDate, startTime);
    const end = buildDateWithTime(endsAtMidnight ? addDays(currentDate, 1) : currentDate, endTime);
    if (!title?.trim() || !start || !end || end <= start) {
      setError(!title?.trim() ? '请输入日程标题。' : '结束时间须晚于开始时间。');
      return false;
    }
    const conflict = findConflict(events, start, end);
    if (conflict) {
      setError(`与「${conflict.title}」时间冲突，请调整时段。`);
      return false;
    }
    return createPlacement({
      user_id: getCurrentUserId(),
      title: title.trim(),
      description: description?.trim() || '',
      start_time: formatScheduleTime(start),
      end_time: formatScheduleTime(end),
      is_flexible: true,
      source_type: 'custom',
      source_id: null,
      status: 'pending',
    });
  }, [createPlacement, currentDate, events]);

  useEffect(() => {
    if (!loading && queuedTask.current) {
      const queued = queuedTask.current;
      queuedTask.current = null;
      if (!error && queued.dateKey === dateKey) void createTaskEvent(queued.task, queued.period);
    }
    const handleQuickAdd = (browserEvent) => {
      const { task, period } = browserEvent?.detail || {};
      if (!task) {
        return;
      }
      if (loading) queuedTask.current = { task, period, dateKey };
      else void createTaskEvent(task, period);
    };

    window.addEventListener(TASK_ADD_EVENT, handleQuickAdd);
    return () => {
      window.removeEventListener(TASK_ADD_EVENT, handleQuickAdd);
    };
  }, [createTaskEvent, dateKey, error, loading]);

  const handleBudgetChange = async (budget) => {
    if (writing.current || busy) return false;
    writing.current = true;
    setPlacing(true);
    setError('');
    try {
      const result = await saveDayBudget(dateKey, budget);
      if (result.error) {
        setError(result.error);
        return false;
      }
      if (selectedDay.current === dateKey) {
        setPreference(result.data);
        if (planning.plan?.change) planning.resetChange();
        setSchedulingSummary(null);
        setPlacementNotice(budget ? '仅调整了这一天的工作量，已固定的安排保留。' : '已恢复每周设置。');
      }
      planning.retry();
      return true;
    } finally {
      writing.current = false;
      setPlacing(false);
    }
  };

  const handleFixBlocks = async (block = null) => {
    const plan = planning.plan;
    if (writing.current || busy || loading || !plan || planning.refreshing) return;
    const blocks = block ? [block] : [...plan.firstBlocks.values()];
    writing.current = true;
    setGenerating(true);
    setError('');
    setPlacementNotice('');
    try {
      const result = await fixPlannedBlocks({
        schedule_date: dateKey,
        not_before: formatScheduleTime(new Date()),
        include_habits: !block,
        ...(plan.inputs.todayChange ? { today_change: plan.inputs.todayChange } : {}),
        ...(plan.route ? { today_route: plan.route } : {}),
        ...(plan.todayTasks ? { today_tasks: plan.todayTasks } : {}),
        blocks: blocks.map(({ task, start, end }) => ({
          source_type: task.kind, source_id: task.id,
          start_time: formatScheduleTime(new Date(start)), end_time: formatScheduleTime(new Date(end)),
        })),
      });
      if (result.error) {
        if (selectedDay.current === dateKey) setError(result.error);
        return;
      }
      invalidateCachedView(dayCacheKey);
      window.dispatchEvent(new CustomEvent(TASK_LIBRARY_REFRESH_EVENT, { detail: { reason: 'schedule_generated' } }));
      if (selectedDay.current !== dateKey) return;
      ++loadSequence.current;
      const updated = sortEventsByTime(normalizeEvents(result.data));
      setEvents(updated);
      setExpandedPeriods({ 上午: true, 下午: true, 晚上: true });
      setSchedulingSummary(block ? null : result.data.scheduling_summary);
      if (block) {
        setPlacementNotice(`已固定「${block.task.title}」 · ${format(block.start, 'HH:mm')}–${format(block.end, 'HH:mm')}`);
      }
    } finally {
      writing.current = false;
      setGenerating(false);
    }
  };

  const handleGenerateDaily = async () => {
    if (writing.current || loading || startOfDay(currentDate) < startOfDay(new Date())) return;
    if (planning.plan?.enabled && !planning.plan.day.rest) return handleFixBlocks();
    writing.current = true;
    setGenerating(true);
    setError('');
    setPlacementNotice('');
    try {
      const day = preference || (await fetchDayPreference(getDayOfWeek(currentDate)))?.data;
      if (dateKey !== selectedDay.current) return;
      const restDay = day?.is_workday === false || (day?.max_daily_hours != null && Number(day.max_daily_hours) <= 0);
      if (restDay) {
        const scheduleLabel = format(currentDate, 'M月d日 EEEE', { locale: zhCN });
        const confirmed = await confirmWithDialog({
          title: '确认在休息日安排日程',
          description: `${scheduleLabel} 被设定为休息日，是否继续安排工作日程？`,
          confirmLabel: '继续安排',
          tone: 'default',
        });
        if (!confirmed || dateKey !== selectedDay.current) return;
      }

      const earliest = isToday(currentDate) ? formatScheduleTime(roundUpToFiveMinutes(new Date())) : undefined;
      const { data, error: requestError } = await generateDailySchedule(dateKey, restDay, earliest);
      if (requestError) {
        if (dateKey === selectedDay.current) {
          setError(requestError);
          setSchedulingSummary(null);
        }
        return;
      }
      const nextEvents = sortEventsByTime(normalizeEvents(data));
      const nextSummary = data?.scheduling_summary ?? null;
      setCachedView(dayCacheKey, { events: nextEvents, schedulingSummary: nextSummary });
      if (selectedDay.current === dateKey) {
        ++loadSequence.current;
        setEvents(nextEvents);
        setSchedulingSummary(nextSummary);
        setExpandedPeriods({ 上午: true, 下午: true, 晚上: true });
      }
      window.dispatchEvent(new CustomEvent(TASK_LIBRARY_REFRESH_EVENT, {
        detail: { reason: 'schedule_generated' },
      }));
    } finally {
      writing.current = false;
      setGenerating(false);
    }
  };

  const moveWork = async ({ event, block, undo, preview, advance = false }) => {
    if (writing.current || busy || loading) return false;
    writing.current = true;
    setPlacing(true);
    setError('');
    const original = undo?.original || { start: new Date(block?.start ?? event.start_time), end: new Date(block?.end ?? event.end_time) };
    const read = async () => {
      const input = await readCalendar();
      if (selectedDay.current !== dateKey) return null;
      if (event) {
        const current = input.events.find((row) => row.id === event.id);
        const expected = undo?.slot || original;
        if (!current || !['pending', 'in_progress'].includes(current.status)
          || +new Date(current.start_time) !== +expected.start || +new Date(current.end_time) !== +expected.end) {
          throw new Error('这条日程已变化，请刷新后重试。');
        }
        if (advance && !undo) {
          const day = buildRollingPlan({ ...input, tasks: [] }).days[0];
          const proposal = advanceProposal(input, day, current);
          if (day.key !== dateKey || !proposal || current.source_type !== event.source_type || current.source_id !== event.source_id) {
            throw new Error('这项任务或今天的空档已变化，保留原安排。');
          }
          return proposal.slot;
        }
      }
      if (block && !undo) {
        const current = input.tasks.find((item) => item.id === block.task.id && item.kind === block.task.kind);
        if (!current || +new Date(current.defer_until || 0) !== +new Date(block.task.defer_until || 0)) {
          throw new Error('任务安排已变化，请刷新后重试。');
        }
      }
      if (!undo) return deferProposal({ ...input, todayChange: planning.plan?.change }, planning.plan, event, block);
      if (findConflict(input.events, original.start, original.end, event?.id)) {
        throw new Error('原时间已被占用，已保留当前安排。');
      }
      return original;
    };
    try {
      const slot = await read();
      if (selectedDay.current !== dateKey) return false;
      if (!slot) throw new Error('近期没有合适的后续空档，原安排已保留。');
      if (!undo && (advance || !sameSlot(preview, slot) || !isSameDay(slot.start, currentDate))) {
        const ok = await confirmWithDialog({ title: '确认改期', description: '将「' + (block?.task.title ?? event.title)
          + '」' + (advance ? '从' + slotLabel(original) + ' 提前至' : '移至') + slotLabel(slot) + '？',
          confirmLabel: '确认改期', tone: 'default' });
        if (!ok || selectedDay.current !== dateKey) return false;
        if (!sameSlot(slot, await read())) throw new Error('空档已变化，请重新选择。');
      }
      const stamp = formatScheduleTime;
      if (block) {
        const result = await updateTaskProgress({
          source_type: block.task.kind, source_id: block.task.id, start_time: stamp(original.start), end_time: stamp(original.end),
          ...(undo ? { action: 'undo_defer', expected_defer_until: stamp(undo.slot.start), defer_until: block.task.defer_until || null }
            : { action: 'defer', defer_until: stamp(slot.start) }),
        });
        if (result.error) throw new Error(result.error);
      } else {
        const expected = undo?.slot || original;
        const result = await updateScheduleEvent(event.id, {
          start_time: stamp(slot.start), end_time: stamp(slot.end),
          expected_start_time: stamp(expected.start), expected_end_time: stamp(expected.end),
        });
        if (result.error) throw new Error(result.error);
      }
      for (const time of [original.start, (undo?.slot || slot).start]) {
        invalidateCachedView('schedule:u' + getCurrentUserId() + ':' + format(time, 'yyyy-MM-dd'));
      }
      window.dispatchEvent(new Event(TASK_LIBRARY_REFRESH_EVENT));
      if (selectedDay.current !== dateKey) return true;
      const message = '「' + (block?.task.title ?? event.title) + '」' + (undo ? '已恢复到' : '已移至') + slotLabel(slot);
      setLastMove(undo ? null : { event, block, original, slot, message, advance });
      if (!undo && !advance) recordAgentFeedback('defer');
      setPlacementNotice(message);
      await refreshSchedule(currentDate, false, { preserveEvents: true });
      return true;
    } catch (cause) {
      setError(cause.message);
      planning.retry();
      return false;
    } finally {
      writing.current = false;
      setPlacing(false);
    }
  };

  const handleStatusToggle = async (event, { block, action = 'complete', minutes, deferSlot } = {}) => {
    if (writing.current || busy || event?.status === 'canceled' || (!event && !block)) return false;
    const linked = block || (event.source_id && (isTaskEvent(event) || isSubtaskEvent(event)));
    if (event?.status === 'completed') {
      if (event.work_log?.completion) return false;
      return persistEventUpdate(event, { status: 'pending' }, { refreshTaskLibrary: Boolean(linked) });
    }
    const start = block?.start ?? +new Date(event.start_time);
    if (action === 'defer') return moveWork({ event, block, preview: deferSlot });
    if (!linked) return persistEventUpdate(event, { status: 'completed' });
    const key = block?.key ?? event.id;
    writing.current = true;
    setEventMutating(key, true);
    setError('');
    setPlacementNotice('');
    try {
      const { data, error: failure } = await updateTaskProgress({
        source_type: block?.task.kind ?? getResolvedSourceType(event),
        source_id: block?.task.id ?? event.source_id,
        ...(block ? { start_time: formatScheduleTime(new Date(start)), end_time: formatScheduleTime(new Date(block.end)) }
          : { event_id: event.id }),
        action,
        ...(action === 'remaining' ? { remaining_minutes: minutes } : {}),
      });
      if (failure) throw new Error(failure);
      invalidateCachedView(dayCacheKey);
      window.dispatchEvent(new CustomEvent(TASK_LIBRARY_REFRESH_EVENT, { detail: { reason: 'task_status_changed' } }));
      if (dateKey !== selectedDay.current) return true;
      if (data?.phase_completed && data.project_id) {
        setPhaseCompletedNotice({ projectId: data.project_id, phaseTitle: data.completed_phase_title || '当前阶段' });
      }
      if (action === 'remaining') setPlacementNotice(planning.plan?.enabled
        ? `已按剩余 ${minutes} 分钟重新安排。` : `已保存剩余 ${minutes} 分钟。`);
      if (block) planning.finishOne(block.key);
      await refreshSchedule(currentDate, false, { preserveEvents: true });
      return true;
    } catch (problem) {
      if (dateKey === selectedDay.current) {
        await refreshSchedule(currentDate, false, { preserveEvents: true });
        setError(problem.message || '任务进度更新失败，请重试。');
      }
      return false;
    } finally {
      setEventMutating(key, false);
      writing.current = false;
    }
  };

  const handleEditEvent = (event, updates, date) => {
    const targetDate = parseScheduleDateParam(date);
    if (!targetDate || !event?.id || isEventMutating(event.id)) return false;
    return persistEventUpdate(event, updates, { targetDate, refreshTaskLibrary: !isSameDay(targetDate, currentDate) });
  };

  const handleReschedule = async (event, suggestedSlot) => {
    if (busy || !['pending', 'in_progress'].includes(event.status)) return;
    let targetDate = currentDate;
    let slot = suggestedSlot;
    if (!slot) {
      targetDate = addDays(new Date(Math.max(+startOfDay(currentDate), +startOfDay(new Date()))), 1);
      setEventMutating(event.id, true);
      try {
        const [schedule, day] = await Promise.all([
          fetchDailySchedule(format(targetDate, 'yyyy-MM-dd')), fetchDayPreference(getDayOfWeek(targetDate)),
        ]);
        if (dateKey !== selectedDay.current) return;
        if (schedule.error || day.error) {
          setError(schedule.error || day.error);
          return;
        }
        slot = findOpenSlot({
          date: targetDate, events: normalizeEvents(schedule.data), preference: day.data,
          minutes: getEventDurationMs(event) / 60_000, exceptId: event.id,
        });
        if (!slot) {
          setError('次日也没有足够的连续空档，请手动调整日期或时长。');
          return;
        }
        if (!(await confirmWithDialog({
          title: '确认改期',
          description: `将「${event.title}」移至${day.data?.is_workday === false ? '休息日 ' : ''}${format(slot.start, 'M月d日 HH:mm')}–${format(slot.end, 'HH:mm')}？`,
          confirmLabel: '确认改期', tone: 'default',
        }))) return;
      } finally {
        setEventMutating(event.id, false);
      }
    }
    const saved = await handleEditEvent(event, {
      start_time: formatScheduleTime(slot.start), end_time: formatScheduleTime(slot.end),
    }, format(targetDate, 'yyyy-MM-dd'));
    if (saved) {
      setPlacementNotice(`「${event.title}」已移至 ${format(slot.start, 'M月d日 HH:mm')}–${format(slot.end, 'HH:mm')}`);
    }
  };

  const handleDeleteEvent = async (event, release = false) => {
    if (!event?.id || isEventMutating(event.id)) return;
    const confirmed = await confirmWithDialog(release ? {
      title: '解除固定时间？',
      description: `移除「${event.title}」的固定时段，保留原任务和已记录的工时，按剩余工作量重新分配。`,
      confirmLabel: '转为弹性安排', tone: 'default',
    } : {
      title: '删除这条日程？',
      description: `「${event.title}」${event.actual_start_time ? '及历史工时记录' : ''}将被删除。${isTaskEvent(event) || isSubtaskEvent(event) ? '关联的项目任务会保留。' : ''}`,
      confirmLabel: '删除',
    });
    if (!confirmed || dateKey !== selectedDay.current) return;
    setError('');
    setEventMutating(event.id, true);
    setEvents((currentEvents) => currentEvents.filter((currentEvent) => currentEvent.id !== event.id));

    try {
      const { error: requestError } = await deleteScheduleEvent(event.id, release);
      if (requestError) {
        throw new Error(requestError);
      }

      if (release && dateKey === selectedDay.current) {
        setSchedulingSummary(null);
        setPlacementNotice(`已解除「${event.title}」的固定时间，任务会按进度重新分配。`);
      }
      if ((isTaskEvent(event) || isSubtaskEvent(event)) && typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent(TASK_LIBRARY_REFRESH_EVENT, {
            detail: { taskId: event.source_id, reason: 'task_unscheduled' },
          })
        );
      }
    } catch (deleteError) {
      await refreshSchedule(currentDate);
      setError(deleteError instanceof Error ? deleteError.message : '删除事件失败');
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
    const nextEndDate = buildDateWithTime(targetDate, endTime, fallbackEnd) ?? new Date(fallbackEnd);

    if (nextEndDate.getTime() <= nextStartDate.getTime()) {
      setError('结束时间须晚于开始时间，请调整起止时间。');
      return false;
    }
    const conflict = findConflict(events, nextStartDate, nextEndDate, event.id);
    if (conflict) {
      setError(`与「${conflict.title}」时间冲突，已保留原安排。`);
      return false;
    }

    return persistEventUpdate(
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
    busy,
    acceptSuggestion,
    previewChoices,
    slotDialog,
    loadFailed,
    retryDay: () => refreshSchedule(currentDate, true),
    requestedEvent: eventParam,
    requestedProject: Number.isSafeInteger(projectParam) && projectParam > 0 ? projectParam : null,
    planning,
    handleBudgetChange,
    handleFixBlocks,
    clearError,
    composerPeriod,
    createCustomEvent,
    createTaskEvent,
    currentDate,
    error,
    events,
    expandedPeriods,
    groupedEvents,
    handleDateChange,
    handleDeleteEvent,
    handleEditEvent,
    handleGenerateDaily,
    handleMoveStep,
    handleReschedule,
    handleStatusToggle,
    handleTimeChange,
    handleToggleComposer,
    handleToggleExpand,
    isEventMutating,
    loading,
    generating,
    preference,
    placementNotice,
    advanceEvent: (event, title, preview) => moveWork({ event: { ...event, title }, preview, advance: true }),
    undoMove: lastMove && lastMove.message === placementNotice
      ? { label: lastMove.advance ? '撤销提前' : '撤销推迟', run: () => moveWork({ ...lastMove, undo: lastMove }) } : null,
    dismissPlacementNotice: () => setPlacementNotice(''),
    phaseCompletedNotice,
    dismissPhaseCompletedNotice: () => setPhaseCompletedNotice(null),
    schedulingSummary,
  };
}
