export function TranscriptSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading conversation"
      className="flex flex-col gap-5 pt-8"
    >
      {[72, 48, 88].map((w, i) => (
        <div key={i} className={i % 2 ? 'flex justify-end' : 'flex gap-3'}>
          {!(i % 2) && <span className="size-5 rounded-full bg-accent" />}
          <span className="h-16 rounded-[14px] bg-accent/60" style={{ width: `${w}%` }} />
        </div>
      ))}
    </div>
  );
}
