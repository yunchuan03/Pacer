import { afterEach, expect, it, vi } from 'vitest';
import { setDeviceWorkspaceTransport } from '@/services/http';
import { ORGANIZE_RECENT_PROMPT, organizeRecentInspirations, runInspirationAssistant } from './deviceInspirationAssistant';
import { DeviceModel } from './deviceModel';
import { createDeviceRequest } from './localApi';
import { emptyWorkspace } from './workspace';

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
