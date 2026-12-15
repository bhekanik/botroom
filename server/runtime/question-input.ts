import { createHash } from 'node:crypto';
import type { RunRow } from '../store/index.ts';
import type { PiEntry } from '../conversation/index.ts';
import type { ToolsInput } from './wire/tools-options.ts';

export function currentQuestionInput(
  deps: Pick<ToolsInput, 'contextScope'> & {
    attachments: Pick<
      ToolsInput['attachments'],
      'latestSteering' | 'acceptedInput' | 'matchesInput'
    >;
  },
  originOf: (runId: string) => string | undefined,
  personWords: (rootRunId: string) => boolean,
) {
  return (chatId: string, run: RunRow, account: string, entries: readonly PiEntry[]) => {
    const latest = deps.attachments.latestSteering(chatId, run.id);
    const receipt = deps.attachments.acceptedInput(chatId, latest?.requestId ?? run.requestId);
    if (!receipt || receipt.runId !== run.id || receipt.chatId !== chatId) return null;
    if (receipt.kind === 'botroom.steer') {
      if (
        receipt.account !== account ||
        receipt.rootRunId !== run.rootRunId ||
        receipt.deadline !== run.deadline ||
        receipt.scope !== deps.contextScope(chatId) ||
        !personWords(run.rootRunId)
      )
        return null;
    } else if (originOf(run.id) !== 'owner' || !personWords(run.rootRunId)) return null;
    const entry = entries.findLast((entry) => deps.attachments.matchesInput(receipt, entry));
    const message = entry?.model?.find((message) => message.role === 'user');
    if (!message) return null;
    const text = Array.isArray(message.content)
      ? message.content
          .filter((part) => part.type === 'text')
          .map((part) => part.text)
          .join('')
      : message.content;
    if (!text || createHash('sha256').update(text).digest('hex') !== receipt.inputHash) return null;
    return text;
  };
}
