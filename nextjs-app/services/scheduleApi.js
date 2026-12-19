import { apiRequest, expectApiSuccess } from './http';

export const getPlanningInputs = (fromDate) =>
  apiRequest('/schedules/planning', { method: 'GET', params: { from_date: fromDate } });

export const saveDayBudget = (date, budget) =>
  apiRequest(`/schedules/capacity/${date}`, { method: 'PUT', body: JSON.stringify({ budget }) });

export const fixPlannedBlocks = (plan) =>
  apiRequest('/schedules/placements', { method: 'POST', body: JSON.stringify(plan) });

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

export const generateDailySchedule = async (scheduleDate, forceWorkday, notBefore) =>
  apiRequest('/schedules/daily', {
    method: 'POST',
    params: {
      schedule_date: scheduleDate,
      force_workday: forceWorkday || undefined,
      ...(notBefore ? { not_before: notBefore } : {}),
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

export const deleteScheduleEvent = async (eventId, onlyUnstarted = false) =>
  apiRequest(`/schedules/events/${eventId}`, {
    method: 'DELETE',
    ...(onlyUnstarted ? { params: { only_unstarted: true } } : {}),
  });

export const updateTaskProgress = (progress) =>
  apiRequest('/schedules/progress', { method: 'POST', body: JSON.stringify(progress) });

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
