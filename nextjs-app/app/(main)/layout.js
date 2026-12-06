import AppLayout from '@/components/layout/AppLayout';
import PasscodeGate from '@/components/auth/PasscodeGate';
import { LayoutProvider } from '@/context/LayoutContext';
import { ModalProvider } from '@/context/ModalContext';

export default function MainLayout({ children }) {
  return (
    <LayoutProvider>
      <ModalProvider>
        <PasscodeGate />
        <AppLayout>{children}</AppLayout>
      </ModalProvider>
    </LayoutProvider>
  );
}
