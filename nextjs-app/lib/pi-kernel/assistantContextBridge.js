import { getBackendBaseUrl } from './configResolver.js';

/**
 * 灵感助手的只读上下文查询（细粒度）。
 *
 * 设计要点：
 * - 拆成 5 个独立的小查询，每个只返回一小块信息；
 * - 由 AI 自己决定调哪个、调几次，而不是一次性塞满提示词；
 * - 全部只读；查询失败 / 超时静默降级为 null，绝不阻塞对话。
 */

const CONTEXT_FETCH_TIMEOUT_MS = 2500;

export function buildInternalBackendHeaders(userId = 1) {
  const normalizedUserId =
    Number.isFinite(Number(userId)) && Number(userId) > 0 ? Number(userId) : 1;
  const headers = {
    'Content-Type': 'application/json',
    'X-User-Id': String(normalizedUserId),
  };
  const serverPasscode = String(process.env.AITASK_ACCESS_PASSCODE || '').trim();
  if (serverPasscode) {
    headers['X-Access-Passcode'] = serverPasscode;
  }
  return headers;
}

const truncate = (text, limit) => {
  const normalized = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) {
    return '';
  }
  return normalized.length <= limit ? normalized : `${normalized.slice(0, limit - 1)}…`;
};

/** 时间只保留到「MM-DD HH:mm」，避免把完整 ISO 串塞进提示词。 */
const formatDateTime = (value) => {
  const raw = String(value ?? '');
  if (!raw) {
    return '';
  }
  const full = raw.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (full) {
    return `${full[2]}-${full[3]} ${full[4]}:${full[5]}`;
  }
  const dateOnly = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return dateOnly ? `${dateOnly[2]}-${dateOnly[3]}` : raw;
};

const formatTime = (value) => {
  const formatted = formatDateTime(value);
  return formatted.includes(' ') ? formatted.split(' ').pop() : formatted;
};

const formatDate = (value) => formatDateTime(value);

export async function requestJson(path, userId, options = {}) {
  const fetchFn = options.fetchImpl || globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return null;
  }

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), options.timeoutMs || CONTEXT_FETCH_TIMEOUT_MS)
    : null;

  try {
    const response = await fetchFn(`${getBackendBaseUrl()}${path}`, {
      method: options.method || 'GET',
      headers: buildInternalBackendHeaders(userId),
      cache: 'no-store',
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!response.ok) {
      return null;
    }
    const data = await response.json();
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

const buildQuery = (params = {}) => {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      search.set(key, String(value));
    }
  });
  const query = search.toString();
  return query ? `?${query}` : '';
};

/** 工具 1：项目概览 */
export async function fetchProjectOverview(userId, params = {}, options = {}) {
  return requestJson(
    `/assistant/projects${buildQuery({
      status: params.status,
      keyword: params.keyword,
      limit: params.limit,
    })}`,
    userId,
    options
  );
}

/** 工具 2：单个项目详情 */
export async function fetchProjectDetail(userId, projectId, params = {}, options = {}) {
  if (!projectId) {
    return null;
  }
  return requestJson(
    `/assistant/projects/${encodeURIComponent(projectId)}${buildQuery({
      pending_preview: params.pendingPreview,
    })}`,
    userId,
    options
  );
}

/** 工具 3：项目任务列表 */
export async function fetchProjectTasks(userId, projectId, params = {}, options = {}) {
  if (!projectId) {
    return null;
  }
  return requestJson(
    `/assistant/projects/${encodeURIComponent(projectId)}/tasks${buildQuery({
      only_pending: params.onlyPending,
      limit: params.limit,
    })}`,
    userId,
    options
  );
}

/** 工具 4：日程负载概览 */
export async function fetchScheduleOverview(userId, params = {}, options = {}) {
  return requestJson(
    `/assistant/schedule/overview${buildQuery({
      start_date: params.startDate,
      days: params.days,
    })}`,
    userId,
    options
  );
}

