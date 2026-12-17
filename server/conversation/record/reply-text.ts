import { markUncheckedLinks } from '../result-links.ts';
import type { PiEntry, PiMessage } from '../record/pi-entry.ts';

const SILENT_OK = 'SILENT_OK';
const SLICE_CONTINUATION_RE =
  /Botroom slice \d+ of the person's request \(automatic continuation, not a new request\)/;
const BRIEF_STUB_RE =
  /^(?:SILENT_OK|(?:already (?:answered|replied|delivered|reported|sent|provided|shared|covered)\b.*)|(?:(?:verified|completed|done|recorded|logged|saved|finished|submitted|updated)(?: and (?:complete|completed|recorded|verified|done|logged|saved))?\.?)|(?:(?:comparison|research|task|work|outcome|summary|page|report|check|run) (?:is )?(?:completed|complete|done|recorded|verified|logged|finished|saved)(?: and (?:recorded|verified|saved|logged))?\.?)|(?:(?:still )?(?:waiting|awaiting)\b.{0,100}))$/i;

function textOf(message: PiMessage): string {
  return (
    Array.isArray(message.content) ? message.content : [{ type: 'text', text: message.content }]
  )
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function callsRunOutcome(message: PiMessage): boolean {
  return (
    Array.isArray(message.content) &&
    message.content.some((part) => part?.type === 'toolCall' && part.name === 'run_outcome')
  );
}

function isBriefStub(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed === SILENT_OK) return true;
  if (trimmed.length > 140 || /https?:\/\/|[£$€]\d|\?|\|/.test(trimmed)) return false;
  return BRIEF_STUB_RE.test(trimmed);
}

function isSliceBoundary(entry: PiEntry): boolean {
  return (entry.model || []).some(
    (message) => message.role === 'user' && SLICE_CONTINUATION_RE.test(textOf(message)),
  );
}

function selectSliceReply(
  slice: readonly PiEntry[],
  removed: ReadonlyMap<string, Parameters<typeof markUncheckedLinks>[1]>,
): { text: string; piEntryId: string } | null {
  const messages = slice.flatMap((entry) =>
    (entry.model || [])
      .filter((message) => message.role === 'assistant' && !message.errorMessage)
      .map((message) => ({
        entryId: String(entry.id),
        stopReason: message.stopReason,
        callsOutcome: callsRunOutcome(message),
        text: markUncheckedLinks(textOf(message), removed.get(String(entry.id)) ?? []).trim(),
      }))
      .filter((item) => item.text.length > 0),
  );
  if (!messages.length) return null;

  const finalMessages = messages.filter((item) => item.stopReason !== 'toolUse');
  const visibleFinal = finalMessages.filter((item) => item.text !== SILENT_OK);
  const preOutcome = messages
    .filter((item) => item.stopReason === 'toolUse' && item.callsOutcome && !isBriefStub(item.text))
    .at(-1);

  if (finalMessages.length) {
    const substantiveFinal = visibleFinal.filter((item) => !isBriefStub(item.text));
    const chosenFinal = substantiveFinal.length ? substantiveFinal : visibleFinal;
    const dedupedFinal: typeof chosenFinal = [];
    for (const item of chosenFinal) {
      if (!dedupedFinal.some((prev) => prev.text === item.text)) dedupedFinal.push(item);
    }
    const finalText = dedupedFinal.map((item) => item.text).join('\n\n');
    if (
      preOutcome &&
      (!finalText || (isBriefStub(finalText) && finalText.length < preOutcome.text.length))
    ) {
      return { text: preOutcome.text, piEntryId: preOutcome.entryId };
    }
    if (!finalText) return null;
    return { text: finalText, piEntryId: dedupedFinal.at(-1)!.entryId };
  }

  const fallback = messages.filter((item) => item.text !== SILENT_OK);
  if (!fallback.length) return null;
  return {
    text: fallback.map((item) => item.text).join('\n\n'),
    piEntryId: fallback.at(-1)!.entryId,
  };
}

export function selectTurnReply(
  turn: readonly PiEntry[],
  removed: ReadonlyMap<string, Parameters<typeof markUncheckedLinks>[1]>,
): { text: string; piEntryId: string } | null {
  const slices: PiEntry[][] = [[]];
  for (const entry of turn) {
    if (isSliceBoundary(entry)) slices.push([]);
    else slices.at(-1)!.push(entry);
  }
  const results = slices
    .map((slice) => selectSliceReply(slice, removed))
    .filter((item): item is { text: string; piEntryId: string } => item !== null);
  if (!results.length) return null;
  const substantive = results.filter((item) => !isBriefStub(item.text));
  return (substantive.length ? substantive : results).at(-1)!;
}
