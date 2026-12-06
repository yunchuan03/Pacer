import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { TaskLaunchActions, TaskLaunchControl } from './TaskLaunchLink';

const mocks = vi.hoisted(() => ({
  isNativeCapacitor: vi.fn(),
  openUrl: vi.fn(),
  updateTaskLaunchLink: vi.fn(),
}));

vi.mock('@/services/nativeBridge', () => ({ isNativeCapacitor: mocks.isNativeCapacitor }));
vi.mock('@capacitor/app-launcher', () => ({ AppLauncher: { openUrl: mocks.openUrl } }));
vi.mock('@/services/taskService', () => ({ updateTaskLaunchLink: mocks.updateTaskLaunchLink }));

beforeEach(() => {
  vi.resetAllMocks();
});

it('uses the fallback when the native App deep link cannot open', async () => {
  mocks.isNativeCapacitor.mockReturnValue(true);
  mocks.openUrl.mockResolvedValueOnce({ completed: false }).mockResolvedValueOnce({ completed: true });
  render(<TaskLaunchActions link={{ url: 'obsidian://daily', fallback_url: 'https://example.test/notes' }} />);
  fireEvent.click(screen.getByRole('link', { name: '打开 App' }));
  await waitFor(() => expect(mocks.openUrl).toHaveBeenCalledTimes(2));
  expect(mocks.openUrl.mock.calls).toEqual([
    [{ url: 'obsidian://daily' }], [{ url: 'https://example.test/notes' }],
  ]);
});

it('reflects a saved launch link in the task without reloading', async () => {
  mocks.updateTaskLaunchLink.mockResolvedValue({ data: { url: 'obsidian://daily', fallback_url: null } });
  render(<TaskLaunchControl task={{ id: 6 }} />);
  fireEvent.click(screen.getByRole('button', { name: '添加启动链接' }));
  fireEvent.change(screen.getByLabelText('App 深链接或网页链接'), { target: { value: 'obsidian://daily' } });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  const link = await screen.findByRole('link', { name: '打开 App' });
  expect(link.getAttribute('href')).toBe('obsidian://daily');
});
