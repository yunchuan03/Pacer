import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import RightSidebar from '@/components/layout/RightSidebar';
import { LayoutProvider } from '@/context/LayoutContext';
import {
  captureInspirationFragment,
  deleteInspirationFragment,
  getInspirationFragments,
  organizeInboxFragments,
  updateInspirationFragment,
} from '@/services/inspirationService';
import InspirationInbox from './InspirationInbox';
import { createScheduleEvent, getPlanningInputs } from '@/services/scheduleApi';

vi.mock('@/services/scheduleApi', () => ({ createScheduleEvent: vi.fn(), getPlanningInputs: vi.fn() }));
vi.mock('@/hooks/useForegroundSync', () => ({ default: vi.fn() }));
vi.mock('@/services/inspirationService', () => ({
  captureInspirationFragment: vi.fn(),
  deleteInspirationFragment: vi.fn(),
  getInspirationFragments: vi.fn(),
  organizeInboxFragments: vi.fn(),
  updateInspirationFragment: vi.fn(),
}));

beforeEach(() => {
  vi.resetAllMocks();
  window.localStorage.clear();
});

function swipe(card, dx = -110, dy = 0, cancel = false) {
  fireEvent.touchStart(card, { touches: [{ clientX: 170, clientY: 100 }] });
  fireEvent.touchMove(card, { touches: [{ clientX: 170 + dx, clientY: 100 + dy }] });
  if (cancel) fireEvent.touchCancel(card);
  else fireEvent.touchEnd(card);
}

it('previews a dated fragment locally and retains it on confirmation', async () => {
  const item = { id: 48, content: '明天下午三点交样稿', created_at: '2031-06-07T10:00:00' };
  getInspirationFragments.mockResolvedValue({ data: { items: [item] } });
  getPlanningInputs.mockResolvedValue({ data: { daily_preferences: [], tasks: [], events: [] } });
  createScheduleEvent.mockImplementation(async (data) => ({ data }));
  render(<InspirationInbox />);
  fireEvent.click(await screen.findByRole('button', { name: /加入日程「明天/ }));
  expect(await screen.findByLabelText('日程标题')).toHaveValue('交样稿');
  expect(screen.getByLabelText('日程开始时间')).toHaveValue('2031-06-08T15:00');
  expect(createScheduleEvent).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('日程标题'), { target: { value: '交画册样稿' } });
  fireEvent.click(screen.getByRole('button', { name: '确认加入' }));
  expect(await screen.findByText('已安排在 6月8日 15:00')).toBeVisible();
  expect(createScheduleEvent).toHaveBeenCalledWith(expect.objectContaining({
    title: '交画册样稿', start_time: '2031-06-08T15:00:00', end_time: '2031-06-08T15:30:00',
  }), { idempotencyKey: 'inspiration:48' });
  expect(screen.getByText(item.content)).toBeVisible();
  expect(organizeInboxFragments).not.toHaveBeenCalled();
  expect(deleteInspirationFragment).not.toHaveBeenCalled();
});

it('shows saved fragments in the desktop sidebar and refreshes it after capture', async () => {
  const fragment = { id: 1, content: '做一个会归档问题的读书笔记', tags: [] };
  getInspirationFragments.mockResolvedValue({ data: { items: [], next_offset: null } });
  captureInspirationFragment.mockResolvedValue({ data: fragment });

  render(
    <LayoutProvider>
      <main><InspirationInbox /></main>
      <RightSidebar />
    </LayoutProvider>
  );
  const workspace = within(screen.getByRole('main'));
  const sidebar = within(screen.getByRole('complementary'));
  await sidebar.findByText('这里还没有灵感碎片。');
  expect(workspace.queryByRole('heading', { name: '已记录的灵感' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: '打开灵感助手' })).not.toBeInTheDocument();
  fireEvent.click(sidebar.getByRole('button', { name: '已整理' }));

  getInspirationFragments.mockImplementation(async ({ status }) => ({
    data: { items: status === 'inbox' ? [fragment] : [], next_offset: null },
  }));
  fireEvent.change(workspace.getByRole('textbox', { name: '快速记录' }), {
    target: { value: fragment.content },
  });
  fireEvent.click(workspace.getByRole('button', { name: '记下灵感' }));

  expect(await sidebar.findByText(fragment.content)).toBeInTheDocument();
  expect(sidebar.getByRole('button', { name: '编辑' })).toBeVisible();
  expect(sidebar.getByRole('button', { name: '删除' })).toBeVisible();
  expect(sidebar.queryByText('左滑可编辑或删除')).not.toBeInTheDocument();
  expect(sidebar.getByRole('button', { name: '待整理' })).toHaveAttribute('aria-pressed', 'true');
  expect(workspace.getByRole('textbox', { name: '快速记录' })).toHaveValue('');
});

