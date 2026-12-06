'use client';

import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { openExternalUrl } from '@/services/nativeBridge';

export default function AppUpdateDetails({ remote, onDownloaded, children }) {
  const [opening, setOpening] = useState(false);
  const [downloadError, setDownloadError] = useState(false);
  const releaseNotes = typeof remote.release_notes === 'string' ? remote.release_notes : '';

  const download = async () => {
    setOpening(true);
    const opened = await openExternalUrl(remote.download_url);
    setOpening(false);
    setDownloadError(!opened);
    if (opened) onDownloaded?.();
  };

  return (
    <div className="space-y-3">
      <p className="whitespace-pre-wrap break-words text-sm leading-6 text-ink-body">
        {releaseNotes || '暂无更新说明。'}
      </p>
      {downloadError ? <p role="alert" className="text-sm text-seal">无法打开下载链接。</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        {children}
        <Button type="button" className="min-h-12" disabled={!remote.download_url || opening} onClick={download}>
          {opening ? '正在打开…' : '前往下载'}
        </Button>
        {!remote.download_url ? <span className="text-sm text-ink-muted">暂无下载链接</span> : null}
      </div>
    </div>
  );
}
