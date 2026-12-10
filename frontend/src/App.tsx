import { useCallback, useEffect, useState } from "react";
import { DashboardPage } from "./components/DashboardPage";
import { Footer } from "./components/Footer";
import { Search } from "./components/Search";
import { defaultFilters, type DashboardFilters } from "./dashboard/filters";
import { loadDashboard } from "./data/load";
import type { Dashboard } from "./data/types";
import "./index.css";

export default function App() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [filters, setFilters] = useState<DashboardFilters | null>(null); // set once the data says which years it has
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

  return (
    <div className="min-h-screen text-[var(--color-ink)]">
      {/* The search doesn't wait for the dashboard's data */}
      <Search />
      {data && filters ? (
        <DashboardPage data={data} filters={filters} changeFilters={changeFilters} />
      ) : (
        <p className="py-16 text-center text-[var(--color-muted)]">
          {failed ? "The dashboard couldn't be loaded, so please try again later." : "Loading the dashboard…"}
        </p>
      )}
      <Footer />
    </div>
  );
}
