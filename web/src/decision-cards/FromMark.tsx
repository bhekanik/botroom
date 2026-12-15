import { BookOpen } from 'lucide-react';
import type { ProvenanceSource } from '@/data';

const PLAIN: Record<string, string> = {
  web: 'the web',
  mail: 'your mail',
  calendar: 'your calendar',
  drive: 'your Drive',
  sheets: 'your Sheets',
  file: 'a file',
  attachment: 'an attachment',
  todo: 'your To Do list',
  jobs: 'your jobs',
  command: 'a command’s output',
  code: 'your GitHub',
};

function fromWords(sources: readonly ProvenanceSource[]): string {
  const kinds = [...new Set(sources.map((source) => source.kind))].map((kind) =>
    Object.hasOwn(PLAIN, kind) ? PLAIN[kind]! : 'outside',
  );
  const unique = [...new Set(kinds)];
  const shown = unique.slice(0, 3);
  return `From ${shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}` : shown[0]}`;
}

export function FromMark({
  sources,
  onOpen,
}: {
  sources: readonly ProvenanceSource[];
  onOpen: () => void;
}) {
  if (!sources.length) return null;
  return (
    <button
      type="button"
      data-provenance
      aria-haspopup="dialog"
      onClick={onOpen}
      className="-ml-1 mt-1 flex h-7 w-fit items-center gap-1.5 rounded-full px-1.5 text-xs text-muted-foreground transition-colors duration-[120ms] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
    >
      <BookOpen aria-hidden className="size-3 shrink-0" strokeWidth={1.75} />
      {fromWords(sources)}
    </button>
  );
}
