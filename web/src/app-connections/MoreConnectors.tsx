import { Group, LinkRow } from '@/forms';
import { sectionById, type SectionId } from '@/routes';

const ITEMS = [
  ['home-assistant', 'Control lights, climate, scenes and home devices.'],
  ['web-search', 'Live web search providers and research sources.'],
  ['job-search', 'Search roles, hiring contacts and public company context.'],
  ['voice', 'Dictation and read-aloud speech providers.'],
  ['phone', 'Let bots place calls.'],
  ['whatsapp', 'Link a dedicated WhatsApp account so bots can message you.'],
  ['apple-health', 'Sync sleep and exercise from Apple Watch or Fitbit Air.'],
  ['computers', 'Run tools, browsers and coding agents on your own machines.'],
] as const;

export function MoreConnectors({
  query,
  go,
  showEmpty,
}: {
  query: string;
  go: (section: SectionId) => void;
  showEmpty: boolean;
}) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const visible = ITEMS.flatMap(([id, description]) => {
    const section = sectionById(id);
    if (!section) return [];
    const label = id === 'computers' ? 'Paired computers' : section.label;
    const text = [label, description, ...section.keywords].join(' ').toLowerCase();
    return words.every((word) => text.includes(word))
      ? [{ id, label, description, icon: section.icon }]
      : [];
  });
  if (!visible.length)
    return showEmpty ? (
      <p role="status" className="p-4 text-sm text-muted-foreground">
        No tools match that search.
      </p>
    ) : null;
  return (
    <Group title="Home, search and computers">
      {visible.map((item) => {
        const Icon = item.icon;
        return (
          <LinkRow
            key={item.id}
            label={
              <span className="inline-flex items-center gap-2">
                <Icon
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground"
                  strokeWidth={1.75}
                />
                <span>{item.label}</span>
              </span>
            }
            help={item.description}
            onClick={() => go(item.id)}
          />
        );
      })}
    </Group>
  );
}