/** 工具 5：某天日程明细 */
export async function fetchDaySchedule(userId, params = {}, options = {}) {
  return requestJson(
    `/assistant/schedule/day${buildQuery({ date: params.day })}`,
    userId,
    options
  );
}

// ---------------------------------------------------------------- 格式化

export function formatProjectOverview(data) {
  if (!data || !Array.isArray(data.projects) || data.projects.length === 0) {
    return '没有符合条件的项目。';
  }
  const lines = data.projects.map(
    (item) =>
      `- #${item.id} ${truncate(item.name, 40)}｜${item.status}｜进度 ${Math.round(
        Number(item.progress) || 0
      )}%`
  );
  if (data.has_more) {
    lines.push('（还有更多项目未列出）');
  }
  return lines.join('\n');
}

export function formatProjectDetail(data) {
  if (!data) {
    return '没有找到该项目。';
  }
  const lines = [
    `#${data.id} ${truncate(data.name, 60)}`,
    `状态：${data.status}｜优先级：${data.priority}｜类型：${data.project_type}`,
    `任务：${data.completed_tasks}/${data.total_tasks} 已完成（剩 ${data.pending_tasks}）`,
  ];
  if (data.end_date) {
    lines.push(`截止日期：${formatDate(data.end_date)}`);
  }
  if (data.current_phase) {
    lines.push(`当前阶段：${truncate(data.current_phase, 30)}`);
  }
  if (data.description) {
    lines.push(`目标：${truncate(data.description, 120)}`);
  }
  if (Array.isArray(data.pending_task_titles) && data.pending_task_titles.length > 0) {
    lines.push(`待办示例：${data.pending_task_titles.map((t) => truncate(t, 24)).join('；')}`);
  }
  return lines.join('\n');
}

export function formatProjectTasks(data) {
  if (!data || !Array.isArray(data.tasks) || data.tasks.length === 0) {
    return '该项目没有符合条件的任务。';
  }
  const lines = data.tasks.map((task) => {
    const parts = [`#${task.id}`, truncate(task.title, 40), task.status];
    if (task.phase_title) {
      parts.push(`阶段「${truncate(task.phase_title, 20)}」`);
    }
    if (task.estimated_hours) {
      parts.push(`约 ${task.estimated_hours}h`);
    }
    return `- ${parts.join('｜')}`;
  });
  if (data.has_more) {
    lines.push('（还有更多任务未列出）');
  }
  return lines.join('\n');
}

export function formatScheduleOverview(data) {
  if (!data || !Array.isArray(data.daily) || data.daily.length === 0) {
    return '该时间段没有日程数据。';
  }
  const lines = data.daily.map((day) => {
    const label = formatDate(day.date);
    if (!day.event_count) {
      return `- ${label}：空闲`;
    }
    const sample = Array.isArray(day.titles) && day.titles.length > 0
      ? `（${day.titles.map((t) => truncate(t, 16)).join('、')}）`
      : '';
    return `- ${label}：${day.event_count} 项，约 ${day.busy_hours}h${sample}`;
  });
  if (data.busiest_date) {
    lines.push(`最忙的一天：${formatDate(data.busiest_date)}`);
  }
  return lines.join('\n');
}

export function formatDaySchedule(data) {
  if (!data || !Array.isArray(data.events) || data.events.length === 0) {
    return `${formatDate(data?.date)} 全天没有已排日程。`;
  }
  const lines = data.events.map(
    (event) =>
      `- ${formatTime(event.start_time)}-${formatTime(event.end_time)} ${truncate(
        event.title,
        40
      )}（${event.status}）`
  );
  lines.unshift(`${formatDate(data.date)} 共 ${data.events.length} 项，约 ${data.busy_hours}h：`);
  return lines.join('\n');
}

export const assistantContextBridge = {
  fetchProjectOverview,
  fetchProjectDetail,
  fetchProjectTasks,
  fetchScheduleOverview,
  fetchDaySchedule,
};
