'use client';

import React from 'react';
import { useLayout } from '@/context/LayoutContext';

export default function RightSidebar() {
  const { rightSidebarContent, sidebarScope } = useLayout();
  const RightSidebarContentComponent = rightSidebarContent?.component;
  const rightSidebarContentProps = rightSidebarContent?.props || {};
  const ScopeWrapper = sidebarScope || React.Fragment;

  return (
    <aside className="border-t border-rule bg-paper px-4 py-6 pb-24 md:px-6 lg:sticky lg:top-0 lg:h-screen lg:overflow-y-auto lg:border-l lg:border-t-0 lg:px-6 lg:py-8 lg:pb-8">
      <ScopeWrapper>
        {RightSidebarContentComponent ? <RightSidebarContentComponent {...rightSidebarContentProps} /> : null}
      </ScopeWrapper>
    </aside>
  );
}
