import type { BotRosterApplication } from '../application/index.ts';
import type { MessageInteractionApplication } from '../application/index.ts';

import type { DecisionApplication, BotNotificationsApplication } from '../application/index.ts';

import type {
  DeviceApplication,
  CallsApplication,
  MeetingsApplication,
  PeopleApplication,
  OutboundPhoneApplication,
} from '../application/index.ts';

import { type Context } from 'hono';

import { HTTPException } from 'hono/http-exception';
import { CONTRACT_VERSION } from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import { ApplicationFailure } from '../access/index.ts';
import type { ChatApplication } from '../application/index.ts';

import type { ConversationApplication } from '../application/index.ts';
import type { BotApplication } from '../application/index.ts';
import type {
  AttentionApplication,
  PushApplication,
  AboutYouApplication,
  KnowledgeApplication,
  SkillApplication,
} from '../application/index.ts';
import type { ComputerApplication } from '../application/index.ts';

import type {
  TrustApplication,
  VaultApplication,
  AccountApplication,
  ScheduleApplication,
  WebhookApplication,
  HeartbeatApplication,
  RoutineScriptsApplication,
  WorkControlApplication,
  DreamApplication,
  ProviderApplication,
} from '../application/index.ts';

import type { SettingsApplication } from '../application/index.ts';

import type {
  ChatActions,
  GroupApplication,
  LibraryApplication,
  PageApplication,
  WorkspaceApplication,
} from '../application/index.ts';

type DecisionMethods = {
  recheckApproval?: DecisionApplication['recheckApproval'];
  decideApproval?: (principal: Principal, approvalId: string, input: unknown) => Promise<unknown>;
  stopRun?: (principal: Principal, runId: string, input: unknown) => Promise<unknown>;
  approvalView?: (principal: Principal, approvalId: string) => unknown;
  receipt?: (principal: Principal, operationId: string) => unknown;
};
type SearchMethods = {
  search?: (principal: Principal, query: Record<string, string | undefined>) => unknown;
  searchEvent?: (principal: Principal, input: unknown) => unknown;
};
export type Application = ChatApplication &
  Partial<MessageInteractionApplication> &
  DecisionMethods &
  SearchMethods &
  Partial<ConversationApplication> &
  Partial<BotApplication> &
  Partial<AttentionApplication> &
  Partial<PushApplication> &
  Partial<AboutYouApplication & KnowledgeApplication & SkillApplication> &
  Partial<
    ScheduleApplication &
      WebhookApplication &
      HeartbeatApplication &
      RoutineScriptsApplication &
      DreamApplication &
      WorkControlApplication
  > &
  Partial<ComputerApplication> &
  Partial<TrustApplication & VaultApplication & AccountApplication> &
  Partial<ProviderApplication> &
  Partial<SettingsApplication> &
  Partial<
    ChatActions & GroupApplication & LibraryApplication & PageApplication & WorkspaceApplication
  > &
  Partial<DeviceApplication> &
  Partial<CallsApplication> &
  Partial<MeetingsApplication> &
  Partial<PeopleApplication> &
  Partial<OutboundPhoneApplication> &
  Partial<BotNotificationsApplication> &
  Partial<BotRosterApplication> & {
    connectPresence?: (principal: Principal, mode: string) => () => void;
  };
type Bindings = { principal?: Principal; revalidate?: () => Promise<boolean> };
export type Environment = { Bindings: Bindings; Variables: { requestId: string } };
export function createRouteContext(application: Application) {
  const meta = (requestId: string, position = application.position()) => ({
    requestId,
    contractVersion: CONTRACT_VERSION,
    ...(position ?? {}),
  });
  const principal = (value: Principal | undefined): Principal => {
    if (!value) throw new ApplicationFailure('operation_denied', 'No authenticated account.');
    return value;
  };
  const uniqueQuery = (url: string, allowed: readonly string[]) => {
    const query: Record<string, string> = {};
    for (const [key, value] of new URL(url).searchParams) {
      if (!allowed.includes(key) || key in query)
        throw new ApplicationFailure('invalid_input', 'Unsupported query.');
      query[key] = value;
    }
    return query;
  };
  const noQuery = (url: string) => {
    if (new URL(url).search) throw new ApplicationFailure('invalid_input', 'Unsupported query.');
  };
  const jsonBody = async (c: Context<Environment>): Promise<unknown> => {
    if (c.req.header('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json')
      throw new HTTPException(415);
    try {
      return await c.req.json();
    } catch {
      throw new ApplicationFailure('invalid_input', 'Request body must be JSON.');
    }
  };
  const reply = (c: Context<Environment>, data: unknown, status: 200 | 201 | 202 = 200) =>
    c.json({ data, meta: meta(c.get('requestId')) }, status);
  return { application, meta, principal, uniqueQuery, noQuery, jsonBody, reply };
}
export type HttpRouteContext = ReturnType<typeof createRouteContext>;
