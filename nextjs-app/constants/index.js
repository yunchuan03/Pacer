/**
 * 应用常量定义
 * 集中管理所有常量值
 */

// 视图模式
export const VIEW_MODES = {
  LIST: 'list',
  KANBAN: 'kanban',
  CALENDAR: 'calendar'
};

// 任务状态
export const TASK_STATUS = {
  PENDING: 'pending',
  IN_PROGRESS: 'in_progress',
  COMPLETED: 'completed',
  ERROR: 'error'
};

// 优先级
export const PRIORITY_LEVELS = {
  LOW: 'low',
  MEDIUM: 'medium',
  HIGH: 'high',
  URGENT: 'urgent'
};

// 项目类型
export const PROJECT_TYPES = {
  LEARNING: 'learning',
  WORK: 'work',
  PERSONAL: 'personal',
  RESEARCH: 'research'
};

// 技能水平
export const SKILL_LEVELS = {
  BEGINNER: 'beginner',
  INTERMEDIATE: 'intermediate',
  ADVANCED: 'advanced',
  EXPERT: 'expert'
};

// 学习风格
export const LEARNING_STYLES = {
  VISUAL: 'visual',
  AUDITORY: 'auditory',
  KINESTHETIC: 'kinesthetic',
  READING: 'reading'
};

// 表单验证
export const VALIDATION = {
  MIN_HOURS_PER_DAY: 0.25,
  MAX_HOURS_PER_DAY: 24,
  MAX_GOAL_LENGTH: 200,
  MAX_CONTEXT_LENGTH: 500
};

// UI配置
export const UI_CONFIG = {
  MAX_VISIBLE_TAGS: 2,
  MAX_VISIBLE_RESOURCES: 3,
  TEXT_TRUNCATE_LENGTH: 30,
  LOADING_DELAY: 300
};

// API配置
export const API_CONFIG = {
  BASE_URL: 'http://localhost:8000',
  TIMEOUT: 30000,
  RETRY_ATTEMPTS: 3
};

// 日期格式
export const DATE_FORMATS = {
  INPUT: 'YYYY-MM-DD',
  DISPLAY: 'YYYY年MM月DD日',
  SHORT: 'MM/DD'
};

// 错误消息
export const ERROR_MESSAGES = {
  REQUIRED_GOAL: '请输入学习目标',
  REQUIRED_END_DATE: '请选择截止日期',
  INVALID_HOURS: '每天可用时间必须在0.25-24小时之间',
  NETWORK_ERROR: '网络连接失败，请检查网络设置',
  SERVER_ERROR: '服务器错误，请稍后重试',
  UNKNOWN_ERROR: '未知错误，请联系管理员'
};

// 成功消息
export const SUCCESS_MESSAGES = {
  PLAN_GENERATED: '学习计划生成成功！',
  TASK_UPDATED: '任务状态更新成功！',
  PROJECT_SAVED: '项目保存成功！'
};
