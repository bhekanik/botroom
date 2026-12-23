import { useCallback, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { TrustRead } from '../../../contracts/generated/api-types.generated.ts';
import { settingsState, undoStandingAction } from '@/data';
import { computerAudit } from '@/trust';
import { Group, InlineError, Mono, QuietSelect, Row, useAction } from '@/forms';
import { Button } from '@/components/ui/button';
import { useNerdView, useWorkspace } from '@/workspace-context';
import { vaultQuery } from './settings-queries';
import { KIND_LABEL, auditEntries, type AuditKind } from './safety-audit-data';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';

const DAY = 24 * 60 * 60 * 1000;
const SHOWN = 100;
const WHEN = [
  { value: 'all', label: 'Any time' },
  { value: 'day', label: 'Today' },
  { value: 'week', label: 'Last 7 days' },
  { value: 'month', label: 'Last 30 days' },
] as const;
type When = (typeof WHEN)[number]['value'];
const dayAndTime = (value: number) =>
  !value
    ? '—'
    : new Date(value).toLocaleString([], {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });

export function SafetyAudit({
  trust,
  onChanged,
}: {
  trust: TrustRead | null;
  onChanged: () => Promise<unknown>;
}) {
  const { state } = useWorkspace();
  const undo = useAction();
  const nerd = useNerdView().on;
  const { policy } = useMemo(() => settingsState(state), [state]);
  const vault = useQuery(vaultQuery);
  const [kind, setKind] = useState<AuditKind | 'all'>('all');
  const [bot, setBot] = useState('all');
  const [when, setWhen] = useState<When>('all');
  const botName = useCallback(
    (id: string | null) => (id ? (state.bots.find((b) => b.id === id)?.name ?? null) : null),
    [state.bots],
  );
  const entries = useMemo(
    () =>
      auditEntries({
        trust,
        computerRows: computerAudit(state),
        rules: policy?.audit,
        vault: vault.data?.audit ?? [],
        botName,
      }),
    [trust, state, policy, vault.data, botName],
  );
  if (!entries.length) return null;
  const bots = [
    ...new Map(
      entries
        .filter((entry) => entry.botId)
        .map((entry) => [entry.botId!, entry.botName ?? botName(entry.botId) ?? 'Unknown bot']),
    ).entries(),
  ].map(([value, label]) => ({ value, label }));
  const kinds = (Object.keys(KIND_LABEL) as AuditKind[])
    .filter((value) => entries.some((entry) => entry.kind === value))
    .map((value) => ({ value, label: KIND_LABEL[value] }));
  const since =
    when === 'all' ? 0 : Date.now() - (when === 'day' ? 1 : when === 'week' ? 7 : 30) * DAY;
  const shown = entries.filter(
    (entry) =>
      (kind === 'all' || entry.kind === kind) &&
      (bot === 'all' || entry.botId === bot) &&
      entry.at >= since,
  );
  return (
    <Group
      title="Audit"
      action={
        <div className="flex flex-wrap items-center justify-end gap-1">
          <QuietSelect
            label="Audit kind"
            value={kind}
            options={[{ value: 'all', label: 'Everything' }, ...kinds]}
            onChange={setKind}
          />
          <QuietSelect
            label="Audit bot"
            value={bot}
            options={[{ value: 'all', label: 'All bots' }, ...bots]}
            onChange={setBot}
          />
          <QuietSelect label="Audit date" value={when} options={[...WHEN]} onChange={setWhen} />
        </div>
      }
    >
      <ul className="flex max-h-[480px] flex-col overflow-y-auto scroll-quiet" aria-label="Audit">
        {shown.slice(0, SHOWN).map((entry) => {
          const more = entry.exact || entry.note || (nerd && entry.raw.length > 0);
          const line = (
            <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-left text-sm">
              <time
                className="shrink-0 text-muted-foreground tabular"
                dateTime={entry.at ? new Date(entry.at).toISOString() : undefined}
              >
                {dayAndTime(entry.at)}
              </time>
              {entry.botName && <span className="shrink-0">{entry.botName}</span>}
              <span className="order-last min-w-0 basis-full break-words sm:order-none sm:basis-0 sm:flex-1">
                {entry.text}
              </span>
              <span className="shrink-0 text-muted-foreground">{KIND_LABEL[entry.kind]}</span>
              {entry.outcome && (
                <span className="shrink-0 text-muted-foreground">{entry.outcome}</span>
              )}
            </span>
          );
          return (
            <li key={entry.key} data-audit-row={entry.kind}>
              <Collapsible>
                <div className="flex items-center">
                  {more ? (
                    <CollapsibleTrigger
                      render={<Button variant="row" className="min-w-0 flex-1 px-4" />}
                    >
                      {line}
                    </CollapsibleTrigger>
                  ) : (
                    <div className="flex min-w-0 flex-1 px-4 py-2.5">{line}</div>
                  )}
                  {entry.undoId && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="mr-4"
                      disabled={undo.pending !== null}
                      onClick={() =>
                        void undo.run(entry.undoId!, async () => {
                          await undoStandingAction(entry.undoId!);
                          await onChanged();
                        })
                      }
                    >
                      Undo
                    </Button>
                  )}
                </div>
                {more && (
                  <CollapsibleContent className="flex flex-col gap-2 px-4 pb-2.5 text-sm text-muted-foreground">
                    {entry.note && <p>{entry.note}</p>}
                    {entry.exact && <Mono>{entry.exact}</Mono>}
                    {nerd && entry.raw.map((text) => <Mono key={text}>{text}</Mono>)}
                  </CollapsibleContent>
                )}
              </Collapsible>
            </li>
          );
        })}
        {undo.error && (
          <li className="px-3 py-2.5">
            <InlineError message={undo.error} />
          </li>
        )}
        {!shown.length && (
          <li>
            <Row label="Nothing matches these filters" />
          </li>
        )}
      </ul>
    </Group>
  );
}
