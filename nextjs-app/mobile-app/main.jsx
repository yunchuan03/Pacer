import React, { lazy, Suspense, useEffect, useState } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { createRoot } from 'react-dom/client';
import MobileShell from '@/features/mobile/components/MobileShell';
import MobileTodayView from '@/features/mobile/views/MobileTodayView';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { ModalProvider } from '@/context/ModalContext';
import { setDeviceWorkspaceTransport } from '@/services/http';
import { setDeviceEndpoints } from '@/services/deviceEndpoints';
import '@/app/globals.css';
import { createDeviceRequest } from './localApi';
import { getBinding, startDeviceSync } from './deviceSync';
import { getDeviceSyncProvider } from './deviceSyncProviders';
import { usePathname } from './navigation';
import { importSavedWorkspace } from './workspace';

const MobileProjectsView = lazy(() => import('@/features/mobile/views/MobileProjectsView'));
const MobileProjectDetailView = lazy(() => import('@/features/mobile/views/MobileProjectDetailView'));
const MobileSettingsView = lazy(() => import('@/features/mobile/views/MobileSettingsView'));
const InspirationInbox = lazy(() => import('@/features/inspirations/InspirationInbox'));
const DeviceConflictSheet = lazy(() => import('./DeviceConflictSheet'));
const DeviceInspirationChat = lazy(() => import('./DeviceInspirationChat'));
const DeviceModelSettings = lazy(() => import('./DeviceModelSettings'));
const DeviceSyncSettings = lazy(() => import('./DeviceSyncSettings'));

async function organizeInbox() {
  const { organizeRecentInspirations } = await import('./deviceInspirationAssistant');
  return organizeRecentInspirations();
}

setDeviceWorkspaceTransport(createDeviceRequest());
const initialConnection = getBinding();
setDeviceEndpoints(initialConnection);

function Workspace({ startupMessage }) {
  const pathname = usePathname();
  const isAssistant = pathname === '/m/triage' || pathname === '/m/triage/ai';
  const [connection, setConnection] = useState(initialConnection);
  const [syncLabel, setSyncLabel] = useState(() => getDeviceSyncProvider(initialConnection) ? '正在同步…' : '仅存本机');
  const [syncSheetOpen, setSyncSheetOpen] = useState(false);
  const [hasOpenedAssistant, setHasOpenedAssistant] = useState(isAssistant);
  useEffect(() => startDeviceSync(connection, setSyncLabel), [connection]);
  useEffect(() => {
    if (isAssistant) setHasOpenedAssistant(true);
  }, [isAssistant]);

  function updateBinding(nextConnection) {
    setDeviceEndpoints(nextConnection);
    setSyncLabel(getDeviceSyncProvider(nextConnection) ? '正在同步…' : '仅存本机');
    setConnection(nextConnection);
  }

  let page;
  if (/^\/m\/projects\/\d+$/.test(pathname)) {
    page = <MobileProjectDetailView key={pathname} />;
  } else if (pathname === '/m/projects') {
    page = <MobileProjectsView />;
  } else if (pathname === '/m/settings') {
    page = (
      <MobileSettingsView
        deviceModelSettings={<Suspense fallback={<LoadingSpinner />}><DeviceModelSettings /></Suspense>}
        deviceSyncSettings={
          <Suspense fallback={<LoadingSpinner />}>
            <DeviceSyncSettings connection={connection} syncLabel={syncLabel} onBindingChange={updateBinding} />
          </Suspense>
        }
      />
    );
  } else if (pathname === '/m/inspirations') {
    page = <InspirationInbox onOrganizeInbox={organizeInbox} modelSettings={<DeviceModelSettings />} />;
  } else if (!isAssistant) {
    page = <MobileTodayView />;
  }
  return (
    <MobileShell deviceWorkspace deviceSyncLabel={syncLabel} deviceChat={isAssistant}
      onSyncStatusClick={() => setSyncSheetOpen(true)}>
      {startupMessage ? <p role="alert" className="text-sm text-seal">{startupMessage}</p> : null}
      <Suspense fallback={<LoadingSpinner />}>{page}</Suspense>
      {isAssistant || hasOpenedAssistant ? (
        <div className={isAssistant ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
          <Suspense fallback={<LoadingSpinner />}><DeviceInspirationChat active={isAssistant} /></Suspense>
        </div>
      ) : null}
      {syncSheetOpen ? (
        <Suspense fallback={<LoadingSpinner />}>
          <DeviceConflictSheet open onClose={() => setSyncSheetOpen(false)} connection={connection} syncLabel={syncLabel} />
        </Suspense>
      ) : null}
    </MobileShell>
  );
}

document.body.className = 'bg-paper font-sans text-ink-body antialiased';
async function launchWorkspace() {
  let startupMessage;
  if (Capacitor.isPluginAvailable('DeviceWorkspaceSeed')) {
    const seed = registerPlugin('DeviceWorkspaceSeed');
    try {
      const { snapshot } = await seed.read();
      if (snapshot) {
        await importSavedWorkspace(JSON.parse(snapshot));
        await seed.acknowledge();
      }
    } catch (error) {
      startupMessage = error.message || '无法导入工作区记录';
    }
  }
  createRoot(document.getElementById('root')).render(<ModalProvider><Workspace startupMessage={startupMessage} /></ModalProvider>);
}
void launchWorkspace();
