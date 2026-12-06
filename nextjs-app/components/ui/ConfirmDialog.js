'use client';

import React from 'react';
import { Button } from './button';
import { cn } from '@/utils/cn';

export function ConfirmDialog({
  title = '确认操作',
  description,
  message,
  confirmLabel = '确认',
  cancelLabel = '取消',
  tone = 'default',
  loading = false,
  onConfirm,
  onCancel,
  className = '',
}) {
  const bodyText = description ?? message;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      className={cn(
        'w-full max-w-md rounded-xl border border-rule bg-paper p-6 text-ink-body shadow-[0_8px_24px_-8px_rgba(35,33,30,0.12)]',
        className
      )}
    >
      <h3 id="confirm-dialog-title" className="font-display text-lg font-semibold tracking-tight text-ink">
        {title}
      </h3>
      {bodyText ? <p className="mt-2 font-sans text-sm leading-6 text-ink-body">{bodyText}</p> : null}
      <div className="mt-6 flex justify-end gap-3 border-t border-rule pt-4">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={loading}>
          {cancelLabel}
        </Button>
        <Button
          type="button"
          variant={tone === 'danger' ? 'danger' : 'primary'}
          size="sm"
          onClick={onConfirm}
          disabled={loading}
        >
          {loading ? '处理中...' : confirmLabel}
        </Button>
      </div>
    </div>
  );
}

export default ConfirmDialog;
