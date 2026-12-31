import type { TSchema } from 'typebox';
import type { RunRow } from '../store/index.ts';
import type { Vault } from '../vault/index.ts';
import type { AppleHealth } from './apple-health/service.ts';
import type { Connectors } from './connectors.ts';
import type { AppConnections } from './managed/app-connections.ts';
import type { Mail } from './managed/mail.ts';
import type { McpServerManager } from './mcp/mcp-servers.ts';
import type { WhatsAppService } from './whatsapp/service.ts';
import type { ResolveWhatsAppMedia, SynthesizeWhatsAppVoiceNote } from './whatsapp/tools.ts';

export type AssertPrivateConnection = (
  account: string,
  context: { chatId: string; botIds: string[] },
) => void;
export type ToolChat = { id: string; lineage: string[] };
export type ToolBot = { id: string; name?: string };
export type ToolCapture = { run: RunRow; stopEpoch: number; route: string };
export type ToolFactory<Tool> = <Args>(
  name: string,
  description: string,
  parameters: TSchema,
  run: (
    args: Args,
    api: { taskId: string },
    ctx: { abortSignal?: AbortSignal },
    chat: ToolChat,
    bot: ToolBot,
    capture: ToolCapture,
  ) => unknown,
  listed: boolean,
  route?: (args: Record<string, unknown>, chat: ToolChat, bot: ToolBot) => string,
) => Tool;
export type TodoOperation = {
  id: string;
  status: string;
  result: { error?: string; [field: string]: unknown } | null;
  waitingJob?: string | null;
};
export type ToolCallDecision =
  | { decision: string; reason?: string; cardId?: string; card?: { id: string } | null }
  | null
  | undefined;
export type ConnectorToolDeps = {
  suppliedLocalTools?: { readTodos(args: unknown): unknown } | null;
  todoOperations: {
    start(
      args: unknown,
      chat: ToolChat,
      taskId: string,
      run: RunRow,
    ): Promise<TodoOperation | null>;
  };
  execution: {
    canReadTodos(account: string, chatId: string, botId: string, lineage: string[]): boolean;
    job(jobId: string): { status: string } | null | undefined;
  };
  store: { run(chatId: string): RunRow | undefined };
  zone: () => string;
  connectors: Pick<Connectors, 'read' | 'servesNow'>;
  accountOf: (chat: ToolChat) => string;
  browserTabs: {
    read(
      args: unknown,
      context: { chat: ToolChat; bot: ToolBot; account: string; taskId: string; run: RunRow },
    ): unknown;
  };
  mail: Pick<Mail, 'accounts' | 'search' | 'read'>;
  stopEpochs: { get(chatId: string): number | undefined };
  policy: {
    decideToolCall(call: {
      name: string;
      args: Record<string, unknown>;
      chatId: string;
      botId: string;
      account: string;
      principals: string[];
      rootRunId: string;
      trust: Record<string, unknown>;
      requestKey: string;
      deadline: number;
      review?: {
        words: string;
        title: string;
        reason: string;
        destination: string;
      };
    }): ToolCallDecision;
  };
  trustOfRoot: (rootRunId: string) => Record<string, unknown>;
  appConnections: Pick<AppConnections, 'read' | 'write' | 'connected' | 'readyForRead'>;
  mcpServers?: McpServerManager | null;
  vault?: Vault;
  appleHealth?: AppleHealth | null;
  whatsapp?: WhatsAppService | null;
  resolveWhatsAppMedia?: ResolveWhatsAppMedia | null;
  synthesizeWhatsAppVoiceNote?: SynthesizeWhatsAppVoiceNote | null;
  publicOrigin?: () => string | null;
  assertPrivate?: AssertPrivateConnection | null;
  scheduledRoot: (rootRunId: string) => unknown;
  initiativeRoot: (rootRunId: string) => unknown;
  heartbeatRoot?: (rootRunId: string) => unknown;
  inboxOffer: (account: string, chatId: string, mailboxes: readonly string[]) => string | null;
  readonly continuations: {
    inlineExternal(kind: string, id: string): unknown;
    watchExternal(kind: string, id: string, chatId: string, run: RunRow | undefined): unknown;
  };
};
