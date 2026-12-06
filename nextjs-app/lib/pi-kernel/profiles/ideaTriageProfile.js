import { randomUUID } from 'node:crypto';
import { Type } from '@mariozechner/pi-ai';
import {
  createInitialIdeaTriageState,
  getIdeaCandidateCreationKey,
  normalizeIdeaCandidateProject,
  normalizeIdeaLooseTodo,
  removeCreatedCandidateProjectsFromState,
} from '../clientHelpers.js';
import { createInspirationSkill } from '../skills/inspirationSkill.js';
import { createProjectSkill } from '../skills/projectSkill.js';
import { createScheduleSkill } from '../skills/scheduleSkill.js';

const JSON_BLOCK_PATTERN = /```json\s*([\s\S]*?)```/i;

const normalizeStringList = (value) => {
  if (!Array.isArray(value)) {
    return undefined;
  }
  return value
    .map((item) => (typeof item === 'string' ? item.trim() : String(item ?? '').trim()))
    .filter(Boolean);
};

const normalizeCandidateProjects = (value, previous = []) => {
  if (!Array.isArray(value)) {
    return undefined;
  }
  return value
    .filter((item) => item && typeof item === 'object')
    .map((item, index) => normalizeIdeaCandidateProject(item, index))
    .filter((item) => item.title || item.goal)
    .map((item) => {
      const existing = previous.find((candidate) =>
        candidate.id === item.id && candidate.title === item.title && candidate.goal === item.goal
      );
      return {
        ...item,
        creationKey: existing ? getIdeaCandidateCreationKey(existing) : `idea:${randomUUID()}`,
      };
    });
};

const normalizeLooseTodos = (value) => {
  if (!Array.isArray(value)) {
    return undefined;
  }
  return value
    .filter((item) => item && typeof item === 'object')
    .map((item, index) => normalizeIdeaLooseTodo(item, index))
    .filter((item) => item.title);
};

const extractStructuredJsonBlock = (assistantText) => {
  if (typeof assistantText !== 'string' || !assistantText.trim()) {
    return null;
  }
  const match = assistantText.match(JSON_BLOCK_PATTERN);
  if (!match) {
    return null;
  }
  try {
    const parsed = JSON.parse(match[1].trim());
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

const extractFallbackSummary = (userText, assistantText) => {
  const userPart = typeof userText === 'string' ? userText.trim() : '';
  const assistantPart = typeof assistantText === 'string' ? assistantText.trim() : '';

  if (userPart) {
    return userPart.slice(0, 240);
  }
  if (assistantPart) {
    return assistantPart
      .replace(JSON_BLOCK_PATTERN, '')
      .trim()
      .split('\n')
      .slice(0, 3)
      .join(' ')
      .slice(0, 240);
  }
  return '';
};

const formatStateSummary = (state = {}) => {
  const parts = [];
  if (state.summary) {
    parts.push(`- 灵感摘要：${state.summary}`);
  }
  if (Array.isArray(state.candidateProjects) && state.candidateProjects.length > 0) {
    parts.push(
      `- 候选项目：${state.candidateProjects.map((item) => item.title || item.goal).join('；')}`
    );
  }
  if (Array.isArray(state.looseTodos) && state.looseTodos.length > 0) {
    parts.push(`- 零散待办：${state.looseTodos.map((item) => item.title).join('；')}`);
  }
  if (Array.isArray(state.openQuestions) && state.openQuestions.length > 0) {
    parts.push(`- 待确认问题：${state.openQuestions.join('；')}`);
  }
  parts.push(`- 是否可收敛：${state.readyToConverge ? '是' : '否'}`);
  return parts.join('\n');
};

const updateIdeaTriageSchema = Type.Object({
  summary: Type.Optional(Type.String({ description: '当前灵感梳理的整体摘要（用户想做什么、核心动机）' })),
  candidateProjects: Type.Optional(
    Type.Array(
      Type.Object({
        id: Type.Optional(Type.String({ description: '候选项目稳定标识（可省略，由系统补齐）' })),
        title: Type.String({ description: '候选项目简短标题' }),
        goal: Type.Optional(Type.String({ description: '可直接用于创建目标的一句话目标描述' })),
        description: Type.Optional(Type.String({ description: '项目的具体说明与预期成果' })),
        projectType: Type.Optional(
          Type.String({ description: "项目类型：'learning' | 'research' | 'work' | 'personal'" })
        ),
        priority: Type.Optional(
          Type.String({ description: "优先级：'low' | 'medium' | 'high' | 'urgent'" })
        ),
        suggestedDays: Type.Optional(
          Type.Number({ description: '建议完成天数（1~180，默认 14）' })
        ),
        availableHoursPerDay: Type.Optional(
          Type.Number({ description: '建议每天投入小时数（0.5~8，0.25 步进）' })
        ),
        rationale: Type.Optional(Type.String({ description: '为什么值得做/为什么这样拆分的理由' })),
      }),
      { description: '需要多日推进的结构化候选项目列表' }
    )
  ),
  looseTodos: Type.Optional(
    Type.Array(
      Type.Object({
        id: Type.Optional(Type.String({ description: '待办稳定标识（可省略，由系统补齐）' })),
        title: Type.String({ description: '待办简短标题' }),
        description: Type.Optional(Type.String({ description: '待办的具体说明' })),
        estimatedMinutes: Type.Optional(
          Type.Number({ description: '预计单次完成耗时（分钟，约 30~120）' })
        ),
        suggestedPeriod: Type.Optional(
          Type.String({ description: "建议执行时段：'上午' | '下午' | '晚上'" })
        ),
      }),
      { description: '30分钟~2小时可单次完成的零散待办列表' }
    )
  ),
  openQuestions: Type.Optional(
    Type.Array(Type.String(), { description: '仍需用户确认的开放问题列表' })
  ),
  readyToConverge: Type.Optional(
    Type.Boolean({ description: '是否已形成可收敛的结构化拆分结论' })
  ),
});

function readCurrentTime(timeZone) {
  const options = {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  };
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en', {
      ...options,
      timeZone: typeof timeZone === 'string' ? timeZone : undefined,
    });
  } catch (error) {
    if (!(error instanceof RangeError)) {
      throw error;
    }
    formatter = new Intl.DateTimeFormat('en', options);
  }
  const parts = formatter.formatToParts(new Date());
  const { year, month, day, hour, minute, second } = Object.fromEntries(
    parts.map(({ type, value }) => [type, value])
  );
  return {
    date: `${year}-${month}-${day}`,
    time: `${hour}:${minute}:${second}`,
    timeZone: formatter.resolvedOptions().timeZone,
  };
}

