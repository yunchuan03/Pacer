'use client';

import GlobalNav from '@/components/layout/GlobalNav';
import { PanelList, PanelNavButton, PanelSection } from '@/components/layout/PanelSection';

const SettingsSidebar = ({ activeView, setActiveView }) => {
  const navItems = [
    { key: 'habits', label: '习惯管理' },
    { key: 'preferences', label: '用户偏好设置' },
    { key: 'persona', label: 'AI 长期画像' },
    { key: 'ai-config', label: 'AI 模型配置' },
    { key: 'prompt-config', label: '项目助手设定' },
  ];

  return (
    <div className="space-y-8">
      <PanelSection title="导航">
        <GlobalNav />
      </PanelSection>

      <PanelSection title="设置">
        <PanelList>
          {navItems.map((item) => (
            <PanelNavButton
              key={item.key}
              active={activeView === item.key}
              onClick={() => setActiveView(item.key)}
            >
              {item.label}
            </PanelNavButton>
          ))}
        </PanelList>
      </PanelSection>
    </div>
  );
};

export default SettingsSidebar;
