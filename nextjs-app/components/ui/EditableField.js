'use client';

import React, { useState, useEffect, useRef } from 'react';
import { FiEdit2, FiCheck } from 'react-icons/fi';
import { cn } from '@/utils/cn';

export default function EditableField({
  as: Component = 'div',
  initialValue = '',
  onSave,
  renderValue,
  children,
  inputType = 'text',
  className = '',
  inputClassName = '',
}) {
  const safeInitial = initialValue ?? '';
  const [isEditing, setIsEditing] = useState(false);
  const [value, setValue] = useState(safeInitial);
  const inputRef = useRef(null);

  useEffect(() => {
    setValue(initialValue ?? '');
  }, [initialValue]);

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      if (typeof inputRef.current.select === 'function' && inputType === 'text') {
        inputRef.current.select();
      }
    }
  }, [isEditing, inputType]);

  const handleSave = () => {
    const nextTrimmed = String(value ?? '').trim();
    const prevTrimmed = String(initialValue ?? '').trim();
    if (nextTrimmed !== prevTrimmed) {
      onSave?.(value);
    }
    setIsEditing(false);
  };

  const handleKeyDown = (event) => {
    if (event.key === 'Enter') {
      handleSave();
    }
    if (event.key === 'Escape') {
      setValue(initialValue ?? '');
      setIsEditing(false);
    }
  };

  if (isEditing) {
    return (
      <div className="relative w-full">
        <input
          ref={inputRef}
          type={inputType}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onBlur={handleSave}
          onKeyDown={handleKeyDown}
          className={
            inputClassName ||
            'w-full border-b border-ink/50 bg-transparent py-0.5 pr-6 text-ink focus:border-ink focus:outline-none'
          }
        />
        <button
          type="button"
          aria-label="保存修改"
          onMouseDown={(event) => event.preventDefault()}
          onClick={handleSave}
          className="absolute right-0 top-1/2 -translate-y-1/2 p-1 text-ink-muted transition-colors hover:text-ink"
        >
          <FiCheck />
        </button>
      </div>
    );
  }

  const displayContent =
    typeof renderValue === 'function'
      ? renderValue(value)
      : typeof children === 'function'
      ? children(value)
      : children !== undefined
      ? children
      : value;

  return (
    <Component
      onClick={() => setIsEditing(true)}
      className={cn('group relative flex w-full min-w-0 cursor-pointer items-center', className)}
    >
      <span className="min-w-0 flex-1 break-words">{displayContent}</span>
      <FiEdit2
        aria-hidden="true"
        className="ml-2 shrink-0 text-ink-muted opacity-60 transition-opacity group-hover:text-ink lg:opacity-0 lg:group-hover:opacity-100"
      />
    </Component>
  );
}
