import * as React from 'react';
import { cn } from '@/utils/cn';

const FIELD_VARIANTS = {
  underline:
    'rounded-sm border-x-0 border-t-0 border-b border-rule bg-transparent px-0 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-ink focus:outline-none focus-visible:ring-0',
  boxed:
    'rounded-lg border border-rule bg-paper-muted/50 px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-ink focus:bg-paper focus:outline-none focus-visible:ring-1 focus-visible:ring-ink',
};

const BASE_FIELD_CLASS =
  'w-full transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium disabled:cursor-not-allowed disabled:opacity-50';

const Input = React.forwardRef(({ className, type = 'text', variant = 'underline', ...props }, ref) => {
  const variantClass = FIELD_VARIANTS[variant] || FIELD_VARIANTS.underline;

  return (
    <input
      ref={ref}
      type={type}
      className={cn(BASE_FIELD_CLASS, variant === 'boxed' ? 'h-10' : 'min-h-[2.25rem]', variantClass, className)}
      {...props}
    />
  );
});
Input.displayName = 'Input';

const Textarea = React.forwardRef(
  ({ className, variant = 'boxed', rows = 3, onKeyDown, submitOnCtrlEnter = false, ...props }, ref) => {
    const variantClass = FIELD_VARIANTS[variant] || FIELD_VARIANTS.boxed;

    // AI 输入框统一走 Ctrl/Cmd + Enter 发送，单独 Enter 只换行，避免误发送
    const handleKeyDown = submitOnCtrlEnter
      ? (event) => {
          const isSendCombo =
            event.key === 'Enter' &&
            (event.ctrlKey || event.metaKey) &&
            !event.nativeEvent?.isComposing;
          if (isSendCombo) {
            event.preventDefault();
          }
          onKeyDown?.(event);
        }
      : onKeyDown;

    return (
      <textarea
        ref={ref}
        rows={rows}
        onKeyDown={handleKeyDown}
        className={cn(BASE_FIELD_CLASS, 'min-h-[96px] leading-6', variantClass, className)}
        {...props}
      />
    );
  }
);
Textarea.displayName = 'Textarea';

const Select = React.forwardRef(({ className, variant = 'underline', children, ...props }, ref) => {
  const variantClass = FIELD_VARIANTS[variant] || FIELD_VARIANTS.underline;

  return (
    <select
      ref={ref}
      className={cn(
        BASE_FIELD_CLASS,
        variant === 'boxed' ? 'h-10' : 'min-h-[2.25rem]',
        'cursor-pointer',
        variantClass,
        className
      )}
      {...props}
    >
      {children}
    </select>
  );
});
Select.displayName = 'Select';

export { Input, Textarea, Select };
