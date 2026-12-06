import { Type } from '@mariozechner/pi-ai';
import { getIdeaCandidateCreationKey } from '../clientHelpers.js';
import {
  fetchProjectDetail,
  fetchProjectOverview,
  fetchProjectTasks,
  formatProjectDetail,
  formatProjectOverview,
  formatProjectTasks,
} from '../assistantContextBridge.js';
import {
  createProjectRecord,
  deleteProjectRecord,
  formatProjectSummaryLine,
  updateProjectRecord,
} from '../projectMutationBridge.js';

const truncateText = (text, limit) => {
  const normalized = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) {
    return '';
  }
  return normalized.length <= limit ? normalized : `${normalized.slice(0, limit - 1)}…`;
};

const clampNumber = (value, fallback, min, max) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.min(Math.max(Math.round(parsed), min), max);
};

const projectOverviewSchema = Type.Object({
  status: Type.Optional(
    Type.String({ description: '按状态过滤：pending / in_progress / completed；不传则全部' })
  ),
  keyword: Type.Optional(Type.String({ description: '按项目名称关键词过滤' })),
  limit: Type.Optional(Type.Number({ description: '最多返回几个项目（默认 8，上限 12）' })),
});

const projectDetailSchema = Type.Object({
  projectId: Type.Number({ description: '项目 ID（来自项目概览）' }),
  pendingPreview: Type.Optional(
    Type.Number({ description: '附带几条待办标题（默认 5，上限 8）' })
  ),
});

const projectTasksSchema = Type.Object({
  projectId: Type.Number({ description: '项目 ID' }),
  onlyPending: Type.Optional(
    Type.Boolean({ description: '是否只看未完成任务（默认 true）' })
  ),
  limit: Type.Optional(Type.Number({ description: '最多返回几条任务（默认 8，上限 12）' })),
});

const projectPhaseSchema = Type.Object({
  title: Type.String({ pattern: '\\S', maxLength: 255, description: '阶段名称' }),
  description: Type.String({ pattern: '\\S', description: '阶段范围与目标' }),
  deliverable: Type.String({ pattern: '\\S', description: '本阶段可检查的交付物' }),
  estimatedHours: Type.Number({ exclusiveMinimum: 0, description: '阶段预估工时（小时）' }),
});

const projectTaskSchema = Type.Object({
  title: Type.String({ pattern: '\\S', maxLength: 255, description: '可单独执行的任务标题' }),
  description: Type.String({ pattern: '\\S', description: '具体行动及完成条件' }),
  estimatedHours: Type.Number({ exclusiveMinimum: 0, description: '任务预估工时（小时）' }),
});

const createProjectSchema = Type.Object({
  name: Type.String({ description: '项目名称（必填，1~255 字符）' }),
  description: Type.String({ pattern: '\\S', description: '项目目标、范围与已确认的约束' }),
  projectType: Type.Optional(
    Type.String({ description: "项目类型：'learning' | 'research' | 'work' | 'personal' | 'other'" })
  ),
  priority: Type.Optional(
    Type.String({ description: "优先级：'low' | 'medium' | 'high' | 'urgent'，默认 medium" })
  ),
  status: Type.Optional(
    Type.String({ description: "状态：'pending' | 'in_progress' | 'completed'，默认 in_progress" })
  ),
  startDate: Type.Optional(Type.String({ description: '开始日期 YYYY-MM-DD' })),
  endDate: Type.Optional(Type.String({ description: '截止日期 YYYY-MM-DD（需晚于开始日期）' })),
  totalEstimatedHours: Type.Optional(Type.Number({ description: '预估总工时（小时，需大于 0）' })),
  successMetrics: Type.Array(Type.String({ pattern: '\\S' }), {
    minItems: 1,
    description: '可验收的项目成功指标',
  }),
  phases: Type.Array(projectPhaseSchema, {
    minItems: 2,
    maxItems: 6,
    description: '按顺序列出阶段路标，后续阶段保留交付物与工时大纲',
  }),
  firstPhaseTasks: Type.Array(projectTaskSchema, {
    minItems: 1,
    description: '按执行顺序列出首阶段任务',
  }),
});

const updateProjectSchema = Type.Object({
  projectId: Type.Number({ description: '要修改的项目 ID（先通过 list_projects 确认）' }),
  name: Type.Optional(Type.String({ description: '新的项目名称' })),
  description: Type.Optional(Type.String({ description: '新的项目描述' })),
  projectType: Type.Optional(
    Type.String({ description: "新的项目类型：'learning' | 'research' | 'work' | 'personal' | 'other'" })
  ),
  priority: Type.Optional(
    Type.String({ description: "新的优先级：'low' | 'medium' | 'high' | 'urgent'" })
  ),
  status: Type.Optional(
    Type.String({ description: "新的状态：'pending' | 'in_progress' | 'completed'" })
  ),
  startDate: Type.Optional(Type.String({ description: '新的开始日期 YYYY-MM-DD' })),
  endDate: Type.Optional(Type.String({ description: '新的截止日期 YYYY-MM-DD' })),
  totalEstimatedHours: Type.Optional(Type.Number({ description: '新的预估总工时（小时，需大于 0）' })),
});

