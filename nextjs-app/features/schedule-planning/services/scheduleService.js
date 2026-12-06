import {
  createScheduleEvent,
  decomposeTaskForSchedule,
  deleteScheduleEvent,
  generateDailySchedule,
  getDailySchedule,
  getDayPreference,
  getUnscheduledTasks,
  manageTaskTimer,
  updateScheduleEvent,
} from '@/services/scheduleApi';

export const fetchDailySchedule = (scheduleDate) => getDailySchedule(scheduleDate);

export {
  generateDailySchedule,
  createScheduleEvent,
  updateScheduleEvent,
  deleteScheduleEvent,
};

export const fetchDayPreference = (dayOfWeek) => getDayPreference(dayOfWeek);

export const requestScheduleTimer = (taskId, action, sourceType, eventId) =>
  manageTaskTimer(taskId, action, sourceType, eventId);

export const fetchUnscheduledTasks = () => getUnscheduledTasks();

export const decomposeScheduleTask = (taskId) => decomposeTaskForSchedule(taskId);
