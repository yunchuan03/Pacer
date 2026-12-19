/**
 * Pure browser-safe helpers for the Pi-backed workflows (plan clarifier / idea triage).
 * Must NEVER import Node built-ins or @mariozechner/* packages.
 */

export const MAX_ADDITIONAL_CONTEXT_CHARS = 1500;
const MAX_USER_NOTE_CHARS = 180;
const MAX_FALLBACK_USER_NOTE_CHARS = 240;

const IGNORED_OPENING_PROMPTS = [
  '请先了解我的当前情况和目标约束，开始第一轮需求澄清提问。',
];

const normalizeOptionalString = (value) => {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
};

const normalizeStringArray = (items) => {
  if (!Array.isArray(items)) {
    return [];
  }
  return items
    .map((item) => (typeof item === 'string' ? item.trim() : String(item ?? '').trim()))
    .filter(Boolean);
};

const truncateText = (text, maxChars) => {
  const normalized = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) {
    return '';
  }
  if (normalized.length <= maxChars) {
    return normalized;
  }
  return `${normalized.slice(0, Math.max(maxChars - 1, 1)).trimEnd()}…`;
};

const truncateSectionBlock = (text, maxChars) => {
  const normalized = String(text ?? '').trim();
  if (!normalized || normalized.length <= maxChars) {
    return normalized;
  }
  return `${normalized.slice(0, Math.max(maxChars - 1, 1)).trimEnd()}…`;
};

export const extractMessageText = (message) => {
  if (!message) {
    return '';
  }
  if (typeof message.content === 'string') {
    return message.content.trim();
  }
  if (Array.isArray(message.content)) {
    return message.content
      .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text.trim())
      .filter(Boolean)
      .join('\n')
      .trim();
  }
  if (typeof message.text === 'string') {
    return message.text.trim();
  }
  return '';
};

const IDEA_PROJECT_TYPES = ['learning', 'research', 'work', 'personal'];
const IDEA_PRIORITIES = ['low', 'medium', 'high', 'urgent'];
const IDEA_TODO_PERIODS = ['上午', '下午', '晚上'];
const IDEA_DEFAULT_SUGGESTED_DAYS = 14;
const IDEA_MIN_SUGGESTED_DAYS = 1;
const IDEA_MAX_SUGGESTED_DAYS = 180;
const IDEA_DEFAULT_HOURS_PER_DAY = 1.5;
const IDEA_MIN_HOURS_PER_DAY = 0.5;
const IDEA_MAX_HOURS_PER_DAY = 8;
const IDEA_HOURS_STEP = 0.25;
const MAX_IDEA_TITLE_CHARS = 120;
const MAX_IDEA_TEXT_CHARS = 600;

export const normalizeIdeaProjectType = (value) => {
  const normalized = String(value ?? '').trim().toLowerCase();
  return IDEA_PROJECT_TYPES.includes(normalized) ? normalized : 'personal';
};

export const normalizeIdeaPriority = (value) => {
  const normalized = String(value ?? '').trim().toLowerCase();
  return IDEA_PRIORITIES.includes(normalized) ? normalized : 'medium';
};

export const normalizeIdeaSuggestedDays = (value) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return IDEA_DEFAULT_SUGGESTED_DAYS;
  }
  return Math.min(Math.max(Math.round(parsed), IDEA_MIN_SUGGESTED_DAYS), IDEA_MAX_SUGGESTED_DAYS);
};

export const normalizeIdeaHoursPerDay = (value) => {
  const parsed = Number(value);
  const base = Number.isFinite(parsed) ? parsed : IDEA_DEFAULT_HOURS_PER_DAY;
  const clamped = Math.min(Math.max(base, IDEA_MIN_HOURS_PER_DAY), IDEA_MAX_HOURS_PER_DAY);
  return Math.round(clamped / IDEA_HOURS_STEP) * IDEA_HOURS_STEP;
};

