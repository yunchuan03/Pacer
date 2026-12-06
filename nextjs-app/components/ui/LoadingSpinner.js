import { cn } from '@/utils/cn';

const SIZE_MAP = {
  sm: 'h-4 w-4 border-[1.5px]',
  md: 'h-6 w-6 border-[1.5px]',
  lg: 'h-9 w-9 border-2',
};

export default function LoadingSpinner({
  label = '正在加载...',
  message,
  size = 'md',
  className = '',
}) {
  const displayLabel = message ?? label;
  const spinnerSize = SIZE_MAP[size] || SIZE_MAP.md;

  return (
    <div className={cn('flex items-center justify-center gap-3 p-6 text-ink-muted', className)} role="status">
      <span
        aria-hidden="true"
        className={cn('animate-spin rounded-full border-ink border-t-transparent', spinnerSize)}
      />
      {displayLabel ? <span className="font-sans text-sm text-ink-body">{displayLabel}</span> : null}
    </div>
  );
}
