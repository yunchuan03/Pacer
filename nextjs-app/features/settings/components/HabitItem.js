'use client';

import React, { useState } from 'react';
import { FiTrash2, FiChevronDown, FiChevronUp } from 'react-icons/fi';
import EditableField from '@/components/ui/EditableField';
import { Label } from '@/components/ui/label';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useModal } from '@/context/ModalContext';

const weekDays = [
  { key: 'Mon', label: '一' },
  { key: 'Tue', label: '二' },
  { key: 'Wed', label: '三' },
  { key: 'Thu', label: '四' },
  { key: 'Fri', label: '五' },
  { key: 'Sat', label: '六' },
  { key: 'Sun', label: '日' },
];

const HabitItem = ({ habit, onUpdate, onRemove }) => {
  const { openModal, closeModal } = useModal();
  const [isExpanded, setIsExpanded] = useState(false);
  const [updateError, setUpdateError] = useState('');

  const formattedStartTime = habit.start_time ? habit.start_time.substring(0, 5) : '';
  const formattedEndTime = habit.end_time ? habit.end_time.substring(0, 5) : '';

  const handleUpdate = async (field, value) => {
    setUpdateError('');
    try {
      await onUpdate(habit.id, { [field]: value });
    } catch (error) {
      setUpdateError(error.message || '更新失败，请重试。');
    }
  };

  const toggleDay = (dayKey) => {
    const currentDays = habit.repeat_days || [];
    const newRepeatDays = currentDays.includes(dayKey)
      ? currentDays.filter((d) => d !== dayKey)
      : [...currentDays, dayKey];
    handleUpdate('repeat_days', newRepeatDays);
  };

  const handleRequestRemove = () => {
    openModal(
      <ConfirmDialog
        title="删除习惯"
        description={`确定要删除习惯“${habit.name}”吗？此操作无法撤销。`}
        confirmLabel="确认删除"
        cancelLabel="取消"
        tone="danger"
        onCancel={closeModal}
        onConfirm={async () => {
          setUpdateError('');
          try {
            await onRemove(habit);
            closeModal();
          } catch (error) {
            closeModal();
            setUpdateError(error?.message || '删除失败，请重试。');
          }
        }}
      />
    );
  };

  return (
    <li className="group relative border-b border-rule pb-3 font-sans">
      <div className="flex items-start justify-between gap-2">
        <div className="w-full min-w-0 flex-1 space-y-1">
          <EditableField
            initialValue={habit.name}
            onSave={(value) => handleUpdate('name', value)}
            className="text-sm font-semibold text-ink"
          >
            {(value) => value}
          </EditableField>
          <EditableField
            initialValue={habit.description || ''}
            onSave={(value) => handleUpdate('description', value)}
            className="text-xs leading-5 text-ink-muted"
          >
            {(value) => value || '点击添加描述'}
          </EditableField>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setIsExpanded(!isExpanded)}
            aria-expanded={isExpanded}
            aria-label={isExpanded ? `收起 ${habit.name}` : `展开 ${habit.name}`}
            className="rounded-md p-1.5 text-ink-muted transition-colors hover:bg-paper-muted hover:text-ink"
          >
            {isExpanded ? <FiChevronUp className="h-4 w-4" /> : <FiChevronDown className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={handleRequestRemove}
            aria-label={`删除习惯 ${habit.name}`}
            className="rounded-md p-1.5 text-ink-muted transition-opacity hover:bg-seal-soft hover:text-seal focus-visible:opacity-100 lg:opacity-45 lg:group-hover:opacity-100"
          >
            <FiTrash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {isExpanded ? (
        <div className="mt-3 space-y-4 pl-2">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1">
              <Label>开始时间</Label>
              <EditableField
                initialValue={formattedStartTime}
                onSave={(value) => handleUpdate('start_time', value)}
                inputType="time"
                className="font-mono text-sm tabular-nums text-ink"
              >
                {(value) => <span>{value || '未设置'}</span>}
              </EditableField>
            </div>
            <div className="space-y-1">
              <Label>结束时间</Label>
              <EditableField
                initialValue={formattedEndTime}
                onSave={(value) => handleUpdate('end_time', value)}
                inputType="time"
                className="font-mono text-sm tabular-nums text-ink"
              >
                {(value) => <span>{value || '未设置'}</span>}
              </EditableField>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>重复日</Label>
            <div className="flex flex-wrap items-center gap-1">
              {weekDays.map(({ key, label }) => {
                const selected = (habit.repeat_days || []).includes(key);
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => toggleDay(key)}
                    aria-pressed={selected}
                    className={`h-7 w-7 rounded-lg border text-xs transition-colors ${
                      selected
                        ? 'border-ink bg-ink font-medium text-paper'
                        : 'border-rule bg-paper text-ink-body hover:text-ink'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
          {updateError ? (
            <InlineNotice tone="error" className="px-2.5 py-1.5 text-xs">
              {updateError}
            </InlineNotice>
          ) : null}
        </div>
      ) : null}

      {!isExpanded && updateError ? (
        <InlineNotice tone="error" className="mt-2 px-2.5 py-1.5 text-xs">
          {updateError}
        </InlineNotice>
      ) : null}
    </li>
  );
};

export default HabitItem;
