'use client';

import { useCallback, useEffect, useRef } from 'react';
import { fetchSyncSummary } from '@/services/syncService';
import { subscribeNativeAppResume } from '@/services/nativeBridge';

const DEFAULT_MIN_INTERVAL_MS = 3000;

/**
 * 跨端切前台自动同步 Hook。
 *
 * 当用户从手机/另一标签页切回当前页面，或网络从离线恢复时：
 * 1. 先请求轻量的 `GET /sync/summary` 获取云端指纹 `revision`；
 * 2. 仅当 `revision` 相对上次已知值发生变化时，才触发 `onSyncNeeded()` 静默刷新业务数据；
 * 3. 若后端暂不可达或未提供 summary，则静默跳过，绝不影响页面交互。
 */
export default function useForegroundSync(
  onSyncNeeded,
  { enabled = true, minIntervalMs = DEFAULT_MIN_INTERVAL_MS, pollIntervalMs = 0, refreshOnBaseline = false, onAvailabilityChange } = {}
) {
  const callbackRef = useRef(onSyncNeeded);
  callbackRef.current = onSyncNeeded;
  const availabilityRef = useRef(onAvailabilityChange);
  availabilityRef.current = onAvailabilityChange;

  const lastRevisionRef = useRef(null);
  const needsRefreshRef = useRef(false);
  const lastCheckedAtRef = useRef(0);
  const inFlightRef = useRef(false);

  const checkAndSync = useCallback(
    async ({ force = false } = {}) => {
      if (!enabled || inFlightRef.current) {
        return false;
      }
      const now = Date.now();
      if (!force && now - lastCheckedAtRef.current < minIntervalMs) {
        return false;
      }
      inFlightRef.current = true;
      lastCheckedAtRef.current = now;

      try {
        const summary = await fetchSyncSummary();
        availabilityRef.current?.(Boolean(summary?.revision));
        if (!summary?.revision) {
          needsRefreshRef.current = true;
          return false;
        }
        const prevRevision = lastRevisionRef.current;
        // 首次记录基线指纹时不额外触发重拉，仅在后续检测到云端变更时同步
        if (needsRefreshRef.current || ((prevRevision !== null || refreshOnBaseline) && prevRevision !== summary.revision)) {
          if (await callbackRef.current?.(summary) === false) return false;
          needsRefreshRef.current = false;
          lastRevisionRef.current = summary.revision;
          return true;
        }
        lastRevisionRef.current = summary.revision;
        return false;
      } finally {
        inFlightRef.current = false;
      }
    },
    [enabled, minIntervalMs, refreshOnBaseline]
  );

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || typeof document === 'undefined') {
      return undefined;
    }

    // 挂载时静默建立基线 revision（不触发重复首屏请求）
    void checkAndSync({ force: true });

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void checkAndSync();
      }
    };

    const handleFocus = () => {
      void checkAndSync();
    };

    const handleOnline = () => {
      void checkAndSync({ force: true });
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('online', handleOnline);
    const unsubscribeNativeResume = subscribeNativeAppResume(() => {
      void checkAndSync({ force: true });
    });

    const pollTimer =
      pollIntervalMs > 0
        ? window.setInterval(() => {
            if (document.visibilityState === 'visible') {
              void checkAndSync();
            }
          }, pollIntervalMs)
        : null;

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('online', handleOnline);
      unsubscribeNativeResume();
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
      }
    };
  }, [enabled, checkAndSync, pollIntervalMs]);

  return { checkAndSync };
}
