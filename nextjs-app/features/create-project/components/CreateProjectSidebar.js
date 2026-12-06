'use client';

import { GlobalNav } from '@/components/layout/GlobalNav';
import { PanelSection } from '@/components/layout/PanelSection';

const PLANNING_STEPS = [
  { key: 'idea-triage', title: '灵感梳理' },
  { key: 'goal-clarify', title: '设定目标' },
  { key: 'review', title: '校对草稿' },
  { key: 'create', title: '确认立项' },
];

export default function CreateProjectSidebar() {
  return (
    <div className="space-y-8">
      <PanelSection title="导航">
        <GlobalNav />
      </PanelSection>

      <PanelSection title="流程">
        <ol className="space-y-2 text-sm text-ink-body">
          {PLANNING_STEPS.map((step, index) => (
            <li key={step.key} className="flex items-baseline gap-2.5 border-b border-rule pb-2 last:border-b-0 last:pb-0">
              <span className="font-mono text-xs tabular-nums text-ink-muted">
                0{index + 1}
              </span>
              <span className="font-medium text-ink">{step.title}</span>
            </li>
          ))}
        </ol>
      </PanelSection>
    </div>
  );
}
