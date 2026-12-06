'use client';

import { useState } from 'react';
import { FiChevronDown, FiChevronRight } from 'react-icons/fi';
import GlobalNav from '@/components/layout/GlobalNav';
import { PanelList, PanelNavButton, PanelSection } from '@/components/layout/PanelSection';

const PRIMARY_NAV_ITEMS = [
  { key: '概览', label: '项目概览' },
  { key: '任务', label: '任务列表' },
];

const SECONDARY_NAV_ITEMS = [
  { key: '文件', label: '相关文档' },
  { key: '讨论', label: '讨论区' },
  { key: '分析', label: '数据分析' },
  { key: '设置', label: '项目设置' },
];

export default function ProjectDetailSidebar({ activeView, onNavigate }) {
  const isSecondaryActive = SECONDARY_NAV_ITEMS.some((item) => item.key === activeView);
  const [showSecondary, setShowSecondary] = useState(isSecondaryActive);

  return (
    <div className="space-y-8">
      <PanelSection title="导航">
        <GlobalNav />
      </PanelSection>

      <PanelSection title="项目视图">
        <PanelList>
          {PRIMARY_NAV_ITEMS.map((item) => (
            <PanelNavButton
              key={item.key}
              active={activeView === item.key}
              onClick={() => onNavigate?.(item.key)}
            >
              {item.label}
            </PanelNavButton>
          ))}
        </PanelList>
      </PanelSection>

      <div className="space-y-2 border-t border-rule pt-4">
        <button
          type="button"
          onClick={() => setShowSecondary((prev) => !prev)}
          aria-expanded={showSecondary}
          className="flex w-full items-center justify-between py-1 text-left font-sans text-xs tracking-[0.12em] text-ink-muted transition-colors hover:text-ink"
        >
          <span>扩展视图</span>
          {showSecondary ? <FiChevronDown className="h-3.5 w-3.5" /> : <FiChevronRight className="h-3.5 w-3.5" />}
        </button>

        {showSecondary ? (
          <PanelList>
            {SECONDARY_NAV_ITEMS.map((item) => (
              <PanelNavButton
                key={item.key}
                active={activeView === item.key}
                onClick={() => onNavigate?.(item.key)}
                className="py-2 text-xs text-ink-muted"
              >
                {item.label}
              </PanelNavButton>
            ))}
          </PanelList>
        ) : null}
      </div>
    </div>
  );
}
