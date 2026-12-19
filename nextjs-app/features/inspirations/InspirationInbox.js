'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import WorkspaceHeader from '@/components/layout/WorkspaceHeader';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { useOptionalLayout } from '@/context/LayoutContext';
import usePersistedDraft from '@/hooks/usePersistedDraft';
import { getConfiguredUserId, getDeviceWorkspaceTransport } from '@/services/http';
import { captureInspirationFragment, organizeInboxFragments } from '@/services/inspirationService';
import { aiDraftKeys } from '@/utils/aiDraftStore';
import InspirationRecords from './InspirationRecords';
import ModelRecovery from '@/components/ai/ModelRecovery';

const OfflineInspiration = registerPlugin('OfflineInspiration');

export default function InspirationInbox({ actions, onOrganizeInbox, modelSettings } = {}) {
  const setRightSidebarContent = useOptionalLayout()?.setRightSidebarContent;
  const { value, setValue, clear } = usePersistedDraft(
    aiDraftKeys.inspirationCaptureDraft(getConfiguredUserId()), { syncCloud: false }
  );
  const [saving, setSaving] = useState(false);
  const [captureError, setCaptureError] = useState('');
  const [captureVersion, setCaptureVersion] = useState(0);
  const [notice, setNotice] = useState('');
  const [canOpenOffline, setCanOpenOffline] = useState(false);
  const [organizing, setOrganizing] = useState(false);
  const [organizeError, setOrganizeError] = useState('');
  const [organizeNotice, setOrganizeNotice] = useState('');
  const savingRef = useRef(false);
  const organizingRef = useRef(false);

  useEffect(() => {
    if (!setRightSidebarContent) return;
    setRightSidebarContent({ component: InspirationRecords, props: { captureVersion } });
    return () => setRightSidebarContent(null);
  }, [captureVersion, setRightSidebarContent]);

  useEffect(() => {
    setCanOpenOffline(!getDeviceWorkspaceTransport() && Capacitor.isPluginAvailable('OfflineInspiration'));
  }, []);

  async function capture(event) {
    event.preventDefault();
    const content = value.trim();
    if (!content || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setCaptureError('');
    setNotice('');
    try {
      const { data, error } = await captureInspirationFragment(content);
      if (error || !data) {
        setCaptureError(typeof error === 'string' ? error : '保存失败，请重试。');
        return;
      }
      clear();
      setNotice('已记下灵感');
      setCaptureVersion((version) => version + 1);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function organizeInbox() {
    if (organizingRef.current) return;
    organizingRef.current = true;
    setOrganizing(true);
    setOrganizeError('');
    setOrganizeNotice('');
    try {
      if (typeof onOrganizeInbox === 'function') {
        const reply = await onOrganizeInbox();
        setOrganizeNotice(`${reply ?? ''}`.trim() || '已整理完成');
      } else {
        const { data, error } = await organizeInboxFragments();
        if (error || !data) {
          setOrganizeError(typeof error === 'string' ? error : 'AI 整理失败，请重试。');
          return;
        }
        const organizedCount = Number(data.organized_count) || 0;
        setOrganizeNotice(
          data.message || (organizedCount > 0 ? `已整理 ${organizedCount} 条灵感` : '当前没有待整理的灵感碎片。')
        );
      }
      setCaptureVersion((version) => version + 1);
    } catch (cause) {
      setOrganizeError(cause?.message || 'AI 整理失败，请重试。');
    } finally {
      organizingRef.current = false;
      setOrganizing(false);
    }
  }

  return (
    <div className="w-full space-y-5">
      <WorkspaceHeader
        title="灵感碎片"
        actions={actions ?? (
          <div className="flex flex-wrap items-center gap-2">
            {canOpenOffline ? (
              <Button type="button" variant="secondary" onClick={() => {
                OfflineInspiration.open().catch(() => setCaptureError('无法打开手机离线记录'));
              }}>
                手机离线记录
              </Button>
            ) : null}
            <Button type="button" variant="primary" disabled={organizing}
              onClick={() => void organizeInbox()}>
              {organizing ? '整理中…' : 'AI 整理'}
            </Button>
          </div>
        )}
      />

      <ModelRecovery error={organizeError} retry={organizeInbox} settings={modelSettings} />
      {organizeNotice ? <p role="status" className="text-sm text-moss">{organizeNotice}</p> : null}

      <form onSubmit={capture} className="space-y-3 rounded-xl border border-rule bg-paper-muted/30 p-4 md:p-5">
        <label htmlFor="inspiration-capture" className="block text-sm font-medium text-ink">快速记录</label>
        <Textarea
          id="inspiration-capture"
          className="block resize-y bg-paper"
          rows={5}
          maxLength={4000}
          placeholder="一个点子、一句话，或一个想追下去的问题"
          value={value}
          disabled={saving}
          onChange={(event) => setValue(event.target.value)}
        />
        {captureError ? <InlineNotice tone="error">{captureError}</InlineNotice> : null}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" className="min-h-11" disabled={saving || !value.trim()}>
            {saving ? '保存中…' : '记下灵感'}
          </Button>
          {notice ? <span role="status" className="text-sm text-moss">{notice}</span> : null}
        </div>
      </form>

      {!setRightSidebarContent ? <InspirationRecords captureVersion={captureVersion} swipeActions /> : null}
    </div>
  );
}
