import type { TSchema, Type as TypeBuilder } from '@earendil-works/pi-ai';
import type { BotRow, Store } from '../store/index.ts';
import type { CreateBotInput } from './bot-admin.ts';
import type { BotNames } from './bot-names.ts';
import { settingTools } from './setting-tools.ts';
import { siblingBotId } from './sibling-bot.ts';
import type { SettingToolDeps } from './setting-tools.ts';

type ToolChat = { id: string; parentId?: string | null };
type ToolCapture = { run?: { id: string } | null };
type ToolFactory<Tool> = <Args>(
  name: string,
  description: string,
  parameters: TSchema,
  run: (
    args: Args,
    api: { taskId: unknown },
    ctx: unknown,
    chat: ToolChat,
    bot: BotRow,
    capture: ToolCapture,
  ) => unknown,
  listed?: boolean,
) => Tool;
type ChatVisibility = {
  policy(botId: string): unknown;
  access(): unknown;
  preferences(botId: string): unknown;
  schedules(schedules: { botId: string; chatId: string }[]): unknown;
  proposals(proposals: { chatId: string }[]): unknown;
};
type SettingCard = { id: string; status: string };
export type BotToolDeps<Tool> = {
  tool: ToolFactory<Tool>;
  Type: typeof TypeBuilder;
  store: Pick<Store, 'settings' | 'run' | 'bots' | 'bot' | 'db'>;
  privacy: {
    botUsableIn(chatId: string, botId: string): boolean;
    ownsBot(account: string, botId: string): boolean;
  };
  botNames: Pick<BotNames, 'formerNames' | 'renameSelf'>;
  preferences: {
    change(
      input: { botId: string; setting: string; value?: unknown },
      actor: string,
      requester: { account: string },
    ): unknown;
  };
  ordinarySettings: readonly string[];
  trustSettings: readonly string[];
  readonly botSettings: SettingToolDeps<Tool>['botSettings'] & {
    list(requester: { account: string; botId: string }): unknown;
  };
  readonly draftSetting: SettingToolDeps<Tool>['draftSetting'];
  skills: { discovery(runId: string | undefined, botId: string): unknown };
  cloud: { manager: { enabled: boolean } };
  accountOf: (chat: ToolChat) => string;
  visibleIn: (chat: ToolChat) => ChatVisibility;
  appGuide: (account: string) => unknown;
  appOrigin?: string;
  createBot: (input: CreateBotInput, account: string) => unknown;
  readonly userRequests: { list(chatId: string, account: string): unknown };
  readonly automation: {
    list(): { botId: string; chatId: string }[];
    proposals(): { chatId: string }[];
  };
  readonly settingCards: {
    list(chatId: string): SettingCard[];
    request(input: { chatId: string; requestId: string; timezone?: string }): SettingCard;
  } & SettingToolDeps<Tool>['settingCards'];
};

