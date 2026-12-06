'use client';

import React from 'react';
import { addDays, subDays } from 'date-fns';
import { FiChevronLeft, FiChevronRight } from 'react-icons/fi';

import { Button } from '@/components/ui/button';

/**
 * @description 日期选择器组件，用于在父组件中控制日期状态
 * @param {{ currentDate: Date, onDateChange: (date: Date) => void }} props
 * @returns {JSX.Element}
 */
export default function DateNavigator({ currentDate, onDateChange }) {
  const handlePreviousDay = () => {
    onDateChange(subDays(currentDate, 1));
  };

  const handleNextDay = () => {
    onDateChange(addDays(currentDate, 1));
  };

  return (
    <div className="flex items-center gap-1">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={handlePreviousDay}
        aria-label="上一天"
        className="text-ink-muted hover:text-ink"
      >
        <FiChevronLeft className="h-4 w-4" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={handleNextDay}
        aria-label="下一天"
        className="text-ink-muted hover:text-ink"
      >
        <FiChevronRight className="h-4 w-4" />
      </Button>
    </div>
  );
}
