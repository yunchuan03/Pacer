'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FiArchive, FiCalendar, FiCheckCircle, FiCpu, FiLayers, FiPlay, FiPlus, FiRotateCcw, FiTarget, FiTrash2 } from 'react-icons/fi';
import { deleteProject } from '@/services/projectService';
import { updateTaskStatus } from '@/services/taskService';
import { useModal } from '@/context/ModalContext';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { StatusBadge } from '@/components/ui/StatusBadge';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import TaskScheduleControl from '@/features/schedule-planning/components/TaskScheduleControl';
import { pendingLabel, startLabel } from '@/utils/projectStatus';
import PhaseActionDialog from './PhaseActionDialog';
import { getRollingWaveSummary } from '../utils/rollingWaveUtils';
import {
  getPriorityStyle,
  getPriorityText,
  getProgressBarStyle,
  getStatusStyle,
  getStatusText,
} from '@/utils/styles';

const formatDate = (dateString) => {
  if (!dateString) return '未设置';
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return '未设置';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}.${month}.${day}`;
};

const DetailOverview = ({
  project,
  onTaskComplete,
  onProjectDeleted,
  onExpandPhase = null,
  onCreatePhase = null,
  onGenerateNextPhase = null,
  onProjectStatusChange = null,
}) => {
  const router = useRouter();
  const { openModal, closeModal } = useModal();
  const [isLoadingNextTask, setIsLoadingNextTask] = useState(false);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [expandingPhaseId, setExpandingPhaseId] = useState(null);
  const [phaseDialogState, setPhaseDialogState] = useState({
    open: false,
    mode: 'add',
    targetPhase: null,
    initialTab: 'ai',
  });
  const [isDeleting, setIsDeleting] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const nextTask = useMemo(() => {
    if (!project || !Array.isArray(project.tasks) || project.tasks.length === 0) {
      return null;
    }

    const sortedTasks = [...project.tasks].sort((a, b) => {
      const aOrder = a.order ?? Number.MAX_SAFE_INTEGER;
      const bOrder = b.order ?? Number.MAX_SAFE_INTEGER;
      if (aOrder !== bOrder) {
        return aOrder - bOrder;
      }
      return (a.id ?? 0) - (b.id ?? 0);
    });

    return (
      sortedTasks.find(
        (task) => task.status === 'pending' || task.status === 'in_progress' || task.status === 'todo'
      ) || null
    );
  }, [project]);

  const handleCompleteTask = async () => {
    if (!nextTask) return;

    setIsLoadingNextTask(true);
    setFeedback(null);
    try {
      const { error: statusError } = await updateTaskStatus(nextTask.id, 'completed');
      if (statusError) {
        throw new Error(statusError);
      }
      if (onTaskComplete) {
        onTaskComplete();
      }
    } catch (error) {
      console.error('Failed to complete task:', error);
      setFeedback({ tone: 'error', message: error?.message || '标记任务完成失败，请重试。' });
    } finally {
      setIsLoadingNextTask(false);
    }
  };

  const handleActivateForSchedule = async () => {
    if (typeof onProjectStatusChange !== 'function') return;

    setIsUpdatingStatus(true);
    setFeedback(null);
    try {
      await onProjectStatusChange('in_progress');
      setFeedback({
        tone: 'success',
        message: '项目已切换为「进行中」，未完成任务已同步至日程任务库。',
      });
    } catch (error) {
      console.error('Failed to update project status:', error);
      setFeedback({ tone: 'error', message: error?.message || '启用项目失败，请重试。' });
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  const handleToggleArchive = async () => {
    if (typeof onProjectStatusChange !== 'function') return;

    const currentlyArchived = String(project?.status || '').toLowerCase() === 'archived';
    const nextStatus = currentlyArchived ? 'in_progress' : 'archived';
    setIsUpdatingStatus(true);
    setFeedback(null);
    try {
      await onProjectStatusChange(nextStatus);
      setFeedback({
        tone: 'success',
        message: currentlyArchived
          ? '已取消归档，项目已恢复为「进行中」。'
          : '项目已归档，将从默认项目列表与日程排程中隐藏，可随时在「已归档」中恢复。',
      });
    } catch (error) {
      console.error('Failed to toggle archive status:', error);
      setFeedback({
        tone: 'error',
        message: error?.message || (currentlyArchived ? '取消归档失败，请重试。' : '归档项目失败，请重试。'),
      });
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  const handleExpandPhase = async (phase, payload = undefined) => {
    if (!phase?.id || typeof onExpandPhase !== 'function') return;

    setExpandingPhaseId(phase.id);
    setFeedback(null);
    try {
      const expandResult =
        payload !== undefined ? await onExpandPhase(phase.id, payload) : await onExpandPhase(phase.id);
      const createdCount = Array.isArray(expandResult?.created_tasks)
        ? expandResult.created_tasks.length
        : 0;
      setFeedback({
        tone: 'success',
        message:
          createdCount > 0
            ? `已为「${phase.title}」生成 ${createdCount} 个可执行任务，并同步到日程任务库。`
            : `已展开「${phase.title}」的任务清单。`,
      });
    } catch (error) {
      console.error('Failed to expand phase from overview:', error);
      setFeedback({
        tone: 'error',
        message: `展开阶段失败：${error?.message || '请稍后重试。'}`,
      });
      throw error;
    } finally {
      setExpandingPhaseId(null);
    }
  };

  const handleGenerateNextPhase = async (payload) => {
    if (typeof onGenerateNextPhase !== 'function') return;
    setFeedback(null);
    const result = await onGenerateNextPhase(payload);
    const createdCount = Array.isArray(result?.created_tasks) ? result.created_tasks.length : 0;
    const phaseTitle = result?.phase?.title || '下一阶段';
    setFeedback({
      tone: 'success',
      message:
        createdCount > 0
          ? `已规划并追加「${phaseTitle}」，生成 ${createdCount} 个可执行任务。`
          : `已追加阶段「${phaseTitle}」。`,
    });
  };

  const handleCreateManualPhase = async (payload) => {
    if (typeof onCreatePhase !== 'function') return;
    setFeedback(null);
    const result = await onCreatePhase(payload);
    const phaseTitle = result?.phase?.title || payload?.title || '新阶段';
    setFeedback({
      tone: 'success',
      message: `已新增阶段「${phaseTitle}」，可随时点击展开任务或在任务页添加任务。`,
    });
  };

  const handleMarkProjectCompleted = async () => {
    if (typeof onProjectStatusChange !== 'function') return;
    setIsUpdatingStatus(true);
    setFeedback(null);
    try {
      await onProjectStatusChange('completed');
      setFeedback({ tone: 'success', message: '项目已标记为「已完成」。' });
    } catch (error) {
      setFeedback({ tone: 'error', message: error?.message || '更新项目状态失败' });
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  const confirmDeleteProject = async () => {
    if (!project) return;

    setIsDeleting(true);
    setFeedback(null);
    try {
      const { error: deleteError } = await deleteProject(project.id);
      if (deleteError) {
        throw new Error(deleteError);
      }
      closeModal();
      if (onProjectDeleted) {
        onProjectDeleted(project.id);
      }
      router.push('/');
    } catch (error) {
      console.error('Failed to delete project:', error);
      closeModal();
      setFeedback({ tone: 'error', message: error?.message || '删除项目失败，请重试。' });
    } finally {
      setIsDeleting(false);
    }
  };

  const handleDeleteProject = () => {
    if (!project) return;

    openModal(
      <ConfirmDialog
        title="删除项目"
        description={`您确定要删除项目“${project.name}”吗？此操作无法撤销。`}
        confirmLabel="确认删除"
        cancelLabel="取消"
        tone="danger"
        loading={isDeleting}
        onCancel={closeModal}
        onConfirm={confirmDeleteProject}
      />
    );
  };

  if (!project) {
    return (
      <div className="flex min-h-[240px] items-center justify-center py-12">
        <LoadingSpinner label="正在加载项目..." />
      </div>
    );
  }

  const {
    status,
    priority,
    start_date,
    end_date,
    total_tasks = 0,
    completed_tasks = 0,
    progress = 0,
    phases = [],
  } = project;

  const rollingWave = getRollingWaveSummary(phases, project.tasks || []);
  const sortedPhases = rollingWave.phaseEntries.map((entry) => entry.phase);
  const nextUnexpandedPhase = rollingWave.nextUnexpandedPhase;
  const canAddNextPhase =
    typeof onCreatePhase === 'function' || typeof onGenerateNextPhase === 'function';
  const normalizedProjectStatus = String(status || '').toLowerCase();
  const canActivateForSchedule =
    typeof onProjectStatusChange === 'function' &&
    (normalizedProjectStatus === 'pending' || normalizedProjectStatus === 'on_hold');

  const roundedProgress = Math.max(0, Math.min(100, Math.round(progress || 0)));
  const nextTaskTitle = nextTask?.title || nextTask?.name || '未命名任务';
  const nextTaskDescription = nextTask?.description || '暂无描述';

  return (
    <div className="space-y-8 font-sans text-ink-body">
      {feedback ? (
        <InlineNotice tone={feedback.tone} onDismiss={() => setFeedback(null)}>
          {feedback.message}
        </InlineNotice>
      ) : null}

      <div className="space-y-3 border-b border-rule pb-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 text-sm text-ink-body">
            <span>项目进度</span>
            <span className="font-mono font-semibold tabular-nums text-ink">{roundedProgress}%</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canActivateForSchedule ? (
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={handleActivateForSchedule}
                disabled={isUpdatingStatus}
                className="rounded-lg"
              >
                <FiPlay className="h-3.5 w-3.5" />
                <span>{isUpdatingStatus ? '启用中...' : startLabel(project) + '（加入日程）'}</span>
              </Button>
            ) : null}
            {normalizedProjectStatus === 'in_progress' ? (
              <Link
                href={'/schedule?project=' + project.id}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-rule bg-paper px-3 font-sans text-sm font-medium text-ink transition-colors hover:bg-paper-muted"
              >
                <FiCalendar className="h-3.5 w-3.5 text-slate-ink" />
                <span>查看今日路线</span>
              </Link>
            ) : null}
            {typeof onProjectStatusChange === 'function' ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleToggleArchive}
                disabled={isUpdatingStatus}
                aria-label={normalizedProjectStatus === 'archived' ? '取消归档' : '归档项目'}
              >
                {normalizedProjectStatus === 'archived' ? (
                  <>
                    <FiRotateCcw className="h-3.5 w-3.5 text-moss" />
                    <span>{isUpdatingStatus ? '处理中...' : '取消归档'}</span>
                  </>
                ) : (
                  <>
                    <FiArchive className="h-3.5 w-3.5" />
                    <span>{isUpdatingStatus ? '处理中...' : '归档项目'}</span>
                  </>
                )}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={handleDeleteProject}
              aria-label="删除项目"
            >
              <FiTrash2 className="h-3.5 w-3.5" />
              <span>删除项目</span>
            </Button>
          </div>
        </div>
        {normalizedProjectStatus === 'pending' ? (
          <InlineNotice tone="warning" className="text-xs leading-5">
            当前项目处于「{pendingLabel(project)}」状态，启用后将按剩余工作量排程。
          </InlineNotice>
        ) : null}
        {normalizedProjectStatus === 'archived' ? (
          <InlineNotice tone="info" className="text-xs leading-5">
            当前项目处于「已归档」状态，默认从项目工作台主列表隐藏且不参与日程排程；点击「取消归档」即可恢复推进。
          </InlineNotice>
        ) : null}
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-paper-muted">
          <div
            className={`h-1.5 rounded-full transition-all ${getProgressBarStyle(roundedProgress)}`}
            style={{ width: `${roundedProgress}%` }}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-6 border-b border-rule pb-6 md:grid-cols-4">
        <div className="space-y-2">
          <p className="text-xs tracking-[0.04em] text-ink-muted">状态</p>
          <div>
            <StatusBadge dot className={getStatusStyle(status)}>
              {getStatusText(status)}
            </StatusBadge>
          </div>
        </div>
        <div className="space-y-2">
          <p className="text-xs tracking-[0.04em] text-ink-muted">优先级</p>
          <div>
            <StatusBadge className={getPriorityStyle(priority)}>
              {getPriorityText(priority)}
            </StatusBadge>
          </div>
        </div>
        <div className="space-y-2">
          <p className="text-xs tracking-[0.04em] text-ink-muted">任务完成</p>
          <p className="font-mono text-lg font-semibold tabular-nums text-ink">
            {completed_tasks || 0} / {total_tasks || 0}
          </p>
        </div>
        <div className="space-y-2">
          <p className="text-xs tracking-[0.04em] text-ink-muted">周期</p>
          <div className="font-sans text-xs tabular-nums leading-5 text-ink-body">
            <p>{formatDate(start_date)}</p>
            <p className="text-ink-muted">至 {formatDate(end_date)}</p>
          </div>
        </div>
      </div>

      {sortedPhases.length > 0 || canAddNextPhase ? (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule pb-2">
            <h2 className="font-display text-lg font-semibold tracking-tight text-ink">
              阶段推进路标
            </h2>
            <div className="flex items-center gap-3">
              {sortedPhases.length > 0 ? (
                <span className="font-sans text-xs tabular-nums text-ink-muted">
                  {rollingWave.completedPhaseCount} / {sortedPhases.length} 阶段已完成
                </span>
              ) : null}
              {canAddNextPhase ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    setPhaseDialogState({
                      open: true,
                      mode: 'add',
                      targetPhase: null,
                      initialTab: typeof onGenerateNextPhase === 'function' ? 'ai' : 'manual',
                    })
                  }
                  className="h-7 gap-1 rounded-lg px-2.5 text-xs"
                >
                  <FiPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>新增阶段</span>
                </Button>
              ) : null}
            </div>
          </div>
          {sortedPhases.length === 0 ? (
            <div className="rounded-md border border-dashed border-rule bg-paper-muted/40 px-4 py-4 text-xs text-ink-muted">
              当前项目尚未划分阶段路标，可点击右上角「新增阶段」按滚动波推进。
            </div>
          ) : (
            <ol className="space-y-2.5">
              {sortedPhases.map((phase, index) => {
                const entry = rollingWave.phaseEntries[index];
                const phaseTone = entry?.isCompleted
                  ? 'moss'
                  : entry?.isExpanded
                  ? 'slate-ink'
                  : 'neutral';
                const phaseLabel = entry?.isCompleted
                  ? '已完成'
                  : entry?.isExpanded
                  ? '推进中'
                  : '待展开';

                return (
                  <li
                    key={phase.id || phase.order || index}
                    className="rounded-md border border-rule bg-paper px-4 py-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-sans text-xs tabular-nums text-ink-muted">
                            阶段 {phase.order || index + 1}
                          </span>
                          <h3 className="break-words text-sm font-semibold text-ink">{phase.title}</h3>
                        </div>
                        {phase.deliverable ? (
                          <p className="break-words text-xs leading-5 text-ink-body">
                            交付物：{phase.deliverable}
                          </p>
                        ) : null}
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-2.5">
                        <span className="font-sans text-xs tabular-nums text-ink-muted">
                          {entry?.isExpanded
                            ? `${entry.completedTasks}/${entry.totalTasks} 项 · `
                            : ''}
                          约 {phase.estimated_hours || 0} 小时
                        </span>
                        <StatusBadge tone={phaseTone} dot>
                          {phaseLabel}
                        </StatusBadge>
                        {!entry?.isExpanded && typeof onExpandPhase === 'function' ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => void handleExpandPhase(phase).catch(() => {})}
                            disabled={expandingPhaseId !== null}
                            className="rounded-lg"
                          >
                            {expandingPhaseId === phase.id ? '展开中...' : '展开本阶段任务'}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      ) : null}

      <section className="space-y-4">
        <h2 className="flex items-center gap-2 font-display text-lg font-semibold tracking-tight text-ink">
          <FiTarget className="h-4 w-4 text-seal" />
          <span>下一步行动</span>
        </h2>
        {nextTask ? (
          <div className="rounded-md border border-rule bg-paper p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <h3 className="min-w-0 flex-1 break-words font-sans text-base font-semibold leading-snug text-ink">
                {nextTaskTitle}
              </h3>
              <StatusBadge className={getPriorityStyle(nextTask.priority)}>
                {getPriorityText(nextTask.priority)}优先级
              </StatusBadge>
            </div>
            <p className="mt-3 break-words text-sm leading-6 text-ink-body">{nextTaskDescription}</p>
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-4">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-sans text-xs tabular-nums text-ink-muted">
                  {nextTask.estimated_hours ? `预计 ${nextTask.estimated_hours} 小时` : '未估时'}
                </span>
                <TaskScheduleControl task={nextTask} canSchedule={normalizedProjectStatus === 'in_progress'} onRefresh={onTaskComplete} />
              </div>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={handleCompleteTask}
                disabled={isLoadingNextTask}
              >
                {isLoadingNextTask ? '处理中...' : '标记为完成'}
              </Button>
            </div>
          </div>
        ) : nextUnexpandedPhase && typeof onExpandPhase === 'function' ? (
          <div className="rounded-lg border border-rule bg-paper p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-center gap-2 font-sans text-xs text-slate-ink">
                  <FiLayers className="h-3.5 w-3.5" />
                  <span>滚动波规划 · 准备进入阶段 {nextUnexpandedPhase.order || ''}</span>
                </div>
                <h3 className="break-words font-sans text-base font-semibold text-ink">
                  {nextUnexpandedPhase.title}
                </h3>
                <p className="break-words text-xs leading-5 text-ink-body">
                  当前已展开阶段的任务已全部完成，可以由 AI 结合前期进展按需细化并生成下一阶段的任务清单。
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setPhaseDialogState({
                      open: true,
                      mode: 'expand',
                      targetPhase: nextUnexpandedPhase,
                      initialTab: 'ai',
                    })
                  }
                  disabled={expandingPhaseId !== null}
                  className="rounded-lg border border-rule"
                >
                  补充复盘后展开
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => void handleExpandPhase(nextUnexpandedPhase).catch(() => {})}
                  disabled={expandingPhaseId !== null}
                  className="shrink-0 rounded-lg"
                >
                  {expandingPhaseId === nextUnexpandedPhase.id
                    ? '正在生成下一阶段...'
                    : '展开下一阶段任务'}
                </Button>
              </div>
            </div>
          </div>
        ) : canAddNextPhase ? (
          <div className="rounded-lg border border-rule bg-paper p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-center gap-2 font-sans text-xs text-moss">
                  <FiCheckCircle className="h-3.5 w-3.5" />
                  <span>
                    {rollingWave.lastCompletedPhase
                      ? `阶段 ${rollingWave.lastCompletedPhase.order} 已全部完成`
                      : '当前阶段任务已全部完成'}
                  </span>
                </div>
                <h3 className="font-sans text-base font-semibold text-ink">
                  准备进入下一阶段，或收尾归档？
                </h3>
                <p className="text-xs leading-5 text-ink-body">
                  可以结合前期成果由 AI 滚动规划阶段 {rollingWave.nextPhaseOrder}，也可以手动添加一个新阶段；若目标已达成可直接标记完成。
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {typeof onGenerateNextPhase === 'function' ? (
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() =>
                      setPhaseDialogState({
                        open: true,
                        mode: 'add',
                        targetPhase: null,
                        initialTab: 'ai',
                      })
                    }
                    className="gap-1.5 rounded-lg"
                  >
                    <FiCpu className="h-3.5 w-3.5" />
                    <span>AI 生成下一阶段</span>
                  </Button>
                ) : null}
                {typeof onCreatePhase === 'function' ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      setPhaseDialogState({
                        open: true,
                        mode: 'add',
                        targetPhase: null,
                        initialTab: 'manual',
                      })
                    }
                    className="gap-1 rounded-lg"
                  >
                    <FiPlus className="h-3.5 w-3.5" />
                    <span>手动加一阶段</span>
                  </Button>
                ) : null}
                {typeof onProjectStatusChange === 'function' && normalizedProjectStatus !== 'completed' ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handleMarkProjectCompleted}
                    disabled={isUpdatingStatus}
                    className="rounded-lg border border-rule"
                  >
                    标记项目完成
                  </Button>
                ) : null}
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-md border border-dashed border-rule bg-paper-muted py-8 text-center text-sm text-ink-muted">
            所有任务都已完成，当前没有待推进项。
          </div>
        )}
      </section>

      <PhaseActionDialog
        open={phaseDialogState.open}
        mode={phaseDialogState.mode}
        targetPhase={phaseDialogState.targetPhase}
        nextPhaseOrder={rollingWave.nextPhaseOrder}
        initialTab={phaseDialogState.initialTab}
        onClose={() => setPhaseDialogState((prev) => ({ ...prev, open: false }))}
        onSubmitExpand={(phase, payload) => handleExpandPhase(phase, payload)}
        onSubmitGenerateNext={handleGenerateNextPhase}
        onSubmitManualCreate={handleCreateManualPhase}
      />
    </div>
  );
};

export default DetailOverview;
