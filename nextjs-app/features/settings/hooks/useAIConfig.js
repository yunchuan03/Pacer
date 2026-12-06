'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '@/services/http';

function unwrapResult(result) {
  if (result?.error) throw new Error(result.error);
  return result?.data;
}

export const useAIConfig = (userId = 1) => {
  const [configs, setConfigs] = useState([]);
  const [activeConfig, setActiveConfigState] = useState(null);
  const [providers, setProviders] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);

  // 获取提供商信息
  const fetchProviders = useCallback(async () => {
    try {
      const data = unwrapResult(await apiRequest('/ai-config/providers'));
      setProviders(Array.isArray(data) ? data : []);
    } catch (fetchError) {
      console.error('获取提供商信息失败:', fetchError);
      setError('获取提供商信息失败');
    }
  }, []);

  // 获取用户配置
  const fetchConfigs = useCallback(async () => {
    try {
      setIsLoading(true);
      const data = unwrapResult(await apiRequest(`/ai-config/user/${userId}`));
      setConfigs(Array.isArray(data) ? data : []);
      
      // 获取激活配置
      try {
        const activeData = unwrapResult(await apiRequest(`/ai-config/user/${userId}/active`));
        setActiveConfigState(activeData);
      } catch (activeError) {
        // 如果没有激活配置，这是正常的
        setActiveConfigState(null);
      }
      
      setError(null);
    } catch (error) {
      console.error('获取AI配置失败:', error);
      setError('获取AI配置失败');
    } finally {
      setIsLoading(false);
    }
  }, [userId]);

  // 创建配置
  const createConfig = async (configData) => {
    try {
      const data = unwrapResult(
        await apiRequest('/ai-config/', {
          method: 'POST',
          body: JSON.stringify(configData),
        })
      );
      await fetchConfigs(); // 重新获取配置列表
      return data;
    } catch (createError) {
      console.error('创建AI配置失败:', createError);
      throw new Error(createError.message || '创建AI配置失败');
    }
  };

  // 更新配置
  const updateConfig = async (configId, configData) => {
    try {
      const data = unwrapResult(
        await apiRequest(`/ai-config/${configId}`, {
          method: 'PUT',
          body: JSON.stringify(configData),
        })
      );
      await fetchConfigs(); // 重新获取配置列表
      return data;
    } catch (updateError) {
      console.error('更新AI配置失败:', updateError);
      throw new Error(updateError.message || '更新AI配置失败');
    }
  };

  // 删除配置
  const deleteConfig = async (configId, userId) => {
    try {
      unwrapResult(
        await apiRequest(`/ai-config/${configId}`, {
          method: 'DELETE',
          params: { user_id: userId },
        })
      );
      await fetchConfigs(); // 重新获取配置列表
    } catch (deleteError) {
      console.error('删除AI配置失败:', deleteError);
      throw new Error(deleteError.message || '删除AI配置失败');
    }
  };

  // 设置激活配置
  const setActiveConfig = async (userId, configId) => {
    try {
      unwrapResult(
        await apiRequest(`/ai-config/user/${userId}/set-active/${configId}`, {
          method: 'POST',
        })
      );
      await fetchConfigs(); // 重新获取配置列表
    } catch (activeError) {
      console.error('设置激活配置失败:', activeError);
      throw new Error(activeError.message || '设置激活配置失败');
    }
  };

  // 测试连接
  const testConnection = async (testData) => {
    try {
      return unwrapResult(
        await apiRequest('/ai-config/test', {
          method: 'POST',
          body: JSON.stringify(testData),
        })
      );
    } catch (testError) {
      console.error('测试连接失败:', testError);
      throw new Error(testError.message || '测试连接失败');
    }
  };

  // 测试指定配置的连接
  const testConfigConnection = async (configId, userId) => {
    try {
      const data = unwrapResult(
        await apiRequest(`/ai-config/${configId}/test`, {
          method: 'POST',
          params: { user_id: userId },
        })
      );
      await fetchConfigs(); // 重新获取配置列表以更新测试状态
      return data;
    } catch (testError) {
      console.error('测试配置连接失败:', testError);
      throw new Error(testError.message || '测试配置连接失败');
    }
  };

  // 初始化数据
  useEffect(() => {
    void Promise.all([fetchProviders(), fetchConfigs()]);
  }, [fetchConfigs, fetchProviders]);

  return {
    configs,
    activeConfig,
    providers,
    isLoading,
    error,
    createConfig,
    updateConfig,
    deleteConfig,
    setActiveConfig,
    testConnection,
    testConfigConnection,
    refreshConfigs: fetchConfigs
  };
};
