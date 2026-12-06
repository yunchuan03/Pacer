'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { FiCheck, FiFeather, FiRefreshCw, FiX } from 'react-icons/fi';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { requestAIAssistEdit } from '@/services/aiAssistService';
import { aiDraftKeys, readAiText, writeAiText, clearAiText } from '@/utils/aiDraftStore';
import { cn } from '@/utils/cn';

// 弹窗关闭时不把 Markdown / KaTeX / Mermaid 打包进页面首屏
const MarkdownMessage = dynamic(() => import('@/components/ui/MarkdownMessage'), {
  ssr: false,
  loading: () => null,
});

const DEFAULT_QUICK_PROMPTS = {
  goal_framing: [
    '帮我把目标写得更具体、可衡量',
    '按可交付的小里程碑重新表述',
    '结合我的背景给出更务实的范围',
  ],
  project_meta: [
    '换几个更有行动感的项目名称与清晰定位',
    '帮我理清这个项目到底要交付什么',
    '收窄范围，让项目更聚焦落地',
  ],
  task_design: [
    '帮我想清楚这个任务具体怎么一步步做',
    '补充清晰的完成验收标准',
    '拆解成一个 2 小时内能顺畅推进的行动描述',
  ],
  persona_refine: [
    '帮我把这些碎片习惯整理成精炼画像',
    '提炼出最影响排期与任务拆分的关键偏好',
  ],
};

