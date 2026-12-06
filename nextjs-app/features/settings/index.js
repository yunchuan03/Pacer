'use client';

import React, { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { useLayout } from '@/context/LayoutContext';
import SettingsSidebar from './components/SettingsSidebar';
import { useHabitManager } from './hooks/useHabitManager';
import WorkspaceHeader from '@/components/layout/WorkspaceHeader';
import AIAssistTrigger from '@/components/ai/AIAssistTrigger';
import SettingsRightSidebar from './components/SettingsRightSidebar';

const SettingsPanelSkeleton = () => (
  <div className="rounded-sm border border-rule bg-paper px-6 py-8">
    <div className="space-y-4">
      <div className="h-5 w-32 animate-pulse bg-paper-muted" />
      <div className="h-10 w-full animate-pulse bg-paper-muted" />
      <div className="h-10 w-full animate-pulse bg-paper-muted" />
      <div className="h-28 w-full animate-pulse bg-paper-muted" />
    </div>
  </div>
);

const HabitSettings = dynamic(() => import('./components/HabitSettings'), {
  loading: () => <SettingsPanelSkeleton />,
});

const UserPreferencesSettings = dynamic(() => import('./components/UserPreferencesSettings'), {
  loading: () => <SettingsPanelSkeleton />,
});

const UserPersonaSettings = dynamic(() => import('./components/UserPersonaSettings'), {
  loading: () => <SettingsPanelSkeleton />,
});

const AIConfigSettings = dynamic(() => import('./components/AIConfigSettings'), {
  loading: () => <SettingsPanelSkeleton />,
});

const PromptConfigSettings = dynamic(() => import('./components/PromptConfigSettings'), {
  loading: () => <SettingsPanelSkeleton />,
});

const VIEW_META = {
  habits: {
    title: '习惯管理',
  },
  preferences: {
    title: '用户偏好设置',
  },
  persona: {
    title: 'AI 长期画像',
  },
  'ai-config': {
    title: 'AI 模型配置',
  },
  'prompt-config': {
    title: '项目助手设定',
  },
};

const SettingsPage = () => {
  const [activeView, setActiveView] = useState('habits');
  const { setSidebarContent, setRightSidebarContent } = useLayout();
  const { habits, isLoading, error, addHabit, removeHabit, updateHabit } = useHabitManager();

  const MainContent = useMemo(() => {
    if (activeView === 'habits') {
      return <HabitSettings addHabit={addHabit} />;
    }
    if (activeView === 'preferences') {
      return <UserPreferencesSettings />;
    }
    if (activeView === 'persona') {
      return (
        <UserPersonaSettings
          renderAIAssistButton={({ currentPersona, onApplyRefined }) => (
            <AIAssistTrigger
              scene="persona_refine"
              size="sm"
              buttonLabel="AI 帮我整理"
              dialogTitle="AI 整理个人画像"
              fieldLabel="我的画像"
              currentValue={currentPersona?.custom_notes || ''}
              context={{
                已记住条数: (currentPersona?.memory_entries || []).length,
                已记住要点: (currentPersona?.memory_entries || [])
                  .slice(-8)
                  .map((item) => item.fact)
                  .join('；'),
              }}
              onApply={(suggestion) => {
                onApplyRefined({ custom_notes: suggestion.value });
              }}
            />
          )}
        />
      );
    }
    if (activeView === 'ai-config') {
      return <AIConfigSettings />;
    }
    if (activeView === 'prompt-config') {
      return <PromptConfigSettings />;
    }
    return null;
  }, [activeView, addHabit]);

  // 仅在 activeView 变化时更新左侧导航，避免 habits 加载完成时反复卸载重建两侧栏
  React.useEffect(() => {
    setSidebarContent({
      component: SettingsSidebar,
      props: {
        activeView,
        setActiveView,
      },
    });
  }, [activeView, setSidebarContent]);

  React.useEffect(() => {
    setRightSidebarContent({
      component: SettingsRightSidebar,
      props: {
        activeView,
        habits,
        removeHabit,
        updateHabit,
        isLoading,
        error,
      },
    });
  }, [activeView, setRightSidebarContent, habits, removeHabit, updateHabit, isLoading, error]);

  React.useEffect(() => {
    return () => {
      setSidebarContent(null);
      setRightSidebarContent(null);
    };
  }, [setSidebarContent, setRightSidebarContent]);

  return (
    <div className="h-full space-y-8">
      <WorkspaceHeader
        eyebrow="系统设置"
        title={VIEW_META[activeView].title}
        align="start"
      />
      {MainContent}
    </div>
  );
};

export default SettingsPage;
