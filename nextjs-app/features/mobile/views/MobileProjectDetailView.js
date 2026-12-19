'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { pendingLabel, startLabel } from '@/utils/projectStatus';
import {
  FiArchive,
  FiCheck,
  FiCheckCircle,
  FiCircle,
  FiCpu,
  FiEdit2,
  FiLayers,
  FiMoreHorizontal,
  FiPlay,
  FiPlus,
  FiRotateCcw,
  FiTrash2,
} from 'react-icons/fi';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input } from '@/components/ui/input';
import InlineNotice from '@/components/ui/InlineNotice';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { StatusBadge } from '@/components/ui/StatusBadge';
import useForegroundSync from '@/hooks/useForegroundSync';
import { unwrapApiResult } from '@/services/http';
import {
  createProjectPhase,
  deleteProject,
  expandProjectPhase,
  generateNextProjectPhase,
  getProject,
  updateProjectStatus,
} from '@/services/projectService';
import { createTask, deleteTask, getTasks, updateTaskStatus } from '@/services/taskService';
import { triggerHaptic } from '@/services/nativeBridge';
import { PhaseActionForm } from '@/features/project-detail/components/PhaseActionDialog';
import { getRollingWaveSummary } from '@/features/project-detail/utils/rollingWaveUtils';
import TaskScheduleControl from '@/features/schedule-planning/components/TaskScheduleControl';
import MobileBottomSheet from '../components/MobileBottomSheet';
import MobileProjectEditorSheet from '../components/MobileProjectEditorSheet';
import MobileTaskEditorSheet from '../components/MobileTaskEditorSheet';
import SwipeActionRow from '../components/SwipeActionRow';
import { cn } from '@/utils/cn';

const TASK_NEXT_STATUS = {
  pending: 'in_progress',
  in_progress: 'completed',
  completed: 'pending',
};

const PROJECT_STATUS_LABEL = {
  in_progress: { label: '进行中', tone: 'ochre', next: 'completed' },
  pending: { label: '待开始', tone: 'neutral', next: 'in_progress' },
  completed: { label: '已完成', tone: 'moss', next: 'in_progress' },
  archived: { label: '已归档', tone: 'neutral', next: 'in_progress' },
};

