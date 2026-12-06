'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FiArrowRight,
  FiCalendar,
  FiCheck,
  FiCheckSquare,
  FiFeather,
  FiLayers,
  FiSend,
  FiTrash2,
} from 'react-icons/fi';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { StatusBadge } from '@/components/ui/StatusBadge';
import MarkdownMessage, { stripStructuredJsonBlocks } from '@/components/ui/MarkdownMessage';
import usePersistedDraft from '@/hooks/usePersistedDraft';
import { usePiAgent } from '@/hooks/usePiAgent';
import {
  compileIdeaDraftToGoalForm,
  createInitialIdeaTriageState,
  getIdeaCandidateKey,
  getIdeaCandidateCreationKey,
  getIdeaTodoKey,
  removeCreatedCandidateProjectsFromState,
} from '@/lib/pi-kernel/clientHelpers';
import { createScheduleEvent } from '@/services/scheduleApi';
import { formatScheduleTime } from '@/features/schedule-planning/utils/scheduleEventUtils';
import { getCurrentUserId } from '@/services/userSession';
import {
  AI_CANDIDATE_PROJECT_CREATED_EVENT,
  aiDraftKeys,
} from '@/utils/aiDraftStore';
import { batchApproveCandidateProjects } from '../utils/batchApproveCandidates';

const STARTER_PROMPTS = [
  '脑子有点乱，帮我把最近想做的事分出项目和琐事',
  '挑出接下来两周最值得优先推进的 1–2 个小项目',
  '我有个模糊的新想法，先陪我发散聊聊再收敛',
];

const PROJECT_TYPE_LABELS = {
  learning: '学习',
  research: '研究',
  work: '工作',
  personal: '个人',
};

const PRIORITY_LABELS = {
  low: '低优先',
  medium: '中优先',
  high: '高优先',
  urgent: '紧急',
};

const PERIOD_DEFAULT_HOUR = {
  上午: 10,
  下午: 15,
  晚上: 20,
};

const ACTIVE_TOOL_LABELS = {
  load_skill: '正在按需加载领域技能...',
  update_idea_triage: '正在整理候选项目与零散待办...',
  get_current_time: '正在查询当前时间...',
  list_projects: '正在查看已有项目...',
  get_project_detail: '正在读取项目详情...',
  list_project_tasks: '正在读取项目任务...',
  get_schedule_overview: '正在查看近期日程负载...',
  get_day_schedule: '正在查看当天日程...',
  create_project: '正在创建项目...',
  update_project: '正在更新项目信息...',
  delete_project: '正在删除项目...',
  create_inspiration_fragment: '正在记录灵感碎片...',
  list_inspiration_fragments: '正在查看灵感碎片...',
  organize_inspiration_fragment: '正在整理灵感碎片...',
};

const formatMutationNotice = (mutation) => {
  if (!mutation || typeof mutation !== 'object') {
    return '';
  }
  const label = mutation.projectName
    ? `「${mutation.projectName}」`
    : mutation.projectId
      ? `#${mutation.projectId}`
      : '目标项目';
  if (mutation.action === 'create') {
    return `已通过灵感助手创建项目 ${label}，项目列表已同步更新。`;
  }
  if (mutation.action === 'update') {
    return `已通过灵感助手更新项目 ${label}，项目列表已同步更新。`;
  }
  if (mutation.action === 'delete') {
    return `已通过灵感助手删除项目 ${label}，项目列表已同步更新。`;
  }
  return '';
};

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
  const end = new Date(start.getTime() + minutes * 60 * 1000);
  return { start, end };
};

