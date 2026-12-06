'use client';

import { PanelSection } from '@/components/layout/PanelSection';

const VIEW_CONTENT = {
  habits: {
    title: '习惯列表',
  },
  preferences: {
    title: '偏好保存',
  },
  persona: {
    title: '长期记忆说明',
  },
  'ai-config': {
    title: '当前配置',
  },
  'prompt-config': {
    title: '助手场景',
  },
};

export default function SettingsContextPanel({ activeView, extra = null }) {
  const content = VIEW_CONTENT[activeView] || VIEW_CONTENT.habits;

  return (
    <PanelSection title={content.title}>
      {extra}
    </PanelSection>
  );
}
