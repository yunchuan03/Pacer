'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { clearAiJson, readAiJson, writeAiJson } from '@/utils/aiDraftStore';
import {
  deleteCloudState,
  fetchCloudState,
  scheduleCloudStateSave,
  toCloudSyncKey,
} from '@/services/syncService';

/**
 * 带本地暂存 + 云端双端同步的对象/数组状态（用于整块表单、候选草稿等中间态）。
 *
 * - 挂载后先从 localStorage 恢复，再异步比对云端状态（仅当本地为空或云端更新时合并）；
 * - 每次变更实时写回本地，同时防抖（400ms）写入云端；
 * - clear() 同时清理本地与云端状态。
 */
export default function usePersistedState(storageKey, initialValue, options = {}) {
  const { enabled = true, syncCloud = true } = options;
  const initialValueRef = useRef(initialValue);
  const [value, setValueState] = useState(initialValue);
  const restoredRef = useRef(false);
  const localDirtyRef = useRef(false);

  useEffect(() => {
    if (!enabled || restoredRef.current) {
      return undefined;
    }
    restoredRef.current = true;
    const baseInitial = initialValueRef.current;
    const stored = readAiJson(storageKey);
    if (stored && typeof stored === 'object') {
      setValueState(Array.isArray(baseInitial) ? stored : { ...baseInitial, ...stored });
    }

    if (!syncCloud || !toCloudSyncKey(storageKey)) {
      return undefined;
    }

    let cancelled = false;
    fetchCloudState(storageKey).then((remote) => {
      if (cancelled || localDirtyRef.current || !remote?.payload || typeof remote.payload !== 'object') {
        return;
      }
      // 仅当本地无暂存数据时采用云端草稿，避免覆盖当前设备已编辑内容
      if (stored && typeof stored === 'object') {
        return;
      }
      const nextPayload = remote.payload;
      writeAiJson(storageKey, nextPayload);
      setValueState(Array.isArray(baseInitial) ? nextPayload : { ...baseInitial, ...nextPayload });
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
        writeAiJson(storageKey, finalValue);
        if (syncCloud && toCloudSyncKey(storageKey)) {
          if (finalValue === null || finalValue === undefined) {
            void deleteCloudState(storageKey);
          } else if (typeof finalValue === 'object') {
            const now = Date.now();
            scheduleCloudStateSave(storageKey, finalValue, {
              delayMs: 400,
              clientUpdatedAt: now,
            });
          }
        }
        return finalValue;
      });
    },
    [storageKey, syncCloud]
  );

  const clear = useCallback(() => {
    localDirtyRef.current = true;
    setValueState(initialValueRef.current);
    clearAiJson(storageKey);
    if (syncCloud && toCloudSyncKey(storageKey)) {
      void deleteCloudState(storageKey);
    }
  }, [storageKey, syncCloud]);

  return { value, setValue, clear };
}
