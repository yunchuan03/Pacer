import 'fake-indexeddb/auto';
import React, { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import DeviceConflictSheet from './DeviceConflictSheet';
import DeviceSyncSettings from './DeviceSyncSettings';
import { clearBinding, getBinding, mergeSyncResponse, saveBinding, startDeviceSync } from './deviceSync';
import { emptyWorkspace, exportSavedWorkspace, transactWorkspace, workspaceTables } from './workspace';

vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn() }));

const config = {
  apiUrl: 'https://workspace.example.com',
  passcode: '访问口令',
};

const supabase = {
  projectUrl: 'https://pacer.supabase.co',
  publishableKey: 'sb_publishable_sample',
  email: 'pacer@example.com',
  password: 'test password',
};
const workspaceId = '11111111-1111-4111-8111-111111111111';

function mockSupabase({ probe = { data: { workspace_id: workspaceId }, error: null } } = {}) {
  const rpc = vi.fn().mockResolvedValueOnce(probe);
  const signInWithPassword = vi.fn().mockResolvedValue({ data: { session: {}, user: { email: supabase.email } }, error: null });
  const schema = vi.fn(() => ({ rpc }));
  createClient.mockImplementation(() => ({
    auth: { signInWithPassword, getSession: async () => ({ data: { session: {} } }), dispose: vi.fn() },
    schema,
  }));
  return { rpc, signInWithPassword, schema };
}

function fillSupabaseForm(key = supabase.publishableKey) {
  fireEvent.change(screen.getByLabelText('Supabase 项目地址'), { target: { value: supabase.projectUrl } });
  fireEvent.change(screen.getByLabelText('Publishable Key'), { target: { value: key } });
  fireEvent.change(screen.getByLabelText('登录邮箱'), { target: { value: supabase.email } });
  fireEvent.change(screen.getByLabelText('登录密码'), { target: { value: supabase.password } });
  fireEvent.click(screen.getByRole('button', { name: '登录并连接' }));
}

function Settings() {
  const [connection, setConnection] = useState(getBinding);
  return <DeviceSyncSettings connection={connection} onBindingChange={setConnection} syncLabel="跨端已同步" />;
}