const deleteProjectSchema = Type.Object({
  projectId: Type.Number({ description: '要删除的项目 ID（先通过 list_projects 确认）' }),
  confirm: Type.Boolean({
    description: '必须为 true 才会真正删除；只有在用户明确确认要删除该项目后才能设为 true',
  }),
});

const PROJECT_SKILL_GUIDE = [
  '【只读查询（先粗后细，按需调用）】',
  '- `list_projects`：查看项目概览（ID、名称、状态、进度）。想知道「已经有哪些项目」时先调它。',
  '- `get_project_detail`：查看单个项目的目标、阶段、剩余任务量与少量待办，适合判断新想法能否并入该项目。',
  '- `list_project_tasks`：查看某个项目下剩余任务明细，判断某件事是否已排入。',
  '- 读不到数据时（后端未响应）不要反复重试，如实告知用户即可。',
  '',
  '【项目写入（仅在用户明确要求时调用）】',
  '- `create_project`：仅在用户明确要求建立项目，或对上一轮已明确的候选项目说「确认建立」时调用。沿用对话中确认的名称、目标、范围、交付物、日期与投入，提交可验收的成功指标、2~6 个阶段路标及首阶段任务（阶段工时之和应与总工时一致）。讨论中的想法先用 `update_idea_triage` 记录为候选；调用后以实际结果告知用户。',
  '- `update_project`：编辑已有项目的名称、描述、类型、优先级、状态或起止日期等。如不确定 ID，先调 `list_projects` 核实。',
  '- `delete_project`：删除已有项目（不可逆，会级联删除阶段与任务）。调用前必须先用 `list_projects` 核实 ID 与名称，并在用户明确确认删除该具体项目后才能传入 `confirm: true`。',
].join('\n');

