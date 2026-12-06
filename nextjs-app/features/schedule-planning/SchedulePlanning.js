'use client';

import React, { useEffect } from 'react';
import { useLayout } from '@/context/LayoutContext';
import ScheduleForm from './components/ScheduleForm';
import TaskLibraryPane from './components/TaskLibraryPane';

/**
 * @description 日程规划功能的主组件
 * @returns {JSX.Element}
 */
export default function SchedulePlanning() {
  const { setRightSidebarContent } = useLayout();

  useEffect(() => {
    setRightSidebarContent({ component: TaskLibraryPane });

    return () => {
      setRightSidebarContent(null);
    };
  }, [setRightSidebarContent]);

  return (
    <div className="h-full">
      <ScheduleForm />
    </div>
  );
}
