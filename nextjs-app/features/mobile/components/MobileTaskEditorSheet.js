'use client';

import React, { useState } from 'react';
import { TaskLaunchControl } from '@/components/tasks/TaskLaunchLink';
import { Input, Textarea } from '@/components/ui/input';
import InlineNotice from '@/components/ui/InlineNotice';
import { unwrapApiResult } from '@/services/http';
import { updateScheduleSubtaskStatus } from '@/services/scheduleApi';
import { updateTask } from '@/services/taskService';
import MobileEditorSheet from './MobileEditorSheet';

export default function MobileTaskEditorSheet({ task, onClose, onSaved, onSubtaskSaved, renderSubtaskSchedule, onLaunchLinkSaved }) {
  const [savingSubtaskId, setSavingSubtaskId] = useState(null);
  const [subtaskError, setSubtaskError] = useState('');
  const subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];

  const handleSave = async (fields) => {
    const title = fields.get('title').trim();
    if (!title) throw new Error('请输入任务标题。');
    const hours = fields.get('estimated_hours');
    const updates = {
      title,
      description: fields.get('description').trim(),
      estimated_hours: hours === '' ? null : Number(hours),
    };
    unwrapApiResult(await updateTask(task.id, updates), '保存任务失败');
    onSaved(updates);
  };

  const handleSubtaskChange = async (subtask, checked) => {
    const status = checked ? 'completed' : 'pending';
    setSavingSubtaskId(subtask.id);
    setSubtaskError('');
    try {
      unwrapApiResult(await updateScheduleSubtaskStatus(subtask.id, status), '更新子任务失败');
      onSubtaskSaved(subtask.id, status);
    } catch (err) {
      setSubtaskError(err?.message || '更新子任务失败，请重试。');
    } finally {
      setSavingSubtaskId(null);
    }
  };

  return (
    <MobileEditorSheet
      title="编辑任务"
      onClose={onClose}
      onSave={handleSave}
      extra={
        <div className="mt-4 space-y-4 border-t border-rule pt-3">
          {subtasks.length > 0 ? (
            <fieldset disabled={savingSubtaskId !== null} className="space-y-1">
              <legend className="text-sm font-medium text-ink">子任务</legend>
              {subtasks.map((subtask) => (
                <div key={subtask.id} className="flex flex-wrap items-center justify-between gap-x-3">
                  <label className="flex min-h-11 items-center gap-3 text-sm text-ink">
                    <input
                      type="checkbox"
                      checked={String(subtask.status).toLowerCase() === 'completed'}
                      onChange={(event) => void handleSubtaskChange(subtask, event.target.checked)}
                      className="h-4 w-4 shrink-0 accent-ink"
                    />
                    <span className="min-w-0 break-words">{subtask.title}</span>
                  </label>
                  {renderSubtaskSchedule?.(subtask)}
                </div>
              ))}
              {subtaskError ? <InlineNotice tone="error">{subtaskError}</InlineNotice> : null}
            </fieldset>
          ) : null}
          <TaskLaunchControl task={task} onSaved={onLaunchLinkSaved} />
        </div>
      }
    >
      <label className="block space-y-1">
        <span>任务标题</span>
        <Input name="title" variant="boxed" defaultValue={task.title} required maxLength={255} className="min-h-11" />
      </label>
      <label className="block space-y-1">
        <span>描述</span>
        <Textarea name="description" defaultValue={task.description ?? ''} />
      </label>
      <label className="block space-y-1">
        <span>预计工时（小时）</span>
        <Input
          name="estimated_hours"
          type="number"
          min="0"
          step="any"
          inputMode="decimal"
          variant="boxed"
          defaultValue={task.estimated_hours ?? ''}
          className="min-h-11"
        />
      </label>
    </MobileEditorSheet>
  );
}
