import MobileTriageView from '@/features/mobile/views/MobileTriageView';
import { ProjectProvider } from '@/context/ProjectContext';

export default function MobileTriagePage() {
  return (
    <ProjectProvider>
      <MobileTriageView />
    </ProjectProvider>
  );
}
