// The page's two tabs. The arrow keys move between them, as in the WAI-ARIA tabs pattern.
import type { KeyboardEvent } from "react";
import { TABS, type TabId } from "./useTab";

export function Tabs({ open, onOpen }: { open: TabId; onOpen: (id: TabId) => void }) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const index = TABS.findIndex(({ id }) => id === open);
    const { id } = TABS[(index + step + TABS.length) % TABS.length];
    onOpen(id);
    document.getElementById(`tab-${id}`)?.focus();
  };

  return (
    <div className="bg-[var(--color-surface)]">
      <div role="tablist" aria-label="Parts of the page" onKeyDown={onKeyDown} className="mx-auto flex max-w-[1392px] justify-center gap-6 px-4">
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            id={`tab-${id}`}
            type="button"
            role="tab"
            aria-selected={id === open}
            aria-controls={`panel-${id}`}
            tabIndex={id === open ? 0 : -1}
            onClick={() => onOpen(id)}
            className={`-mb-px min-h-11 border-b-2 text-[15px] -outline-offset-2 ${
              id === open ? "border-[var(--color-accent)] font-semibold" : "border-transparent text-[var(--color-muted)] hover:text-[var(--color-ink)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
