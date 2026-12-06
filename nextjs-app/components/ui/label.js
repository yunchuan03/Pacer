import * as React from 'react';
import { cn } from '@/utils/cn';

const Label = React.forwardRef(({ className, ...props }, ref) => (
  <label
    ref={ref}
    className={cn(
      'block font-sans text-xs font-medium tracking-[0.08em] text-ink-muted peer-disabled:cursor-not-allowed peer-disabled:opacity-70',
      className
    )}
    {...props}
  />
));
Label.displayName = 'Label';

export { Label };
export default Label;
