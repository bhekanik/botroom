import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib';
import { Group, StatusDot } from '@/forms';
import { rowStatus, STATE_TONE, providerState, type VoiceProvider } from '@/voice';

const KIND_LABEL: Record<string, string> = {
  call: 'Live calls',
  tts: 'Read aloud',
  stt: 'Dictation',
};
const rowClass =
  'flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors duration-[120ms] hover:bg-accent/70 focus-visible:-outline-offset-2';

export function ChosenProviders({
  providers,
  onOpen,
}: {
  providers: VoiceProvider[];
  onOpen: (id: string) => void;
}) {
  return (
    <Group title="Your choices">
      {(['call', 'tts', 'stt'] as const).map((kind) => {
        const chosen = providers.find((provider) => provider.kind === kind && provider.isDefault);
        if (!chosen) return null;
        return (
          <button
            key={kind}
            type="button"
            data-chosen={kind}
            onClick={() => onOpen(chosen.id)}
            aria-label={`${KIND_LABEL[kind]}: ${chosen.label}. Open settings`}
            className={rowClass}
          >
            <StatusDot tone={STATE_TONE[providerState(chosen.state)]} />
            <span className="min-w-0 flex-1 truncate text-base max-md:whitespace-normal">
              {KIND_LABEL[kind]}
            </span>
            <span className="shrink-0 text-sm text-muted-foreground max-md:max-w-1/2 max-md:text-right max-md:wrap-anywhere">
              {chosen.label}
            </span>
            <ChevronRight
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground"
              strokeWidth={1.75}
            />
          </button>
        );
      })}
    </Group>
  );
}

export function ProviderList({
  providers,
  onOpen,
}: {
  providers: VoiceProvider[];
  onOpen: (id: string) => void;
}) {
  const sections: { kind: string; title: string }[] = [
    { kind: 'call', title: 'Live call engines' },
    { kind: 'tts', title: 'Read aloud' },
    { kind: 'stt', title: 'Dictation' },
  ];
  return (
    <div className="flex flex-col gap-6">
      {sections.map(({ kind, title }) => {
        const items = providers.filter((provider) => provider.kind === kind);
        if (items.length === 0) return null;
        return (
          <Group key={kind} title={title}>
            {items.map((provider) => (
              <button
                key={provider.id}
                type="button"
                data-provider={provider.id}
                onClick={() => onOpen(provider.id)}
                aria-label={`${provider.label}, ${KIND_LABEL[provider.kind] ?? provider.kind}: ${rowStatus(provider)}. Open settings`}
                className={cn(rowClass, 'min-h-12')}
              >
                <StatusDot tone={STATE_TONE[providerState(provider.state)]} />
                <span className="min-w-0 flex-1 truncate text-base">{provider.label}</span>
                <span
                  className={cn(
                    'shrink-0 text-sm',
                    provider.isDefault ? 'font-medium text-foreground' : 'text-muted-foreground',
                  )}
                >
                  {rowStatus(provider)}
                </span>
                <ChevronRight
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground"
                  strokeWidth={1.75}
                />
              </button>
            ))}
          </Group>
        );
      })}
    </div>
  );
}
