'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { FiArchive, FiChevronRight, FiPlus, FiRotateCcw, FiTrash2 } from 'react-icons/fi';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input, Textarea } from '@/components/ui/input';
import InlineNotice from '@/components/ui/InlineNotice';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { StatusBadge } from '@/components/ui/StatusBadge';
import useForegroundSync from '@/hooks/useForegroundSync';
import { createProject, deleteProject, getProjects, updateProjectStatus } from '@/services/projectService';
import { getCurrentUserId } from '@/services/userSession';
import { createTask } from '@/services/taskService';
import { pendingLabel } from '@/utils/projectStatus';
import { triggerHaptic } from '@/services/nativeBridge';
import MobileBottomSheet from '../components/MobileBottomSheet';
import SwipeActionRow from '../components/SwipeActionRow';
import { cn } from '@/utils/cn';

const STATUS_FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'in_progress', label: '进行中' },
  { key: 'pending', label: '待开始 / 已暂停' },
  { key: 'completed', label: '已完成' },
  { key: 'archived', label: '已归档' },
];

const STATUS_META = {
  in_progress: { label: '进行中', tone: 'ochre', next: 'completed' },
  pending: { label: '待开始', tone: 'neutral', next: 'in_progress' },
  completed: { label: '已完成', tone: 'moss', next: 'in_progress' },
  archived: { label: '已归档', tone: 'neutral', next: 'in_progress' },
};

const PRIORITY_LABELS = {
  urgent: '紧急',
  high: '高优',
  medium: '中优',
  low: '低优',
};