it('shows searchable saved fragments below the mobile capture form', async () => {
  getInspirationFragments.mockResolvedValue({
    data: { items: [{ id: 1, content: '把纸面草稿拍成索引', tags: [] }], next_offset: null },
  });
  render(<main><InspirationInbox /></main>);

  const workspace = within(screen.getByRole('main'));
  expect(await workspace.findByText('把纸面草稿拍成索引')).toBeInTheDocument();
  expect(workspace.getByRole('searchbox', { name: '搜索灵感碎片' })).toBeInTheDocument();
  expect(workspace.queryByRole('link', { name: '打开灵感助手' })).not.toBeInTheDocument();
});

it('reveals one mobile action row at a time and ignores scrolling, small and cancelled swipes', async () => {
  const items = [{ id: 1, content: '散步拍照' }, { id: 2, content: '整理笔记' }];
  getInspirationFragments.mockResolvedValue({ data: { items, next_offset: null } });
  render(<InspirationInbox />);
  const first = await screen.findByText('散步拍照');
  const second = screen.getByText('整理笔记');
  const edit = () => screen.queryByRole('button', { name: /^编辑灵感/ });
  const remove = () => screen.queryByRole('button', { name: /^删除灵感/ });
  expect(edit()).toBeNull();
  expect(remove()).toBeNull();
  swipe(first, -60, 120);
  swipe(first, -30);
  swipe(first, 100);
  swipe(first, -110, 0, true);
  expect(edit()).toBeNull();
  swipe(first);
  expect(edit()).toHaveAccessibleName('编辑灵感「散步拍照」');
  expect(remove()).toHaveAccessibleName('删除灵感「散步拍照」');
  swipe(second);
  expect(edit()).toHaveAccessibleName('编辑灵感「整理笔记」');
  expect(remove()).toHaveAccessibleName('删除灵感「整理笔记」');
  swipe(second, 80);
  expect(remove()).toBeNull();
  swipe(second);
  fireEvent.touchStart(second, { touches: [{ clientX: 40, clientY: 100 }] });
  fireEvent.touchEnd(second);
  fireEvent.click(second);
  expect(edit()).toBeNull();
  swipe(first);
  fireEvent.click(screen.getByRole('button', { name: '全部' }));
  await screen.findByText('散步拍照');
  expect(edit()).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(deleteInspirationFragment).not.toHaveBeenCalled();
});

it('supports dragging with a mouse, tapping outside and opening actions without a gesture', async () => {
  getInspirationFragments.mockResolvedValue({ data: { items: [{ id: 1, content: '城市摄影' }], next_offset: null } });
  render(<InspirationInbox />);
  const card = await screen.findByText('城市摄影');
  for (const [type, clientX] of [['pointerdown', 210], ['pointermove', 105], ['pointerup', 105]]) {
    fireEvent(card, new MouseEvent(type, { bubbles: true, button: 0, clientX, clientY: 80 }));
  }
  const toggle = screen.getByRole('button', { name: '灵感「城市摄影」的操作' });
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  fireEvent.pointerDown(screen.getByRole('searchbox'));
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(toggle);
  expect(screen.getByRole('button', { name: '编辑灵感「城市摄影」' })).toBeVisible();
});

