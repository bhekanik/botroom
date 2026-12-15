import { diffLines } from 'diff';

type Version = {
  name: string;
  description: string;
  body: string;
  files: { path: string; text: string }[];
};

const row = 'flex gap-2 px-3 font-mono text-[13px] leading-5 whitespace-pre-wrap break-words';

function Lines({ before, after }: { before: string; after: string }) {
  const parts = diffLines(before, after);
  let at = 0;
  return (
    <div className="max-h-72 overflow-auto rounded-[10px] border border-border bg-background py-2">
      {parts.map((part) => {
        const mark = part.added ? '+' : part.removed ? '−' : ' ';
        return part.value
          .replace(/\n$/, '')
          .split('\n')
          .map((line) => (
            <p
              key={at++}
              className={`${row} ${part.added ? 'bg-accent text-foreground' : part.removed ? 'text-muted-foreground line-through' : 'text-muted-foreground'}`}
            >
              <span aria-hidden className="w-3 shrink-0 select-none">
                {mark}
              </span>
              <span className="sr-only">
                {part.added ? 'Added: ' : part.removed ? 'Removed: ' : 'Unchanged: '}
              </span>
              <span className="min-w-0 flex-1">{line || ' '}</span>
            </p>
          ));
      })}
    </div>
  );
}

function Change({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-sm font-medium text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

export function SkillDraftDiff({ before, after }: { before: Version; after: Version }) {
  const was = new Map(before.files.map((f) => [f.path, f.text]));
  const now = new Map(after.files.map((f) => [f.path, f.text]));
  const files = [
    ...after.files.filter((f) => !was.has(f.path)).map((f) => ({ path: f.path, what: 'Added' })),
    ...after.files
      .filter((f) => was.has(f.path) && was.get(f.path) !== f.text)
      .map((f) => ({ path: f.path, what: 'Changed' })),
    ...before.files.filter((f) => !now.has(f.path)).map((f) => ({ path: f.path, what: 'Removed' })),
  ];
  const same = before.name === after.name && before.description === after.description;
  if (same && before.body === after.body && files.length === 0)
    return <p className="text-sm text-muted-foreground">Nothing differs from your saved skill.</p>;
  return (
    <section aria-label="What changes" className="flex flex-col gap-3">
      {before.name !== after.name && (
        <Change label="Name, before and after">
          <Lines before={before.name} after={after.name} />
        </Change>
      )}
      {before.description !== after.description && (
        <Change label="When to use it, before and after">
          <Lines before={before.description} after={after.description} />
        </Change>
      )}
      {before.body !== after.body && (
        <Change label="Instructions, before and after">
          <Lines before={before.body} after={after.body} />
        </Change>
      )}
      {files.length > 0 && (
        <Change label="Support files that change">
          <ul className="flex flex-col gap-1 text-sm">
            {files.map((f) => (
              <li key={f.path} className="flex items-center gap-2">
                <span className="w-16 shrink-0 text-muted-foreground">{f.what}</span>
                <span className="min-w-0 flex-1 truncate font-mono">{f.path}</span>
              </li>
            ))}
          </ul>
        </Change>
      )}
    </section>
  );
}
