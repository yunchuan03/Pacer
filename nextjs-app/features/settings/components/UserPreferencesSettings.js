'use client';

import React, { useState } from 'react';
import { FiChevronDown } from 'react-icons/fi';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { StatusBadge } from '@/components/ui/StatusBadge';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { useUserPreferencesV2 } from '../hooks/useUserPreferencesV2';
import useForegroundSync from '@/hooks/useForegroundSync';
import DayBudgetEditor from '@/features/schedule-planning/components/DayBudgetEditor';
import ScheduleAgentSettings from '@/features/schedule-planning/components/ScheduleAgentSettings';

const weekDays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const breakTypes = [
  { value: 'break', label: '休息' },
  { value: 'lunch', label: '午餐' },
  { value: 'exercise', label: '运动' },
  { value: 'meeting', label: '会议' },
];

const UserPreferencesSettings = () => {
  const {
    preferences,
    isLoading,
    error,
    updateDayPreferences,
    addWorkSlot,
    removeWorkSlot,
    addBreakSlot,
    removeBreakSlot,
    updatePreferences,
    refetch,
  } = useUserPreferencesV2();

  const [isSaving, setIsSaving] = useState({});
  const [expandedDays, setExpandedDays] = useState({});
  const [localChanges, setLocalChanges] = useState({});
  const [saveTimeouts, setSaveTimeouts] = useState({});
  const [actionError, setActionError] = useState(null);
  const [budgetDay, setBudgetDay] = useState(null);

  useForegroundSync(() => {
    if (isLoading || budgetDay !== null || Object.keys(localChanges).length || Object.values(isSaving).some(Boolean)) return false;
    return refetch({ silent: true });
  }, { pollIntervalMs: 8000 });

  const toggleDayExpansion = (dayOfWeek) => {
    setExpandedDays((prev) => ({
      ...prev,
      [dayOfWeek]: !prev[dayOfWeek],
    }));
  };

  const handleRowHeaderClick = (event, dayOfWeek) => {
    event.preventDefault();
    event.stopPropagation();
    toggleDayExpansion(dayOfWeek);
  };

  const debouncedSave = (key, saveFunction, delay = 1000) => {
    if (saveTimeouts[key]) {
      clearTimeout(saveTimeouts[key]);
    }

    const timeoutId = setTimeout(() => {
      saveFunction();
      setSaveTimeouts((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }, delay);

    setSaveTimeouts((prev) => ({
      ...prev,
      [key]: timeoutId,
    }));
  };

  const getLocalValue = (key, serverValue) =>
    localChanges[key] !== undefined ? localChanges[key] : serverValue;

  const setLocalValue = (key, value, saveFunction) => {
    setLocalChanges((prev) => ({
      ...prev,
      [key]: value,
    }));

    debouncedSave(key, () => {
      saveFunction();
      setLocalChanges((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    });
  };

  const handleWorkdayToggle = async (dayOfWeek, isWorkday) => {
    setIsSaving((prev) => ({ ...prev, [dayOfWeek]: true }));
    setActionError(null);
    try {
      const previous = preferences.daily_preferences.find((item) => item.day_of_week === dayOfWeek);
      await updateDayPreferences(dayOfWeek, {
        is_workday: isWorkday,
        ...(isWorkday && previous?.max_daily_hours === 0 ? { max_daily_hours: 8 } : {}),
      });
    } catch (err) {
      console.error('Failed to update workday status:', err);
      setActionError(err?.message || '更新工作日状态失败，请重试。');
    } finally {
      setIsSaving((prev) => ({ ...prev, [dayOfWeek]: false }));
    }
  };

  const saveBudget = async (day, budget) => {
    setIsSaving((prev) => ({ ...prev, [day]: true }));
    setActionError(null);
    try {
      const changes = budget ? {
        flexible_window: { start_time: budget.start_time, end_time: budget.end_time },
        max_daily_hours: budget.max_daily_hours,
      } : { flexible_window: null };
      if (day === 0) {
        await updatePreferences({
          daily_preferences: preferences.daily_preferences.map((item) => item.is_workday ? { ...item, ...changes } : item),
        });
      } else {
        await updateDayPreferences(day, changes);
      }
      setBudgetDay(null);
    } catch (err) {
      setActionError(err?.message || '保存工作量失败，请重试。');
    } finally {
      setIsSaving((prev) => ({ ...prev, [day]: false }));
    }
  };

  const handleAddWorkSlot = async (dayOfWeek) => {
    const newSlot = {
      start_time: '09:00:00',
      end_time: '17:00:00',
      description: '工作时间',
    };

    setIsSaving((prev) => ({ ...prev, [dayOfWeek]: true }));
    setActionError(null);
    try {
      await addWorkSlot(dayOfWeek, newSlot);
    } catch (err) {
      console.error('Failed to add work slot:', err);
      setActionError(err?.message || '添加工作时段失败，请重试。');
    } finally {
      setIsSaving((prev) => ({ ...prev, [dayOfWeek]: false }));
    }
  };

  const handleRemoveWorkSlot = async (dayOfWeek, slotIndex) => {
    setIsSaving((prev) => ({ ...prev, [dayOfWeek]: true }));
    setActionError(null);
    try {
      await removeWorkSlot(dayOfWeek, slotIndex);
    } catch (err) {
      console.error('Failed to remove work slot:', err);
      setActionError(err?.message || '删除工作时段失败，请重试。');
    } finally {
      setIsSaving((prev) => ({ ...prev, [dayOfWeek]: false }));
    }
  };

  const handleUpdateWorkSlot = (dayOfWeek, slotIndex, field, value) => {
    const key = `work-${dayOfWeek}-${slotIndex}-${field}`;

    setLocalValue(key, value, async () => {
      const dayPref = preferences.daily_preferences.find((item) => item.day_of_week === dayOfWeek);
      if (!dayPref) return;

      const updatedWorkSlots = dayPref.work_slots.map((slot, index) =>
        index === slotIndex ? { ...slot, [field]: value } : slot
      );

      setIsSaving((prev) => ({ ...prev, [dayOfWeek]: true }));
      setActionError(null);
      try {
        await updateDayPreferences(dayOfWeek, { work_slots: updatedWorkSlots });
      } catch (err) {
        console.error('Failed to update work slot:', err);
        setActionError(err?.message || '保存工作时段失败，请重试。');
      } finally {
        setIsSaving((prev) => ({ ...prev, [dayOfWeek]: false }));
      }
    });
  };

  const handleAddBreakSlot = async (dayOfWeek) => {
    const newSlot = {
      start_time: '12:00:00',
      end_time: '13:00:00',
      break_type: 'lunch',
      is_flexible: true,
    };

    setIsSaving((prev) => ({ ...prev, [dayOfWeek]: true }));
    setActionError(null);
    try {
      await addBreakSlot(dayOfWeek, newSlot);
    } catch (err) {
      console.error('Failed to add break slot:', err);
      setActionError(err?.message || '添加休息时段失败，请重试。');
    } finally {
      setIsSaving((prev) => ({ ...prev, [dayOfWeek]: false }));
    }
  };

  const handleRemoveBreakSlot = async (dayOfWeek, slotIndex) => {
    setIsSaving((prev) => ({ ...prev, [dayOfWeek]: true }));
    setActionError(null);
    try {
      await removeBreakSlot(dayOfWeek, slotIndex);
    } catch (err) {
      console.error('Failed to remove break slot:', err);
      setActionError(err?.message || '删除休息时段失败，请重试。');
    } finally {
      setIsSaving((prev) => ({ ...prev, [dayOfWeek]: false }));
    }
  };

  const handleUpdateBreakSlot = (dayOfWeek, slotIndex, field, value) => {
    const key = `break-${dayOfWeek}-${slotIndex}-${field}`;

    setLocalValue(key, value, async () => {
      const dayPref = preferences.daily_preferences.find((item) => item.day_of_week === dayOfWeek);
      if (!dayPref) return;

      const updatedBreakSlots = dayPref.break_slots.map((slot, index) =>
        index === slotIndex ? { ...slot, [field]: value } : slot
      );

      setIsSaving((prev) => ({ ...prev, [dayOfWeek]: true }));
      setActionError(null);
      try {
        await updateDayPreferences(dayOfWeek, { break_slots: updatedBreakSlots });
      } catch (err) {
        console.error('Failed to update break slot:', err);
        setActionError(err?.message || '保存休息时段失败，请重试。');
      } finally {
        setIsSaving((prev) => ({ ...prev, [dayOfWeek]: false }));
      }
    });
  };

  const handleUpdateGlobalSettings = (field, value) => {
    const key = `global-${field}`;

    setLocalValue(key, value, async () => {
      setIsSaving((prev) => ({ ...prev, global: true }));
      setActionError(null);
      try {
        await updatePreferences({ [field]: value });
      } catch (err) {
        console.error('Failed to update global settings:', err);
        setActionError(err?.message || '保存全局节奏失败，请重试。');
      } finally {
        setIsSaving((prev) => ({ ...prev, global: false }));
      }
    });
  };

  const handleUpdateNotes = (dayOfWeek, value) => {
    const key = `notes-${dayOfWeek}`;

    setLocalValue(key, value, async () => {
      setIsSaving((prev) => ({ ...prev, [dayOfWeek]: true }));
      setActionError(null);
      try {
        await updateDayPreferences(dayOfWeek, { notes: value });
      } catch (err) {
        console.error('Failed to update notes:', err);
        setActionError(err?.message || '保存备注失败，请重试。');
      } finally {
        setIsSaving((prev) => ({ ...prev, [dayOfWeek]: false }));
      }
    });
  };

  const formatTime = (timeStr) => (timeStr ? timeStr.substring(0, 5) : '');
  const formatTimeForAPI = (timeStr) => (timeStr ? `${timeStr}:00` : '');

  if (isLoading) {
    return (
      <div className="flex min-h-[280px] items-center justify-center">
        <LoadingSpinner label="加载偏好设置..." />
      </div>
    );
  }

  if (error) {
    return (
      <InlineNotice
        tone="error"
        action={
          <Button type="button" variant="danger" size="sm" onClick={refetch}>
            重新加载
          </Button>
        }
      >
        加载偏好设置失败：{error}
      </InlineNotice>
    );
  }

  if (!preferences) {
    return (
      <InlineNotice tone="info">
        暂无偏好设置数据。
      </InlineNotice>
    );
  }

  return (
    <div className="max-w-5xl space-y-8 font-sans text-ink-body">
      {actionError ? (
        <InlineNotice tone="error" onDismiss={() => setActionError(null)}>
          {actionError}
        </InlineNotice>
      ) : null}

      <section className="space-y-4 border-b border-rule pb-6">
        <div className="space-y-1">
          <h2 className="font-display text-lg font-semibold tracking-tight text-ink">全局节奏</h2>
          <p className="text-sm leading-6 text-ink-body">
            开启智能安排后，会根据项目截止日、剩余工作量和可用时间自动分配工作。
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="default-task-duration">默认任务时长（小时）</Label>
            <Input
              id="default-task-duration"
              type="number"
              variant="underline"
              step="0.5"
              min="0.5"
              max="8"
              className="font-mono tabular-nums"
              value={getLocalValue('global-default_task_duration', preferences.default_task_duration)}
              onChange={(event) =>
                handleUpdateGlobalSettings('default_task_duration', parseFloat(event.target.value))
              }
            />
          </div>
          <div className="space-y-2">
            <Label>自动排程</Label>
            <label className="flex cursor-pointer items-center gap-2.5 pt-2 text-sm text-ink-body">
              <input
                type="checkbox"
                checked={preferences.auto_schedule_enabled}
                onChange={(event) =>
                  handleUpdateGlobalSettings('auto_schedule_enabled', event.target.checked)
                }
                className="h-4 w-4 accent-ink"
              />
              <span>启用智能任务安排</span>
            </label>
          </div>
        </div>
      </section>

      {preferences.auto_schedule_enabled ? <ScheduleAgentSettings /> : null}
      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-lg font-semibold tracking-tight text-ink">平时的作息</h2>
          <Button type="button" variant="secondary" size="sm" className="min-h-11"
            disabled={!preferences.daily_preferences.some((item) => item.is_workday)}
            onClick={() => setBudgetDay(budgetDay === 0 ? null : 0)}>统一设置工作日</Button>
        </div>
        <p className="text-sm leading-6 text-ink-body">平时按这个节奏排。{preferences.auto_schedule_enabled ? '临时有事，去日程点「计划有变」就好。' : ''}</p>
        {budgetDay === 0 ? <DayBudgetEditor weekly preference={preferences.daily_preferences.find((item) => item.is_workday)}
          disabled={isSaving[0]} onSave={(budget) => saveBudget(0, budget)}
          onReset={() => saveBudget(0, null)} onCancel={() => setBudgetDay(null)} /> : null}
        <details className="border-t border-rule">
          <summary className="min-h-12 cursor-pointer py-3 text-sm font-medium text-ink">按星期微调作息和休息时间</summary>
          {preferences.daily_preferences.map((dayPref) => {
            const dayKey = dayPref.day_of_week;
            const isExpanded = Boolean(expandedDays[dayKey]);
            const hasPendingChanges =
              !isSaving[dayKey] &&
              Object.keys(localChanges).some(
                (key) => key.includes(`-${dayKey}-`) || key === `notes-${dayKey}`
              );
            const willSaveSoon =
              Object.keys(saveTimeouts).some(
                (key) => key.includes(`-${dayKey}-`) || key === `notes-${dayKey}`
              ) && !isSaving[dayKey];

            return (
              <div key={`day-${dayKey}`} className="border-b border-rule">
                <div
                  className="flex cursor-pointer select-none items-center justify-between gap-4 px-2 py-3.5 transition-colors hover:bg-paper-muted/60"
                  onClick={(event) => handleRowHeaderClick(event, dayKey)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      handleRowHeaderClick(event, dayKey);
                    }
                  }}
                  tabIndex={0}
                  role="button"
                  aria-expanded={isExpanded}
                  aria-label={`展开/收起 ${weekDays[dayKey - 1]} 的设置`}
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <input
                      type="checkbox"
                      checked={dayPref.is_workday}
                      onChange={(event) => {
                        event.stopPropagation();
                        handleWorkdayToggle(dayKey, event.target.checked);
                      }}
                      onClick={(event) => event.stopPropagation()}
                      aria-label={`${weekDays[dayKey - 1]} 设为工作日`}
                      className="h-4 w-4 accent-ink"
                      disabled={isSaving[dayKey]}
                    />
                    <span className="text-base font-semibold text-ink">
                      {weekDays[dayKey - 1]}
                    </span>
                    {dayPref.is_workday ? (
                      <StatusBadge tone="neutral" className="font-mono tabular-nums">
                        {dayPref.flexible_window ? `弹性 · ${dayPref.max_daily_hours} 小时` : `${dayPref.work_slots?.length || 0} 个工作时段`}
                      </StatusBadge>
                    ) : (
                      <StatusBadge tone="ochre">休息日</StatusBadge>
                    )}
                  </div>

                  <div className="flex items-center gap-2 text-xs text-ink-muted">
                    {isSaving[dayKey] ? <span>保存中...</span> : null}
                    {hasPendingChanges ? <span>有未保存更改</span> : null}
                    {willSaveSoon ? <span>即将保存...</span> : null}
                    <FiChevronDown
                      className={`h-4 w-4 transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                    />
                  </div>
                </div>

                {isExpanded && dayPref.is_workday ? (
                  <div className="space-y-6 border-t border-rule bg-paper-muted/30 px-3 py-5">
                    {budgetDay === dayKey ? <DayBudgetEditor weekly preference={dayPref}
                      disabled={isSaving[dayKey]} onSave={(budget) => saveBudget(dayKey, budget)}
                      onReset={dayPref.flexible_window ? () => saveBudget(dayKey, null) : null}
                      onCancel={() => setBudgetDay(null)} /> : (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-ink-body">
                        <span>{dayPref.flexible_window
                          ? `${dayPref.flexible_window.start_time.slice(0, 5)}–${dayPref.flexible_window.end_time.slice(0, 5)} 内灵活安排`
                          : '当前按固定时段安排'}</span>
                        <Button type="button" size="sm" variant="secondary" className="min-h-11"
                          onClick={() => setBudgetDay(dayKey)}>{dayPref.flexible_window ? '调整工作量' : '改为弹性安排'}</Button>
                      </div>
                    )}
                    {!dayPref.flexible_window && budgetDay !== dayKey ? <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-ink">工作时间段</h3>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => handleAddWorkSlot(dayKey)}
                          disabled={isSaving[dayKey]}
                        >
                          + 添加时段
                        </Button>
                      </div>
                      <div className="divide-y divide-rule border-t border-rule">
                        {(dayPref.work_slots || []).map((slot, index) => (
                          <div
                            key={`work-${dayKey}-${index}`}
                            className="grid gap-3 py-3 md:grid-cols-[1fr_1fr_1fr_auto]"
                          >
                            <div className="space-y-1.5">
                              <Label>开始时间</Label>
                              <Input
                                type="time"
                                variant="underline"
                                className="font-mono tabular-nums"
                                value={formatTime(
                                  getLocalValue(`work-${dayKey}-${index}-start_time`, slot.start_time)
                                )}
                                onChange={(event) =>
                                  handleUpdateWorkSlot(
                                    dayKey,
                                    index,
                                    'start_time',
                                    formatTimeForAPI(event.target.value)
                                  )
                                }
                              />
                            </div>
                            <div className="space-y-1.5">
                              <Label>结束时间</Label>
                              <Input
                                type="time"
                                variant="underline"
                                className="font-mono tabular-nums"
                                value={formatTime(
                                  getLocalValue(`work-${dayKey}-${index}-end_time`, slot.end_time)
                                )}
                                onChange={(event) =>
                                  handleUpdateWorkSlot(
                                    dayKey,
                                    index,
                                    'end_time',
                                    formatTimeForAPI(event.target.value)
                                  )
                                }
                              />
                            </div>
                            <div className="space-y-1.5">
                              <Label>描述</Label>
                              <Input
                                type="text"
                                variant="underline"
                                value={getLocalValue(
                                  `work-${dayKey}-${index}-description`,
                                  slot.description || ''
                                )}
                                onChange={(event) =>
                                  handleUpdateWorkSlot(dayKey, index, 'description', event.target.value)
                                }
                                placeholder="工作时间"
                              />
                            </div>
                            <div className="flex items-end">
                              <Button
                                type="button"
                                variant="danger"
                                size="sm"
                                onClick={() => handleRemoveWorkSlot(dayKey, index)}
                                disabled={isSaving[dayKey]}
                              >
                                删除
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div> : null}

                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-ink">休息时间段</h3>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => handleAddBreakSlot(dayKey)}
                          disabled={isSaving[dayKey]}
                        >
                          + 添加休息
                        </Button>
                      </div>
                      <div className="divide-y divide-rule border-t border-rule">
                        {(dayPref.break_slots || []).map((slot, index) => (
                          <div
                            key={`break-${dayKey}-${index}`}
                            className="grid gap-3 py-3 md:grid-cols-[1fr_1fr_1fr_auto_auto]"
                          >
                            <div className="space-y-1.5">
                              <Label>开始时间</Label>
                              <Input
                                type="time"
                                variant="underline"
                                className="font-mono tabular-nums"
                                value={formatTime(
                                  getLocalValue(`break-${dayKey}-${index}-start_time`, slot.start_time)
                                )}
                                onChange={(event) =>
                                  handleUpdateBreakSlot(
                                    dayKey,
                                    index,
                                    'start_time',
                                    formatTimeForAPI(event.target.value)
                                  )
                                }
                              />
                            </div>
                            <div className="space-y-1.5">
                              <Label>结束时间</Label>
                              <Input
                                type="time"
                                variant="underline"
                                className="font-mono tabular-nums"
                                value={formatTime(
                                  getLocalValue(`break-${dayKey}-${index}-end_time`, slot.end_time)
                                )}
                                onChange={(event) =>
                                  handleUpdateBreakSlot(
                                    dayKey,
                                    index,
                                    'end_time',
                                    formatTimeForAPI(event.target.value)
                                  )
                                }
                              />
                            </div>
                            <div className="space-y-1.5">
                              <Label>类型</Label>
                              <Select
                                variant="underline"
                                value={getLocalValue(
                                  `break-${dayKey}-${index}-break_type`,
                                  slot.break_type || 'break'
                                )}
                                onChange={(event) =>
                                  handleUpdateBreakSlot(dayKey, index, 'break_type', event.target.value)
                                }
                              >
                                {breakTypes.map((type) => (
                                  <option key={type.value} value={type.value}>
                                    {type.label}
                                  </option>
                                ))}
                              </Select>
                            </div>
                            <label className="flex cursor-pointer items-end gap-2 pb-2 text-xs text-ink-body">
                              <input
                                type="checkbox"
                                checked={getLocalValue(
                                  `break-${dayKey}-${index}-is_flexible`,
                                  slot.is_flexible !== false
                                )}
                                onChange={(event) =>
                                  handleUpdateBreakSlot(
                                    dayKey,
                                    index,
                                    'is_flexible',
                                    event.target.checked
                                  )
                                }
                                className="h-3.5 w-3.5 accent-ink"
                              />
                              <span>灵活</span>
                            </label>
                            <div className="flex items-end">
                              <Button
                                type="button"
                                variant="danger"
                                size="sm"
                                onClick={() => handleRemoveBreakSlot(dayKey, index)}
                                disabled={isSaving[dayKey]}
                              >
                                删除
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label>备注</Label>
                      <Textarea
                        variant="underline"
                        value={getLocalValue(`notes-${dayKey}`, dayPref.notes || '')}
                        onChange={(event) => handleUpdateNotes(dayKey, event.target.value)}
                        placeholder="添加这一天的特殊说明..."
                        rows={2}
                        className="min-h-[64px]"
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </details>
      </section>
    </div>
  );
};

export default UserPreferencesSettings;
