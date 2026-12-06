import React from 'react';
import { cn } from '@/utils/cn';

const TONE_CLASSES = {
  neutral: 'border-rule bg-paper-muted text-ink-body',
  seal: 'border-seal/30 bg-seal-soft text-seal',
  moss: 'border-moss/30 bg-moss-soft text-moss',
  ochre: 'border-ochre/30 bg-ochre-soft text-ochre',
  'slate-ink': 'border-slate-ink/30 bg-slate-ink-soft text-slate-ink',
};

const DOT_CLASSES = {
  neutral: 'bg-ink-muted',
  seal: 'bg-seal',
  moss: 'bg-moss',
  ochre: 'bg-ochre',
  'slate-ink': 'bg-slate-ink',
};

export function StatusBadge({
  tone = 'neutral',
  dot = false,
  children,
  className = '',
  ...props
}) {
  const toneClass = TONE_CLASSES[tone] || TONE_CLASSES.neutral;
  const dotClass = DOT_CLASSES[tone] || DOT_CLASSES.neutral;

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-sans text-xs font-medium leading-5',
        toneClass,
        className
      )}
      {...props}
    >
      {dot ? <span aria-hidden="true" className={cn('h-1.5 w-1.5 rounded-full', dotClass)} /> : null}
      <span>{children}</span>
    </span>
  );
}

export default StatusBadge;