export function botTools<Tool>(deps: BotToolDeps<Tool>) {
  const {
    tool,
    Type,
    store,
    privacy,
    botNames,
    preferences,
    skills,
    cloud,
    accountOf,
    visibleIn,
    appGuide,
    appOrigin,
    createBot,
  } = deps;
  const chatUrlOf = (botId: string): string | null => {
    const origin = appOrigin?.trim();
    if (!origin) return null;
    try {
      const parsed = new URL(origin);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      return `${parsed.origin}/b/${encodeURIComponent(botId)}`;
    } catch {
      return null;
    }
  };
  return {
    appStatus: [
      tool(
        'app_status',
        'Read actual Botroom settings, this bot’s schedules, supported controls and limitations before helping with app setup. This does not grant authority or change settings.',
        Type.Object({}),
        (_args, _api, _ctx, chat, bot) => {
          const visible = visibleIn(chat);
          const botChatUrl = chatUrlOf(bot.id);
          return {
            settings: store.settings(),
            ...(botChatUrl
              ? {
                  botChatUrl,
                  replyLinkTemplate: `${botChatUrl}?draft=<url-encoded reply>`,
                }
              : {}),
            appGuide: appGuide(accountOf(chat)),
            userRequests: deps.userRequests.list(chat.id, accountOf(chat)),
            skills: skills.discovery(store.run(chat.id)?.id, bot.id),
            permissions: visible.policy(bot.id),
            access: visible.access(),
            preferences: visible.preferences(bot.id),
            changeableSettings: privacy.ownsBot(accountOf(chat), bot.id)
              ? deps.botSettings.list({ account: accountOf(chat), botId: bot.id })
              : [],
            schedules: visible.schedules(deps.automation.list().filter((s) => s.botId === bot.id)),
            pendingSchedules: visible.proposals(
              deps.automation.proposals().filter((p) => p.chatId === chat.id),
            ),
            pendingSettingCards: deps.settingCards
              .list(chat.id)
              .filter((card) => card.status === 'pending'),
            controls: {
              settings:
                'change_setting changes an ordinary setting from changeableSettings when the person asks in their own message here; audit and Undo appear in chat. propose_setting drafts an inline card in this chat for trust-boundary changes (computer access, auto-review, approval rules, which bots use a secret, deleting a secret, monthly limits, household sharing), turning Apple Health on/off (apple_health), or opening a specific Settings section directly inline (open_settings for app connections, Home Assistant, provider sign-ins, pairing a computer, voice, web search, skills, or safety) so the person never has to hunt through Settings manually. New keys and passwords go through request_credential; new permissions through propose_permission or propose_access.',
              timezone:
                'change_setting timezone for a known intended timezone. request_workspace_timezone asks missing intent inline.',
              schedules:
                'propose_schedule saves what the person asked for in their own message at once, with Pause in chat. After the run reads outside content it saves only a plain reminder, and anything else shows an approval card. Shapes: once, interval (optionally on days between start and end), daily, weekly, monthly. manage_schedule list/pause/resume/edit/delete/fold: your own schedules change at once with Undo in chat when the person asks in their own message; another bot’s become one approval card that person confirms here. Only the person a schedule runs as can change it. No event triggers. People also edit, pause and delete in the bot panel’s Details.',
              memory:
                'remember saves a note after knowledge_search; knowledge_read and knowledge_source read one. People correct, forget, share and export notes in the bot panel Memory tab.',
              aboutYou:
                'remember_about_you saves what the person tells you about themselves to their own About you (Settings → About you: edit, pin, delete, export, on/off). Every one of their bots reads it, only in their private chats, never in shared or group chats.',
              responsibility: 'set_responsibility, audited with Undo',
              permissions:
                'propose_permission and propose_access prepare exact human review; Settings → Safety and the bot panel Trust tab list, test, edit and revoke rules and additional typed executor scopes',
              model:
                'set_model chooses from inspected entitled options, strongest first; set_bots_model puts every bot the person owns, and new bots, on one model with one Undo; composer remains an alternative',
              nativeApprovals: 'Exact-action in-chat cards; owner only',
            },
            limitations: {
              cloud: cloud.manager.enabled
                ? 'Enabled; bot grants and budget still apply'
                : 'Disabled server-side; no in-app enablement/grant editor. Needs separately authorized credentials and budget.',
              browserOnWorkers: 'No browser-control worker operation is implemented',
              protectedLogin: cloud.manager.enabled
                ? 'Use browse secret_fill on a protected computer with an authorized saved credential; no per-fill approval'
                : 'Requires an enabled bot computer; never enter secrets in chat',
              pushNotifications: 'Unavailable; scheduled replies appear in Botroom',
              permissionChanges:
                'No bot tool applies a grant, a key or another trust-boundary change, or approves its own actions; propose_setting only drafts a card the person applies',
            },
          };
        },
        true,
      ),
    ],
    roster: [
      tool(
        'list_bots',
        'List existing bots, their former names and responsibilities.',
        Type.Object({}),
        (_args, _api, _ctx, chat) =>
          store
            .bots()
            .filter((b) => privacy.botUsableIn(chat.id, b.id))
            .map((b) => {
              const chatUrl = chatUrlOf(b.id);
              const responsibility =
                b.instructions.length > 360
                  ? `${b.instructions.slice(0, 359).trimEnd()}…`
                  : b.instructions;
              return {
                id: b.id,
                name: b.name,
                ...(chatUrl ? { chatUrl } : {}),
                formerNames: botNames.formerNames(b.id),
                responsibility,
              };
            }),
        true,
      ),
      tool(
        'create_bot',
        'Create a persistent bot. Reuse an existing bot if it already has this job. Defaults to your current model.',
        Type.Object({
          name: Type.String({ minLength: 1, maxLength: 80 }),
          instructions: Type.String({ minLength: 1, maxLength: 16000 }),
        }),
        (args: { name: string; instructions: string }, _api, _context, chat, bot) =>
          createBot({ ...args, provider: bot.provider, model: bot.model }, accountOf(chat)),
      ),
    ],
    self: [
      tool(
        'set_responsibility',
        'Change your own responsibility when the person asks in this chat. To keep team boundaries clear, you may also pass botId to propose a new responsibility for another bot owned by the same account; that always waits for the person to approve it on a card, and so does a change to your own in a run the person did not start or a task another bot gave you. This edits the <responsibility> section; it is audited and reversible and never changes permissions, secrets, or spend limits. The person sees the exact change with Undo.',
        Type.Object({
          instructions: Type.String({ minLength: 1, maxLength: 16000 }),
          botId: Type.Optional(
            Type.String({
              minLength: 1,
              maxLength: 120,
              description: 'Optional sibling bot ID owned by the same account. Omit for yourself.',
            }),
          ),
        }),
        (args: { instructions: string; botId?: string }, _api, _ctx, chat, bot) => {
          const account = accountOf(chat);
          const targetBotId = siblingBotId(
            { store, privacy },
            { account, chatId: chat.id, actingBotId: bot.id },
            args.botId,
          );
          return preferences.change(
            { botId: targetBotId, setting: 'responsibility', value: args.instructions },
            'bot',
            { account },
          );
        },
        true,
      ),
      tool(
        'rename_self',
        'Rename yourself, only when the user asks you to in this conversation (“rename yourself to Butler”). Never on delegated, scheduled or other bots’ requests, and never another bot. Your old name stays a former name, so messages to it still reach you. The user sees the change with Undo.',
        Type.Object(
          { name: Type.String({ minLength: 1, maxLength: 80 }) },
          { additionalProperties: false },
        ),
        (args: { name: string }, _api, _ctx, chat, bot, capture) =>
          botNames.renameSelf({
            chat,
            bot,
            run: capture.run,
            name: args.name,
            account: accountOf(chat),
          }),
        true,
      ),
    ],
    preferences: settingTools({
      tool,
      Type,
      db: store.db,
      ordinary: deps.ordinarySettings,
      trust: deps.trustSettings,
      accountOf,
      ownsBot: (account, botId) => privacy.ownsBot(account, botId),
      get botSettings() {
        return deps.botSettings;
      },
      get draftSetting() {
        return deps.draftSetting;
      },
      get settingCards() {
        return deps.settingCards;
      },
    }),
    timezone: [
      tool(
        'request_workspace_timezone',
        'Offer a workspace timezone setting card in this conversation. Only the human can save it. A supplied timezone is an untrusted draft, never an applied setting. Use instead of sending the user to Settings.',
        Type.Object({ timezone: Type.Optional(Type.String({ maxLength: 100 })) }),
        (args: { timezone?: string }, api, _ctx, chat) => {
          const card = deps.settingCards.request({
            chatId: chat.id,
            requestId: `setting-${api.taskId}`,
            timezone: args.timezone,
          });
          return {
            ...card,
            status: card.status === 'pending' ? 'needs_input' : card.status,
            notice:
              'The user can save the setting right here. Do not claim it changed before they answer, or send them elsewhere.',
          };
        },
        true,
      ),
    ],
  };
}
