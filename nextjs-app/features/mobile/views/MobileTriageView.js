'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  FiCalendar,
  FiCheck,
  FiCheckSquare,
  FiLayers,
  FiPlus,
  FiSend,
  FiSquare,
  FiTrash2,
} from 'react-icons/fi';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Textarea } from '@/components/ui/input';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { StatusBadge } from '@/components/ui/StatusBadge';
import MarkdownMessage, { stripStructuredJsonBlocks } from '@/components/ui/MarkdownMessage';
import usePersistedDraft from '@/hooks/usePersistedDraft';
import { usePiAgent } from '@/hooks/usePiAgent';
import {
  createInitialIdeaTriageState,
  getIdeaCandidateKey,
  getIdeaTodoKey,
  removeCreatedCandidateProjectsFromState,
} from '@/lib/pi-kernel/clientHelpers';
import { createScheduleEvent } from '@/services/scheduleApi';
import { formatScheduleTime } from '@/features/schedule-planning/utils/scheduleEventUtils';
import { getCurrentUserId } from '@/services/userSession';
import { aiDraftKeys } from '@/utils/aiDraftStore';
import { batchApproveCandidateProjects } from '@/features/create-project/utils/batchApproveCandidates';
import { useProjectPlan } from '@/context/ProjectContext';
import AIPlanPreview from '@/features/create-project/components/AIPlanPreview';
import MobileBottomSheet from '../components/MobileBottomSheet';

const STARTER_PROMPTS = [
  '帮我把最近想做的事分出项目和琐事',
  '挑出接下来两周最值得优先推进的 1–2 个小项目',
  '看看我现有项目和最近日程，帮我排一下优先级',
];

const ACTIVE_TOOL_LABELS = {
  load_skill: '正在按需加载领域技能…',
  update_idea_triage: '正在整理候选项目与零散待办…',
  get_current_time: '正在查询当前时间…',
  list_projects: '正在查看已有项目…',
  get_project_detail: '正在读取项目详情…',
  list_project_tasks: '正在读取项目任务…',
  get_schedule_overview: '正在查看近期日程负载…',
  get_day_schedule: '正在查看当天日程…',
  create_project: '正在创建项目…',
  update_project: '正在更新项目信息…',
  delete_project: '正在删除项目…',
  create_inspiration_fragment: '正在记录灵感碎片…',
  list_inspiration_fragments: '正在查看灵感碎片…',
  organize_inspiration_fragment: '正在整理灵感碎片…',
};

const PERIOD_DEFAULT_HOUR = { 上午: 10, 下午: 15, 晚上: 20 };

const resolveTodoTimeRange = (todo) => {
  const now = new Date();
  const start = new Date(now);
  const periodHour = todo?.suggestedPeriod ? PERIOD_DEFAULT_HOUR[todo.suggestedPeriod] : null;
  if (periodHour !== null && periodHour !== undefined) {
    start.setHours(periodHour, 0, 0, 0);
  } else {
    const nextHalfHour = Math.ceil(now.getMinutes() / 30) * 30;
    start.setMinutes(nextHalfHour, 0, 0);
  }
  const minutes = Math.max(15, Math.min(240, Number(todo?.estimatedMinutes) || 30));
  return { start, end: new Date(start.getTime() + minutes * 60 * 1000) };
};

