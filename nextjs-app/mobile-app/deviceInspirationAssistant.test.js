import { afterEach, expect, it, vi } from 'vitest';
import { setDeviceWorkspaceTransport } from '@/services/http';
import { requestTaskSteps } from '@/services/aiAssistService';
import { ORGANIZE_RECENT_PROMPT, organizeRecentInspirations, runInspirationAssistant } from './deviceInspirationAssistant';
import { DeviceModel } from './deviceModel';
import { createDeviceRequest } from './localApi';
import { emptyWorkspace } from './workspace';
import { runScheduleAgent } from '@/features/schedule-planning/utils/scheduleAgent';
import { getPlanningInputs } from '@/services/scheduleApi';

vi.mock('./deviceModel', () => ({ DeviceModel: { read: vi.fn(), complete: vi.fn() } }));

const message = (content) => [{ role: 'user', content }];
const result = (message) => ({ choices: [{ message }] });
const call = (id, name, args) => ({
  id,
  type: 'function',
  function: { name, arguments: JSON.stringify(args) },
});

function mountWorkspace() {
  const workspace = emptyWorkspace();
  const request = createDeviceRequest(async (operation) => operation(workspace));
  setDeviceWorkspaceTransport(request);
  return { workspace, request };
}

afterEach(() => {
  setDeviceWorkspaceTransport(null);
  vi.resetAllMocks();
});

it('skips the model when there are no pending inspirations to organize', async () => {
  mountWorkspace();

  await expect(organizeRecentInspirations()).resolves.toBe('当前没有待整理的灵感碎片。');

  expect(DeviceModel.read).not.toHaveBeenCalled();
  expect(DeviceModel.complete).not.toHaveBeenCalled();
});

it('shares one quick organization between simultaneous callers and sends only the preset request', async () => {
  const { request } = mountWorkspace();
  await request('/inspirations', { method: 'POST', body: '{"content":"保存的灵感"}' });
  DeviceModel.read.mockResolvedValue({ hasKey: true });
  DeviceModel.complete.mockResolvedValue(result({ content: '已读取待整理灵感。' }));

  const first = organizeRecentInspirations();
  const second = organizeRecentInspirations();

  expect(second).toBe(first);
  await expect(first).resolves.toBe('已读取待整理灵感。');
  expect(DeviceModel.complete).toHaveBeenCalledTimes(1);
  expect(DeviceModel.complete.mock.lastCall[0].messages.slice(1)).toEqual(message(ORGANIZE_RECENT_PROMPT));
});

it('reads saved inspirations by calling a tool and organizes them in the phone workspace', async () => {
  const { workspace, request } = mountWorkspace();
  const { data: first } = await request('/inspirations', { method: 'POST', body: '{"content":"保存的灵感一"}' });
  await request('/inspirations', { method: 'POST', body: '{"content":"保存的灵感二"}' });
  const complete = vi.fn()
    .mockResolvedValueOnce(result({ tool_calls: [
      call('list', 'list_inspiration_fragments', { query: '灵感一', status: 'inbox' }),
    ] }))
    .mockResolvedValueOnce(result({ tool_calls: [
      call('organize', 'organize_inspiration_fragment', { fragment_id: first.id, summary: ' 一句话摘要 ', tags: ['工作', '工作'] }),
    ] }))
    .mockResolvedValueOnce(result({ content: '已整理。' }));

  await expect(runInspirationAssistant(message('请整理灵感一'), complete)).resolves.toBe('已整理。');
  const [initial, afterList, afterEdit] = complete.mock.calls.map(([request]) => request);
  expect(JSON.stringify(initial.messages)).not.toContain('保存的灵感一');
  expect(JSON.stringify(initial.messages)).not.toContain('保存的灵感二');
  expect(afterList.messages.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'list' });
  expect(JSON.parse(afterList.messages.at(-1).content)).toMatchObject({ fragments: [{ id: first.id, content: '保存的灵感一' }] });
  expect(JSON.stringify(afterList.messages)).not.toContain('保存的灵感二');
  expect(JSON.parse(afterEdit.messages.at(-1).content)).toEqual({ id: first.id, saved: true });
  expect(workspace.inspirations[0]).toMatchObject({ content: '保存的灵感一', summary: '一句话摘要', tags: ['工作'] });
  expect(workspace.inspirations[1].summary).toBeNull();
});

it('keeps chat text out of saved records and preserves a confirmed capture if the model disconnects', async () => {
  const { workspace } = mountWorkspace();
  await runInspirationAssistant(message('聊个未保存的点子'), async () => result({ content: '可以继续聊。' }));
  expect(workspace.inspirations).toEqual([]);

  const capture = { content: ' 一个通过对话保存的点子 ' };
  const complete = vi.fn()
    .mockResolvedValueOnce(result({ tool_calls: [
      call('capture1', 'create_inspiration_fragment', capture),
      call('capture2', 'create_inspiration_fragment', capture),
    ] }))
    .mockRejectedValueOnce(new Error('连接中断'));
  await expect(runInspirationAssistant(message('请记下这个点子'), complete)).resolves.toContain('已记下 1 条灵感');
  expect(workspace.inspirations.map(({ content }) => content)).toEqual(['一个通过对话保存的点子']);
});

