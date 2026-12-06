import ProjectWorkbench from '@/features/project-workbench';
import { ProjectProvider } from '@/context/ProjectContext';

export default function HomePage() {
  return (
    <ProjectProvider>
      <ProjectWorkbench />
    </ProjectProvider>
  );
}
