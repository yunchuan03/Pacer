import { Type } from '@mariozechner/pi-ai';
import { createInitialPlanClarifierState } from '../clientHelpers.js';

const APPROVAL_READY_PATTERN =
  /是否批准|批准生成|批准计划|点击.{0,8}批准|规划大纲预览|大纲预览|信息已.*(完整|充分|齐全)|可以开始生成|确认后.*生成/;

const normalizeStringList = (value) => {
  if (!Array.isArray(value)) {
    return undefined;
  }
  return value
    .map((item) => (typeof item === 'string' ? item.trim() : String(item ?? '').trim()))
    .filter(Boolean);
};

const normalizeOptionalText = (value) => {
  if (value === undefined) {
    return undefined;
  }
  if (value === null) {
    return null;
  }
  const trimmed = String(value).trim();
  return trimmed || null;
};

const formatContextBlock = (context = {}) => {
  const lines = [];
  if (context.goal) {
    lines.push(`- 初始目标：${context.goal}`);
  }
  if (context.endDate) {
    lines.push(`- 目标完成日期：${context.endDate}`);
  }
  if (context.availableHoursPerDay !== undefined && context.availableHoursPerDay !== null) {
    lines.push(`- 每天投入时间：${context.availableHoursPerDay} 小时`);
  }
  if (context.priority) {
    lines.push(`- 优先级：${context.priority}`);
  }
  if (context.projectType) {
    lines.push(`- 项目类型：${context.projectType}`);
  }
  return lines.length > 0 ? lines.join('\n') : '暂未提供表单上下文。';
};

const formatStateSummary = (state = {}) => {
  const parts = [];
  if (state.clarifiedSummary) {
    parts.push(`- 需求摘要：${state.clarifiedSummary}`);
  }
  if (state.currentLevel) {
    parts.push(`- 当前基础：${state.currentLevel}`);
  }
  if (state.preferredLearningStyle) {
    parts.push(`- 学习/执行风格：${state.preferredLearningStyle}`);
  }
  if (Array.isArray(state.constraints) && state.constraints.length > 0) {
    parts.push(`- 硬性约束：${state.constraints.join('；')}`);
  }
  if (Array.isArray(state.deliverables) && state.deliverables.length > 0) {
    parts.push(`- 核心交付物：${state.deliverables.join('；')}`);
  }
  if (Array.isArray(state.proposedOutline) && state.proposedOutline.length > 0) {
    parts.push(`- 拟定大纲：${state.proposedOutline.join(' -> ')}`);
  }
  return parts.length > 0 ? parts.join('\n') : '尚未收集到结构化要点。';
};

const extractFallbackSummary = (userText, assistantText) => {
  const userPart = typeof userText === 'string' ? userText.trim() : '';
  const assistantPart = typeof assistantText === 'string' ? assistantText.trim() : '';

  if (userPart && !userPart.startsWith('请根据我目前填写的目标信息')) {
    return userPart.slice(0, 240);
  }
  if (assistantPart) {
    return assistantPart.split('\n').slice(0, 3).join(' ').slice(0, 240);
  }
  return '';
};

const updatePlanBriefSchema = Type.Object({
  clarifiedSummary: Type.Optional(Type.String({ description: '当前已澄清的目标背景与核心诉求摘要' })),
  currentLevel: Type.Optional(Type.String({ description: '用户当前基础/经验水平' })),
  preferredLearningStyle: Type.Optional(Type.String({ description: '偏好的学习或执行风格（如实战驱动、先理论后实践等）' })),
  constraints: Type.Optional(Type.Array(Type.String(), { description: '硬性约束列表（时间、技术栈、预算、环境限制等）' })),
  deliverables: Type.Optional(Type.Array(Type.String(), { description: '期待产出的核心交付物列表' })),
  openQuestions: Type.Optional(Type.Array(Type.String(), { description: '仍待用户确认的开放问题' })),
  proposedOutline: Type.Optional(Type.Array(Type.String(), { description: '信息较完整时给出的阶段性规划大纲预览' })),
  readyForApproval: Type.Optional(Type.Boolean({ description: '是否已收集足够信息，可请用户批准生成计划' })),
});