it('edits organized notes without losing the active search or a draft on error', async () => {
  let item = { id: 9, content: '阅读\n原文', summary: '读书', tags: ['书'], updated_at: 'v1' };
  getInspirationFragments.mockImplementation(async () => ({ data: { items: [item], next_offset: null } }));
  updateInspirationFragment.mockResolvedValueOnce({ error: '网络暂时不可用' })
    .mockImplementation(async (_, changes) => {
      item = { ...item, ...changes, updated_at: 'v2' };
      return { data: item };
    });
  render(<InspirationInbox />);
  fireEvent.click(screen.getByRole('button', { name: '已整理' }));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '阅读' } });
  fireEvent.click(screen.getByRole('button', { name: '搜索' }));
  swipe(await screen.findByText('阅读 原文'));
  fireEvent.click(screen.getByRole('button', { name: '编辑灵感「读书」' }));
  expect(screen.queryByRole('button', { name: '删除灵感「读书」' })).toBeNull();
  const dialog = within(screen.getByRole('dialog', { name: '编辑灵感' }));
  const text = dialog.getByRole('textbox', { name: '灵感原文' });
  const save = dialog.getByRole('button', { name: '保存修改' });
  expect(text).toHaveValue('阅读\n原文');
  expect(save).toBeDisabled();
  fireEvent.change(text, { target: { value: '   ' } });
  expect(save).toBeDisabled();
  fireEvent.change(text, { target: { value: ' 阅读新计划 ' } });
  fireEvent.change(dialog.getByLabelText('摘要'), { target: { value: '新摘要' } });
  fireEvent.change(dialog.getByLabelText('标签'), { target: { value: '书，阅读,书' } });
  fireEvent.click(save);
  expect(await dialog.findByRole('alert')).toHaveTextContent('网络暂时不可用');
  expect(text).toHaveValue(' 阅读新计划 ');
  fireEvent.click(save);
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(screen.getByText('阅读新计划')).toBeInTheDocument();
  expect(updateInspirationFragment).toHaveBeenCalledWith(9, {
    content: '阅读新计划', summary: '新摘要', tags: ['书', '阅读'],
  }, 'v1');
  expect(screen.getByRole('searchbox')).toHaveValue('阅读');
  expect(getInspirationFragments).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'organized', query: '阅读' }));
});

it('confirms deletion, supports cancellation and refreshes all loaded pages after removal', async () => {
  const items = Array.from({ length: 21 }, (_, i) => ({ id: i + 1, content: `想法 ${i + 1}`, updated_at: 'v1' }));
  getInspirationFragments.mockImplementation(async ({ offset, limit }) => ({
    data: { items: items.slice(offset, offset + limit), next_offset: offset + limit < items.length ? offset + limit : null },
  }));
  deleteInspirationFragment.mockResolvedValueOnce({ error: '这条灵感已修改' }).mockImplementation(async (id) => {
    items.splice(items.findIndex((row) => row.id === id), 1);
    return { data: null, error: null };
  });
  render(<InspirationInbox />);
  fireEvent.click(await screen.findByRole('button', { name: '加载更多' }));
  const row = await screen.findByText('想法 15');
  const requestRemoval = () => {
    swipe(row);
    fireEvent.click(screen.getByRole('button', { name: '删除灵感「想法 15」' }));
  };
  requestRemoval();
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '取消' }));
  expect(deleteInspirationFragment).not.toHaveBeenCalled();
  requestRemoval();
  fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('这条灵感已修改');
  fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
  expect(await screen.findByText('想法 21')).toBeInTheDocument();
  expect(deleteInspirationFragment).toHaveBeenLastCalledWith(15, 'v1');
  expect(screen.queryByText('想法 15')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '加载更多' })).not.toBeInTheDocument();
});

it('内联「AI 整理」留在当前页、不跳转，并调用后端整理接口后刷新列表', async () => {
  getInspirationFragments.mockResolvedValue({
    data: { items: [], next_offset: null },
  });
  organizeInboxFragments.mockResolvedValue({
    data: {
      organized_count: 2,
      message: '已整理 2 条灵感。',
      items: [
        { id: 1, content: '想做一套本地笔记检索', summary: '实现本地笔记检索', tags: ['笔记'] },
        { id: 2, content: '周末整理读书卡片', summary: '整理读书卡片', tags: ['读书'] },
      ],
    },
    error: null,
  });
  render(<main><InspirationInbox /></main>);
  const workspace = within(screen.getByRole('main'));
  await waitFor(() => expect(getInspirationFragments).toHaveBeenCalledTimes(1));

  const organize = workspace.getByRole('button', { name: 'AI 整理' });
  getInspirationFragments.mockResolvedValue({
    data: {
      items: [
        { id: 1, content: '想做一套本地笔记检索', summary: '实现本地笔记检索', tags: ['笔记'] },
      ],
      next_offset: null,
    },
  });
  fireEvent.click(organize);

  await waitFor(() => expect(organizeInboxFragments).toHaveBeenCalledTimes(1));
  expect(organizeInboxFragments).toHaveBeenCalledWith();
  // 留在速记页：不出现助手对话区，也不发生路由跳转
  expect(screen.queryByRole('log', { name: '灵感对话' })).not.toBeInTheDocument();
  expect(await workspace.findByText('已整理 2 条灵感。')).toBeInTheDocument();
  // 完成后自动递增 captureVersion 刷新下方列表
  await waitFor(() => expect(getInspirationFragments).toHaveBeenCalledTimes(2));
  expect(await workspace.findByText('实现本地笔记检索')).toBeInTheDocument();
});

