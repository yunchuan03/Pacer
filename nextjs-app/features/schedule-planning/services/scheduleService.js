import {
  createScheduleEvent,
  decomposeTaskForSchedule,
  deleteScheduleEvent,
  generateDailySchedule,
  getDailySchedule,
  getDayPreference,
  getUnscheduledTasks,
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

export const fetchUnscheduledTasks = () => getUnscheduledTasks();

export const decomposeScheduleTask = (taskId) => decomposeTaskForSchedule(taskId);
