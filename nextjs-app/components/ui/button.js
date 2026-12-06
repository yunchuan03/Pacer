import * as React from 'react';
import { cn } from '@/utils/cn';

const VARIANT_CLASSES = {
  primary: 'border-ink bg-ink text-paper hover:bg-ink/90',
  secondary: 'border-ink bg-transparent text-ink hover:bg-ink hover:text-paper',
  ghost: 'border-transparent bg-transparent text-ink-body hover:bg-paper-muted hover:text-ink',
  danger: 'border-seal/40 bg-transparent text-seal hover:bg-seal-soft',
  destructive: 'border-seal/40 bg-transparent text-seal hover:bg-seal-soft',
};

const SIZE_CLASSES = {
  sm: 'px-3 py-1.5 text-xs',
  md: 'px-4 py-2 text-sm',
  icon: 'h-8 w-8 p-0',
};

export const Button = React.forwardRef(
  ({ children, variant = 'primary', size = 'md', className, ...props }, ref) => {
    const variantClass = VARIANT_CLASSES[variant] || VARIANT_CLASSES.primary;
    const sizeClass = SIZE_CLASSES[size] || SIZE_CLASSES.md;

    return (
      <button
        ref={ref}
        className={cn(
          'inline-flex items-center justify-center gap-1.5 rounded-lg border font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink focus-visible:ring-offset-1 focus-visible:ring-offset-paper disabled:cursor-not-allowed disabled:opacity-50',
          variantClass,
          sizeClass,
          className
        )}
        {...props}
      >
        {children}
      </button>
    );
  }
);
Button.displayName = 'Button';

export default Button;
