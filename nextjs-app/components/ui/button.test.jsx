import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import { Button } from '@/components/ui/button';
import { cn } from '@/utils/cn';

describe('cn', () => {
  it('merges class names', () => {
    expect(cn('px-2', 'px-4', 'text-sm')).toBe('px-4 text-sm');
  });
});

describe('Button', () => {
  it('renders primary md button with rounded-lg and focus-visible ring by default', () => {
    render(<Button>保存</Button>);
    const button = screen.getByRole('button', { name: '保存' });

    expect(button).toHaveClass('bg-ink', 'text-paper', 'rounded-lg', 'px-4', 'py-2', 'text-sm', 'focus-visible:ring-1');
  });

  it('supports secondary, ghost, and danger variants and sm/icon sizes', () => {
    const { rerender } = render(
      <Button variant="secondary" size="sm">
        次级动作
      </Button>
    );
    expect(screen.getByRole('button', { name: '次级动作' })).toHaveClass('border-ink', 'text-ink', 'px-3', 'py-1.5', 'text-xs');

    rerender(
      <Button variant="ghost" size="icon" aria-label="关闭">
        ×
      </Button>
    );
    expect(screen.getByRole('button', { name: '关闭' })).toHaveClass('border-transparent', 'h-8', 'w-8', 'p-0');

    rerender(<Button variant="danger">删除</Button>);
    expect(screen.getByRole('button', { name: '删除' })).toHaveClass('text-seal', 'hover:bg-seal-soft');
  });

  it('fires onClick when enabled and blocks when disabled', () => {
    const onClick = vi.fn();
    const { rerender } = render(<Button onClick={onClick}>提交</Button>);
    fireEvent.click(screen.getByRole('button', { name: '提交' }));
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(
      <Button onClick={onClick} disabled>
        提交
      </Button>
    );
    const button = screen.getByRole('button', { name: '提交' });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
