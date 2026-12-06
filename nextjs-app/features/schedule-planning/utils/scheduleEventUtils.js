import { format } from 'date-fns';

import {
  DEFAULT_EVENT_DURATION_MS,
  MIN_EVENT_DURATION_MS,
  PERIOD_START_HOURS,
} from '../constants';

export const getDayOfWeek = (targetDate) => {
  const dayOfWeek = targetDate.getDay();
  return dayOfWeek === 0 ? 7 : dayOfWeek;
};

export const normalizeEvents = (data) => {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.events)) return data.events;
  return [];
};

export const getValidDate = (value) => {
  if (!value) return null;
  const parsedDate = new Date(value);
  return Number.isNaN(parsedDate.getTime()) ? null : parsedDate;
};

// Schedule dates are local calendar times, the same format as generated slots.
export const formatScheduleTime = (date) => format(date, "yyyy-MM-dd'T'HH:mm:ss");

export function getScheduleEventPath(path, event) {
  const start = getValidDate(event?.start_time);
  return start ? `${path}?date=${format(start, 'yyyy-MM-dd')}&event=${event.id}` : path;
}

/**
 * 解析并校验 URL 中的 ?date=YYYY-MM-DD 参数，无效则返回 null
 * @param {string | null | undefined} dateParam
 * @returns {Date | null}
 */
export const parseScheduleDateParam = (dateParam) => {
  if (typeof dateParam !== 'string') {
    return null;
  }

  const trimmed = dateParam.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) {
    return null;
  }

  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  const parsed = new Date(year, month - 1, day);

  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return null;
  }

  return parsed;
};

export const sortEventsByTime = (eventList = []) =>
  [...eventList].sort((leftEvent, rightEvent) => {
    const leftTime = getValidDate(leftEvent?.start_time)?.getTime() ?? Number.MAX_SAFE_INTEGER;
    const rightTime = getValidDate(rightEvent?.start_time)?.getTime() ?? Number.MAX_SAFE_INTEGER;
    if (leftTime !== rightTime) {
      return leftTime - rightTime;
    }
    return String(leftEvent?.title || '').localeCompare(String(rightEvent?.title || ''), 'zh-Hans-CN');
  });

export const isTaskEvent = (event) => String(event?.source_type || '').toLowerCase() === 'task';

export const isSubtaskEvent = (event) =>
  String(event?.resolved_source_type || event?.source_type || '').toLowerCase() === 'subtask';

export const isHabitEvent = (event) =>
  String(event?.resolved_source_type || event?.source_type || '').toLowerCase() === 'habit';

export const isCompletedEvent = (event) => String(event?.status || '').toLowerCase() === 'completed';

export const isInProgressEvent = (event) => String(event?.status || '').toLowerCase() === 'in_progress';

export const getResolvedSourceType = (event) =>
  String(event?.resolved_source_type || event?.source_type || '').toLowerCase();

export const getSourceTypeLabel = (event) => {
  const resolvedType = getResolvedSourceType(event);
  if (resolvedType === 'subtask') return '子任务';
  if (resolvedType === 'habit') return '习惯';
  if (resolvedType === 'task') return '任务';
  return '临时事项';
};

export const getTimerActionTarget = (event) => event?.source_id || null;

export const getNextTimerTransition = (event) => {
  if (isCompletedEvent(event)) {
    return { action: 'restart', nextStatus: 'in_progress' };
  }
  if (isInProgressEvent(event)) {
    return { action: 'stop', nextStatus: 'completed' };
  }
  return { action: 'start', nextStatus: 'in_progress' };
};

export const getSchedulingStatusLabel = (event) => {
  switch (String(event?.scheduling_status || '').toLowerCase()) {
    case 'scheduled':
      return '已排入';
    case 'needs_decomposition':
      return '待拆分';
    case 'dependency_blocked':
      return '依赖阻塞';
    case 'non_workday':
      return '无可用时段';
    case 'overflow':
      return '容量不足';
    default:
      return null;
  }
};

