import { describe, it, expect } from 'vitest';
import { Type } from '@mariozechner/pi-ai';
import { LOAD_SKILL_TOOL_NAME, createSkillRuntime } from './skillRegistry.js';

const makeTool = (name) => ({
  name,
  label: name,
  description: `工具 ${name}`,
  parameters: Type.Object({}),
  execute: async () => ({ content: [{ type: 'text', text: name }], details: { ok: true } }),
});

describe('createSkillRuntime 渐进式披露', () => {
  it('初始仅暴露基础工具和 load_skill，按需加载后立即解锁目标技能工具且幂等', async () => {
    const baseTools = [makeTool('update_idea_triage')];
    const runtime = createSkillRuntime([
      {
        id: 'project',
        name: '项目管理',
        description: '查询和修改项目',
        guide: '先粗后细查询项目',
        tools: [makeTool('list_projects'), makeTool('create_project')],
      },
      {
        id: 'inspiration',
        name: '灵感碎片',
        description: '记录与整理碎片',
        guide: '先查询再整理',
        tools: [makeTool('list_inspiration_fragments')],
      },
    ]);

    expect(runtime.getVisibleTools(baseTools).map((t) => t.name)).toEqual([
      'update_idea_triage',
      LOAD_SKILL_TOOL_NAME,
    ]);
    expect(runtime.getAllRegisteredTools(baseTools).map((t) => t.name)).toEqual([
      'update_idea_triage',
      LOAD_SKILL_TOOL_NAME,
      'list_projects',
      'create_project',
      'list_inspiration_fragments',
    ]);
    expect(runtime.isToolVisible(baseTools, 'list_projects')).toBe(false);
    expect(runtime.buildCatalogPrompt()).toContain('`project`（项目管理）[按需加载]');
    expect(runtime.buildCatalogPrompt()).not.toContain('先粗后细查询项目');

    // 首次加载 project 技能
    const firstLoad = await runtime.loadSkillTool.execute('c1', { skill: 'project' });
    expect(firstLoad.details).toEqual({
      ok: true,
      skillId: 'project',
      skillName: '项目管理',
      alreadyLoaded: false,
      unlockedTools: ['list_projects', 'create_project'],
    });
    expect(firstLoad.content[0].text).toContain('先粗后细查询项目');
    expect(runtime.getVisibleTools(baseTools).map((t) => t.name)).toEqual([
      'update_idea_triage',
      LOAD_SKILL_TOOL_NAME,
      'list_projects',
      'create_project',
    ]);
    expect(runtime.isToolVisible(baseTools, 'list_projects')).toBe(true);
    expect(runtime.isToolVisible(baseTools, 'list_inspiration_fragments')).toBe(false);
    expect(runtime.buildCatalogPrompt()).toContain('`project`（项目管理）[已加载，可直接调用工具]');

    // 重复加载同一技能幂等
    const secondLoad = await runtime.loadSkillTool.execute('c2', { skill: 'project' });
    expect(secondLoad.details.alreadyLoaded).toBe(true);
    expect(secondLoad.content[0].text).toContain('此前已加载');
  });

  it('未知技能 ID 返回清晰报错，重复注册相同技能 ID 保留首个定义', async () => {
    const runtime = createSkillRuntime([
      { id: 'project', name: '自定义项目技能', description: '首个', guide: 'g1', tools: [makeTool('a')] },
      { id: 'project', name: '重复项目技能', description: '第二个', guide: 'g2', tools: [makeTool('b')] },
    ]);

    expect(runtime.skills).toHaveLength(1);
    expect(runtime.skills[0].name).toBe('自定义项目技能');

    const unknown = await runtime.loadSkillTool.execute('c3', { skill: 'nonexistent' });
    expect(unknown.details.ok).toBe(false);
    expect(unknown.content[0].text).toContain('未找到技能');
    expect(unknown.content[0].text).toContain('project');
  });
});
