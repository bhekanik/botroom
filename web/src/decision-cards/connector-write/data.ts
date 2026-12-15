import { z } from '@/lib/zod-config';
import { int, list, maybe, text, type Job, type PolicyCard } from '@/data';

const Change = z.looseObject({ cell: text, before: text, after: text });
const ConnectorPayload = z.looseObject({
  kind: text,
  jobId: text,
  input: z.looseObject({
    kind: text,
    operation: text,
    account: text,
    preview: z.looseObject({
      summary: text,
      done: text,
      route: text,
      changes: list(Change),
      more: int,
    }),
    params: z
      .looseObject({ spreadsheet: z.string().optional().catch(undefined) })
      .optional()
      .catch(undefined),
  }),
});
const SHEET_ID = /^[A-Za-z0-9_-]{20,100}$/;
export type SheetChange = z.output<typeof Change>;
export type ConnectorWrite = {
  jobId: string;
  operation: string;
  account: string;
  summary: string;
  done: string;
  route: string;
  changes: SheetChange[];
  more: number;
  sheet: string | null;
};

export function connectorWrite(card: PolicyCard): ConnectorWrite | null {
  const parsed = ConnectorPayload.safeParse(card.payload);
  if (
    !parsed.success ||
    parsed.data.kind !== 'job' ||
    parsed.data.input.kind !== 'connector' ||
    !parsed.data.input.preview.summary
  )
    return null;
  const { jobId, input } = parsed.data;
  const id = input.params?.spreadsheet;
  return {
    jobId,
    operation: input.operation,
    account: input.account,
    ...input.preview,
    sheet: id && SHEET_ID.test(id) ? id : null,
  };
}

export type WriteRecord = {
  verb: string;
  what: string;
  detail?: string;
  next?: string;
  tone: 'done' | 'declined' | 'waiting';
};
const JobResult = maybe(z.looseObject({ exitCode: z.number().optional().catch(undefined) }));

export function writeRecord(
  write: ConnectorWrite,
  card: PolicyCard,
  job: Job | undefined,
): WriteRecord {
  const { summary, done } = write;
  if (card.status === 'denied')
    return { verb: 'You denied', what: summary, detail: 'Nothing was written.', tone: 'declined' };
  if (card.status === 'expired')
    return { verb: 'Timed out, not written', what: summary, tone: 'declined' };
  if (card.status === 'cancelled' || card.status === 'invalidated')
    return {
      verb: 'Not written',
      what: summary,
      detail: 'The request ended before it ran.',
      tone: 'declined',
    };
  if (job?.status === 'completed') return { verb: 'Done', what: done, tone: 'done' };
  if (job?.status === 'needs_review')
    return {
      verb: 'Check the sheet',
      what: summary,
      detail:
        'Botroom sent the change but didn’t hear how it ended, so it may or may not have been made.',
      next: 'Open the sheet and check these cells. If they aren’t right, ask your bot to make the change again.',
      tone: 'declined',
    };
  if (job?.status === 'failed' || job?.status === 'cancelled') {
    const exitCode = JobResult.safeParse(job.result).data?.exitCode;
    const ran = !!job.workerId && exitCode !== undefined && exitCode !== 0;
    return {
      verb: 'Not changed',
      what: summary,
      detail: ran
        ? 'Google reported a problem, so nothing was written. Your bot has the details.'
        : job.reason || 'It didn’t run, so nothing was written.',
      next: 'Ask your bot to make the change again. It will ask you to approve it first.',
      tone: 'declined',
    };
  }
  return { verb: 'You allowed', what: summary, detail: 'Writing to the sheet…', tone: 'waiting' };
}
