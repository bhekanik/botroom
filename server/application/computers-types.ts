import type { z } from 'zod';
import type {
  BotComputerDismissTakeover,
  BotComputerHandback,
  BotComputerRelease,
  BotComputerTakeover,
  PrivateRangeSet,
} from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import type { PersonView } from '../computers/index.ts';

export type ComputerDependencies = {
  assertPrincipal: (principal: Principal) => Promise<void>;
  seeChat: (principal: Principal, chatId: string) => void;
  seeBot: (principal: Principal, botId: string) => void;
  mayWorkIn: (principal: Principal, chatId: string) => void;
  botOfChat: (chatId: string) => string | null;
  chatOfJob: (jobId: string) => string | null;
  ownsComputer: (principal: Principal, workerId: string) => void;
  ownsBot: (principal: Principal, botId: string) => void;
  effect: (
    action: string,
    resource: string | undefined,
    scope: { chatId?: string; botId?: string },
  ) => void;
  enroll: (
    principal: Principal,
    input: { capabilities: string[]; botIds: string[]; access?: string },
  ) => unknown;
  enrollmentProgress: (principal: Principal, enrollmentId: string) => unknown;
  checkBoundary: (workerId: string) => Promise<unknown>;
  revoke: (workerId: string) => unknown;
  setAccess: (principal: Principal, workerId: string, access: string) => unknown;
  setTools: (
    principal: Principal,
    input: { workerId: string; tools: string[]; expectedRevision: number },
  ) => unknown;
  undoTools: (principal: Principal, input: { workerId: string; id: number }) => unknown;
  submitJob: (
    principal: Principal,
    chatId: string,
    input: { requestId: string; job: Record<string, unknown> },
  ) => unknown;
  cancelJob: (jobId: string) => unknown;
  jobEvents: (jobId: string, after: number) => unknown[];
  resetSession: (
    chatId: string,
    input: { engine: string; workspaceId: string; confirmed: true },
  ) => unknown;
  acquire: (principal: Principal, chatId: string, requestId: string) => Promise<unknown>;
  act: (
    principal: Principal,
    chatId: string,
    input: { jobId: string; action: Record<string, unknown> },
  ) => unknown;
  release: (
    principal: Principal,
    chatId: string,
    input: z.infer<typeof BotComputerRelease>,
  ) => Promise<unknown>;
  takeover: (
    principal: Principal,
    chatId: string,
    input: z.infer<typeof BotComputerTakeover>,
  ) => Promise<unknown>;
  handback: (
    principal: Principal,
    chatId: string,
    input: z.infer<typeof BotComputerHandback>,
  ) => Promise<unknown>;
  dismissTakeover: (
    principal: Principal,
    chatId: string,
    input: z.infer<typeof BotComputerDismissTakeover>,
  ) => unknown;
  stopBotComputer: (principal: Principal, botId: string) => Promise<unknown>;
  clearBotComputer: (principal: Principal, botId: string, operationId: string) => Promise<unknown>;
  setPrivateRange: (
    principal: Principal,
    botId: string,
    input: z.infer<typeof PrivateRangeSet>,
  ) => Promise<unknown>;
  still: (botId: string) => { mimeType: string; bytes: Uint8Array } | null;
  actionsOf: (botId: string, limit: number) => unknown[];
  personView: (principal: Principal, chatId: string) => PersonView;
};
