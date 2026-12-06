'use client';

import React, { useState } from 'react';
import { FiCpu, FiLayers, FiPlus, FiX } from 'react-icons/fi';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { cn } from '@/utils/cn';

/**
 * 共享滚动波阶段表单内容（支持「AI 生成下一阶段」「手动新建阶段」「带复盘展开阶段」）。
 * 桌面端套在模态框中使用，移动端套在 MobileBottomSheet 中复用。
 */
export function PhaseActionForm({
  mode = 'add', // 'add' | 'expand'
  targetPhase = null,
  nextPhaseOrder = 1,
  initialTab = 'ai', // 'ai' | 'manual'
  onSubmitExpand = null,
  onSubmitGenerateNext = null,
  onSubmitManualCreate = null,
  onCancel = null,
}) {
  const [tab, setTab] = useState(initialTab);
  const [additionalContext, setAdditionalContext] = useState('');
  const [title, setTitle] = useState('');
  const [deliverable, setDeliverable] = useState('');
  const [description, setDescription] = useState('');
  const [estimatedHours, setEstimatedHours] = useState('8');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submitting) return;
    setError('');
    setSubmitting(true);
    try {
      if (mode === 'expand') {
        await onSubmitExpand?.(targetPhase, {
          additional_context: additionalContext.trim() || undefined,
        });
      } else if (tab === 'ai') {
        await onSubmitGenerateNext?.({
          additional_context: additionalContext.trim() || undefined,
          auto_expand: true,
        });
      } else {
        const trimmedTitle = title.trim();
        if (!trimmedTitle) {
          setError('请填写阶段名称');
          setSubmitting(false);
          return;
        }
        await onSubmitManualCreate?.({
          title: trimmedTitle,
          deliverable: deliverable.trim() || undefined,
          description: description.trim() || undefined,
          estimated_hours: Math.max(0, Number(estimatedHours) || 0),
        });
      }
      onCancel?.();
    } catch (err) {
      setError(err?.message || '操作失败，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  if (mode === 'expand') {
    return (
      <form onSubmit={handleSubmit} className="space-y-4">
        {error ? (
          <InlineNotice tone="error" onDismiss={() => setError('')} className="text-xs">
            {error}
          </InlineNotice>
        ) : null}
        <div className="rounded-xl border border-rule bg-paper-muted/45 p-3 text-xs leading-5 text-ink-body">
          <p className="font-semibold text-ink">
            阶段 {targetPhase?.order || ''} · {targetPhase?.title || '下一阶段'}
          </p>
          {targetPhase?.deliverable ? (
            <p className="mt-1 text-ink-muted">预期交付物：{targetPhase.deliverable}</p>
          ) : null}
        </div>
        <div className="space-y-1.5">
          <label htmlFor="phase-expand-context" className="text-xs font-medium text-ink">
            本阶段复盘 / 补充要求（可选）
          </label>
          <Textarea
            id="phase-expand-context"
            variant="boxed"
            rows={3}
            value={additionalContext}
            onChange={(event) => setAdditionalContext(event.target.value)}
            placeholder="例如：上阶段已完成基础环境，本阶段希望重点攻坚核心模块，任务粒度控制在 2 小时以内…"
            className="rounded-xl bg-paper text-sm"
            disabled={submitting}
          />
        </div>
        <div className="flex items-center justify-end gap-2 pt-1">
          {onCancel ? (
            <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={submitting}>
              取消
            </Button>
          ) : null}
          <Button type="submit" variant="primary" size="sm" disabled={submitting}>
            {submitting ? '正在生成任务…' : 'AI 展开本阶段任务'}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div
        role="tablist"
        aria-label="新增阶段方式"
        className="grid grid-cols-2 gap-1.5 rounded-xl border border-rule bg-paper-muted/55 p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'ai'}
          onClick={() => {
            setTab('ai');
            setError('');
          }}
          className={cn(
            'flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors',
            tab === 'ai' ? 'bg-paper text-ink shadow-sm' : 'text-ink-muted hover:text-ink'
          )}
        >
          <FiCpu className="h-3.5 w-3.5" aria-hidden="true" />
          <span>AI 规划下一阶段</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'manual'}
          onClick={() => {
            setTab('manual');
            setError('');
          }}
          className={cn(
            'flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors',
            tab === 'manual' ? 'bg-paper text-ink shadow-sm' : 'text-ink-muted hover:text-ink'
          )}
        >
          <FiPlus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>手动新建阶段</span>
        </button>
      </div>

      {error ? (
        <InlineNotice tone="error" onDismiss={() => setError('')} className="text-xs">
          {error}
        </InlineNotice>
      ) : null}

      {tab === 'ai' ? (
        <div className="space-y-3">
          <p className="text-xs leading-5 text-ink-muted">
            AI 会自动结合项目目标、已有阶段和已完成任务，为你规划「阶段 {nextPhaseOrder}」并生成可直接排程的任务清单。
          </p>
          <div className="space-y-1.5">
            <label htmlFor="ai-next-phase-context" className="text-xs font-medium text-ink">
              上阶段复盘 / 下一阶段方向（可选）
            </label>
            <Textarea
              id="ai-next-phase-context"
              variant="boxed"
              rows={3}
              value={additionalContext}
              onChange={(event) => setAdditionalContext(event.target.value)}
              placeholder="例如：前面基础部分已经掌握，下阶段希望进入真实项目实战并输出可展示成果…"
              className="rounded-xl bg-paper text-sm"
              disabled={submitting}
            />
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="space-y-1">
            <label htmlFor="manual-phase-title" className="text-xs font-medium text-ink">
              阶段名称
            </label>
            <Input
              id="manual-phase-title"
              variant="boxed"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={`例如：阶段 ${nextPhaseOrder}：核心功能联调与上线`}
              className="min-h-[42px] rounded-xl bg-paper text-sm"
              disabled={submitting}
              required
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="manual-phase-deliverable" className="text-xs font-medium text-ink">
              阶段交付物（可选）
            </label>
            <Input
              id="manual-phase-deliverable"
              variant="boxed"
              value={deliverable}
              onChange={(event) => setDeliverable(event.target.value)}
              placeholder="例如：完成端到端验收清单并发布版本"
              className="min-h-[42px] rounded-xl bg-paper text-sm"
              disabled={submitting}
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="manual-phase-hours" className="text-xs font-medium text-ink">
                预计总工时（小时）
              </label>
              <Input
                id="manual-phase-hours"
                type="number"
                min="0"
                step="0.5"
                variant="boxed"
                value={estimatedHours}
                onChange={(event) => setEstimatedHours(event.target.value)}
                className="min-h-[42px] rounded-xl bg-paper text-sm"
                disabled={submitting}
              />
            </div>
          </div>
          <div className="space-y-1">
            <label htmlFor="manual-phase-desc" className="text-xs font-medium text-ink">
              阶段说明（可选）
            </label>
            <Textarea
              id="manual-phase-desc"
              variant="boxed"
              rows={2}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="补充该阶段目标或验收标准…"
              className="rounded-xl bg-paper text-sm"
              disabled={submitting}
            />
          </div>
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-1">
        {onCancel ? (
          <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={submitting}>
            取消
          </Button>
        ) : null}
        <Button type="submit" variant="primary" size="sm" disabled={submitting}>
          {submitting
            ? tab === 'ai'
              ? '正在规划下一阶段…'
              : '正在创建阶段…'
            : tab === 'ai'
              ? '生成下一阶段与任务'
              : '创建阶段'}
        </Button>
      </div>
    </form>
  );
}

export default function PhaseActionDialog({
  open,
  title,
  mode = 'add',
  targetPhase = null,
  nextPhaseOrder = 1,
  initialTab = 'ai',
  onClose,
  onSubmitExpand,
  onSubmitGenerateNext,
  onSubmitManualCreate,
}) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-4 backdrop-blur-[1px]"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose?.();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title || (mode === 'expand' ? '展开阶段任务' : '新增下一阶段')}
        className="w-full max-w-lg rounded-xl border border-rule bg-paper p-5 shadow-lg"
      >
        <div className="mb-4 flex items-center justify-between gap-3 border-b border-rule pb-3">
          <div className="flex items-center gap-2">
            <FiLayers className="h-4 w-4 text-slate-ink" aria-hidden="true" />
            <h2 className="font-display text-base font-semibold text-ink">
              {title || (mode === 'expand' ? '展开本阶段任务' : `新增阶段 ${nextPhaseOrder}`)}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭弹窗"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted hover:bg-paper-muted hover:text-ink"
          >
            <FiX className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <PhaseActionForm
          mode={mode}
          targetPhase={targetPhase}
          nextPhaseOrder={nextPhaseOrder}
          initialTab={initialTab}
          onSubmitExpand={onSubmitExpand}
          onSubmitGenerateNext={onSubmitGenerateNext}
          onSubmitManualCreate={onSubmitManualCreate}
          onCancel={onClose}
        />
      </div>
    </div>
  );
}