export const getSchedulingStatusTone = (event) => {
  switch (String(event?.scheduling_status || '').toLowerCase()) {
    case 'scheduled':
      return 'moss';
    case 'needs_decomposition':
      return 'ochre';
    case 'dependency_blocked':
      return 'seal';
    case 'non_workday':
      return 'slate-ink';
    case 'overflow':
      return 'neutral';
    default:
      return 'neutral';
  }
};

export const getSchedulingStatusClasses = (event) => {
  switch (String(event?.scheduling_status || '').toLowerCase()) {
    case 'scheduled':
      return 'border-moss/30 bg-moss-soft text-moss';
    case 'needs_decomposition':
      return 'border-ochre/30 bg-ochre-soft text-ochre';
    case 'dependency_blocked':
      return 'border-seal/30 bg-seal-soft text-seal';
    case 'non_workday':
      return 'border-slate-ink/30 bg-slate-ink-soft text-slate-ink';
    case 'overflow':
    default:
      return 'border-rule bg-paper-muted text-ink-body';
  }
};

const formatElapsedDuration = (minutes) => {
  if (minutes < 60) {
    return `${minutes} 分钟`;
  }
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes > 0 ? `${hours} 小时 ${remainingMinutes} 分钟` : `${hours} 小时`;
};

/**
 * 提取事件实际计时展示文本（开始时间、结束时间与耗时）
 * @param {object} event
 * @returns {{ startLabel: string | null, endLabel: string | null, durationLabel: string | null } | null}
 */
export const formatActualTimingInfo = (event) => {
  const actualStart = getValidDate(event?.actual_start_time);
  const actualEnd = getValidDate(event?.actual_end_time);

  if (!actualStart && !actualEnd) {
    return null;
  }

  const startLabel = actualStart ? `开始 ${format(actualStart, 'HH:mm')}` : null;
  const endLabel = actualEnd ? `结束 ${format(actualEnd, 'HH:mm')}` : null;
  let durationLabel = null;

  if (actualStart && actualEnd && actualEnd.getTime() >= actualStart.getTime()) {
    const elapsedSeconds = event.work_log?.elapsed_seconds ?? (actualEnd.getTime() - actualStart.getTime()) / 1000;
    const elapsedMinutes = Math.max(0, Math.floor(elapsedSeconds / 60));
    durationLabel = `耗时 ${formatElapsedDuration(elapsedMinutes)}`;
  }

  return {
    startLabel,
    endLabel,
    durationLabel,
  };
};

export const getPeriodLabel = (event) => {
  const startDate = getValidDate(event?.start_time);
  if (!startDate) return '待安排';
  const hour = startDate.getHours();
  if (hour < 12) return '上午';
  if (hour < 18) return '下午';
  return '晚上';
};

export const getDefaultPeriod = (targetDate) => {
  const now = new Date();
  const isSameYear = now.getFullYear() === targetDate.getFullYear();
  const isSameMonth = now.getMonth() === targetDate.getMonth();
  const isSameDate = now.getDate() === targetDate.getDate();

  if (!isSameYear || !isSameMonth || !isSameDate) {
    return '上午';
  }
  if (now.getHours() < 12) return '上午';
  if (now.getHours() < 18) return '下午';
  return '晚上';
};

export const mergeEventIntoState = (currentEvents = [], eventToMerge) => {
  if (!eventToMerge) {
    return sortEventsByTime(currentEvents);
  }

  const nextEvents = [...currentEvents];
  const existingIndex = nextEvents.findIndex((event) => event?.id && event.id === eventToMerge.id);

  if (existingIndex >= 0) {
    nextEvents[existingIndex] = { ...nextEvents[existingIndex], ...eventToMerge };
  } else {
    nextEvents.push(eventToMerge);
  }

  return sortEventsByTime(nextEvents);
};

export const getEventDurationMs = (event) => {
  const startDate = getValidDate(event?.start_time);
  const endDate = getValidDate(event?.end_time);
  if (!startDate || !endDate) {
    return DEFAULT_EVENT_DURATION_MS;
  }
  const durationMs = endDate.getTime() - startDate.getTime();
  return durationMs > 0 ? durationMs : DEFAULT_EVENT_DURATION_MS;
};