const normalizeIdeaTodoPeriod = (value) => {
  const normalized = String(value ?? '').trim();
  return IDEA_TODO_PERIODS.includes(normalized) ? normalized : null;
};

const normalizeIdeaEstimatedMinutes = (value) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return 30;
  }
  return Math.min(Math.max(Math.round(parsed), 5), 240);
};

const formatLocalDate = (date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export function getIdeaCandidateKey(project, fallbackIndex = 0) {
  if (!project || typeof project !== 'object') {
    return `project_${fallbackIndex + 1}`;
  }
  return (
    normalizeOptionalString(project.id) ||
    normalizeOptionalString(project.title) ||
    normalizeOptionalString(project.goal) ||
    `project_${fallbackIndex + 1}`
  );
}

export function getIdeaCandidateCreationKey(project) {
  if (project?.creationKey) return project.creationKey;
  return `idea:${JSON.stringify([getIdeaCandidateKey(project), project?.title, project?.goal])}`;
}

export function recordTodoPlacement(state, key, remaining) {
  if (remaining > 0) {
    const looseTodos = (state.looseTodos || []).map((todo, index) =>
      getIdeaTodoKey(todo, index) === key ? { ...todo, estimatedMinutes: remaining } : todo);
    return { ...state, looseTodos };
  }
  const keys = state.scheduledTodoKeys || [];
  return keys.includes(key) ? state : { ...state, scheduledTodoKeys: [...keys, key] };
}

export function getIdeaTodoKey(todo, fallbackIndex = 0) {
  if (!todo || typeof todo !== 'object') {
    return `todo_${fallbackIndex + 1}`;
  }
  return (
    normalizeOptionalString(todo.id) ||
    normalizeOptionalString(todo.title) ||
    `todo_${fallbackIndex + 1}`
  );
}

const MATCH_PUNCTUATION_REGEX = /[\s「」『』【】[\]()（）《》"'`·•.,，。:：;；!！?？\-—_]+/g;

function normalizeCandidateMatchText(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(MATCH_PUNCTUATION_REGEX, '');
}

/**
 * 判断候选项目是否与已正式创建的项目匹配（支持按 candidateKey 或名称/目标规范化匹配）。
 */
export function isCandidateMatchingCreatedProject(
  candidate,
  index = 0,
  { candidateKey = '', projectName = '', projectGoal = '' } = {}
) {
  if (!candidate || typeof candidate !== 'object') {
    return false;
  }
  const itemKey = getIdeaCandidateKey(candidate, index);
  if (candidateKey && itemKey === candidateKey) {
    return true;
  }
  const targets = [projectName, projectGoal].map(normalizeCandidateMatchText).filter(Boolean);
  if (targets.length === 0) {
    return false;
  }
  const candidateTexts = [candidate.title, candidate.goal]
    .map(normalizeCandidateMatchText)
    .filter(Boolean);

  for (const target of targets) {
    for (const candidateText of candidateTexts) {
      if (target === candidateText) {
        return true;
      }
      const shorter = Math.min(target.length, candidateText.length);
      if (shorter >= 3 && (target.includes(candidateText) || candidateText.includes(target))) {
        return true;
      }
    }
  }
  return false;
}

/**
 * 从灵感梳理状态中移除已确认生成的候选项目，保留对话记录、其余候选项目与零散待办。
 */
export function removeCreatedCandidateProjectsFromState(prevState, matcher = {}) {
  const prev =
    prevState && typeof prevState === 'object' ? prevState : createInitialIdeaTriageState();
  const list = Array.isArray(prev.candidateProjects) ? prev.candidateProjects : [];
  if (list.length === 0) {
    return prev;
  }

  const removedKeys = new Set();
  const remaining = [];
  list.forEach((item, index) => {
    const key = getIdeaCandidateKey(item, index);
    if (isCandidateMatchingCreatedProject(item, index, matcher)) {
      removedKeys.add(key);
    } else {
      remaining.push(item);
    }
  });

  if (removedKeys.size === 0) {
    return prev;
  }

  const prevCreatedKeys = Array.isArray(prev.createdProjectKeys) ? prev.createdProjectKeys : [];
  const nextLooseTodos = Array.isArray(prev.looseTodos) ? prev.looseTodos : [];
  return {
    ...prev,
    candidateProjects: remaining,
    createdProjectKeys: prevCreatedKeys.filter((key) => !removedKeys.has(key)),
    readyToConverge:
      remaining.length > 0 || nextLooseTodos.length > 0 ? Boolean(prev.readyToConverge) : false,
  };
}

export function createInitialIdeaTriageState() {
  return {
    summary: '',
    candidateProjects: [],
    looseTodos: [],
    openQuestions: [],
    createdProjectKeys: [],
    scheduledTodoKeys: [],
    readyToConverge: false,
    turnCount: 0,
    projectMutationVersion: 0,
    lastProjectMutation: null,
  };
}

export function normalizeIdeaCandidateProject(rawItem, index = 0) {
  const item = rawItem && typeof rawItem === 'object' ? rawItem : {};
  return {
    id: normalizeOptionalString(item.id) || `project_${index + 1}`,
    ...(item.creationKey ? { creationKey: item.creationKey } : {}),
    title: truncateText(item.title ?? '', MAX_IDEA_TITLE_CHARS),
    goal: truncateText(item.goal ?? '', MAX_IDEA_TITLE_CHARS),
    description: truncateSectionBlock(String(item.description ?? '').trim(), MAX_IDEA_TEXT_CHARS),
    projectType: normalizeIdeaProjectType(item.projectType),
    priority: normalizeIdeaPriority(item.priority),
    suggestedDays: normalizeIdeaSuggestedDays(item.suggestedDays),
    availableHoursPerDay: normalizeIdeaHoursPerDay(item.availableHoursPerDay),
    rationale: truncateSectionBlock(String(item.rationale ?? '').trim(), MAX_IDEA_TEXT_CHARS),
  };
}

export function normalizeIdeaLooseTodo(rawItem, index = 0) {
  const item = rawItem && typeof rawItem === 'object' ? rawItem : {};
  return {
    id: normalizeOptionalString(item.id) || `todo_${index + 1}`,
    title: truncateText(item.title ?? '', MAX_IDEA_TITLE_CHARS),
    description: truncateSectionBlock(String(item.description ?? '').trim(), MAX_IDEA_TEXT_CHARS),
    estimatedMinutes: normalizeIdeaEstimatedMinutes(item.estimatedMinutes),
    suggestedPeriod: normalizeIdeaTodoPeriod(item.suggestedPeriod),
  };
}

export function compileIdeaDraftToGoalForm(projectDraft, baseDate = new Date()) {
  const draft = projectDraft && typeof projectDraft === 'object' ? projectDraft : {};
  const goal =
    normalizeOptionalString(draft.goal) || normalizeOptionalString(draft.title) || '';

  const safeBaseDate =
    baseDate instanceof Date && !Number.isNaN(baseDate.getTime()) ? baseDate : new Date();
  const endDateValue = new Date(safeBaseDate.getTime());
  endDateValue.setDate(endDateValue.getDate() + normalizeIdeaSuggestedDays(draft.suggestedDays));

  const contextSections = [];
  const description = normalizeOptionalString(draft.description);
  const rationale = normalizeOptionalString(draft.rationale);
  if (description) {
    contextSections.push(`【项目描述】\n${truncateSectionBlock(description, 800)}`);
  }
  if (rationale) {
    contextSections.push(`【推荐理由】\n${truncateSectionBlock(rationale, 500)}`);
  }

  return {
    goal,
    endDate: formatLocalDate(endDateValue),
    priority: normalizeIdeaPriority(draft.priority),
    projectType: normalizeIdeaProjectType(draft.projectType),
    availableHoursPerDay: normalizeIdeaHoursPerDay(draft.availableHoursPerDay),
    additionalContext:
      contextSections.length > 0
        ? truncateSectionBlock(contextSections.join('\n\n'), MAX_ADDITIONAL_CONTEXT_CHARS)
        : null,
  };
}

export function createInitialPlanClarifierState() {
  return {
    clarifiedSummary: '',
    currentLevel: null,
    preferredLearningStyle: null,
    constraints: [],
    deliverables: [],
    openQuestions: [],
    proposedOutline: [],
    readyForApproval: false,
    turnCount: 0,
  };
}

/**
 * 把「灵感梳理」的候选项目直接编译成可提交的生成计划请求体。
 * 用户批准候选项目时无需再手填表单，这里补齐表单字段的默认值。
 */
export function compileIdeaDraftToPlanRequest(projectDraft, options = {}) {
  const { baseDate = new Date(), userId = 1 } = options || {};
  const compiled = compileIdeaDraftToGoalForm(projectDraft, baseDate);
  return {
    user_id: userId,
    goal: compiled.goal,
    end_date: compiled.endDate,
    priority: compiled.priority,
    project_type: compiled.projectType,
    available_hours_per_day: compiled.availableHoursPerDay,
    additional_context: compiled.additionalContext,
    current_level: null,
    preferred_learning_style: null,
  };
}

export function compilePlanBriefToRequestFields(profileState = {}, messages = []) {
  const safeState = profileState && typeof profileState === 'object' ? profileState : {};
  const clarifiedSummary = normalizeOptionalString(safeState.clarifiedSummary);
  const currentLevel = normalizeOptionalString(safeState.currentLevel);
  const preferredLearningStyle = normalizeOptionalString(safeState.preferredLearningStyle);
  const constraints = normalizeStringArray(safeState.constraints);
  const deliverables = normalizeStringArray(safeState.deliverables);
  const proposedOutline = normalizeStringArray(safeState.proposedOutline);

  const sections = [];

  if (clarifiedSummary) {
    sections.push(`【需求澄清摘要】\n${truncateSectionBlock(clarifiedSummary, 500)}`);
  }

  if (constraints.length > 0) {
    sections.push(`【硬性约束】\n${constraints.map((item) => `- ${item}`).join('\n')}`);
  }

  if (deliverables.length > 0) {
    sections.push(`【核心交付物】\n${deliverables.map((item) => `- ${item}`).join('\n')}`);
  }

  if (proposedOutline.length > 0) {
    sections.push(
      `【拟定规划大纲】\n${proposedOutline.map((item, index) => `${index + 1}. ${item}`).join('\n')}`
    );
  }

  const hasStructuredBrief = sections.length > 0;
  const userMessages = (Array.isArray(messages) ? messages : [])
    .filter((msg) => msg && msg.role === 'user')
    .map((msg) => extractMessageText(msg))
    .filter((text) => text && !IGNORED_OPENING_PROMPTS.includes(text));

  if (hasStructuredBrief) {
    const recentUserNotes = userMessages
      .slice(-4)
      .map((text) => truncateText(text, MAX_USER_NOTE_CHARS))
      .filter(Boolean);
    if (recentUserNotes.length > 0) {
      sections.push(
        `【用户关键补充】\n${recentUserNotes.map((item) => `- ${item}`).join('\n')}`
      );
    }
  } else {
    const fallbackUserNotes = userMessages
      .slice(-6)
      .map((text) => truncateText(text, MAX_FALLBACK_USER_NOTE_CHARS))
      .filter(Boolean);
    if (fallbackUserNotes.length > 0) {
      sections.push(
        `【用户需求补充】\n${fallbackUserNotes.map((item) => `- ${item}`).join('\n')}`
      );
    }
  }

  const additionalContext =
    sections.length > 0
      ? truncateSectionBlock(sections.join('\n\n'), MAX_ADDITIONAL_CONTEXT_CHARS)
      : null;

  return {
    additional_context: additionalContext,
    current_level: currentLevel,
    preferred_learning_style: preferredLearningStyle,
  };
}
