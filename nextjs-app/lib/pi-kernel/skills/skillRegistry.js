import { Type } from '@mariozechner/pi-ai';

export const LOAD_SKILL_TOOL_NAME = 'load_skill';

const dedupeToolsByName = (tools = []) => {
  const seen = new Set();
  const result = [];
  for (const tool of tools) {
    if (!tool || typeof tool.name !== 'string' || seen.has(tool.name)) {
      continue;
    }
    seen.add(tool.name);
    result.push(tool);
  }
  return result;
};

const formatSkillLoadedText = (skill, alreadyLoaded) => {
  const unlockedNames = skill.tools.map((tool) => `\`${tool.name}\``).join('、');
  const lines = [
    alreadyLoaded
      ? `技能「${skill.name}」（${skill.id}）此前已加载，可直接调用其工具。`
      : `已加载技能「${skill.name}」（${skill.id}）。`,
  ];

  if (unlockedNames) {
    lines.push(`可用工具：${unlockedNames}`);
  }

  if (skill.guide) {
    lines.push('', '【技能使用指引】', skill.guide);
  }

  return lines.join('\n');
};

/**
 * 渐进式技能披露运行时：
 * - 首轮仅暴露基础工具 + load_skill 与精简技能目录（名称 + 一句话摘要）；
 * - 模型按需调用 load_skill 后，当轮下一跳立即披露该技能的详细指引与工具列表；
 * - 同一会话内已加载技能持续有效，无需重复加载。
 */
export function createSkillRuntime(rawSkills = [], { initialActiveSkillIds = [] } = {}) {
  const skillMap = new Map();
  const toolOwnerMap = new Map();

  for (const rawSkill of Array.isArray(rawSkills) ? rawSkills : []) {
    if (!rawSkill || typeof rawSkill.id !== 'string' || !rawSkill.id.trim()) {
      continue;
    }
    const id = rawSkill.id.trim();
    if (skillMap.has(id)) {
      continue;
    }
    const normalizedTools = dedupeToolsByName(Array.isArray(rawSkill.tools) ? rawSkill.tools : []);
    const skill = {
      id,
      name: String(rawSkill.name || id).trim(),
      description: String(rawSkill.description || '').trim(),
      guide: String(rawSkill.guide || '').trim(),
      tools: normalizedTools,
    };
    skillMap.set(id, skill);
    for (const tool of normalizedTools) {
      if (!toolOwnerMap.has(tool.name)) {
        toolOwnerMap.set(tool.name, skill);
      }
    }
  }

  const skills = Array.from(skillMap.values());
  const activeSkillIds = new Set();
  for (const id of Array.isArray(initialActiveSkillIds) ? initialActiveSkillIds : []) {
    if (skillMap.has(id)) {
      activeSkillIds.add(id);
    }
  }

  const skillIds = skills.map((skill) => skill.id);

  const loadSkillSchema =
    skillIds.length > 0
      ? Type.Object({
          skill: Type.Union(
            skillIds.map((id) => Type.Literal(id)),
            {
              description: `要加载的技能 ID：${skillIds.join(' | ')}`,
            }
          ),
        })
      : Type.Object({
          skill: Type.String({ description: '要加载的技能 ID' }),
        });

  const loadSkillTool =
    skills.length > 0
      ? {
          name: LOAD_SKILL_TOOL_NAME,
          label: '加载技能',
          description:
            '按需加载指定领域技能，获取该技能的使用指引并解锁其专用工具。同一会话内加载一次后即可持续使用，无需重复加载。',
          parameters: loadSkillSchema,
          execute: async (_toolCallId, params = {}) => {
            const skillId = typeof params.skill === 'string' ? params.skill.trim() : '';
            const skill = skillMap.get(skillId);
            if (!skill) {
              return {
                content: [
                  {
                    type: 'text',
                    text: `未找到技能「${skillId}」。可用技能：${skillIds.join('、')}。`,
                  },
                ],
                details: { ok: false, reason: 'unknown-skill', availableSkills: [...skillIds] },
              };
            }

            const alreadyLoaded = activeSkillIds.has(skill.id);
            activeSkillIds.add(skill.id);

            return {
              content: [{ type: 'text', text: formatSkillLoadedText(skill, alreadyLoaded) }],
              details: {
                ok: true,
                skillId: skill.id,
                skillName: skill.name,
                alreadyLoaded,
                unlockedTools: skill.tools.map((tool) => tool.name),
              },
            };
          },
        }
      : null;

  const getAllSkillTools = () => dedupeToolsByName(skills.flatMap((skill) => skill.tools));

  const getActiveSkillTools = () =>
    dedupeToolsByName(
      skills.filter((skill) => activeSkillIds.has(skill.id)).flatMap((skill) => skill.tools)
    );

  const getVisibleTools = (baseTools = []) => {
    if (!loadSkillTool) {
      return dedupeToolsByName(baseTools);
    }
    return dedupeToolsByName([...baseTools, loadSkillTool, ...getActiveSkillTools()]);
  };

  const getAllRegisteredTools = (baseTools = []) => {
    if (!loadSkillTool) {
      return dedupeToolsByName(baseTools);
    }
    return dedupeToolsByName([...baseTools, loadSkillTool, ...getAllSkillTools()]);
  };

  const isToolVisible = (baseTools = [], toolName = '') => {
    if (!toolName) {
      return false;
    }
    if (loadSkillTool && toolName === LOAD_SKILL_TOOL_NAME) {
      return true;
    }
    if (baseTools.some((tool) => tool?.name === toolName)) {
      return true;
    }
    const owner = toolOwnerMap.get(toolName);
    if (!owner) {
      return false;
    }
    return activeSkillIds.has(owner.id);
  };

  const buildCatalogPrompt = () => {
    if (skills.length === 0) {
      return '';
    }
    const lines = [
      '【可用技能（渐进式按需加载）】',
      ...skills.map((skill) => {
        const statusTag = activeSkillIds.has(skill.id) ? '已加载，可直接调用工具' : '按需加载';
        return `- \`${skill.id}\`（${skill.name}）[${statusTag}]：${skill.description}`;
      }),
      '- 使用策略：日常倾听与发散讨论无需加载任何技能；仅当明确需要某类领域能力时，先调用 `load_skill` 加载对应技能以获取详细规则和工具。同一会话内已加载的技能可直接调用工具，无需重复加载。',
    ];
    return lines.join('\n');
  };

  return {
    hasSkills: skills.length > 0,
    skills,
    loadSkillTool,
    getActiveSkillIds: () => Array.from(activeSkillIds),
    isSkillActive: (skillId) => activeSkillIds.has(skillId),
    activateSkill: (skillId) => {
      if (skillMap.has(skillId)) {
        activeSkillIds.add(skillId);
        return true;
      }
      return false;
    },
    findSkillByToolName: (toolName) => toolOwnerMap.get(toolName) || null,
    getVisibleTools,
    getAllRegisteredTools,
    isToolVisible,
    buildCatalogPrompt,
  };
}
