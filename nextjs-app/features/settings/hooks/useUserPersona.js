'use client';

import { useCallback, useEffect, useState } from 'react';
import userPersonaService, {
  EMPTY_USER_PERSONA,
  normalizeUserPersona,
} from '@/services/userPersonaService';

const findEntryIndex = (entries, entryId) =>
  entries.findIndex((entry) => entry.id === entryId || (entryId != null && String(entry.id) === String(entryId)));

/**
 * AI 长期画像状态管理：
 * - 加载与刷新画像
 * - 保存结构化维度（含 AI 整理结果回填）
 * - 无感自动记忆开关、单条记忆删除、整体清空
 * 所有写操作以服务端返回为准，避免本地状态漂移。
 */
export const useUserPersona = () => {
  const [persona, setPersona] = useState({ ...EMPTY_USER_PERSONA });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const clearNotice = useCallback(() => setNotice(null), []);

  const refreshPersona = useCallback(async () => {
    try {
      setLoading(true);
      const nextPersona = await userPersonaService.getUserPersona();
      setPersona(nextPersona);
      setError(null);
      return nextPersona;
    } catch (loadError) {
      console.error('加载 AI 长期画像失败:', loadError);
      setError(loadError.message || '加载 AI 长期画像失败');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const runMutation = useCallback(
    async (mutate, successMessage) => {
      try {
        setSaving(true);
        setError(null);
        const nextPersona = await mutate();
        setPersona(nextPersona);
        setNotice({ tone: 'success', message: successMessage });
        return nextPersona;
      } catch (mutationError) {
        console.error('更新 AI 长期画像失败:', mutationError);
        setError(mutationError.message || '更新 AI 长期画像失败');
        throw mutationError;
      } finally {
        setSaving(false);
      }
    },
    []
  );

  const savePersona = useCallback(
    (patch) =>
      runMutation(() => userPersonaService.updateUserPersona(patch), '画像修改已保存。'),
    [runMutation]
  );

  const toggleMemoryEnabled = useCallback(
    (enabled) =>
      runMutation(
        () => userPersonaService.updateUserPersona({ memory_enabled: enabled }),
        enabled ? '已开启无感自动记忆。' : '已暂停无感自动记忆。'
      ),
    [runMutation]
  );

  const deleteMemoryEntry = useCallback(
    (entryId) =>
      runMutation(async () => {
        const current = await userPersonaService.getUserPersona();
        const index = findEntryIndex(current.memory_entries, entryId);
        if (index === -1) {
          throw new Error('未找到该记忆条目，请刷新后重试。');
        }
        const remaining = current.memory_entries.filter((_, entryIndex) => entryIndex !== index);
        return userPersonaService.updateUserPersona({ memory_entries: remaining });
      }, '已删除该条记忆。'),
    [runMutation]
  );

  const resetPersona = useCallback(
    () =>
      runMutation(async () => {
        await userPersonaService.clearUserPersona();
        try {
          return await userPersonaService.getUserPersona();
        } catch (reloadError) {
          // 清空已成功但重新加载失败时，回退到空画像，避免展示脏数据。
          return normalizeUserPersona({});
        }
      }, '画像已清空。'),
    [runMutation]
  );

  useEffect(() => {
    refreshPersona();
  }, [refreshPersona]);

  return {
    persona,
    loading,
    saving,
    error,
    notice,
    refreshPersona,
    savePersona,
    toggleMemoryEnabled,
    deleteMemoryEntry,
    resetPersona,
    clearNotice,
  };
};

export default useUserPersona;