import { spreadsheetId, sheetLink } from '../../../workers/protocol/connector-registry.ts';
import { z } from 'zod';
import type { PiEntry, PiPart } from '../record/pi-entry.ts';

export type ArtifactObservation = {
  url: string;
  text: string;
  source: string;
  entryId: string;
  runId: string;
};
const Arguments = z.object({
  jobId: z.string().optional(),
  url: z.string().optional(),
  spreadsheet: z.string().optional(),
  spreadsheetId: z.string().optional(),
  action: z.object({ type: z.string(), op: z.string().optional() }).optional(),
});
const Observed = z.object({
  ok: z.boolean().optional(),
  status: z.string().optional(),
  url: z.string().optional(),
  text: z.string().optional(),
  truncated: z.boolean().optional(),
  nextOffset: z.number().nullable().optional(),
});
type Call = { name: string; args: z.infer<typeof Arguments>; runId: string; mutation: boolean };

export function artifactKey(value: string | null | undefined): string | null {
  if (!value || value.length > 2048) return null;
  try {
    const url = new URL(value.replace(/[.,;:!?)\]}]+$/, ''));
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    url.hash = '';
    try {
      return sheetLink(spreadsheetId(url.href));
    } catch {}
    return url.href.replace(/\/$/, '');
  } catch {
    return null;
  }
}

export const artifactLinks = (evidence: string): string[] => [
  ...new Set(
    [...evidence.matchAll(/https?:\/\/[^\s<>"'`)\]]+/gi)]
      .map((match) => artifactKey(match[0]))
      .filter((url): url is string => !!url),
  ),
];

export function artifactObservations(
  entries: readonly PiEntry[],
  runIds: ReadonlySet<string>,
): ArtifactObservation[] {
  const calls = new Map<string, Call>();
  const pendingMutations = new Set<string>();
  const opened = new Map<string, string>();
  const observations = new Map<string, ArtifactObservation>();
  let runId: string | null = null;
  for (const entry of entries) {
    if (entry.kind === 'botroom.input') {
      runId = entry.data?.runId && runIds.has(entry.data.runId) ? entry.data.runId : null;
      if (!runId) {
        opened.clear();
        observations.clear();
      }
    }
    if (!runId) continue;
    if (entry.kind === 'botroom.steer') {
      opened.clear();
      observations.clear();
    }
    for (const message of entry.model ?? []) {
      if (
        message.role === 'assistant' &&
        (message.stopReason === undefined || message.stopReason === 'toolUse') &&
        Array.isArray(message.content)
      )
        for (const part of message.content) {
          if (part.type === 'toolCall' && part.id && part.name) {
            const parsed = Arguments.safeParse(part.arguments);
            const action = parsed.success ? parsed.data.action : undefined;
            const mutation =
              part.name === 'google_sheets_update' ||
              (part.name === 'cloud_action' &&
                (!parsed.success ||
                  (action?.type !== 'screenshot' &&
                    (action?.type !== 'browse' ||
                      !['open', 'read', 'locate', 'back'].includes(action.op ?? '')))));
            if (mutation) {
              pendingMutations.add(`${runId}:${part.id}`);
              opened.clear();
              observations.clear();
            }
            if (parsed.success || mutation)
              calls.set(part.id, {
                name: part.name,
                args: parsed.success ? parsed.data : {},
                runId,
                mutation,
              });
          }
        }
      if (message.role !== 'toolResult' || !message.toolCallId) continue;
      const call = calls.get(message.toolCallId);
      if (!call || call.name !== message.toolName) continue;
      calls.delete(message.toolCallId);
      if (call.mutation) {
        pendingMutations.delete(`${call.runId}:${message.toolCallId}`);
        opened.clear();
        observations.clear();
      }
      if (call.runId !== runId) continue;
      const text =
        typeof message.content === 'string'
          ? message.content
          : (message.content ?? [])
              .filter((part: PiPart) => part.type === 'text')
              .map((part) => part.text ?? '')
              .join('\n');
      let value: z.infer<typeof Observed> | null = null;
      try {
        const parsed = Observed.safeParse(JSON.parse(text.split('\n', 1)[0]!));
        if (parsed.success) value = parsed.data;
      } catch {}
      if (call.name === 'cloud_action') {
        const action = call.args.action;
        const job = call.args.jobId ?? '';
        const previous = opened.get(job);
        if (action?.type === 'screenshot') continue;
        for (const [url, observation] of observations)
          if (observation.source === job) observations.delete(url);
        if (action?.type !== 'browse' || message.isError || value?.ok !== true) {
          opened.delete(job);
          continue;
        }
        const url = artifactKey(value.url);
        if (action.op === 'open') {
          if (url) opened.set(job, url);
          else opened.delete(job);
          continue;
        }
        if (action.op !== 'read') {
          opened.delete(job);
          continue;
        }
        if (
          !url ||
          previous !== url ||
          value.truncated === true ||
          !value.text?.trim() ||
          value.text.length > 32_000
        )
          continue;
        observations.set(url, {
          url,
          text: value.text,
          source: job,
          entryId: String(entry.id),
          runId,
        });
      } else if (call.name === 'web_read' || call.name === 'sheet_read') {
        let url = artifactKey(call.args.url ?? call.args.spreadsheet);
        if (!url && call.name === 'sheet_read') {
          try {
            url = artifactKey(sheetLink(spreadsheetId(call.args.spreadsheet)));
          } catch {}
        }
        if (!url) continue;
        observations.delete(url);
        if (message.isError || value?.status !== 'ok' || value.truncated === true) continue;
        const body = call.name === 'web_read' ? value.text : text;
        if (
          call.name === 'web_read' &&
          (value.nextOffset !== null || artifactKey(value.url) !== url)
        )
          continue;
        if (!body?.trim() || body.length > 32_000) continue;
        observations.set(url, {
          url,
          text: body,
          source: call.name,
          entryId: String(entry.id),
          runId,
        });
      }
    }
  }
  return pendingMutations.size ? [] : [...observations.values()];
}
