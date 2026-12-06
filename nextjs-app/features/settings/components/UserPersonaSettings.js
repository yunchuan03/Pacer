'use client';

import React, { useEffect, useState } from 'react';
import { FiPlus, FiSave, FiTrash2, FiX } from 'react-icons/fi';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { StatusBadge } from '@/components/ui/StatusBadge';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import useUserPersona from '../hooks/useUserPersona';

const buildUnifiedNote = (persona) => {
  const custom = (persona?.custom_notes || '').trim();
  if (custom) {
    return custom;
  }
  // 兼容旧数据：若此前填过结构化字段，平滑汇入同一份画像文档
  const legacyParts = [
    persona?.identity_and_skills,
    persona?.execution_style,
    persona?.rhythm_and_energy,
    ...(Array.isArray(persona?.long_term_constraints) ? persona.long_term_constraints : []),
    ...(Array.isArray(persona?.decision_preferences) ? persona.decision_preferences : []),
  ]
    .map((item) => String(item || '').trim())
    .filter(Boolean);
  return legacyParts.join('\n');
};

const formatDateShort = (value) => {
  if (!value) {
    return '';
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return '';
  }
  return parsed.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
};

/**
 * Codex 风格极简长期记忆面板：
 * 不人为切分表单维度，仅维护「一份可自由书写的个人画像 + AI 自动记住的条目清单」。
 */
