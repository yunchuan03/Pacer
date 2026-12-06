'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useProjectPlan } from '@/context/ProjectContext';
import { FiTrash2, FiPlus } from 'react-icons/fi';
import EditableField from '@/components/ui/EditableField';
import AIAssistTrigger from '@/components/ai/AIAssistTrigger';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { StatusBadge } from '@/components/ui/StatusBadge';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import usePersistedDraft from '@/hooks/usePersistedDraft';
import { getIdeaCandidateKey } from '@/lib/pi-kernel/clientHelpers';
import { getCurrentUserId } from '@/services/userSession';
import { aiDraftKeys, readAiJson } from '@/utils/aiDraftStore';

const hasRemainingIdeaTriageItems = (userId, justCreatedKey = null) => {
  const stored = readAiJson(aiDraftKeys.conversation('idea-triage', userId));
  const state = stored?.profileState;
  if (!state || typeof state !== 'object') {
    return false;
  }
  const createdSet = new Set(
    Array.isArray(state.createdProjectKeys) ? state.createdProjectKeys : []
  );
  if (justCreatedKey) {
    createdSet.add(justCreatedKey);
  }
  const candidates = Array.isArray(state.candidateProjects) ? state.candidateProjects : [];
  const hasMoreCandidates = candidates.some(
    (item, idx) => !createdSet.has(getIdeaCandidateKey(item, idx))
  );
  const scheduledSet = new Set(
    Array.isArray(state.scheduledTodoKeys) ? state.scheduledTodoKeys : []
  );
  const todos = Array.isArray(state.looseTodos) ? state.looseTodos : [];
  const hasMoreTodos = todos.some((todo, idx) => {
    const key = todo?.id || todo?.title || `todo_${idx + 1}`;
    return !scheduledSet.has(key);
  });
  return hasMoreCandidates || hasMoreTodos;
};

