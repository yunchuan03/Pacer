'use client';

import React, { useState } from 'react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

export default function ClearTriageDialog({ hasMessages, hasItems, disabled, onConfirm, onCancel }) {
  const [removeItems, setRemoveItems] = useState(false);
  const onlyItems = !hasMessages && hasItems;

  return (
    <ConfirmDialog
      modal
      title={onlyItems ? '清空候选项？' : '清空灵感对话？'}
      description={onlyItems
        ? '将清除候选项目和零散待办。已立项的项目和已安排的日程会保留。'
        : '使用同一会话的网页会同步清空聊天记录，无法撤销。已保存的灵感和未发送的草稿会保留。'}
      confirmLabel="确认清空"
      tone="danger"
      confirmDisabled={disabled}
      onConfirm={() => onConfirm({ keepTriageItems: hasMessages && hasItems && !removeItems })}
      onCancel={onCancel}
    >
      {hasMessages && hasItems ? (
        <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-2 text-sm text-ink">
          <input type="checkbox" className="h-4 w-4 accent-seal" checked={removeItems}
            onChange={(event) => setRemoveItems(event.target.checked)} />
          同时清除候选项目和零散待办
        </label>
      ) : null}
    </ConfirmDialog>
  );
}
