'use client';

import ModelRecovery from '@/components/ai/ModelRecovery';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { StatusBadge } from '@/components/ui/StatusBadge';
import MarkdownMessage from '@/components/ui/MarkdownMessage';
import usePersistedDraft from '@/hooks/usePersistedDraft';

const getStatusBadgeProps = ({ isStreaming, profileState, hasAssistantReply, messageCount }) => {
  if (isStreaming) {
    return { tone: 'slate-ink', label: 'AI 对话中' };
  }
  if (profileState?.readyForApproval) {
    return { tone: 'moss', label: '待批准生成' };
  }
  if (hasAssistantReply || messageCount > 0) {
    return { tone: 'ochre', label: '信息补全中' };
  }
  return { tone: 'neutral', label: '待开始对话' };
};

const renderTagList = (items, emptyText) => {
  if (!Array.isArray(items) || items.length === 0) {
    return <span className="text-xs text-ink-muted">{emptyText}</span>;
  }

  return (
    <ul className="flex flex-wrap gap-1.5">
      {items.map((item, index) => (
        <li
          key={`${item}-${index}`}
          className="max-w-full break-words rounded-full border border-rule bg-paper px-2.5 py-0.5 font-sans text-xs text-ink-body"
        >
          {item}
        </li>
      ))}
    </ul>
  );
};

