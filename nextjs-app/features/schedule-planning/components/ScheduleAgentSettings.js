'use client';

import { useState } from 'react';
import { dailyLimit, readAgentSettings, saveAgentSettings } from '../utils/agentMemory';

export default function ScheduleAgentSettings() {
  const [settings, setSettings] = useState(readAgentSettings);
  const [error, setError] = useState('');
  const update = (patch) => {
    const next = { ...settings, ...patch };
    if (!saveAgentSettings(next)) return setError('本机无法保存偏好，设置没有更改。');
    setSettings(next);
    setError('');
  };
  return (
    <details className="border-t border-rule text-sm text-ink-body">
      <summary className="min-h-12 cursor-pointer py-3 font-medium text-ink">
        AI 日程助理{settings.enabled ? ' · 已开启' : ''}
      </summary>
      <p className="text-xs leading-5">
        开启后，查看今天或进度变化时，助理会主动试排。会将你的描述、长期偏好、候选任务、项目进度与空档发给已配置的模型。
        每天最多自动规划 {dailyLimit} 次，每次最多调用模型 4 次，可能产生费用。
      </p>
      <label className="flex min-h-12 cursor-pointer items-center gap-2">
        <input type="checkbox" className="size-4 accent-ink" checked={settings.enabled}
          onChange={(event) => update({ enabled: event.target.checked })} />
        在本机启用 AI 日程助理
      </label>
      {settings.enabled ? (
        <div className="space-y-2 pb-3">
          <label className="block">长期偏好
            <textarea className="mt-1 block w-full rounded-lg border border-rule bg-paper p-2 text-base"
              maxLength={300} rows={2} placeholder="例如，上午留给写作，晚上只做轻松的事"
              value={settings.preference} onChange={(event) => update({ preference: event.target.value })} />
          </label>
          <label className="flex min-h-11 cursor-pointer items-center gap-2">
            <input type="checkbox" className="size-4 shrink-0 accent-ink" checked={settings.recall}
              onChange={(event) => update({ recall: event.target.checked })} />
            参考近 14 天的行为和个人记忆
          </label>
          <p className="text-xs leading-5">模型会收到完成时段、推迟和收工等统计。网页版还会使用已开启的个人画像。关闭此项会清除本机助理记录的操作偏好。</p>
        </div>
      ) : null}
      {error ? <p role="alert" className="text-sm text-seal">{error}</p> : null}
    </details>
  );
}
