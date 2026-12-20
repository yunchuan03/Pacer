import { Suspense } from 'react';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import MobileTodayView from '@/features/mobile/views/MobileTodayView';

export default function MobileTodayPage() {
  return (
    <Suspense fallback={<LoadingSpinner label="正在加载今日安排..." className="min-h-[200px]" />}>
      <MobileTodayView />
    </Suspense>
  );
}
