import { Suspense } from 'react';
import PasscodeGate from '@/components/auth/PasscodeGate';
import { ModalProvider } from '@/context/ModalContext';
import MobileShell from '@/features/mobile/components/MobileShell';

export default function MobileLayout({ children }) {
  return (
    <ModalProvider>
      <PasscodeGate />
      <Suspense fallback={null}>
        <MobileShell>{children}</MobileShell>
      </Suspense>
    </ModalProvider>
  );
}
