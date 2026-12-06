'use client';

import ProjectTimeline from './ProjectTimeline';
import TaskOverview from './TaskOverview';
import KeyGoals from './KeyGoals';

export default function ProjectDetailRightSidebar({ project }) {
  return (
    <div className="min-w-0 space-y-5">
      <ProjectTimeline project={project} />
      <TaskOverview project={project} />
      <KeyGoals project={project} />
    </div>
  );
}
