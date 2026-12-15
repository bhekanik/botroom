import type { CSSProperties } from 'react';
import { Face } from '@/workspace-context';
import { FaceSchema, seededFace, botAccentVars } from '@/faces';
import { groupTitle, type Group } from '@/data';
import { useWorkspace } from '@/workspace-context';

export function GroupFaces({ bots, size }: { bots: string[]; size: number }) {
  const shown = bots.slice(0, 2);
  if (!shown.length)
    return (
      <span
        aria-hidden
        className="shrink-0 rounded-full bg-accent"
        style={{ width: size, height: size }}
      />
    );
  if (shown.length === 1) return <Face botId={shown[0]!} size={size} decorative />;
  const small = Math.round(size * 0.78);
  return (
    <span
      aria-hidden
      className="relative inline-block shrink-0"
      style={{ width: size, height: size }}
    >
      <span className="absolute top-0 left-0">
        <Face botId={shown[0]!} size={small} decorative />
      </span>
      <span className="absolute right-0 bottom-0">
        <Face botId={shown[1]!} size={small} decorative />
      </span>
    </span>
  );
}

export function useGroupAccent(group: Group | undefined): CSSProperties | undefined {
  const { faces } = useWorkspace();
  if (!group || group.bots.length !== 1) return undefined;
  const botId = group.bots[0]!;
  const candidate = faces.get(botId);
  const face = candidate && FaceSchema.safeParse(candidate).success ? candidate : seededFace(botId);
  return botAccentVars(face.color);
}

export function useGroupTitle(group: Group | undefined): string {
  const { state } = useWorkspace();
  if (!group) return 'Group';
  return groupTitle(group, (id) => state.bots.find((bot) => bot.id === id)?.name ?? 'A bot');
}
