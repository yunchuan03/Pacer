'use client';

import React, { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import InlineNotice from '@/components/ui/InlineNotice';
import MobileBottomSheet from './MobileBottomSheet';

export default function MobileEditorSheet({ title, onClose, onSave, children, extra }) {
  const formId = useId();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (saving) return;
    const fields = new FormData(event.currentTarget);
    setSaving(true);
    setError('');
    try {
      await onSave(fields);
      onClose();
    } catch (err) {
      setError(err?.message || '保存失败，请重试。');
    } finally {
      setSaving(false);
    }
  };

  return (
    <MobileBottomSheet
      open
      title={title}
      onClose={saving ? undefined : onClose}
      footer={
        <Button type="submit" form={formId} variant="primary" disabled={saving} className="min-h-11 w-full">
          {saving ? '保存中…' : '保存'}
        </Button>
      }
    >
      <form id={formId} onSubmit={handleSubmit}>
        <fieldset disabled={saving} className="min-w-0 space-y-3 text-sm text-ink">
          {children}
          {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
        </fieldset>
      </form>
      {extra}
    </MobileBottomSheet>
  );
}
