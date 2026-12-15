export function BoundaryNote({ line }: { line: string | null }) {
  if (!line) return null;
  return (
    <p className="text-sm" data-boundary>
      {line}
    </p>
  );
}