export default function PlanRequirementChat({
  messages = [],
  profileState = {},
  isStreaming = false,
  activeTool = null,
  error = null,
  retryPrompt,
  failedPrompt,
  canStartChat = false,
  validationHint = null,
  hasAssistantReply = false,
  manualApproved = false,
  onToggleManualApproved,
  onStartChat,
  onSendMessage,
  onAbort,
  onReset,
  draftStorageKey = null,
}) {
  const {
    value: draftMessage,
    setValue: setDraftMessage,
    clear: clearDraftMessage,
  } = usePersistedDraft(draftStorageKey, { enabled: Boolean(draftStorageKey) });

  const safeMessages = Array.isArray(messages) ? messages : [];
  const turnCount = Number(profileState?.turnCount || 0);
  const isReadyForApproval = Boolean(profileState?.readyForApproval);
  const badge = getStatusBadgeProps({
    isStreaming,
    profileState,
    hasAssistantReply,
    messageCount: safeMessages.length,
  });

  const handleSend = () => {
    const trimmed = draftMessage.trim();
    if (!trimmed || isStreaming) {
      return;
    }
    const sent = onSendMessage?.(trimmed);
    if (sent !== false) {
      clearDraftMessage();
    }
  };

  // Enter 只换行，Ctrl/Cmd + Enter 发送
  const handleKeyDown = (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      handleSend();
    }
  };

  const handleReset = () => {
    clearDraftMessage();
    onReset?.();
  };

  return (
    <section
      aria-label="需求澄清工作区"
      className="w-full min-w-0 space-y-4 border-t border-rule pt-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Label htmlFor="planRequirementInput" className="mb-0">
          需求对话澄清（可选）
        </Label>
        <div className="flex shrink-0 items-center gap-2">
          <StatusBadge tone={badge.tone} dot>
            {badge.label}
          </StatusBadge>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleReset}
            disabled={safeMessages.length === 0 && !isStreaming && turnCount === 0}
            className="rounded-lg"
          >
            重置对话
          </Button>
        </div>
      </div>

      {validationHint ? (
        <InlineNotice tone="warning" className="text-xs">
          {validationHint}
        </InlineNotice>
      ) : null}

      <ModelRecovery error={error} prompt={failedPrompt} retry={retryPrompt} className="text-xs" />

      <div className="w-full min-w-0 space-y-3 rounded-lg border border-rule bg-paper-muted/30 p-3.5">
        {safeMessages.length === 0 ? (
          <div className="flex items-center justify-end">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => onStartChat?.()}
              disabled={isStreaming}
              className="shrink-0 rounded-lg"
            >
              开始需求对话
            </Button>
          </div>
        ) : (
          <div className="max-h-80 space-y-3 overflow-y-auto pr-1">
            {safeMessages.map((msg, index) => {
              const isUser = msg?.role === 'user';
              const isStreamingMessage =
                !isUser && isStreaming && index === safeMessages.length - 1;
              const contentText = `${msg?.content || ''}`;
              if (!isStreamingMessage && !contentText.trim()) {
                return null;
              }

              return (
                <div
                  key={msg?.id || `${msg?.role || 'msg'}-${index}`}
                  className={`flex w-full min-w-0 ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[88%] min-w-0 break-words rounded-lg border px-3.5 py-2.5 text-sm leading-6 ${
                      isUser
                        ? 'border-ink/20 bg-paper-muted text-ink'
                        : 'border-rule bg-paper text-ink-body'
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between gap-2 font-sans text-[11px] text-ink-muted">
                      <span>{isUser ? '你的要求' : '规划顾问'}</span>
                      {isStreamingMessage ? (
                        <span className="text-slate-ink">正在输出...</span>
                      ) : null}
                    </div>
                    {isUser ? (
                      <p className="whitespace-pre-wrap break-words">{contentText}</p>
                    ) : contentText ? (
                      <MarkdownMessage content={contentText} />
                    ) : isStreamingMessage ? (
                      <p className="text-ink-muted">正在思考并组织问题...</p>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {activeTool ? (
          <div
            role="status"
            className="flex items-center gap-2 rounded-lg border border-slate-ink/25 bg-slate-ink-soft px-3 py-1.5 font-sans text-xs text-slate-ink"
          >
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 animate-pulse rounded-full bg-slate-ink"
            />
            <span>
              {activeTool === 'update_plan_brief'
                ? '正在整理计划要点...'
                : `正在整理计划要点（${activeTool}）...`}
            </span>
          </div>
        ) : null}

        <div className="w-full min-w-0 space-y-2 border-t border-rule pt-3">
          <Textarea
            id="planRequirementInput"
            rows={2}
            variant="boxed"
            submitOnCtrlEnter
            value={draftMessage}
            onChange={(event) => setDraftMessage(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="补充背景、约束或交付要求…（Enter 换行，Ctrl / Cmd + Enter 发送）"
            className="min-h-[68px] w-full min-w-0 resize-y bg-paper"
          />
          <div className="flex flex-wrap items-center justify-end gap-2">
            {isStreaming ? (
              <Button
                type="button"
                variant="danger"
                size="sm"
                onClick={() => onAbort?.()}
                className="rounded-lg"
              >
                停止生成
              </Button>
            ) : null}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleSend}
              disabled={isStreaming || !draftMessage.trim()}
              className="rounded-lg"
            >
              发送要求
            </Button>
          </div>
        </div>
      </div>

      {turnCount > 0 || safeMessages.length > 0 || profileState?.clarifiedSummary ? (
        <div className="w-full min-w-0 space-y-3 break-words rounded-lg border border-rule bg-paper-muted/40 p-3.5">
          <div className="flex items-center justify-between gap-2 border-b border-rule pb-2">
            <h3 className="font-sans text-xs font-semibold tracking-[0.04em] text-ink">
              已收集要点摘要
            </h3>
            <span className="font-sans text-xs tabular-nums text-ink-muted">
              已对话 {turnCount} 轮
            </span>
          </div>

          <dl className="grid grid-cols-1 gap-3 text-xs leading-5 sm:grid-cols-2">
            <div className="min-w-0 space-y-1 sm:col-span-2">
              <dt className="font-sans text-ink-muted">需求摘要</dt>
              <dd className="break-words text-ink-body">
                {profileState?.clarifiedSummary || '待对话补充'}
              </dd>
            </div>
            <div className="min-w-0 space-y-1">
              <dt className="font-sans text-ink-muted">当前基础</dt>
              <dd className="break-words text-ink-body">
                {profileState?.currentLevel || '待确认'}
              </dd>
            </div>
            <div className="min-w-0 space-y-1">
              <dt className="font-sans text-ink-muted">偏好风格</dt>
              <dd className="break-words text-ink-body">
                {profileState?.preferredLearningStyle || '待确认'}
              </dd>
            </div>
            <div className="min-w-0 space-y-1">
              <dt className="font-sans text-ink-muted">硬性约束</dt>
              <dd>{renderTagList(profileState?.constraints, '暂无')}</dd>
            </div>
            <div className="min-w-0 space-y-1">
              <dt className="font-sans text-ink-muted">核心交付物</dt>
              <dd>{renderTagList(profileState?.deliverables, '暂无')}</dd>
            </div>
            {Array.isArray(profileState?.proposedOutline) &&
            profileState.proposedOutline.length > 0 ? (
              <div className="min-w-0 space-y-1 sm:col-span-2">
                <dt className="font-sans text-ink-muted">拟定阶段大纲</dt>
                <dd>
                  <ol className="list-inside list-decimal space-y-1 text-ink-body">
                    {profileState.proposedOutline.map((item, index) => (
                      <li key={`${item}-${index}`} className="break-words">
                        {item}
                      </li>
                    ))}
                  </ol>
                </dd>
              </div>
            ) : null}
          </dl>
        </div>
      ) : null}

      {isReadyForApproval ? (
        <InlineNotice tone="success" title="信息已充分，可批准生成" className="text-xs">
          已收集完整需求要点，请核对摘要后点击下方「批准计划并生成」。
        </InlineNotice>
      ) : hasAssistantReply ? (
        <div className="space-y-2.5">
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-rule bg-paper px-3 py-2 font-sans text-xs text-ink-body transition-colors hover:bg-paper-muted/50">
            <input
              type="checkbox"
              checked={manualApproved}
              onChange={(event) => onToggleManualApproved?.(event.target.checked)}
              className="h-4 w-4 rounded border-rule accent-seal"
            />
            <span>信息已充分，标记为已批准并生成</span>
          </label>
        </div>
      ) : null}
    </section>
  );
}
