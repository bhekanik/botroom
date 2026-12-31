import {
  MessageSchema,
  type Message,
  type ProvenanceSource,
  type SentFile,
  type WorkspaceState,
} from '@/data';
import { coordinatorInput } from '../../../contracts/display/transcript-input';
import {
  parseMessageTarget,
  parseMessageQuote,
} from '../../../contracts/generated/client.generated.mjs';
import type {
  MessageTarget,
  MessageQuote,
} from '../../../contracts/generated/api-types.generated.ts';
import type { EntryId } from './message-actions';
import type { MediaSignatures } from './reply-media';

export type Keyed = Message & {
  messageKey: string;
  retried: boolean;
  entryId: EntryId;
  runId: string | null;
  edited: boolean;
  superseded: boolean;
  media?: MediaSignatures;
  favicons?: MediaSignatures;
  provenance?: ProvenanceSource[];
  anchor?: string;
  callSummaryId?: string;
  messageTarget?: MessageTarget;
  replyTo?: MessageQuote;
  sentFiles?: readonly SentFile[];
};

function optionalTarget(input: unknown): MessageTarget | undefined {
  try {
    return input === undefined ? undefined : parseMessageTarget(input);
  } catch {
    return undefined;
  }
}
function optionalQuote(input: unknown): MessageQuote | undefined {
  try {
    return input === undefined ? undefined : parseMessageQuote(input);
  } catch {
    return undefined;
  }
}

export const RESET_ENTRY = 'pi.reset';

export function messageKeys(view: WorkspaceState['view']): Keyed[] {
  const entries = view?.entries ?? [];
  const replaced = new Map<string, boolean>();
  for (const entry of entries) {
    const data = entry.kind === 'botroom.input' ? entry.data : null;
    if (data?.retryOf)
      replaced.set(data.retryOf, replaced.get(data.retryOf) === true || data.edited);
  }
  const endedSlices = new Set(
    entries.flatMap((entry) =>
      entry.kind === 'botroom.input' &&
      entry.data?.continues &&
      entry.data.after &&
      entry.data.keepPreviousReply !== true
        ? [entry.data.after]
        : [],
    ),
  );
  const sliceNotes = new Set<string>();
  if (endedSlices.size) {
    let current: string | null = null;
    for (const entry of entries) {
      if (entry.kind === 'botroom.input' && entry.data?.runId) current = entry.data.runId;
      if (
        current &&
        endedSlices.has(current) &&
        entry.kind !== 'botroom.input' &&
        entry.model.some(
          (message) =>
            message.role === 'assistant' &&
            message.content.some((part) => part.type === 'text' && part.text?.trim()),
        )
      ) {
        for (const id of [...sliceNotes]) if (id.startsWith(`${current}:`)) sliceNotes.delete(id);
        sliceNotes.add(`${current}:${entry.id}`);
      }
    }
  }
  const hiddenNotes = new Set([...sliceNotes].map((id) => id.slice(id.indexOf(':') + 1)));
  let runId: string | null = null;
  return entries.flatMap((entry): Keyed[] => {
    if (coordinatorInput(entry)) {
      if (entry.data?.runId) runId = entry.data.runId;
      return [];
    }
    if (hiddenNotes.has(String(entry.id))) return [];
    if (entry.kind === RESET_ENTRY) {
      const note = entry.model[0];
      return note
        ? [
            {
              ...MessageSchema.parse({
                role: 'handoff',
                content: note.content,
                timestamp: note.timestamp,
              }),
              messageKey: JSON.stringify([entry.id, 0]),
              retried: false,
              entryId: entry.id,
              runId: null,
              edited: false,
              superseded: false,
            },
          ]
        : [];
    }
    const data =
      entry.kind === 'botroom.input' ||
      entry.kind === 'botroom.steer' ||
      entry.kind === 'botroom.schedule-reply'
        ? entry.data
        : null;
    const retried = data?.retryOf != null && !data.edited;
    if (data?.runId && entry.kind !== 'botroom.schedule-reply') runId = data.runId;
    const run = entry.kind === 'botroom.schedule-reply' ? (data?.runId ?? null) : runId;
    const roles = entry.model.map((message) => message.role);
    const lastReply = entry.provenance ? roles.lastIndexOf('assistant') : -1;
    const journalRow = entry.kind === 'botroom.input' ? 0 : roles.lastIndexOf('assistant');
    return entry.model.map((message, index) => {
      const superseded =
        run !== null &&
        replaced.has(run) &&
        !message.errorMessage &&
        (message.role === 'assistant' || (message.role === 'user' && replaced.get(run) === true));
      return {
        ...message,
        messageTarget: optionalTarget(message.messageTarget),
        replyTo: message.role === 'user' ? optionalQuote(data?.replyTo) : undefined,
        ...(message.role === 'user' && data?.attachments?.length
          ? { sentFiles: data.attachments }
          : {}),
        messageKey: JSON.stringify([entry.id, index]),
        retried,
        entryId: entry.id,
        runId: run,
        edited: data?.edited === true,
        superseded,
        media: entry.media,
        favicons: entry.favicons,
        ...(index === lastReply ? { provenance: entry.provenance } : {}),
        ...(entry.kind === 'botroom.schedule-reply' &&
        data?.origin === 'call' &&
        data.callId &&
        index === 0
          ? { callSummaryId: data.callId }
          : {}),
        ...(entry.journalEntryId && index === journalRow
          ? { anchor: `entry-${entry.journalEntryId}` }
          : {}),
      };
    });
  });
}
