import {
  PUBLISH_PAGE_DESCRIPTION,
  PAGE_LIST_DESCRIPTION,
  onePageSource,
  publishPage,
  listPages,
} from './page-tools.ts';
import type { PublishPageArgs } from './page-tools.ts';
import { readPagePath } from './page-path-source.ts';
import type { PageExecution } from './page-path-source.ts';
import { PAGE_LIMITS } from './pages.ts';
import type { Pages } from './pages.ts';
import { normalizeLabel } from '../trust/index.ts';
import type { TSchema, Type as TypeBuilder } from '@earendil-works/pi-ai';

type ToolChat = { id: string; lineage: string[] };
type ToolCapture = { run: { id: string; rootRunId: string } };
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
    capture: ToolCapture,
  ) => unknown,
  listed?: boolean,
  route?: undefined,
  effect?: { kind: 'pure_local_read' },
) => Tool;
type RootTrust = { untrusted?: unknown; labels?: unknown; [key: string]: unknown };
type PageToolDeps = {
  pages: Pages;
  execution: PageExecution;
  store: { run(chatId: string): { deadline: number } | null | undefined };
  vault: { redactor(account: string): ((text: string) => string) | null };
  accountOf: (chat: ToolChat) => string;
  trustOfRoot: (rootRunId: string) => RootTrust;
};

export function pageTools<Tool>({
  tool,
  Type,
  deps,
}: {
  tool: ToolFactory<Tool>;
  Type: typeof TypeBuilder;
  deps: PageToolDeps;
}) {
  const { pages, execution, store, vault, accountOf, trustOfRoot } = deps;
  return [
    tool(
      'publish_page',
      PUBLISH_PAGE_DESCRIPTION,
      Type.Object(
        {
          title: Type.String({ minLength: 1, maxLength: PAGE_LIMITS.titleChars }),
          markdown: Type.Optional(
            Type.String({ minLength: 1, maxLength: PAGE_LIMITS.documentBytes }),
          ),
          html: Type.Optional(Type.String({ minLength: 1, maxLength: PAGE_LIMITS.documentBytes })),
          path: Type.Optional(
            Type.String({
              minLength: 1,
              maxLength: 1000,
              description:
                'A folder (with an index.html) or one .html or .md file in your home on your computer.',
            }),
          ),
          computer: Type.Optional(
            Type.String({
              minLength: 1,
              maxLength: 160,
              description: 'With path: the name of the computer, when you have more than one.',
            }),
          ),
          page: Type.Optional(
            Type.String({
              minLength: 1,
              maxLength: 64,
              description:
                'The id of a page you published earlier, to add a version behind the same link.',
            }),
          ),
          keep: Type.Optional(
            Type.Boolean({
              description:
                'true only when the person asked for the page to be kept, so it does not expire.',
            }),
          ),
        },
        { additionalProperties: false },
      ),
      async (args: PublishPageArgs & { path?: string }, api, _ctx, chat, bot, capture) => {
        onePageSource(args);
        const read =
          args.path === undefined
            ? null
            : await readPagePath({
                execution,
                path: args.path,
                computer: args.computer,
                account: accountOf(chat),
                botId: bot.id,
                chatId: chat.id,
                principals: [...chat.lineage, bot.id],
                requestId: `page-${api.taskId}`,
                deadline: store.run(chat.id)?.deadline,
                trust: trustOfRoot(capture.run.rootRunId),
              });
        const trust = trustOfRoot(capture.run.rootRunId);
        const marked =
          trust.untrusted === true || normalizeLabel(trust.labels).integrity === 'untrusted';
        return publishPage(
          pages,
          { ...args, ...read?.source },
          {
            account: accountOf(chat),
            botId: bot.id,
            chatId: chat.id,
            runId: capture.run.id,
            marked,
            redact: vault.redactor(accountOf(chat)),
            left: read?.left,
          },
        );
      },
    ),
    tool(
      'page_list',
      PAGE_LIST_DESCRIPTION,
      Type.Object({}, { additionalProperties: false }),
      (_args, _api, _ctx, chat, bot) =>
        listPages(pages, { account: accountOf(chat), botId: bot.id }),
      true,
      undefined,
      { kind: 'pure_local_read' },
    ),
  ];
}
