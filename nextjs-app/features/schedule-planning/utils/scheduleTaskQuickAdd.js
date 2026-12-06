import { format } from 'date-fns';
import { TASK_LIBRARY_REFRESH_EVENT } from '@/features/schedule-planning/constants';
import {
  buildDroppedEventTimeRange,
  formatScheduleTime,
  getDefaultPeriod,
  getPeriodLabel,
  normalizeEvents,
  sortEventsByTime,
} from '@/features/schedule-planning/utils/scheduleEventUtils';
import { createScheduleEvent, getDailySchedule } from '@/services/scheduleApi';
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

/**
 * 从项目详情页（桌面端 / 移动端）一键将某条任务或子任务加入今日日程。
 */
export async function quickScheduleTaskForToday(task, { targetDate = new Date(), periodLabel = null } = {}) {
  if (!task?.id) {
    return { data: null, error: '无效的任务信息' };
  }

  const resolvedPeriod = periodLabel || getDefaultPeriod(targetDate);
  const dateStr = format(targetDate, 'yyyy-MM-dd');

  const dailyRes = await getDailySchedule(dateStr);
  if (dailyRes?.error) return dailyRes;
  const existing = sortEventsByTime(normalizeEvents(dailyRes.data));
  const periodEvents = existing.filter((event) => getPeriodLabel(event) === resolvedPeriod && event.status !== 'canceled');

  const { start, end } = buildDroppedEventTimeRange(
    targetDate,
    task.estimated_hours,
    resolvedPeriod,
    periodEvents
  );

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
    window.dispatchEvent(
      new CustomEvent(TASK_LIBRARY_REFRESH_EVENT, {
        detail: { taskId: task.id, reason: 'task_scheduled', sourceType },
      })
    );
  }

  return result;
}
