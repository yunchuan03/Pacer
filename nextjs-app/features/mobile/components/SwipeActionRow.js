'use client';

import React, { useEffect, useRef, useState } from 'react';
import { cn } from '@/utils/cn';

const ACTION_BUTTON_WIDTH = 76;
const HORIZONTAL_LOCK_THRESHOLD = 10;
const SNAP_OPEN_RATIO = 0.35;

/**
 * 移动端左滑操作行组件（仅左滑露出右侧操作区，减少单手误触）。
 *
 * - 左滑超过阈值自动吸附展开，右滑或点击卡片前景自动收起；
 * - 纵向滚动优先放行，不干扰列表滑动；
 * - 兼容触屏（touch）与桌面调试（pointer）。
 */
export default function SwipeActionRow({
  children,
  actions = [],
  isOpen = false,
  onOpenChange = null,
  className = '',
}) {
  const maxRevealWidth = actions.length * ACTION_BUTTON_WIDTH;
  const [offsetX, setOffsetX] = useState(isOpen ? -maxRevealWidth : 0);
  const [dragging, setDragging] = useState(false);
  const offsetRef = useRef(isOpen ? -maxRevealWidth : 0);
  const rowRef = useRef(null);

  const gestureRef = useRef({
    active: false,
    locked: null, // 'horizontal' | 'vertical' | null
    startX: 0,
    startY: 0,
    baseOffset: 0,
    didSwipe: false,
  });

  useEffect(() => {
    if (!gestureRef.current.active) {
      const next = isOpen ? -maxRevealWidth : 0;
      offsetRef.current = next;
      setOffsetX(next);
    }
  }, [isOpen, maxRevealWidth]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const closeOutside = (event) => {
      if (!rowRef.current?.contains(event.target)) onOpenChange?.(false);
    };
    document.addEventListener('pointerdown', closeOutside, true);
    return () => document.removeEventListener('pointerdown', closeOutside, true);
  }, [isOpen, onOpenChange]);

  const setOpenState = (nextOpen) => {
    const next = nextOpen ? -maxRevealWidth : 0;
    offsetRef.current = next;
    setOffsetX(next);
    onOpenChange?.(nextOpen);
  };

  const beginDrag = (clientX, clientY) => {
    if (maxRevealWidth <= 0) return;
    gestureRef.current = {
      active: true,
      locked: null,
      startX: clientX,
      startY: clientY,
      baseOffset: isOpen ? -maxRevealWidth : 0,
      didSwipe: false,
    };
  };

  const moveDrag = (clientX, clientY) => {
    const state = gestureRef.current;
    if (!state.active) return;

    const dx = clientX - state.startX;
    const dy = clientY - state.startY;

    if (state.locked === null) {
      if (Math.abs(dx) < HORIZONTAL_LOCK_THRESHOLD && Math.abs(dy) < HORIZONTAL_LOCK_THRESHOLD) {
        return;
      }
      if (Math.abs(dx) > Math.abs(dy) * 1.15) {
        // 仅允许左滑打开，或已打开时右滑复位
        if (dx < 0 || state.baseOffset < 0) {
          state.locked = 'horizontal';
          setDragging(true);
        } else {
          state.locked = 'vertical';
          return;
        }
      } else {
        state.locked = 'vertical';
        return;
      }
    }

    if (state.locked !== 'horizontal') {
      return;
    }

    state.didSwipe = true;
    const rawOffset = state.baseOffset + dx;
    const clamped = Math.max(-maxRevealWidth, Math.min(0, rawOffset));
    offsetRef.current = clamped;
    setOffsetX(clamped);
  };

  const endDrag = (cancelled = false) => {
    const state = gestureRef.current;
    if (!state.active) return;
    const wasHorizontal = state.locked === 'horizontal';
    state.active = false;
    state.locked = null;
    setDragging(false);

    if (!wasHorizontal) {
      return;
    }

    const travelled = Math.abs(offsetRef.current - state.baseOffset);
    const toggle = !cancelled && travelled >= maxRevealWidth * SNAP_OPEN_RATIO;
    setOpenState(toggle ? state.baseOffset === 0 : isOpen);
  };

  const handleTouchStart = (event) => {
    if (event.touches.length !== 1) return endDrag(true);
    const touch = event.touches?.[0];
    if (!touch) return;
    beginDrag(touch.clientX, touch.clientY);
  };

  const handleTouchMove = (event) => {
    const touch = event.touches?.[0];
    if (!touch) return;
    // touch-pan-y leaves vertical scrolling to the browser, including passive touch listeners.
    moveDrag(touch.clientX, touch.clientY);
  };

  const handlePointerDown = (event) => {
    // Touchscreens also emit pointer events. Track each gesture only once.
    if (event.pointerType === 'touch' || event.button !== 0 || event.isPrimary === false) return;
    beginDrag(event.clientX, event.clientY);
    event.target.setPointerCapture?.(event.pointerId);
  };

  const handleForegroundClickCapture = (event) => {
    if (gestureRef.current.didSwipe) {
      gestureRef.current.didSwipe = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (isOpen) {
      event.preventDefault();
      event.stopPropagation();
      setOpenState(false);
    }
  };

  if (!actions.length) {
    return <div className={className}>{children}</div>;
  }

  return (
    <div
      ref={rowRef}
      data-swipe-open={isOpen ? 'true' : 'false'}
      className={cn('relative overflow-hidden rounded-2xl', className)}
    >
      {/* 右侧操作槽：仅在左滑时露出 */}
      <div
        aria-hidden={!isOpen}
        inert={!isOpen}
        className={cn(
          'absolute inset-y-0 right-0 flex items-stretch',
          !isOpen && !dragging && 'invisible transition-[visibility] duration-200'
        )}
        style={{ width: `${maxRevealWidth}px` }}
      >
        {actions.map((action) => (
          <button
            key={action.key}
            type="button"
            tabIndex={isOpen ? 0 : -1}
            disabled={action.disabled}
            aria-label={action.ariaLabel || action.label}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setOpenState(false);
              action.onClick?.();
            }}
            className={cn(
              'flex h-full flex-col items-center justify-center gap-1 px-2 text-xs font-medium text-paper transition-colors focus-visible:-outline-offset-2 focus-visible:outline-paper disabled:opacity-50',
              action.tone === 'danger'
                ? 'bg-swipe-seal active:bg-seal'
                : action.tone === 'restore'
                  ? 'bg-moss active:bg-moss/90'
                  : 'bg-swipe-ink active:bg-ink-body'
            )}
            style={{ width: `${ACTION_BUTTON_WIDTH}px` }}
          >
            {action.icon ? <span aria-hidden="true">{action.icon}</span> : null}
            <span>{action.label}</span>
          </button>
        ))}
      </div>

      {/* 前景内容层 */}
      <div
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={() => endDrag()}
        onTouchCancel={() => endDrag(true)}
        onPointerDown={handlePointerDown}
        onPointerMove={(event) => {
          if (event.pointerType !== 'touch') moveDrag(event.clientX, event.clientY);
        }}
        onPointerUp={(event) => { if (event.pointerType !== 'touch') endDrag(); }}
        onPointerCancel={(event) => { if (event.pointerType !== 'touch') endDrag(true); }}
        onLostPointerCapture={(event) => { if (event.pointerType !== 'touch') endDrag(true); }}
        onDragStart={(event) => event.preventDefault()}
        onClickCapture={handleForegroundClickCapture}
        className={cn(
          'relative z-10 touch-pan-y select-none bg-paper',
          dragging ? '' : 'transition-transform duration-200 ease-out'
        )}
        style={{ transform: `translate3d(${offsetX}px, 0, 0)` }}
      >
        {children}
      </div>
    </div>
  );
}