export default function MobileProjectsView() {
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [createSheetOpen, setCreateSheetOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newPriority, setNewPriority] = useState('medium');
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState(null);
  const [step, setStep] = useState('');
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [openSwipeId, setOpenSwipeId] = useState(null);
  const [mutatingProjectId, setMutatingProjectId] = useState(null);
  const [pendingDeleteProject, setPendingDeleteProject] = useState(null);
  const [deletingProject, setDeletingProject] = useState(false);

  const loadList = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
    }
    setError('');
    try {
      const list = await getProjects(getCurrentUserId());
      setProjects(Array.isArray(list) ? list : []);
    } catch (err) {
      setError(err?.message || '加载项目列表失败');
      return false;
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useForegroundSync(
    useCallback(() => loadList({ silent: true }), [loadList]),
    { enabled: true, pollIntervalMs: 8000 }
  );

  const filteredProjects = useMemo(() => {
    if (filter === 'all') {
      return projects.filter((item) => String(item.status || '').toLowerCase() !== 'archived');
    }
    return projects.filter((item) => String(item.status || '').toLowerCase() === filter);
  }, [filter, projects]);

  const handleCycleStatus = async (event, project) => {
    event.preventDefault();
    event.stopPropagation();
    const currentStatus = String(project.status || 'in_progress').toLowerCase();
    const nextStatus = STATUS_META[currentStatus]?.next || 'in_progress';
    const { error: reqError } = await updateProjectStatus(project.id, nextStatus);
    if (reqError) {
      setError(`更新项目状态失败：${reqError}`);
      return;
    }
    setProjects((prev) =>
      prev.map((item) => (item.id === project.id ? { ...item, status: nextStatus } : item))
    );
  };

  const handleToggleArchive = async (project) => {
    if (!project || mutatingProjectId) return;
    const isArchived = String(project.status || '').toLowerCase() === 'archived';
    const nextStatus = isArchived ? 'in_progress' : 'archived';
    setMutatingProjectId(project.id);
    setError('');
    try {
      const { error: reqError } = await updateProjectStatus(project.id, nextStatus);
      if (reqError) {
        setError(`${isArchived ? '取消归档' : '归档'}失败：${reqError}`);
        return;
      }
      setProjects((prev) =>
        prev.map((item) => (item.id === project.id ? { ...item, status: nextStatus } : item))
      );
      setOpenSwipeId(null);
      setNotice(
        isArchived
          ? `已将「${project.name}」恢复为进行中`
          : `已归档「${project.name}」，可在「已归档」筛选中随时恢复`
      );
      void triggerHaptic('light');
    } finally {
      setMutatingProjectId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDeleteProject || deletingProject) return;
    const target = pendingDeleteProject;
    setDeletingProject(true);
    setError('');
    try {
      const { error: reqError } = await deleteProject(target.id);
      if (reqError) {
        setError(`删除项目失败：${reqError}`);
        setPendingDeleteProject(null);
        return;
      }
      setProjects((prev) => prev.filter((item) => item.id !== target.id));
      setOpenSwipeId(null);
      setPendingDeleteProject(null);
      setNotice(`已删除项目「${target.name}」`);
      void triggerHaptic('medium');
    } finally {
      setDeletingProject(false);
    }
  };

  const handleCreateSubmit = async (event) => {
    event.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed || creating) {
      return;
    }
    setCreating(true);
    try {
      setFormError('');
      const project = await createProject({
        user_id: getCurrentUserId(),
        name: trimmed,
        description: newDesc.trim() || undefined,
        priority: newPriority,
        type: 'personal',
        status: 'in_progress',
      });
      setNewName('');
      setNewDesc('');
      setNewPriority('medium');
      setCreated(project);
      await loadList({ silent: true });
    } catch (err) {
      setFormError(err?.message || '创建项目失败');
    } finally {
      setCreating(false);
    }
  };

  function closeCreator() {
    if (creating) return;
    if (created) setNotice('已创建项目「' + created.name + '」');
    setCreateSheetOpen(false);
    setFormError('');
    setCreated(null);
    setStep('');
  }

  async function saveFirstStep(event) {
    event.preventDefault();
    if (!created?.id || !step.trim() || creating) return;
    setCreating(true);
    setFormError('');
    try {
      const result = await createTask({ project_id: created.id, title: step.trim(), status: 'pending' });
      if (result.error || !result.data) throw new Error(result.error || '这一步没有保存，请重试。');
      setNotice('已为「' + created.name + '」添加「' + step.trim() + '」');
      setCreated(null);
      setStep('');
      setCreateSheetOpen(false);
      await loadList({ silent: true });
    } catch (err) {
      setFormError(err.message);
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* 顶部筛选胶囊 + 新建按钮 */}
      <div className="flex items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="项目状态筛选"
          className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pb-0.5"
        >
          {STATUS_FILTERS.map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={filter === item.key}
              onClick={() => setFilter(item.key)}
              className={cn(
                'min-h-[36px] shrink-0 rounded-full border px-3 text-xs font-medium transition-colors',
                filter === item.key
                  ? 'border-ink bg-ink text-paper'
                  : 'border-rule bg-paper text-ink-muted hover:text-ink'
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        <Button
          type="button"
          size="sm"
          variant="primary"
          onClick={() => setCreateSheetOpen(true)}
          className="min-h-[38px] shrink-0 gap-1 rounded-full px-3 text-xs"
        >
          <FiPlus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>新建</span>
        </Button>
      </div>

      {error ? (
        <InlineNotice tone="error" onDismiss={() => setError('')} className="text-xs">
          {error}
        </InlineNotice>
      ) : null}

      {notice ? (
        <InlineNotice tone="success" onDismiss={() => setNotice('')} className="text-xs">
          {notice}
        </InlineNotice>
      ) : null}

      {loading ? (
        <LoadingSpinner label="正在加载项目..." className="min-h-[180px]" />
      ) : filteredProjects.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-rule bg-paper-muted/35 px-4 py-8 text-center">
          <p className="text-sm font-medium text-ink">
            {filter === 'archived' ? '暂无已归档项目' : '暂无项目'}
          </p>
          <p className="mt-1 text-xs text-ink-muted">
            {filter === 'archived'
              ? '在项目列表左滑卡片可随时归档项目，归档后仍可在此恢复。'
              : '可以点击右上角「新建」，或在灵感助手里一键立项。'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          <ul className="space-y-3">
            {filteredProjects.map((project) => {
              const statusKey = String(project.status || 'in_progress').toLowerCase();
              const isArchived = statusKey === 'archived';
              const statusInfo = STATUS_META[statusKey] || STATUS_META.in_progress;
              const progress = Math.max(0, Math.min(100, Math.round(Number(project.progress) || 0)));
              const priorityLabel =
                PRIORITY_LABELS[String(project.priority || 'medium').toLowerCase()] || '中优';
              const isBusy = mutatingProjectId === project.id;

              return (
                <li key={project.id}>
                  <SwipeActionRow
                    isOpen={openSwipeId === project.id}
                    onOpenChange={(nextOpen) => setOpenSwipeId(nextOpen ? project.id : null)}
                    actions={[
                      {
                        key: 'archive',
                        label: isArchived ? '恢复' : '归档',
                        ariaLabel: isArchived
                          ? `取消归档「${project.name}」`
                          : `归档「${project.name}」`,
                        tone: isArchived ? 'restore' : 'default',
                        disabled: isBusy,
                        icon: isArchived ? (
                          <FiRotateCcw className="h-4 w-4" />
                        ) : (
                          <FiArchive className="h-4 w-4" />
                        ),
                        onClick: () => void handleToggleArchive(project),
                      },
                      {
                        key: 'delete',
                        label: '删除',
                        ariaLabel: `删除「${project.name}」`,
                        tone: 'danger',
                        disabled: isBusy,
                        icon: <FiTrash2 className="h-4 w-4" />,
                        onClick: () => setPendingDeleteProject(project),
                      },
                    ]}
                  >
                    <Link
                      href={`/m/projects/${project.id}`}
                      className={cn(
                        'block rounded-2xl border border-rule bg-paper p-4 transition-colors active:bg-paper-muted/60',
                        isArchived ? 'opacity-85' : ''
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <h2 className="break-words font-display text-base font-semibold text-ink">
                            {project.name}
                          </h2>
                          {project.description ? (
                            <p className="mt-1 line-clamp-2 text-xs leading-5 text-ink-muted">
                              {project.description}
                            </p>
                          ) : null}
                        </div>
                        <FiChevronRight
                          className="mt-1 h-4 w-4 shrink-0 text-ink-muted"
                          aria-hidden="true"
                        />
                      </div>

                      <div className="mt-3 space-y-2">
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-rule/80">
                          <div
                            className={cn(
                              'h-full rounded-full transition-all',
                              progress >= 80 || statusKey === 'completed' ? 'bg-moss' : 'bg-ink'
                            )}
                            style={{ width: `${progress}%` }}
                          />
                        </div>

                        <div className="flex items-center justify-between gap-2 text-[11px] text-ink-muted">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={(event) => handleCycleStatus(event, project)}
                              className="rounded-full"
                              aria-label={`切换「${project.name}」状态`}
                            >
                              <StatusBadge tone={statusInfo.tone} dot>
                                {statusKey === 'pending' ? pendingLabel(project) : statusInfo.label}
                              </StatusBadge>
                            </button>
                            <span>{priorityLabel}</span>
                          </div>

                          <span className="font-mono tabular-nums">
                            {project.completed_tasks || 0}/{project.total_tasks || 0} · {progress}%
                          </span>
                        </div>
                      </div>
                    </Link>
                  </SwipeActionRow>
                </li>
              );
            })}
          </ul>
          <p className="px-1 text-center text-[11px] text-ink-muted">
            左滑项目卡片可归档或删除
          </p>
        </div>
      )}

      {/* 删除项目二次确认弹窗 */}
      {pendingDeleteProject ? (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-ink/45 p-4 backdrop-blur-[1px]"
          onClick={(event) => {
            if (event.target === event.currentTarget && !deletingProject) {
              setPendingDeleteProject(null);
            }
          }}
        >
          <ConfirmDialog
            title="删除项目"
            description={`确定要永久删除项目「${pendingDeleteProject.name}」吗？其下所有阶段、任务及关联日程都将一并删除，此操作无法撤销。`}
            confirmLabel="确认删除"
            cancelLabel="取消"
            tone="danger"
            loading={deletingProject}
            onConfirm={() => void handleConfirmDelete()}
            onCancel={() => {
              if (!deletingProject) {
                setPendingDeleteProject(null);
              }
            }}
          />
        </div>
      ) : null}

      {/* 快捷新建项目抽屉 */}
      <MobileBottomSheet
        open={createSheetOpen}
        title={created ? '已创建「' + created.name + '」' : '新建项目'}
        subtitle={created ? '写下第一步，日程会自动找空档。' : undefined}
        onClose={closeCreator}
      >
        {formError ? <InlineNotice tone="error">{formError}</InlineNotice> : null}
        {created ? (
          <form onSubmit={saveFirstStep} className="space-y-3">
            <Input aria-label="项目第一步" variant="boxed" placeholder="第一步做什么？" maxLength={255}
              className="min-h-12" disabled={creating} value={step} onChange={(event) => setStep(event.target.value)} />
            <Button type="submit" disabled={creating || !step.trim()} className="min-h-12 w-full">保存第一步</Button>
            <Button type="button" variant="ghost" disabled={creating} className="min-h-12 w-full" onClick={closeCreator}>稍后再写</Button>
          </form>
        ) : <form onSubmit={handleCreateSubmit} className="space-y-3">
          <div className="space-y-1">
            <label htmlFor="mobile-project-name" className="text-xs font-medium text-ink">
              项目名称
            </label>
            <Input
              id="mobile-project-name"
              variant="boxed"
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              placeholder="例如：准备架构面试 / 学完 Rust 实战"
              className="min-h-[44px] rounded-xl bg-paper text-sm"
              required
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="mobile-project-desc" className="text-xs font-medium text-ink">
              目标描述（可选）
            </label>
            <Textarea
              id="mobile-project-desc"
              variant="boxed"
              rows={3}
              value={newDesc}
              onChange={(event) => setNewDesc(event.target.value)}
              placeholder="希望达成的具体成果…"
              className="rounded-xl bg-paper text-sm"
            />
          </div>

          <div className="space-y-1">
            <span className="text-xs font-medium text-ink">优先级</span>
            <div className="grid grid-cols-4 gap-1.5">
              {Object.entries(PRIORITY_LABELS).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setNewPriority(key)}
                  className={cn(
                    'min-h-[38px] rounded-lg border text-xs font-medium',
                    newPriority === key
                      ? 'border-ink bg-ink text-paper'
                      : 'border-rule bg-paper text-ink-muted'
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <Button
            type="submit"
            variant="primary"
            disabled={creating || !newName.trim()}
            className="mt-2 min-h-[46px] w-full rounded-xl text-sm"
          >
            {creating ? '正在创建…' : '创建项目'}
          </Button>
        </form>}
      </MobileBottomSheet>
    </div>
  );
}
