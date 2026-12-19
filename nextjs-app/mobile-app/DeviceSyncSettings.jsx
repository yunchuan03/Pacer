import React, { useRef, useState } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { format } from 'date-fns';
import { Button } from '@/components/ui/button';
import InlineNotice from '@/components/ui/InlineNotice';
import { Input } from '@/components/ui/input';
import { clearBinding, connectSupabaseBinding, triggerDeviceSyncNow } from './deviceSync';
import { getDeviceSyncProvider } from './deviceSyncProviders';
import { DeviceConflictList } from './DeviceConflictSheet';
import { exportSavedWorkspace, importSavedWorkspace } from './workspace';

const workspaceBackup = registerPlugin('DeviceWorkspaceBackup');
const sectionClass = 'space-y-3 rounded-xl border border-rule bg-paper p-4';
const headingClass = 'text-base font-semibold text-ink';

function parseJson(text, message) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(message);
  }
}

function CloudBindingSettings({ connection, syncLabel, onBindingChange }) {
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const connected = Boolean(getDeviceSyncProvider(connection));
  const supabase = connection.provider === 'supabase';

  async function bind(event) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setFeedback(null);
    const fields = new FormData(event.currentTarget);
    try {
      const binding = await connectSupabaseBinding(Object.fromEntries(fields));
      onBindingChange(binding);
    } catch (error) {
      setFeedback({ tone: 'error', text: error.message || '无法连接 Supabase，请重试。' });
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  function unbind() {
    try {
      onBindingChange(clearBinding());
      setConfirming(false);
      setFeedback({ tone: 'success', text: '已解除云端同步绑定。' });
    } catch (error) {
      setFeedback({ tone: 'error', text: error.message || '无法解除绑定，请重试。' });
    }
  }

  return (
    <section className={sectionClass} aria-busy={busy}>
      <h2 className={headingClass}>{connected && !supabase ? '已有工作区同步' : 'Supabase 同步'}</h2>
      {connected ? (
        <>
          <dl className="space-y-2 text-sm">
            <div>
              <dt className="text-ink-body">{supabase ? '项目地址' : '当前服务器'}</dt>
              <dd className="break-all text-ink">{connection.projectUrl ?? connection.apiUrl}</dd>
            </div>
            {supabase ? (
              <div>
                <dt className="text-ink-body">已登录账号</dt>
                <dd className="break-all text-ink">{connection.email}</dd>
              </div>
            ) : null}
            <div>
              <dt className="text-ink-body">同步状态</dt>
              <dd role="status" className="text-ink">{syncLabel}</dd>
            </div>
          </dl>
          {!supabase ? <p className="text-sm text-ink-body">解除当前绑定后，可连接 Supabase 项目。</p> : null}
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="min-h-12" onClick={triggerDeviceSyncNow}>立即同步</Button>
            {!confirming ? (
              <Button type="button" variant="danger" className="min-h-12" onClick={() => setConfirming(true)}>
                解除绑定
              </Button>
            ) : null}
          </div>
          {confirming ? (
            <div role="group" aria-label="解除绑定确认" className="space-y-2 rounded-lg border border-rule p-3">
              <p className="text-sm text-ink">解除绑定后将停止云端同步，本机数据仍可使用。</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="secondary" className="min-h-12" onClick={() => setConfirming(false)}>
                  取消
                </Button>
                <Button type="button" variant="danger" className="min-h-12" onClick={unbind}>确认解除绑定</Button>
              </div>
            </div>
          ) : null}
        </>
      ) : (
        <form className="space-y-3" onSubmit={bind}>
          <p className="text-sm text-ink-body">从 Supabase 项目的 Connect 面板获取地址和公开密钥。用已关联工作区的账号登录后，手机会开始双向同步本机记录。</p>
          <fieldset disabled={busy} className="min-w-0 space-y-3">
            <label className="block space-y-1 text-sm font-medium text-ink">
              <span>Supabase 项目地址</span>
              <Input name="projectUrl" type="url" variant="boxed" className="h-12" inputMode="url"
                defaultValue={import.meta.env.PACER_SUPABASE_URL || ''}
                autoCapitalize="none" spellCheck={false} required />
            </label>
            <label className="block space-y-1 text-sm font-medium text-ink">
              <span>Publishable Key</span>
              <Input name="publishableKey" variant="boxed" className="h-12" autoComplete="off"
                defaultValue={import.meta.env.PACER_SUPABASE_PUBLISHABLE_KEY || ''}
                autoCapitalize="none" spellCheck={false} required />
            </label>
            <label className="block space-y-1 text-sm font-medium text-ink">
              <span>登录邮箱</span>
              <Input name="email" type="email" variant="boxed" className="h-12" autoComplete="username"
                autoCapitalize="none" spellCheck={false} required />
            </label>
            <label className="block space-y-1 text-sm font-medium text-ink">
              <span>登录密码</span>
              <Input name="password" type="password" variant="boxed" className="h-12"
                autoComplete="current-password" required />
            </label>
          </fieldset>
          <Button type="submit" className="min-h-12" disabled={busy}>{busy ? '正在连接…' : '登录并连接'}</Button>
        </form>
      )}
      {feedback ? <InlineNotice tone={feedback.tone}>{feedback.text}</InlineNotice> : null}
    </section>
  );
}

async function downloadBackup(snapshot, filename) {
  const json = JSON.stringify(snapshot, null, 2);
  if (Capacitor.isPluginAvailable('DeviceWorkspaceBackup')) {
    const { saved } = await workspaceBackup.save({ filename, json });
    return saved;
  }

  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return true;
}

function WorkspaceBackupSettings() {
  const fileInput = useRef(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);

  async function exportBackup() {
    setBusy(true);
    setFeedback(null);
    try {
      const snapshot = await exportSavedWorkspace();
      const filename = `pathwise-workspace-${format(new Date(snapshot.exported_at), 'yyyyMMdd')}.json`;
      if (await downloadBackup(snapshot, filename)) {
        setFeedback({ tone: 'success', text: `已导出备份 ${filename}` });
      }
    } catch (error) {
      setFeedback({ tone: 'error', text: error.message || '无法导出备份，请重试。' });
    } finally {
      setBusy(false);
    }
  }

  async function restoreBackup(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setBusy(true);
    setFeedback(null);
    try {
      const text = await file.text();
      await importSavedWorkspace(parseJson(text, '备份文件不是有效的 JSON，请重新选择文件。'));
      setFeedback({ tone: 'success', text: '已从备份恢复本机数据。' });
    } catch (error) {
      setFeedback({ tone: 'error', text: error.message || '无法读取备份，请重新选择文件。' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={sectionClass} aria-busy={busy}>
      <h2 className={headingClass}>本地数据备份与恢复</h2>
      <p className="text-sm text-ink-body">恢复备份需要空工作区，以免覆盖本机记录。</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" className="min-h-12" disabled={busy} onClick={exportBackup}>
          导出本地备份（JSON）
        </Button>
        <Button type="button" variant="secondary" className="min-h-12" disabled={busy}
          onClick={() => fileInput.current.click()}>
          从备份恢复
        </Button>
        <input ref={fileInput} type="file" accept=".json,application/json" aria-label="选择备份文件"
          onChange={restoreBackup} disabled={busy} hidden />
      </div>
      {busy ? <p role="status" className="text-sm text-ink-body">正在处理备份…</p> : null}
      {feedback ? <InlineNotice tone={feedback.tone}>{feedback.text}</InlineNotice> : null}
    </section>
  );
}

export default function DeviceSyncSettings({ connection, syncLabel, onBindingChange }) {
  return (
    <div className="space-y-4">
      <CloudBindingSettings connection={connection} syncLabel={syncLabel} onBindingChange={onBindingChange} />
      <section className={sectionClass}>
        <h2 className={headingClass}>同步冲突处理</h2>
        <DeviceConflictList />
      </section>
      <WorkspaceBackupSettings />
    </div>
  );
}
