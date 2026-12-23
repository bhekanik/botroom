import type { TrustRead } from '../../../../contracts/generated/api-types.generated.ts';
import { useState } from 'react';
import { ChevronDown, Globe, Lock, Send } from 'lucide-react';
import type { Bot } from '@/data';
import { cn } from '@/lib';
import { TRUST_COPY, useOwnComputerLine } from '@/trust';
import { Section } from '../rows';
import { Button } from '@/components/ui/button';

type Capability = TrustRead['capabilities'][number];
type Reads = TrustRead['status'][number]['privateData'];

const day = (value: number) =>
  new Date(value).toLocaleDateString([], { day: 'numeric', month: 'short' });

const readsEvidence = (value: Reads | undefined, what: string) =>
  !value?.reads
    ? `No request from this bot has read ${what} yet.`
    : `Read ${what} in ${value.reads} ${value.reads === 1 ? 'request' : 'requests'}${value.lastAt ? `, last ${day(value.lastAt)}` : ''}.`;

type PostureItem = {
  key: 'private' | 'outside' | 'send';
  sentence: string;
  evidence: string;
  active: boolean;
  icon: typeof Lock;
};

function PostureTile({
  item,
  open,
  onToggle,
}: {
  item: PostureItem;
  open: boolean;
  onToggle: () => void;
}) {
  const Icon = item.icon;
  return (
    <Button
      aria-expanded={open}
      aria-label={`${open ? 'Hide' : 'Show'} evidence: ${item.sentence}`}
      onClick={onToggle}
      variant="bare"
      className={cn(
        'flex min-h-[76px] flex-col items-start justify-between gap-2 rounded-[14px] border px-3 py-2.5 text-left transition-colors',
        open
          ? 'border-foreground/25 bg-accent/80'
          : item.active
            ? 'border-amber-500/25 bg-amber-500/[0.06] hover:bg-amber-500/[0.11]'
            : 'border-transparent bg-muted/55 hover:bg-accent/60 dark:bg-muted/60',
      )}
    >
      <div className="flex w-full items-center justify-between gap-1">
        <Icon
          aria-hidden
          className={cn(
            'size-4 shrink-0',
            item.active ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground/80',
          )}
          strokeWidth={1.75}
        />
        <ChevronDown
          aria-hidden
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground/70 transition-transform duration-150',
            open && 'rotate-180 text-foreground',
          )}
          strokeWidth={1.75}
        />
      </div>
      <span className="text-[12px] leading-snug font-medium text-foreground">{item.sentence}</span>
    </Button>
  );
}

export function TrustProperties({
  bot,
  status,
  capabilities,
}: {
  bot: Bot;
  status: TrustRead['status'][number] | undefined;
  capabilities: Capability[];
}) {
  const [selected, setSelected] = useState<PostureItem['key'] | null>(null);
  const egress =
    status?.egress ??
    capabilities.map((row) => ({
      id: row.id,
      sink: row.sink,
      destination: TRUST_COPY.destination(row),
    }));
  const computerLine = useOwnComputerLine(bot.id);
  const items: PostureItem[] = [
    {
      key: 'private',
      sentence: status?.privateData?.reads ? 'Can read private data' : 'Has not read private data',
      evidence: readsEvidence(status?.privateData, 'private data'),
      active: Boolean(status?.privateData?.reads),
      icon: Lock,
    },
    {
      key: 'outside',
      sentence: status?.untrustedContent?.reads
        ? 'Can read outside content'
        : 'Has not read outside content',
      evidence: readsEvidence(status?.untrustedContent, 'outside content'),
      active: Boolean(status?.untrustedContent?.reads),
      icon: Globe,
    },
    {
      key: 'send',
      sentence: egress.length || computerLine ? 'Can send out' : 'Cannot send out',
      evidence: [
        egress.length
          ? egress.map((row) => `${TRUST_COPY.grantVerb(row)} ${row.destination}`).join(' · ')
          : TRUST_COPY.noGrants,
        computerLine,
      ]
        .filter(Boolean)
        .join(egress.length ? ' · ' : ' '),
      active: Boolean(egress.length || computerLine),
      icon: Send,
    },
  ];
  const openItem = items.find((item) => item.key === selected) ?? null;
  return (
    <Section title={`What ${bot.name} can do`}>
      <div className="grid grid-cols-3 gap-1.5">
        {items.map((item) => (
          <PostureTile
            key={item.key}
            item={item}
            open={selected === item.key}
            onToggle={() => setSelected(selected === item.key ? null : item.key)}
          />
        ))}
      </div>
      {openItem && (
        <p
          data-evidence
          className={cn(
            'rounded-[12px] border-l-2 bg-muted/55 px-3 py-2 text-xs leading-relaxed break-words text-muted-foreground dark:bg-muted/60',
            openItem.active ? 'border-amber-500/70' : 'border-border',
          )}
        >
          {openItem.evidence}
        </p>
      )}
    </Section>
  );
}
