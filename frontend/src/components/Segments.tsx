// A row of joined buttons that picks one option.
interface Props<T extends string> {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}

export function Segments<T extends string>({ label, options, value, onChange }: Props<T>) {
  return (
    <div role="group" aria-label={label} className="mt-3 inline-flex max-w-full self-start overflow-hidden rounded-lg border border-[var(--color-border)]">
      {options.map((option, i) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={`min-h-10 px-1.5 leading-tight text-[13px] -outline-offset-2 sm:px-3.5 sm:text-[15px] ${i > 0 ? "border-l border-[var(--color-border)]" : ""} ${
            value === option.value ? "bg-[var(--color-ink)] text-white" : "hover:bg-[var(--color-sand)]"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
