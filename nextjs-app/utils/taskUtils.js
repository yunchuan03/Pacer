/**
 * 任务处理工具函数
 * 提供任务相关的数据处理功能
 */

import { TASK_STATUS } from '../constants';
import { calculateProgress } from './formatters';

/**
 * 解析计划数据
 * @param {Object} plan - 原始计划数据
 * @returns {Object} - 解析后的计划数据
 */
export const parsePlanData = (plan) => {
  if (!plan) return null;
  
  const project = plan.project || plan.projects?.[0] || {};
  const tasks = plan.tasks || [];
  
  return {
    project,
    tasks,
    planTitle: project.name || plan.goal || '学习计划',
    planDescription: project.description,
    totalHours: plan.total_estimated_hours,
    dailySchedule: plan.recommended_daily_schedule,
    learningPath: plan.learning_path_explanation,
    successMetrics: plan.success_metrics || []
  };
};

/**
 * 按状态分组任务
 * @param {Array} tasks - 任务列表
 * @returns {Object} - 按状态分组的任务
 */
export const groupTasksByStatus = (tasks) => {
  return tasks.reduce((groups, task) => {
    const status = task.status || TASK_STATUS.PENDING;
    if (!groups[status]) {
      groups[status] = [];
    }
    groups[status].push(task);
    return groups;
  }, {});
};

/**
 * 按优先级排序任务
 * @param {Array} tasks - 任务列表
 * @returns {Array} - 排序后的任务列表
 */
export const sortTasksByPriority = (tasks) => {
  const priorityOrder = { urgent: 4, high: 3, medium: 2, low: 1 };
  
  return [...tasks].sort((a, b) => {
    const aPriority = priorityOrder[a.priority] || 0;
    const bPriority = priorityOrder[b.priority] || 0;
    
    if (aPriority !== bPriority) {
      return bPriority - aPriority; // 高优先级在前
    }
    
    // 优先级相同时按顺序排序
    return (a.order || 0) - (b.order || 0);
  });
};

/**
 * 按日期分组任务
 * @param {Array} tasks - 任务列表
 * @returns {Object} - 按日期分组的任务
 */
export const groupTasksByDate = (tasks) => {
  return tasks.reduce((groups, task) => {
    const date = task.due_date || task.start_date || '未设置日期';
    if (!groups[date]) {
      groups[date] = [];
    }
    groups[date].push(task);
    return groups;
  }, {});
};

/**
 * 获取任务依赖关系
 * @param {Array} tasks - 任务列表
 * @returns {Object} - 任务依赖映射
 */
export const getTaskDependencies = (tasks) => {
  const dependencyMap = {};
  
  tasks.forEach(task => {
    const taskId = task.id;
    if (task.dependencies && task.dependencies.length > 0) {
      dependencyMap[taskId] = task.dependencies;
    }
  });
  
  return dependencyMap;
};

/**
 * 检查任务是否可以开始
 * @param {Object} task - 任务对象
 * @param {Array} allTasks - 所有任务列表
 * @returns {boolean} - 是否可以开始
 */
export const canTaskStart = (task, allTasks) => {
  if (!task.dependencies || task.dependencies.length === 0) {
    return true;
  }
  
  const taskMap = createTaskMap(allTasks);
  
  return task.dependencies.every(depId => {
    const depTask = taskMap.get(depId);
    return depTask && depTask.status === TASK_STATUS.COMPLETED;
  });
};

/**
 * 获取任务的学习资源
 * @param {Object} task - 任务对象
 * @param {number} maxCount - 最大显示数量
 * @returns {Array} - 学习资源列表
 */
export const getTaskResources = (task, maxCount = 3) => {
  if (!task.learning_resources || !Array.isArray(task.learning_resources)) {
    return [];
  }
  
  return task.learning_resources.slice(0, maxCount);
};

/**
 * 获取任务标签
 * @param {Object} task - 任务对象
 * @param {number} maxCount - 最大显示数量
 * @returns {Array} - 标签列表
 */
export const getTaskTags = (task, maxCount = 2) => {
  if (!task.tags || !Array.isArray(task.tags)) {
    return [];
  }
  
  return task.tags.slice(0, maxCount);
};

/**
 * 计算任务完成率
 * @param {Array} tasks - 任务列表
 * @returns {number} - 完成率百分比
 */
export const calculateTaskCompletionRate = (tasks) => {
  if (!tasks || tasks.length === 0) return 0;
  
  const completedTasks = tasks.filter(task => task.status === TASK_STATUS.COMPLETED);
  return Math.round((completedTasks.length / tasks.length) * 100);
};

/**
 * 获取下一个可执行的任务
 * @param {Array} tasks - 任务列表
 * @returns {Object|null} - 下一个任务或null
 */
export const getNextAvailableTask = (tasks) => {
  const pendingTasks = tasks.filter(task => 
    task.status === TASK_STATUS.PENDING && canTaskStart(task, tasks)
  );
  
  if (pendingTasks.length === 0) return null;
  
  // 返回优先级最高的任务
  return sortTasksByPriority(pendingTasks)[0];
};

export const getTaskId = (task) => {
  const taskId = task.id;
  if (!taskId) {
    return taskId;
  };
};

export const createTaskMap = (allTasks) => {
  const taskMap = new Map(allTasks.map(t => [t.id, t]));
  return taskMap;
};