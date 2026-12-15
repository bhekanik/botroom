import type { PiEntry, PiMessage } from '../record/pi-entry.ts';

export type CheckpointWork = {
  id: string;
  revision: number;
  title: unknown;
  doneWhen: unknown;
  nextAction?: unknown;
};
export type CheckpointConstraint = { id: string; text: unknown };
export type CheckpointApproval = { id: string; status: string; kind: unknown };
export type CheckpointDecision = {
  id: string;
  text: string;
  sourceEntryId: string | null;
  cardId?: string;
};
export type Checkpoint = {
  decisions: CheckpointDecision[];
  constraints: Array<{ id: string; text: string }>;
  openWork: Array<{
    id: string;
    revision: number;
    title: string;
    doneWhen: string;
    nextAction: string | null;
  }>;
  identifiers: string[];
};
export type CheckpointInput = {
  entries?: readonly PiEntry[];
  messages?: readonly PiMessage[];
  openWork?: readonly CheckpointWork[];
  constraints?: readonly CheckpointConstraint[];
  approvals?: readonly CheckpointApproval[];
};

const CAPS = Object.freeze({ decisions: 30, identifiers: 40, text: 240 });
const clip = (text: unknown) =>
  String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, CAPS.text);

const IDENTIFIER =
  /\b\d{4}-\d{2}-\d{2}\b|[£$€]\s?\d[\d,]*(?:\.\d+)?|\b[A-Z]{2,}[-_]?\d{2,}[A-Z0-9-]*\b|#\d{2,}\b/g;

export const contentText = (content: PiMessage['content']): string =>
  typeof content === 'string'
    ? content
    : (content ?? [])
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('\n');

export function exactIdentifiers(messages: readonly PiMessage[] = []): string[] {
  const found = new Set<string>();
  for (const message of messages) {
    if (message.role !== 'user' && message.role !== 'assistant') continue;
    for (const match of contentText(message.content).match(IDENTIFIER) ?? [])
      found.add(match.replace(/\s+/g, ''));
  }
  return [...found].slice(-CAPS.identifiers);
}

type SavedNoteArguments = { note?: { title?: unknown }; title?: unknown } | undefined;

function decisionsIn(
  entries: readonly PiEntry[],
  approvals: readonly CheckpointApproval[],
): CheckpointDecision[] {
  const saved = entries.flatMap((entry) =>
    (entry.model ?? []).flatMap((message) =>
      message.role !== 'assistant' || typeof message.content === 'string'
        ? []
        : message
            .content!.filter((part) => part.type === 'toolCall' && part.name === 'remember')
            .map((part) => ({
              text: `Saved a note: ${clip((part.arguments as SavedNoteArguments)?.note?.title ?? (part.arguments as SavedNoteArguments)?.title)}`,
              sourceEntryId: String(entry.id),
            })),
    ),
  );
  const decided = approvals.map((card) => ({
    text: `Approval ${card.status}: ${clip(card.kind)}`,
    sourceEntryId: null,
    cardId: card.id,
  }));
  return [...saved, ...decided]
    .slice(-CAPS.decisions)
    .map((decision, index) => ({ id: `D${index + 1}`, ...decision }));
}

export function buildCheckpoint({
  entries = [],
  messages = [],
  openWork = [],
  constraints = [],
  approvals = [],
}: CheckpointInput = {}): Checkpoint {
  return {
    decisions: decisionsIn(entries, approvals),
    constraints: constraints.map((row) => ({ id: row.id, text: clip(row.text) })),
    openWork: openWork.map((item) => ({
      id: item.id,
      revision: item.revision,
      title: clip(item.title),
      doneWhen: clip(item.doneWhen),
      nextAction: item.nextAction ? clip(item.nextAction) : null,
    })),
    identifiers: exactIdentifiers(messages),
  };
}

const bullets = <Row>(rows: readonly Row[], line: (row: Row) => string) =>
  rows.length ? rows.map((row) => `- ${line(row)}`).join('\n') : '- (none)';

export function renderCheckpoint(checkpoint: Checkpoint): string {
  return `Earlier parts of this conversation are not in front of you. They are stored, and you can search and read them with journal_search and journal_read.

## Checkpoint (taken from Botroom's records, not written by a model)
Decisions:
${bullets(checkpoint.decisions, (d) => `[${d.id}] ${d.text}${d.sourceEntryId ? ` (entry ${d.sourceEntryId})` : ''}`)}
Constraints in force:
${bullets(checkpoint.constraints, (c) => `[${c.id}] ${c.text}`)}
Open work:
${bullets(checkpoint.openWork, (w) => `[${w.id} r${w.revision}] ${w.title}; done when: ${w.doneWhen}${w.nextAction ? `; next: ${w.nextAction}` : ''}`)}
Exact identifiers: ${checkpoint.identifiers.length ? checkpoint.identifiers.join(', ') : '(none)'}`;
}

export const SUMMARY_HEADINGS = Object.freeze(['## Goal', '## Key Decisions', '## Next Steps']);

export function auditSummary(prose: string, checkpoint: Checkpoint): string[] {
  const missing: string[] = [];
  for (const heading of SUMMARY_HEADINGS)
    if (!prose.includes(heading)) missing.push(`heading ${heading}`);
  for (const item of checkpoint.openWork)
    if (!prose.includes(item.id)) missing.push(`open work ${item.id}`);
  for (const rule of checkpoint.constraints)
    if (!prose.includes(rule.id)) missing.push(`constraint ${rule.id}`);
  for (const identifier of checkpoint.identifiers)
    if (!prose.replace(/\s+/g, '').includes(identifier)) missing.push(`identifier ${identifier}`);
  return missing;
}
