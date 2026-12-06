import React from 'react';
import { cn } from '@/utils/cn';

const TONE_CLASSES = {
  info: 'border-slate-ink/30 bg-slate-ink-soft text-slate-ink',
  success: 'border-moss/30 bg-moss-soft text-moss',
  warning: 'border-ochre/30 bg-ochre-soft text-ochre',
  error: 'border-seal/30 bg-seal-soft text-seal',
};

export function InlineNotice({
  tone = 'info',
  title,
  children,
  action = null,
  onDismiss = null,
  className = '',
}) {
  const toneClass = TONE_CLASSES[tone] || TONE_CLASSES.info;

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn('rounded-lg border px-3.5 py-2.5 font-sans text-sm leading-6', toneClass, className)}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          {title ? <p className="font-medium text-ink">{title}</p> : null}
          {children ? <div>{children}</div> : null}
        </div>
        {(action || onDismiss) ? (
          <div className="flex shrink-0 items-center gap-2">
            {action}
            {onDismiss ? (
              <button
                type="button"
                onClick={onDismiss}
                className="rounded-md px-1.5 py-0.5 text-xs underline-offset-2 hover:underline"
              >
                关闭
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default InlineNotice;
