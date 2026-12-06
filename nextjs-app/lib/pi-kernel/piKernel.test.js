import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AssistantMessageEventStream,
  fauxAssistantMessage,
  fauxText,
  fauxToolCall,
} from '@mariozechner/pi-ai';
import {
  MAX_ADDITIONAL_CONTEXT_CHARS,
  compileIdeaDraftToGoalForm,
  compilePlanBriefToRequestFields,
  createInitialIdeaTriageState,
  createInitialPlanClarifierState,
} from './clientHelpers.js';
import {
  buildPiModelFromConfig,
  normalizeBaseUrl,
  resolveActiveModelConfig,
} from './configResolver.js';
import {
  abortPiSession,
  cleanupExpiredSessions,
  createPiSession,
  deletePiSession,
  getPiSessionSnapshot,
  listProfiles,
  runPiSessionTurn,
} from './index.js';

function createStreamFromFactory(factory) {
  return (model, context, options) => {
    const stream = new AssistantMessageEventStream();
    (async () => {
      await factory(stream, model, context, options);
    })();
    return stream;
  };
}

function pushTextMessage(stream, text, stopReason = 'stop') {
  const msg = fauxAssistantMessage([fauxText(text)], { stopReason });
  stream.push({ type: 'start', partial: { ...msg, content: [{ type: 'text', text: '' }] } });
  stream.push({ type: 'text_start', contentIndex: 0, partial: msg });
  stream.push({ type: 'text_delta', contentIndex: 0, delta: text, partial: msg });
  stream.push({ type: 'text_end', contentIndex: 0, content: text, partial: msg });
  stream.push({ type: 'done', reason: stopReason, message: msg });
}

function pushToolCallMessage(stream, toolName, args, callId = 'tc_1') {
  const toolCall = fauxToolCall(toolName, args, { id: callId });
  const msg = fauxAssistantMessage([toolCall], { stopReason: 'toolUse' });
  stream.push({ type: 'start', partial: msg });
  stream.push({ type: 'toolcall_start', contentIndex: 0, partial: msg });
  stream.push({ type: 'toolcall_end', contentIndex: 0, toolCall, partial: msg });
  stream.push({ type: 'done', reason: 'toolUse', message: msg });
}

