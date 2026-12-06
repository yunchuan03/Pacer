'use client';

import { cn } from '@/utils/cn';

export function PanelSection({
  eyebrow,
  title,
  description,
  children,
  className = '',
}) {
  return (
    <section className={cn('space-y-3', className)}>
      {(eyebrow || title || description) ? (
        <div className="space-y-1.5 border-b border-rule pb-3">
          {eyebrow ? (
            <p className="font-sans text-xs tracking-[0.04em] text-ink-muted">{eyebrow}</p>
          ) : null}
          {title ? (
            <h2 className="font-display text-lg font-semibold tracking-tight text-ink md:text-xl">
              {title}
            </h2>
          ) : null}
          {description ? <p className="text-sm leading-6 text-ink-body">{description}</p> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function PanelList({ children, className = '' }) {
  return <div className={cn('space-y-1', className)}>{children}</div>;
}

export function PanelNavButton({
  active = false,
  children,
  className = '',
  type = 'button',
  ...props
}) {
  return (
    <button
      type={type}
      {...props}
      aria-current={active ? 'true' : undefined}
      className={cn(
        'w-full rounded-r-md border-b border-rule py-2.5 pl-3 pr-2 text-left text-sm transition-colors',
        active
          ? 'border-l-2 border-l-seal bg-paper-muted/60 font-medium text-ink'
          : 'border-l-2 border-l-transparent text-ink-body hover:bg-paper-muted/40 hover:text-ink',
        className
      )}
    >
      {children}
    </button>
  );
}