export default function AIPlanPreview({ onProjectCreated } = {}) {
  const {
    plan,
    activeCandidateMeta,
    loading,
    error,
    feedbackLoading,
    feedbackError,
    createProject,
    revisePlanWithFeedback,
    updatePlanField,
    updateTaskField,
    deleteTask,
    addTask,
  } = useProjectPlan();
  const router = useRouter();
  const currentUserId = useMemo(() => getCurrentUserId(), []);
  const [createdProjectNotice, setCreatedProjectNotice] = useState(null);
  const {
    value: feedback,
    setValue: setFeedback,
    clear: clearFeedback,
  } = usePersistedDraft(aiDraftKeys.planFeedbackDraft(currentUserId));

  useEffect(() => {
    if (loading || plan) {
      setCreatedProjectNotice(null);
    }
  }, [loading, plan]);

  const handleCreateProject = async () => {
    const candidateKey = activeCandidateMeta?.candidateKey || null;
    const newProject = await createProject();
    if (newProject) {
      clearFeedback();
      if (onProjectCreated) {
        onProjectCreated(newProject, activeCandidateMeta);
        return;
      }
      if (candidateKey && hasRemainingIdeaTriageItems(currentUserId, candidateKey)) {
        setCreatedProjectNotice({
          id: newProject.id,
          name: newProject.name || activeCandidateMeta?.title || '新项目',
        });
        return;
      }
      router.push('/');
    }
  };

  const handleSubmitFeedback = async () => {
    const updatedPlan = await revisePlanWithFeedback(feedback);
    if (updatedPlan) {
      clearFeedback();
    }
  };

  const handleFeedbackKeyDown = (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      if (!feedbackLoading && !loading) {
        void handleSubmitFeedback();
      }
    }
  };

  const renderEmptyContainer = (content) => (
    <div className="flex min-h-[260px] flex-col items-center justify-center border border-dashed border-rule bg-paper-muted/30 px-6 py-10 text-center text-ink">
      {content}
    </div>
  );

  if (error && !plan) {
    return (
      <InlineNotice tone="error" title="生成计划失败">
        {error}
      </InlineNotice>
    );
  }

  if (loading) {
    return renderEmptyContainer(
      <div className="space-y-3">
        <LoadingSpinner size="md" label="正在生成计划..." />
        <p className="text-xs text-ink-muted">请稍候，正在根据目标与预算拆解阶段任务</p>
      </div>
    );
  }

  if (!plan) {
    if (createdProjectNotice) {
      return (
        <InlineNotice
          tone="success"
          title={`已创建项目「${createdProjectNotice.name}」`}
          onDismiss={() => setCreatedProjectNotice(null)}
        >
          <p className="text-xs leading-5">
            灵感梳理中的对话记录、其余候选项目和待办均已保留，可继续在左侧审批或安排日程。
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {createdProjectNotice.id ? (
              <Link
                href={`/projects/${createdProjectNotice.id}`}
                className="inline-flex items-center rounded-lg border border-rule bg-paper px-2.5 py-1 text-xs font-medium text-ink transition-colors hover:bg-paper-muted"
              >
                查看该项目
              </Link>
            ) : null}
            <Link
              href="/"
              className="inline-flex items-center rounded-lg border border-rule bg-paper px-2.5 py-1 text-xs font-medium text-ink-body transition-colors hover:bg-paper-muted hover:text-ink"
            >
              前往工作台
            </Link>
          </div>
        </InlineNotice>
      );
    }
    return renderEmptyContainer(
      <p className="font-display text-base font-medium text-ink-muted">计划草稿</p>
    );
  }

  const getDaysBetween = (start, end) => {
    if (!start || !end) return '未设置';
    try {
      const startDate = new Date(start);
      const endDate = new Date(end);
      if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
        return '未设置';
      }
      const diffTime = Math.abs(endDate - startDate);
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
      return `${diffDays} 天`;
    } catch (e) {
      return '未设置';
    }
  };

  const warnings = Array.isArray(plan.warnings) ? plan.warnings : [];
  const phases = Array.isArray(plan.phases) ? plan.phases : [];
  const totalEstimatedHours = plan.project?.total_estimated_hours;

  return (
    <div className="space-y-5 text-ink">
      {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
      <header className="space-y-1.5 border-b border-rule pb-4">
        <div className="flex items-center justify-between gap-2">
          <p className="font-sans text-xs tracking-[0.04em] text-ink-muted">计划预览</p>
          <AIAssistTrigger
            scene="project_meta"
            size="xs"
            buttonLabel="AI 帮起名"
            dialogTitle="AI 帮我想项目名称与定位"
            fieldLabel="项目名称"
            currentValue={plan.project?.name || ''}
            secondaryValue={plan.project?.description || ''}
            secondaryLabel="项目描述"
            context={{ 预计总耗时: totalEstimatedHours ? `${totalEstimatedHours}小时` : '未知' }}
            onApply={(suggestion) => {
              updatePlanField('name', suggestion.value);
              if (suggestion.secondary_value) {
                updatePlanField('description', suggestion.secondary_value);
              }
            }}
          />
        </div>
        <EditableField
          initialValue={plan.project?.name || '未命名计划'}
          onSave={(value) => updatePlanField('name', value)}
          className="font-display text-xl font-semibold tracking-tight text-ink"
        >
          {(value) => value}
        </EditableField>
      </header>

      <section className="space-y-5">
        {warnings.length > 0 ? (
          <InlineNotice tone="warning" title="规划提醒">
            <div className="mt-1 space-y-2">
              {warnings.map((warning) => (
                <div
                  key={`${warning.code}-${warning.title}`}
                  className="border-t border-ochre/20 pt-2 first:border-t-0 first:pt-0"
                >
                  <p className="text-xs font-semibold text-ink">{warning.title}</p>
                  <p className="mt-0.5 text-xs leading-5">{warning.message}</p>
                </div>
              ))}
            </div>
          </InlineNotice>
        ) : null}

        <div className="space-y-2.5 rounded-md border border-rule bg-paper-muted/40 p-3.5">
          <div className="flex items-center justify-between gap-3">
            <p className="font-sans text-xs tracking-[0.04em] text-ink-muted">规划反馈</p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleSubmitFeedback}
              disabled={feedbackLoading || loading}
              className="shrink-0"
            >
              {feedbackLoading ? '修订中...' : '提交反馈'}
            </Button>
          </div>
          <Textarea
            value={feedback}
            onChange={(event) => setFeedback(event.target.value)}
            onKeyDown={handleFeedbackKeyDown}
            rows={3}
            variant="boxed"
            submitOnCtrlEnter
            placeholder="例如：任务拆得再细一点；优先把可上线版本提前；减少理论学习，增加实战与部署。（Ctrl / Cmd + Enter 提交）"
            className="resize-none bg-paper"
          />
          {feedbackError ? (
            <InlineNotice tone="error" className="text-xs">
              {feedbackError}
            </InlineNotice>
          ) : null}
        </div>

        <div className="grid grid-cols-2 divide-x divide-rule border-y border-rule py-2.5 text-center">
          <div className="px-2">
            <p className="font-sans text-xs tracking-[0.04em] text-ink-muted">预计周期</p>
            <p className="mt-1 font-sans text-base font-semibold tabular-nums text-ink">
              {getDaysBetween(plan.project?.start_date, plan.project?.end_date)}
            </p>
          </div>
          <div className="px-2">
            <p className="font-sans text-xs tracking-[0.04em] text-ink-muted">总耗时</p>
            <p className="mt-1 font-sans text-base font-semibold tabular-nums text-ink">
              {totalEstimatedHours ? `${totalEstimatedHours} 小时` : '未估时'}
            </p>
          </div>
        </div>

        {plan.learning_path_explanation ? (
          <div className="rounded-md border border-rule bg-paper-muted/40 p-3.5">
            <p className="font-sans text-xs tracking-[0.04em] text-ink-muted">执行说明</p>
            <p className="mt-1.5 whitespace-pre-line text-xs leading-6 text-ink-body">
              {plan.learning_path_explanation}
            </p>
          </div>
        ) : null}

        {phases.length > 0 ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between border-b border-rule pb-2">
              <h2 className="font-display text-base font-semibold tracking-tight text-ink">
                项目阶段路标
              </h2>
              <span className="font-sans text-xs tabular-nums text-ink-muted">
                {phases.length} 个阶段
              </span>
            </div>
            <ol className="space-y-2.5">
              {phases.map((phase, index) => (
                <li
                  key={`${phase.order}-${phase.title}`}
                  className="rounded-md border border-rule bg-paper-muted/30 px-3.5 py-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-sans text-xs tabular-nums text-ink-muted">
                          阶段 {phase.order || index + 1}
                        </span>
                        <h3 className="break-words text-sm font-semibold text-ink">
                          {phase.title}
                        </h3>
                      </div>
                      {phase.deliverable ? (
                        <p className="break-words text-xs leading-5 text-ink-body">
                          交付物：{phase.deliverable}
                        </p>
                      ) : phase.description ? (
                        <p className="break-words text-xs leading-5 text-ink-body">
                          {phase.description}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <StatusBadge tone={phase.is_expanded ? 'slate-ink' : 'neutral'}>
                        {phase.is_expanded ? '已展开任务' : '待后续展开'}
                      </StatusBadge>
                      <span className="font-sans text-xs tabular-nums text-ink-muted">
                        约 {phase.estimated_hours} 小时
                      </span>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        ) : null}

        <div className="space-y-3">
          <div className="flex items-center justify-between border-b border-rule pb-2">
            <h2 className="font-display text-base font-semibold tracking-tight text-ink">
              {phases.length > 1 ? '首阶段可执行任务' : '任务清单'}
            </h2>
            <span className="font-sans text-xs tabular-nums text-ink-muted">
              {(plan.tasks || []).length} 项
            </span>
          </div>

          <ol className="space-y-3">
            {(plan.tasks || []).map((task, index) => (
              <li
                key={index}
                className="group relative border-b border-rule pb-3 last:border-b-0"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex w-full min-w-0 flex-1 items-baseline gap-1.5">
                    <span className="shrink-0 font-mono text-xs tabular-nums text-ink-muted">
                      {index + 1}.
                    </span>
                    <EditableField
                      initialValue={task.title}
                      onSave={(value) => updateTaskField(index, 'title', value)}
                      className="min-w-0 flex-1 text-sm font-semibold text-ink"
                    >
                      {(value) => value}
                    </EditableField>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteTask(index)}
                    aria-label={`删除任务 ${task.title || index + 1}`}
                    className="shrink-0 rounded-md p-1.5 text-ink-muted transition-opacity hover:bg-seal-soft hover:text-seal focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink lg:opacity-40 lg:group-hover:opacity-100"
                  >
                    <FiTrash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>

                <div className="mt-1 space-y-1 pl-5">
                  <EditableField
                    initialValue={task.description || ''}
                    onSave={(value) => updateTaskField(index, 'description', value)}
                    className="text-xs leading-5 text-ink-body"
                  >
                    {(value) => value || '点击添加描述'}
                  </EditableField>
                  <div className="flex items-center gap-3 font-sans text-xs tabular-nums text-ink-muted">
                    <EditableField
                      initialValue={String(task.estimated_hours || '')}
                      inputType="number"
                      onSave={(value) =>
                        updateTaskField(index, 'estimated_hours', parseFloat(value) || 0)
                      }
                      className="inline-flex items-center"
                    >
                      {(value) => (value ? `预计 ${value} 小时` : '未估时')}
                    </EditableField>
                    <AIAssistTrigger
                      scene="task_design"
                      draftKey={`draft-task-${index}`}
                      size="xs"
                      buttonLabel="AI 细化做法"
                      dialogTitle="AI 帮我想这条任务怎么做"
                      fieldLabel="任务标题"
                      currentValue={task.title || ''}
                      secondaryValue={task.description || ''}
                      secondaryLabel="执行描述"
                      context={{
                        所属项目: plan.project?.name || '',
                        预计工时: task.estimated_hours ? `${task.estimated_hours}小时` : '未估时',
                      }}
                      onApply={(suggestion) => {
                        updateTaskField(index, 'title', suggestion.value);
                        if (suggestion.secondary_value) {
                          updateTaskField(index, 'description', suggestion.secondary_value);
                        }
                      }}
                    />
                  </div>
                </div>
              </li>
            ))}
          </ol>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={addTask}
            className="w-full justify-center border border-dashed border-rule text-ink-body hover:text-ink"
          >
            <FiPlus aria-hidden="true" />
            <span>添加新任务</span>
          </Button>
        </div>

        <footer className="border-t border-rule pt-4">
          <Button
            type="button"
            variant="primary"
            onClick={handleCreateProject}
            disabled={loading}
            className="w-full"
          >
            {loading ? '创建中...' : '创建项目'}
          </Button>
        </footer>
      </section>
    </div>
  );
}
