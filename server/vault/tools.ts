import type { DatabaseSync } from 'node:sqlite';
import type { TSchema, Type as TypeBuilder } from '@earendil-works/pi-ai';
import type {
  ActiveRun,
  CredentialRequestInput,
  CredentialRequests,
} from './credential-requests.ts';
import type { Vault } from './vault.ts';

type ToolChat = { id: string };
type ToolFactory<Tool> = <Args>(
  name: string,
  description: string,
  parameters: TSchema,
  run: (
    args: Args,
    api: { taskId: unknown },
    ctx: unknown,
    chat: ToolChat,
    bot: { id: string },
  ) => unknown,
  listed: boolean,
) => Tool;
type VaultToolDeps = {
  store: { db: DatabaseSync; run(chatId: string): ActiveRun | null | undefined };
  credentialRequests: CredentialRequests;
  vault: Vault;
  accountOf: (chat: ToolChat) => string;
  onCardRequested?: (chatId: string) => void;
  continuations: {
    watchExternal(
      kind: string,
      id: string,
      chatId: string,
      run: ActiveRun | null | undefined,
    ): unknown;
    inlineExternal(kind: string, id: string): unknown;
  };
};

export function vaultTools<Tool>({
  tool,
  Type,
  deps,
}: {
  tool: ToolFactory<Tool>;
  Type: typeof TypeBuilder;
  deps: VaultToolDeps;
}) {
  const { store, credentialRequests, vault, accountOf } = deps;
  return {
    requestCredential: [
      tool(
        'request_credential',
        'Ask the person for a credential you don\'t have, through a secure input card in this chat. Check list_secrets first. Give a short purpose and where it will be used. Pass retention: "one_time" for short-lived MFA/TOTP/SMS verification codes or one-off secrets that must never be saved to the vault (held in memory only, consumed once, and immediately wiped). Whenever you are filling a browser sign-in or MFA form on your protected computer, read the page controls first and pass autoFill: { jobId, host, steps } (fill { op: "fill", field, target } and click { op: "click", target } steps in order, up to 6 steps) so Botroom fills and submits the page deterministically the instant the person taps Submit—before waking you on the post-submit page. When the person asks to enter credentials or a code, call this tool immediately instead of only describing it. Give howTo only when the person must find or create the requested details somewhere else: the https page and 1 to 4 short steps naming the exact setting and least access needed. Omit it for details the person already knows. Do not restate the form fields as setup steps or ask the person to do the bot’s task. Give each field a hint saying what the value looks like, such as "40-character token starting with ghp_" (to hint a single value, pass one field named value). The person types the value straight into their secure card; you never see it, and it is not in the chat. Returns needs_input: end your turn, and Botroom tells you when it is submitted. Then use it by name: {{secret:name}} in computer_run commands, or as job_search’s credential for a Firecrawl key. Never ask for a credential in a message.',
        Type.Object(
          {
            name: Type.String({ minLength: 1, maxLength: 48, pattern: '^[a-z][a-z0-9_]*$' }),
            label: Type.String({ minLength: 1, maxLength: 80 }),
            purpose: Type.String({
              minLength: 1,
              maxLength: 300,
              description:
                'The bot action that needs this input. Write from your perspective: I will [action] using the details you provide. The card separately tells the person what to enter. Do not mix the person’s input steps with your own next action, suggest that an example is a supplied value, or claim that the input was already received.',
            }),
            retention: Type.Optional(
              Type.Union([Type.Literal('until_removed'), Type.Literal('one_time')]),
            ),
            fields: Type.Optional(
              Type.Array(
                Type.Object(
                  {
                    name: Type.String({ pattern: '^[a-z][a-z0-9_]*$', maxLength: 32 }),
                    label: Type.String({ minLength: 1, maxLength: 80 }),
                    secret: Type.Optional(Type.Boolean()),
                    hint: Type.Optional(
                      Type.String({
                        minLength: 1,
                        maxLength: 80,
                        description:
                          'What the value looks like, shown as the input placeholder. Plain text.',
                      }),
                    ),
                  },
                  { additionalProperties: false },
                ),
                { minItems: 1, maxItems: 4 },
              ),
            ),
            use: Type.Object(
              {
                hosts: Type.Optional(Type.Array(Type.String({ maxLength: 253 }), { maxItems: 8 })),
                commands: Type.Optional(
                  Type.Array(Type.String({ maxLength: 64 }), { maxItems: 8 }),
                ),
              },
              { additionalProperties: false },
            ),
            autoFill: Type.Optional(
              Type.Object(
                {
                  jobId: Type.String({ minLength: 1, maxLength: 200 }),
                  host: Type.String({ minLength: 4, maxLength: 253 }),
                  steps: Type.Array(
                    Type.Union([
                      Type.Object(
                        {
                          op: Type.Literal('fill'),
                          field: Type.String({ minLength: 1, maxLength: 32 }),
                          target: Type.String({ minLength: 1, maxLength: 200 }),
                        },
                        { additionalProperties: false },
                      ),
                      Type.Object(
                        {
                          op: Type.Literal('click'),
                          target: Type.String({ minLength: 1, maxLength: 200 }),
                        },
                        { additionalProperties: false },
                      ),
                    ]),
                    { minItems: 1, maxItems: 6 },
                  ),
                },
                { additionalProperties: false },
              ),
            ),
            howTo: Type.Optional(
              Type.Object(
                {
                  url: Type.String({
                    maxLength: 500,
                    pattern: '^https://',
                    description: 'The https page where the person gets the credential.',
                  }),
                  steps: Type.Array(Type.String({ minLength: 1, maxLength: 160 }), {
                    minItems: 1,
                    maxItems: 4,
                    description: 'Short plain-text steps, no markup.',
                  }),
                },
                { additionalProperties: false },
              ),
            ),
          },
          { additionalProperties: false },
        ),
        (args: CredentialRequestInput, api, _ctx, chat) => {
          store.db.exec('BEGIN IMMEDIATE');
          try {
            const run = store.run(chat.id);
            const card = credentialRequests.request(
              args,
              chat.id,
              String(api.taskId),
              run,
              accountOf(chat),
            );
            if (card.status === 'already_available') {
              store.db.exec('COMMIT');
              return card;
            }
            deps.continuations.watchExternal('credential', card.id, chat.id, run);
            if (card.status !== 'pending') deps.continuations.inlineExternal('credential', card.id);
            store.db.exec('COMMIT');
            if (card.status === 'pending') {
              try {
                deps.onCardRequested?.(chat.id);
              } catch {}
            }
            const { fingerprint: _fingerprint, ...visible } = card;
            return {
              ...visible,
              status: card.status === 'pending' ? 'needs_input' : card.status,
              notice: card.autoFillArmed
                ? 'The person enters it in the secure card in this chat; you never see it. Botroom will immediately fill and submit the armed browser steps when they submit, then wake you on the resulting page. Do not ask for it in a message, poll, or repeat the request. End your turn.'
                : 'The person enters it in the secure card in this chat; you never see it. Do not ask for it in a message, poll, or repeat the request. Continue independent authorized work, then end your turn.',
            };
          } catch (error) {
            store.db.exec('ROLLBACK');
            throw error;
          }
        },
        true,
      ),
    ],
    listSecrets: [
      tool(
        'list_secrets',
        "List the secrets you may use: name, label, purpose, fields and declared use (hosts and programs), when last used. Never values. Use a secret as {{secret:name}} in a computer_run command (for read-only HTTPS API calls to a declared host, run one plain curl -q --noproxy '*' call per request with {{secret:name}} inline and no wrapper scripts, variables, pipes or heredocs), or as job_search’s credential when it is the Firecrawl key.",
        Type.Object({}),
        (_args, _api, _ctx, chat, bot) => ({
          secrets: vault
            .listFor(accountOf(chat), bot.id)
            .map(({ botIds: _botIds, allBots: _allBots, readable, ...s }) => ({
              ...s,
              usable: readable,
            })),
        }),
        true,
      ),
    ],
  };
}
