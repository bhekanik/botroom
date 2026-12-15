export function TierLabel({ tier }: { tier: string }) {
  const label = tier === 'fast' ? 'Fast' : tier === 'strongest' ? 'Strongest' : null;
  if (!label) return null;
  return (
    <span className="shrink-0 rounded-full border border-border px-1.5 text-[11px] leading-4 text-muted-foreground">
      {label}
    </span>
  );
}
