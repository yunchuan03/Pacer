import { describe, it, expect, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Textarea } from './input';

describe('Textarea 快捷键', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('默认行为保持原样：Enter 不阻止默认行为', () => {
    const onKeyDown = vi.fn();
    render(<Textarea aria-label="普通输入" onKeyDown={onKeyDown} />);

    const notPrevented = fireEvent.keyDown(screen.getByLabelText('普通输入'), { key: 'Enter' });
    expect(notPrevented).toBe(true);
    expect(onKeyDown).toHaveBeenCalledTimes(1);
  });

  it('submitOnCtrlEnter 时 Enter 只换行，Ctrl/Cmd + Enter 才触发提交', () => {
    const onSubmit = vi.fn();
    render(
      <Textarea
        aria-label="AI 输入"
        submitOnCtrlEnter
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            onSubmit();
          }
        }}
      />
    );

    const textarea = screen.getByLabelText('AI 输入');

    // 单独 Enter：不拦截默认行为（即允许换行），也不提交
    expect(fireEvent.keyDown(textarea, { key: 'Enter' })).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();

    // Shift + Enter：同样只是换行
    expect(fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: true })).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();

    // Ctrl + Enter：拦截默认行为并提交
    expect(fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true })).toBe(false);
    expect(onSubmit).toHaveBeenCalledTimes(1);

    // Cmd + Enter（macOS）同样提交
    expect(fireEvent.keyDown(textarea, { key: 'Enter', metaKey: true })).toBe(false);
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });
});
