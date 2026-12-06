import { Suspense } from 'react';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import SchedulePlanning from '@/features/schedule-planning/SchedulePlanning';

/**
 * @description 日程规划页面
 * @returns {JSX.Element}
 */
export default function SchedulePage() {
  return (
    <Suspense fallback={<LoadingSpinner label="正在加载日程..." className="min-h-[240px]" />}>
      <SchedulePlanning />
    </Suspense>
  );
}