describe('lib/pi-kernel', () => {
  const createdSessionIds = [];

  afterEach(() => {
    while (createdSessionIds.length > 0) {
      deletePiSession(createdSessionIds.pop());
    }
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('clientHelpers', () => {
    it('creates expected initial plan clarifier state', () => {
      expect(createInitialPlanClarifierState()).toEqual({
        clarifiedSummary: '',
        currentLevel: null,
        preferredLearningStyle: null,
        constraints: [],
        deliverables: [],
        openQuestions: [],
        proposedOutline: [],
        readyForApproval: false,
        turnCount: 0,
      });
    });

    it('returns null fields when brief and messages are empty', () => {
      expect(compilePlanBriefToRequestFields(createInitialPlanClarifierState(), [])).toEqual({
        additional_context: null,
        current_level: null,
        preferred_learning_style: null,
      });
    });

    it('compiles structured brief and concise user notes without bloating context', () => {
      const state = {
        clarifiedSummary: '8周内完成全栈个人博客项目并部署上线',
        currentLevel: '熟悉 React 基础，刚接触 FastAPI',
        preferredLearningStyle: '实战项目驱动，每晚1.5小时小步推进',
        constraints: ['仅工作日晚上可用', '必须使用 SQLite'],
        deliverables: ['可访问线上Demo', 'README 部署文档'],
        proposedOutline: ['第1-2周：后端API骨架', '第3-6周：前端页面与联调', '第7-8周：测试与部署'],
        openQuestions: ['是否还需要评论模块？'],
        readyForApproval: true,
        turnCount: 2,
      };
      const messages = [
        { role: 'user', content: '请先了解我的当前情况和目标约束，开始第一轮需求澄清提问。' },
        { role: 'assistant', content: '了解，请问你目前技术栈基础如何？' },
        { role: 'user', content: '我想做个博客项目' },
        { role: 'assistant', content: [{ type: 'text', text: '了解，还有什么交付期望？' }] },
        { role: 'user', content: '熟悉 React，后端刚起步，希望文章支持 Markdown。' },
      ];

      const compiled = compilePlanBriefToRequestFields(state, messages);
      expect(compiled.current_level).toBe('熟悉 React 基础，刚接触 FastAPI');
      expect(compiled.preferred_learning_style).toBe('实战项目驱动，每晚1.5小时小步推进');
      expect(compiled.additional_context).toContain('8周内完成全栈个人博客项目并部署上线');
      expect(compiled.additional_context).toContain('仅工作日晚上可用');
      expect(compiled.additional_context).toContain('可访问线上Demo');
      expect(compiled.additional_context).toContain('1. 第1-2周：后端API骨架');
      expect(compiled.additional_context).toContain('我想做个博客项目');
      expect(compiled.additional_context).toContain('熟悉 React，后端刚起步');
      expect(compiled.additional_context).not.toContain('是否还需要评论模块');
      expect(compiled.additional_context).not.toContain('了解，请问你目前技术栈基础如何');
      expect(compiled.additional_context).not.toContain('请先了解我的当前情况和目标约束');
    });

    it('creates expected initial idea triage state', () => {
      expect(createInitialIdeaTriageState()).toEqual({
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
      });
    });

    it('compiles idea draft with defaults and goal/title fallback', () => {
      const baseDate = new Date(2025, 0, 1);
      expect(compileIdeaDraftToGoalForm({}, baseDate)).toEqual({
        goal: '',
        endDate: '2025-01-15',
        priority: 'medium',
        projectType: 'personal',
        availableHoursPerDay: 1.5,
        additionalContext: null,
      });

      const fromTitle = compileIdeaDraftToGoalForm({ title: '搭建家庭 NAS' }, baseDate);
      expect(fromTitle.goal).toBe('搭建家庭 NAS');

      const invalidDraft = compileIdeaDraftToGoalForm(
        { goal: '写一本小说', projectType: 'unknown', priority: 'ASAP' },
        baseDate
      );
      expect(invalidDraft.projectType).toBe('personal');
      expect(invalidDraft.priority).toBe('medium');
    });

    it('clamps and steps idea draft numeric fields into safe ranges', () => {
      const baseDate = new Date(2025, 0, 1);

      const minDraft = compileIdeaDraftToGoalForm(
        { suggestedDays: 0, availableHoursPerDay: 0.1 },
        baseDate
      );
      expect(minDraft.endDate).toBe('2025-01-02');
      expect(minDraft.availableHoursPerDay).toBe(0.5);

      const maxDraft = compileIdeaDraftToGoalForm(
        { suggestedDays: 9999, availableHoursPerDay: 100 },
        baseDate
      );
      expect(maxDraft.endDate).toBe('2025-06-30');
      expect(maxDraft.availableHoursPerDay).toBe(8);

      const steppedDraft = compileIdeaDraftToGoalForm(
        { suggestedDays: 7.4, availableHoursPerDay: 1.6, projectType: 'Learning', priority: 'HIGH' },
        baseDate
      );
      expect(steppedDraft.endDate).toBe('2025-01-08');
      expect(steppedDraft.availableHoursPerDay).toBe(1.5);
      expect(steppedDraft.projectType).toBe('learning');
      expect(steppedDraft.priority).toBe('high');

      const halfStepDraft = compileIdeaDraftToGoalForm({ availableHoursPerDay: 2.13 }, baseDate);
      expect(halfStepDraft.availableHoursPerDay).toBe(2.25);
    });

    it('summarizes description and rationale into truncated additionalContext', () => {
      const compiled = compileIdeaDraftToGoalForm({
        goal: '做一个开源天气插件',
        description: '超长描述'.repeat(300),
        rationale: '可以沉淀组件库并帮助社区',
      });
      expect(compiled.additionalContext).toContain('【项目描述】');
      expect(compiled.additionalContext).toContain('【推荐理由】');
      expect(compiled.additionalContext).toContain('可以沉淀组件库并帮助社区');
      expect(compiled.additionalContext.length).toBeLessThanOrEqual(MAX_ADDITIONAL_CONTEXT_CHARS);
    });

    it('caps oversized conversation history within MAX_ADDITIONAL_CONTEXT_CHARS', () => {
      const state = {
        ...createInitialPlanClarifierState(),
        clarifiedSummary: '长文本摘要'.repeat(120),
        constraints: ['约束1', '约束2'],
      };
      const messages = Array.from({ length: 10 }, (_, idx) => ({
        role: idx % 2 === 0 ? 'user' : 'assistant',
        content: `第${idx}轮详情：${'超长内容说明'.repeat(120)}`,
      }));

      const compiled = compilePlanBriefToRequestFields(state, messages);
      expect(compiled.additional_context.length).toBeLessThanOrEqual(MAX_ADDITIONAL_CONTEXT_CHARS);
    });
  });

  describe('configResolver', () => {
    it('normalizes base URLs by stripping trailing slash and /chat/completions', () => {
      expect(normalizeBaseUrl('https://relay.example.com/v1/chat/completions/', 'custom')).toBe(
        'https://relay.example.com/v1'
      );
      expect(normalizeBaseUrl('https://api.openai.com/v1/', 'openai')).toBe(
        'https://api.openai.com/v1'
      );
      expect(normalizeBaseUrl('', 'anthropic')).toBe('https://api.anthropic.com');
    });

    it('resolves active backend config into pi-ai Model without leaking api_key onto model', async () => {
      const secretKey = 'sk-super-secret-do-not-leak';
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          provider: 'custom',
          model_name: 'deepseek-chat',
          api_key: secretKey,
          api_base_url: 'https://api.deepseek.com/v1/chat/completions/',
          max_tokens: 4096,
          temperature: 0.5,
          timeout: 45,
        }),
      });

      const resolved = await resolveActiveModelConfig(3, { fetchImpl: fetchMock });
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringMatching(/\/ai-config\/user\/3\/active$/),
        expect.objectContaining({ method: 'GET' })
      );
      expect(resolved.apiKey).toBe(secretKey);
      expect(resolved.model.api).toBe('openai-completions');
      expect(resolved.model.baseUrl).toBe('https://api.deepseek.com/v1');
      expect(resolved.model.id).toBe('deepseek-chat');
      expect(JSON.stringify(resolved.model)).not.toContain(secretKey);

      const anthropicModel = buildPiModelFromConfig({
        provider: 'anthropic',
        model_name: 'claude-3-7-sonnet',
        api_base_url: 'https://api.anthropic.com/',
      });
      expect(anthropicModel.api).toBe('anthropic-messages');
      expect(anthropicModel.baseUrl).toBe('https://api.anthropic.com');
    });

    it('throws safe error when backend returns 404', async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
      });
      await expect(resolveActiveModelConfig(1, { fetchImpl: fetchMock })).rejects.toThrow(
        /未找到激活的 AI 配置/
      );
    });
  });

  describe('profileRegistry', () => {
    it('lists public metadata for plan-clarifier, desktop-pet and idea-triage profiles', () => {
      const profiles = listProfiles();
      const ids = profiles.map((p) => p.id);
      expect(ids).toContain('plan-clarifier');
      expect(ids).toContain('desktop-pet');
      expect(ids).toContain('idea-triage');
      profiles.forEach((profile) => {
        expect(profile).not.toHaveProperty('buildTools');
        expect(profile).not.toHaveProperty('buildSystemPrompt');
      });
    });
  });

  describe('sessionManager', () => {
    const fakeSecret = 'sk-secret-runtime-only';
    const fakeResolver = async () => ({
      model: buildPiModelFromConfig({
        provider: 'custom',
        model_name: 'mock-model',
        api_base_url: 'https://mock.local/v1/chat/completions',
      }),
      apiKey: fakeSecret,
      temperature: 0.4,
      maxTokens: 2048,
    });

    it('executes update_plan_brief tool and never leaks apiKey into snapshot', async () => {
      let callCount = 0;
      const streamFn = createStreamFromFactory(async (stream) => {
        callCount += 1;
        if (callCount === 1) {
          pushToolCallMessage(stream, 'update_plan_brief', {
            clarifiedSummary: '准备3个月内通过高级前端面试',
            currentLevel: '3年React经验',
            preferredLearningStyle: '刷题与源码拆解结合',
            constraints: ['每天2小时'],
            deliverables: ['手写题库笔记', '2个系统设计复盘'],
            proposedOutline: ['阶段1：JS与浏览器原理', '阶段2：框架源码与性能优化', '阶段3：模拟面试'],
            readyForApproval: true,
          });
          return;
        }
        pushTextMessage(
          stream,
          '我已经为你整理好了核心要点和大纲预览，请确认是否批准生成完整计划。'
        );
      });

      const initialSnapshot = await createPiSession({
        profileId: 'plan-clarifier',
        userId: 1,
        context: { goal: '通过高级前端面试', availableHoursPerDay: 2 },
        resolveModelConfig: fakeResolver,
        streamFn,
      });
      createdSessionIds.push(initialSnapshot.sessionId);

      expect(Object.keys(initialSnapshot).sort()).toEqual(
        [
          'sessionId',
          'profileId',
          'userId',
          'status',
          'messages',
          'profileState',
          'activeSkills',
          'createdAt',
          'updatedAt',
        ].sort()
      );
      expect(JSON.stringify(initialSnapshot)).not.toContain(fakeSecret);

      const events = [];
      const finalSnapshot = await runPiSessionTurn({
        sessionId: initialSnapshot.sessionId,
        message: '我有3年React经验，每天晚上2小时，想系统准备高级前端面试。',
        onEvent: (evt) => events.push(evt),
      });

      expect(events.map((e) => e.type)).toEqual(
        expect.arrayContaining(['session', 'tool_start', 'state_update', 'tool_end', 'text_delta', 'done'])
      );
      expect(finalSnapshot.status).toBe('idle');
      expect(finalSnapshot.profileState.readyForApproval).toBe(true);
      expect(finalSnapshot.profileState.turnCount).toBe(1);
      expect(finalSnapshot.profileState.currentLevel).toBe('3年React经验');
      expect(finalSnapshot.profileState.proposedOutline).toHaveLength(3);
      expect(JSON.stringify(finalSnapshot)).not.toContain(fakeSecret);
      expect(JSON.stringify(events)).not.toContain(fakeSecret);
    });

    it('supports non-tool-calling OpenAI compatible fallback across turns', async () => {
      const streamFn = createStreamFromFactory(async (stream, _model, context) => {
        const userTurns = context.messages.filter((m) => m.role === 'user').length;
        if (userTurns === 1) {
          pushTextMessage(stream, '请问你目前的基础如何？每天能投入多少时间？');
          return;
        }
        pushTextMessage(stream, '收到，信息已基本完整，这是规划大纲预览，是否批准生成？');
      });

      const snapshot0 = await createPiSession({
        profileId: 'plan-clarifier',
        userId: 2,
        resolveModelConfig: fakeResolver,
        streamFn,
      });
      createdSessionIds.push(snapshot0.sessionId);

      const snap1 = await runPiSessionTurn({
        sessionId: snapshot0.sessionId,
        message: '我想学 Rust 后端开发',
      });
      expect(snap1.profileState.turnCount).toBe(1);
      expect(snap1.profileState.readyForApproval).toBe(false);

      const snap2 = await runPiSessionTurn({
        sessionId: snapshot0.sessionId,
        message: '熟悉 Go，每天晚上 2 小时，希望做一个 Web 服务交付物',
      });
      expect(snap2.profileState.turnCount).toBe(2);
      expect(snap2.profileState.readyForApproval).toBe(true);
      expect(snap2.profileState.clarifiedSummary).toBeTruthy();
    });

    it('isolates desktop-pet profile state and tools from plan-clarifier', async () => {
      let callCount = 0;
      const streamFn = createStreamFromFactory(async (stream) => {
        callCount += 1;
        if (callCount === 1) {
          pushToolCallMessage(stream, 'set_pet_mood', {
            mood: 'focused',
            note: '陪用户一起推进任务',
          });
          return;
        }
        pushTextMessage(stream, '收到，我切到专注陪伴模式啦。');
      });

      const petSession = await createPiSession({
        profileId: 'desktop-pet',
        userId: 1,
        context: { petName: '小墨' },
        resolveModelConfig: fakeResolver,
        streamFn,
      });
      createdSessionIds.push(petSession.sessionId);

      expect(petSession.profileState.mood).toBe('calm');

      const afterTurn = await runPiSessionTurn({
        sessionId: petSession.sessionId,
        message: '我要开始写代码啦',
      });

      expect(afterTurn.profileId).toBe('desktop-pet');
      expect(afterTurn.profileState.mood).toBe('focused');
      expect(afterTurn.profileState.interactionCount).toBe(1);
      expect(afterTurn.profileState.note).toBe('陪用户一起推进任务');
    });

    it.each(['idea-triage', 'plan-clarifier', 'desktop-pet'])(
      '%s progressively loads inspiration skill before querying and organizing fragments',
      async (profileId) => {
        const original = '把读书时想到的问题收进同一个笔记库';
        const requests = [];
        vi.stubGlobal('fetch', vi.fn(async (url, options) => {
          if (!String(url).includes('/inspirations')) return { ok: false };
          requests.push({ url, options });
          const data = options.method === 'GET'
            ? { items: [{ id: 12, content: original, tags: [] }], next_offset: null }
            : { id: 12, summary: '建立读书问题库', tags: ['笔记'] };
          return { ok: true, json: async () => data };
        }));
        const contexts = [];
        const streamFn = createStreamFromFactory(async (stream, _model, context) => {
          contexts.push({
            systemPrompt: context.systemPrompt,
            messages: structuredClone(context.messages),
            tools: context.tools.map((tool) => tool.name),
          });
          if (contexts.length === 1) {
            pushToolCallMessage(stream, 'load_skill', { skill: 'inspiration' }, 'load-inspiration');
          } else if (contexts.length === 2) {
            pushToolCallMessage(stream, 'list_inspiration_fragments', {}, 'list');
          } else if (contexts.length === 3) {
            pushToolCallMessage(stream, 'organize_inspiration_fragment', {
              fragment_id: 12, summary: '建立读书问题库', tags: ['笔记'],
            }, 'organize');
          } else {
            pushTextMessage(stream, '已整理。');
          }
        });

        const session = await createPiSession({
          profileId, userId: 7, resolveModelConfig: fakeResolver, streamFn,
        });
        createdSessionIds.push(session.sessionId);
        expect(requests).toHaveLength(0);
        const output = await runPiSessionTurn({ sessionId: session.sessionId, message: '整理我的待处理灵感' });

        // 首轮仅暴露基础工具 + load_skill，不暴露灵感工具
        expect(contexts[0].tools).toContain('load_skill');
        expect(contexts[0].tools).not.toContain('list_inspiration_fragments');
        expect(contexts[0].tools).not.toContain('organize_inspiration_fragment');
        expect(contexts[0].systemPrompt).toContain('`inspiration`（灵感碎片）[按需加载]');

        // 调用 load_skill 后，当轮下一跳立即解锁灵感技能的 3 个工具
        expect(contexts[1].tools).toEqual(expect.arrayContaining([
          'create_inspiration_fragment', 'list_inspiration_fragments', 'organize_inspiration_fragment',
        ]));
        expect(JSON.stringify(contexts[0])).not.toContain(original);
        expect(contexts[2].systemPrompt).not.toContain(original);
        const listResult = contexts[2].messages.filter((message) => message.role === 'toolResult').at(-1);
        expect(JSON.stringify(listResult)).toContain(original);
        expect(requests.map(({ options }) => options.method)).toEqual(['GET', 'PATCH']);
        expect(requests.map(({ options }) => options.headers['X-User-Id'])).toEqual(['7', '7']);
        expect(JSON.parse(requests[1].options.body)).toEqual({ summary: '建立读书问题库', tags: ['笔记'] });
        expect(output.activeSkills).toContain('inspiration');
        expect(output.messages.at(-1).content).toBe('已整理。');
      }
    );

    it.each([true, false])('reports inspiration capture based on the saved record (%s)', async (saved) => {
      const content = '整理采访时想到的问题\n留一栏记录后续线索';
      const requests = [];
      vi.stubGlobal('fetch', vi.fn(async (url, options) => {
        if (!String(url).endsWith('/inspirations')) return { ok: false };
        requests.push(options);
        return { ok: true, json: async () => (saved ? { id: 24, content } : {}) };
      }));
      let captureToolResult;
      let round = 0;
      const streamFn = createStreamFromFactory(async (stream, _model, context) => {
        round += 1;
        if (round === 1) {
          pushToolCallMessage(stream, 'load_skill', { skill: 'inspiration' }, 'load-inspiration');
          return;
        }
        if (round === 2) {
          pushToolCallMessage(stream, 'create_inspiration_fragment', { content }, 'capture');
          return;
        }
        captureToolResult = context.messages
          .filter((message) => message.role === 'toolResult')
          .at(-1);
        pushTextMessage(stream, captureToolResult.details.ok ? '已存到灵感碎片。' : '还无法确认保存成功。');
      });

      const session = await createPiSession({
        profileId: 'idea-triage', userId: 7, resolveModelConfig: fakeResolver, streamFn,
      });
      createdSessionIds.push(session.sessionId);
      expect(requests).toHaveLength(0);
      const output = await runPiSessionTurn({
        sessionId: session.sessionId,
        message: `记下这条灵感\n${content}`,
      });
      expect(requests).toHaveLength(1);
      expect(requests[0].method).toBe('POST');
      expect(requests[0].headers['X-User-Id']).toBe('7');
      expect(JSON.parse(requests[0].body)).toEqual({ content });
      expect(captureToolResult.details.ok).toBe(saved);
      expect(output.messages.at(-1).content).toBe(saved ? '已存到灵感碎片。' : '还无法确认保存成功。');
    });

    it('progressively discloses project skill tools on demand and blocks unloaded tools', async () => {
      vi.stubGlobal('fetch', vi.fn(async (url) => {
        if (String(url).includes('/assistant/projects')) {
          return {
            ok: true,
            json: async () => ({
              projects: [{ id: 3, name: 'AI 笔记库', status: '进行中', progress: 50 }],
              total: 1,
              has_more: false,
            }),
          };
        }
        return { ok: false };
      }));

      const turnContexts = [];
      const streamFn = createStreamFromFactory(async (stream, _model, context) => {
        turnContexts.push({
          systemPrompt: context.systemPrompt,
          tools: context.tools.map((tool) => tool.name),
          lastToolResult: context.messages.filter((m) => m.role === 'toolResult').at(-1) || null,
        });

        if (turnContexts.length === 1) {
          // 模拟模型在未加载技能前直接尝试调用 list_projects
          pushToolCallMessage(stream, 'list_projects', {}, 'early-call');
        } else if (turnContexts.length === 2) {
          // 收到拦截引导后调用 load_skill("project")
          pushToolCallMessage(stream, 'load_skill', { skill: 'project' }, 'load-project');
        } else if (turnContexts.length === 3) {
          pushToolCallMessage(stream, 'list_projects', {}, 'list-after-load');
        } else if (turnContexts.length === 4) {
          pushTextMessage(stream, '你目前有 1 个进行中的项目：AI 笔记库。');
        } else {
          // 第二轮对话无需重新加载 project 技能
          pushTextMessage(stream, '下一轮仍然可以直接管理项目。');
        }
      });

      const session = await createPiSession({
        profileId: 'idea-triage',
        userId: 5,
        resolveModelConfig: fakeResolver,
        streamFn,
      });
      createdSessionIds.push(session.sessionId);

      // 首轮对话
      const afterFirstTurn = await runPiSessionTurn({
        sessionId: session.sessionId,
        message: '帮我看看现在有哪些项目',
      });

      // 首轮只暴露 3 个常驻工具：update_idea_triage / get_current_time / load_skill
      expect(turnContexts[0].tools).toEqual([
        'update_idea_triage',
        'get_current_time',
        'load_skill',
      ]);
      // 未加载前直接调 list_projects 会被 beforeToolCall 拦截并引导加载 project 技能
      expect(turnContexts[1].lastToolResult?.isError).toBe(true);
      expect(turnContexts[1].lastToolResult?.content?.[0]?.text).toContain('load_skill({ skill: "project" })');
      // 加载 project 技能后，当轮下一跳立刻披露 6 个项目工具，而 schedule / inspiration 仍保持隐藏
      expect(turnContexts[2].tools).toEqual(
        expect.arrayContaining([
          'update_idea_triage',
          'get_current_time',
          'load_skill',
          'list_projects',
          'get_project_detail',
          'list_project_tasks',
          'create_project',
          'update_project',
          'delete_project',
        ])
      );
      expect(turnContexts[2].tools).not.toContain('get_schedule_overview');
      expect(turnContexts[2].tools).not.toContain('create_inspiration_fragment');
      expect(JSON.stringify(turnContexts[3].lastToolResult)).toContain('AI 笔记库');
      expect(afterFirstTurn.activeSkills).toEqual(['project']);

      // 第二轮对话：系统提示词标记 project 已加载，且工具直接可用
      await runPiSessionTurn({
        sessionId: session.sessionId,
        message: '继续聊聊这个项目',
      });
      expect(turnContexts[4].systemPrompt).toContain('`project`（项目管理）[已加载，可直接调用工具]');
      expect(turnContexts[4].systemPrompt).toContain('`schedule`（日程查询）[按需加载]');
      expect(turnContexts[4].tools).toContain('list_projects');
      expect(turnContexts[4].tools).not.toContain('get_schedule_overview');
    });

    it('executes update_idea_triage tool with stable ids and normalized fields', async () => {
      let callCount = 0;
      const streamFn = createStreamFromFactory(async (stream) => {
        callCount += 1;
        if (callCount === 1) {
          pushToolCallMessage(stream, 'update_idea_triage', {
            summary: '用户想把碎片灵感拆成一个学习项目和两件小事',
            candidateProjects: [
              {
                title: '系统学习 Rust',
                goal: '8周内用 Rust 写一个 CLI 工具',
                projectType: 'LEARNING',
                priority: 'high',
                suggestedDays: 56,
                availableHoursPerDay: 1.6,
                rationale: '已有 Go 基础，迁移成本低',
              },
            ],
            looseTodos: [
              {
                title: '整理 Rust 学习资料书签',
                estimatedMinutes: 45,
                suggestedPeriod: '晚上',
              },
            ],
            openQuestions: ['更偏向 CLI 还是 Web 方向？'],
            readyToConverge: true,
          });
          return;
        }
        pushTextMessage(stream, '已经帮你拆好了，挑一个候选项目就可以立项开工啦。');
      });

      const initialSnapshot = await createPiSession({
        profileId: 'idea-triage',
        userId: 1,
        resolveModelConfig: fakeResolver,
        streamFn,
      });
      createdSessionIds.push(initialSnapshot.sessionId);
      expect(initialSnapshot.profileState).toEqual(createInitialIdeaTriageState());
      expect(JSON.stringify(initialSnapshot)).not.toContain(fakeSecret);

      const events = [];
      const finalSnapshot = await runPiSessionTurn({
        sessionId: initialSnapshot.sessionId,
        message: '我脑子里一堆想法：想学 Rust、想整理书签、还想做个小工具……',
        onEvent: (evt) => events.push(evt),
      });

      expect(events.map((e) => e.type)).toEqual(
        expect.arrayContaining(['session', 'tool_start', 'state_update', 'tool_end', 'text_delta', 'done'])
      );
      expect(finalSnapshot.status).toBe('idle');
      expect(finalSnapshot.profileState.turnCount).toBe(1);
      expect(finalSnapshot.profileState.readyToConverge).toBe(true);
      expect(finalSnapshot.profileState.summary).toContain('碎片灵感');

      const project = finalSnapshot.profileState.candidateProjects[0];
      expect(project.id).toBe('project_1');
      expect(project.projectType).toBe('learning');
      expect(project.priority).toBe('high');
      expect(project.suggestedDays).toBe(56);
      expect(project.availableHoursPerDay).toBe(1.5);

      const todo = finalSnapshot.profileState.looseTodos[0];
      expect(todo.id).toBe('todo_1');
      expect(todo.estimatedMinutes).toBe(45);
      expect(todo.suggestedPeriod).toBe('晚上');
      expect(finalSnapshot.profileState.openQuestions).toEqual(['更偏向 CLI 还是 Web 方向？']);
      expect(JSON.stringify(finalSnapshot)).not.toContain(fakeSecret);
    });

    it('keeps model-provided item ids in update_idea_triage tool', async () => {
      let callCount = 0;
      const streamFn = createStreamFromFactory(async (stream) => {
        callCount += 1;
        if (callCount === 1) {
          pushToolCallMessage(stream, 'update_idea_triage', {
            candidateProjects: [{ id: 'proj-rust', title: '学 Rust', goal: '写个 CLI' }],
            looseTodos: [{ id: 'todo-mail', title: '回复导师邮件', suggestedPeriod: '不存在的时段' }],
          });
          return;
        }
        pushTextMessage(stream, '好的，继续聊聊你的想法。');
      });

      const snapshot0 = await createPiSession({
        profileId: 'idea-triage',
        userId: 1,
        resolveModelConfig: fakeResolver,
        streamFn,
      });
      createdSessionIds.push(snapshot0.sessionId);

      const snap1 = await runPiSessionTurn({
        sessionId: snapshot0.sessionId,
        message: '想学 Rust，另外还得回导师邮件',
      });
      expect(snap1.profileState.candidateProjects[0].id).toBe('proj-rust');
      expect(snap1.profileState.looseTodos[0].id).toBe('todo-mail');
      expect(snap1.profileState.looseTodos[0].suggestedPeriod).toBeNull();
      expect(snap1.profileState.looseTodos[0].estimatedMinutes).toBe(30);
    });

    it('parses json block fallback when relay model lacks tool-calling', async () => {
      const structuredReply = [
        '我把你的想法梳理了一下：',
        '```json',
        JSON.stringify({
          summary: '想入门摄影并整理器材',
          candidateProjects: [
            { title: '30天摄影入门', goal: '完成30天摄影练习', suggestedDays: 30, projectType: 'learning' },
          ],
          looseTodos: [{ title: '清理相机镜头', estimatedMinutes: 30, suggestedPeriod: '上午' }],
          readyToConverge: true,
        }),
        '```',
        '看看这个拆分是否符合你的预期？',
      ].join('\n');

      const streamFn = createStreamFromFactory(async (stream, _model, context) => {
        const userTurns = context.messages.filter((m) => m.role === 'user').length;
        if (userTurns === 1) {
          pushTextMessage(stream, '想到什么就说什么，不用组织语言～');
          return;
        }
        pushTextMessage(stream, structuredReply);
      });

      const snapshot0 = await createPiSession({
        profileId: 'idea-triage',
        userId: 2,
        resolveModelConfig: fakeResolver,
        streamFn,
      });
      createdSessionIds.push(snapshot0.sessionId);

      const snap1 = await runPiSessionTurn({
        sessionId: snapshot0.sessionId,
        message: '我最近想学摄影，还想清理一下器材',
      });
      expect(snap1.profileState.turnCount).toBe(1);
      expect(snap1.profileState.candidateProjects).toHaveLength(0);
      expect(snap1.profileState.readyToConverge).toBe(false);
      expect(snap1.profileState.summary).toBeTruthy();

      const snap2 = await runPiSessionTurn({
        sessionId: snapshot0.sessionId,
        message: '对，就是这些想法，帮我拆一下',
      });
      expect(snap2.profileState.turnCount).toBe(2);
      expect(snap2.profileState.summary).toBe('想入门摄影并整理器材');
      expect(snap2.profileState.candidateProjects).toHaveLength(1);
      expect(snap2.profileState.candidateProjects[0].id).toBe('project_1');
      expect(snap2.profileState.candidateProjects[0].suggestedDays).toBe(30);
      expect(snap2.profileState.looseTodos).toHaveLength(1);
      expect(snap2.profileState.looseTodos[0].suggestedPeriod).toBe('上午');
      expect(snap2.profileState.readyToConverge).toBe(true);
    });

    it('keeps existing summary when fallback reply contains malformed json block', async () => {
      const streamFn = createStreamFromFactory(async (stream) => {
        pushTextMessage(stream, '这里有个坏掉的块：\n```json\n{ not valid json\n```\n继续聊聊？');
      });

      const snapshot0 = await createPiSession({
        profileId: 'idea-triage',
        userId: 1,
        initialProfileState: { summary: '已有摘要保持不变' },
        resolveModelConfig: fakeResolver,
        streamFn,
      });
      createdSessionIds.push(snapshot0.sessionId);

      const snap1 = await runPiSessionTurn({
        sessionId: snapshot0.sessionId,
        message: '继续',
      });
      expect(snap1.profileState.summary).toBe('已有摘要保持不变');
      expect(snap1.profileState.turnCount).toBe(1);
      expect(snap1.profileState.readyToConverge).toBe(false);
    });

    it('supports aborting an active streaming session and TTL cleanup', async () => {
      const streamFn = createStreamFromFactory(async (stream, _model, _context, options) => {
        const msg = fauxAssistantMessage([fauxText('正在思考')], { stopReason: 'stop' });
        stream.push({ type: 'start', partial: { ...msg, content: [{ type: 'text', text: '' }] } });
        stream.push({ type: 'text_start', contentIndex: 0, partial: msg });
        stream.push({ type: 'text_delta', contentIndex: 0, delta: '正在思考', partial: msg });

        await new Promise((resolve) => {
          if (options?.signal?.aborted) {
            resolve();
            return;
          }
          options?.signal?.addEventListener('abort', resolve, { once: true });
        });

        const abortedMsg = fauxAssistantMessage([fauxText('正在思考')], {
          stopReason: 'aborted',
          errorMessage: 'Aborted by user',
        });
        stream.push({ type: 'error', reason: 'aborted', error: abortedMsg });
      });

      const session = await createPiSession({
        profileId: 'plan-clarifier',
        userId: 1,
        resolveModelConfig: fakeResolver,
        streamFn,
      });
      createdSessionIds.push(session.sessionId);

      const events = [];
      const turnPromise = runPiSessionTurn({
        sessionId: session.sessionId,
        message: '帮我分析一下目标',
        onEvent: (evt) => {
          events.push(evt);
          if (evt.type === 'text_delta') {
            abortPiSession(session.sessionId);
          }
        },
      });

      const result = await turnPromise;
      expect(result.status).toBe('aborted');
      expect(events.some((e) => e.type === 'done')).toBe(true);

      const removed = cleanupExpiredSessions(0, Date.now() + 1000);
      expect(removed).toBeGreaterThanOrEqual(1);
      expect(getPiSessionSnapshot(session.sessionId)).toBeNull();
    });

    it('restores initialMessages and initialProfileState across session recreation', async () => {
      let seenMessageRoles = [];
      const streamFn = createStreamFromFactory(async (stream, _model, context) => {
        seenMessageRoles = context.messages.map((m) => m.role);
        pushTextMessage(stream, '已衔接上文，请继续补充交付物。');
      });

      const restoredSession = await createPiSession({
        profileId: 'plan-clarifier',
        userId: 1,
        context: { goal: '重建上下文测试' },
        initialMessages: [
          { role: 'user', content: '我想做个前端监控台' },
          { role: 'assistant', content: '请问你的核心指标是什么？' },
        ],
        initialProfileState: {
          clarifiedSummary: '准备搭建前端监控台',
          turnCount: 1,
          constraints: ['每天 2 小时'],
        },
        resolveModelConfig: fakeResolver,
        streamFn,
      });
      createdSessionIds.push(restoredSession.sessionId);

      expect(restoredSession.messages).toHaveLength(2);
      expect(restoredSession.profileState.turnCount).toBe(1);
      expect(restoredSession.profileState.clarifiedSummary).toBe('准备搭建前端监控台');

      const afterNextTurn = await runPiSessionTurn({
        sessionId: restoredSession.sessionId,
        message: '核心指标是首屏耗时和 JS 报错率',
      });

      expect(seenMessageRoles).toEqual(['user', 'assistant', 'user']);
      expect(afterNextTurn.profileState.turnCount).toBe(2);
      expect(afterNextTurn.messages).toHaveLength(4);
    });

    it('injects user persona prompt block and triggers silent distill after turn completes', async () => {
      let seenSystemPrompt = '';
      const streamFn = createStreamFromFactory(async (stream, _model, context) => {
        seenSystemPrompt = context.systemPrompt || '';
        pushTextMessage(stream, '明白了，我会按实战项目驱动的节奏来帮你梳理。');
      });

      const fetchPersonaPromptBlock = vi.fn().mockResolvedValue(
        '【用户长期画像】\n- 学习与执行风格：实战项目驱动，工作日仅晚间可用'
      );
      const distillPersona = vi.fn();

      const session = await createPiSession({
        profileId: 'idea-triage',
        userId: 1,
        resolveModelConfig: fakeResolver,
        fetchPersonaPromptBlock,
        distillPersona,
        streamFn,
      });
      createdSessionIds.push(session.sessionId);

      await runPiSessionTurn({
        sessionId: session.sessionId,
        message: '我想在晚间业余时间做一个个人知识库工具',
      });

      expect(fetchPersonaPromptBlock).toHaveBeenCalledWith(1);
      expect(seenSystemPrompt).toContain('实战项目驱动，工作日仅晚间可用');
      expect(distillPersona).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 1,
          userMessage: '我想在晚间业余时间做一个个人知识库工具',
          scene: 'idea-triage',
        })
      );
    });
  });
});
