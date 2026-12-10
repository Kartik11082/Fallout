// A US map of the 50 states and D.C. Pointing at a state shows its label.
import { useState, type MouseEvent } from "react";
import { ComposableMap, Geographies, Geography } from "react-simple-maps";

// US states with 2-digit FIPS codes as feature ids, so the map joins on state_key.
const GEO_URL = "https://cdn.jsdelivr.net/npm/us-atlas@3/states-10m.json";
const NO_DATA_FILL = "var(--color-border)";
// The projection's own frame: the country fills it edge to edge
const [WIDTH, HEIGHT, SCALE] = [975, 610, 1300];

interface Props {
  description: string; // for screen readers
  states: Map<string, { color: string; label: string }>; // by state_key
  selected?: string | null;
  onSelect?: (stateKey: string) => void;
}

export function StateMap({ description, states, selected = null, onSelect }: Props) {
  const [pointed, setPointed] = useState<string | null>(null);
  const [position, setPosition] = useState({ x: 0, y: 0, flip: false });

  const follow = (event: MouseEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - box.left;
    setPosition({ x, y: event.clientY - box.top, flip: x > box.width / 2 });
  };
  const label = pointed === null ? undefined : states.get(pointed)?.label;

  return (
    <div className="relative overflow-x-clip" onMouseMove={follow}>
      <ComposableMap
        projection="geoAlbersUsa"
        projectionConfig={{ scale: SCALE }}
        width={WIDTH}
        height={HEIGHT}
        role="img"
        aria-label={description}
        className="block h-auto max-h-[520px] w-full"
      >
        <Geographies geography={GEO_URL}>
          {({ geographies }) =>
            // The selected state is drawn last, so its neighbours don't cover its outline
            [...geographies]
              .sort((a, b) => Number(String(a.id) === selected) - Number(String(b.id) === selected))
              .map((geo) => {
                const key = String(geo.id);
                const outline =
                  key === selected ? { stroke: "var(--color-ink)", strokeWidth: 2 } : { stroke: "var(--color-surface)", strokeWidth: 1 };
                const pointable = onSelect && states.has(key);
                return (
                  <Geography
                    key={geo.rsmKey}
                    geography={geo}
                    tabIndex={-1} // the state menu is the keyboard's way to pick a state
                    fill={states.get(key)?.color ?? NO_DATA_FILL}
                    className={`map-state ${pointable ? "cursor-pointer" : ""}`}
                    onMouseEnter={() => setPointed(key)}
                    onMouseLeave={() => setPointed(null)}
                    onClick={pointable ? () => onSelect(key) : undefined}
                    style={{
                      default: { outline: "none", ...outline },
                      hover: { outline: "none", ...outline, stroke: "var(--color-ink)", strokeWidth: key === selected ? 2 : 1.5 },
                      pressed: { outline: "none", ...outline },
                    }}
                  />
                );
              })
          }
        </Geographies>
      </ComposableMap>
      {label ? (
        <p
          className="pointer-events-none absolute z-10 whitespace-pre rounded-sm bg-[var(--color-ink)] px-3 py-1.5 text-sm text-white"
          style={{
            left: position.x,
            top: position.y,
            transform: `translate(${position.flip ? "calc(-100% - 12px)" : "12px"}, calc(-100% - 8px))`,
          }}
        >
          {label}
        </p>
      ) : null}
    </div>
  );
}
