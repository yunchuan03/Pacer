import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import InlineNotice from '@/components/ui/InlineNotice';
import MobileBottomSheet from '@/features/mobile/components/MobileBottomSheet';
import { getDeviceConflicts, resolveDeviceConflict, triggerDeviceSyncNow } from './deviceSync';
import { getDeviceSyncProvider } from './deviceSyncProviders';

export function DeviceConflictList() {
  const [conflicts, setConflicts] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [resolveError, setResolveError] = useState(false);
  const [resolving, setResolving] = useState(false);

  useEffect(() => {
    let active = true;
    let latest = 0;

    async function refresh() {
      const request = ++latest;
      try {
        const items = await getDeviceConflicts();
        if (!active || request !== latest) return;
        setConflicts(items);
        setLoadError(false);
      } catch {
        if (active && request === latest) setLoadError(true);
      }
    }

    window.addEventListener('pathwise:workspace-synced', refresh);
    window.addEventListener('pathwise:workspace-saved', refresh);
    void refresh();
    return () => {
      active = false;
      window.removeEventListener('pathwise:workspace-synced', refresh);
      window.removeEventListener('pathwise:workspace-saved', refresh);
    };
  }, []);

  async function resolve(key, useDevice) {
    setResolving(true);
    setResolveError(false);
    try {
      await resolveDeviceConflict(key, useDevice);
    } catch {
      setResolveError(true);
    } finally {
      setResolving(false);
    }
  }

  if (loadError) return <InlineNotice tone="error">无法读取同步冲突，请重新打开此页面。</InlineNotice>;
  if (!conflicts) return <p role="status" className="text-sm text-ink-body">正在读取同步冲突…</p>;
  if (!conflicts.length) return <p role="status" className="text-sm text-ink-body">没有待确认的冲突。</p>;

  return (
    <>
      <ul className="space-y-2">
        {conflicts.map(({ key, tableLabel, title, isDeleted }) => (
          <li key={key} className="space-y-2 rounded-lg border border-rule bg-paper-muted/50 p-3">
            <div>
              <p className="text-sm text-ink-body">
                {tableLabel}{isDeleted ? ' · 本机已删除' : ''}
              </p>
              <p className="break-words text-sm font-medium text-ink">{title}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" className="min-h-12" disabled={resolving}
                onClick={() => resolve(key, true)}>
                保留本机修改
              </Button>
              <Button type="button" variant="secondary" className="min-h-12" disabled={resolving}
                onClick={() => resolve(key, false)}>
                采用云端版本
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {resolveError ? <InlineNotice tone="error">无法处理此冲突，请重试。</InlineNotice> : null}
    </>
  );
}

export default function DeviceConflictSheet({ open, onClose, connection, syncLabel }) {
  const content = useRef(null);
  const connected = Boolean(getDeviceSyncProvider(connection));

  useEffect(() => {
    if (!open) return undefined;
    const previousFocus = document.activeElement;
    content.current.focus();
    return () => previousFocus?.focus?.();
  }, [open]);

  return (
    <MobileBottomSheet open={open} title="同步状态" onClose={onClose}>
      {open ? (
        <div ref={content} tabIndex={-1} className="space-y-4">
          <div className="space-y-2">
            <p role="status" className="text-sm font-medium text-ink">
              {connected ? syncLabel : '尚未绑定云端工作区'}
            </p>
            {connected ? (
              <Button type="button" variant="secondary" className="min-h-12" onClick={triggerDeviceSyncNow}>
                立即同步
              </Button>
            ) : null}
          </div>
          <section className="space-y-2 border-t border-rule pt-3">
            <h3 className="text-sm font-semibold text-ink">待确认的同步冲突</h3>
            <DeviceConflictList />
          </section>
        </div>
      ) : null}
    </MobileBottomSheet>
  );
}