export default function MobileTriageView() {
  const router = useRouter();
  const { plan } = useProjectPlan();
  const currentUserId = useMemo(() => getCurrentUserId(), []);
  const initialProfileState = useMemo(() => createInitialIdeaTriageState(), []);

  const {
    value: draftInput,
    setValue: setDraftInput,
    clear: clearDraftInput,
  } = usePersistedDraft(aiDraftKeys.ideaTriageDraft(currentUserId));

  const {
    messages,
    profileState,
    isStreaming,
    activeTool,
    error,
    sendMessage,
    updateProfileState,
    abort,
    resetSession,
  } = usePiAgent({
    profileId: 'idea-triage',
    userId: currentUserId,
    initialProfileState,
    persistConversation: true,
    clearOnProjectCreated: false,
  });

  const [sheetOpen, setSheetOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [notice, setNotice] = useState(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [confirmBatchApproveOpen, setConfirmBatchApproveOpen] = useState(false);
  const [isBatchApproving, setIsBatchApproving] = useState(false);
  const [batchProgress, setBatchProgress] = useState(null);
  const [addedTodoIds, setAddedTodoIds] = useState({});
  const [addingTodoIds, setAddingTodoIds] = useState({});
  const [creatingProjectIds, setCreatingProjectIds] = useState({});
  const [createdProjectIds, setCreatedProjectIds] = useState({});
  const [removedProjectIds, setRemovedProjectIds] = useState({});
  const [removedTodoIds, setRemovedTodoIds] = useState({});

  const listEndRef = useRef(null);
  const inputRef = useRef(null);
  const safeMessages = useMemo(() => (Array.isArray(messages) ? messages : []), [messages]);
  const safeState = profileState || initialProfileState;
  const rawCandidateProjects = Array.isArray(safeState.candidateProjects)
    ? safeState.candidateProjects
    : [];
  const rawLooseTodos = Array.isArray(safeState.looseTodos) ? safeState.looseTodos : [];

  // 当另一端同步清空对话时，顺带重置本端临时标记与弹窗状态
  useEffect(() => {
    if (
      safeMessages.length === 0 &&
      rawCandidateProjects.length === 0 &&
      rawLooseTodos.length === 0
    ) {
      setAddedTodoIds({});
      setCreatedProjectIds({});
      setRemovedProjectIds({});
      setRemovedTodoIds({});
      setSheetOpen(false);
      setConfirmBatchApproveOpen(false);
    }
  }, [safeMessages.length, rawCandidateProjects.length, rawLooseTodos.length]);

  const createdProjectKeySet = useMemo(() => {
    const set = new Set(
      Array.isArray(safeState.createdProjectKeys) ? safeState.createdProjectKeys : []
    );
    Object.keys(createdProjectIds).forEach((key) => {
      if (createdProjectIds[key]) {
        set.add(key);
      }
    });
    return set;
  }, [safeState.createdProjectKeys, createdProjectIds]);

  const scheduledTodoKeySet = useMemo(() => {
    const set = new Set(
      Array.isArray(safeState.scheduledTodoKeys) ? safeState.scheduledTodoKeys : []
    );
    Object.keys(addedTodoIds).forEach((key) => {
      if (addedTodoIds[key]) {
        set.add(key);
      }
    });
    return set;
  }, [safeState.scheduledTodoKeys, addedTodoIds]);

  const candidateProjects = useMemo(() => {
    const raw = Array.isArray(safeState.candidateProjects) ? safeState.candidateProjects : [];
    return raw.filter(
      (project, index) => !removedProjectIds[getIdeaCandidateKey(project, index)]
    );
  }, [safeState.candidateProjects, removedProjectIds]);

  const pendingCandidateProjects = useMemo(
    () =>
      candidateProjects.filter(
        (project, index) => !createdProjectKeySet.has(getIdeaCandidateKey(project, index))
      ),
    [candidateProjects, createdProjectKeySet]
  );

  const looseTodos = useMemo(() => {
    const raw = Array.isArray(safeState.looseTodos) ? safeState.looseTodos : [];
    return raw.filter((todo, index) => !removedTodoIds[getIdeaTodoKey(todo, index)]);
  }, [safeState.looseTodos, removedTodoIds]);
  const totalCandidates = candidateProjects.length + looseTodos.length;

  const mutationVersion = Number(safeState.projectMutationVersion) || 0;
  const lastSeenMutationRef = useRef(mutationVersion);

  useEffect(() => {
    if (mutationVersion <= lastSeenMutationRef.current) {
      lastSeenMutationRef.current = mutationVersion;
      return;
    }
    lastSeenMutationRef.current = mutationVersion;
    const mutation = safeState.lastProjectMutation;
    if (!mutation) {
      return;
    }
    const target = mutation.projectName
      ? `「${mutation.projectName}」`
      : mutation.projectId
        ? `#${mutation.projectId}`
        : '目标项目';
    const actionMap = { create: '创建', update: '更新', delete: '删除' };
    setNotice({
      tone: 'success',
      text: `已${actionMap[mutation.action] || '同步'}项目 ${target}，双端数据已同步。`,
    });
  }, [mutationVersion, safeState.lastProjectMutation]);

  // 新消息或流式输出时自动滚动到底部
  useEffect(() => {
    listEndRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' });
  }, [safeMessages.length, isStreaming]);

  // 输入框随内容自动增高，单行起步且不超过上限，节省移动端竖向空间
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(112, Math.max(44, el.scrollHeight || 44));
    el.style.height = `${nextHeight}px`;
  }, [draftInput]);

  const handleSend = (rawText) => {
    const trimmed = `${rawText || ''}`.trim();
    if (!trimmed || isStreaming) {
      return;
    }
    setNotice(null);
    sendMessage(trimmed, { source: 'mobile-triage' });
    clearDraftInput();
  };

  const handleAddTodo = async (todo, index = 0) => {
    const key = getIdeaTodoKey(todo, index);
    if (!key || scheduledTodoKeySet.has(key) || addingTodoIds[key]) {
      return;
    }
    setAddingTodoIds((prev) => ({ ...prev, [key]: true }));
    try {
      const { start, end } = resolveTodoTimeRange(todo);
      const { error: reqError } = await createScheduleEvent({
        user_id: currentUserId,
        title: todo.title,
        description: todo.description || '来自移动端灵感助手的零散待办',
        start_time: formatScheduleTime(start),
        end_time: formatScheduleTime(end),
        is_flexible: true,
        source_type: 'custom',
        source_id: null,
        status: 'pending',
      });
      if (reqError) {
        setNotice({ tone: 'error', text: `加入今日日程失败：${reqError}` });
        return;
      }
      setAddedTodoIds((prev) => ({ ...prev, [key]: true }));
      if (typeof updateProfileState === 'function') {
        updateProfileState((prev) => {
          const prevKeys = Array.isArray(prev?.scheduledTodoKeys) ? prev.scheduledTodoKeys : [];
          if (prevKeys.includes(key)) {
            return prev;
          }
          return { ...prev, scheduledTodoKeys: [...prevKeys, key] };
        });
      }
      setNotice({ tone: 'success', text: `已将「${todo.title}」加入今日日程。` });
    } finally {
      setAddingTodoIds((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleDeleteCandidate = (project, index) => {
    const key = getIdeaCandidateKey(project, index);
    if (!key || isBatchApproving) {
      return;
    }
    setRemovedProjectIds((prev) => ({ ...prev, [key]: true }));
    if (typeof updateProfileState === 'function') {
      updateProfileState((prev) => {
        const list = Array.isArray(prev?.candidateProjects) ? prev.candidateProjects : [];
        const createdKeys = Array.isArray(prev?.createdProjectKeys) ? prev.createdProjectKeys : [];
        return {
          ...prev,
          candidateProjects: list.filter((item, idx) => getIdeaCandidateKey(item, idx) !== key),
          createdProjectKeys: createdKeys.filter((itemKey) => itemKey !== key),
        };
      });
    }
  };

  const handleDeleteTodo = (todo, index) => {
    const key = getIdeaTodoKey(todo, index);
    if (!key) {
      return;
    }
    setRemovedTodoIds((prev) => ({ ...prev, [key]: true }));
    if (typeof updateProfileState === 'function') {
      updateProfileState((prev) => {
        const list = Array.isArray(prev?.looseTodos) ? prev.looseTodos : [];
        const scheduledKeys = Array.isArray(prev?.scheduledTodoKeys)
          ? prev.scheduledTodoKeys
          : [];
        return {
          ...prev,
          looseTodos: list.filter((item, idx) => getIdeaTodoKey(item, idx) !== key),
          scheduledTodoKeys: scheduledKeys.filter((itemKey) => itemKey !== key),
        };
      });
    }
  };

  const handleQuickCreateCandidate = async (project, index = 0) => {
    const key = getIdeaCandidateKey(project, index);
    if (!key || createdProjectKeySet.has(key) || creatingProjectIds[key] || isBatchApproving) {
      return;
    }
    setCreatingProjectIds((prev) => ({ ...prev, [key]: true }));
    try {
      const { succeeded, failed } = await batchApproveCandidateProjects([project], {
        userId: currentUserId,
      });
      const created = succeeded[0]?.createdProject;
      if (!created) {
        throw new Error(failed[0]?.error || '创建项目失败');
      }
      const projectName = created.name || project.title || project.goal;
      setRemovedProjectIds((prev) => ({ ...prev, [key]: true }));
      setCreatedProjectIds((prev) => ({ ...prev, [key]: created?.id || true }));
      if (typeof updateProfileState === 'function') {
        updateProfileState((prev) =>
          removeCreatedCandidateProjectsFromState(prev, {
            candidateKey: key,
            projectName,
            projectGoal: project.goal || '',
          })
        );
      }
      if (candidateProjects.length <= 1 && looseTodos.length === 0) {
        setSheetOpen(false);
      }
      setNotice({
        tone: 'success',
        text: `已立项「${projectName}」。`,
      });
    } catch (err) {
      setNotice({ tone: 'error', text: `立项失败：${err?.message || '请稍后重试'}` });
    } finally {
      setCreatingProjectIds((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleApproveAllCandidates = async () => {
    if (isBatchApproving || isStreaming || pendingCandidateProjects.length === 0) {
      return;
    }
    setConfirmBatchApproveOpen(false);
    setIsBatchApproving(true);
    setBatchProgress({
      current: 1,
      total: pendingCandidateProjects.length,
      title: pendingCandidateProjects[0]?.title || pendingCandidateProjects[0]?.goal || '',
    });
    try {
      const result = await batchApproveCandidateProjects(pendingCandidateProjects, {
        userId: currentUserId,
        onProgress: (progress) => setBatchProgress(progress),
        onItemSuccess: (project, created, candidateKey) => {
          const key = candidateKey || getIdeaCandidateKey(project);
          setRemovedProjectIds((prev) => ({ ...prev, [key]: true }));
          setCreatedProjectIds((prev) => ({ ...prev, [key]: created?.id || true }));
          if (typeof updateProfileState === 'function') {
            updateProfileState((prev) =>
              removeCreatedCandidateProjectsFromState(prev, {
                candidateKey: key,
                projectName: created?.name || project.title || '',
                projectGoal: project.goal || '',
              })
            );
          }
        },
      });
      const okCount = result.succeeded.length;
      const failCount = result.failed.length;
      if (failCount === 0 && okCount > 0) {
        if (looseTodos.length === 0) {
          setSheetOpen(false);
        }
        setNotice({
          tone: 'success',
          text: `已一键批准并创建全部 ${okCount} 个项目，候选清单已同步清理，对话记录与待办已保留。`,
        });
      } else if (okCount > 0) {
        setNotice({
          tone: 'warning',
          text: `已创建 ${okCount} 个项目，${failCount} 个失败，可稍后重试。`,
        });
      } else if (failCount > 0) {
        setNotice({
          tone: 'error',
          text: `一键批准失败：${result.failed[0]?.error || '请稍后重试'}`,
        });
      }
    } finally {
      setIsBatchApproving(false);
      setBatchProgress(null);
    }
  };

  const handleConfirmReset = () => {
    clearDraftInput();
    setNotice(null);
    setAddedTodoIds({});
    setCreatedProjectIds({});
    setRemovedProjectIds({});
    setRemovedTodoIds({});
    setSheetOpen(false);
    setConfirmBatchApproveOpen(false);
    setConfirmResetOpen(false);
    resetSession();
  };

  const handlePreviewCreated = (project, candidate) => {
    setPlanOpen(false);
    if (candidate?.candidateKey) {
      updateProfileState((prev) => removeCreatedCandidateProjectsFromState(prev, {
        candidateKey: candidate.candidateKey,
        projectName: project.name,
      }));
    }
    setNotice({ tone: 'success', text: `已立项「${project.name}」。` });
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      {/* 顶部紧凑工具条 */}
      <div className="mb-2 flex shrink-0 items-center justify-between gap-2 rounded-xl border border-rule bg-paper-muted/50 px-2.5 py-1.5">
        <StatusBadge tone={isStreaming ? 'slate-ink' : totalCandidates > 0 ? 'moss' : 'neutral'} dot>
          {isStreaming
            ? 'AI 梳理中'
            : totalCandidates > 0
              ? `已梳理 ${totalCandidates} 项`
              : '灵感对话'}
        </StatusBadge>

        <div className="flex shrink-0 items-center gap-1.5">
          {totalCandidates > 0 ? (
            <button
              type="button"
              onClick={() => setSheetOpen(true)}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-moss/40 bg-moss-soft px-2.5 text-xs font-medium text-moss"
            >
              <FiLayers className="h-3.5 w-3.5" aria-hidden="true" />
              <span>候选项 ({totalCandidates})</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => setConfirmResetOpen(true)}
            disabled={
              (safeMessages.length === 0 && !isStreaming && totalCandidates === 0) ||
              isBatchApproving
            }
            aria-label="手动清空灵感对话"
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-rule bg-paper px-2 text-xs text-ink-muted hover:text-ink disabled:opacity-40"
          >
            <FiTrash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>清空</span>
          </button>
        </div>
      </div>

      {plan ? (
        <Button
          type="button"
          variant="secondary"
          className="mb-2 min-h-11 w-full shrink-0 justify-start truncate text-xs"
          onClick={() => setPlanOpen(true)}
        >
          继续确认规划 · {plan.project.name}
        </Button>
      ) : null}

      {error ? (
        <InlineNotice tone="error" className="mb-2 shrink-0 text-xs">
          {error}
        </InlineNotice>
      ) : null}

      {notice ? (
        <InlineNotice tone={notice.tone} onDismiss={() => setNotice(null)} className="mb-2 shrink-0 text-xs">
          {notice.text}
        </InlineNotice>
      ) : null}

      {/* 自适应高度消息流 */}
      <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto overscroll-contain px-0.5 py-1">
        {safeMessages.length === 0 ? (
          <div className="space-y-3 pt-4">
            <div className="rounded-2xl border border-rule bg-paper-muted/45 p-4">
              <p className="font-display text-base font-semibold text-ink">想到什么就直接说</p>
              <p className="mt-1 text-xs leading-5 text-ink-muted">
                支持随时倾倒灵感、查询已有项目与日程，或直接让助手帮你创建、修改和删除项目。对话会自动同步到电脑端。
              </p>
            </div>
            <div className="space-y-2">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={isStreaming}
                  onClick={() => handleSend(prompt)}
                  className="min-h-[44px] w-full rounded-xl border border-rule bg-paper px-3.5 py-2.5 text-left text-xs leading-5 text-ink-body transition-colors active:bg-paper-muted"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          safeMessages.map((msg, index) => {
            const isUser = msg?.role === 'user';
            const isStreamingMsg = !isUser && isStreaming && index === safeMessages.length - 1;
            const contentText = `${msg?.content || ''}`;
            const visibleText = isUser
              ? contentText.trim()
              : stripStructuredJsonBlocks(contentText);

            if (!isStreamingMsg && !visibleText) {
              return null;
            }

            if (isUser) {
              return (
                <div
                  key={msg?.id || `user-${index}`}
                  data-message-role="user"
                  className="flex w-full min-w-0 justify-end"
                >
                  <div className="max-w-[85%] min-w-0 break-words rounded-2xl rounded-br-md border border-ink/15 bg-paper-muted px-3.5 py-2 text-sm leading-6 text-ink">
                    <p className="whitespace-pre-wrap break-words">{contentText}</p>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={msg?.id || `assistant-${index}`}
                data-message-role="assistant"
                className="w-full min-w-0 break-words px-0.5 py-0.5 text-sm leading-6 text-ink-body"
              >
                {visibleText ? (
                  <MarkdownMessage content={contentText} hideStructuredJsonBlock />
                ) : isStreamingMsg ? (
                  <p className="text-xs text-ink-muted">正在倾听并整理脉络…</p>
                ) : null}
              </div>
            );
          })
        )}

        {activeTool ? (
          <div
            role="status"
            className="inline-flex items-center gap-2 rounded-full border border-slate-ink/25 bg-slate-ink-soft px-3 py-1.5 text-xs text-slate-ink"
          >
            <span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-slate-ink" />
            <span>{ACTIVE_TOOL_LABELS[activeTool] || '正在调用助手工具…'}</span>
          </div>
        ) : null}
        <div ref={listEndRef} />
      </div>

      {/* 底部触屏输入栏：随弹性容器自动贴合底部导航上方 */}
      <div className="mt-1.5 flex shrink-0 items-end gap-2 border-t border-rule pt-2">
        <Textarea
          ref={inputRef}
          aria-label="移动端灵感输入"
          rows={1}
          variant="boxed"
          value={draftInput}
          onChange={(event) => setDraftInput(event.target.value)}
          placeholder="写下你的想法，或直接吩咐助手管理项目…"
          className="max-h-28 min-h-[44px] flex-1 resize-none overflow-y-auto rounded-xl bg-paper py-2.5 text-sm leading-5"
        />
        {isStreaming ? (
          <Button
            type="button"
            variant="danger"
            aria-label="停止生成"
            onClick={() => abort?.()}
            className="h-[44px] w-[44px] shrink-0 rounded-xl p-0"
          >
            <FiSquare className="h-4 w-4" aria-hidden="true" />
          </Button>
        ) : (
          <Button
            type="button"
            variant="primary"
            aria-label="发送消息"
            disabled={!draftInput.trim()}
            onClick={() => handleSend(draftInput)}
            className="h-[44px] w-[44px] shrink-0 rounded-xl p-0"
          >
            <FiSend className="h-4 w-4" aria-hidden="true" />
          </Button>
        )}
      </div>

      {/* 候选项底部抽屉 */}
      <MobileBottomSheet
        open={sheetOpen}
        title="已梳理出的行动建议"
        subtitle={safeState.summary || '一键直接立项或加入今日日程'}
        onClose={() => setSheetOpen(false)}
      >
        <div className="space-y-4">
          {candidateProjects.length > 0 ? (
            <section className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-ink-muted">
                  候选项目（{candidateProjects.length}）
                </h3>
                <button
                  type="button"
                  disabled={isBatchApproving || isStreaming || pendingCandidateProjects.length === 0}
                  onClick={() => setConfirmBatchApproveOpen(true)}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-seal/50 bg-seal-soft px-2.5 text-xs font-medium text-seal transition-colors active:bg-seal active:text-paper disabled:opacity-40"
                >
                  <FiCheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {isBatchApproving && batchProgress
                      ? `立项中 (${batchProgress.current}/${batchProgress.total})`
                      : '一键批准'}
                  </span>
                </button>
              </div>
              {candidateProjects.map((project, idx) => {
                const key = getIdeaCandidateKey(project, idx);
                const label = project.title || project.goal || `候选项目 ${idx + 1}`;
                const created = createdProjectKeySet.has(key);
                const creating = Boolean(creatingProjectIds[key]);
                return (
                  <div
                    key={key}
                    className="space-y-1.5 rounded-xl border border-rule bg-paper p-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="break-words font-display text-sm font-semibold text-ink">
                          {label}
                        </p>
                        {project.goal ? (
                          <p className="mt-0.5 text-xs leading-5 text-ink-body">{project.goal}</p>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        disabled={isBatchApproving}
                        onClick={() => handleDeleteCandidate(project, idx)}
                        aria-label={`删除候选项目 ${label}`}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-rule px-2.5 text-xs text-ink-muted hover:border-seal/40 hover:bg-seal-soft hover:text-seal disabled:opacity-40"
                      >
                        <FiTrash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>删除</span>
                      </button>
                      <Button
                        type="button"
                        size="sm"
                        variant={created ? 'ghost' : 'primary'}
                        disabled={creating || created || isBatchApproving}
                        onClick={() => handleQuickCreateCandidate(project, idx)}
                        className={`h-8 gap-1 rounded-lg px-3 text-xs ${
                          created ? 'border border-moss/30 bg-moss-soft text-moss' : ''
                        }`}
                      >
                        {created ? (
                          <>
                            <FiCheck className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>已创建</span>
                          </>
                        ) : (
                          <>
                            <FiPlus className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{creating ? '正在生成规划…' : '立项'}</span>
                          </>
                        )}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </section>
          ) : null}

          {looseTodos.length > 0 ? (
            <section className="space-y-2">
              <h3 className="text-xs font-semibold text-ink-muted">
                零散待办（{looseTodos.length}）
              </h3>
              {looseTodos.map((todo, idx) => {
                const key = getIdeaTodoKey(todo, idx);
                const added = scheduledTodoKeySet.has(key);
                const adding = Boolean(addingTodoIds[key]);
                return (
                  <div
                    key={key}
                    className="flex items-center justify-between gap-2 rounded-xl border border-rule bg-paper p-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-sm font-medium text-ink">{todo.title}</p>
                      <p className="mt-0.5 text-[11px] text-ink-muted">
                        约 {todo.estimatedMinutes || 30} 分钟
                        {todo.suggestedPeriod ? ` · ${todo.suggestedPeriod}` : ''}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant={added ? 'secondary' : 'primary'}
                      disabled={added || adding}
                      onClick={() => handleAddTodo(todo, idx)}
                      className="min-h-[38px] shrink-0 gap-1 rounded-lg px-3 text-xs"
                    >
                      <FiCalendar className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{added ? '已加入' : adding ? '加入中…' : '加入今日'}</span>
                    </Button>
                    <button
                      type="button"
                      onClick={() => handleDeleteTodo(todo, idx)}
                      aria-label={`删除零散待办 ${todo.title}`}
                      className="inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-lg border border-rule text-ink-muted hover:border-seal/40 hover:bg-seal-soft hover:text-seal"
                    >
                      <FiTrash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </section>
          ) : null}
        </div>
      </MobileBottomSheet>

      <MobileBottomSheet open={planOpen} title="规划预览" onClose={() => setPlanOpen(false)}>
        <AIPlanPreview onProjectCreated={handlePreviewCreated} />
      </MobileBottomSheet>

      {/* 弹出式确认：手动清空灵感对话 */}
      {confirmResetOpen ? (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-ink/45 p-4 backdrop-blur-[1px]"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setConfirmResetOpen(false);
            }
          }}
        >
          <ConfirmDialog
            title="清空灵感对话？"
            description="将清空当前对话记录与未立项候选项，并同步清理其他已登录设备上的同一会话。"
            confirmLabel="确认清空"
            cancelLabel="取消"
            tone="danger"
            onConfirm={handleConfirmReset}
            onCancel={() => setConfirmResetOpen(false)}
          />
        </div>
      ) : null}

      {/* 弹出式确认：一键批准所有候选项目 */}
      {confirmBatchApproveOpen ? (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-ink/45 p-4 backdrop-blur-[1px]"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setConfirmBatchApproveOpen(false);
            }
          }}
        >
          <ConfirmDialog
            title={`确认批准全部 ${pendingCandidateProjects.length} 个项目？`}
            description={`将为「${pendingCandidateProjects
              .slice(0, 3)
              .map((p) => p.title || p.goal)
              .filter(Boolean)
              .join('、')}${pendingCandidateProjects.length > 3 ? ' 等' : ''}」自动生成计划并创建项目，完成后会同步清理候选项清单。`}
            confirmLabel="确认批准"
            cancelLabel="取消"
            loading={isBatchApproving}
            onConfirm={handleApproveAllCandidates}
            onCancel={() => setConfirmBatchApproveOpen(false)}
          />
        </div>
      ) : null}
    </div>
  );
}
