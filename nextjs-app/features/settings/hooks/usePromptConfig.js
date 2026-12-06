'use client';

import { useCallback, useEffect, useState } from 'react';
import promptConfigService, { DEFAULT_PROMPT_CONFIGS } from '@/services/promptConfigService';

export const usePromptConfig = () => {
  const [configs, setConfigs] = useState({ ...DEFAULT_PROMPT_CONFIGS });
  const [sceneOptions, setSceneOptions] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState(null);

  const loadConfigs = useCallback(async () => {
    try {
      setIsLoading(true);
      const nextConfigs = await promptConfigService.getConfigs();
      setConfigs(nextConfigs);
      setSceneOptions(
        Object.values(nextConfigs).map((item) => ({
          key: item.scene,
          label: item.label,
        }))
      );
      setError(null);
    } catch (loadError) {
      console.error('加载 Prompt 配置失败:', loadError);
      setError(loadError.message || '加载 Prompt 配置失败');
    } finally {
      setIsLoading(false);
    }
  }, []);

  const updateScenePrompt = useCallback(async (scene, payload) => {
    try {
      setIsSaving(true);
      const nextConfigs = await promptConfigService.updateScene(scene, payload);
      setConfigs(nextConfigs);
      setSceneOptions(
        Object.values(nextConfigs).map((item) => ({
          key: item.scene,
          label: item.label,
        }))
      );
      setError(null);
      return nextConfigs;
    } catch (saveError) {
      console.error('保存 Prompt 配置失败:', saveError);
      setError(saveError.message || '保存 Prompt 配置失败');
      throw saveError;
    } finally {
      setIsSaving(false);
    }
  }, []);

  const resetScenePrompt = useCallback(async (scene) => {
    try {
      setIsSaving(true);
      const nextConfigs = await promptConfigService.resetScene(scene);
      setConfigs(nextConfigs);
      setSceneOptions(
        Object.values(nextConfigs).map((item) => ({
          key: item.scene,
          label: item.label,
        }))
      );
      setError(null);
      return nextConfigs;
    } catch (resetError) {
      console.error('重置 Prompt 配置失败:', resetError);
      setError(resetError.message || '重置 Prompt 配置失败');
      throw resetError;
    } finally {
      setIsSaving(false);
    }
  }, []);

  useEffect(() => {
    loadConfigs();
  }, [loadConfigs]);

  return {
    configs,
    sceneOptions,
    isLoading,
    isSaving,
    error,
    updateScenePrompt,
    resetScenePrompt,
    refreshConfigs: loadConfigs,
  };
};

export default usePromptConfig;
