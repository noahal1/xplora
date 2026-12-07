import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";

/**
 * Tells tabs which path is currently active. Combined with keep-alive routing,
 * a tab can refresh its data *silently* when it becomes visible again — the
 * cached UI renders instantly, and the fetch happens in the background instead
 * of blocking the switch behind a spinner.
 */
const TabActivationContext = createContext<string>("");

export function TabActivationProvider({
  activeTab,
  children,
}: {
  activeTab: string;
  children: ReactNode;
}) {
  return (
    <TabActivationContext.Provider value={activeTab}>
      {children}
    </TabActivationContext.Provider>
  );
}

/**
 * Calls `onActivate` when this tab transitions from inactive to active.
 * The initial mount (where the tab is already active) does not trigger it —
 * that first load is the component's own mount effect. Subsequent re-activation
 * runs a quiet background refresh.
 */
export function useRevalidateOnActivation(path: string, onActivate: () => void) {
  const activeTab = useContext(TabActivationContext);
  const wasActive = useRef(activeTab === path);
  const callback = useRef(onActivate);
  callback.current = onActivate;

  useEffect(() => {
    const isActive = activeTab === path;
    if (isActive && !wasActive.current) callback.current();
    wasActive.current = isActive;
  }, [activeTab, path]);
}
