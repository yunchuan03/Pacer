'use client';

import React, { useMemo, useState } from 'react';
import { FiCheck, FiEdit2, FiPlus, FiTrash2, FiWifi, FiX } from 'react-icons/fi';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { useModal } from '@/context/ModalContext';
import { getCurrentUserId } from '@/services/userSession';
import { useAIConfig } from '../hooks/useAIConfig';

const maskApiKey = (apiKey = '') => {
  if (!apiKey) return '未填写';
  if (apiKey.length <= 8) {
    return `${apiKey.slice(0, 2)}${'*'.repeat(Math.max(apiKey.length - 2, 4))}`;
  }
  return `${apiKey.slice(0, 4)}***${apiKey.slice(-4)}`;
};

const createInitialFormData = (config = null) => ({
  provider: config?.provider || 'openai',
  model_name: config?.model_name || '',
  api_key: config?.api_key || '',
  api_base_url: config?.api_base_url || '',
  max_tokens: config?.max_tokens ?? 4000,
  temperature: config?.temperature ?? 0.7,
  timeout: config?.timeout ?? 30,
  extra_params: config?.extra_params || {},
});

const AIConfigFormModal = ({ editingConfig, providers, onSubmit, onCancel }) => {
  const [formData, setFormData] = useState(() => createInitialFormData(editingConfig));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  const providerOptions = useMemo(
    () => providers.map((provider) => ({ value: provider.provider, label: provider.name })),
    [providers]
  );

  const defaultModels = useMemo(() => {
    const providerInfo = providers.find((item) => item.provider === formData.provider);
    return providerInfo?.default_models || [];
  }, [providers, formData.provider]);

  const handleSubmit = async (event) => {
    event.preventDefault();
    setSubmitError('');
    setIsSubmitting(true);
    try {
      await onSubmit(formData, editingConfig);
    } catch (err) {
      setSubmitError(err?.message || '保存配置失败。');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-config-modal-title"
      className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-rule bg-paper p-6 font-sans text-ink-body shadow-[0_8px_24px_-8px_rgba(35,33,30,0.12)]"
    >
      <div className="mb-6 flex items-start justify-between gap-4 border-b border-rule pb-4">
        <h2
          id="ai-config-modal-title"
          className="font-display text-lg font-semibold tracking-tight text-ink md:text-xl"
        >
          {editingConfig ? '编辑 AI 配置' : '添加 AI 配置'}
        </h2>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onCancel}
          aria-label="关闭弹窗"
        >
          <FiX className="h-4 w-4" />
        </Button>
      </div>

      {submitError ? (
        <InlineNotice tone="error" className="mb-4">
          {submitError}
        </InlineNotice>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="space-y-2">
          <Label htmlFor="ai-provider">AI 提供商</Label>
          <Select
            id="ai-provider"
            variant="underline"
            value={formData.provider}
            onChange={(event) => {
              const nextProvider = event.target.value;
              setFormData((prev) => ({
                ...prev,
                provider: nextProvider,
                model_name: '',
                api_base_url:
                  providers.find((provider) => provider.provider === nextProvider)?.api_base_url || '',
              }));
            }}
            required
          >
            {providerOptions.map((provider) => (
              <option key={provider.value} value={provider.value}>
                {provider.label}
              </option>
            ))}
          </Select>
        </div>

        <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_16rem]">
          <div className="space-y-2">
            <Label htmlFor="ai-model-name">模型名称</Label>
            <Input
              id="ai-model-name"
              type="text"
              variant="underline"
              value={formData.model_name}
              onChange={(event) => setFormData((prev) => ({ ...prev, model_name: event.target.value }))}
              placeholder="输入模型名称"
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ai-preset-model">预设模型</Label>
            <Select
              id="ai-preset-model"
              variant="underline"
              value=""
              onChange={(event) => {
                if (event.target.value) {
                  setFormData((prev) => ({ ...prev, model_name: event.target.value }));
                }
              }}
            >
              <option value="">选择预设模型</option>
              {defaultModels.map((model) => (
                <option key={model} value={model}>
                  {model}
                </option>
              ))}
            </Select>
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="ai-api-key">API 密钥</Label>
          <Input
            id="ai-api-key"
            type="password"
            variant="underline"
            value={formData.api_key}
            onChange={(event) => setFormData((prev) => ({ ...prev, api_key: event.target.value }))}
            placeholder="输入 API 密钥"
            required
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="ai-base-url">API 基础 URL（可选）</Label>
          <Input
            id="ai-base-url"
            type="url"
            variant="underline"
            value={formData.api_base_url}
            onChange={(event) => setFormData((prev) => ({ ...prev, api_base_url: event.target.value }))}
            placeholder="例如 https://api.openai.com/v1（自动补全 /chat/completions）"
          />
        </div>

        <div className="grid gap-6 md:grid-cols-3">
          <div className="space-y-2">
            <Label htmlFor="ai-max-tokens">最大 Token</Label>
            <Input
              id="ai-max-tokens"
              type="number"
              variant="underline"
              className="font-mono tabular-nums"
              value={formData.max_tokens}
              onChange={(event) =>
                setFormData((prev) => ({
                  ...prev,
                  max_tokens: parseInt(event.target.value, 10) || 4000,
                }))
              }
              min="1"
              max="32000"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ai-temperature">温度参数</Label>
            <Input
              id="ai-temperature"
              type="number"
              variant="underline"
              className="font-mono tabular-nums"
              value={formData.temperature}
              onChange={(event) =>
                setFormData((prev) => ({
                  ...prev,
                  temperature: Number.isNaN(parseFloat(event.target.value))
                    ? 0.7
                    : parseFloat(event.target.value),
                }))
              }
              min="0"
              max="2"
              step="0.1"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ai-timeout">超时时间（秒）</Label>
            <Input
              id="ai-timeout"
              type="number"
              variant="underline"
              className="font-mono tabular-nums"
              value={formData.timeout}
              onChange={(event) =>
                setFormData((prev) => ({
                  ...prev,
                  timeout: parseInt(event.target.value, 10) || 30,
                }))
              }
              min="5"
              max="300"
            />
          </div>
        </div>

        <div className="flex flex-wrap justify-end gap-3 border-t border-rule pt-4">
          <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={isSubmitting}>
            取消
          </Button>
          <Button type="submit" variant="primary" size="sm" disabled={isSubmitting}>
            {isSubmitting ? '保存中...' : editingConfig ? '更新配置' : '创建配置'}
          </Button>
        </div>
      </form>
    </div>
  );
};

const AIConfigSettings = () => {
  const userId = getCurrentUserId();
  const { openModal, closeModal } = useModal();
  const {
    configs,
    providers,
    isLoading,
    error,
    createConfig,
    updateConfig,
    deleteConfig,
    setActiveConfig,
    testConnection,
    testConfigConnection,
  } = useAIConfig(userId);

  const [testingConfig, setTestingConfig] = useState(null);
  const [feedback, setFeedback] = useState(null);

  const handleSaveConfig = async (formData, editingConfig) => {
    setFeedback(null);
    if (editingConfig) {
      await updateConfig(editingConfig.id, formData);
      setFeedback({ tone: 'success', message: 'AI 配置已更新。' });
    } else {
      await createConfig({ ...formData, user_id: userId });
      setFeedback({ tone: 'success', message: 'AI 配置已创建。' });
    }
    closeModal();
  };

  const openCreateForm = () => {
    setFeedback(null);
    openModal(
      <AIConfigFormModal
        editingConfig={null}
        providers={providers}
        onSubmit={handleSaveConfig}
        onCancel={closeModal}
      />
    );
  };

  const handleEdit = (config) => {
    setFeedback(null);
    openModal(
      <AIConfigFormModal
        editingConfig={config}
        providers={providers}
        onSubmit={handleSaveConfig}
        onCancel={closeModal}
      />
    );
  };

  const handleDelete = (config) => {
    openModal(
      <ConfirmDialog
        title="删除 AI 配置"
        description={`确定要删除“${getProviderName(config.provider)} · ${config.model_name}”配置吗？此操作无法撤销。`}
        confirmLabel="确认删除"
        cancelLabel="取消"
        tone="danger"
        onCancel={closeModal}
        onConfirm={async () => {
          setFeedback(null);
          try {
            await deleteConfig(config.id, userId);
            closeModal();
            setFeedback({ tone: 'success', message: 'AI 配置已删除。' });
          } catch (deleteError) {
            console.error('删除配置失败:', deleteError);
            closeModal();
            setFeedback({ tone: 'error', message: deleteError.message || '删除配置失败。' });
          }
        }}
      />
    );
  };

  const handleSetActive = async (configId) => {
    setFeedback(null);
    try {
      await setActiveConfig(userId, configId);
      setFeedback({ tone: 'success', message: '已切换激活配置。' });
    } catch (activeError) {
      console.error('设置激活配置失败:', activeError);
      setFeedback({ tone: 'error', message: activeError.message || '设置激活配置失败。' });
    }
  };

  const handleTestConnection = async (config) => {
    setTestingConfig(config.id);
    setFeedback(null);
    try {
      const result =
        typeof testConfigConnection === 'function'
          ? await testConfigConnection(config.id, userId)
          : await testConnection({
              provider: config.provider,
              model_name: config.model_name,
              api_key: config.api_key,
              api_base_url: config.api_base_url,
              timeout: config.timeout,
              extra_params: config.extra_params || {},
            });

      if (result.success) {
        setFeedback({
          tone: 'success',
          message: `连接测试成功，响应时间约 ${result.response_time?.toFixed(2) || '0.00'} 秒。`,
        });
      } else {
        const rawDetails =
          typeof result.error_details === 'string' ? result.error_details.trim() : '';
        const baseMessage = result.message || '未知错误';
        const hasDetailsInMessage = rawDetails && baseMessage.includes(rawDetails);
        const detailSuffix =
          rawDetails && !hasDetailsInMessage
            ? `（详情: ${rawDetails.slice(0, 180)}${rawDetails.length > 180 ? '...' : ''}）`
            : '';
        setFeedback({ tone: 'error', message: `连接测试失败：${baseMessage}${detailSuffix}` });
      }
    } catch (testError) {
      setFeedback({ tone: 'error', message: `连接测试失败：${testError.message}` });
    } finally {
      setTestingConfig(null);
    }
  };

  const getProviderName = (provider) => {
    const providerInfo = providers.find((item) => item.provider === provider);
    return providerInfo?.name || provider;
  };

  if (isLoading) {
    return (
      <div className="flex min-h-[200px] items-center justify-center">
        <LoadingSpinner label="加载配置..." />
      </div>
    );
  }

  return (
    <div className="max-w-5xl space-y-6 font-sans text-ink-body">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-rule pb-4">
        <p className="text-sm text-ink-body">管理用于项目规划与日程拆分的模型连接配置。</p>
        <Button type="button" variant="primary" size="sm" onClick={openCreateForm}>
          <FiPlus className="h-3.5 w-3.5" />
          <span>添加配置</span>
        </Button>
      </div>

      {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}

      {feedback ? (
        <InlineNotice tone={feedback.tone} onDismiss={() => setFeedback(null)}>
          {feedback.message}
        </InlineNotice>
      ) : null}

      {configs.length === 0 ? (
        <div className="rounded-md border border-dashed border-rule bg-paper-muted px-6 py-10 text-center text-sm text-ink-muted">
          日程和路线推荐可以直接使用。需要 AI 拆解目标或整理灵感时，再添加模型。
        </div>
      ) : (
        <div className="divide-y divide-rule border-t border-rule">
          {configs.map((config) => (
            <div
              key={config.id}
              className={`py-5 transition-colors ${
                config.is_active ? 'border-l-2 border-l-seal pl-4' : 'pl-0'
              }`}
            >
              <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                <div className="w-full min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="break-words font-sans text-base font-semibold text-ink">
                      {getProviderName(config.provider)} · {config.model_name}
                    </h3>
                    {config.is_active ? (
                      <StatusBadge tone="seal" dot>
                        激活中
                      </StatusBadge>
                    ) : null}
                    {config.is_tested ? (
                      <StatusBadge tone="moss" dot>
                        已连通
                      </StatusBadge>
                    ) : null}
                  </div>
                  <div className="space-y-1 text-sm text-ink-body">
                    <p>
                      API 密钥：
                      <span className="font-mono tabular-nums text-ink">
                        {maskApiKey(config.api_key)}
                      </span>
                    </p>
                    {config.api_base_url ? (
                      <p className="break-all">API 地址：{config.api_base_url}</p>
                    ) : null}
                    <p className="font-sans text-xs tabular-nums text-ink-muted">
                      最大 Token：{config.max_tokens} · 温度：{config.temperature}
                    </p>
                    {config.last_test_time ? (
                      <p className="font-sans text-xs tabular-nums text-ink-muted">
                        最后测试：{new Date(config.last_test_time).toLocaleString()}
                      </p>
                    ) : null}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => handleTestConnection(config)}
                    disabled={testingConfig === config.id}
                  >
                    <FiWifi className="h-3.5 w-3.5" />
                    <span>{testingConfig === config.id ? '测试中' : '测试连接'}</span>
                  </Button>
                  {!config.is_active ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => handleSetActive(config.id)}
                    >
                      <FiCheck className="h-3.5 w-3.5" />
                      <span>设为激活</span>
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => handleEdit(config)}
                  >
                    <FiEdit2 className="h-3.5 w-3.5" />
                    <span>编辑</span>
                  </Button>
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    onClick={() => handleDelete(config)}
                  >
                    <FiTrash2 className="h-3.5 w-3.5" />
                    <span>删除</span>
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default AIConfigSettings;
