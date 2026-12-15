import type { LabelsInput } from '../trust/index.ts';
import type { CallArgs, CrossingSubject, RequestTrust, ToolCallRequest } from './policy-records.ts';
import { toolCallLabels } from './tool-sinks.ts';
import type { Crossing } from './tool-sinks.ts';

type SubjectRequest = Pick<ToolCallRequest, 'name' | 'chatId' | 'botId' | 'account' | 'grants'> & {
  args: CallArgs;
  trust: RequestTrust;
};

export function toolSubject(
  { name, args, chatId, botId, account, grants = null, trust }: SubjectRequest,
  crossing: Crossing,
  labels: LabelsInput = toolCallLabels(name, crossing, trust.labels, args),
): CrossingSubject & { labels: string } {
  return {
    id: null,
    chatId,
    botId,
    requester: account,
    ...(Array.isArray(grants) ? { grants } : {}),
    labels: JSON.stringify(labels),
    untrusted: trust.untrusted === true ? 1 : 0,
    unattended: trust.unattended === true ? 1 : 0,
    queueUnattended: trust.unattended === true,
  };
}
