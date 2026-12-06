import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { validateToolArguments } from '@mariozechner/pi-ai';
import { ideaTriageProfile } from './profiles/ideaTriageProfile.js';
import { createInitialIdeaTriageState } from './clientHelpers.js';

const createHarness = (userId = 4, context = {}) => {
  let state = createInitialIdeaTriageState();
  const deps = {
    userId,
    getState: () => state,
    updateState: (next) => {
      state = next;
      return state;
    },
    getContext: () => context,
  };
  const baseTools = ideaTriageProfile.buildTools(deps);
  const skills = ideaTriageProfile.buildSkills(deps);
  const tools = [...baseTools, ...skills.flatMap((skill) => skill.tools)];
  return {
    baseTools,
    skills,
    tools,
    findSkill: (id) => skills.find((skill) => skill.id === id),
    findTool: (name) => tools.find((t) => t.name === name),
    getState: () => state,
  };
};

const jsonOnce = (payload, { ok = true, status = 200 } = {}) =>
  vi.fn().mockResolvedValue({ ok, status, json: async () => payload });

const rustProjectPlan = {
  successMetrics: ['通过 REST API 集成测试'],
  phases: [
    {
      title: '跑通最小服务',
      description: '搭建 Axum 服务',
      deliverable: '可启动的服务与健康检查',
      estimatedHours: 4,
    },
    {
      title: '实现业务接口',
      description: '补齐 REST 端点与测试',
      deliverable: '通过集成测试的 REST API',
      estimatedHours: 20,
    },
  ],
  firstPhaseTasks: [
    { title: '实现健康检查', description: '启动后返回 HTTP 200', estimatedHours: 4 },
  ],
};