export const buildDateWithTime = (targetDate, timeValue, fallbackDate = null) => {
  const baseDate = fallbackDate ? new Date(fallbackDate) : new Date(targetDate);
  const [hours, minutes] = String(timeValue || '')
    .split(':')
    .map((value) => Number.parseInt(value, 10));

  if (Number.isNaN(hours) || Number.isNaN(minutes)) {
    return null;
  }

  baseDate.setHours(hours, minutes, 0, 0);
  return baseDate;
};

export const toTimeInputValue = (dateValue) => {
  const parsedDate = getValidDate(dateValue);
  return parsedDate ? format(parsedDate, 'HH:mm') : '';
};

export const buildDroppedEventTimeRange = (targetDate, estimatedHours, periodLabel, periodEvents = []) => {
  const durationHours = Math.max(estimatedHours || 1, MIN_EVENT_DURATION_MS / (60 * 60 * 1000));
  const start = new Date(targetDate);
  start.setHours(PERIOD_START_HOURS[periodLabel] ?? 9, 0, 0, 0);

  const sortedPeriodEvents = sortEventsByTime(periodEvents).filter((event) => event?.start_time);
  if (sortedPeriodEvents.length > 0) {
    const lastEvent = sortedPeriodEvents[sortedPeriodEvents.length - 1];
    const lastEndTime = lastEvent?.end_time ? new Date(lastEvent.end_time) : new Date(lastEvent.start_time);
    if (lastEndTime.getTime() > start.getTime()) {
      start.setTime(lastEndTime.getTime());
    }
  }

  const end = new Date(start.getTime() + durationHours * 60 * 60 * 1000);
  return { start, end };
};

export const buildCustomEventInitialTimeRange = (
  periodEvents = [],
  periodLabel = '上午',
  targetDate = new Date()
) => {
  const sortedPeriodEvents = sortEventsByTime(periodEvents).filter((event) => event?.start_time);
  if (sortedPeriodEvents.length > 0) {
    const lastEvent = sortedPeriodEvents[sortedPeriodEvents.length - 1];
    const lastEndTime = getValidDate(lastEvent?.end_time) ?? getValidDate(lastEvent?.start_time);
    if (lastEndTime) {
      const start = new Date(lastEndTime);
      const end = new Date(start.getTime() + MIN_EVENT_DURATION_MS);
      return { start, end };
    }
  }

  const baseDate = getValidDate(targetDate) ?? new Date();
  const start = new Date(baseDate);
  start.setHours(PERIOD_START_HOURS[periodLabel] ?? 9, 0, 0, 0);
  const end = new Date(start.getTime() + MIN_EVENT_DURATION_MS);
  return { start, end };
};

export const replaceEventsInState = (currentEvents = [], updatedEvents = []) => {
  if (updatedEvents.length === 0) {
    return sortEventsByTime(currentEvents);
  }

  const updatesById = new Map(updatedEvents.filter((event) => event?.id).map((event) => [event.id, event]));
  return sortEventsByTime(
    currentEvents.map((event) => (updatesById.has(event.id) ? { ...event, ...updatesById.get(event.id) } : event))
  );
};

export const buildSwappedEvents = (eventsInPeriod, currentIndex, targetIndex) => {
  const currentEvent = eventsInPeriod[currentIndex];
  const targetEvent = eventsInPeriod[targetIndex];

  if (!currentEvent || !targetEvent) {
    return [];
  }

  const earlierStartDate = getValidDate(currentEvent.start_time) ?? getValidDate(targetEvent.start_time);
  if (!earlierStartDate) {
    return [];
  }

  const anchorStart =
    currentIndex > targetIndex
      ? getValidDate(targetEvent.start_time) ?? earlierStartDate
      : getValidDate(currentEvent.start_time) ?? earlierStartDate;

  const reorderedEvents = currentIndex > targetIndex ? [currentEvent, targetEvent] : [targetEvent, currentEvent];
  let cursor = new Date(anchorStart);

  return reorderedEvents.map((event) => {
    const startDate = new Date(cursor);
    const endDate = new Date(cursor.getTime() + getEventDurationMs(event));
    cursor = endDate;
    return {
      ...event,
      start_time: formatScheduleTime(startDate),
      end_time: formatScheduleTime(endDate),
    };
  });
};
