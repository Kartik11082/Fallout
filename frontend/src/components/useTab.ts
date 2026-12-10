// Which of the page's two tabs is open. It lives in the URL hash, so a tab can be linked to
// and survives a reload.
import { useEffect, useState } from "react";

export const TABS = [
  { id: "story", label: "The story" },
  { id: "models", label: "Machine learning" },
] as const;

export type TabId = (typeof TABS)[number]["id"];

const tabFromHash = (): TabId => TABS.find(({ id }) => `#${id}` === window.location.hash)?.id ?? "story";

export function useTab(): [TabId, (id: TabId) => void] {
  const [tab, setTab] = useState<TabId>(tabFromHash);

  // Back and forward (and an edited hash) fire popstate: follow them
  useEffect(() => {
    const onPopState = () => setTab(tabFromHash());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const openTab = (id: TabId) => {
    if (id !== tab) window.history.pushState(null, "", `#${id}`); // a history entry per tab, so Back works
    setTab(id);
  };
  return [tab, openTab];
}
