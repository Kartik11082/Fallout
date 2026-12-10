// One bar, as long as the whole change, cut into its parts.
import type { DenialSplit } from "../dashboard/models";

const PART_COLORS = ["var(--color-series-1)", "var(--color-axis)"];

export function SplitBar({ parts }: { parts: DenialSplit["parts"] }) {
  return (
    <div className="pt-5">
      <div aria-hidden="true" className="flex h-14 gap-0.5">
        {parts.map(({ name, share }, i) => (
          <span key={name} className="rounded-sm" style={{ width: `${share * 100}%`, background: PART_COLORS[i] }} />
        ))}
      </div>
      <ul className="mt-4 grid grid-cols-2 gap-4">
        {parts.map(({ name, points }, i) => (
          <li key={name}>
            <p className="text-[22px] font-bold leading-tight">{points}</p>
            <p className="mt-0.5 flex items-baseline gap-2 text-[15px] text-[var(--color-muted)]">
              <span className="h-3 w-3 flex-none rounded-[3px]" style={{ background: PART_COLORS[i] }} />
              {name}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