it('rejects edits to unqueried records', async () => {
  const { workspace, request } = mountWorkspace();
  const { data: first } = await request('/inspirations', { method: 'POST', body: '{"content":"保存的灵感"}' });
  const complete = vi.fn()
    .mockResolvedValueOnce(result({ tool_calls: [
      call('edit', 'organize_inspiration_fragment', { fragment_id: first.id, summary: '新摘要', tags: [] }),
    ] }))
    .mockResolvedValueOnce(result({ content: '未整理。' }));
  await runInspirationAssistant(message('请整理灵感'), complete);
  expect(JSON.parse(complete.mock.calls[1][0].messages.at(-1).content)).toHaveProperty('error');
  expect(workspace.inspirations[0].summary).toBeNull();
});

it('uses actual device project progress and recent completions to replan without writing to the workspace', async () => {
  const { workspace } = mountWorkspace();
  workspace.projects.push({ id: 3, name: '论文', status: 'in_progress' });
  workspace.tasks.push({ id: 8, project_id: 3, status: 'completed', title: '旧任务' },
    { id: 9, project_id: 3, status: 'pending', title: '整理图表', estimated_hours: 1 });
  workspace.events.push({ id: 11, source_type: 'task', source_id: 8, status: 'completed',
    title: '私密标题', start_time: '2026-12-15T16:00:00', end_time: '2026-12-15T16:30:00' });
  const original = JSON.stringify(workspace);
  const input = (await getPlanningInputs('2026-12-16')).data;
  DeviceModel.complete.mockResolvedValueOnce(result({ content: JSON.stringify({
    action: 'simulate', routes: [{ steps: [{ key: 'task:9', minutes: 30 }] }],
  }) })).mockResolvedValueOnce(result({ content: '{"action":"choose","option":1,"reason":"先整理图表"}' }));
  const { change } = await runScheduleAgent({ input, now: new Date('2026-12-16T09:00:00'),
    settings: { enabled: true, recall: true, preference: '早上写论文' } });
  const state = JSON.parse(DeviceModel.complete.mock.lastCall[0].messages[1].content);
  expect(state.projects[0].progress).toEqual({ completed: 1, total: 2 });
  expect(state.history.completedByPlannedPeriod.afternoon).toBe(1);
  expect(JSON.stringify(state)).not.toContain('私密标题');
  expect(change.agent.reason).toBe('先整理图表');
  expect(JSON.stringify(workspace)).toBe(original);
});

it('asks the Android model for just the displayed step without sending workspace data or write tools', async () => {
  const transaction = vi.fn();
  setDeviceWorkspaceTransport(createDeviceRequest(transaction));
  const task = { title: '写周报', description: '总结两件事', project_name: '工作', launch_link: 'private' };
  DeviceModel.complete.mockResolvedValueOnce(result({ content: '```json\n{"steps":["查看记录","补充结果"]}\n```' }))
    .mockResolvedValueOnce(result({ content: '{"steps":["打开本周日历","按日期查看"]}' }))
    .mockResolvedValueOnce(result({ content: '{"steps":["打开日历","打开日历"]}' }))
    .mockResolvedValueOnce(result({ content: 'not JSON' }))
    .mockRejectedValueOnce(new Error('请先在「设置 → 模型配置」填写 API Key'));
  const steps = await requestTaskSteps(task);
  expect(steps).toEqual(['查看记录', '补充结果']);
  await expect(requestTaskSteps(task, steps[0])).resolves.toEqual(['打开本周日历', '按日期查看']);
  const [first, followup] = DeviceModel.complete.mock.calls.map(([call]) => call);
  expect(first.tools).toEqual([]);
  expect(followup.tools).toEqual([]);
  expect(JSON.parse(first.messages[1].content)).toEqual({ title: task.title, description: task.description, project_name: task.project_name });
  expect(JSON.parse(followup.messages[1].content)).toEqual({ step: '查看记录' });
  expect(followup.messages[0].content).not.toBe(first.messages[0].content);
  await expect(requestTaskSteps(task)).rejects.toThrow('重试');
  await expect(requestTaskSteps(task)).rejects.toThrow('重试');
  await expect(requestTaskSteps(task)).rejects.toThrow('模型配置');
  expect(transaction).not.toHaveBeenCalled();
});

it('runs schedule agent turns with the Android model and no workspace write tools', async () => {
  const transaction = vi.fn();
  const api = createDeviceRequest(transaction);
  const send = () => api('/ai-assist/schedule-agent', { method: 'POST', body: JSON.stringify({
    state: JSON.stringify({ projects: [{ id: 1, name: '论文' }], instruction: '先做更紧急的' }),
  }) });
  DeviceModel.complete.mockResolvedValueOnce(result({ content: '{"action":"inspect","projectId":1}' }))
    .mockResolvedValueOnce(result({ content: 'not JSON' }));
  expect(await send()).toEqual({ data: { action: 'inspect', projectId: 1 }, error: null });
  expect(DeviceModel.complete.mock.calls[0][0].tools).toEqual([]);
  expect((await send()).error).toContain('保留原安排');
  expect(transaction).not.toHaveBeenCalled();
});
