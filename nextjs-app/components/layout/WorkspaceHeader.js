'use client';

import { cn } from '@/utils/cn';

export default function WorkspaceHeader({
  eyebrow,
  title,
  description,
  actions = null,
  align = 'between',
  className = '',
}) {
  const headerClasses =
    align === 'start'
      ? 'flex flex-col gap-4'
      : 'flex flex-col gap-4 md:flex-row md:items-end md:justify-between';

  return (
    <header className={cn('border-b border-rule pb-5', className)}>
      <div className={headerClasses}>
        <div className="max-w-3xl space-y-1.5">
          {eyebrow ? (
            <p className="font-sans text-xs tracking-[0.04em] text-ink-muted">{eyebrow}</p>
          ) : null}
          <h1 className="font-display text-2xl font-semibold tracking-tight text-ink md:text-3xl">
            {title}
          </h1>
          {description ? (
            <p className="max-w-2xl text-sm leading-6 text-ink-body">{description}</p>
          ) : null}
        </div>
        {actions ? <div className="shrink-0">{actions}</div> : null}
      </div>
    </header>
  );
}
