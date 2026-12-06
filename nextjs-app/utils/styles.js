/**
 * 样式工具函数
 * 提供基于 Paper & Cadence 语义 Token 的状态与优先级映射
 */

/**
 * 根据任务/项目状态返回对应的纸面语义样式
 * @param {string} status - 状态值
 * @returns {string} - Tailwind 类名
 */
export const getStatusStyle = (status) => {
  switch (status) {
    case 'completed':
    case 'done':
      return 'border-moss/30 bg-moss-soft text-moss';
    case 'in_progress':
      return 'border-slate-ink/30 bg-slate-ink-soft text-slate-ink';
    case 'todo':
    case 'pending':
    case 'not_started':
      return 'border-rule bg-paper-muted text-ink-body';
    case 'paused':
    case 'on_hold':
    case 'blocked':
      return 'border-ochre/30 bg-ochre-soft text-ochre';
    case 'archived':
      return 'border-rule bg-paper-muted text-ink-muted';
    case 'cancelled':
    case 'error':
      return 'border-seal/30 bg-seal-soft text-seal';
    default:
      return 'border-rule bg-paper-muted text-ink-body';
  }
};

/**
 * 获取优先级样式
 * @param {string} priority - 优先级
 * @returns {string} - Tailwind 类名
 */
export const getPriorityStyle = (priority) => {
  switch (priority) {
    case 'urgent':
      return 'border-seal/40 bg-seal-soft text-seal font-medium';
    case 'high':
      return 'border-seal/30 bg-seal-soft text-seal';
    case 'medium':
      return 'border-ochre/30 bg-ochre-soft text-ochre';
    case 'low':
      return 'border-rule bg-paper-muted text-ink-muted';
    default:
      return 'border-rule bg-paper-muted text-ink-body';
  }
};

/**
 * 获取优先级显示文本
 * @param {string} priority - 优先级
 * @returns {string} - 中文显示文本
 */
export const getPriorityText = (priority) => {
  switch (priority) {
    case 'urgent':
      return '紧急';
    case 'high':
      return '高';
    case 'medium':
      return '中';
    case 'low':
      return '低';
    default:
      return '普通';
  }
};

/**
 * 获取项目类型样式
 * @param {string} type - 项目类型
 * @returns {string} - Tailwind 类名
 */
export const getProjectTypeStyle = (type) => {
  switch (type) {
    case 'learning':
      return 'border-slate-ink/30 bg-slate-ink-soft text-slate-ink';
    case 'work':
      return 'border-ink/20 bg-paper-muted text-ink';
    case 'personal':
      return 'border-moss/30 bg-moss-soft text-moss';
    case 'research':
      return 'border-ochre/30 bg-ochre-soft text-ochre';
    default:
      return 'border-rule bg-paper-muted text-ink-body';
  }
};

/**
 * 获取项目类型显示文本
 * @param {string} type - 项目类型
 * @returns {string} - 中文显示文本
 */
export const getProjectTypeText = (type) => {
  switch (type) {
    case 'learning':
      return '学习';
    case 'work':
      return '工作';
    case 'personal':
      return '个人';
    case 'research':
      return '研究';
    default:
      return '其他';
  }
};

/**
 * 获取进度条样式
 * @param {number} percentage - 进度百分比
 * @returns {string} - Tailwind 类名
 */
export const getProgressBarStyle = (percentage) => {
  if (percentage >= 80) {
    return 'bg-moss';
  }
  if (percentage >= 50) {
    return 'bg-ink';
  }
  if (percentage >= 20) {
    return 'bg-ochre';
  }
  return 'bg-seal';
};

/**
 * 获取状态显示文本
 * @param {string} status - 状态值
 * @returns {string} - 中文显示文本
 */
export const getStatusText = (status) => {
  switch (status) {
    case 'todo':
      return '待办';
    case 'done':
    case 'completed':
      return '已完成';
    case 'pending':
      return '待开始';
    case 'not_started':
      return '未开始';
    case 'in_progress':
      return '进行中';
    case 'paused':
      return '已暂停';
    case 'on_hold':
      return '已搁置';
    case 'blocked':
      return '已阻塞';
    case 'archived':
      return '已归档';
    case 'cancelled':
      return '已取消';
    case 'error':
      return '异常';
    default:
      return '未知';
  }
};
