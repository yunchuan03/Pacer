'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { clearAiText, readAiText, writeAiText } from '@/utils/aiDraftStore';
import {
  deleteCloudState,
  fetchCloudState,
  scheduleCloudStateSave,
  toCloudSyncKey,
} from '@/services/syncService';

/**
 * 带本地暂存 + 云端双端同步的输入框状态。
 *
 * - 挂载后立即从 localStorage 恢复（零首屏延迟，避免 SSR 水合不一致），并异步比对云端草稿；
 * - 每次输入实时写回本地，同时防抖（600ms）同步到云端，支持手机与电脑跨端续写；
 * - clear() 同时清理本地与云端草稿。
 */
export default function usePersistedDraft(storageKey, options = {}) {
  const { enabled = true, syncCloud = true } = options;
  const [value, setValueState] = useState('');
  const restoredRef = useRef(false);
  const localDirtyRef = useRef(false);

  useEffect(() => {
    if (!enabled || restoredRef.current) {
      return undefined;
    }
    restoredRef.current = true;
    const stored = readAiText(storageKey);
    if (stored) {
      setValueState((prev) => (prev ? prev : stored));
    }

    if (!syncCloud || !toCloudSyncKey(storageKey)) {
      return undefined;
    }

    let cancelled = false;
    fetchCloudState(storageKey).then((remote) => {
      if (cancelled || localDirtyRef.current || !remote) {
        return;
      }
      const remoteText =
        typeof remote.payload === 'string'
          ? remote.payload
          : typeof remote.payload?.text === 'string'
            ? remote.payload.text
            : '';
      if (!remoteText.trim()) {
        return;
      }
      // 本地无内容时直接恢复云端草稿，避免覆盖当前设备刚输入的内容
      setValueState((prev) => {
        if (prev && prev.trim()) {
          return prev;
        }
        writeAiText(storageKey, remoteText);
        return remoteText;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [enabled, storageKey, syncCloud]);

  const setValue = useCallback(
    (next) => {
      localDirtyRef.current = true;
      setValueState((prev) => {
        const finalValue = typeof next === 'function' ? next(prev) : next;
        const normalized = typeof finalValue === 'string' ? finalValue : '';
        writeAiText(storageKey, normalized);
        if (syncCloud && toCloudSyncKey(storageKey)) {
          if (normalized.trim()) {
            const now = Date.now();
            scheduleCloudStateSave(
              storageKey,
              { text: normalized, savedAt: now },
              { delayMs: 600, clientUpdatedAt: now }
            );
          } else {
            void deleteCloudState(storageKey);
          }
        }
        return normalized;
      });
    },
    [storageKey, syncCloud]
  );

  const clear = useCallback(() => {
    localDirtyRef.current = true;
    setValueState('');
    clearAiText(storageKey);
    if (syncCloud && toCloudSyncKey(storageKey)) {
      void deleteCloudState(storageKey);
    }
  }, [storageKey, syncCloud]);

  return { value, setValue, clear };
}
