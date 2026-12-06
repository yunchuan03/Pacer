'use client';

import React, { createContext, useState, useContext, useMemo, useCallback } from 'react';

const LayoutContext = createContext(null);

export function LayoutProvider({ children }) {
  const [sidebarContent, setSidebarContent] = useState(null);
  const [rightSidebarContent, setRightSidebarContent] = useState(null);
  const [sidebarScope, setSidebarScopeState] = useState(null);

  const updateSidebarContent = useCallback((content) => {
    setSidebarContent(content);
  }, []);

  const updateRightSidebarContent = useCallback((content) => {
    setRightSidebarContent(content);
  }, []);

  const updateSidebarScope = useCallback((scopeComponent) => {
    setSidebarScopeState(() => scopeComponent || null);
  }, []);

  const contextValue = useMemo(
    () => ({
      sidebarContent,
      setSidebarContent: updateSidebarContent,
      rightSidebarContent,
      setRightSidebarContent: updateRightSidebarContent,
      sidebarScope,
      setSidebarScope: updateSidebarScope,
      showRightSidebar: !!rightSidebarContent,
    }),
    [
      rightSidebarContent,
      sidebarContent,
      sidebarScope,
      updateRightSidebarContent,
      updateSidebarContent,
      updateSidebarScope,
    ]
  );

  return (
    <LayoutContext.Provider value={contextValue}>
      {children}
    </LayoutContext.Provider>
  );
}

export function useOptionalLayout() {
  return useContext(LayoutContext);
}

export function useLayout() {
  const context = useContext(LayoutContext);
  if (!context) {
    throw new Error('useLayout must be used within a LayoutProvider');
  }
  return context;
}
