import { getBackendBaseUrl } from './configResolver.js';
import { buildInternalBackendHeaders } from './assistantContextBridge.js';

/**
 * 灵感助手的项目写操作桥接层（创建 / 编辑 / 删除）。
 *
 * 设计要点：
 * - 与只读查询桥接 `assistantContextBridge.js` 解耦，明确区分读与写边界；
 * - 统一复用内部后端地址与鉴权头（X-User-Id / X-Access-Passcode）；
 * - 所有网络/HTTP 错误统一收敛为 `{ ok: false, status, error }`，绝不向外抛异常阻塞对话流。
 */

const MUTATION_TIMEOUT_MS = 8000;

const ALLOWED_PROJECT_TYPES = new Set(['learning', 'research', 'work', 'personal', 'other']);
const ALLOWED_PRIORITIES = new Set(['low', 'medium', 'high', 'urgent']);
const ALLOWED_PROJECT_STATUSES = new Set(['pending', 'in_progress', 'completed', 'archived']);
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const truncate = (text, limit = 80) => {
  const normalized = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) {
    return '';
  }
  return normalized.length <= limit ? normalized : `${normalized.slice(0, limit - 1)}…`;
};

function isValidIsoDateString(value) {
  if (typeof value !== 'string' || !DATE_ONLY_REGEX.test(value.trim())) {
    return false;
  }
  const trimmed = value.trim();
  const [year, month, day] = trimmed.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

function normalizeUserId(userId) {
  const numeric = Number(userId);
  return Number.isFinite(numeric) && numeric > 0 ? Math.trunc(numeric) : 1;
}

function normalizePositiveInt(value) {
  const numeric = Number(value);
  if (!Number.isInteger(numeric) || numeric <= 0) {
    return null;
  }
  return numeric;
}

function extractErrorMessage(payload, fallback) {
  if (!payload) {
    return fallback;
  }
  if (typeof payload === 'string' && payload.trim()) {
    return payload.trim();
  }
  if (typeof payload.detail === 'string' && payload.detail.trim()) {
    return payload.detail.trim();
  }
  if (Array.isArray(payload.detail) && payload.detail.length > 0) {
    const first = payload.detail[0];
    if (typeof first?.msg === 'string' && first.msg.trim()) {
      return first.msg.trim();
    }
  }
  if (typeof payload.message === 'string' && payload.message.trim()) {
    return payload.message.trim();
  }
  return fallback;
}

/**
 * 校验并构建创建/更新项目的后端请求体。
 * mode: 'create' | 'update'
 */
export function buildProjectMutationPayload(params = {}, { mode = 'create', userId = 1 } = {}) {
  const payload = {};
  if (mode === 'create') {
    payload.user_id = normalizeUserId(userId);
  }

  if (params.name !== undefined) {
    const name = String(params.name ?? '').trim();
    if (!name) {
      return { error: '项目名称不能为空。' };
    }
    if (name.length > 255) {
      return { error: '项目名称不能超过 255 个字符。' };
    }
    payload.name = name;
  } else if (mode === 'create') {
    return { error: '缺少必填参数 name（项目名称）。' };
  }

  if (params.description !== undefined) {
    payload.description = String(params.description ?? '').trim();
  }

  const rawType = params.projectType !== undefined ? params.projectType : params.type;
  if (rawType !== undefined) {
    const normalizedType = String(rawType ?? '').trim().toLowerCase();
    if (!ALLOWED_PROJECT_TYPES.has(normalizedType)) {
      return {
        error: `无效的项目类型「${rawType}」，允许值：learning / research / work / personal / other。`,
      };
    }
    payload.type = normalizedType;
  }

  if (params.priority !== undefined) {
    const normalizedPriority = String(params.priority ?? '').trim().toLowerCase();
    if (!ALLOWED_PRIORITIES.has(normalizedPriority)) {
      return {
        error: `无效的优先级「${params.priority}」，允许值：low / medium / high / urgent。`,
      };
    }
    payload.priority = normalizedPriority;
  }

  if (params.status !== undefined) {
    const normalizedStatus = String(params.status ?? '').trim().toLowerCase();
    if (!ALLOWED_PROJECT_STATUSES.has(normalizedStatus)) {
      return {
        error: `无效的项目状态「${params.status}」，允许值：pending / in_progress / completed / archived。`,
      };
    }
    payload.status = normalizedStatus;
  }

  const rawStartDate = params.startDate !== undefined ? params.startDate : params.start_date;
  if (rawStartDate !== undefined && rawStartDate !== null && String(rawStartDate).trim() !== '') {
    const startDate = String(rawStartDate).trim();
    if (!isValidIsoDateString(startDate)) {
      return { error: `开始日期格式无效「${startDate}」，请使用 YYYY-MM-DD。` };
    }
    payload.start_date = startDate;
  }

  const rawEndDate = params.endDate !== undefined ? params.endDate : params.end_date;
  if (rawEndDate !== undefined && rawEndDate !== null && String(rawEndDate).trim() !== '') {
    const endDate = String(rawEndDate).trim();
    if (!isValidIsoDateString(endDate)) {
      return { error: `截止日期格式无效「${endDate}」，请使用 YYYY-MM-DD。` };
    }
    payload.end_date = endDate;
  }

  if (payload.start_date && payload.end_date && payload.end_date <= payload.start_date) {
    return { error: '截止日期（endDate）必须晚于开始日期（startDate）。' };
  }

  const rawTotalHours =
    params.totalEstimatedHours !== undefined
      ? params.totalEstimatedHours
      : params.total_estimated_hours;
  if (rawTotalHours !== undefined && rawTotalHours !== null) {
    const hours = Number(rawTotalHours);
    if (!Number.isFinite(hours) || hours <= 0) {
      return { error: '预估总工时（totalEstimatedHours）必须大于 0。' };
    }
    payload.total_estimated_hours = Math.round(hours * 100) / 100;
  }

  if (mode === 'update' && Object.keys(payload).length === 0) {
    return { error: '请至少提供一个需要修改的字段（如名称、描述、状态、优先级、类型或日期）。' };
  }

  return { payload };
}

async function requestMutation(path, { method, userId, body }, options = {}) {
  const fetchFn = options.fetchImpl || globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return { ok: false, status: 0, error: '当前运行环境不支持后端请求。' };
  }

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), options.timeoutMs || MUTATION_TIMEOUT_MS)
    : null;

  try {
    const response = await fetchFn(`${getBackendBaseUrl()}${path}`, {
      method,
      headers: buildInternalBackendHeaders(userId),
      cache: 'no-store',
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      ...(controller ? { signal: controller.signal } : {}),
    });

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: extractErrorMessage(data, `后端返回错误（HTTP ${response.status}）`),
      };
    }

    return { ok: true, status: response.status, data };
  } catch (err) {
    const message =
      err?.name === 'AbortError'
        ? '后端请求超时，请稍后重试。'
        : '后端未响应或连接失败，请确认服务已启动。';
    return { ok: false, status: 0, error: message };
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

export async function createProjectRecord(userId, params = {}, options = {}) {
  const { payload, error } = buildProjectMutationPayload(params, { mode: 'create', userId });
  if (error) {
    return { ok: false, status: 400, error };
  }
  if (params.creation_key) payload.creation_key = params.creation_key;

  const { successMetrics, phases, firstPhaseTasks } = params;
  if (
    !Array.isArray(successMetrics) || !successMetrics.length ||
    !Array.isArray(phases) || phases.length < 2 || phases.length > 6 ||
    !Array.isArray(firstPhaseTasks) || !firstPhaseTasks.length
  ) {
    return {
      ok: false,
      status: 400,
      error: '请提供成功指标、2~6 个阶段路标和至少一项首阶段任务。',
    };
  }

  payload.success_metrics = successMetrics.map((metric) => metric.trim());
  payload.phases = phases.map((phase, index) => ({
    title: phase.title.trim(),
    description: phase.description.trim(),
    deliverable: phase.deliverable.trim(),
    estimated_hours: phase.estimatedHours,
    order: index + 1,
    is_expanded: index === 0,
  }));
  payload.tasks = firstPhaseTasks.map((task, index) => ({
    title: task.title.trim(),
    description: task.description.trim(),
    estimated_hours: task.estimatedHours,
    order: index + 1,
    phase_order: 1,
  }));
  payload.total_estimated_hours ??= payload.phases.reduce(
    (total, phase) => total + phase.estimated_hours,
    0
  );
  return requestMutation('/projects/', { method: 'POST', userId, body: payload }, options);
}

export async function updateProjectRecord(userId, projectId, params = {}, options = {}) {
  const validId = normalizePositiveInt(projectId);
  if (!validId) {
    return { ok: false, status: 400, error: '缺少有效的 projectId，请先调用 list_projects 确认项目 ID。' };
  }
  const { payload, error } = buildProjectMutationPayload(params, { mode: 'update', userId });
  if (error) {
    return { ok: false, status: 400, error };
  }
  return requestMutation(
    `/projects/${encodeURIComponent(validId)}`,
    { method: 'PUT', userId, body: payload },
    options
  );
}

export async function deleteProjectRecord(userId, projectId, options = {}) {
  const validId = normalizePositiveInt(projectId);
  if (!validId) {
    return { ok: false, status: 400, error: '缺少有效的 projectId，请先调用 list_projects 确认项目 ID。' };
  }
  return requestMutation(
    `/projects/${encodeURIComponent(validId)}`,
    { method: 'DELETE', userId },
    options
  );
}

export function formatProjectSummaryLine(project) {
  if (!project || typeof project !== 'object') {
    return '';
  }
  const parts = [
    `#${project.id} ${truncate(project.name, 60)}`,
    `状态：${project.status}`,
    `优先级：${project.priority}`,
    `类型：${project.type}`,
  ];
  if (project.end_date) {
    parts.push(`截止：${project.end_date}`);
  }
  return parts.join('｜');
}

export const projectMutationBridge = {
  buildProjectMutationPayload,
  createProjectRecord,
  updateProjectRecord,
  deleteProjectRecord,
  formatProjectSummaryLine,
};
