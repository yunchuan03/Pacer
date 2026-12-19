import React, { useState } from 'react';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { pendingLabel } from '@/utils/projectStatus';

const STATUS_ORDER = ['in_progress', 'completed', 'pending'];
const STATUS_META = {
  in_progress: {
    label: '进行中',
    tone: 'slate-ink',
  },
  completed: {
    label: '已完成',
    tone: 'moss',
  },
  pending: {
    label: '待开始',
    tone: 'ochre',
  },
  archived: {
    label: '已归档',
    tone: 'neutral',
  },
};

const normalizeStatus = (status) => {
  if (status === 'archived') {
    return 'archived';
  }
  if (STATUS_ORDER.includes(status)) {
    return status;
  }
  return 'in_progress';
};

const getNextStatus = (status) => {
  const currentStatus = normalizeStatus(status);
  if (currentStatus === 'archived') {
    return 'in_progress';
  }
  const currentIndex = STATUS_ORDER.indexOf(currentStatus);
  return STATUS_ORDER[(currentIndex + 1) % STATUS_ORDER.length];
};

const getStatusMeta = (status) => {
  return STATUS_META[normalizeStatus(status)];
};

export { getNextStatus, normalizeStatus };

export default function EditableStatus({ project, onUpdate }) {
  const [isSaving, setIsSaving] = useState(false);
  const currentStatus = normalizeStatus(project.status);
  const { label: statusLabel, tone } = getStatusMeta(currentStatus);
  const label = currentStatus === 'pending' ? pendingLabel(project) : statusLabel;

  const handleStatusChange = async () => {
    if (isSaving) {
      return;
    }

    const nextStatus = getNextStatus(currentStatus);
    if (nextStatus === currentStatus) {
      return;
    }

    setIsSaving(true);
    try {
      await onUpdate(project.id, { status: nextStatus });
    } catch (error) {
      console.error('更新项目状态失败:', error);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="flex items-center justify-between gap-3 text-xs text-ink-muted">
      <span>状态</span>
      <button
        type="button"
        aria-label={`状态：${label}`}
        onClick={handleStatusChange}
        disabled={isSaving}
        className={`rounded-full focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink ${
          isSaving ? 'cursor-wait opacity-70' : 'cursor-pointer hover:opacity-85'
        }`}
      >
        <StatusBadge tone={tone} dot className="w-[84px] justify-center">
          {label}
        </StatusBadge>
      </button>
    </div>
  );
}