const UserPersonaSettings = ({ renderAIAssistButton = null, onRequestAIRefine = null }) => {
  const {
    persona,
    loading,
    saving,
    error,
    notice,
    savePersona,
    toggleMemoryEnabled,
    deleteMemoryEntry,
    resetPersona,
    clearNotice,
  } = useUserPersona();

  const [noteDraft, setNoteDraft] = useState(null);
  const [newFact, setNewFact] = useState('');
  const [confirmingClear, setConfirmingClear] = useState(false);

  useEffect(() => {
    setNoteDraft(null);
  }, [persona]);

  const savedNote = buildUnifiedNote(persona);
  const activeNote = noteDraft !== null ? noteDraft : savedNote;
  const isDirty = activeNote !== savedNote;
  const busy = saving;
  const memoryEntries = Array.isArray(persona.memory_entries) ? persona.memory_entries : [];

  const handleSaveNote = () => {
    savePersona({
      custom_notes: activeNote,
      identity_and_skills: '',
      execution_style: '',
      rhythm_and_energy: '',
      long_term_constraints: [],
      decision_preferences: [],
    }).catch(() => {});
  };

  const handleAddManualFact = (event) => {
    event.preventDefault();
    const trimmed = newFact.trim();
    if (!trimmed || busy) {
      return;
    }
    const nextEntry = {
      id: `manual-${Date.now()}`,
      fact: trimmed,
      category: 'manual',
      source: '手动',
      updated_at: new Date().toISOString(),
    };
    savePersona({
      memory_entries: [...memoryEntries, nextEntry],
    })
      .then(() => setNewFact(''))
      .catch(() => {});
  };

  const applyRefinedPersona = (refined) => {
    if (!refined || typeof refined !== 'object') {
      return;
    }
    if (typeof refined.custom_notes === 'string') {
      setNoteDraft(refined.custom_notes);
    }
  };

  const currentPersonaForAI = {
    ...persona,
    custom_notes: activeNote,
  };

  const renderAIAssist = () => {
    if (typeof renderAIAssistButton === 'function') {
      return renderAIAssistButton({
        currentPersona: currentPersonaForAI,
        onApplyRefined: applyRefinedPersona,
      });
    }
    if (typeof onRequestAIRefine === 'function') {
      return (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={() => onRequestAIRefine(currentPersonaForAI, applyRefinedPersona)}
        >
          AI 帮我整理
        </Button>
      );
    }
    return null;
  };

  if (loading) {
    return (
      <div className="flex min-h-[200px] items-center justify-center">
        <LoadingSpinner label="加载中..." />
      </div>
    );
  }

  return (
    <div className="max-w-3xl space-y-7 font-sans text-ink-body">
      {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
      {notice ? (
        <InlineNotice tone={notice.tone || 'success'} onDismiss={clearNotice}>
          {notice.message}
        </InlineNotice>
      ) : null}

      {/* 顶部控制行 */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule pb-4">
        <div className="flex flex-wrap items-center gap-3">
          <StatusBadge tone={persona.memory_enabled ? 'moss' : 'neutral'} dot>
            {persona.memory_enabled ? '自动记忆中' : '已暂停'}
          </StatusBadge>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-ink-body">
            <input
              type="checkbox"
              role="switch"
              aria-label="自动记忆"
              checked={Boolean(persona.memory_enabled)}
              disabled={busy}
              onChange={(event) => toggleMemoryEnabled(event.target.checked).catch(() => {})}
              className="h-4 w-4 accent-ink"
            />
            <span>对话自动记忆</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {renderAIAssist()}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setConfirmingClear(true)}
            disabled={busy || confirmingClear}
            className="text-ink-muted hover:text-seal"
          >
            <FiTrash2 className="h-3.5 w-3.5" />
            <span>清空</span>
          </Button>
        </div>
      </div>

      {confirmingClear ? (
        <InlineNotice
          tone="warning"
          title="确认清空全部记忆？"
          action={
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="danger"
                size="sm"
                onClick={() => {
                  setConfirmingClear(false);
                  resetPersona().catch(() => {});
                }}
                disabled={busy}
              >
                确认清空
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setConfirmingClear(false)}
                disabled={busy}
              >
                取消
              </Button>
            </div>
          }
        />
      ) : null}

      {/* 自由书写的个人画像文档 */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="persona-unified-note" className="font-display text-base font-semibold text-ink">
            我的画像
          </label>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={handleSaveNote}
            disabled={busy || !isDirty}
          >
            <FiSave className="h-3.5 w-3.5" />
            <span>{saving ? '保存中...' : '保存'}</span>
          </Button>
        </div>
        <Textarea
          id="persona-unified-note"
          aria-label="我的画像"
          variant="boxed"
          rows={7}
          value={activeNote}
          disabled={busy}
          onChange={(event) => setNoteDraft(event.target.value)}
          placeholder="自由写下你的背景、做事习惯或长期约束（支持自由格式）…"
          className="bg-paper text-sm leading-6"
        />
      </section>

      {/* AI 自动沉淀 + 手动补充的原子记忆列表 */}
      <section className="space-y-3 border-t border-rule pt-6">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display text-base font-semibold text-ink">已记住的偏好</h3>
          <span className="font-mono text-xs tabular-nums text-ink-muted">{memoryEntries.length}</span>
        </div>

        <form onSubmit={handleAddManualFact} className="flex items-center gap-2">
          <Input
            aria-label="添加一条记忆"
            variant="boxed"
            value={newFact}
            disabled={busy}
            onChange={(event) => setNewFact(event.target.value)}
            placeholder="补充一条希望 AI 长期记住的偏好…"
            className="bg-paper text-sm"
          />
          <Button
            type="submit"
            variant="secondary"
            size="sm"
            aria-label="添加记忆"
            disabled={busy || !newFact.trim()}
            className="shrink-0"
          >
            <FiPlus className="h-3.5 w-3.5" />
            <span>记住</span>
          </Button>
        </form>

        {memoryEntries.length > 0 ? (
          <ul className="divide-y divide-rule rounded-lg border border-rule bg-paper">
            {memoryEntries.map((entry) => (
              <li
                key={entry.id}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm"
              >
                <div className="min-w-0 flex-1">
                  <p className="break-words text-ink">{entry.fact}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {entry.updated_at ? (
                    <span className="font-mono text-[11px] tabular-nums text-ink-muted">
                      {formatDateShort(entry.updated_at)}
                    </span>
                  ) : null}
                  <button
                    type="button"
                    aria-label={`删除记忆：${entry.fact}`}
                    disabled={busy}
                    onClick={() => deleteMemoryEntry(entry.id).catch(() => {})}
                    className="rounded-md p-1 text-ink-muted transition-colors hover:bg-seal-soft hover:text-seal disabled:opacity-40"
                  >
                    <FiX className="h-3.5 w-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-lg border border-dashed border-rule bg-paper-muted/40 px-4 py-5 text-center text-xs text-ink-muted">
            暂无记忆条目
          </p>
        )}
      </section>
    </div>
  );
};

export default UserPersonaSettings;