export function createProjectSkill({ userId = 1, getState, recordProjectMutation }) {
  const safeRecordMutation =
    typeof recordProjectMutation === 'function' ? recordProjectMutation : () => {};

  return {
    id: 'project',
    name: '项目管理',
    description: '查看已有项目、详情与任务列表，并在用户明确指令时创建、编辑或删除项目。',
    guide: PROJECT_SKILL_GUIDE,
    tools: [
      {
        name: 'list_projects',
        label: '列出项目',
        description:
          '【只读】列出用户已有的项目概览：ID、名称、状态、进度。用于先摸清「用户手上已经有哪些项目」。只返回少量精简字段。',
        parameters: projectOverviewSchema,
        execute: async (_toolCallId, params = {}) => {
          const data = await fetchProjectOverview(userId, {
            status: params.status,
            keyword: params.keyword,
            limit: clampNumber(params.limit, 8, 1, 12),
          });
          if (!data) {
            return {
              content: [{ type: 'text', text: '项目列表读取失败（后端未响应），请直接询问用户。' }],
              details: { ok: false, reason: 'backend-unavailable' },
            };
          }
          return {
            content: [
              {
                type: 'text',
                text: `已有项目（${data.projects?.length ?? 0} 个）：\n${formatProjectOverview(data)}`,
              },
            ],
            details: { ok: true, total: data.total ?? 0, hasMore: Boolean(data.has_more) },
          };
        },
      },
      {
        name: 'get_project_detail',
        label: '查看项目详情',
        description:
          '【只读】查看某一个项目的详情：目标、状态、优先级、截止日期、当前阶段、任务完成情况与少量待办标题。用于判断新想法能否并入该项目。',
        parameters: projectDetailSchema,
        execute: async (_toolCallId, params = {}) => {
          const projectId = Number(params.projectId);
          if (!Number.isFinite(projectId) || projectId <= 0) {
            return {
              content: [{ type: 'text', text: '缺少有效的 projectId，请先调用 list_projects 拿到项目 ID。' }],
              details: { ok: false, reason: 'invalid-argument' },
            };
          }
          const data = await fetchProjectDetail(userId, projectId, {
            pendingPreview: clampNumber(params.pendingPreview, 5, 0, 8),
          });
          if (!data) {
            return {
              content: [{ type: 'text', text: '项目详情读取失败（可能不存在或后端未响应）。' }],
              details: { ok: false, reason: 'backend-unavailable' },
            };
          }
          return {
            content: [{ type: 'text', text: formatProjectDetail(data) }],
            details: { ok: true, projectId: data.id },
          };
        },
      },
      {
        name: 'list_project_tasks',
        label: '查看项目任务',
        description:
          '【只读】列出某个项目下的具体任务（标题、状态、所处阶段、预估工时）。用于判断「这件事是不是已经被排进该项目了」。',
        parameters: projectTasksSchema,
        execute: async (_toolCallId, params = {}) => {
          const projectId = Number(params.projectId);
          if (!Number.isFinite(projectId) || projectId <= 0) {
            return {
              content: [{ type: 'text', text: '缺少有效的 projectId，请先调用 list_projects 拿到项目 ID。' }],
              details: { ok: false, reason: 'invalid-argument' },
            };
          }
          const data = await fetchProjectTasks(userId, projectId, {
            onlyPending: params.onlyPending !== false,
            limit: clampNumber(params.limit, 8, 1, 12),
          });
          if (!data) {
            return {
              content: [{ type: 'text', text: '任务列表读取失败（可能项目不存在或后端未响应）。' }],
              details: { ok: false, reason: 'backend-unavailable' },
            };
          }
          return {
            content: [
              {
                type: 'text',
                text: `项目「${truncateText(data.project_name, 40)}」的任务：\n${formatProjectTasks(data)}`,
              },
            ],
            details: { ok: true, total: data.total ?? 0 },
          };
        },
      },
      {
        name: 'create_project',
        label: '创建项目',
        description:
          '【写入】保存项目、成功指标、阶段路标和首阶段任务。仅在用户明确要求立项或确认已明确的候选项目时调用。',
        parameters: createProjectSchema,
        execute: async (_toolCallId, params = {}) => {
          const name = params.name?.trim();
          const candidate = getState?.()?.candidateProjects?.find((item) => name && item.title === name);
          const result = await createProjectRecord(userId, {
            ...params,
            ...(candidate ? { creation_key: getIdeaCandidateCreationKey(candidate) } : {}),
          });
          if (!result.ok || !result.data) {
            return {
              content: [{ type: 'text', text: `创建项目失败：${result.error}` }],
              details: { ok: false, status: result.status, error: result.error },
            };
          }
          safeRecordMutation('create', {
            projectId: result.data.id,
            projectName: result.data.name || params.name || '',
            projectGoal: params.description || '',
          });
          return {
            content: [
              {
                type: 'text',
                text: `已成功创建项目：${formatProjectSummaryLine(result.data)}｜阶段：${result.data.phases?.length ?? 0}｜任务：${result.data.total_tasks ?? 0}`,
              },
            ],
            details: {
              ok: true,
              action: 'create',
              projectId: result.data.id,
              projectName: result.data.name,
            },
          };
        },
      },
      {
        name: 'update_project',
        label: '编辑项目',
        description:
          '【写入】部分更新已有项目的名称、描述、类型、优先级、状态、起止日期或预估总工时。修改前如不确定 projectId，请先调用 list_projects。',
        parameters: updateProjectSchema,
        execute: async (_toolCallId, params = {}) => {
          const { projectId, ...fields } = params || {};
          const result = await updateProjectRecord(userId, projectId, fields);
          if (!result.ok || !result.data) {
            return {
              content: [{ type: 'text', text: `更新项目失败：${result.error}` }],
              details: { ok: false, status: result.status, error: result.error },
            };
          }
          safeRecordMutation('update', {
            projectId: result.data.id,
            projectName: result.data.name || '',
          });
          return {
            content: [
              {
                type: 'text',
                text: `已成功更新项目：${formatProjectSummaryLine(result.data)}`,
              },
            ],
            details: {
              ok: true,
              action: 'update',
              projectId: result.data.id,
              projectName: result.data.name,
            },
          };
        },
      },
      {
        name: 'delete_project',
        label: '删除项目',
        description:
          '【写入·不可逆】删除指定项目及其关联阶段与任务。必须在用户明确确认目标项目后，将 confirm 设为 true 才能执行。',
        parameters: deleteProjectSchema,
        execute: async (_toolCallId, params = {}) => {
          if (params?.confirm !== true) {
            return {
              content: [
                {
                  type: 'text',
                  text: '删除项目属于不可逆操作，未收到确认标记（confirm: true）。请先向用户确认项目名称和 ID 后再执行删除。',
                },
              ],
              details: { ok: false, reason: 'confirmation-required' },
            };
          }
          const result = await deleteProjectRecord(userId, params.projectId);
          if (!result.ok) {
            return {
              content: [{ type: 'text', text: `删除项目失败：${result.error}` }],
              details: { ok: false, status: result.status, error: result.error },
            };
          }
          const deletedId = Number(params.projectId);
          safeRecordMutation('delete', { projectId: deletedId, projectName: '' });
          return {
            content: [{ type: 'text', text: `已成功删除项目 #${deletedId}。` }],
            details: { ok: true, action: 'delete', projectId: deletedId },
          };
        },
      },
    ],
  };
}
