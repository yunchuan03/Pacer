'use client';

import React, { useEffect } from 'react';
import { FiX } from 'react-icons/fi';
import { cn } from '@/utils/cn';

/**
 * 移动端统一底部抽屉（Bottom Sheet）。
 * 替代桌面端右栏堆叠与溢出弹窗，支持遮罩点击、Esc 关闭与内部独立滚动。
 */
export default function MobileBottomSheet({
  open = false,
  title = '',
  subtitle = '',
  onClose,
  children,
  footer = null,
  className = '',
}) {
  useEffect(() => {
    if (!open || typeof window === 'undefined') {
      return undefined;
    }
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        onClose?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title || '底部抽屉'}
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 backdrop-blur-[1px]"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose?.();
        }
      }}
    >
      <div
        className={cn(
          'flex max-h-[84dvh] w-full max-w-lg flex-col rounded-t-2xl border-t border-rule bg-paper shadow-2xl',
          className
        )}
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
      >
        <div className="flex justify-center pt-2.5 pb-1">
          <span aria-hidden="true" className="h-1 w-10 rounded-full bg-rule" />
        </div>

        <div className="flex items-start justify-between gap-3 border-b border-rule px-4 pb-3 pt-1">
          <div className="min-w-0">
            {title ? (
              <h2 className="font-display text-base font-semibold text-ink">{title}</h2>
            ) : null}
            {subtitle ? (
              <p className="mt-0.5 text-xs text-ink-muted">{subtitle}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => onClose?.()}
            aria-label="关闭抽屉"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-paper-muted hover:text-ink"
          >
            <FiX className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">{children}</div>

        {footer ? (
          <div className="border-t border-rule bg-paper px-4 py-3">{footer}</div>
        ) : null}
      </div>
    </div>
  );
}
