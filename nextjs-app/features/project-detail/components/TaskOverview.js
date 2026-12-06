'use client';

import React from 'react';
import dynamic from 'next/dynamic';

const TaskProgressPieChart = dynamic(() => import('./TaskProgressPieChart'), {
  loading: () => (
    <div className="min-w-0 border-b border-rule py-4">
      <div className="h-[260px] animate-pulse bg-paper-muted" />
    </div>
  ),
});

const InvestmentStats = dynamic(() => import('./InvestmentStats'), {
  loading: () => (
    <div className="min-w-0 border-b border-rule py-4">
      <div className="h-[280px] animate-pulse bg-paper-muted" />
    </div>
  ),
});

const TaskOverview = ({ project }) => {
  return (
    <div className="min-w-0 space-y-6">
      <div className="min-w-0">
        <TaskProgressPieChart project={project} />
      </div>
      <div className="min-w-0">
        <InvestmentStats project={project} />
      </div>
    </div>
  );
};

export default TaskOverview;
