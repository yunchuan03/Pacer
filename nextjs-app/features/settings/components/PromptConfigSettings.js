'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { FiRotateCcw, FiSave } from 'react-icons/fi';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { InlineNotice } from '@/components/ui/InlineNotice';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { PanelList, PanelNavButton, PanelSection } from '@/components/layout/PanelSection';
import usePromptConfig from '../hooks/usePromptConfig';

const PromptConfigSettings = () => {
  const { configs, sceneOptions, isLoading, isSaving, error, updateScenePrompt, resetScenePrompt } =
    usePromptConfig();
  const [activeScene, setActiveScene] = useState('plan_generate');
  const [drafts, setDrafts] = useState({});
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    setDrafts(configs);
  }, [configs]);

  useEffect(() => {
    if (!sceneOptions.length) {
      return;
    }
    if (!sceneOptions.some((scene) => scene.key === activeScene)) {
      setActiveScene(sceneOptions[0].key);
    }
  }, [sceneOptions, activeScene]);

  const activeSceneMeta = useMemo(
    () => sceneOptions.find((scene) => scene.key === activeScene) || sceneOptions[0],
    [activeScene, sceneOptions]
  );

  const activeDraft = drafts[activeScene] || configs[activeScene];
  const activeConfig = configs[activeScene];

  const isDirty =
    (activeDraft?.name || '') !== (activeConfig?.name || '') ||
    (activeDraft?.personality_prompt || '') !== (activeConfig?.personality_prompt || '') ||
    (activeDraft?.preference_prompt || '') !== (activeConfig?.preference_prompt || '') ||
    (activeDraft?.description || '') !== (activeConfig?.description || '');

  const handleChange = (field, value) => {
    setDrafts((prev) => ({
      ...prev,
      [activeScene]: {
        ...(prev[activeScene] || configs[activeScene]),
        [field]: value,
      },
    }));
  };

  const handleSave = async () => {
    setFeedback(null);
    try {
      await updateScenePrompt(activeScene, {
        name: activeDraft?.name || activeSceneMeta?.label || activeScene,
        personality_prompt: (activeDraft?.personality_prompt || '').trim(),
        preference_prompt: (activeDraft?.preference_prompt || '').trim(),
        description: activeDraft?.description || '',
      });
      setFeedback({ tone: 'success', message: '项目助手设定已保存。' });
    } catch (saveError) {
      setFeedback({ tone: 'error', message: saveError.message || '保存失败。' });
    }
  };

  const handleReset = async () => {
    setFeedback(null);
    try {
      const nextConfigs = await resetScenePrompt(activeScene);
      setDrafts(nextConfigs);
      setFeedback({ tone: 'success', message: '已恢复系统默认助手设定。' });
    } catch (resetError) {
      setFeedback({ tone: 'error', message: resetError.message || '恢复默认失败。' });
    }
  };

  if (isLoading) {
    return (
      <div className="flex min-h-[200px] items-center justify-center">
        <LoadingSpinner label="加载助手设定..." />
      </div>
    );
  }

  return (
    <div className="max-w-5xl space-y-6 font-sans text-ink-body">
      {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}

      {feedback ? (
        <InlineNotice tone={feedback.tone} onDismiss={() => setFeedback(null)}>
          {feedback.message}
        </InlineNotice>
      ) : null}

      <div className="grid gap-8 lg:grid-cols-[14rem_minmax(0,1fr)]">
        <PanelSection title="场景">
          <PanelList>
            {sceneOptions.map((scene) => (
              <PanelNavButton
                key={scene.key}
                active={scene.key === activeScene}
                onClick={() => setActiveScene(scene.key)}
              >
                {scene.label}
              </PanelNavButton>
            ))}
          </PanelList>
        </PanelSection>

        <section className="space-y-6 border-t border-rule pt-4 lg:border-t-0 lg:border-l lg:pl-8 lg:pt-0">
          <div className="flex flex-col gap-3 border-b border-rule pb-4 md:flex-row md:items-start md:justify-between">
            <div className="space-y-1">
              <h2 className="font-display text-lg font-semibold tracking-tight text-ink">
                {activeSceneMeta?.label || activeScene}
              </h2>
              <p className="text-sm leading-6 text-ink-body">
                {activeDraft?.description || '留空时将自动使用系统默认设定。'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleReset}
                disabled={isSaving}
              >
                <FiRotateCcw className="h-3.5 w-3.5" />
                <span>恢复默认</span>
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={handleSave}
                disabled={isSaving || !isDirty}
              >
                <FiSave className="h-3.5 w-3.5" />
                <span>{isSaving ? '保存中...' : '保存'}</span>
              </Button>
            </div>
          </div>

          <InlineNotice tone="info" title="输出规则已锁定">
            返回结构、字段格式与系统约束由后端固定维护，这里只允许调整项目助手的性格设定与偏好设定。
          </InlineNotice>

          <div className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="prompt-assistant-name">助手名称</Label>
              <Input
                id="prompt-assistant-name"
                variant="boxed"
                value={activeDraft?.name || ''}
                onChange={(event) => handleChange('name', event.target.value)}
                placeholder="例如：执行教练 / 学习搭子"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="prompt-description">配置说明</Label>
              <Input
                id="prompt-description"
                variant="boxed"
                value={activeDraft?.description || ''}
                onChange={(event) => handleChange('description', event.target.value)}
                placeholder="可选，用于自己备注这组设定的用途"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="prompt-personality">性格设定</Label>
              <Textarea
                id="prompt-personality"
                variant="boxed"
                rows={4}
                value={activeDraft?.personality_prompt || ''}
                onChange={(event) => handleChange('personality_prompt', event.target.value)}
                placeholder="留空则使用系统默认性格设定。"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="prompt-preference">偏好设定</Label>
              <Textarea
                id="prompt-preference"
                variant="boxed"
                rows={4}
                value={activeDraft?.preference_prompt || ''}
                onChange={(event) => handleChange('preference_prompt', event.target.value)}
                placeholder="留空则使用系统默认偏好设定。"
              />
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};

export default PromptConfigSettings;