export const ideaTriageProfile = {
  id: 'idea-triage',
  name: 'AI 灵感梳理助手',
  description:
    '零门槛接收用户倾倒的碎片灵感，先共情发散再收敛，拆分为可立项的候选项目与可单次完成的零散待办。',
  capabilities: [
    'idea-brain-dump',
    'structured-triage-tool',
    'project-todo-split',
    'progressive-skills',
  ],

  createInitialState() {
    return createInitialIdeaTriageState();
  },

  buildSystemPrompt(_context = {}, profileState = {}) {
    const lines = [
      '你是「AI 灵感梳理助手」，职责是帮用户把脑子里碎片化的想法梳理成清晰的行动结构，并能在用户需要时按需加载领域技能协助查看日程、管理项目或整理灵感碎片。',
      '',
      '【对话原则】',
      '- 鼓励用户零门槛倾倒想法：不需要组织语言、不需要判断可行性，想到什么就说什么。',
      '- 先共情发散：接住用户的情绪与热情，肯定想法的价值，用轻松的追问帮用户展开更多细节，不要一上来就否定或排期。',
      '- 再收敛拆分：当想法逐渐清晰时，把它们分为两类：',
      '  1. 候选项目 candidateProjects：需要多日推进、有明确目标与交付物的结构化目标（如学习新技能、做一个作品）。',
      '  2. 零散待办 looseTodos：30分钟~2小时可单次完成的琐事（如整理资料、发一封邮件、预约一次咨询）。',
      '- 为每个候选项目给出合理的项目类型、优先级、建议天数（1~180）、每天投入小时数与推荐理由；为零散待办估算耗时并建议执行时段（上午/下午/晚上）。',
      '- 每次获得有结构化价值的结论时，调用 `update_idea_triage` 工具把摘要、候选项目、零散待办与待确认问题写入状态。',
      '- 当拆分结论已足够清晰、可以请用户挑选立项时，将 `readyToConverge` 设为 `true` 并邀请用户确认。',
      '- 若运行环境不支持工具调用，请在回复末尾输出一个 ```json 代码块，包含 summary、candidateProjects、looseTodos、openQuestions、readyToConverge 字段作为兜底。',
      '- 始终使用中文回复，语气温暖轻快、条理清晰。',
      '- 【排版】界面支持 Markdown、LaTeX 与 Mermaid：需要并列对比候选项目/待办时用表格（表头行 + `| --- |` 分隔行），需要表达时长、优先级公式或量化关系时用 `$...$` 行内公式或 `$$...$$` 独立公式，需要展示流程/依赖结构时可用 ```mermaid 代码块。表格列数控制在 4 列内，单元格文字简短，避免整段话塞进单元格。',
      '',
      '【常驻基础工具】',
      '- `update_idea_triage`：写入灵感摘要、候选项目、零散待办与收敛状态。',
      '- `get_current_time`：按会话时区查询当前日期与时间。回答当前时间或换算「今天 / 明天 / 一周后」等相对日期时先调用它；用户已给出明确日期时直接使用。',
      '- `load_skill`：按需加载下方技能目录中的领域技能（如项目、日程、灵感碎片）。纯倾诉或发散讨论无需加载任何技能。',
      '',
      '【当前已梳理状态】',
      formatStateSummary(profileState),
    ];

    return lines.join('\n');
  },

  buildTools({ getState, updateState, getContext }) {
    return [
      {
        name: 'update_idea_triage',
        label: '更新灵感梳理结果',
        description:
          '将灵感摘要、候选项目、零散待办、待确认问题与收敛就绪状态写入会话的灵感梳理状态。',
        parameters: updateIdeaTriageSchema,
        execute: async (_toolCallId, params) => {
          const prev = getState() || createInitialIdeaTriageState();
          const next = {
            ...prev,
            ...(params.summary !== undefined ? { summary: String(params.summary).trim() } : {}),
            ...(params.candidateProjects !== undefined
              ? {
                  candidateProjects:
                    normalizeCandidateProjects(params.candidateProjects, prev.candidateProjects) ?? prev.candidateProjects,
                }
              : {}),
            ...(params.looseTodos !== undefined
              ? { looseTodos: normalizeLooseTodos(params.looseTodos) ?? prev.looseTodos }
              : {}),
            ...(params.openQuestions !== undefined
              ? { openQuestions: normalizeStringList(params.openQuestions) ?? prev.openQuestions }
              : {}),
            ...(params.readyToConverge !== undefined
              ? { readyToConverge: Boolean(params.readyToConverge) }
              : {}),
          };

          const updated = updateState(next);
          return {
            content: [{ type: 'text', text: '已成功更新灵感梳理结果。' }],
            details: updated,
          };
        },
      },
      {
        name: 'get_current_time',
        label: '查询当前时间',
        description: '【只读】按会话时区查询当前日期和时间，用于回答时间问题和换算相对日期。',
        parameters: Type.Object({}),
        execute: async () => {
          const details = readCurrentTime(getContext?.()?.timeZone);
          return {
            content: [
              {
                type: 'text',
                text: `当前时间为 ${details.date} ${details.time}（${details.timeZone}）。`,
              },
            ],
            details: { ok: true, ...details },
          };
        },
      },
    ];
  },

  buildSkills({ userId = 1, getState, updateState }) {
    const recordProjectMutation = (
      action,
      { projectId, projectName = '', projectGoal = '' }
    ) => {
      const prev = getState() || createInitialIdeaTriageState();
      const baseState =
        action === 'create'
          ? removeCreatedCandidateProjectsFromState(prev, { projectName, projectGoal })
          : prev;
      const nextVersion = (Number(baseState.projectMutationVersion) || 0) + 1;
      updateState({
        ...baseState,
        projectMutationVersion: nextVersion,
        lastProjectMutation: {
          action,
          projectId,
          projectName,
          updatedAt: Date.now(),
        },
      });
    };

    return [
      createProjectSkill({ userId, getState, recordProjectMutation }),
      createScheduleSkill({ userId }),
      createInspirationSkill({ userId }),
    ];
  },

  onTurnComplete({ assistantText = '', userText = '', toolCallsExecuted = [], getState, updateState }) {
    const prev = getState() || createInitialIdeaTriageState();
    const nextTurnCount = (prev.turnCount || 0) + 1;
    const usedTriageTool = toolCallsExecuted.includes('update_idea_triage');

    if (usedTriageTool) {
      updateState({ ...prev, turnCount: nextTurnCount });
      return;
    }

    // Compatibility fallback for custom OpenAI-compatible endpoints without tool-calling support.
    const parsed = extractStructuredJsonBlock(assistantText);
    if (parsed) {
      const fallbackSummary =
        typeof parsed.summary === 'string' && parsed.summary.trim()
          ? parsed.summary.trim()
          : prev.summary;
      const hasStructuredItems =
        (Array.isArray(parsed.candidateProjects) && parsed.candidateProjects.length > 0) ||
        (Array.isArray(parsed.looseTodos) && parsed.looseTodos.length > 0);

      updateState({
        ...prev,
        turnCount: nextTurnCount,
        ...(fallbackSummary ? { summary: fallbackSummary } : {}),
        ...(parsed.candidateProjects !== undefined
          ? {
              candidateProjects:
                normalizeCandidateProjects(parsed.candidateProjects, prev.candidateProjects) ?? prev.candidateProjects,
            }
          : {}),
        ...(parsed.looseTodos !== undefined
          ? { looseTodos: normalizeLooseTodos(parsed.looseTodos) ?? prev.looseTodos }
          : {}),
        ...(parsed.openQuestions !== undefined
          ? { openQuestions: normalizeStringList(parsed.openQuestions) ?? prev.openQuestions }
          : {}),
        ...(parsed.readyToConverge !== undefined
          ? { readyToConverge: Boolean(parsed.readyToConverge) }
          : hasStructuredItems && !prev.readyToConverge
            ? { readyToConverge: true }
            : {}),
      });
      return;
    }

    const fallbackSummary = prev.summary || extractFallbackSummary(userText, assistantText);
    updateState({
      ...prev,
      turnCount: nextTurnCount,
      ...(fallbackSummary && !prev.summary ? { summary: fallbackSummary } : {}),
    });
  },
};
