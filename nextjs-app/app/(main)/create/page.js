import CreateProject from '@/features/create-project';
import { ProjectProvider } from '@/context/ProjectContext';

export default function CreateProjectPage() {
  return (
    <ProjectProvider>
      <CreateProject />
    </ProjectProvider>
  );
}