describe('灵感助手工具', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('仅常驻核心基础工具，领域工具按 project / schedule / inspiration 技能包分组', () => {
    const { baseTools, skills, findSkill } = createHarness();
    expect(baseTools.map((t) => t.name)).toEqual([
      'update_idea_triage',
      'get_current_time',
    ]);
    expect(skills.map((s) => s.id)).toEqual(['project', 'schedule', 'inspiration']);

    const projectSkill = findSkill('project');
    expect(projectSkill.tools.map((t) => t.name)).toEqual([
      'list_projects',
      'get_project_detail',
      'list_project_tasks',
      'create_project',
      'update_project',
      'delete_project',
    ]);
    for (const tool of projectSkill.tools.slice(0, 3)) {
      expect(tool.description).toContain('只读');
    }
    for (const tool of projectSkill.tools.slice(3)) {
      expect(tool.description).toContain('写入');
    }

    const scheduleSkill = findSkill('schedule');
    expect(scheduleSkill.tools.map((t) => t.name)).toEqual([
      'get_schedule_overview',
      'get_day_schedule',
    ]);
    for (const tool of scheduleSkill.tools) {
      expect(tool.description).toContain('只读');
    }

    const inspirationSkill = findSkill('inspiration');
    expect(inspirationSkill.tools.map((t) => t.name)).toEqual([
      'create_inspiration_fragment',
      'list_inspiration_fragments',
      'organize_inspiration_fragment',
    ]);
  });

  it('list_projects 返回概览并带上过滤参数', async () => {
    global.fetch = jsonOnce({
      projects: [{ id: 7, name: '知识库迁移', status: '进行中', progress: 40 }],
      total: 1,
      has_more: false,
    });

    const { findTool } = createHarness();
    const result = await findTool('list_projects').execute('c1', { status: 'in_progress' });

    const url = global.fetch.mock.calls[0][0];
    expect(url).toContain('/assistant/projects?');
    expect(url).toContain('status=in_progress');
    expect(result.content[0].text).toContain('知识库迁移');
    expect(result.details.ok).toBe(true);
  });

  it('get_project_detail 会先校验 projectId，非法时不打请求', async () => {
    global.fetch = vi.fn();

    const { findTool } = createHarness();
    const result = await findTool('get_project_detail').execute('c2', { projectId: 'abc' });
    expect(global.fetch).not.toHaveBeenCalled();
    expect(result.details.ok).toBe(false);
    expect(result.content[0].text).toContain('list_projects');
  });

  it('get_project_detail 正常返回带阶段与待办', async () => {
    global.fetch = jsonOnce({
      id: 7,
      name: '知识库迁移',
      status: '进行中',
      priority: 'high',
      project_type: 'personal',
      total_tasks: 10,
      completed_tasks: 4,
      pending_tasks: 6,
      progress: 40,
      current_phase: '资料归整',
      pending_task_titles: ['导出旧笔记'],
    });

    const { findTool } = createHarness();
    const result = await findTool('get_project_detail').execute('c3', { projectId: 7 });
    expect(global.fetch.mock.calls[0][0]).toContain('/assistant/projects/7?');
    expect(result.content[0].text).toContain('资料归整');
  });

  it('list_project_tasks 默认只看未完成任务', async () => {
    global.fetch = jsonOnce({
      project_id: 7,
      project_name: '知识库迁移',
      tasks: [{ id: 11, title: '导出旧笔记', status: 'pending' }],
      total: 1,
    });

    const { findTool } = createHarness();
    const result = await findTool('list_project_tasks').execute('c4', { projectId: 7 });
    const url = global.fetch.mock.calls[0][0];
    expect(url).toContain('/assistant/projects/7/tasks');
    expect(url).toContain('only_pending=true');
    expect(result.content[0].text).toContain('导出旧笔记');
  });

  it('get_schedule_overview 默认看 7 天并给出负载', async () => {
    global.fetch = jsonOnce({
      start_date: '2026-05-01',
      days: 7,
      total_events: 2,
      busiest_date: '2026-05-02',
      daily: [
        { date: '2026-05-02', event_count: 2, busy_hours: 3, titles: ['周会'] },
        { date: '2026-05-03', event_count: 0, busy_hours: 0, titles: [] },
      ],
    });

    const { findTool } = createHarness();
    const result = await findTool('get_schedule_overview').execute('c5', {});
    expect(global.fetch.mock.calls[0][0]).toContain('days=7');
    expect(result.content[0].text).toContain('未来 7 天');
    expect(result.content[0].text).toContain('空闲');
  });

  it('get_day_schedule 只查单天，时间只留时分', async () => {
    global.fetch = jsonOnce({
      date: '2026-05-02',
      busy_hours: 1,
      total: 1,
      events: [
        {
          title: '牙医预约',
          start_time: '2026-05-02T15:00:00',
          end_time: '2026-05-02T16:00:00',
          status: '待进行',
        },
      ],
    });

    const { findTool } = createHarness();
    const result = await findTool('get_day_schedule').execute('c6', { date: '2026-05-02' });
    expect(global.fetch.mock.calls[0][0]).toContain('date=2026-05-02');
    expect(result.content[0].text).toContain('15:00-16:00');
    expect(result.content[0].text).not.toContain('T15:00:00');
  });

  it('create_project 一次保存项目、成功指标、阶段和首阶段任务', async () => {
    global.fetch = jsonOnce({
      id: 42,
      name: 'Rust 后端实战',
      status: 'in_progress',
      priority: 'high',
      type: 'learning',
      end_date: '2026-12-20',
      phases: [{ id: 1 }, { id: 2 }],
      total_tasks: 1,
    });

    const { findTool, getState } = createHarness(9);
    const tool = findTool('create_project');
    const args = validateToolArguments(tool, {
      name: tool.name,
      arguments: {
        ...rustProjectPlan,
        name: 'Rust 后端实战',
        description: '用 Axum 实现 REST 服务',
        projectType: 'learning',
        priority: 'high',
        startDate: '2026-12-01',
        endDate: '2026-12-20',
      },
    });
    const result = await tool.execute('w1', args);

    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toMatch(/\/projects\/$/);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({
      user_id: 9,
      name: 'Rust 后端实战',
      description: '用 Axum 实现 REST 服务',
      type: 'learning',
      priority: 'high',
      start_date: '2026-12-01',
      end_date: '2026-12-20',
      total_estimated_hours: 24,
      success_metrics: ['通过 REST API 集成测试'],
      phases: [
        {
          title: '跑通最小服务',
          description: '搭建 Axum 服务',
          deliverable: '可启动的服务与健康检查',
          estimated_hours: 4,
          order: 1,
          is_expanded: true,
        },
        {
          title: '实现业务接口',
          description: '补齐 REST 端点与测试',
          deliverable: '通过集成测试的 REST API',
          estimated_hours: 20,
          order: 2,
          is_expanded: false,
        },
      ],
      tasks: [
        {
          title: '实现健康检查',
          description: '启动后返回 HTTP 200',
          estimated_hours: 4,
          order: 1,
          phase_order: 1,
        },
      ],
    });
    expect(result.details).toMatchObject({ ok: true, action: 'create', projectId: 42 });
    expect(result.content[0].text).toContain('#42 Rust 后端实战');
    expect(result.content[0].text).toContain('阶段：2｜任务：1');
    expect(getState().projectMutationVersion).toBe(1);
    expect(getState().lastProjectMutation).toMatchObject({
      action: 'create',
      projectId: 42,
      projectName: 'Rust 后端实战',
    });
  });

  it('create_project 创建成功后会自动清理候选项目清单中的对应项目，保留其余候选与待办', async () => {
    const { findTool, getState } = createHarness(9);
    await findTool('update_idea_triage').execute('t0', {
      summary: '拆出两个候选项目与一条待办',
      candidateProjects: [
        { id: 'p1', title: 'Rust 后端实战入门', goal: '3周写完 REST API' },
        { id: 'p2', title: '个人知识库迁移', goal: '整理所有笔记' },
      ],
      looseTodos: [{ id: 'td1', title: '报销差旅发票', estimatedMinutes: 30 }],
      readyToConverge: true,
    });
    expect(getState().candidateProjects).toHaveLength(2);

    global.fetch = jsonOnce({
      id: 42,
      name: 'Rust 后端实战',
      status: 'in_progress',
      priority: 'high',
      type: 'learning',
    });

    await findTool('create_project').execute('w-prune', {
      ...rustProjectPlan,
      name: 'Rust 后端实战',
      description: '3周写完 REST API',
    });

    expect(getState().candidateProjects).toHaveLength(1);
    expect(getState().candidateProjects[0].title).toBe('个人知识库迁移');
    expect(getState().looseTodos).toHaveLength(1);
  });

  it('create_project 拒绝只有描述的项目，保留会话状态', async () => {
    global.fetch = vi.fn();
    const { findTool, getState } = createHarness();
    const tool = findTool('create_project');
    const args = { name: '测试项目', description: '七天计划' };

    expect(() => validateToolArguments(tool, { name: tool.name, arguments: args })).toThrow(
      'firstPhaseTasks'
    );
    const result = await tool.execute('incomplete', args);
    expect(result.details).toMatchObject({ ok: false, status: 400 });
    expect(global.fetch).not.toHaveBeenCalled();
    expect(getState().projectMutationVersion).toBe(0);
  });

  it('create_project 会校验日期与枚举，非法时不打请求', async () => {
    global.fetch = vi.fn();
    const { findTool } = createHarness();

    const badDate = await findTool('create_project').execute('w2', {
      name: '测试项目',
      startDate: '2026-12-20',
      endDate: '2026-12-10',
    });
    expect(global.fetch).not.toHaveBeenCalled();
    expect(badDate.details.ok).toBe(false);
    expect(badDate.content[0].text).toContain('晚于开始日期');

    const badPriority = await findTool('create_project').execute('w3', {
      name: '测试项目',
      priority: 'super_high',
    });
    expect(global.fetch).not.toHaveBeenCalled();
    expect(badPriority.details.ok).toBe(false);
    expect(badPriority.content[0].text).toContain('优先级');
  });

  it('update_project 部分更新项目并同步状态版本号', async () => {
    global.fetch = jsonOnce({
      id: 7,
      name: '知识库整理 2.0',
      status: 'completed',
      priority: 'medium',
      type: 'personal',
    });

    const { findTool, getState } = createHarness();
    const result = await findTool('update_project').execute('w4', {
      projectId: 7,
      name: '知识库整理 2.0',
      status: 'completed',
    });

    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toMatch(/\/projects\/7$/);
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body)).toEqual({
      name: '知识库整理 2.0',
      status: 'completed',
    });
    expect(result.details).toMatchObject({ ok: true, action: 'update', projectId: 7 });
    expect(getState().projectMutationVersion).toBe(1);
    expect(getState().lastProjectMutation).toMatchObject({
      action: 'update',
      projectId: 7,
      projectName: '知识库整理 2.0',
    });
  });

  it('update_project 未提供更新字段时拒绝请求', async () => {
    global.fetch = vi.fn();
    const { findTool } = createHarness();

    const result = await findTool('update_project').execute('w5', { projectId: 7 });
    expect(global.fetch).not.toHaveBeenCalled();
    expect(result.details.ok).toBe(false);
    expect(result.content[0].text).toContain('至少提供一个');
  });

  it('delete_project 必须传入 confirm: true 才会真正调用删除接口', async () => {
    global.fetch = vi.fn();
    const { findTool, getState } = createHarness();

    const unconfirmed = await findTool('delete_project').execute('w6', {
      projectId: 7,
      confirm: false,
    });
    expect(global.fetch).not.toHaveBeenCalled();
    expect(unconfirmed.details).toMatchObject({ ok: false, reason: 'confirmation-required' });
    expect(getState().projectMutationVersion).toBe(0);

    global.fetch = jsonOnce({ message: '项目已删除' });
    const confirmed = await findTool('delete_project').execute('w7', {
      projectId: 7,
      confirm: true,
    });
    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toMatch(/\/projects\/7$/);
    expect(init.method).toBe('DELETE');
    expect(confirmed.details).toMatchObject({ ok: true, action: 'delete', projectId: 7 });
    expect(getState().projectMutationVersion).toBe(1);
    expect(getState().lastProjectMutation).toMatchObject({ action: 'delete', projectId: 7 });
  });

  it('后端返回 404 或挂掉时所有读写工具均返回可读提示而不是抛错', async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error('down'));
    const { findTool } = createHarness();

    for (const [name, args] of [
      ['list_projects', {}],
      ['get_project_detail', { projectId: 7 }],
      ['list_project_tasks', { projectId: 7 }],
      ['get_schedule_overview', {}],
      ['get_day_schedule', {}],
      ['create_project', { ...rustProjectPlan, name: '测试', description: '验证服务不可用' }],
      ['update_project', { projectId: 7, name: '新名' }],
      ['delete_project', { projectId: 7, confirm: true }],
    ]) {
      const result = await findTool(name).execute('cx', args);
      expect(result.details.ok).toBe(false);
      expect(result.content[0].text).toContain('失败');
    }

    global.fetch = jsonOnce({ detail: '项目未找到' }, { ok: false, status: 404 });
    const notFound = await findTool('delete_project').execute('c404', {
      projectId: 999,
      confirm: true,
    });
    expect(notFound.details).toMatchObject({ ok: false, status: 404 });
    expect(notFound.content[0].text).toContain('项目未找到');
  });

  it('工具参数越大被钳制在合理上限内', async () => {
    global.fetch = jsonOnce({ projects: [], total: 0, daily: [] });
    const { findTool } = createHarness();
    await findTool('list_projects').execute('c7', { limit: 999 });
    await findTool('get_schedule_overview').execute('c8', { days: 999 });

    const urls = global.fetch.mock.calls.map(([u]) => u);
    expect(urls[0]).toContain('limit=12');
    expect(urls[1]).toContain('days=14');
  });

  it('基础系统提示词保持精简，详细工具规则下沉至各技能指引渐进式披露', () => {
    const { findSkill } = createHarness();
    const prompt = ideaTriageProfile.buildSystemPrompt({}, createInitialIdeaTriageState());
    expect(prompt).toContain('update_idea_triage');
    expect(prompt).toContain('get_current_time');
    expect(prompt).toContain('load_skill');
    expect(prompt).toContain('mermaid');
    // 领域工具细节不直接塞进基础系统提示词，避免首轮上下文膨胀
    for (const name of ['create_project', 'delete_project', 'get_day_schedule', 'organize_inspiration_fragment']) {
      expect(prompt).not.toContain(name);
    }

    const projectGuide = findSkill('project').guide;
    for (const name of ['list_projects', 'get_project_detail', 'list_project_tasks', 'create_project', 'update_project', 'delete_project']) {
      expect(projectGuide).toContain(name);
    }
    expect(projectGuide).toContain('先粗后细');
    expect(projectGuide).toContain('confirm: true');
    expect(projectGuide).toContain('不要反复重试');

    const scheduleGuide = findSkill('schedule').guide;
    expect(scheduleGuide).toContain('get_schedule_overview');
    expect(scheduleGuide).toContain('get_day_schedule');

    const inspirationGuide = findSkill('inspiration').guide;
    expect(inspirationGuide).toContain('create_inspiration_fragment');
    expect(inspirationGuide).toContain('list_inspiration_fragments');
    expect(inspirationGuide).toContain('organize_inspiration_fragment');
  });

  it('时间工具按会话时区查询，跨日后返回新日期', async () => {
    global.fetch = vi.fn();
    const context = { timeZone: 'Asia/Shanghai' };
    const { findTool } = createHarness(4, context);
    const tool = findTool('get_current_time');
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-11-30T15:55:00Z'));
      const prompt = ideaTriageProfile.buildSystemPrompt(context);
      expect((await tool.execute()).details).toEqual({
        ok: true,
        date: '2026-11-30',
        time: '23:55:00',
        timeZone: 'Asia/Shanghai',
      });

      vi.setSystemTime(new Date('2026-11-30T16:05:00Z'));
      const result = await tool.execute();
      expect(result.details).toMatchObject({ date: '2026-12-01', time: '00:05:00' });
      expect(result.content[0].text).toContain('2026-12-01 00:05:00');
      expect(ideaTriageProfile.buildSystemPrompt(context)).toBe(prompt);
      expect(global.fetch).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
