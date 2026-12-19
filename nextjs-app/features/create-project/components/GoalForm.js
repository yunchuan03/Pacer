'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { addDays, format } from 'date-fns';
import { FaMinus, FaPlus } from 'react-icons/fa';
import { PROJECT_TYPES, PRIORITY_LEVELS, VALIDATION } from '@/constants/index';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { InlineNotice } from '@/components/ui/InlineNotice';
import AIAssistTrigger from '@/components/ai/AIAssistTrigger';
import { usePiAgent } from '@/hooks/usePiAgent';
import {
  MAX_ADDITIONAL_CONTEXT_CHARS,
  createInitialPlanClarifierState,
  compilePlanBriefToRequestFields,
} from '@/lib/pi-kernel/clientHelpers';
import { getCurrentUserId } from '@/services/userSession';
import { aiDraftKeys, readAiJson } from '@/utils/aiDraftStore';
import usePersistedState from '@/hooks/usePersistedState';
import PlanRequirementChat from './PlanRequirementChat';

const MAX_REASONABLE_PLAN_DAYS = 120;

function estimateDays(goal, hoursPerDay, hours) {
  const workload = hours ?? goal.replace(/(?:每[日天]|一天)\s*\d+(?:\.\d+)?\s*(?:小时|h)/gi, '')
    .match(/(\d+(?:\.\d+)?)\s*(?:小时|h\b)/i)?.[1];
  if (Number(workload) > 0 && hoursPerDay > 0) return Math.ceil(Number(workload) / hoursPerDay);
  const duration = goal.match(/(\d+)\s*(天|周|星期)/);
  return duration && hours == null ? Number(duration[1]) * (duration[2] === '天' ? 1 : 7) : 0;
}

const PRIORITY_OPTIONS = [
  { value: PRIORITY_LEVELS.LOW, label: '低' },
  { value: PRIORITY_LEVELS.MEDIUM, label: '中' },
  { value: PRIORITY_LEVELS.HIGH, label: '高' },
  { value: PRIORITY_LEVELS.URGENT, label: '紧急' },
];

const PROJECT_TYPE_OPTIONS = [
  { value: PROJECT_TYPES.LEARNING, label: '学习' },
  { value: PROJECT_TYPES.RESEARCH, label: '研究' },
  { value: PROJECT_TYPES.WORK, label: '工作' },
  { value: PROJECT_TYPES.PERSONAL, label: '个人' },
];

const HOURS_STEP = 0.25;

const formatHours = (hoursValue) => {
  const totalMinutes = Math.round(Number(hoursValue || 0) * 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours === 0) {
    return `${minutes} 分钟`;
  }

  if (minutes === 0) {
    return `${hours} 小时`;
  }

  return `${hours} 小时 ${minutes} 分钟`;
};

const clampHours = (value) =>
  Math.min(VALIDATION.MAX_HOURS_PER_DAY, Math.max(VALIDATION.MIN_HOURS_PER_DAY, value));

const getDayDiff = (dateValue) => {
  if (!dateValue) {
    return null;
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const targetDate = new Date(dateValue);
  targetDate.setHours(0, 0, 0, 0);
  const milliseconds = targetDate.getTime() - today.getTime();
  return Math.ceil(milliseconds / (1000 * 60 * 60 * 24));
};

const mergeAdditionalContexts = (draftContext, clarifiedContext) => {
  const parts = [];
  const trimmedDraft = typeof draftContext === 'string' ? draftContext.trim() : '';
  const trimmedClarified = typeof clarifiedContext === 'string' ? clarifiedContext.trim() : '';

  if (trimmedDraft) {
    parts.push(`【灵感梳理背景】\n${trimmedDraft}`);
  }
  if (trimmedClarified) {
    parts.push(trimmedClarified);
  }
  if (parts.length === 0) {
    return null;
  }
  const combined = parts.join('\n\n');
  if (combined.length <= MAX_ADDITIONAL_CONTEXT_CHARS) {
    return combined;
  }
  return `${combined.slice(0, MAX_ADDITIONAL_CONTEXT_CHARS - 1).trimEnd()}…`;
};

const ChoiceGrid = ({ label, options, value, onChange, name }) => (
  <div className="space-y-2">
    <Label>{label}</Label>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {options.map((option) => {
        const active = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange({ target: { name, value: option.value } })}
            className={`rounded-lg border px-3 py-2 text-center text-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink ${
              active
                ? 'border-ink bg-paper-muted font-semibold text-ink'
                : 'border-rule bg-paper text-ink-body hover:bg-paper-muted/60 hover:text-ink'
            }`}
          >
            <span className="block">{option.label}</span>
          </button>
        );
      })}
    </div>
  </div>
);

