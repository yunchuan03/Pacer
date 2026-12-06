import { apiRequest, expectApiSuccess } from './http';

export const getProjectEvents = async (projectId) =>
  apiRequest(`/schedules/project/${projectId}`, {
    method: 'GET',
  });

export const decomposeTaskForSchedule = async (taskId) =>
  expectApiSuccess(
    apiRequest(`/schedules/tasks/${taskId}/decompose`, {
      method: 'POST',
    }),
    '拆分任务失败'
  );

export const getDailySchedule = async (scheduleDate) =>
  apiRequest(`/schedules/daily/${scheduleDate}`, {
    method: 'GET',
  });

export const generateDailySchedule = async (scheduleDate, forceWorkday) =>
  apiRequest('/schedules/daily', {
    method: 'POST',
    params: {
      schedule_date: scheduleDate,
      force_workday: forceWorkday || undefined,
    },
  });

export const createScheduleEvent = async (payload, { idempotencyKey } = {}) =>
  apiRequest('/schedules/events', {
    method: 'POST',
    ...(idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {}),
    body: JSON.stringify(payload),
  });

export const updateScheduleEvent = async (eventId, updates) =>
  apiRequest(`/schedules/events/${eventId}`, {
    method: 'PUT',
    body: JSON.stringify(updates),
  });

export const deleteScheduleEvent = async (eventId) =>
  apiRequest(`/schedules/events/${eventId}`, {
    method: 'DELETE',
  });

export const continueScheduleEvent = (eventId, notBefore) =>
  apiRequest(`/schedules/events/${eventId}/continue`, {
    method: 'POST',
    body: JSON.stringify({ not_before: notBefore }),
  });

export const manageTaskTimer = async (taskId, action, sourceType = null, eventId = null) =>
  apiRequest(`/schedules/tasks/${taskId}/timers`, {
    method: 'POST',
    params: {
      action,
      source_type: sourceType || undefined,
      event_id: eventId || undefined,
    },
  });

export const completeScheduleTask = async (taskId) =>
  apiRequest(`/schedules/tasks/${taskId}/complete`, {
    method: 'PUT',
  });

export const getUnscheduledTasks = async () =>
  apiRequest('/schedules/tasks/unscheduled', {
    method: 'GET',
  });

export const getDayPreference = async (dayOfWeek) =>
  apiRequest(`/user-preferences-v2/day/${dayOfWeek}`, {
    method: 'GET',
  });

export const updateScheduleSubtaskStatus = async (subtaskId, status) =>
  apiRequest(`/subtasks/${subtaskId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });

export const updateScheduleTaskStatus = async (taskId, status) =>
  apiRequest(`/tasks/${taskId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