export default function IdeaTriageWorkspace({
  onSelectProjectDraft,
  onApproveProject,
  onApproveAllProjects,
  onProjectMutated,
  isApproving = false,
}) {
  const [addedTodoIds, setAddedTodoIds] = useState({});
  const [addingTodoIds, setAddingTodoIds] = useState({});
  const [localCreatedProjectIds, setLocalCreatedProjectIds] = useState({});
  const [localRemovedProjectIds, setLocalRemovedProjectIds] = useState({});
  const [localRemovedTodoIds, setLocalRemovedTodoIds] = useState({});
  const [isBatchApproving, setIsBatchApproving] = useState(false);
  const [batchProgress, setBatchProgress] = useState(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [todoNotice, setTodoNotice] = useState(null);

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

  const safeMessages = useMemo(() => (Array.isArray(messages) ? messages : []), [messages]);
  const safeState = profileState || initialProfileState;
  const rawCandidateProjects = Array.isArray(safeState.candidateProjects)
    ? safeState.candidateProjects
    : [];
  const rawLooseTodos = Array.isArray(safeState.looseTodos) ? safeState.looseTodos : [];
  const mutationVersion = Number(safeState.projectMutationVersion) || 0;
  const lastSeenMutationVersionRef = useRef(mutationVersion);
  const updateProfileStateRef = useRef(updateProfileState);
  updateProfileStateRef.current = updateProfileState;

  // 另一端同步清空对话时，重置本端临时标记
  useEffect(() => {
    if (
      safeMessages.length === 0 &&
      rawCandidateProjects.length === 0 &&
      rawLooseTodos.length === 0
    ) {
      setAddedTodoIds({});
      setLocalCreatedProjectIds({});
      setLocalRemovedProjectIds({});
      setLocalRemovedTodoIds({});
    }
  }, [safeMessages.length, rawCandidateProjects.length, rawLooseTodos.length]);

  useEffect(() => {
    if (mutationVersion <= lastSeenMutationVersionRef.current) {
      lastSeenMutationVersionRef.current = mutationVersion;
      return;
    }
    lastSeenMutationVersionRef.current = mutationVersion;
    const mutation = safeState.lastProjectMutation;
    if (mutation) {
      onProjectMutated?.(mutation);
      const noticeText = formatMutationNotice(mutation);
      if (noticeText) {
        setTodoNotice({ tone: 'success', text: noticeText });
      }
    }
  }, [mutationVersion, safeState.lastProjectMutation, onProjectMutated]);

  // 单个候选项目经由右侧计划预览创建入库后，同步从候选项目清单清理该项，保留对话与其余列表
  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }
    const handleCandidateCreated = (event) => {
      const detail = event?.detail;
      if (!detail?.candidateKey) {
        return;
      }
      if (detail.userId !== undefined && Number(detail.userId) !== Number(currentUserId)) {
        return;
      }
      const key = detail.candidateKey;
      setLocalRemovedProjectIds((prev) => ({ ...prev, [key]: true }));
      setLocalCreatedProjectIds((prev) => ({ ...prev, [key]: true }));
      if (typeof updateProfileStateRef.current === 'function') {
        updateProfileStateRef.current((prev) =>
          removeCreatedCandidateProjectsFromState(prev, {
            candidateKey: key,
            projectName: detail.projectName || '',
          })
        );
      }
      const label = detail.projectName ? `「${detail.projectName}」` : '目标项目';
      setTodoNotice({
        tone: 'success',
        text: `已创建项目 ${label}，已从候选清单清理；灵感助手的对话记录与待办均已保留。`,
      });
    };

    window.addEventListener(AI_CANDIDATE_PROJECT_CREATED_EVENT, handleCandidateCreated);
    return () => {
      window.removeEventListener(AI_CANDIDATE_PROJECT_CREATED_EVENT, handleCandidateCreated);
    };
  }, [currentUserId]);

  const createdProjectKeySet = useMemo(() => {
    const set = new Set(
      Array.isArray(safeState.createdProjectKeys) ? safeState.createdProjectKeys : []
    );
    Object.keys(localCreatedProjectIds).forEach((key) => {
      if (localCreatedProjectIds[key]) {
        set.add(key);
      }
    });
    return set;
  }, [safeState.createdProjectKeys, localCreatedProjectIds]);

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
      (project, index) => !localRemovedProjectIds[getIdeaCandidateKey(project, index)]
    );
  }, [safeState.candidateProjects, localRemovedProjectIds]);

  const pendingCandidateProjects = useMemo(
    () =>
      candidateProjects.filter(
        (project, index) => !createdProjectKeySet.has(getIdeaCandidateKey(project, index))
      ),
    [candidateProjects, createdProjectKeySet]
  );

  const looseTodos = useMemo(() => {
    const raw = Array.isArray(safeState.looseTodos) ? safeState.looseTodos : [];
    return raw.filter((todo, index) => !localRemovedTodoIds[getIdeaTodoKey(todo, index)]);
  }, [safeState.looseTodos, localRemovedTodoIds]);

  const openQuestions = useMemo(
    () => (Array.isArray(safeState.openQuestions) ? safeState.openQuestions : []),
    [safeState.openQuestions]
  );
  const hasConvergedOutput = Boolean(
    safeState.summary || candidateProjects.length > 0 || looseTodos.length > 0
  );

  const badge = isStreaming
    ? { tone: 'slate-ink', label: 'AI 梳理中' }
    : safeState.readyToConverge || candidateProjects.length > 0 || looseTodos.length > 0
      ? { tone: 'moss', label: '已拆出候选项' }
      : safeMessages.length > 0
        ? { tone: 'ochre', label: '发散讨论中' }
        : { tone: 'neutral', label: '随时倒想法' };

  const handleSendText = (rawText) => {
    const trimmed = `${rawText || ''}`.trim();
    if (!trimmed || isStreaming) {
      return;
    }
    setTodoNotice(null);
    sendMessage(trimmed, { source: 'idea-triage-workspace' });
    clearDraftInput();
  };

  // Enter 只换行，Ctrl/Cmd + Enter 发送
  const handleKeyDown = (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      handleSendText(draftInput);
    }
  };

  const handleRequestConverge = () => {
    if (isStreaming) {
      return;
    }
    sendMessage(
      '请把我们刚才聊的内容收敛整理一下：拆出值得立项的「候选项目」和可直接处理的「零散待办」。',
      { source: 'idea-triage-converge' }
    );
  };

  const handleConfirmReset = () => {
    clearDraftInput();
    setAddedTodoIds({});
    setAddingTodoIds({});
    setLocalCreatedProjectIds({});
    setLocalRemovedProjectIds({});
    setLocalRemovedTodoIds({});
    setConfirmResetOpen(false);
    setTodoNotice(null);
    resetSession();
  };

  const handleDeleteCandidateProject = (project, index) => {
    const projectKey = getIdeaCandidateKey(project, index);
    if (!projectKey || isBatchApproving) {
      return;
    }
    setLocalRemovedProjectIds((prev) => ({ ...prev, [projectKey]: true }));
    if (typeof updateProfileState === 'function') {
      updateProfileState((prev) => {
        const list = Array.isArray(prev?.candidateProjects) ? prev.candidateProjects : [];
        const createdKeys = Array.isArray(prev?.createdProjectKeys) ? prev.createdProjectKeys : [];
        return {
          ...prev,
          candidateProjects: list.filter(
            (item, itemIdx) => getIdeaCandidateKey(item, itemIdx) !== projectKey
          ),
          createdProjectKeys: createdKeys.filter((key) => key !== projectKey),
        };
      });
    }
    setTodoNotice({
      tone: 'info',
      text: `已从待创建列表中移除「${project.title || project.goal || '候选项目'}」。`,
    });
  };

  const handleDeleteLooseTodo = (todo, index) => {
    const todoKey = getIdeaTodoKey(todo, index);
    if (!todoKey) {
      return;
    }
    setLocalRemovedTodoIds((prev) => ({ ...prev, [todoKey]: true }));
    if (typeof updateProfileState === 'function') {
      updateProfileState((prev) => {
        const list = Array.isArray(prev?.looseTodos) ? prev.looseTodos : [];
        const scheduledKeys = Array.isArray(prev?.scheduledTodoKeys)
          ? prev.scheduledTodoKeys
          : [];
        return {
          ...prev,
          looseTodos: list.filter((item, itemIdx) => getIdeaTodoKey(item, itemIdx) !== todoKey),
          scheduledTodoKeys: scheduledKeys.filter((key) => key !== todoKey),
        };
      });
    }
  };

  const handlePickProject = (project) => {
    const compiled = compileIdeaDraftToGoalForm(project);
    onSelectProjectDraft?.({
      ...compiled,
      id: project.id || `draft-${Date.now()}`,
      title: project.title || compiled.goal,
      candidateKey: getIdeaCandidateKey(project),
      creationKey: getIdeaCandidateCreationKey(project),
    });
  };

  // 批准候选项目：直接进入计划生成，不再要求用户回表单重新确认一遍
  const handleApproveProject = (project) => {
    if (isApproving || isBatchApproving) {
      return;
    }
    onApproveProject?.(project);
  };

  // 一键批准所有尚未创建的候选项目：顺序生成规划并建项，保留完整对话与待办
  const handleApproveAllProjects = async () => {
    if (isApproving || isBatchApproving || isStreaming || pendingCandidateProjects.length === 0) {
      return;
    }
    setIsBatchApproving(true);
    setBatchProgress({
      current: 1,
      total: pendingCandidateProjects.length,
      title: pendingCandidateProjects[0]?.title || pendingCandidateProjects[0]?.goal || '',
    });
    setTodoNotice(null);

    const markCandidateCreated = (project, candidateKey) => {
      const resolvedKey = candidateKey || getIdeaCandidateKey(project);
      setLocalRemovedProjectIds((prev) => ({ ...prev, [resolvedKey]: true }));
      setLocalCreatedProjectIds((prev) => ({ ...prev, [resolvedKey]: true }));
      if (typeof updateProfileState === 'function') {
        updateProfileState((prev) =>
          removeCreatedCandidateProjectsFromState(prev, {
            candidateKey: resolvedKey,
            projectName: project?.title || '',
            projectGoal: project?.goal || '',
          })
        );
      }
    };

    try {
      const callbacks = {
        onProgress: (progress) => setBatchProgress(progress),
        onItemSuccess: (project, _created, candidateKey) => {
          markCandidateCreated(project, candidateKey);
        },
      };

      const result =
        typeof onApproveAllProjects === 'function'
          ? await onApproveAllProjects(pendingCandidateProjects, callbacks)
          : await batchApproveCandidateProjects(pendingCandidateProjects, {
              userId: currentUserId,
              ...callbacks,
            });

      if (result?.succeeded?.length > 0 && typeof onApproveAllProjects !== 'function') {
        onProjectMutated?.({ action: 'create', count: result.succeeded.length });
      }

      const okCount = result?.succeeded?.length || 0;
      const failCount = result?.failed?.length || 0;

      if (failCount === 0 && okCount > 0) {
        setTodoNotice({
          tone: 'success',
          text: `已一键批准并创建全部 ${okCount} 个项目，灵感助手的对话记录与待办已保留。`,
        });
      } else if (okCount > 0 && failCount > 0) {
        const failedNames = result.failed.map((item) => item.title).join('、');
        setTodoNotice({
          tone: 'warning',
          text: `已创建 ${okCount} 个项目，${failCount} 个失败（${failedNames}），可稍后重试或手动删除。`,
        });
      } else if (failCount > 0) {
        setTodoNotice({
          tone: 'error',
          text: `一键批准失败：${result.failed[0]?.error || '请稍后重试'}`,
        });
      }
    } catch (err) {
      setTodoNotice({
        tone: 'error',
        text: `一键批准失败：${err?.message || '请稍后重试'}`,
      });
    } finally {
      setIsBatchApproving(false);
      setBatchProgress(null);
    }
  };

  const handleAddTodoToToday = async (todo, index = 0) => {
    const todoKey = getIdeaTodoKey(todo, index);
    if (!todoKey || scheduledTodoKeySet.has(todoKey) || addingTodoIds[todoKey]) {
      return;
    }

    setTodoNotice(null);
    setAddingTodoIds((prev) => ({ ...prev, [todoKey]: true }));
    try {
      const { start, end } = resolveTodoTimeRange(todo);
      const { error: reqError } = await createScheduleEvent({
        user_id: currentUserId,
        title: todo.title,
        description: todo.description || '来自 AI 灵感梳理的零散待办',
        start_time: formatScheduleTime(start),
        end_time: formatScheduleTime(end),
        is_flexible: true,
        source_type: 'custom',
        source_id: null,
        status: 'pending',
      });

      if (reqError) {
        setTodoNotice({ tone: 'error', text: `加入今日日程失败：${reqError}` });
        return;
      }

      setAddedTodoIds((prev) => ({ ...prev, [todoKey]: true }));
      if (typeof updateProfileState === 'function') {
        updateProfileState((prev) => {
          const prevKeys = Array.isArray(prev?.scheduledTodoKeys) ? prev.scheduledTodoKeys : [];
          if (prevKeys.includes(todoKey)) {
            return prev;
          }
          return {
            ...prev,
            scheduledTodoKeys: [...prevKeys, todoKey],
          };
        });
      }
      setTodoNotice({ tone: 'success', text: `已将「${todo.title}」加入今日日程。` });
    } finally {
      setAddingTodoIds((prev) => {
        const next = { ...prev };
        delete next[todoKey];
        return next;
      });
    }
  };

  return (
    <section aria-label="AI 灵感梳理工作区" className="w-full min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rule bg-paper-muted/40 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <FiFeather className="h-4 w-4 shrink-0 text-seal" aria-hidden="true" />
          <StatusBadge tone={badge.tone} dot>
            {badge.label}
          </StatusBadge>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {confirmResetOpen ? (
            <>
              <span className="text-xs text-ink-muted">确认清空对话与候选项？</span>
              <Button
                type="button"
                variant="danger"
                size="sm"
                onClick={handleConfirmReset}
                disabled={isBatchApproving}
                className="shrink-0 rounded-lg text-xs"
              >
                确认清空
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setConfirmResetOpen(false)}
                className="shrink-0 rounded-lg border border-rule/80 bg-paper text-xs"
              >
                取消
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setConfirmResetOpen(true)}
              disabled={
                (safeMessages.length === 0 && !isStreaming && !hasConvergedOutput) ||
                isBatchApproving
              }
              className="shrink-0 gap-1 rounded-lg border border-rule/80 bg-paper text-xs"
            >
              <FiTrash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>清空对话</span>
            </Button>
          )}
        </div>
      </div>

      {error ? (
        <InlineNotice tone="error" className="text-xs">
          {error}
        </InlineNotice>
      ) : null}

      {todoNotice ? (
        <InlineNotice
          tone={todoNotice.tone}
          onDismiss={() => setTodoNotice(null)}
          className="text-xs"
        >
          {todoNotice.text}
        </InlineNotice>
      ) : null}

      {/* 对话与发散输入区 */}
      <div className="w-full min-w-0 space-y-3 rounded-xl border border-rule bg-paper-muted/25 p-3.5 sm:p-4">
        {safeMessages.length === 0 ? (
          <div className="flex flex-col gap-2">
            {STARTER_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => handleSendText(prompt)}
                disabled={isStreaming}
                className="w-full rounded-lg border border-rule bg-paper px-3 py-2 text-left text-xs leading-5 text-ink-body transition-colors hover:border-ink/40 hover:bg-paper-muted/60 hover:text-ink"
              >
                {prompt}
              </button>
            ))}
          </div>
        ) : (
          <div className="max-h-96 space-y-3 overflow-y-auto pr-1">
            {safeMessages.map((msg, index) => {
              const isUser = msg?.role === 'user';
              const isStreamingMessage =
                !isUser && isStreaming && index === safeMessages.length - 1;
              const contentText = `${msg?.content || ''}`;
              const visibleAssistantText = isUser
                ? contentText.trim()
                : stripStructuredJsonBlocks(contentText);

              // 工具调用中间态或纯结构化 JSON 兜底块不渲染空气泡
              if (!isStreamingMessage && !visibleAssistantText) {
                return null;
              }

              return (
                <div
                  key={msg?.id || `${msg?.role || 'msg'}-${index}`}
                  className={`flex w-full min-w-0 ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[92%] min-w-0 break-words rounded-lg border px-3.5 py-2.5 text-sm leading-6 sm:max-w-[85%] ${
                      isUser
                        ? 'border-ink/20 bg-paper-muted text-ink'
                        : 'border-rule bg-paper text-ink-body'
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between gap-2 font-sans text-[11px] text-ink-muted">
                      <span>{isUser ? '我的碎片想法' : '灵感梳理助手'}</span>
                      {isStreamingMessage ? (
                        <span className="text-slate-ink">正在梳理...</span>
                      ) : null}
                    </div>
                    {isUser ? (
                      <p className="whitespace-pre-wrap break-words">{contentText}</p>
                    ) : visibleAssistantText ? (
                      <MarkdownMessage content={contentText} hideStructuredJsonBlock />
                    ) : isStreamingMessage ? (
                      <p className="text-ink-muted">正在倾听并整理脉络...</p>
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
            <span>{ACTIVE_TOOL_LABELS[activeTool] || '正在整理候选项目与零散待办...'}</span>
          </div>
        ) : null}

        <div className="w-full min-w-0 space-y-2.5 border-t border-rule pt-3">
          <Textarea
            id="ideaTriageInput"
            aria-label="灵感倾倒输入框"
            rows={3}
            variant="boxed"
            submitOnCtrlEnter
            value={draftInput}
            onChange={(event) => setDraftInput(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="想到什么就写下来…（Enter 换行，Ctrl / Cmd + Enter 发送）"
            className="min-h-[84px] w-full min-w-0 resize-y bg-paper text-sm"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {safeMessages.length > 0 && !isStreaming ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleRequestConverge}
                  className="rounded-lg border border-rule text-xs"
                >
                  <FiLayers className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  整理为项目与待办
                </Button>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              {isStreaming ? (
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  onClick={() => abort?.()}
                  className="min-h-[38px] rounded-lg"
                >
                  停止生成
                </Button>
              ) : null}
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => handleSendText(draftInput)}
                disabled={isStreaming || !draftInput.trim()}
                className="min-h-[38px] gap-1.5 rounded-lg border-seal bg-seal text-paper hover:bg-seal/90"
              >
                <FiSend className="h-3.5 w-3.5" aria-hidden="true" />
                <span>发送想法</span>
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* 收敛结果区：候选项目 + 零散待办 */}
      {hasConvergedOutput ? (
        <div className="space-y-5">
          {safeState.summary ? (
            <div className="rounded-xl border border-rule bg-paper p-4">
              <h3 className="font-sans text-xs font-semibold tracking-[0.04em] text-ink-muted">
                梳理摘要
              </h3>
              <p className="mt-1.5 text-sm leading-6 text-ink">{safeState.summary}</p>
              {openQuestions.length > 0 ? (
                <ul className="mt-3 space-y-1 border-t border-rule pt-2.5 text-xs text-ink-muted">
                  {openQuestions.map((question, idx) => (
                    <li key={`${question}-${idx}`}>· 待确认：{question}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          {candidateProjects.length > 0 ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-ink">
                  候选项目（{candidateProjects.length}）
                </h3>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={handleApproveAllProjects}
                  disabled={
                    isApproving ||
                    isBatchApproving ||
                    isStreaming ||
                    pendingCandidateProjects.length === 0
                  }
                  className="min-h-[34px] gap-1.5 rounded-lg border-seal bg-seal text-xs text-paper hover:bg-seal/90"
                >
                  <FiCheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {isBatchApproving && batchProgress
                      ? `正在批量立项 (${batchProgress.current}/${batchProgress.total})...`
                      : pendingCandidateProjects.length === 0
                        ? '全部项目已创建'
                        : '一键批准所有项目'}
                  </span>
                </Button>
              </div>

              {isBatchApproving && batchProgress ? (
                <div
                  role="status"
                  className="flex items-center gap-2 rounded-lg border border-slate-ink/25 bg-slate-ink-soft px-3 py-2 font-sans text-xs text-slate-ink"
                >
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 animate-pulse rounded-full bg-slate-ink"
                  />
                  <span>
                    正在生成规划并创建第 {batchProgress.current}/{batchProgress.total} 个项目：
                    {batchProgress.title}
                  </span>
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {candidateProjects.map((project, index) => {
                  const projectKey = getIdeaCandidateKey(project, index);
                  const projectLabel = project.title || project.goal || `候选项目 ${index + 1}`;
                  const isCreated = createdProjectKeySet.has(projectKey);

                  return (
                    <article
                      key={projectKey}
                      className="flex flex-col justify-between gap-3 rounded-xl border border-rule bg-paper p-4 transition-colors hover:border-ink/40"
                    >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h4 className="font-sans text-sm font-semibold text-ink">
                              {projectLabel}
                            </h4>
                            <StatusBadge tone="neutral">
                              {PROJECT_TYPE_LABELS[project.projectType] || '个人'}
                            </StatusBadge>
                            <StatusBadge
                              tone={
                                project.priority === 'urgent' || project.priority === 'high'
                                  ? 'ochre'
                                  : 'neutral'
                              }
                            >
                              {PRIORITY_LABELS[project.priority] || '中优先'}
                            </StatusBadge>
                            {isCreated ? <StatusBadge tone="moss">已创建</StatusBadge> : null}
                          </div>
                          <button
                            type="button"
                            onClick={() => handleDeleteCandidateProject(project, index)}
                            disabled={isBatchApproving}
                            aria-label={`删除候选项目 ${projectLabel}`}
                            title="从待创建列表中删除"
                            className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs text-ink-muted transition-colors hover:bg-seal-soft hover:text-seal disabled:opacity-40"
                          >
                            <FiTrash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>删除</span>
                          </button>
                        </div>
                        {project.goal && project.goal !== project.title ? (
                          <p className="text-xs leading-5 text-ink-body">{project.goal}</p>
                        ) : null}
                        {project.description ? (
                          <p className="text-xs leading-5 text-ink-muted">{project.description}</p>
                        ) : null}
                        {project.rationale ? (
                          <p className="rounded-md bg-paper-muted/70 px-2.5 py-1.5 text-xs leading-5 text-ink-body">
                            理由：{project.rationale}
                          </p>
                        ) : null}
                      </div>

                      <div className="space-y-2.5 border-t border-rule pt-3">
                        <div className="flex items-center justify-between font-mono text-[11px] tabular-nums text-ink-muted">
                          <span>建议周期：约 {project.suggestedDays || 14} 天</span>
                          <span>每日投入：{project.availableHoursPerDay || 1.5} 小时</span>
                        </div>
                        <div className="flex flex-col gap-1.5 sm:flex-row">
                          {isCreated ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled
                              className="min-h-[40px] flex-1 justify-center gap-1.5 rounded-lg border border-moss/30 bg-moss-soft text-moss"
                            >
                              <FiCheck className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>已创建项目</span>
                            </Button>
                          ) : (
                            <>
                              <Button
                                type="button"
                                variant="primary"
                                size="sm"
                                disabled={isApproving || isBatchApproving}
                                onClick={() => handleApproveProject(project)}
                                className="min-h-[40px] flex-1 justify-center gap-1.5 rounded-lg border-seal bg-seal text-paper hover:bg-seal/90"
                              >
                                <span>
                                  {isApproving ? '正在生成计划...' : '批准立项并生成计划'}
                                </span>
                                <FiArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={isApproving || isBatchApproving}
                                onClick={() => handlePickProject(project)}
                                className="min-h-[40px] shrink-0 justify-center rounded-lg border border-rule text-xs text-ink-body"
                              >
                                <span>先调到表单微调</span>
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          ) : null}

          {looseTodos.length > 0 ? (
            <div className="space-y-3">
              <h3 className="font-display text-sm font-semibold text-ink">
                零散待办（{looseTodos.length}）
              </h3>
              <ul className="divide-y divide-rule rounded-xl border border-rule bg-paper">
                {looseTodos.map((todo, index) => {
                  const todoKey = getIdeaTodoKey(todo, index);
                  const isAdded = scheduledTodoKeySet.has(todoKey);
                  const isAdding = Boolean(addingTodoIds[todoKey]);

                  return (
                    <li
                      key={todoKey}
                      className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-ink">{todo.title}</span>
                          <span className="rounded-full border border-rule bg-paper-muted px-2 py-0.5 font-mono text-[11px] tabular-nums text-ink-muted">
                            约 {todo.estimatedMinutes || 30} 分钟
                          </span>
                          {todo.suggestedPeriod ? (
                            <span className="rounded-full border border-rule bg-paper-muted px-2 py-0.5 text-[11px] text-ink-muted">
                              建议{todo.suggestedPeriod}
                            </span>
                          ) : null}
                        </div>
                        {todo.description ? (
                          <p className="text-xs leading-5 text-ink-muted">{todo.description}</p>
                        ) : null}
                      </div>

                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant={isAdded ? 'ghost' : 'secondary'}
                          size="sm"
                          disabled={isAdded || isAdding}
                          onClick={() => handleAddTodoToToday(todo, index)}
                          className={`min-h-[38px] flex-1 shrink-0 gap-1.5 rounded-lg sm:flex-none ${
                            isAdded ? 'border border-moss/30 bg-moss-soft text-moss' : ''
                          }`}
                        >
                          {isAdded ? (
                            <>
                              <FiCheck className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>已加入今日日程</span>
                            </>
                          ) : (
                            <>
                              <FiCalendar className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{isAdding ? '加入中...' : '加入今日日程'}</span>
                            </>
                          )}
                        </Button>
                        <button
                          type="button"
                          onClick={() => handleDeleteLooseTodo(todo, index)}
                          aria-label={`删除零散待办 ${todo.title}`}
                          title="从待办列表中删除"
                          className="inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-lg border border-rule text-ink-muted transition-colors hover:border-seal/40 hover:bg-seal-soft hover:text-seal"
                        >
                          <FiTrash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