function readBlob(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

function uploadBackup(input, contents) {
  const file = new File([contents], 'backup.json', { type: 'application/json' });
  file.text = () => readBlob(file);
  fireEvent.change(input, { target: { files: [file] } });
}

beforeEach(async () => {
  createClient.mockReset();
  clearBinding();
  await transactWorkspace((db) => Object.assign(db, emptyWorkspace()), { write: true, trackChanges: false });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('binds with Supabase Auth, offers manual sync and exchanges local changes through the Supabase RPC', async () => {
  const { rpc, signInWithPassword, schema } = mockSupabase();
  await transactWorkspace((db) => { db.inspirations = [{ id: 15, content: '已有本机灵感' }]; },
    { write: true, trackChanges: false });
  render(<Settings />);
  expect(screen.queryByLabelText(/助手地址/)).toBeNull();
  fillSupabaseForm();
  expect(await screen.findByText(supabase.email)).toBeVisible();
  expect(getBinding()).toMatchObject({ provider: 'supabase', projectUrl: supabase.projectUrl, workspaceId });
  expect(getBinding()).not.toHaveProperty('password');
  expect(signInWithPassword).toHaveBeenCalledWith({ email: supabase.email, password: supabase.password });
  expect(schema).toHaveBeenCalledWith('pacer_sync');
  expect(rpc).toHaveBeenCalledWith('sync_device_workspace', { p_changes: [], p_workspace_id: null });

  const requested = vi.fn();
  window.addEventListener('pathwise:device-sync-now', requested, { once: true });
  fireEvent.click(screen.getByRole('button', { name: '立即同步' }));
  expect(requested).toHaveBeenCalledOnce();

  const records = Object.fromEntries([...workspaceTables, 'preferences'].map((table) => [table, []]));
  records.inspirations = [{ value: { id: 15, content: '已有本机灵感' }, version: 'a'.repeat(64) }];
  rpc.mockReturnValue({ abortSignal: async () => ({
    data: { workspace_id: workspaceId, accepted: ['inspirations/15'], conflicts: [], records }, error: null,
  }) });
  const status = vi.fn();
  const stop = startDeviceSync(getBinding(), status);
  try {
    await waitFor(() => expect(status).toHaveBeenLastCalledWith('跨端已同步'));
    expect(rpc).toHaveBeenLastCalledWith('sync_device_workspace', {
      p_workspace_id: workspaceId,
      p_changes: [expect.objectContaining({ table: 'inspirations', id: 15, version: null })],
    });
    expect(await transactWorkspace((db) => db.pending)).toEqual({});
  } finally {
    stop();
  }
});

it('rejects server-side Supabase keys and keeps the form unbound when the sync RPC is missing', async () => {
  mockSupabase({ probe: { data: null, error: { code: 'PGRST202' } } });
  render(<Settings />);
  fillSupabaseForm('sb_secret_not_for_clients');
  expect(await screen.findByRole('alert')).toHaveTextContent('请填写项目的 Publishable Key');
  expect(createClient).not.toHaveBeenCalled();

  fillSupabaseForm();
  expect(await screen.findByRole('alert')).toHaveTextContent('尚未安装步调同步接口');
  expect(getBinding()).toEqual({ device: true });
});

it('requires confirmation before unbinding and lets the user cancel', () => {
  saveBinding(config);
  render(<Settings />);
  fireEvent.click(screen.getByRole('button', { name: '解除绑定' }));
  const confirmation = screen.getByRole('group', { name: '解除绑定确认' });
  expect(getBinding().apiUrl).toBe(config.apiUrl);
  fireEvent.click(within(confirmation).getByRole('button', { name: '取消' }));
  expect(screen.queryByRole('group', { name: '解除绑定确认' })).toBeNull();
  expect(getBinding().apiUrl).toBe(config.apiUrl);

  fireEvent.click(screen.getByRole('button', { name: '解除绑定' }));
  fireEvent.click(screen.getByRole('button', { name: '确认解除绑定' }));
  expect(getBinding()).toEqual({ device: true });
  expect(screen.getByLabelText('Supabase 项目地址')).toBeVisible();
  expect(screen.getByText('已解除云端同步绑定。')).toBeVisible();
});

it('loads new conflicts after a sync and resolves each row in the settings', async () => {
  saveBinding(config);
  render(<Settings />);
  expect(await screen.findByText('没有待确认的冲突。')).toBeVisible();

  const localTask = { id: 1, title: '本机任务标题' };
  const localProject = { id: 2, name: '本机项目名称' };
  const cloudProject = { id: 2, name: '云端项目名称' };
  await act(async () => {
    await transactWorkspace((db, recordChange) => {
      db.tasks = [localTask];
      db.projects = [localProject];
      recordChange('tasks', localTask.id, localTask);
      recordChange('projects', localProject.id, localProject);
    }, { write: true });
    await transactWorkspace((db) => {
      mergeSyncResponse(db, Object.values(db.pending), {
        accepted: [],
        conflicts: ['tasks/1', 'projects/2'],
        records: {
          tasks: [{ value: { id: 1, title: '云端任务标题' }, version: 'v2' }],
          projects: [{ value: cloudProject, version: 'v3' }],
        },
      });
    }, { write: true, trackChanges: false });
    window.dispatchEvent(new Event('pathwise:workspace-synced'));
  });

  const taskRow = (await screen.findByText(localTask.title)).closest('li');
  const projectRow = screen.getByText('本机项目名称').closest('li');
  fireEvent.click(within(taskRow).getByRole('button', { name: '保留本机修改' }));
  await waitFor(() => expect(taskRow).not.toBeInTheDocument());
  fireEvent.click(within(projectRow).getByRole('button', { name: '采用云端版本' }));
  expect(await screen.findByText('没有待确认的冲突。')).toBeVisible();

  const workspace = await transactWorkspace((db) => db);
  expect(workspace.projects).toEqual([cloudProject]);
  expect(workspace.tasks).toEqual([localTask]);
  expect(Object.keys(workspace.pending)).toEqual(['tasks/1']);
  expect(workspace.pending['tasks/1'].version).toBe('v2');
});

it('shows sync status and deletion conflicts in the unbound device sheet', async () => {
  await transactWorkspace((db) => {
    db.pending['events/4'] = { table: 'events', id: 4, value: null };
    db.conflicts = ['events/4'];
  }, { write: true, trackChanges: false });
  const close = vi.fn();
  render(<DeviceConflictSheet open connection={getBinding()} syncLabel="仅存本机" onClose={close} />);
  const dialog = screen.getByRole('dialog', { name: '同步状态' });
  expect(within(dialog).getByText('尚未绑定云端工作区')).toBeVisible();
  expect(await within(dialog).findByText('日程 · 本机已删除')).toBeVisible();
  fireEvent.click(within(dialog).getByRole('button', { name: '关闭抽屉' }));
  expect(close).toHaveBeenCalledOnce();
});

it('downloads the actual workspace JSON and confirms the export', async () => {
  const projects = [{ id: 1, name: '备份项目' }];
  await transactWorkspace((db) => { db.projects = projects; }, { write: true, trackChanges: false });
  const create = vi.fn().mockReturnValue('blob:workspace-backup');
  const revoke = vi.fn();
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = create;
    static revokeObjectURL = revoke;
  });
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
    expect(this.download).toMatch(/^pathwise-workspace-\d{8}\.json$/);
    expect(this.href).toBe('blob:workspace-backup');
  });

  render(<Settings />);
  fireEvent.click(screen.getByRole('button', { name: '导出本地备份（JSON）' }));
  expect(await screen.findByText(/已导出备份 pathwise-workspace-\d{8}\.json/)).toBeVisible();
  expect(download).toHaveBeenCalledOnce();
  const blob = create.mock.calls[0][0];
  expect(blob.type).toBe('application/json');
  expect(JSON.parse(await readBlob(blob))).toMatchObject({
    format: 'pathwise-saved-workspace-v1',
    records: { projects },
  });
  await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:workspace-backup'), { timeout: 2000 });
});

it('opens the backup picker, rejects invalid JSON, and restores only into an empty workspace', async () => {
  const snapshot = await exportSavedWorkspace();
  const project = { id: 2, name: '恢复的项目' };
  snapshot.records.projects = [project];

  render(<Settings />);
  const fileInput = screen.getByLabelText('选择备份文件');
  const pickFile = vi.spyOn(fileInput, 'click').mockImplementation(() => {});
  fireEvent.click(screen.getByRole('button', { name: '从备份恢复' }));
  expect(pickFile).toHaveBeenCalledOnce();

  uploadBackup(fileInput, '无效 JSON');
  expect(await screen.findByRole('alert')).toHaveTextContent('备份文件不是有效的 JSON');

  uploadBackup(fileInput, JSON.stringify(snapshot));
  expect(await screen.findByText('已从备份恢复本机数据。')).toBeVisible();
  expect((await exportSavedWorkspace()).records.projects).toEqual([project]);

  uploadBackup(fileInput, JSON.stringify(snapshot));
  expect(await screen.findByRole('alert')).toHaveTextContent('本机已有记录，请在空工作区导入，避免覆盖');
  expect((await exportSavedWorkspace()).records.projects).toEqual([project]);
});
