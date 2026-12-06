/**
 * 表单验证工具函数
 * 提供各种表单字段的验证功能
 */

import { VALIDATION, ERROR_MESSAGES } from '../constants';

/**
 * 验证学习目标
 * @param {string} goal - 学习目标
 * @returns {string|null} - 错误消息或null
 */
export const validateGoal = (goal) => {
  if (!goal || !goal.trim()) {
    return ERROR_MESSAGES.REQUIRED_GOAL;
  }
  
  if (goal.trim().length > VALIDATION.MAX_GOAL_LENGTH) {
    return `学习目标不能超过${VALIDATION.MAX_GOAL_LENGTH}个字符`;
  }
  
  return null;
};

/**
 * 验证截止日期
 * @param {string} endDate - 截止日期
 * @returns {string|null} - 错误消息或null
 */
export const validateEndDate = (endDate) => {
  if (!endDate) {
    return ERROR_MESSAGES.REQUIRED_END_DATE;
  }
  
  const selectedDate = new Date(endDate);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  
  if (selectedDate <= today) {
    return '截止日期必须是未来的日期';
  }
  
  return null;
};

/**
 * 验证每天可用时间
 * @param {number} hours - 每天可用时间
 * @returns {string|null} - 错误消息或null
 */
export const validateHoursPerDay = (hours) => {
  const numHours = parseFloat(hours);
  
  if (isNaN(numHours)) {
    return '请输入有效的时间数值';
  }
  
  if (numHours < VALIDATION.MIN_HOURS_PER_DAY || numHours > VALIDATION.MAX_HOURS_PER_DAY) {
    return ERROR_MESSAGES.INVALID_HOURS;
  }
  
  return null;
};

/**
 * 验证附加上下文
 * @param {string} context - 附加上下文
 * @returns {string|null} - 错误消息或null
 */
export const validateAdditionalContext = (context) => {
  if (context && context.length > VALIDATION.MAX_CONTEXT_LENGTH) {
    return `附加说明不能超过${VALIDATION.MAX_CONTEXT_LENGTH}个字符`;
  }
  
  return null;
};

/**
 * 验证整个表单
 * @param {Object} formData - 表单数据
 * @returns {Object} - 验证结果 { isValid: boolean, errors: Object }
 */
export const validateForm = (formData) => {
  const errors = {};
  
  const goalError = validateGoal(formData.goal);
  if (goalError) errors.goal = goalError;
  
  const endDateError = validateEndDate(formData.endDate);
  if (endDateError) errors.endDate = endDateError;
  
  const hoursError = validateHoursPerDay(formData.availableHoursPerDay);
  if (hoursError) errors.availableHoursPerDay = hoursError;
  
  const contextError = validateAdditionalContext(formData.additionalContext);
  if (contextError) errors.additionalContext = contextError;
  
  return {
    isValid: Object.keys(errors).length === 0,
    errors
  };
};

/**
 * 获取最小日期（明天）
 * @returns {string} - YYYY-MM-DD格式的日期字符串
 */
export const getMinDate = () => {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  return tomorrow.toISOString().split('T')[0];
};

/**
 * 清理表单数据
 * @param {Object} formData - 原始表单数据
 * @returns {Object} - 清理后的表单数据
 */
export const sanitizeFormData = (formData) => {
  return {
    goal: formData.goal?.trim() || '',
    end_date: formData.endDate,
    priority: formData.priority,
    project_type: formData.projectType,
    available_hours_per_day: parseFloat(formData.availableHoursPerDay),
    current_level: formData.currentSkillLevel?.trim() || null,
    preferred_learning_style: formData.learningStyle?.trim() || null,
    additional_context: formData.additionalContext?.trim() || null
  };
};
