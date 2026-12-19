import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { aiDraftKeys, readAiJson, writeAiJson } from '@/utils/aiDraftStore';
import { DeviceModel } from './deviceModel';
import { runInspirationAssistant } from './deviceInspirationAssistant';
import DeviceInspirationChat from './DeviceInspirationChat';

vi.mock('./deviceModel', () => ({ DeviceModel: { read: vi.fn() } }));
vi.mock('./deviceInspirationAssistant', () => ({ runInspirationAssistant: vi.fn() }));

const historyKey = aiDraftKeys.conversation('device-idea-triage', 1);
const draftKey = aiDraftKeys.ideaTriageDraft(1);
const button = (name) => screen.getByRole('button', { name });

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  DeviceModel.read.mockResolvedValue({ hasKey: true });
  writeAiJson(historyKey, { messages: [
    { id: 'a', role: 'user', content: '原问题' },
    { id: 'b', role: 'assistant', content: '原回答' },
  ] });
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

it('clears only device history after confirmation and starts a new conversation without old context', async () => {
  const { unmount } = render(<DeviceInspirationChat active />);
  const input = await screen.findByLabelText('发给灵感助手');
  fireEvent.change(input, { target: { value: '未发出的草稿' } });
  fireEvent.click(button('清空聊天记录'));
  expect(screen.getByRole('dialog')).toHaveTextContent('这台手机');
  fireEvent.click(button('取消'));
  expect(readAiJson(historyKey).messages).toHaveLength(2);
  expect(screen.getByRole('log')).toHaveTextContent('原回答');
  fireEvent.click(button('清空聊天记录'));
  fireEvent.click(button('确认清空'));
  expect(screen.getByRole('log')).not.toHaveTextContent('原问题');
  expect(readAiJson(historyKey)).toBeNull();
  expect(localStorage.getItem(draftKey)).toBe('未发出的草稿');
  expect(button('清空聊天记录')).toBeDisabled();
  unmount();
  render(<DeviceInspirationChat active />);
  expect(await screen.findByLabelText('发给灵感助手')).toHaveValue('未发出的草稿');
  expect(screen.getByRole('log')).not.toHaveTextContent('原回答');
  let reply;
  runInspirationAssistant.mockImplementation(() => new Promise((resolve) => { reply = resolve; }));
  fireEvent.click(button('发送'));
  expect(runInspirationAssistant).toHaveBeenCalledWith([expect.objectContaining({ content: '未发出的草稿' })]);
  expect(button('清空聊天记录')).toBeDisabled();
  await act(async () => reply('新回答'));
  expect(within(screen.getByRole('log')).getByText('新回答')).toBeInTheDocument();
  expect(button('清空聊天记录')).toBeEnabled();
});

it('returns to the same device draft and only sends again when the user retries', async () => {
  runInspirationAssistant.mockRejectedValueOnce(new Error('模型服务返回 HTTP 401')).mockResolvedValueOnce('整理好了');
  render(<DeviceInspirationChat active />);
  const draft = await screen.findByLabelText('发给灵感助手');
  fireEvent.change(draft, { target: { value: '保留原文' } });
  fireEvent.click(button('发送'));
  fireEvent.click(await screen.findByRole('button', { name: '去配置' }));
  expect(await screen.findByLabelText('模型 ID')).toBeVisible();
  fireEvent.click(button('返回原处'));
  expect(draft).toHaveValue('保留原文');
  expect(runInspirationAssistant).toHaveBeenCalledTimes(1);
  fireEvent.click(button('重试'));
  expect(await screen.findByText('整理好了')).toBeVisible();
  expect(runInspirationAssistant).toHaveBeenCalledTimes(2);
});

it('allows clearing without a configured model and reports storage failures without hiding history', async () => {
  DeviceModel.read.mockResolvedValue({ hasKey: false });
  render(<DeviceInspirationChat active />);
  await screen.findByText('打开模型配置');
  const remove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementationOnce(() => { throw new Error('blocked'); });
  fireEvent.click(button('清空聊天记录'));
  fireEvent.click(button('确认清空'));
  expect(screen.getByRole('alert')).toHaveTextContent('无法清空');
  expect(screen.getByRole('log')).toHaveTextContent('原问题');
  remove.mockRestore();
  fireEvent.click(button('清空聊天记录'));
  fireEvent.click(button('确认清空'));
  expect(readAiJson(historyKey)).toBeNull();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
