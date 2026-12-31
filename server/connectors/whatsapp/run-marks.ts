import { createHash } from 'node:crypto';

const MARK = '#';

const digest = (text: string) =>
  createHash('sha256').update(text.replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 16);

export const TOOL_MARK = `${MARK}tool-`;

export const toolMark = (runId: string, text: string): string =>
  `${runId}${TOOL_MARK}${digest(text)}`;

export const partMark = (runId: string, text: string, part: number): string =>
  `${runId}${MARK}part-${digest(text)}-${part}`;

export const acknowledgementMark = (rootRunId: string, text: string): string =>
  `wa-ack${MARK}${rootRunId}-${digest(text)}`;

export const BOT_POLL = 'poll:';

export const runOfMark = (runId: string): string => runId.split(MARK)[0]!;