export const planClarifierProfile = {
  id: 'plan-clarifier',
  name: '计划需求澄清助手',
  description:
    '通过苏格拉底式连续追问补足目标背景、当前基础、学习或执行风格、硬性约束与核心交付物，形成可批准的规划简报。',
  capabilities: ['multi-turn-clarification', 'structured-brief-tool', 'plan-outline-preview'],

  createInitialState() {
    return createInitialPlanClarifierState();
  },

  buildSystemPrompt(context = {}, profileState = {}) {
    return [
      '你是「智能计划需求澄清顾问」，职责是在正式生成项目/学习计划前，通过简洁、温和、有条理的苏格拉底式对话帮用户补足关键信息。',
      '',
      '【需要澄清的 5 个核心维度】',
      '1. 目标背景与动机（为什么做、最终想解决什么问题）',
      '2. 当前基础/水平（currentLevel：已有经验、前置知识或现状）',
      '3. 学习或执行风格（preferredLearningStyle：如实战项目驱动、理论结合练习、小步快跑等）',
      '4. 硬性约束（constraints：可用时段、技术栈限制、考试/上线节点、前置条件等）',
      '5. 核心交付物（deliverables：具体可验收的成果或里程碑）',
      '',
      '【对话原则】',
      '- 在信息尚不足以开始高质量规划前，主动进行苏格拉底式追问，每次聚焦 2~3 个最关键的问题，不要一次抛出冗长问卷。',
      '- 每次从用户回答中获取到有效信息时，请调用 `update_plan_brief` 工具把结构化要点同步写入简报状态。',
      '- 当核心维度已较完整时：先给出简洁的「规划大纲预览」（3~5 个阶段），同步写入 `proposedOutline` 并将 `readyForApproval` 设为 `true`，然后明确询问用户是否批准按此方向生成完整计划。',
      '- 始终使用中文回复，表达清晰克制。',
      '- 【排版】界面支持 Markdown、LaTeX 与 Mermaid：比较多个阶段/方案的时间与产出时用表格（表头行 + `| --- |` 分隔行），需要表达量化关系时用 `$...$` 行内公式或 `$$...$$` 独立公式，需要展示阶段推进或依赖流程时可用 ```mermaid 代码块。表格不超过 4 列，单元格保持简短。',
      '',
      '【当前表单上下文】',
      formatContextBlock(context),
      '',
      '【当前已收集简报】',
      formatStateSummary(profileState),
    ].join('\n');
  },

  buildTools({ getState, updateState }) {
    return [
      {
        name: 'update_plan_brief',
        label: '更新计划需求简报',
        description:
          '将已确认的目标背景摘要、当前水平、偏好风格、约束条件、核心交付物、待确认问题、规划大纲与就绪状态写入会话简报。',
        parameters: updatePlanBriefSchema,
        execute: async (_toolCallId, params) => {
          const prev = getState() || createInitialPlanClarifierState();
          const next = {
            ...prev,
            ...(params.clarifiedSummary !== undefined
              ? { clarifiedSummary: String(params.clarifiedSummary).trim() }
              : {}),
            ...(params.currentLevel !== undefined
              ? { currentLevel: normalizeOptionalText(params.currentLevel) }
              : {}),
            ...(params.preferredLearningStyle !== undefined
              ? { preferredLearningStyle: normalizeOptionalText(params.preferredLearningStyle) }
              : {}),
            ...(params.constraints !== undefined
              ? { constraints: normalizeStringList(params.constraints) ?? prev.constraints }
              : {}),
            ...(params.deliverables !== undefined
              ? { deliverables: normalizeStringList(params.deliverables) ?? prev.deliverables }
              : {}),
            ...(params.openQuestions !== undefined
              ? { openQuestions: normalizeStringList(params.openQuestions) ?? prev.openQuestions }
              : {}),
            ...(params.proposedOutline !== undefined
              ? { proposedOutline: normalizeStringList(params.proposedOutline) ?? prev.proposedOutline }
              : {}),
            ...(params.readyForApproval !== undefined
              ? { readyForApproval: Boolean(params.readyForApproval) }
              : {}),
          };

          const updated = updateState(next);
          return {
            content: [{ type: 'text', text: '已成功更新计划需求简报。' }],
            details: updated,
          };
        },
      },
    ];
  },

  onTurnComplete({ assistantText = '', userText = '', toolCallsExecuted = [], getState, updateState }) {
    const prev = getState() || createInitialPlanClarifierState();
    const nextTurnCount = (prev.turnCount || 0) + 1;
    const usedBriefTool = toolCallsExecuted.includes('update_plan_brief');

    if (usedBriefTool) {
      updateState({ ...prev, turnCount: nextTurnCount });
      return;
    }

    // Compatibility fallback for custom OpenAI-compatible endpoints without tool-calling support.
    const hasApprovalCue = APPROVAL_READY_PATTERN.test(assistantText);
    const shouldPromoteReadiness = hasApprovalCue || nextTurnCount >= 2;
    const fallbackSummary =
      prev.clarifiedSummary || extractFallbackSummary(userText, assistantText);

    updateState({
      ...prev,
      turnCount: nextTurnCount,
      ...(fallbackSummary && !prev.clarifiedSummary ? { clarifiedSummary: fallbackSummary } : {}),
      ...(shouldPromoteReadiness ? { readyForApproval: true } : {}),
    });
  },
};
