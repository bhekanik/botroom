import { getV1, postV1 } from '@/data/api';
import {
  parseComputerEnrollment,
  parseComputerEnrollmentProgress,
  parseComputerBoundaryChecked,
  parseComputerRevoked,
  parseComputerAccessChanged,
  parseComputerToolsChanged,
  parseJobAccepted,
  parseJobCancelled,
  parseJobEvents,
  parseNativeSessionResetDone,
  parseBotComputerLease,
  parseBotComputerActed,
  parseBotComputerControl,
  parseBotComputerTakeoverDismissed,
  parseBotComputerReleased,
  parseBotComputerStopped,
  parseBotComputerActions,
  parseBotComputerClearReceipt,
  parsePrivateRangeChanged,
} from '../../../contracts/generated/client.generated.mjs';
import type {
  BotComputerAcquire,
  BotComputerAction,
  BotComputerClear,
  BotComputerDismissTakeover,
  BotComputerHandback,
  BotComputerRelease,
  BotComputerTakeover,
  ComputerAccess,
  ComputerEnroll,
  ComputerTools,
  ComputerToolsUndo,
  JobSubmit,
  NativeSessionReset,
  PrivateRangeSet,
} from '../../../contracts/generated/api-types.generated.ts';

const part = encodeURIComponent;
const computer = (workerId: string) => `/api/v1/computers/${part(workerId)}`;
const chat = (chatId: string) => `/api/v1/chats/${part(chatId)}`;
const bot = (botId: string) => `/api/v1/bots/${part(botId)}`;

export const enrollComputer = async (input: ComputerEnroll) =>
  parseComputerEnrollment(await postV1('/api/v1/computers/enrollments', input));
export const readComputerEnrollment = async (enrollmentId: string, signal?: AbortSignal) =>
  parseComputerEnrollmentProgress(
    await getV1(`/api/v1/computers/enrollments/${part(enrollmentId)}`, signal),
  );
export const checkComputerBoundary = async (workerId: string) =>
  parseComputerBoundaryChecked(await postV1(`${computer(workerId)}/boundary-check`, {}));
export const revokeComputer = async (workerId: string) =>
  parseComputerRevoked(await postV1(`${computer(workerId)}/revoke`, {}));
export const setComputerAccess = async (workerId: string, access: ComputerAccess['access']) =>
  parseComputerAccessChanged(
    await postV1(`${computer(workerId)}/access`, { access } satisfies ComputerAccess),
  );
export const setComputerTools = async (workerId: string, input: ComputerTools) =>
  parseComputerToolsChanged(await postV1(`${computer(workerId)}/tools`, input));
export const undoComputerTools = async (workerId: string, id: number) =>
  parseComputerToolsChanged(
    await postV1(`${computer(workerId)}/tools/undo`, { id } satisfies ComputerToolsUndo),
  );

export const submitJob = async (chatId: string, input: JobSubmit) =>
  parseJobAccepted(await postV1(`${chat(chatId)}/jobs`, input));
export const cancelJob = async (jobId: string) =>
  parseJobCancelled(await postV1(`/api/v1/jobs/${part(jobId)}/cancel`, {}));
export const readJobEvents = async (jobId: string, after: number, signal?: AbortSignal) =>
  parseJobEvents(
    await getV1(
      `/api/v1/jobs/${part(jobId)}/events?${new URLSearchParams({ after: String(after) })}`,
      signal,
    ),
  );
export const resetNativeSession = async (chatId: string, input: NativeSessionReset) =>
  parseNativeSessionResetDone(await postV1(`${chat(chatId)}/native-sessions/reset`, input));

export const acquireBotComputer = async (chatId: string, requestId: string) =>
  parseBotComputerLease(
    await postV1(`${chat(chatId)}/bot-computer/acquire`, {
      requestId,
    } satisfies BotComputerAcquire),
  );
export const actOnBotComputer = async (chatId: string, input: BotComputerAction) =>
  parseBotComputerActed(await postV1(`${chat(chatId)}/bot-computer/actions`, input), input);
export const releaseBotComputer = async (chatId: string, input: BotComputerRelease) =>
  parseBotComputerReleased(await postV1(`${chat(chatId)}/bot-computer/release`, input));
export const takeOverBotComputer = async (chatId: string, input: BotComputerTakeover) =>
  parseBotComputerControl(await postV1(`${chat(chatId)}/bot-computer/takeover`, input));
export const handBackBotComputer = async (chatId: string, input: BotComputerHandback) =>
  parseBotComputerControl(await postV1(`${chat(chatId)}/bot-computer/handback`, input));
export const dismissTakeoverBotComputer = async (
  chatId: string,
  input: BotComputerDismissTakeover,
) =>
  parseBotComputerTakeoverDismissed(
    await postV1(`${chat(chatId)}/bot-computer/dismiss-takeover`, input),
  );
export const stopBotComputer = async (botId: string) =>
  parseBotComputerStopped(await postV1(`${bot(botId)}/computer/stop`, {}));
export const readBotComputerActions = async (botId: string, limit: number, signal?: AbortSignal) =>
  parseBotComputerActions(
    await getV1(
      `${bot(botId)}/computer/actions?${new URLSearchParams({ limit: String(limit) })}`,
      signal,
    ),
  );
export const clearBotComputer = async (botId: string, input: BotComputerClear) =>
  parseBotComputerClearReceipt(await postV1(`${bot(botId)}/computer/clear`, input));
export const setBotComputerPrivateRange = async (botId: string, input: PrivateRangeSet) =>
  parsePrivateRangeChanged(await postV1(`${bot(botId)}/computer/private-range`, input));