export default function GoalForm({ generatePlan, loading, draft = null, onClearDraft = null }) {
  const currentUserId = useMemo(() => getCurrentUserId(), []);
  const initialProfileState = useMemo(() => createInitialPlanClarifierState(), []);

  // 这块表单是「AI 立项」流程的一部分，跨页面导航（例如中途去看日程）也要能续填
  const {
    value: planForm,
    setValue: setFormData,
    clear: clearPlanForm,
  } = usePersistedState(aiDraftKeys.createPlanForm(currentUserId), {
    goal: '',
    endDate: '',
    priority: 'medium',
    projectType: PROJECT_TYPES.LEARNING,
    availableHoursPerDay: 2.0,
    draftContext: '',
    draftTitle: '',
    appliedDraftKey: null,
  });

  const formData = planForm;
  const draftContext = planForm.draftContext || '';
  const draftTitle = planForm.draftTitle || '';
  const setDraftContext = useCallback(
    (next) =>
      setFormData((prev) => ({
        ...prev,
        draftContext: typeof next === 'function' ? next(prev.draftContext || '') : next,
      })),
    [setFormData]
  );
  const setDraftTitle = useCallback(
    (next) =>
      setFormData((prev) => ({
        ...prev,
        draftTitle: typeof next === 'function' ? next(prev.draftTitle || '') : next,
      })),
    [setFormData]
  );
  const [chatValidationHint, setChatValidationHint] = useState(null);
  const [manualApproved, setManualApproved] = useState(false);
  const [workload, setWorkload] = useState(null);
  const [undecided, setUndecided] = useState(false);

  const {
    messages,
    profileState,
    isStreaming,
    activeTool,
    error,
    retryPrompt,
    failedPrompt,
    sendMessage,
    abort,
    resetSession,
  } = usePiAgent({
    profileId: 'plan-clarifier',
    userId: currentUserId,
    initialProfileState,
    persistConversation: true,
  });

  const lastAppliedDraftKeyRef = useRef(null);
  const resetSessionRef = useRef(resetSession);
  resetSessionRef.current = resetSession;

  useEffect(() => {
    if (!draft) {
      lastAppliedDraftKeyRef.current = null;
      return;
    }
    const draftKey = draft.id || `${draft.goal || ''}|${draft.endDate || ''}`;
    if (lastAppliedDraftKeyRef.current === draftKey) {
      return;
    }
    lastAppliedDraftKeyRef.current = draftKey;

    // 跨页面导航回来时（如中途去了日程页），草稿会被重新传入。
    // 若它已被应用过，说明表单和需求对话都已存在，直接跳过：
    // 否则会重复应用，并且 resetSession() 会把刚恢复的对话清掉。
    const storedAppliedKey = readAiJson(aiDraftKeys.createPlanForm(currentUserId))?.appliedDraftKey;
    if (storedAppliedKey === draftKey) {
      return;
    }

    setFormData((prev) => ({
      ...prev,
      goal: draft.goal || '',
      endDate: draft.endDate || '',
      priority: draft.priority || 'medium',
      projectType: draft.projectType || PROJECT_TYPES.LEARNING,
      availableHoursPerDay: draft.availableHoursPerDay ?? 2.0,
      draftContext: draft.additionalContext || '',
      draftTitle: draft.title || '',
      appliedDraftKey: draftKey,
    }));
    setChatValidationHint(null);
    setManualApproved(false);
    resetSessionRef.current?.();
  }, [currentUserId, draft, setFormData]);

  const minDate = format(addDays(new Date(), 1), 'yyyy-MM-dd');
  const days = estimateDays(formData.goal, formData.availableHoursPerDay, workload);
  const suggestion = days > 0 && days <= 3650 ? addDays(new Date(), days) : null;
  const hoursDisplay = useMemo(
    () => formatHours(formData.availableHoursPerDay),
    [formData.availableHoursPerDay]
  );
  const planDays = useMemo(() => getDayDiff(formData.endDate), [formData.endDate]);
  const showLongHorizonNotice = planDays !== null && planDays > MAX_REASONABLE_PLAN_DAYS;

  const hasRequiredFields = Boolean(formData.goal.trim() && formData.endDate);
  const canStartChat = Boolean(formData.goal.trim());
  const safeProfileState = profileState || initialProfileState;
  const safeMessages = useMemo(() => (Array.isArray(messages) ? messages : []), [messages]);
  const hasAssistantReply = useMemo(
    () =>
      safeMessages.some(
        (msg, index) =>
          msg?.role === 'assistant' &&
          `${msg?.content || ''}`.trim().length > 0 &&
          !(isStreaming && index === safeMessages.length - 1)
      ),
    [safeMessages, isStreaming]
  );
  const isReadyForApproval = Boolean(safeProfileState?.readyForApproval);
  const isClarifiedApproved = isReadyForApproval || (hasAssistantReply && manualApproved);
  // 解锁前置锁定：填好目标与完成日期即可直接生成，需求澄清对话作为可选增强
  const canSubmitPlan = !loading && !isStreaming && hasRequiredFields;

  const buildClarifierContext = () => ({
    goal: formData.goal.trim(),
    endDate: formData.endDate,
    priority: formData.priority,
    projectType: formData.projectType,
    availableHoursPerDay: parseFloat(formData.availableHoursPerDay),
  });

  const handleChange = (e) => {
    const { name, value } = e.target;
    if (name === 'goal' || name === 'endDate') setUndecided(false);
    setFormData((prev) => {
      const next = { ...prev, [name]: value };
      if (next.goal.trim()) {
        setChatValidationHint(null);
      }
      return next;
    });
  };

  const handleHoursChange = (nextHours) => {
    const normalizedHours = Number(
      clampHours(Math.round(nextHours / HOURS_STEP) * HOURS_STEP).toFixed(2)
    );
    setFormData((prev) => ({
      ...prev,
      availableHoursPerDay: normalizedHours,
    }));
  };

  const handleStartChat = () => {
    if (!canStartChat) {
      setChatValidationHint('写下目标就可以开始需求对话。');
      return false;
    }
    setChatValidationHint(null);
    sendMessage('请先了解我的当前情况和目标约束，开始第一轮需求澄清提问。', buildClarifierContext());
    return true;
  };

  const handleSendMessage = (messageText) => {
    if (!canStartChat) {
      setChatValidationHint('写下目标就可以开始需求对话。');
      return false;
    }
    const trimmed = `${messageText || ''}`.trim();
    if (!trimmed) {
      return false;
    }
    setChatValidationHint(null);
    sendMessage(trimmed, buildClarifierContext());
    return true;
  };

  const handleResetChat = () => {
    setManualApproved(false);
    setChatValidationHint(null);
    resetSession();
  };

  const handleDismissDraft = () => {
    setDraftContext('');
    setDraftTitle('');
    onClearDraft?.();
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!hasRequiredFields) {
      setChatValidationHint('请先填写「目标」和「目标完成日期」，再生成计划。');
      return;
    }
    if (loading || isStreaming) {
      return;
    }

    const compiledFields = compilePlanBriefToRequestFields(safeProfileState, safeMessages);
    const mergedContext = mergeAdditionalContexts(draftContext, compiledFields?.additional_context);
    const planRequest = {
      user_id: currentUserId,
      goal: formData.goal.trim(),
      end_date: formData.endDate,
      priority: formData.priority,
      project_type: formData.projectType,
      available_hours_per_day: parseFloat(formData.availableHoursPerDay),
      additional_context: mergedContext,
      current_level: compiledFields?.current_level ?? null,
      preferred_learning_style: compiledFields?.preferred_learning_style ?? null,
    };
    if (draft?.creationKey) {
      generatePlan(planRequest, {
        candidateKey: draft.candidateKey,
        creationKey: draft.creationKey,
        title: draft.title,
      });
    } else {
      generatePlan(planRequest);
    }
  };

  const submitLabel = loading
    ? '正在生成计划...'
    : isClarifiedApproved
      ? '批准计划并生成'
      : '直接生成计划';

  return (
    <form onSubmit={handleSubmit} className="w-full min-w-0 space-y-6">
      {draftTitle || draftContext ? (
        <InlineNotice
          tone="success"
          title={draftTitle ? `已从「AI 灵感梳理」填入：${draftTitle}` : '已从「AI 灵感梳理」填入候选项目'}
          onDismiss={handleDismissDraft}
          className="text-xs leading-5"
        >
          {draftContext
            ? `${draftContext}（可直接点击下方生成计划，或通过可选对话继续细化。）`
            : '可直接点击下方生成计划，或通过可选对话继续细化。'}
        </InlineNotice>
      ) : null}

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="goal" className="mb-0">
            目标
          </Label>
          <AIAssistTrigger
            scene="goal_framing"
            size="xs"
            buttonLabel="AI 帮我想"
            dialogTitle="AI 帮我打磨项目目标"
            dialogDescription="把模糊的想法变成具体、可落地的一句话目标与背景说明。"
            fieldLabel="项目目标"
            currentValue={formData.goal}
            secondaryValue={draftContext || undefined}
            secondaryLabel="补充背景"
            context={{
              项目类型: formData.projectType,
              每日投入小时: formData.availableHoursPerDay,
              目标完成日期: formData.endDate || '未定',
            }}
            onApply={(suggestion) => {
              setFormData((prev) => ({ ...prev, goal: suggestion.value }));
              if (suggestion.secondary_value) {
                setDraftContext(suggestion.secondary_value);
              }
            }}
          />
        </div>
        <Input
          id="goal"
          name="goal"
          type="text"
          variant="underline"
          value={formData.goal}
          onChange={handleChange}
          className="border-ink/40 pb-2.5 text-base md:text-lg"
          placeholder="例如：在 8 周内完成一个可上线的个人项目"
          required
        />
      </div>

      <div className="grid grid-cols-1 gap-5 border-t border-rule pt-5 xl:grid-cols-[minmax(0,0.78fr),minmax(0,1.22fr)]">
        <div className="space-y-2">
          <Label htmlFor="endDate">目标完成日期</Label>
          <Input
            id="endDate"
            name="endDate"
            type="date"
            variant="boxed"
            min={minDate}
            value={formData.endDate}
            onChange={handleChange}
            className="font-mono tabular-nums"
          />
          {canStartChat && !formData.endDate && (
            <div className="space-y-1 text-sm text-ink-muted">
              <p>可以先聊，生成计划前再定日期。</p>
              {workload !== null && !undecided && (
                <Input type="number" min="0.25" step="any" aria-label="预计总工时" placeholder="预计总工时（小时）"
                  value={workload} onChange={(e) => setWorkload(e.target.value)} />
              )}
              <div className="flex flex-wrap gap-1">
                {suggestion && !undecided ? (
                  <Button type="button" variant="secondary" className="min-h-11" onClick={() =>
                    handleChange({ target: { name: 'endDate', value: format(suggestion, 'yyyy-MM-dd') } })}>
                    采用建议 · {format(suggestion, 'M月d日')}（约 {days} 天）
                  </Button>
                ) : workload === null || undecided ? (
                  <Button type="button" variant="ghost" className="min-h-11" onClick={() => {
                    setUndecided(false);
                    if (!suggestion) setWorkload('');
                  }}>估算日期</Button>
                ) : null}
                {!undecided && <Button type="button" variant="ghost" className="min-h-11" onClick={() => {
                  setUndecided(true);
                  document.getElementById('planRequirementInput')?.focus();
                }}>暂不确定</Button>}
              </div>
            </div>
          )}
          {showLongHorizonNotice ? (
            <InlineNotice tone="warning" className="mt-2 text-xs leading-5">
              当前目标跨度约为 <span className="font-sans font-medium tabular-nums">{planDays}</span>{' '}
              天，已经偏长。系统会优先只规划前两个月的阶段任务，建议先完成这一阶段，再继续生成后续计划。
            </InlineNotice>
          ) : null}
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="availableHoursPerDay" className="mb-0">
              每天投入时间
            </Label>
            <p className="font-sans text-xs font-medium tabular-nums text-ink">{hoursDisplay}</p>
          </div>
          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => handleHoursChange(Number(formData.availableHoursPerDay) - HOURS_STEP)}
              aria-label="减少每天投入时间"
              className="shrink-0 border border-rule"
            >
              <FaMinus className="text-[10px]" aria-hidden="true" />
            </Button>

            <input
              id="availableHoursPerDay"
              name="availableHoursPerDay"
              type="range"
              min={VALIDATION.MIN_HOURS_PER_DAY}
              max={VALIDATION.MAX_HOURS_PER_DAY}
              step={HOURS_STEP}
              value={formData.availableHoursPerDay}
              onChange={(event) => handleHoursChange(Number(event.target.value))}
              className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-rule accent-ink"
            />

            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => handleHoursChange(Number(formData.availableHoursPerDay) + HOURS_STEP)}
              aria-label="增加每天投入时间"
              className="shrink-0 border border-rule"
            >
              <FaPlus className="text-[10px]" aria-hidden="true" />
            </Button>
          </div>
          <div className="flex items-center justify-end text-xs text-ink-muted">
            <span className="shrink-0 rounded-full border border-rule bg-paper-muted px-2.5 py-0.5 font-sans text-[11px] tabular-nums text-ink">
              约 {Math.max(1, Math.round(Number(formData.availableHoursPerDay) / 1.5))} 个专注块
            </span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 border-t border-rule pt-5 lg:grid-cols-2">
        <ChoiceGrid
          label="优先级"
          name="priority"
          options={PRIORITY_OPTIONS}
          value={formData.priority}
          onChange={handleChange}
        />
        <ChoiceGrid
          label="项目类型"
          name="projectType"
          options={PROJECT_TYPE_OPTIONS}
          value={formData.projectType}
          onChange={handleChange}
        />
      </div>

      <PlanRequirementChat
        messages={safeMessages}
        profileState={safeProfileState}
        isStreaming={isStreaming}
        activeTool={activeTool}
        error={error}
        retryPrompt={retryPrompt}
        failedPrompt={failedPrompt}
        canStartChat={canStartChat}
        validationHint={chatValidationHint}
        hasAssistantReply={hasAssistantReply}
        manualApproved={manualApproved}
        draftStorageKey={aiDraftKeys.planClarifierDraft(currentUserId)}
        onToggleManualApproved={setManualApproved}
        onStartChat={handleStartChat}
        onSendMessage={handleSendMessage}
        onAbort={abort}
        onReset={handleResetChat}
      />

      <div className="flex justify-end border-t border-rule pt-5">
        <Button
          type="submit"
          variant="primary"
          disabled={!canSubmitPlan}
          className="border-seal bg-seal text-paper hover:bg-seal/90"
        >
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
