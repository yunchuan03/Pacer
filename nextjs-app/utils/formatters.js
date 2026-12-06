/**
 * 格式化工具函数
 * 提供各种数据格式化功能
 */

/**
 * 格式化日期显示
 * @param {string} dateString - 日期字符串
 * @returns {string} - 格式化后的日期
 */
export const formatDate = (dateString) => {
  const options = { year: 'numeric', month: 'long', day: 'numeric' };
  return new Date(dateString).toLocaleDateString('zh-CN', options);
};

/**
 * 格式化时间显示
 * @param {number} hours - 小时数
 * @returns {string} - 格式化后的时间
 */
export const formatHours = (hours) => {
  if (hours < 1) {
    return `${Math.round(hours * 60)}分钟`;
  }
  return `${hours}小时`;
};

/**
 * 格式化百分比
 * @param {number} value - 数值
 * @param {number} total - 总数
 * @returns {string} - 格式化后的百分比
 */
export const formatPercentage = (value, total) => {
  if (total === 0) return '0%';
  return `${Math.round((value / total) * 100)}%`;
};

/**
 * 截断文本
 * @param {string} text - 原始文本
 * @param {number} maxLength - 最大长度
 * @returns {string} - 截断后的文本
 */
export const truncateText = (text, maxLength = 30) => {
  if (!text) return '';
  return text.length > maxLength ? text.substring(0, maxLength) + '...' : text;
};

/**
 * 计算项目进度
 * @param {Array} tasks - 任务列表
 * @returns {Object} - 包含进度信息的对象
 */
export const calculateProgress = (tasks) => {
  if (!tasks || tasks.length === 0) {
    return {
      total: 0,
      completed: 0,
      inProgress: 0,
      pending: 0,
      percentage: 0
    };
  }

  const total = tasks.length;
  const completed = tasks.filter(task => task.status === 'completed').length;
  const inProgress = tasks.filter(task => task.status === 'in_progress').length;
  const pending = tasks.filter(task => task.status === 'pending').length;
  const percentage = Math.round((completed / total) * 100);

  return {
    total,
    completed,
    inProgress,
    pending,
    percentage
  };
};