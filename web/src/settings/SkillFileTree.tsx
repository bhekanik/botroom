import { ChevronRight, File, FileCode, FileImage, FileText, Folder } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Disclosure, Group } from '@/forms';
import { sizeLabel, type BundleFileInfo } from '@/data';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

type Kind = 'reference' | 'script' | 'asset' | 'other';
const KIND = {
  reference: { label: 'References', icon: FileText, note: 'A bot can read it' },
  script: { label: 'Scripts', icon: FileCode, note: 'Stored, never run' },
  asset: { label: 'Assets', icon: FileImage, note: 'Stored, never shown to a bot' },
  other: { label: 'Other', icon: File, note: 'A bot can read it' },
} satisfies Record<Kind, { label: string; icon: LucideIcon; note: string }>;
const KINDS = (['reference', 'script', 'asset', 'other'] as const).map((kind) => ({
  kind,
  ...KIND[kind],
}));
const kindOf = (file: BundleFileInfo): Kind =>
  file.kind === 'reference' || file.kind === 'script' || file.kind === 'asset'
    ? file.kind
    : 'other';
const sum = (files: BundleFileInfo[]) => files.reduce((total, f) => total + f.bytes, 0);
const countLabel = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'file' : 'files'}`;

function FileRow({ file, name, nested }: { file: BundleFileInfo; name: string; nested?: boolean }) {
  const { icon: Icon, note } = KIND[kindOf(file)];
  return (
    <div
      className={
        nested
          ? 'flex min-h-10 items-center gap-3 py-2 pl-11 pr-4'
          : 'flex min-h-10 items-center gap-3 px-4 py-2'
      }
    >
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
      <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:gap-3">
        <span className="min-w-0 truncate font-mono text-sm sm:flex-1" title={file.path}>
          {name}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground">{note}</span>
      </span>
      <span className="tabular w-16 shrink-0 text-right text-sm text-muted-foreground">
        {sizeLabel(file.bytes)}
      </span>
    </div>
  );
}

export function SkillFileTree({
  files,
  skipped = [],
}: {
  files: BundleFileInfo[];
  skipped?: { path: string; reason: string }[];
}) {
  const root = files.filter((f) => !f.path.includes('/'));
  const folders = new Map<string, BundleFileInfo[]>();
  for (const f of files) {
    if (!f.path.includes('/')) continue;
    const top = f.path.slice(0, f.path.indexOf('/'));
    folders.set(top, [...(folders.get(top) ?? []), f]);
  }
  return (
    <div className="flex flex-col gap-2">
      <Group
        title="Files"
        action={
          <span className="tabular text-sm text-muted-foreground">
            {countLabel(files.length)} · {sizeLabel(sum(files))}
          </span>
        }
      >
        <div className="grid grid-cols-2 gap-x-4 gap-y-2 px-4 py-3 sm:grid-cols-4">
          {KINDS.map(({ kind, label }) => {
            const of = files.filter((f) => kindOf(f) === kind);
            return (
              <div key={kind} className="flex flex-col">
                <span className="text-sm text-muted-foreground">{label}</span>
                <span className="tabular text-base">
                  {of.length.toLocaleString()}
                  <span className="text-sm text-muted-foreground"> · {sizeLabel(sum(of))}</span>
                </span>
              </div>
            );
          })}
        </div>
        {[...folders].map(([folder, inside]) => (
          <Collapsible key={folder}>
            <CollapsibleTrigger
              render={<Button variant="row" className="group/folder min-h-11 px-4 py-2" />}
            >
              <ChevronRight
                aria-hidden
                className="size-4 shrink-0 text-muted-foreground transition-transform duration-[120ms] group-data-open/folder:rotate-90"
                strokeWidth={1.75}
              />
              <Folder
                aria-hidden
                className="-ml-1 size-4 shrink-0 text-muted-foreground"
                strokeWidth={1.75}
              />
              <span className="min-w-0 flex-1 truncate font-mono text-sm">{folder}/</span>
              <span className="tabular shrink-0 text-sm text-muted-foreground">
                {countLabel(inside.length)} · {sizeLabel(sum(inside))}
              </span>
            </CollapsibleTrigger>
            <CollapsibleContent className="flex flex-col divide-y divide-border/50 border-t border-border/70">
              {inside.map((f) => (
                <FileRow key={f.path} file={f} name={f.path.slice(folder.length + 1)} nested />
              ))}
            </CollapsibleContent>
          </Collapsible>
        ))}
        {root.map((f) => (
          <FileRow key={f.path} file={f} name={f.path} />
        ))}
        {!files.length && (
          <div className="px-4 py-3 text-sm text-muted-foreground">
            Only SKILL.md. There are no other files.
          </div>
        )}
      </Group>
      {skipped.length > 0 && (
        <Disclosure summary={`Not imported (${skipped.length.toLocaleString()})`}>
          <Card variant="muted" size="none" render={<ul />} className="gap-1 px-4 py-3 text-sm">
            {skipped.map((s, n) => (
              <li key={`${s.path}:${n}`} className="flex gap-3">
                <span className="min-w-0 flex-1 truncate font-mono" title={s.path}>
                  {s.path}
                </span>
                <span className="shrink-0 text-muted-foreground">{s.reason}</span>
              </li>
            ))}
          </Card>
        </Disclosure>
      )}
    </div>
  );
}

export function SkillMetadata({ metadata }: { metadata: Record<string, unknown> }) {
  const entries = Object.entries(metadata);
  if (!entries.length) return null;
  return (
    <Group title="From the frontmatter">
      {entries.map(([key, value]) => (
        <div key={key} className="flex min-h-10 items-baseline gap-4 px-4 py-2 text-sm">
          <span className="w-32 shrink-0 font-mono text-muted-foreground">{key}</span>
          <span className="min-w-0 flex-1 break-words font-mono">
            {typeof value === 'string' ? value : JSON.stringify(value)}
          </span>
        </div>
      ))}
    </Group>
  );
}
