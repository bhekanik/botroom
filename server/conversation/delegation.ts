const MAX_DELEGATION_DEPTH = 3;

export const DELEGATION_REFUSALS = Object.freeze({
  cycle: 'Delegation cycle blocked.',
  depth: `Maximum delegation depth is ${MAX_DELEGATION_DEPTH}.`,
});

export function childRefusal(
  chat: { lineage: string[]; botId: string },
  targetBotId: string,
): keyof typeof DELEGATION_REFUSALS | null {
  if ([...chat.lineage, chat.botId].includes(targetBotId)) return 'cycle';
  if (chat.lineage.length >= MAX_DELEGATION_DEPTH) return 'depth';
  return null;
}

export const delegationStillAuthorized = ({
  decision,
  parentRun,
  status,
  now,
}: {
  decision: string;
  parentRun: { deadline?: number | null } | null | undefined;
  status: string | null | undefined;
  now: number;
}) =>
  decision === 'allow' && Boolean(parentRun) && parentRun!.deadline! > now && status === 'running';