it('内联「AI 整理」失败时用 InlineNotice 展示明确错误', async () => {
  getInspirationFragments.mockResolvedValue({ data: { items: [], next_offset: null } });
  organizeInboxFragments.mockResolvedValue({
    data: null,
    error: '请先在「设置 → 模型配置」中完成模型配置后再使用 AI 整理。',
  });
  render(<main><InspirationInbox /></main>);
  const workspace = within(screen.getByRole('main'));
  await waitFor(() => expect(getInspirationFragments).toHaveBeenCalledTimes(1));

  fireEvent.click(workspace.getByRole('button', { name: 'AI 整理' }));

  expect(
    await workspace.findByText('请先在「设置 → 模型配置」中完成模型配置后再使用 AI 整理。')
  ).toBeInTheDocument();
  // 失败不刷新列表
  expect(getInspirationFragments).toHaveBeenCalledTimes(1);
});

it('keeps the draft in place and waits for explicit retry after returning from settings', async () => {
  getInspirationFragments.mockResolvedValue({ data: { items: [] } });
  const organize = vi.fn().mockRejectedValueOnce(new Error('请先完成模型配置')).mockResolvedValueOnce('整理完成');
  render(<InspirationInbox onOrganizeInbox={organize} modelSettings={<p>设备配置</p>} />);
  const draft = screen.getAllByRole('textbox')[0];
  fireEvent.change(draft, { target: { value: '还没有提交的正文' } });
  fireEvent.click(screen.getByRole('button', { name: 'AI 整理' }));
  fireEvent.click(await screen.findByRole('button', { name: '去配置' }));
  expect(screen.getByText('设备配置')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '返回原处' }));
  expect(organize).toHaveBeenCalledTimes(1);
  expect(draft).toHaveValue('还没有提交的正文');
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(await screen.findByText('整理完成')).toBeVisible();
  expect(organize).toHaveBeenCalledTimes(2);
});

it('离线 Android 注入 onOrganizeInbox 时直接执行回调并刷新列表', async () => {
  getInspirationFragments.mockResolvedValue({ data: { items: [], next_offset: null } });
  const onOrganizeInbox = vi.fn().mockResolvedValue('已整理 1 条灵感。');
  render(<main><InspirationInbox onOrganizeInbox={onOrganizeInbox} /></main>);
  const workspace = within(screen.getByRole('main'));
  await waitFor(() => expect(getInspirationFragments).toHaveBeenCalledTimes(1));

  fireEvent.click(workspace.getByRole('button', { name: 'AI 整理' }));

  await waitFor(() => expect(onOrganizeInbox).toHaveBeenCalledTimes(1));
  expect(organizeInboxFragments).not.toHaveBeenCalled();
  expect(await workspace.findByText('已整理 1 条灵感。')).toBeInTheDocument();
  await waitFor(() => expect(getInspirationFragments).toHaveBeenCalledTimes(2));
});

it('整理过程中按钮显示「整理中…」并禁用防重复点击', async () => {
  getInspirationFragments.mockResolvedValue({ data: { items: [], next_offset: null } });
  let release;
  organizeInboxFragments.mockImplementation(() => new Promise((resolve) => {
    release = () => resolve({ data: { organized_count: 0, message: '当前没有待整理的灵感碎片。', items: [] }, error: null });
  }));
  render(<main><InspirationInbox /></main>);
  const workspace = within(screen.getByRole('main'));
  await waitFor(() => expect(getInspirationFragments).toHaveBeenCalledTimes(1));

  fireEvent.click(workspace.getByRole('button', { name: 'AI 整理' }));
  const busyButton = await workspace.findByRole('button', { name: '整理中…' });
  expect(busyButton).toBeDisabled();
  fireEvent.click(busyButton);
  expect(organizeInboxFragments).toHaveBeenCalledTimes(1);

  release();
  await waitFor(() => expect(workspace.getByRole('button', { name: 'AI 整理' })).toBeEnabled());
});
