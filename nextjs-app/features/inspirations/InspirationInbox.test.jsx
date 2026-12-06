import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import RightSidebar from '@/components/layout/RightSidebar';
import { LayoutProvider } from '@/context/LayoutContext';
import {
  captureInspirationFragment,
  getInspirationFragments,
  organizeInboxFragments,
} from '@/services/inspirationService';
import InspirationInbox from './InspirationInbox';

vi.mock('@/hooks/useForegroundSync', () => ({ default: vi.fn() }));
vi.mock('@/services/inspirationService', () => ({
  captureInspirationFragment: vi.fn(),
  getInspirationFragments: vi.fn(),
  organizeInboxFragments: vi.fn(),
}));

beforeEach(() => {
  vi.resetAllMocks();
  window.localStorage.clear();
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
