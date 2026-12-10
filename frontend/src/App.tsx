import { useEffect, useState, type KeyboardEvent } from "react";
import { FilterBar } from "./components/FilterBar";
import { Provenance } from "./components/Provenance";
import { TabAsk } from "./components/TabAsk";
import { TabClassifier } from "./components/TabClassifier";
import { TabCollapse } from "./components/TabCollapse";
import { TabForecast } from "./components/TabForecast";
import { TabHook } from "./components/TabHook";
import { TabMap } from "./components/TabMap";
import { TabRecovery } from "./components/TabRecovery";
import { TabStayed } from "./components/TabStayed";
import { CoverageBanner } from "./components/ui";
import { DEFAULT_FILTERS, type Filters } from "./data/filters";
import { loadDashboard } from "./data/load";
import type { Dashboard } from "./data/types";
import "./index.css";

// The story, in order (spec section 8.1). Numbers are the spec's chapter numbers:
// chapter 8, the fairness audit (S6), gets a tab when built. "Ask the data" is not a
// chapter, so it has no number.
const TABS = [
  { id: "hook", number: 1, label: "The short version" },
  { id: "collapse", number: 2, label: "The collapse" },
  { id: "recovery", number: 3, label: "A partial recovery" },
  { id: "who-stayed", number: 4, label: "Who stayed" },
  { id: "map", number: 5, label: "The map" },
  { id: "forecast", number: 6, label: "Could a model have told us?" },
  { id: "classifier", number: 7, label: "Do the old rules still work?" },
  { id: "how-we-know", number: 9, label: "How we know" },
  { id: "ask", number: null, label: "Ask the data" },
] as const;

type TabId = (typeof TABS)[number]["id"];

// The open tab lives in the URL hash, so a tab can be linked to and survives a reload
const tabFromHash = (): TabId => TABS.find((tab) => `#${tab.id}` === window.location.hash)?.id ?? TABS[0].id;

type LoadState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: Dashboard };

export default function App() {
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [activeTab, setActiveTab] = useState<TabId>(tabFromHash);
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);

  useEffect(() => {
    let cancelled = false;
    loadDashboard()
      .then((data) => !cancelled && setLoad({ status: "ready", data }))
      .catch((error: unknown) => !cancelled && setLoad({ status: "error", message: String(error) }));
    return () => {
      cancelled = true;
    };
  }, []);

  // Back and forward (and an edited hash) fire popstate: follow them
  useEffect(() => {
    const onPopState = () => setActiveTab(tabFromHash());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const openTab = (id: TabId) => {
    window.history.pushState(null, "", `#${id}`); // a history entry per tab, so Back works
    setActiveTab(id);
    document.getElementById(`tab-${id}`)?.focus();
  };

  // Arrow keys move between tabs, as in the WAI-ARIA tabs pattern
  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const index = TABS.findIndex((tab) => tab.id === activeTab);
    openTab(TABS[(index + step + TABS.length) % TABS.length].id);
  };

  if (load.status !== "ready") {
    return (
      <div className="flex min-h-screen items-center justify-center px-6 text-center text-[var(--color-ink)]">
        {load.status === "loading" ? (
          <p className="text-sm text-[var(--color-muted)]">Loading the HMDA data…</p>
        ) : (
          <div className="max-w-[36rem] rounded-lg border border-[var(--color-coral)] bg-[var(--color-coral-soft)] p-6">
            <p className="font-semibold">The data could not be loaded.</p>
            <p className="mt-2 font-mono text-xs">{load.message}</p>
          </div>
        )}
      </div>
    );
  }

  const { data } = load;
  const tab = TABS.find((candidate) => candidate.id === activeTab) ?? TABS[0];

  const renderTab = () => {
    switch (tab.id) {
      case "hook":
        return <TabHook data={data} filters={filters} />;
      case "collapse":
        return <TabCollapse data={data} filters={filters} />;
      case "recovery":
        return <TabRecovery data={data} filters={filters} />;
      case "who-stayed":
        return <TabStayed data={data} filters={filters} />;
      case "map":
        return <TabMap data={data} filters={filters} />;
      case "forecast":
        // Its own controls: forecasts are in 2017 dollars and cover fixed backtest years
        return <TabForecast meta={data.meta} />;
      case "classifier":
        // Its own controls: the model scores whole years against 2007
        return <TabClassifier meta={data.meta} />;
      case "how-we-know":
        return <Provenance data={data} />;
      case "ask":
        // Its own controls: a question sets every filter
        return <TabAsk />;
    }
  };

  return (
    <div className="min-h-screen text-[var(--color-ink)]">
      <header className="sticky top-0 z-50 border-b border-[var(--color-border)] bg-[var(--color-surface)]">
        <div className="mx-auto max-w-[1400px] px-4 pt-4 md:px-8">
          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
            <h1 className="text-lg font-semibold">Fallout: U.S. mortgage lending, 2007–2017</h1>
            <p className="text-sm text-[var(--color-muted)]">Source: mortgage records lenders report under the Home Mortgage Disclosure Act, published by the CFPB</p>
          </div>

          <div role="tablist" aria-label="Story chapters" onKeyDown={onTabKeyDown} className="mt-3 flex gap-1 overflow-x-auto">
            {TABS.map(({ id, number, label }) => {
              const selected = id === activeTab;
              return (
                <button
                  key={id}
                  id={`tab-${id}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls="tab-panel"
                  tabIndex={selected ? 0 : -1}
                  onClick={() => openTab(id)}
                  className={`shrink-0 border-b-2 px-3 py-2 text-sm transition-colors ${
                    selected
                      ? "border-[var(--color-accent)] font-semibold text-[var(--color-ink)]"
                      : "border-transparent text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                  }`}
                >
                  {number === null ? null : <span className="mr-1.5 tabular-nums text-[var(--color-muted)]">{number}</span>}
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      <div className="mx-auto flex max-w-[1400px] flex-col gap-4 px-4 pt-5 md:px-8">
        {tab.id === "how-we-know" || tab.id === "forecast" || tab.id === "classifier" || tab.id === "ask" ? null : (
          <FilterBar filters={filters} onChange={setFilters} />
        )}
        <CoverageBanner loaded={data.meta.years_loaded} />
      </div>

      <main id="tab-panel" role="tabpanel" aria-labelledby={`tab-${tab.id}`} key={tab.id} className="animate-fade-in">
        {renderTab()}
      </main>
    </div>
  );
}
