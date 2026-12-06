'use client';

import React, { useState } from 'react';
import { Input, Textarea } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { InlineNotice } from '@/components/ui/InlineNotice';

const weekDays = [
  { key: 'Mon', label: '一' },
  { key: 'Tue', label: '二' },
  { key: 'Wed', label: '三' },
  { key: 'Thu', label: '四' },
  { key: 'Fri', label: '五' },
  { key: 'Sat', label: '六' },
  { key: 'Sun', label: '日' },
];

const HabitSettings = ({ addHabit }) => {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [validationError, setValidationError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [habit, setHabit] = useState({
    name: '',
    description: '',
    start_time: '09:00',
    end_time: '10:00',
    repeat_days: [],
  });

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    setHabit((prev) => ({ ...prev, [name]: value }));
  };

  const toggleDay = (dayKey) => {
    setHabit((prev) => {
      const repeat_days = prev.repeat_days.includes(dayKey)
        ? prev.repeat_days.filter((d) => d !== dayKey)
        : [...prev.repeat_days, dayKey];
      return { ...prev, repeat_days };
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setValidationError('');
    setSuccessMessage('');

    if (!habit.name.trim()) {
      setValidationError('习惯名称不能为空。');
      return;
    }
    if (habit.repeat_days.length === 0) {
      setValidationError('请至少选择一个重复日。');
      return;
    }

    setIsSubmitting(true);
    try {
      await addHabit(habit);
      setHabit({
        name: '',
        description: '',
        start_time: '09:00',
        end_time: '10:00',
        repeat_days: [],
      });
      setSuccessMessage('习惯已添加。');
    } catch (error) {
      setValidationError(error.message || '添加习惯失败，请稍后再试。');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <section className="max-w-3xl space-y-6 font-sans text-ink-body">
      {validationError ? (
        <InlineNotice tone="error" onDismiss={() => setValidationError('')}>
          {validationError}
        </InlineNotice>
      ) : null}

      {successMessage ? (
        <InlineNotice tone="success" onDismiss={() => setSuccessMessage('')}>
          {successMessage}
        </InlineNotice>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="space-y-2">
          <Label htmlFor="name">习惯名称</Label>
          <Input
            id="name"
            name="name"
            type="text"
            variant="underline"
            placeholder="例如：晨间阅读"
            value={habit.name}
            onChange={handleInputChange}
            required
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="description">描述（可选）</Label>
          <Textarea
            id="description"
            name="description"
            variant="boxed"
            placeholder="关于这个习惯的更多细节..."
            value={habit.description}
            onChange={handleInputChange}
          />
        </div>

        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="start_time">开始时间</Label>
            <Input
              id="start_time"
              name="start_time"
              type="time"
              variant="underline"
              className="font-mono tabular-nums"
              value={habit.start_time}
              onChange={handleInputChange}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="end_time">结束时间</Label>
            <Input
              id="end_time"
              name="end_time"
              type="time"
              variant="underline"
              className="font-mono tabular-nums"
              value={habit.end_time}
              onChange={handleInputChange}
            />
          </div>
        </div>

        <div className="space-y-3">
          <Label>重复日</Label>
          <div className="flex flex-wrap items-center gap-2">
            {weekDays.map(({ key, label }) => {
              const selected = habit.repeat_days.includes(key);
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => toggleDay(key)}
                  aria-pressed={selected}
                  className={`h-9 w-9 rounded-lg border text-sm transition-colors ${
                    selected
                      ? 'border-ink bg-ink font-medium text-paper'
                      : 'border-rule bg-paper text-ink-body hover:border-ink/40 hover:text-ink'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="border-t border-rule pt-4">
          <Button
            type="submit"
            variant="primary"
            disabled={isSubmitting}
            className="w-full md:w-auto"
          >
            {isSubmitting ? '正在添加...' : '添加新习惯'}
          </Button>
        </div>
      </form>
    </section>
  );
};

export default HabitSettings;
