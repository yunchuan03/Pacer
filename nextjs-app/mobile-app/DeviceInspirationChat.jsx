import React, { useEffect, useRef, useState } from 'react';
import { FiTrash2 } from 'react-icons/fi';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Textarea } from '@/components/ui/input';
import ModelRecovery, { ModelSetup } from '@/components/ai/ModelRecovery';
import usePersistedDraft from '@/hooks/usePersistedDraft';
import { aiDraftKeys, clearAiJson, compactConversationSnapshot, readAiJson, writeAiJson } from '@/utils/aiDraftStore';
import { ORGANIZE_RECENT_PROMPT, organizeRecentInspirations, runInspirationAssistant } from './deviceInspirationAssistant';
import { DeviceModel } from './deviceModel';
import DeviceModelSettings from './DeviceModelSettings';

const HISTORY_KEY = aiDraftKeys.conversation('device-idea-triage', 1);

function newMessage(role, content) {
  return { id: crypto.randomUUID(), role, content };
}

export default function DeviceInspirationChat({ active }) {
  const [configured, setConfigured] = useState(null);
  const [messages, setMessages] = useState(() => readAiJson(HISTORY_KEY)?.messages ?? []);
  const { value, setValue, clear } = usePersistedDraft(aiDraftKeys.ideaTriageDraft(1), { syncCloud: false });
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [error, setError] = useState('');
  const sending = useRef(false);
  const [failed, setFailed] = useState(null);
  const scrollbox = useRef(null);

  useEffect(() => {
    if (!active) {
      setConfirmClear(false);
      return;
    }
    let mounted = true;
    setConfigured(null);
    DeviceModel.read().then(({ hasKey }) => {
      if (mounted) setConfigured(hasKey);
    }).catch(() => {
      if (mounted) setConfigured(false);
    });
    return () => { mounted = false; };
  }, [active]);

  useEffect(() => {
    if (active && scrollbox.current) scrollbox.current.scrollTop = scrollbox.current.scrollHeight;
  }, [active, messages, busy]);

  function persist(nextMessages) {
    const snapshot = compactConversationSnapshot({ messages: nextMessages });
    setMessages(snapshot.messages);
    writeAiJson(HISTORY_KEY, snapshot);
    return snapshot.messages;
  }

  function clearHistory() {
    if (sending.current) return;
    setFailed(null);
    setConfirmClear(false);
    if (!clearAiJson(HISTORY_KEY)) {
      setError('无法清空本机聊天记录，请重试。');
      return;
    }
    setMessages([]);
    setError('');
  }

  async function send(text, { organizeRecent = false } = {}) {
    const content = text.trim();
    if (!configured || sending.current || !content) return;
    sending.current = true;
    setBusy(true);
    setFailed(null);
    setError('');
    if (!organizeRecent) clear();
    const history = persist([...messages, newMessage('user', content)]);
    try {
      const reply = organizeRecent ? await organizeRecentInspirations() : await runInspirationAssistant(history);
      persist([...history, newMessage('assistant', reply)]);
    } catch (cause) {
      setFailed({ organizeRecent });
      setError(cause.message || 'AI 整理未完成，请稍后重试');
      persist(messages);
      if (!organizeRecent) setValue(text);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-2" aria-label="AI 整理">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 border-b border-rule pb-1">
        <Button type="button" variant="ghost" size="sm" className="min-h-11 px-2 text-ink-muted"
          disabled={busy || !messages.length} onClick={() => setConfirmClear(true)}>
          <FiTrash2 aria-hidden="true" />清空聊天记录
        </Button>
        {configured ? (
          <Button type="button" variant="secondary" className="min-h-11" disabled={busy}
            onClick={() => void send(ORGANIZE_RECENT_PROMPT, { organizeRecent: true })}>
            整理最近 5 条
          </Button>
        ) : null}
      </div>
      {active && confirmClear ? (
        <ConfirmDialog
          modal
          title="清空聊天记录？"
          description="将删除这台手机上的助手对话，无法撤销。已保存的灵感和未发送的草稿会保留。"
          tone="danger"
          confirmLabel="确认清空"
          confirmDisabled={busy}
          onConfirm={clearHistory}
          onCancel={() => setConfirmClear(false)}
        />
      ) : null}
      {configured === false ? (
        <div className="space-y-2 rounded-xl border border-rule bg-paper-muted/40 p-4">
          <p className="text-sm text-ink">先填写模型 API 地址、模型 ID 和 API Key，就可以在手机上使用 AI 整理。</p>
          <ModelSetup label="打开模型配置" settings={<DeviceModelSettings />}
            onReturn={() => DeviceModel.read().then(({ hasKey }) => setConfigured(hasKey)).catch(() => setConfigured(false))} />
        </div>
      ) : null}
      <div ref={scrollbox} className="min-h-0 flex-1 space-y-3 overflow-y-auto py-2" role="log" aria-label="灵感对话">
        {configured && !messages.length ? (
          <p className="px-1 text-sm text-ink-muted">可以请助手整理已保存的灵感，也可以说「帮我记下一条灵感」。</p>
        ) : null}
        {messages.map(({ id, role, content }) => (
          <p key={id} className={`max-w-[92%] whitespace-pre-wrap break-words rounded-xl border border-rule px-3 py-2 text-sm text-ink ${role === 'user' ? 'ml-auto bg-paper-muted' : 'bg-paper'}`}>
            <span className="sr-only">{role === 'user' ? '你 ' : '助手 '}</span>{content}
          </p>
        ))}
        {busy ? <p className="text-sm text-ink-muted">正在请求模型服务…</p> : null}
      </div>
      <ModelRecovery error={error} settings={<DeviceModelSettings />} retry={failed && (() =>
        send(failed.organizeRecent ? ORGANIZE_RECENT_PROMPT : value, failed))} />
      {configured ? (
        <form className="flex shrink-0 items-end gap-2" onSubmit={(event) => {
          event.preventDefault();
          void send(value);
        }}>
          <Textarea aria-label="发给灵感助手" placeholder="想记下或整理什么？" rows={2} maxLength={4000}
            className="min-h-[56px] resize-none" value={value} disabled={busy}
            onChange={(event) => setValue(event.target.value)} />
          <Button type="submit" className="min-h-11 shrink-0" disabled={busy || !value.trim()}>发送</Button>
        </form>
      ) : null}
    </section>
  );
}
