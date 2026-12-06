import React, { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { DeviceModel } from './deviceModel';

const DEFAULT_URL = 'https://api.openai.com/v1';

export default function DeviceModelSettings() {
  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState(null);
  const [baseUrl, setBaseUrl] = useState(DEFAULT_URL);
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    DeviceModel.read().then((config) => {
      if (!active) return;
      setSaved(config);
      setBaseUrl(config.baseUrl || DEFAULT_URL);
      setModel(config.model || '');
      setLoaded(true);
    }).catch(() => {
      if (active) setError('无法读取模型配置，请重新打开应用');
    });
    return () => { active = false; };
  }, []);

  const hasKey = saved?.hasKey && saved.baseUrl === baseUrl.trim().replace(/\/+$/, '');

  async function save(event) {
    event.preventDefault();
    if (saving || !loaded) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const config = await DeviceModel.save({ baseUrl, model, apiKey });
      setSaved(config);
      setBaseUrl(config.baseUrl);
      setModel(config.model);
      setApiKey('');
      setNotice('模型配置已保存');
    } catch (cause) {
      setError(cause.message || '模型配置保存失败，请重试');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-4 rounded-xl border border-rule bg-paper p-4">
      <p className="text-sm text-ink-body">
        API Key 加密保存在这台手机上。使用 AI 整理时，手机直接连接模型服务。
      </p>
      <form onSubmit={save} autoComplete="off">
        <fieldset disabled={!loaded || saving} className="min-w-0 space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="device-model-url" className="block text-sm font-medium text-ink">API 地址</label>
            <Input id="device-model-url" type="url" variant="boxed" inputMode="url" autoCapitalize="none"
              spellCheck={false} required maxLength={1000} value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="device-model-id" className="block text-sm font-medium text-ink">模型 ID</label>
            <Input id="device-model-id" variant="boxed" autoCapitalize="none" spellCheck={false}
              required maxLength={200} placeholder="填写服务商提供的模型 ID" value={model}
              onChange={(event) => setModel(event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="device-model-key" className="block text-sm font-medium text-ink">API Key</label>
            <Input id="device-model-key" type="password" variant="boxed" autoComplete="off"
              required={!hasKey} maxLength={2048} placeholder={hasKey ? '已保存，留空可继续使用' : '填写服务商提供的 API Key'}
              value={apiKey} onChange={(event) => setApiKey(event.target.value)} />
          </div>
          <p className="text-xs text-ink-muted">支持兼容 OpenAI Chat Completions 且可调用工具的模型。</p>
          <Button type="submit" className="min-h-11">{saving ? '保存中…' : '保存配置'}</Button>
        </fieldset>
      </form>
      {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
      {notice ? <p role="status" className="text-sm text-moss">{notice}</p> : null}
    </section>
  );
}
