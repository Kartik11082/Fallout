import { useCallback, useEffect, useState } from "react";
import { ActOne } from "./components/ActOne";
import { ActThree } from "./components/ActThree";
import { ActTwo } from "./components/ActTwo";
import { ExecutiveSummary } from "./components/ExecutiveSummary";
import { LandingPage } from "./components/LandingPage";
import { Provenance } from "./components/Provenance";
import { CoverageBanner } from "./components/ui";
import { loadDashboard } from "./data/load";
import type { Dashboard } from "./data/types";
import "./index.css";

const pageLabels = ["Overview", "Collapse", "Recovery", "Behavior Shift", "Summary", "Provenance"];
const navLabels = pageLabels.slice(1);
const lastPage = pageLabels.length - 1;

type LoadState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: Dashboard };

export default function App() {
  const [currentPage, setCurrentPage] = useState(0);
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [isIntroTransitioning, setIsIntroTransitioning] = useState(false);

  const beginStory = useCallback(() => setIsIntroTransitioning(true), []);
  const goNext = useCallback(() => setCurrentPage((page) => Math.min(page + 1, lastPage)), []);
  const goPrev = useCallback(() => setCurrentPage((page) => Math.max(page - 1, 0)), []);

  useEffect(() => {
    let cancelled = false;
    loadDashboard()
      .then((data) => !cancelled && setLoad({ status: "ready", data }))
      .catch((error: unknown) => !cancelled && setLoad({ status: "error", message: String(error) }));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isIntroTransitioning) return;
    const timeoutId = window.setTimeout(() => {
      setCurrentPage(1);
      setIsIntroTransitioning(false);
    }, 950);
    return () => window.clearTimeout(timeoutId);
  }, [isIntroTransitioning]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "auto" });
  }, [currentPage]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const forward = event.code === "Space" || event.key === "ArrowRight";
      if (currentPage === 0) {
        if (forward && !isIntroTransitioning && load.status === "ready") {
          event.preventDefault();
          beginStory();
        }
        return;
      }
      if (forward) {
        event.preventDefault();
        goNext();
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        goPrev();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [currentPage, isIntroTransitioning, load.status, beginStory, goNext, goPrev]);

  if (load.status !== "ready") {
    return (
      <div className="flex min-h-screen items-center justify-center px-6 text-center text-[var(--color-ink)]">
        {load.status === "loading" ? (
          <p className="text-sm text-[var(--color-muted)]">Loading the HMDA data…</p>
        ) : (
          <div className="max-w-[36rem] rounded-[24px] border border-[var(--color-coral)] bg-[var(--color-coral-soft)] p-6">
            <p className="font-semibold">The data could not be loaded.</p>
            <p className="mt-2 font-mono text-xs">{load.message}</p>
          </div>
        )}
      </div>
    );
  }

  const { data } = load;
  const renderPage = () => {
    switch (currentPage) {
      case 1:
        return <ActOne onNext={goNext} onPrev={goPrev} data={data} />;
      case 2:
        return <ActTwo onNext={goNext} onPrev={goPrev} data={data} />;
      case 3:
        return <ActThree onNext={goNext} onPrev={goPrev} data={data} />;
      case 4:
        return <ExecutiveSummary onNext={goNext} onPrev={goPrev} data={data} />;
      case 5:
        return <Provenance onPrev={goPrev} data={data} />;
      default:
        return <LandingPage onBegin={beginStory} data={data} isTransitioning={isIntroTransitioning} />;
    }
  };

  const showHeader = currentPage > 0;

  return (
    <div className="min-h-screen text-[var(--color-ink)]">
      {showHeader ? (
        <header className="sticky top-0 z-50 border-b border-[var(--color-border)] bg-[color:rgba(247,246,241,0.88)] backdrop-blur">
          <div className="mx-auto flex max-w-[1400px] items-center justify-between gap-6 px-4 py-4 md:px-8">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-[var(--color-muted)]">Fallout</p>
              <h1 className="mt-1 text-xl text-[var(--color-ink)]" style={{ fontFamily: "var(--font-display)" }}>
                HMDA mortgage story
              </h1>
            </div>

            <nav className="flex flex-wrap items-center justify-end gap-2">
              {navLabels.map((label, navIndex) => {
                const pageIndex = navIndex + 1;
                const isActive = pageIndex === currentPage;
                return (
                  <button
                    key={label}
                    type="button"
                    onClick={() => setCurrentPage(pageIndex)}
                    className={`rounded-full border px-4 py-2 text-sm transition ${
                      isActive
                        ? "border-[var(--color-accent)] bg-[var(--color-accent)] text-white"
                        : "border-[var(--color-border)] bg-white/80 text-[var(--color-muted)] hover:border-[var(--color-accent)] hover:text-[var(--color-ink)]"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </nav>
          </div>
        </header>
      ) : null}

      {showHeader ? (
        <div className="mx-auto max-w-[1400px] px-4 pt-6 md:px-8">
          <CoverageBanner loaded={data.meta.years_loaded} />
        </div>
      ) : null}

      <main key={currentPage} className={showHeader ? "animate-fade-in" : undefined}>
        {renderPage()}
      </main>
    </div>
  );
}
