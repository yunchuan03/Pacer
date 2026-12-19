'use client';

import dynamic from 'next/dynamic';

import { PanelSection } from '@/components/layout/PanelSection';
import LoadingSpinner from '@/components/ui/LoadingSpinner';

const TaskLibrary = dynamic(() => import('./TaskLibrary'), {
  loading: () => (
    <PanelSection title="任务库">
      <LoadingSpinner size="sm" label="加载任务库中..." className="py-8" />
    </PanelSection>
  ),
});

export default function TaskLibraryPane({ onReturn }) {
  return <TaskLibrary onReturn={onReturn} />;
}
