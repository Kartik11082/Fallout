import { useCallback, useEffect, useState } from "react";
import { DashboardPage } from "./components/DashboardPage";
import { Footer } from "./components/Footer";
import { Search } from "./components/Search";
import { explore, type Destination } from "./dashboard/explore";
import { defaultFilters, type DashboardFilters } from "./dashboard/filters";
import { loadDashboard } from "./data/load";
import type { Dashboard } from "./data/types";
import "./index.css";

export default function App() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [filters, setFilters] = useState<DashboardFilters | null>(null); // set once the data says which years it has
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadDashboard()
      .then((loaded) => {
        if (cancelled) return;
        setData(loaded);
        setFilters(defaultFilters(loaded.meta.years_loaded));
      })
      .catch((error: unknown) => {
        console.error("The data could not be loaded:", error);
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const changeFilters = useCallback(
    (changes: Partial<DashboardFilters>) => setFilters((current) => current && { ...current, ...changes }),
    [],
  );

  const goTo = ({ filters: matching, section }: Destination) => {
    setPlaying(false);
    setFilters(matching);
    const target = document.getElementById(section);
    target?.focus({ preventScroll: true }); // so the Tab key carries on from there
    target?.scrollIntoView(); // clear of the control bar, and smooth: see index.css
  };

  return (
    <div className="min-h-screen text-[var(--color-ink)]">
      {/* The search doesn't wait for the dashboard's data */}
      <Search destinationOf={(answer) => data && explore(answer, data.meta.years_loaded)} goTo={goTo} />
      {data && filters ? (
        <DashboardPage
          data={data}
          filters={filters}
          changeFilters={changeFilters}
          playing={playing}
          setPlaying={setPlaying}
        />
      ) : (
        <p className="py-16 text-center text-[var(--color-muted)]">
          {failed ? "The dashboard couldn't be loaded, so please try again later." : "Loading the dashboard…"}
        </p>
      )}
      <Footer />
    </div>
  );
}
