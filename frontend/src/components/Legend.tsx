// What each color in a chart stands for.
export function Legend({ items }: { items: { name: string; color: string }[] }) {
  return (
    <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-[var(--color-muted)]">
      {items.map(({ name, color }) => (
        <li key={name} className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-[3px]" style={{ background: color }} />
          {name}
        </li>
      ))}
    </ul>
  );
}
