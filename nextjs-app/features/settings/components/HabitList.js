'use client';

import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { InlineNotice } from '@/components/ui/InlineNotice';
import HabitItem from './HabitItem';
import { PanelSection } from '@/components/layout/PanelSection';

const HabitList = ({ habits, onRemoveHabit, onUpdateHabit, isLoading, error }) => {
  if (isLoading) {
    return (
      <div className="flex min-h-[140px] items-center justify-center">
        <LoadingSpinner size="sm" label="加载习惯..." />
      </div>
    );
  }

  if (error) {
    return <InlineNotice tone="error">加载失败：{error}</InlineNotice>;
  }

  return (
    <PanelSection title="我的习惯">
      <div className="border-b border-rule pb-3 font-sans text-xs tabular-nums text-ink-muted">
        {habits.length > 0 ? `当前已记录 ${habits.length} 个习惯` : '还没有习惯记录'}
      </div>
      {habits.length === 0 ? (
        <p className="py-8 text-center text-sm text-ink-muted">您还没有添加任何习惯。</p>
      ) : (
        <ul className="list-none space-y-3 p-0">
          {habits.map((habit) => (
            <HabitItem
              key={habit.id}
              habit={habit}
              onUpdate={onUpdateHabit}
              onRemove={() => onRemoveHabit(habit.id)}
            />
          ))}
        </ul>
      )}
    </PanelSection>
  );
};

export default HabitList;
