import { format } from 'date-fns';
import { PERIODS, TASK_LIBRARY_REFRESH_EVENT } from '@/features/schedule-planning/constants';
import {
  formatScheduleTime,
  getDayOfWeek,
  normalizeEvents,
} from '@/features/schedule-planning/utils/scheduleEventUtils';
import { findOpenSlot, taskMinutes } from './scheduleSlots';
import { createScheduleEvent, getDailySchedule, getDayPreference } from '@/services/scheduleApi';
import { invalidateCachedView } from '@/utils/viewCache';
import { getCurrentUserId } from '@/services/userSession';

/**
 * 将后端返回的未排程任务（含可见子任务）规整为可直接一键排入日程的建议条目列表。
 * 若父任务已拆分子任务，优先展开其未完成子任务，避免直接排入粗粒度父任务。
 */
export function flattenSchedulableItems(unscheduledTasks = []) {
  if (!Array.isArray(unscheduledTasks)) {
    return [];
  }

  const items = [];
  for (const task of unscheduledTasks) {
    if (!task) continue;
    const subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
    if (subtasks.length > 0) {
      for (const subtask of subtasks) {
        if (!subtask) continue;
        items.push({
          ...subtask,
          id: subtask.id,
          kind: 'subtask',
          source_type: 'subtask',
          parent_task_id: task.id,
          parent_title: task.title,
          project_id: task.project_id,
          project_name: task.project_name || null,
          project_priority: task.project_priority || null,
          phase_title: task.phase_title || null,
          blocking_tasks: task.blocking_tasks || [],
          is_overdue_scheduled: Boolean(task.is_overdue_scheduled),
          estimated_hours: subtask.estimated_hours || 1,
        });
      }
      continue;
    }

    items.push({
      ...task,
      kind: 'task',
      source_type: 'task',
      estimated_hours: task.estimated_hours || 1,
      is_overdue_scheduled: Boolean(task.is_overdue_scheduled),
    });
  }

  return items.sort((a, b) => Number(b.is_overdue_scheduled) - Number(a.is_overdue_scheduled));
}

async function lookupPlacement(date, minutes, period, allowFallback = false) {
  const [dailyRes, dayRes] = await Promise.all([
    getDailySchedule(format(date, 'yyyy-MM-dd')), getDayPreference(getDayOfWeek(date)),
  ]);
  if (dailyRes?.error) return dailyRes;
  const options = { date, events: normalizeEvents(dailyRes.data), preference: dayRes?.data, minutes };
  const slot = findOpenSlot({ ...options, period }) || (allowFallback && period && findOpenSlot(options));
  if (!slot) return { data: null, error: '今天没有足够的连续空档，请在日程中选择其他日期。' };
  return { data: slot };
}

export async function quickScheduleTodoForToday(todo, userId) {
  const date = new Date();
  const minutes = Math.max(15, Math.min(240, Math.round(Number(todo.estimatedMinutes) || 30)));
  const period = PERIODS.includes(todo.suggestedPeriod) ? todo.suggestedPeriod : null;
  const { data: slot, error } = await lookupPlacement(date, minutes, period, true);
  if (error) return { error };
  const result = await createScheduleEvent({
    user_id: userId, title: todo.title, description: todo.description || '来自灵感助手的零散待办',
    start_time: formatScheduleTime(slot.start), end_time: formatScheduleTime(slot.end),
    is_flexible: true, source_type: 'custom', source_id: null, status: 'pending',
  });
  if (!result.error) invalidateCachedView(`schedule:u${userId}:${format(date, 'yyyy-MM-dd')}`);
  return { ...result, time: format(slot.start, 'HH:mm') };
}

export async function quickScheduleTaskForToday(task, { targetDate = new Date(), periodLabel = null } = {}) {
  if (!task?.id) return { data: null, error: '无效的任务信息' };
  const dateStr = format(targetDate, 'yyyy-MM-dd');
  const { data: slot, error } = await lookupPlacement(targetDate, taskMinutes(task.estimated_hours, task.remaining_minutes), periodLabel);
  if (error) return { data: null, error };
  const { start, end } = slot;

  const sourceType =
    String(task.kind || task.source_type || 'task').toLowerCase() === 'subtask' ? 'subtask' : 'task';

  const payload = {
    user_id: getCurrentUserId(),
    title: task.title || '未命名任务',
    description: task.description || '',
    start_time: formatScheduleTime(start),
    end_time: formatScheduleTime(end),
    is_flexible: true,
    source_type: sourceType,
    source_id: task.id,
    status: 'pending',
  };

  const idempotencyKey = `task-placement:${dateStr}:${sourceType}:${task.id}`;
  const result = await createScheduleEvent(payload, { idempotencyKey });

  if (!result?.error && typeof window !== 'undefined') {
    invalidateCachedView(`schedule:u${getCurrentUserId()}:${dateStr}`);
    window.dispatchEvent(
      new CustomEvent(TASK_LIBRARY_REFRESH_EVENT, {
        detail: { taskId: task.id, reason: 'task_scheduled', sourceType },
      })
    );
  }

  return result;
}