export default function AIAssistTrigger({
  scene = 'task_design',
  draftKey = null,
  buttonLabel = 'AI 帮我想',
  dialogTitle = 'AI 协作思考',
  fieldLabel = '内容',
  currentValue = '',
  secondaryValue = undefined,
  secondaryLabel = '补充说明',
  context = {},
  quickPrompts = null,
  onApply,
  size = 'sm',
  className = '',
  disabled = false,
}) {
  const [open, setOpen] = useState(false);
  const [instruction, setInstruction] = useState('');
  // 按场景 + 字段隔离草稿，避免不同任务的「补充要求」互相覆盖
  const instructionDraftKey = aiDraftKeys.aiAssistDraft(
    draftKey ? `${scene}-${draftKey}` : scene
  );
  const [loading, setLoading] = useState(false);
  const [applyingIndex, setApplyingIndex] = useState(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  const chips =
    Array.isArray(quickPrompts) && quickPrompts.length > 0
      ? quickPrompts
      : DEFAULT_QUICK_PROMPTS[scene] || DEFAULT_QUICK_PROMPTS.task_design;

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    // 每次打开时恢复上次没写完的补充要求
    const stored = readAiText(instructionDraftKey);
    if (stored) {
      setInstruction((prev) => (prev ? prev : stored));
    }
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [instructionDraftKey, open]);

  const updateInstruction = (nextValue) => {
    setInstruction(nextValue);
    writeAiText(instructionDraftKey, nextValue);
  };

  const handleGenerate = async (overrideInstruction = null) => {
    if (loading) {
      return;
    }
    const effectiveInstruction =
      overrideInstruction !== null ? overrideInstruction : instruction;
    if (overrideInstruction !== null) {
      updateInstruction(overrideInstruction);
    }

    setLoading(true);
    setError('');
    try {
      const response = await requestAIAssistEdit({
        scene,
        fieldLabel,
        currentValue,
        secondaryValue,
        userInstruction: effectiveInstruction,
        context,
      });
      setResult(response);
    } catch (err) {
      setError(err?.message || 'AI 辅助生成失败，请稍后重试。');
    } finally {
      setLoading(false);
    }
  };

  const handleApplySuggestion = async (suggestion, index) => {
    if (!suggestion || applyingIndex !== null) {
      return;
    }
    setApplyingIndex(index);
    setError('');
    try {
      await onApply?.(suggestion);
      // 已经采纳：这段 AI 协助算完成，不再保留未发送的补充要求
      setInstruction('');
      clearAiText(instructionDraftKey);
      setOpen(false);
    } catch (err) {
      setError(err?.message || '应用方案失败，请重试。');
    } finally {
      setApplyingIndex(null);
    }
  };

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          setError('');
          setOpen(true);
        }}
        className={cn(
          'inline-flex shrink-0 items-center gap-1.5 rounded-full border border-seal/30 bg-seal-soft/70 font-sans font-medium text-seal transition-colors hover:border-seal/60 hover:bg-seal-soft focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink disabled:cursor-not-allowed disabled:opacity-45',
          size === 'xs' ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-xs',
          className
        )}
      >
        <FiFeather className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>{buttonLabel}</span>
      </button>

      {open ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={dialogTitle}
          className="fixed inset-0 z-[70] flex items-center justify-center bg-ink/35 p-4 backdrop-blur-[1px]"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setOpen(false);
            }
          }}
        >
          <div className="flex max-h-[86vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-rule bg-paper shadow-lg">
            <header className="flex items-center justify-between gap-3 border-b border-rule px-5 py-3.5">
              <div className="flex min-w-0 items-center gap-2">
                <FiFeather className="h-4 w-4 shrink-0 text-seal" aria-hidden="true" />
                <h2 className="truncate font-display text-base font-semibold text-ink">
                  {dialogTitle}
                </h2>
              </div>
              <button
                type="button"
                aria-label="关闭 AI 辅助弹窗"
                onClick={() => setOpen(false)}
                className="rounded-md p-1.5 text-ink-muted transition-colors hover:bg-paper-muted hover:text-ink"
              >
                <FiX className="h-4 w-4" aria-hidden="true" />
              </button>
            </header>

            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {currentValue || secondaryValue ? (
                <div className="rounded-lg border border-rule bg-paper-muted/40 px-3.5 py-2.5 text-xs">
                  <p className="font-medium text-ink-muted">当前{fieldLabel}</p>
                  <p className="mt-1 break-words text-ink">
                    {currentValue || '（尚未填写）'}
                  </p>
                  {secondaryValue ? (
                    <p className="mt-1.5 break-words text-ink-body">
                      {secondaryLabel}：{secondaryValue}
                    </p>
                  ) : null}
                </div>
              ) : null}

              <div className="flex flex-wrap gap-1.5">
                {chips.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    disabled={loading}
                    onClick={() => handleGenerate(chip)}
                    className="rounded-full border border-rule bg-paper px-3 py-1 text-xs text-ink-body transition-colors hover:border-ink/40 hover:bg-paper-muted hover:text-ink disabled:opacity-50"
                  >
                    {chip}
                  </button>
                ))}
              </div>

              <div className="space-y-2">
                <Textarea
                  aria-label="告诉 AI 你希望如何优化或思考"
                  rows={2}
                  variant="boxed"
                  submitOnCtrlEnter
                  value={instruction}
                  onChange={(event) => updateInstruction(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                      event.preventDefault();
                      void handleGenerate();
                    }
                  }}
                  placeholder="补充要求（可选）…（Enter 换行，Ctrl / Cmd + Enter 生成）"
                  className="min-h-[64px] bg-paper text-sm"
                />
                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={loading}
                    onClick={() => handleGenerate()}
                    className="gap-1.5 rounded-lg border-seal bg-seal text-paper hover:bg-seal/90"
                  >
                    <FiRefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} aria-hidden="true" />
                    <span>{loading ? 'AI 正在思考...' : result ? '换一批建议' : '生成建议'}</span>
                  </Button>
                </div>
              </div>

              {error ? (
                <InlineNotice tone="error" className="text-xs">
                  {error}
                </InlineNotice>
              ) : null}

              {result?.suggestions?.length > 0 ? (
                <div className="space-y-3 border-t border-rule pt-4">
                  {result.summary ? (
                    <p className="text-xs leading-5 text-ink-muted">思路：{result.summary}</p>
                  ) : null}
                  <ul className="space-y-2.5">
                    {result.suggestions.map((item, idx) => (
                      <li
                        key={`${item.title}-${idx}`}
                        className="rounded-lg border border-rule bg-paper p-3.5 transition-colors hover:border-ink/35"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <span className="rounded-full bg-paper-muted px-2 py-0.5 text-[11px] font-medium text-ink-muted">
                            {item.title || `方案 ${idx + 1}`}
                          </span>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={applyingIndex !== null}
                            onClick={() => handleApplySuggestion(item, idx)}
                            className="gap-1 rounded-lg text-xs"
                          >
                            <FiCheck className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{applyingIndex === idx ? '应用中...' : '采纳此方案'}</span>
                          </Button>
                        </div>
                        <p className="mt-2 whitespace-pre-wrap break-words text-sm font-semibold text-ink">
                          {item.value}
                        </p>
                        {item.secondary_value ? (
                          <MarkdownMessage
                            content={item.secondary_value}
                            className="mt-1.5 text-xs leading-5 text-ink-body"
                          />
                        ) : null}
                        {item.rationale ? (
                          <p className="mt-2 text-[11px] leading-5 text-ink-muted">
                            理由：{item.rationale}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
