import type { Static, TSchema, Type as TypeBuilder } from '@earendil-works/pi-ai';
import type { ChatRow, RunRow } from '../store/index.ts';
import type { AboutYou } from './about-you.ts';
import { PEOPLE_LIMITS } from './people.ts';
import type { PeopleStore } from './people.ts';

type ToolCapture = { run: RunRow; taskId: string; stopEpoch: number };
type ToolHandler<Args> = (
  args: Args,
  api: { taskId: string },
  context: unknown,
  chat: ChatRow,
  bot: { id: string },
  capture: ToolCapture,
) => unknown;
type ToolFactory<Tool> = <Schema extends TSchema>(
  name: string,
  description: string,
  parameters: Schema,
  execute: ToolHandler<Static<Schema>>,
  safe?: boolean,
) => Tool;

export function peopleTools<Tool>({
  tool,
  Type,
  deps,
}: {
  tool: ToolFactory<Tool>;
  Type: typeof TypeBuilder;
  deps: {
    accountOf(chat: ChatRow): string;
    aboutYou: Pick<AboutYou, 'applies'>;
    people?: Pick<PeopleStore, 'lookup' | 'list' | 'upsert'>;
    humanTurn(chat: ChatRow): boolean;
    assertKnowledgeCapture(chat: ChatRow, capture: ToolCapture, resource: string): void;
    live: { touch(): void };
  };
}): Tool[] {
  const { accountOf, aboutYou, people, humanTurn, assertKnowledgeCapture, live } = deps;
  return [
    tool(
      'people_lookup',
      "Look up people in the person's shared People directory by name, nickname, alias, or relationship (e.g. 'sister', 'boss'). Private chats only.",
      Type.Object(
        {
          query: Type.Optional(
            Type.String({
              maxLength: 120,
              description:
                'Name, alias, or relationship to search for. Omit to list recent people.',
            }),
          ),
        },
        { additionalProperties: false },
      ),
      (args, _api, _context, chat) => {
        const account = accountOf(chat);
        const { used, reason } = aboutYou.applies(chat.id, account);
        if (!used)
          throw new Error(
            reason === 'off'
              ? 'The person turned About you off.'
              : 'People cards are only available in private chats.',
          );
        if (!people) return { people: [] };
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        return {
          people: query ? people.lookup(account, query) : people.list(account).slice(0, 20),
        };
      },
      true,
    ),
    tool(
      'people_remember',
      "Save or update a person card in the person's shared People directory (name, relationship, aliases, notes) grounded in what they told you. Shared across all of their bots in private chats only.",
      Type.Object(
        {
          id: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
          displayName: Type.String({ minLength: 1, maxLength: PEOPLE_LIMITS.displayName }),
          relationship: Type.Optional(Type.String({ maxLength: PEOPLE_LIMITS.relationship })),
          aliases: Type.Optional(
            Type.Array(Type.String({ minLength: 1, maxLength: PEOPLE_LIMITS.alias }), {
              maxLength: PEOPLE_LIMITS.aliases,
            }),
          ),
          notes: Type.Optional(Type.String({ maxLength: PEOPLE_LIMITS.notes })),
        },
        { additionalProperties: false },
      ),
      (args, _api, _context, chat, bot, capture) => {
        if (!humanTurn(chat))
          throw new Error(
            "People cards are saved only from the person's own message to you, not in delegated or scheduled work.",
          );
        const account = accountOf(chat);
        const { used, reason } = aboutYou.applies(chat.id, account);
        if (!used)
          throw new Error(
            reason === 'off'
              ? 'The person turned About you off. Nothing was saved.'
              : 'People cards are only saved in private chats.',
          );
        assertKnowledgeCapture(chat, capture, 'remember');
        if (!people) throw new Error('People directory is unavailable.');
        const saved = people.upsert(account, {
          id: args.id,
          displayName: args.displayName,
          relationship: args.relationship,
          aliases: args.aliases,
          notes: args.notes,
          origin: 'bot',
          botId: bot.id,
          chatId: chat.id,
        });
        live.touch();
        return { saved: true, created: saved.created, person: saved.person };
      },
      true,
    ),
  ];
}