export default function MobileProjectDetailView() {
  const params = useParams();
  const router = useRouter();
  const projectId = params?.id;

  const [project, setProject] = useState(null);
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [activeTab, setActiveTab] = useState('tasks');
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [addingTask, setAddingTask] = useState(false);
  const [actionSheetOpen, setActionSheetOpen] = useState(false);
  const [projectEditorOpen, setProjectEditorOpen] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState(null);
  const [openSwipeId, setOpenSwipeId] = useState(null);
  const [pendingDeleteTask, setPendingDeleteTask] = useState(null);
  const [deletingTask, setDeletingTask] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [mutatingProject, setMutatingProject] = useState(false);
  const [phaseSheetState, setPhaseSheetState] = useState({
    open: false,
    mode: 'add',
    targetPhase: null,
    initialTab: 'ai',
  });

  const loadDetail = useCallback(
    async ({ silent = false } = {}) => {
      if (!projectId) return;
      if (!silent) setLoading(true);
      setError('');
      try {
        const { data: projectData, error: projectErr } = await getProject(projectId);
        if (projectErr || !projectData) {
          throw new Error(projectErr || '未找到该项目');
        }
        const taskRes = await getTasks(projectId);
        const list = Array.isArray(taskRes) ? taskRes : Array.isArray(taskRes?.tasks) ? taskRes.tasks : [];
        setProject(projectData);
        setTasks(list);
      } catch (err) {
        setError(err?.message || '加载项目详情失败');
        return false;
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [projectId]
  );

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  useForegroundSync(
    useCallback(() => loadDetail({ silent: true }), [loadDetail]),
    { enabled: Boolean(projectId), pollIntervalMs: 8000 }
  );

  const handleToggleProjectStatus = async () => {
    if (!project) return;
    const current = String(project.status || 'in_progress').toLowerCase();
    const nextStatus = PROJECT_STATUS_LABEL[current]?.next || 'in_progress';
    const { error: reqError } = await updateProjectStatus(project.id, nextStatus);
    if (reqError) {
      setError(`更新项目状态失败：${reqError}`);
      return;
    }
    setProject((prev) => (prev ? { ...prev, status: nextStatus } : prev));
  };

  const handleToggleArchiveProject = async () => {
    if (!project || mutatingProject) return;
    const isArchived = String(project.status || '').toLowerCase() === 'archived';
    const nextStatus = isArchived ? 'in_progress' : 'archived';
    setMutatingProject(true);
    setError('');
    try {
      const { error: reqError } = await updateProjectStatus(project.id, nextStatus);
      if (reqError) {
        setError(`${isArchived ? '取消归档' : '归档'}失败：${reqError}`);
        return;
      }
      setProject((prev) => (prev ? { ...prev, status: nextStatus } : prev));
      setActionSheetOpen(false);
      setNotice(isArchived ? '项目已恢复为进行中。' : '项目已归档，将从主列表和日程排程中隐藏。');
      void triggerHaptic('light');
    } finally {
      setMutatingProject(false);
    }
  };

  const handleConfirmDeleteProject = async () => {
    if (!project || mutatingProject) return;
    setMutatingProject(true);
    setError('');
    try {
      const { error: reqError } = await deleteProject(project.id);
      if (reqError) {
        setError(`删除项目失败：${reqError}`);
        setConfirmDeleteOpen(false);
        return;
      }
      setConfirmDeleteOpen(false);
      setActionSheetOpen(false);
      void triggerHaptic('medium');
      router.push('/m/projects');
    } finally {
      setMutatingProject(false);
    }
  };

  const handleToggleTask = async (task) => {
    const current = String(task.status || 'pending').toLowerCase();
    const nextStatus = TASK_NEXT_STATUS[current] || 'completed';
    const { error: reqError } = await updateTaskStatus(task.id, nextStatus);
    if (reqError) {
      setError(`更新任务状态失败：${reqError}`);
      return;
    }
    setTasks((prev) =>
      prev.map((item) => (item.id === task.id ? { ...item, status: nextStatus } : item))
    );
    void triggerHaptic(nextStatus === 'completed' ? 'success' : 'light');
    await loadDetail({ silent: true });
  };

  const handleConfirmDeleteTask = async () => {
    if (!pendingDeleteTask || deletingTask) return;
    setDeletingTask(true);
    setError('');
    try {
      unwrapApiResult(await deleteTask(pendingDeleteTask.id), '删除任务失败');
      setTasks((current) => current.filter((task) => task.id !== pendingDeleteTask.id));
      setNotice(`已删除任务「${pendingDeleteTask.title}」。`);
      void triggerHaptic('medium');
      await loadDetail({ silent: true });
    } catch (err) {
      setError(`删除任务失败：${err?.message || '请重试'}`);
    } finally {
      setPendingDeleteTask(null);
      setDeletingTask(false);
    }
  };

  const handleTaskSaved = (updates) => {
    setTasks((current) =>
      current.map((task) => (task.id === editingTaskId ? { ...task, ...updates } : task))
    );
    setNotice('任务已保存。');
  };

  const handleSubtaskSaved = (subtaskId, status) => {
    setTasks((current) =>
      current.map((task) => {
        if (task.id !== editingTaskId || !Array.isArray(task.subtasks)) return task;
        return {
          ...task,
          subtasks: task.subtasks.map((subtask) =>
            subtask.id === subtaskId ? { ...subtask, status } : subtask
          ),
        };
      })
    );
    void loadDetail({ silent: true });
  };

  const handleProjectSaved = (updates) => {
    setProject((current) => ({ ...current, ...updates }));
    setNotice('项目信息已保存。');
  };

  const handleAddTask = async (event) => {
    event.preventDefault();
    const title = newTaskTitle.trim();
    if (!title || !project || addingTask) {
      return;
    }
    setAddingTask(true);
    try {
      const { error: reqError } = await createTask({
        project_id: project.id,
        ...(!tasks.length && rollingWave.nextUnexpandedPhase ? { phase_id: rollingWave.nextUnexpandedPhase.id } : {}),
        title,
        estimated_hours: 1,
        status: 'pending',
      });
      if (reqError) {
        setError(`新增任务失败：${reqError}`);
        return;
      }
      setNewTaskTitle('');
      await loadDetail({ silent: true });
    } finally {
      setAddingTask(false);
    }
  };

  const handleSubmitExpandPhase = async (phase, payload = {}) => {
    if (!project || !phase?.id) return;
    const expandResult = unwrapApiResult(
      await expandProjectPhase(project.id, phase.id, payload),
      '展开阶段任务失败'
    );
    const createdCount = Array.isArray(expandResult?.created_tasks)
      ? expandResult.created_tasks.length
      : 0;
    setNotice(
      createdCount > 0
        ? `已为「${phase.title}」生成 ${createdCount} 条可执行任务。`
        : `已展开阶段「${phase.title}」。`
    );
    void triggerHaptic('success');
    await loadDetail({ silent: true });
    setActiveTab('tasks');
  };

  const handleSubmitGenerateNextPhase = async (payload = {}) => {
    if (!project) return;
    const result = unwrapApiResult(
      await generateNextProjectPhase(project.id, payload),
      'AI 生成下一阶段失败'
    );
    const createdCount = Array.isArray(result?.created_tasks) ? result.created_tasks.length : 0;
    const phaseTitle = result?.phase?.title || '下一阶段';
    setNotice(
      createdCount > 0
        ? `已规划并追加「${phaseTitle}」，生成 ${createdCount} 条可执行任务。`
        : `已追加阶段「${phaseTitle}」。`
    );
    void triggerHaptic('success');
    await loadDetail({ silent: true });
    setActiveTab('tasks');
  };

  const handleSubmitCreatePhase = async (payload) => {
    if (!project) return;
    const result = unwrapApiResult(
      await createProjectPhase(project.id, payload),
      '新增阶段失败'
    );
    const phaseTitle = result?.phase?.title || payload?.title || '新阶段';
    setNotice(`已新建阶段「${phaseTitle}」。`);
    void triggerHaptic('light');
    await loadDetail({ silent: true });
  };

  const handleMarkCompleted = async () => {
    if (!project || mutatingProject) return;
    setMutatingProject(true);
    try {
      const { error: reqError } = await updateProjectStatus(project.id, 'completed');
      if (reqError) {
        setError(`更新项目状态失败：${reqError}`);
        return;
      }
      setProject((prev) => (prev ? { ...prev, status: 'completed' } : prev));
      setNotice('项目已标记为「已完成」。');
      void triggerHaptic('success');
    } finally {
      setMutatingProject(false);
    }
  };

  const phases = useMemo(
    () => (Array.isArray(project?.phases) ? project.phases : []),
    [project?.phases]
  );
  const rollingWave = useMemo(() => getRollingWaveSummary(phases, tasks), [phases, tasks]);

  if (loading) {
    return <LoadingSpinner label="正在加载项目详情..." className="min-h-[200px]" />;
  }

  if (!project) {
    return (
      <InlineNotice tone="error" className="text-xs">
        {error || '项目不存在'}
      </InlineNotice>
    );
  }

  const completedTasks = tasks.filter((t) => String(t.status).toLowerCase() === 'completed').length;
  const progress = tasks.length > 0 ? Math.round((completedTasks / tasks.length) * 100) : Math.round(Number(project.progress) || 0);
  const statusKey = String(project.status || 'in_progress').toLowerCase();
  const isArchived = statusKey === 'archived';
  const statusInfo = PROJECT_STATUS_LABEL[statusKey] || PROJECT_STATUS_LABEL.in_progress;
  const initialPhase = !tasks.length && !isArchived && statusKey !== 'completed' && rollingWave.nextUnexpandedPhase;
  const phaseIdSet = new Set(rollingWave.phaseEntries.map((entry) => entry.phase.id));
  const orphanTasks = tasks.filter((task) => !task.phase_id || !phaseIdSet.has(task.phase_id));
  const editingTask = tasks.find((task) => task.id === editingTaskId);

  const renderTaskItem = (task) => {
    const status = String(task.status || 'pending').toLowerCase();
    const completed = status === 'completed';
    const inProgress = status === 'in_progress';
    return (
      <li key={task.id}>
        <SwipeActionRow
          className="rounded-xl"
          isOpen={openSwipeId === task.id}
          onOpenChange={(open) => setOpenSwipeId(open ? task.id : null)}
          actions={[{
            key: 'delete',
            label: '删除',
            ariaLabel: `删除任务「${task.title}」`,
            tone: 'danger',
            icon: <FiTrash2 className="h-4 w-4" />,
            onClick: () => setPendingDeleteTask(task),
          }]}
        >
          <div
            className={cn(
              'flex items-center gap-3 rounded-xl border px-3 py-2.5',
              inProgress
                ? 'border-ochre/40 bg-ochre-soft/40'
                : completed
                  ? 'border-rule/70 bg-paper-muted/40'
                  : 'border-rule bg-paper'
            )}
          >
            <button
              type="button"
              onClick={() => handleToggleTask(task)}
              aria-label={`切换任务「${task.title}」状态`}
              className={cn(
                'flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition-colors',
                completed
                  ? 'border-moss bg-moss text-paper'
                  : inProgress
                    ? 'border-ochre bg-ochre text-paper'
                    : 'border-rule bg-paper text-ink-muted'
              )}
            >
              {completed ? (
                <FiCheck className="h-4 w-4" aria-hidden="true" />
              ) : inProgress ? (
                <FiPlay className="h-3.5 w-3.5 translate-x-[1px]" aria-hidden="true" />
              ) : (
                <FiCircle className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              aria-label={`编辑任务「${task.title}」`}
              onClick={() => setEditingTaskId(task.id)}
              className="min-h-11 min-w-0 flex-1 rounded text-left"
            >
              <span
                className={cn(
                  'block break-words text-sm font-medium',
                  completed ? 'text-ink-muted line-through' : 'text-ink'
                )}
              >
                {task.title}
              </span>
              <span className="mt-0.5 block text-[11px] text-ink-muted">
                {completed ? '已完成' : inProgress ? '进行中' : '待处理'}
                {task.remaining_minutes ? ` · 还需 ${task.remaining_minutes} 分钟` : task.estimated_hours ? ` · 约 ${task.estimated_hours}h` : ''}
              </span>
            </button>
            <TaskScheduleControl task={task} mobile canSchedule={statusKey === 'in_progress'} onRefresh={() => loadDetail({ silent: true })} />
          </div>
        </SwipeActionRow>
      </li>
    );
  };

  return (
    <div className="space-y-4">
      {/* 项目概览头卡 */}
      <section className="space-y-3 rounded-2xl border border-rule bg-paper-muted/45 p-4">
        <div className="flex items-start justify-between gap-2">
          <h1 className="break-words font-display text-xl font-semibold leading-snug text-ink">
            {project.name}
          </h1>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handleToggleProjectStatus}
              aria-label="切换项目状态"
              className="shrink-0 rounded-full"
            >
              <StatusBadge tone={statusInfo.tone} dot>
                {statusKey === 'pending' ? pendingLabel({ ...project, tasks }) : statusInfo.label}
              </StatusBadge>
            </button>
            <button
              type="button"
              onClick={() => setActionSheetOpen(true)}
              aria-label="更多项目操作"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-rule bg-paper text-ink-muted hover:text-ink"
            >
              <FiMoreHorizontal className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {project.description ? (
          <p className="text-xs leading-5 text-ink-body">{project.description}</p>
        ) : null}

        <div className="space-y-1.5">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-rule">
            <div
              className={cn(
                'h-full rounded-full transition-all',
                progress >= 80 ? 'bg-moss' : 'bg-ink'
              )}
              style={{ width: `${progress}%` }}
            />
          </div>
          <div className="flex items-center justify-between font-mono text-[11px] tabular-nums text-ink-muted">
            <span>
              任务进度 {completedTasks}/{tasks.length}（{progress}%）
            </span>
            {project.end_date ? <span>截止 {project.end_date}</span> : null}
          </div>
        </div>
        {statusKey === 'in_progress' && tasks.length > completedTasks ? (
          <Link href={'/m?project=' + project.id} className="inline-flex min-h-12 items-center text-sm font-medium text-moss">查看今日路线</Link>
        ) : statusKey === 'pending' ? (
          <Button className="min-h-12" disabled={mutatingProject} onClick={handleToggleProjectStatus}>
            {startLabel({ ...project, tasks })}
          </Button>
        ) : null}
      </section>

      {isArchived ? (
        <InlineNotice tone="info" className="text-xs">
          该项目已归档，不再出现在主列表与日程排程中；点右上角「更多」可随时恢复。
        </InlineNotice>
      ) : null}

      {notice ? (
        <InlineNotice tone="success" onDismiss={() => setNotice('')} className="text-xs">
          {notice}
        </InlineNotice>
      ) : null}

      {error ? (
        <InlineNotice tone="error" onDismiss={() => setError('')} className="text-xs">
          {error}
        </InlineNotice>
      ) : null}

      {/* 横向子页签 */}
      <div role="tablist" aria-label="项目详情视图" className="grid grid-cols-2 gap-1.5 rounded-xl border border-rule bg-paper-muted/50 p-1">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'tasks'}
          onClick={() => setActiveTab('tasks')}
          className={cn(
            'min-h-[38px] rounded-lg text-xs font-medium',
            activeTab === 'tasks' ? 'bg-paper text-ink shadow-sm' : 'text-ink-muted'
          )}
        >
          任务推进 ({tasks.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'phases'}
          onClick={() => setActiveTab('phases')}
          className={cn(
            'min-h-[38px] rounded-lg text-xs font-medium',
            activeTab === 'phases' ? 'bg-paper text-ink shadow-sm' : 'text-ink-muted'
          )}
        >
          阶段路标 ({phases.length})
        </button>
      </div>

      {activeTab === 'tasks' ? (
        <div className="space-y-3">
          {initialPhase ? (
            <section className="space-y-2 rounded-xl bg-moss-soft/40 p-3">
              <h2 className="break-words text-base font-semibold">下一阶段 · {initialPhase.title}</h2>
              {initialPhase.deliverable ? <p className="break-words text-sm text-ink-body">{initialPhase.deliverable}</p> : null}
              <Button className="min-h-12" onClick={() => setPhaseSheetState({
                open: true, mode: 'expand', targetPhase: initialPhase, initialTab: 'ai',
              })}>展开阶段任务</Button>
            </section>
          ) : rollingWave.readyForNextWave ? (
            <section className="space-y-2.5 rounded-2xl border border-moss/35 bg-moss-soft/35 p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-moss">
                <FiCheckCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {rollingWave.lastCompletedPhase
                    ? `阶段 ${rollingWave.lastCompletedPhase.order} 已全部完成`
                    : '当前阶段任务已全部完成'}
                </span>
              </div>
              <p className="text-xs leading-5 text-ink-body">
                {rollingWave.nextUnexpandedPhase
                  ? `下一阶段「阶段 ${rollingWave.nextUnexpandedPhase.order} · ${rollingWave.nextUnexpandedPhase.title}」已就绪，可以展开生成可执行任务。`
                  : `继续规划阶段 ${rollingWave.nextPhaseOrder}，或将该项目收尾完成。`}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {rollingWave.nextUnexpandedPhase ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    onClick={() =>
                      setPhaseSheetState({
                        open: true,
                        mode: 'expand',
                        targetPhase: rollingWave.nextUnexpandedPhase,
                        initialTab: 'ai',
                      })
                    }
                    className="min-h-[38px] gap-1.5 rounded-xl px-3.5 text-xs"
                  >
                    <FiLayers className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>进入阶段 {rollingWave.nextUnexpandedPhase.order}</span>
                  </Button>
                ) : (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      onClick={() =>
                        setPhaseSheetState({
                          open: true,
                          mode: 'add',
                          targetPhase: null,
                          initialTab: 'ai',
                        })
                      }
                      className="min-h-[38px] gap-1.5 rounded-xl px-3.5 text-xs"
                    >
                      <FiCpu className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>AI 生成下一阶段</span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        setPhaseSheetState({
                          open: true,
                          mode: 'add',
                          targetPhase: null,
                          initialTab: 'manual',
                        })
                      }
                      className="min-h-[38px] gap-1 rounded-xl px-3 text-xs"
                    >
                      <FiPlus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>手动加一阶段</span>
                    </Button>
                    {statusKey !== 'completed' ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={mutatingProject}
                        onClick={() => void handleMarkCompleted()}
                        className="min-h-[38px] rounded-xl border border-rule bg-paper px-3 text-xs"
                      >
                        标记完成
                      </Button>
                    ) : null}
                  </>
                )}
              </div>
            </section>
          ) : null}

          <form onSubmit={handleAddTask} className="flex items-center gap-2">
            <Input
              variant="boxed"
              aria-label="新增任务标题"
              value={newTaskTitle}
              onChange={(event) => setNewTaskTitle(event.target.value)}
              placeholder={initialPhase ? '或直接写下这个阶段的第一步' : '快速添加一条任务…'}
              className="min-h-[42px] flex-1 rounded-xl bg-paper text-sm"
              disabled={addingTask}
            />
            <Button
              type="submit"
              variant="primary"
              disabled={addingTask || !newTaskTitle.trim()}
              className="min-h-[42px] shrink-0 gap-1 rounded-xl px-3.5 text-xs"
            >
              <FiPlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>添加</span>
            </Button>
          </form>

          {tasks.length === 0 ? null : rollingWave.phaseEntries.length > 0 ? (
            <div className="space-y-4">
              {rollingWave.phaseEntries
                .filter((entry) => entry.tasks.length > 0)
                .map((entry) => (
                  <section key={entry.phase.id || entry.order} className="space-y-2">
                    <div className="flex items-center justify-between px-0.5 text-xs">
                      <span className="font-semibold text-ink">
                        阶段 {entry.order} · {entry.phase.title}
                      </span>
                      <span className="font-mono text-[11px] tabular-nums text-ink-muted">
                        {entry.completedTasks}/{entry.totalTasks}
                      </span>
                    </div>
                    <ul className="space-y-2">{entry.tasks.map(renderTaskItem)}</ul>
                  </section>
                ))}
              {orphanTasks.length > 0 ? (
                <section className="space-y-2">
                  {rollingWave.phaseEntries.some((entry) => entry.tasks.length > 0) ? (
                    <p className="px-0.5 text-xs font-semibold text-ink-muted">其他任务</p>
                  ) : null}
                  <ul className="space-y-2">{orphanTasks.map(renderTaskItem)}</ul>
                </section>
              ) : null}
            </div>
          ) : (
            <ul className="space-y-2">{tasks.map(renderTaskItem)}</ul>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {rollingWave.phaseEntries.length === 0 ? (
            <div className="rounded-xl border border-dashed border-rule px-4 py-6 text-center text-xs text-ink-muted">
              <p>该项目尚未拆分阶段路标。</p>
              <p className="mt-1">可通过下方入口让 AI 规划阶段，或手动添加新阶段。</p>
            </div>
          ) : (
            <ol className="space-y-2.5">
              {rollingWave.phaseEntries.map((entry) => {
                const { phase } = entry;
                const phaseTone = entry.isCompleted
                  ? 'moss'
                  : entry.isExpanded
                    ? 'slate-ink'
                    : 'neutral';
                const phaseStatusLabel = entry.isCompleted
                  ? '已完成'
                  : entry.isExpanded
                    ? '推进中'
                    : '待展开';

                return (
                  <li
                    key={phase.id || entry.order}
                    className="space-y-2 rounded-xl border border-rule bg-paper p-3.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <span className="font-display text-sm font-semibold text-ink">
                          阶段 {entry.order} · {phase.title}
                        </span>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-ink-muted">
                          <StatusBadge tone={phaseTone} dot>
                            {phaseStatusLabel}
                          </StatusBadge>
                          <span className="font-mono tabular-nums">
                            {entry.isExpanded
                              ? `${entry.completedTasks}/${entry.totalTasks} 项 · ${entry.progress}%`
                              : `约 ${phase.estimated_hours || 0}h`}
                          </span>
                        </div>
                      </div>
                      {!entry.isExpanded ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            setPhaseSheetState({
                              open: true,
                              mode: 'expand',
                              targetPhase: phase,
                              initialTab: 'ai',
                            })
                          }
                          className="min-h-[34px] shrink-0 rounded-lg px-3 text-xs"
                        >
                          展开任务
                        </Button>
                      ) : null}
                    </div>
                    {phase.deliverable ? (
                      <p className="text-xs leading-5 text-ink-body">交付物：{phase.deliverable}</p>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          )}

          <Button
            type="button"
            variant="secondary"
            onClick={() =>
              setPhaseSheetState({
                open: true,
                mode: 'add',
                targetPhase: null,
                initialTab: 'ai',
              })
            }
            className="min-h-[44px] w-full gap-1.5 rounded-xl text-xs"
          >
            <FiPlus className="h-4 w-4" aria-hidden="true" />
            <span>新增下一阶段（AI 规划 / 手动新建）</span>
          </Button>
        </div>
      )}

      {/* 滚动波阶段展开 / 新增抽屉 */}
      <MobileBottomSheet
        open={phaseSheetState.open}
        title={
          phaseSheetState.mode === 'expand'
            ? `展开阶段 ${phaseSheetState.targetPhase?.order || ''}`
            : `新增阶段 ${rollingWave.nextPhaseOrder}`
        }
        subtitle={
          phaseSheetState.mode === 'expand'
            ? '可补充上阶段复盘或要求，AI 将生成细粒度可执行任务'
            : '支持 AI 结合前期进展规划，或手动添加自定义阶段'
        }
        onClose={() => setPhaseSheetState((prev) => ({ ...prev, open: false }))}
      >
        <PhaseActionForm
          mode={phaseSheetState.mode}
          targetPhase={phaseSheetState.targetPhase}
          nextPhaseOrder={rollingWave.nextPhaseOrder}
          initialTab={phaseSheetState.initialTab}
          onSubmitExpand={handleSubmitExpandPhase}
          onSubmitGenerateNext={handleSubmitGenerateNextPhase}
          onSubmitManualCreate={handleSubmitCreatePhase}
          onCancel={() => setPhaseSheetState((prev) => ({ ...prev, open: false }))}
        />
      </MobileBottomSheet>

      {/* 项目操作抽屉 */}
      <MobileBottomSheet
        open={actionSheetOpen}
        title="项目操作"
        subtitle={project.name}
        onClose={() => setActionSheetOpen(false)}
      >
        <div className="space-y-2.5">
          <Button
            type="button"
            variant="secondary"
            disabled={mutatingProject}
            onClick={() => {
              setActionSheetOpen(false);
              setProjectEditorOpen(true);
            }}
            className="min-h-[46px] w-full justify-start gap-2.5 rounded-xl px-4 text-sm"
          >
            <FiEdit2 className="h-4 w-4 text-ink-muted" aria-hidden="true" />
            编辑项目信息
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={mutatingProject}
            onClick={() => void handleToggleArchiveProject()}
            className="min-h-[46px] w-full justify-start gap-2.5 rounded-xl px-4 text-sm"
          >
            {isArchived ? (
              <FiRotateCcw className="h-4 w-4 text-moss" aria-hidden="true" />
            ) : (
              <FiArchive className="h-4 w-4 text-ink-muted" aria-hidden="true" />
            )}
            <span>{isArchived ? '取消归档（恢复为进行中）' : '归档项目'}</span>
          </Button>
          <Button
            type="button"
            variant="danger"
            disabled={mutatingProject}
            onClick={() => {
              setActionSheetOpen(false);
              setConfirmDeleteOpen(true);
            }}
            className="min-h-[46px] w-full justify-start gap-2.5 rounded-xl px-4 text-sm"
          >
            <FiTrash2 className="h-4 w-4" aria-hidden="true" />
            <span>删除项目</span>
          </Button>
        </div>
      </MobileBottomSheet>

      {projectEditorOpen ? (
        <MobileProjectEditorSheet
          project={project}
          onClose={() => setProjectEditorOpen(false)}
          onSaved={handleProjectSaved}
        />
      ) : null}

      {editingTask ? (
        <MobileTaskEditorSheet
          key={editingTask.id}
          task={editingTask}
          onClose={() => setEditingTaskId(null)}
          onSaved={handleTaskSaved}
          onSubtaskSaved={handleSubtaskSaved}
          renderSubtaskSchedule={(subtask) => (
            <TaskScheduleControl
              task={{ ...subtask, kind: 'subtask', blocking_tasks: editingTask.blocking_tasks }}
              mobile
              canSchedule={statusKey === 'in_progress'}
              onRefresh={() => loadDetail({ silent: true })}
            />
          )}
          onLaunchLinkSaved={() => void loadDetail({ silent: true })}
        />
      ) : null}

      {pendingDeleteTask ? (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-ink/45 p-4 backdrop-blur-[1px]">
          <ConfirmDialog
            title="删除任务"
            description={`确定要删除任务「${pendingDeleteTask.title}」吗？此操作无法撤销。`}
            confirmLabel="确认删除"
            tone="danger"
            loading={deletingTask}
            onConfirm={() => void handleConfirmDeleteTask()}
            onCancel={() => setPendingDeleteTask(null)}
          />
        </div>
      ) : null}

      {confirmDeleteOpen ? (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-ink/45 p-4 backdrop-blur-[1px]"
          onClick={(event) => {
            if (event.target === event.currentTarget && !mutatingProject) {
              setConfirmDeleteOpen(false);
            }
          }}
        >
          <ConfirmDialog
            title="删除项目"
            description={`确定要永久删除项目「${project.name}」吗？其下所有阶段、任务及关联日程都将一并删除，此操作无法撤销。`}
            confirmLabel="确认删除"
            cancelLabel="取消"
            tone="danger"
            loading={mutatingProject}
            onConfirm={() => void handleConfirmDeleteProject()}
            onCancel={() => {
              if (!mutatingProject) {
                setConfirmDeleteOpen(false);
              }
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
