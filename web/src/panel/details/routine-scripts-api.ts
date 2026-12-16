import { queryOptions } from '@tanstack/react-query';
import { getV1, postV1 } from '@/data';
import type {
  BotRoutineScriptDeleted,
  BotRoutineScriptDetail,
  BotRoutineScripts,
  RoutineScriptRecord,
  RoutineScriptSummary,
} from '../../../../contracts/generated/api-types.generated.ts';

export type { RoutineScriptRecord, RoutineScriptSummary };

export const routineScriptsKey = (botId: string) => ['routine-scripts', botId] as const;

export const routineScriptDetailKey = (botId: string, name: string) =>
  ['routine-scripts', botId, name] as const;

export async function listBotRoutineScripts(
  botId: string,
  signal?: AbortSignal,
): Promise<BotRoutineScripts> {
  const raw = (await getV1(`/api/v1/bots/${encodeURIComponent(botId)}/routine-scripts`, signal)) as
    | Partial<BotRoutineScripts>
    | null
    | undefined;
  return {
    botId: typeof raw?.botId === 'string' ? raw.botId : botId,
    scripts: Array.isArray(raw?.scripts) ? raw.scripts : [],
  };
}

export async function readBotRoutineScript(
  botId: string,
  name: string,
  signal?: AbortSignal,
): Promise<BotRoutineScriptDetail> {
  return (await getV1(
    `/api/v1/bots/${encodeURIComponent(botId)}/routine-scripts/${encodeURIComponent(name)}`,
    signal,
  )) as BotRoutineScriptDetail;
}

export async function deleteBotRoutineScript(
  botId: string,
  name: string,
): Promise<BotRoutineScriptDeleted> {
  return (await postV1(
    `/api/v1/bots/${encodeURIComponent(botId)}/routine-scripts/${encodeURIComponent(name)}/delete`,
    {},
  )) as BotRoutineScriptDeleted;
}

export async function resetBotRoutineScriptState(
  botId: string,
  name: string,
): Promise<BotRoutineScriptDetail> {
  return (await postV1(
    `/api/v1/bots/${encodeURIComponent(botId)}/routine-scripts/${encodeURIComponent(name)}/reset-state`,
    {},
  )) as BotRoutineScriptDetail;
}

export const routineScriptsQuery = (botId: string) =>
  queryOptions({
    queryKey: routineScriptsKey(botId),
    queryFn: ({ signal }) => listBotRoutineScripts(botId, signal),
    staleTime: 10_000,
  });

export const routineScriptDetailQuery = (botId: string, name: string) =>
  queryOptions({
    queryKey: routineScriptDetailKey(botId, name),
    queryFn: ({ signal }) => readBotRoutineScript(botId, name, signal),
    staleTime: 10_000,
  });
