'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import useForegroundSync from '@/hooks/useForegroundSync';
import { fetchCloudState, saveCloudState, scheduleCloudStateSave } from '@/services/syncService';
import { aiDraftKeys, readAiJson, writeAiJson } from '@/utils/aiDraftStore';

export default function useProjectPlanDraft(userId, busy) {
  const key = aiDraftKeys.planPreview(userId);
  const [draft, setDraft] = useState(null);
  const snapshot = useRef({ savedAt: 0, draft: null });
  const busyRef = useRef(busy);
  busyRef.current = busy;

  const applySnapshot = useCallback((value) => {
    snapshot.current = value;
    writeAiJson(key, value);
    setDraft(value.draft);
  }, [key]);

  const readRemote = useCallback(async () => {
    if (busyRef.current) return false;
    const remote = await fetchCloudState(key);
    if (busyRef.current) return false;
    const savedAt = remote?.client_updated_at;
    if (Number.isFinite(savedAt) && savedAt > snapshot.current.savedAt) {
      applySnapshot({ savedAt, draft: remote.payload?.draft ?? null });
    }
    return Boolean(remote);
  }, [applySnapshot, key]);

  useEffect(() => {
    const local = readAiJson(key);
    if (local?.savedAt > snapshot.current.savedAt) {
      applySnapshot(local);
    }
    void readRemote();
  }, [applySnapshot, key, readRemote]);

  useForegroundSync(readRemote, { pollIntervalMs: 8000, refreshOnBaseline: true });

  const updateDraft = useCallback((updater) => {
    const nextDraft = typeof updater === 'function' ? updater(snapshot.current.draft) : updater;
    if (nextDraft === snapshot.current.draft) return;
    const savedAt = Math.max(Date.now(), snapshot.current.savedAt + 1);
    applySnapshot({ draft: nextDraft, savedAt });
    if (nextDraft) {
      scheduleCloudStateSave(key, { draft: nextDraft }, { delayMs: 300, clientUpdatedAt: savedAt });
    } else {
      // Keep a timestamped empty value so an older draft cannot return after confirmation.
      void saveCloudState(key, { draft: null }, savedAt);
    }
  }, [applySnapshot, key]);

  return [draft, updateDraft];
}
