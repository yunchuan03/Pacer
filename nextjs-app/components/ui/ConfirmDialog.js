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
  confirmDisabled = false,
  modal = false,
  children,
  onConfirm,
  onCancel,
  className = '',
}) {
  const bodyText = description ?? message;
  const titleId = React.useId();
  const dialogRef = React.useRef(null);
  const Container = modal ? 'dialog' : 'div';

  // Standalone dialogs use the browser's top layer, focus management and Escape handling.
  React.useEffect(() => {
    if (!modal) return undefined;
    const dialog = dialogRef.current;
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute('open', '');
    return () => dialog.close?.();
  }, [modal]);

  return (
    <Container
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onCancel={modal ? (event) => {
        event.preventDefault();
        if (!loading) onCancel?.();
      } : undefined}
      className={cn(
        'w-full max-w-md rounded-xl border border-rule bg-paper p-6 text-ink-body shadow-[0_8px_24px_-8px_rgba(35,33,30,0.12)]',
        modal && 'm-auto max-h-[85dvh] w-[calc(100%-2rem)] overflow-y-auto overscroll-contain p-5 backdrop:bg-ink/45 sm:p-6',
        className
      )}
    >
      <h3 id={titleId} className="font-display text-lg font-semibold tracking-tight text-ink">
        {title}
      </h3>
      {bodyText ? <p className="mt-2 font-sans text-sm leading-6 text-ink-body">{bodyText}</p> : null}
      {children}
      <div className="mt-6 flex justify-end gap-3 border-t border-rule pt-4">
        <Button type="button" variant="ghost" size={modal ? 'md' : 'sm'} className={modal ? 'min-h-11' : ''} onClick={onCancel} disabled={loading}>
          {cancelLabel}
        </Button>
        <Button
          type="button"
          variant={tone === 'danger' ? 'danger' : 'primary'}
          size={modal ? 'md' : 'sm'}
          className={modal ? 'min-h-11' : ''}
          onClick={onConfirm}
          disabled={loading || confirmDisabled}
        >
          {loading ? '处理中...' : confirmLabel}
        </Button>
      </div>
    </Container>
  );
}

export default ConfirmDialog;
