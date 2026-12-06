import React, { useState } from 'react';
import { StatusBadge } from '@/components/ui/StatusBadge';

const PRIORITY_ORDER = ['medium', 'high', 'urgent', 'low'];
const PRIORITY_META = {
  medium: {
    label: '中',
    tone: 'ochre',
  },
  high: {
    label: '高',
    tone: 'seal',
  },
  urgent: {
    label: '急',
    tone: 'seal',
    dot: true,
  },
  low: {
    label: '低',
    tone: 'neutral',
  },
};

const normalizePriority = (priority) => {
  if (PRIORITY_ORDER.includes(priority)) {
    return priority;
  }
  return 'medium';
};

const getNextPriority = (priority) => {
  const currentPriority = normalizePriority(priority);
  const currentIndex = PRIORITY_ORDER.indexOf(currentPriority);
  return PRIORITY_ORDER[(currentIndex + 1) % PRIORITY_ORDER.length];
};

const getPriorityMeta = (priority) => {
  return PRIORITY_META[normalizePriority(priority)];
};

export { getNextPriority, normalizePriority };

export default function EditablePriority({ project, onUpdate }) {
  const [isSaving, setIsSaving] = useState(false);
  const currentPriority = normalizePriority(project.priority);
  const { label, tone, dot } = getPriorityMeta(currentPriority);

  const handlePriorityChange = async () => {
    if (isSaving) {
      return;
    }

    const nextPriority = getNextPriority(currentPriority);
    if (nextPriority === currentPriority) {
      return;
    }

    setIsSaving(true);
    try {
      await onUpdate(project.id, { priority: nextPriority });
    } catch (error) {
      console.error('更新项目优先级失败:', error);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="flex items-center justify-between gap-3 text-xs text-ink-muted">
      <span>优先级</span>
      <button
        type="button"
        aria-label={`优先级：${label}`}
        onClick={handlePriorityChange}
        disabled={isSaving}
        className={`rounded-full focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink ${
          isSaving ? 'cursor-wait opacity-70' : 'cursor-pointer hover:opacity-85'
        }`}
      >
        <StatusBadge
          tone={tone}
          dot={Boolean(dot)}
          className={`w-[84px] justify-center ${
            currentPriority === 'urgent' ? 'font-semibold' : ''
          }`}
        >
          {label}
        </StatusBadge>
      </button>
    </div>
  );
}
