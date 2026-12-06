'use client';

import React, { useState } from 'react';
import dynamic from 'next/dynamic';
import { FiTrash2 } from 'react-icons/fi';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { useHabitManager } from '@/features/settings/hooks/useHabitManager';
import { cn } from '@/utils/cn';
import AppAboutSection from '../components/AppAboutSection';

const SettingsSkeleton = () => <LoadingSpinner label="正在加载设置模块..." className="min-h-[160px]" />;

const HabitSettings = dynamic(() => import('@/features/settings/components/HabitSettings'), {
  loading: () => <SettingsSkeleton />,
});
const UserPreferencesSettings = dynamic(
  () => import('@/features/settings/components/UserPreferencesSettings'),
  { loading: () => <SettingsSkeleton /> }
);
const UserPersonaSettings = dynamic(
  () => import('@/features/settings/components/UserPersonaSettings'),
  { loading: () => <SettingsSkeleton /> }
);
const AIConfigSettings = dynamic(
  () => import('@/features/settings/components/AIConfigSettings'),
  { loading: () => <SettingsSkeleton /> }
);
const PromptConfigSettings = dynamic(
  () => import('@/features/settings/components/PromptConfigSettings'),
  { loading: () => <SettingsSkeleton /> }
);

const MOBILE_SETTINGS_TABS = [
  { key: 'ai-config', label: '模型配置' },
  { key: 'persona', label: 'AI 画像' },
  { key: 'preferences', label: '每日偏好' },
  { key: 'habits', label: '习惯管理' },
  { key: 'prompt-config', label: '助手设定' },
  { key: 'about', label: '关于与更新' },
];

const HABIT_WEEKDAYS = {
  Mon: '周一',
  Tue: '周二',
  Wed: '周三',
  Thu: '周四',
  Fri: '周五',
  Sat: '周六',
  Sun: '周日',
};

const LEGACY_HABIT_FREQUENCIES = new Map([
  ['daily', '每天'],
  ['weekdays', '工作日'],
  ['weekly', '每周'],
]);

function formatHabitSummary(habit) {
  const repeatDays = new Set(Array.isArray(habit.repeat_days) ? habit.repeat_days : []);
  const weekdays = Object.keys(HABIT_WEEKDAYS).filter((day) => repeatDays.has(day));
  let repeatLabel = LEGACY_HABIT_FREQUENCIES.get(habit.frequency) ?? '每天';
  if (weekdays.length === 7) {
    repeatLabel = '每天';
  } else if (weekdays.length === 5 && !repeatDays.has('Sat') && !repeatDays.has('Sun')) {
    repeatLabel = '工作日';
  } else if (weekdays.length > 0) {
    repeatLabel = weekdays.map((day) => HABIT_WEEKDAYS[day]).join('、');
  }

  const timePattern = /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/;
  const { start_time: start, end_time: end } = habit;
  const duration = Number(habit.duration_minutes);
  const timeLabel = timePattern.test(start) && timePattern.test(end)
    ? `${start.slice(0, 5)}–${end.slice(0, 5)}`
    : `${Number.isFinite(duration) && duration > 0 ? duration : 30} 分钟`;
  return `${repeatLabel} · ${timeLabel}`;
}

export default function MobileSettingsView({ deviceModelSettings = null, deviceSyncSettings = null }) {
  const baseTabs = deviceModelSettings
    ? MOBILE_SETTINGS_TABS.filter(({ key }) => ['ai-config', 'preferences', 'habits', 'about'].includes(key))
    : MOBILE_SETTINGS_TABS;
  const tabs = deviceSyncSettings
    ? [
        ...baseTabs.filter(({ key }) => key !== 'about'),
        { key: 'sync', label: '同步与备份' },
        ...baseTabs.filter(({ key }) => key === 'about'),
      ]
    : baseTabs;
  const [activeTab, setActiveTab] = useState('ai-config');
  const { habits, isLoading, addHabit, removeHabit } = useHabitManager();

  return (
    <div className="space-y-4">
      {/* 横向可滑动子页签，所有设置项一触直达 */}
      <div
        role="tablist"
        aria-label="移动端设置分类"
        className="flex items-center gap-1.5 overflow-x-auto pb-1"
      >
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.key}
            onClick={() => setActiveTab(tab.key)}
            className={cn(
              'min-h-[38px] shrink-0 rounded-full border px-3.5 text-xs font-medium transition-colors',
              activeTab === tab.key
                ? 'border-ink bg-ink text-paper'
                : 'border-rule bg-paper text-ink-muted hover:text-ink'
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="min-w-0">
        {activeTab === 'ai-config' ? (deviceModelSettings ?? <AIConfigSettings />) : null}
        {activeTab === 'persona' ? <UserPersonaSettings /> : null}
        {activeTab === 'preferences' ? <UserPreferencesSettings /> : null}
        {activeTab === 'prompt-config' ? <PromptConfigSettings /> : null}
        {activeTab === 'about' ? <AppAboutSection /> : null}
        {activeTab === 'sync' ? deviceSyncSettings : null}
        {activeTab === 'habits' ? (
          <div className="space-y-5">
            <HabitSettings addHabit={addHabit} />
            <section className="space-y-2 border-t border-rule pt-4">
              <h2 className="text-xs font-semibold text-ink-muted">
                已有习惯（{Array.isArray(habits) ? habits.length : 0}）
              </h2>
              {isLoading ? (
                <LoadingSpinner label="加载习惯列表..." className="min-h-[80px]" />
              ) : !habits || habits.length === 0 ? (
                <p className="rounded-xl border border-dashed border-rule px-3 py-4 text-center text-xs text-ink-muted">
                  暂无已保存习惯
                </p>
              ) : (
                <ul className="space-y-2">
                  {habits.map((habit) => (
                    <li
                      key={habit.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-rule bg-paper px-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-ink">{habit.name}</p>
                        <p className="text-[11px] text-ink-muted">
                          {formatHabitSummary(habit)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeHabit(habit.id)}
                        aria-label={`删除习惯「${habit.name}」`}
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-seal-soft hover:text-seal"
                      >
                        <FiTrash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        ) : null}
      </div>
    </div>
  );
}
