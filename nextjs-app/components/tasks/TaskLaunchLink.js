'use client';

import React, { useEffect, useId, useState } from 'react';
import { FiExternalLink } from 'react-icons/fi';
import { isNativeCapacitor } from '@/services/nativeBridge';
import { updateTaskLaunchLink } from '@/services/taskService';

const blockedSchemes = new Set([
  'about:', 'blob:', 'chrome:', 'chrome-extension:', 'content:', 'data:', 'devtools:', 'file:',
  'ftp:', 'intent:', 'jar:', 'javascript:', 'ms-appinstaller:', 'resource:', 'vbscript:', 'view-source:',
]);
const linkClass = 'inline-flex min-h-10 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-ink underline decoration-rule underline-offset-4 hover:decoration-ink focus-visible:outline focus-visible:outline-2';
const inputClass = 'block w-full rounded-md border border-rule bg-paper px-3 py-2 text-sm text-ink';

function parseLaunchUrl(value) {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9+.-]*:\/\//i.test(value) || /[\s\\\x00-\x1f\x7f]/.test(value)) {
    return null;
  }
  try {
    const url = new URL(value);
    return blockedSchemes.has(url.protocol) || url.username || url.password ? null : url;
  } catch {
    return null;
  }
}

const isWebUrl = (url) => url && ['http:', 'https:'].includes(url.protocol);

export function TaskLaunchActions({ link }) {
  const [error, setError] = useState('');
  const url = parseLaunchUrl(link?.url);
  const fallback = parseLaunchUrl(link?.fallback_url);
  if (!url) return null;

  async function openApp(event, primary, backup) {
    if (!isNativeCapacitor()) return;
    event.preventDefault();
    setError('');
    try {
      const { AppLauncher } = await import('@capacitor/app-launcher');
      const result = await AppLauncher.openUrl({ url: primary }).catch(() => null);
      if (result?.completed) return;
      if (backup) {
        const result = await AppLauncher.openUrl({ url: backup });
        if (result?.completed) return;
      }
    } catch {
      // Keep the configured fallback available as a separate link.
    }
    setError('无法打开，请检查 App 是否已安装或链接能否访问。');
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-1">
        <a
          href={link.url}
          target={isWebUrl(url) ? '_blank' : undefined}
          rel="noreferrer"
          onClick={(event) => openApp(event, link.url, isWebUrl(fallback) ? fallback.href : null)}
          className={linkClass}
        >
          <FiExternalLink aria-hidden="true" /> {isWebUrl(url) ? '打开链接' : '打开 App'}
        </a>
        {isWebUrl(fallback) ? (
          <a href={fallback.href} target="_blank" rel="noreferrer" className={linkClass}
            onClick={(event) => openApp(event, fallback.href)}>打开网页版</a>
        ) : null}
      </div>
      {error ? <p role="status" className="text-xs text-seal">{error}</p> : null}
    </div>
  );
}

export function TaskLaunchControl({ task, onSaved }) {
  const labelId = useId();
  const [saved, setSaved] = useState(null);
  const [editing, setEditing] = useState(false);
  const [url, setUrl] = useState('');
  const [fallbackUrl, setFallbackUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const incomingLinkKey = JSON.stringify(task.launch_link ?? null);
  const link = saved?.incomingLinkKey === incomingLinkKey ? saved.link : task.launch_link;
  useEffect(() => { setSaved(null); }, [task.id, incomingLinkKey]);

  if (!task.id) return null;

  function toggleEditor() {
    setUrl(link?.url || '');
    setFallbackUrl(link?.fallback_url || '');
    setError('');
    setEditing(!editing);
  }

  async function save(nextLink) {
    setSaving(true);
    setError('');
    try {
      const { data, error } = await updateTaskLaunchLink(task.id, nextLink);
      if (error || !data) {
        setError(typeof error === 'string' ? error : '保存失败，请稍后重试。');
        return;
      }
      setSaved({ incomingLinkKey, link: data.url ? data : null });
      setEditing(false);
      onSaved?.();
    } catch {
      setError('保存失败，请稍后重试。');
    } finally {
      setSaving(false);
    }
  }

  function submit(event) {
    event.preventDefault();
    const primary = url.trim();
    const fallback = fallbackUrl.trim();
    if (!parseLaunchUrl(primary) || (fallback && !isWebUrl(parseLaunchUrl(fallback)))) {
      setError('请输入 App 深链接或网页链接，备用链接仅支持 HTTP 或 HTTPS。');
      return;
    }
    void save({ url: primary, fallback_url: fallback || null });
  }

  return (
    <div>
      <div className="flex flex-wrap items-start">
        <TaskLaunchActions link={link} />
        <button type="button" className={linkClass} aria-expanded={editing} onClick={toggleEditor} disabled={saving}>
          {editing ? '收起' : link ? '编辑启动链接' : '添加启动链接'}
        </button>
      </div>
      {editing ? (
        <form onSubmit={submit} className="max-w-md space-y-2 rounded-md border border-rule px-3 py-2">
          <label htmlFor={labelId} className="block text-xs text-ink">App 深链接或网页链接</label>
          <input id={labelId} className={inputClass} value={url} onChange={(event) => setUrl(event.target.value)}
            placeholder="obsidian://open 或 https://…" maxLength={2048} autoCapitalize="none" spellCheck={false} required />
          <label htmlFor={`${labelId}-fallback`} className="block text-xs text-ink">备用网页链接（可选）</label>
          <input id={`${labelId}-fallback`} className={inputClass} value={fallbackUrl}
            onChange={(event) => setFallbackUrl(event.target.value)} placeholder="https://…" maxLength={2048}
            autoCapitalize="none" spellCheck={false} />
          {error ? <p role="alert" className="text-xs text-seal">{error}</p> : null}
          <div className="flex items-center gap-2">
            <button type="submit" className="min-h-10 rounded-md bg-ink px-3 text-sm text-paper disabled:opacity-50" disabled={saving}>
              {saving ? '保存中…' : '保存'}
            </button>
            {link ? <button type="button" className={linkClass} disabled={saving} onClick={() => void save(null)}>移除链接</button> : null}
          </div>
        </form>
      ) : null}
    </div>
  );
}
