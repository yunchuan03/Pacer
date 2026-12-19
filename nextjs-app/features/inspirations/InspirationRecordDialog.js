'use client';

import React, { useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { Input, Textarea } from '@/components/ui/input';
import { deleteInspirationFragment, updateInspirationFragment } from '@/services/inspirationService';

export default function InspirationRecordDialog({ item, deleting, onCancel, onSaved }) {
  const originalTags = (item.tags ?? []).join('，');
  const [content, setContent] = useState(item.content);
  const [summary, setSummary] = useState(item.summary ?? '');
  const [tags, setTags] = useState(originalTags);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);

  const changes = {};
  if (content.trim() !== item.content) changes.content = content.trim();
  if (item.summary && summary.trim() !== item.summary) changes.summary = summary.trim();
  if (tags !== originalTags) {
    changes.tags = [...new Set(tags.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean))];
  }
  const invalidTags = changes.tags?.length > 8 || changes.tags?.some((tag) => tag.length > 40);
  const canSave = deleting || (content.trim() && (!item.summary || summary.trim()) &&
    !invalidTags && Object.keys(changes).length > 0);

  async function submit() {
    if (submitting.current || !canSave) return;
    submitting.current = true;
    setSaving(true);
    setError('');
    try {
      const result = deleting
        ? await deleteInspirationFragment(item.id, item.updated_at)
        : await updateInspirationFragment(item.id, changes, item.updated_at);
      if (result.error || (!deleting && !result.data)) {
        setError(typeof result.error === 'string' ? result.error : '操作失败，请检查内容后重试。');
        return;
      }
      onSaved(deleting ? null : result.data);
    } catch {
      setError('操作失败，请重试。');
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return (
    <ConfirmDialog
      modal
      title={deleting ? '删除这条灵感？' : '编辑灵感'}
      description={deleting ? '删除后无法撤销，已连接的设备也会同步删除。' : null}
      tone={deleting ? 'danger' : 'default'}
      confirmLabel={deleting ? '确认删除' : '保存修改'}
      loading={saving}
      confirmDisabled={!canSave}
      onConfirm={submit}
      onCancel={onCancel}
    >
      {deleting ? (
        <p className="mt-4 line-clamp-4 whitespace-pre-wrap break-words rounded-lg bg-paper-muted px-3 py-2 text-sm leading-6">
          {item.content}
        </p>
      ) : (
        <fieldset disabled={saving} className="mt-4 min-w-0 space-y-3 text-sm">
          <label className="block space-y-1.5">
            <span className="flex justify-between font-medium text-ink">
              灵感原文
              <span aria-hidden="true" className="text-xs font-normal tabular-nums text-ink-muted">{content.length}/4000</span>
            </span>
            <Textarea rows={6} maxLength={4000} value={content} onChange={(event) => setContent(event.target.value)}
              className="resize-y bg-paper" />
          </label>
          {item.summary ? (
            <>
              <label className="block space-y-1.5">
                <span className="font-medium text-ink">摘要</span>
                <Textarea rows={2} maxLength={500} value={summary} onChange={(event) => setSummary(event.target.value)}
                  className="min-h-[72px] resize-y bg-paper" />
              </label>
              <label className="block space-y-1.5">
                <span className="font-medium text-ink">标签</span>
                <Input variant="boxed" placeholder="用逗号分隔标签" value={tags} onChange={(event) => setTags(event.target.value)}
                  className="h-11 bg-paper" />
              </label>
              {invalidTags ? <InlineNotice tone="error">最多 8 个标签，每个不超过 40 个字。</InlineNotice> : null}
            </>
          ) : null}
        </fieldset>
      )}
      {error ? <InlineNotice tone="error" className="mt-3">{error}</InlineNotice> : null}
    </ConfirmDialog>
  );
}
