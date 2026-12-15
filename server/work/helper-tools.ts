import { createHash } from 'node:crypto';
import { HELPER_MODES, assertReportTypes, helperSteer } from './bounded-helpers.ts';
import { DelegationBackstopError } from './delegated-run-records.ts';
import { waitingHelper } from './helper-start.ts';
import { HELPER_MODEL_GUIDANCE } from './helper-roles.ts';
import { runningHelpersOf, steerableHelper } from './helper-views.ts';
import { HELPER_LIMITS } from '../tools/index.ts';
import { redactDeep } from '../vault/index.ts';
import type { WorkToolOptions } from './work-tool-contracts.ts';

export function helperTools<Tool extends object>({ tool, Type, deps }: WorkToolOptions<Tool>) {
  const {
    accountOf,
    isTaskRoot,
    helpers,
    stopEpochs,
    store,
    submit,
    vault,
    helperStarts,
    requestableModel,
    personRequested,
  } = deps;
  return [
    tool(
      'helper_run',
      `Start a helper: a hidden context that does one job for you, with your tools and permissions (never more) on the model you choose. It gets the person's own words, your brief, your steps so far in this request and the checklist. It cannot reach the person; when it needs them, its report comes back to you. By default it works in the background: this call returns at once with status started, and its report comes back to this conversation by itself when it ends, so do not wait for it, poll it or do the same work. Use mode inline only for a job expected to take under a minute; then the report is returned here. ${HELPER_MODEL_GUIDANCE}`,
      Type.Object(
        {
          task: Type.String({
            minLength: 1,
            maxLength: HELPER_LIMITS.taskChars,
            description:
              "Your brief: your reading of the job and what done looks like. The helper treats it as a hypothesis and also gets the person's own words.",
          }),
          model: Type.Object(
            {
              provider: Type.String({ minLength: 1, maxLength: 100 }),
              id: Type.String({ minLength: 1, maxLength: 200 }),
            },
            {
              additionalProperties: false,
              description: 'The exact provider and id from list_models.',
            },
          ),
          mode: Type.Optional(
            Type.Union(
              HELPER_MODES.map((value) => Type.Literal(value)),
              {
                description:
                  'background (default): return now, and the report arrives later as its own turn. inline: wait here for the report; only for work under a minute.',
              },
            ),
          ),
        },
        { additionalProperties: false },
      ),
      async (args, _api, context, chat, bot, capture) => {
        const found = await requestableModel(chat, args.model, {
          paid: personRequested(chat),
        });
        const started = await helperStarts.start(
          {
            brief: args.task,
            model: { provider: found.provider, model: found.id, name: found.name },
            mode: args.mode ?? 'background',
          },
          chat,
          bot,
          capture,
          context,
        );
        if (!started) throw new DelegationBackstopError();
        return started;
      },
    ),
    tool(
      'helper_steer',
      "Pass a change on to a helper that is still working, or pass the person's answer to a helper that stopped to ask them. Use it when the person changes or adds to the request after you started a helper, so it does not finish the old task, and when the person answers a question a helper asked through you: pass their exact words. It gives the helper no new authority. Name the helper with helperRunId from helper_run; leave it out when exactly one helper is working or waiting.",
      Type.Object(
        {
          message: Type.String({ minLength: 1, maxLength: HELPER_LIMITS.taskChars }),
          helperRunId: Type.Optional(Type.String({ minLength: 1, maxLength: 100 })),
        },
        { additionalProperties: false },
      ),
      async (args, _api, _context, chat, _bot, capture) => {
        const account = accountOf(chat);
        const running = runningHelpersOf(store.db, chat.id, account);
        const target = steerableHelper(store.db, {
          helperRunId: args.helperRunId ?? (running.length === 1 ? running[0]!.id : ''),
          askingChatId: chat.id,
          account,
        });
        const waiting =
          target || running.length || !isTaskRoot(chat, capture.run.rootRunId)
            ? null
            : waitingHelper(store.db, {
                askingChatId: chat.id,
                account,
                ...(args.helperRunId ? { helperRunId: args.helperRunId } : {}),
              });
        if (waiting) return helperStarts.resume(waiting, args.message, chat, capture);
        if (!target)
          throw new Error(
            running.length > 1 && !args.helperRunId
              ? `Several helpers are working. Name one with helperRunId: ${running.map((row) => `${row.id} (${row.goal.slice(0, 60)})`).join('; ')}.`
              : 'No helper of yours is working on this now. If its report has arrived, act on it yourself.',
          );
        if (
          store.run(chat.id)?.id !== capture.run.id ||
          (stopEpochs.get(chat.id) || 0) !== capture.stopEpoch
        )
          throw new Error(
            'This request stopped before the change was passed on. Nothing was sent.',
          );
        const requestId = `helper-steer-${capture.run.id}-${createHash('sha256').update(`${target.id}\u0000${args.message}`).digest('hex').slice(0, 12)}`;
        await submit(target.childChatId, helperSteer(args.message), requestId, null, {
          source: 'helper',
          account,
          labelsOf: capture.run.rootRunId,
        });
        return {
          status: 'passed_on',
          helperRunId: target.id,
          notice:
            'The helper reads the change at its next step. Its report still arrives by itself; do not repeat its work.',
        };
      },
    ),
    {
      ...tool(
        'helper_report',
        `Return the single report of a helper run. Call it once; the first report stands. Only callable inside a helper; the main bot sees this report and the trail of your tool calls. Anything over a limit is stored as a file and only part of it reaches the main bot.`,
        Type.Object({
          status: Type.Optional(
            Type.String({
              description:
                'Required. completed, blocked (you need the person: put the one question for them in nextAction) or failed.',
            }),
          ),
          summary: Type.Optional(
            Type.String({
              description: `Required. The short answer, at most ${HELPER_LIMITS.summaryChars} characters.`,
            }),
          ),
          findings: Type.Optional(
            Type.Array(
              Type.Object({
                text: Type.Optional(
                  Type.String({
                    description: `Required. At most ${HELPER_LIMITS.findingChars} characters.`,
                  }),
                ),
                citation: Type.Optional(
                  Type.String({
                    description:
                      'Required. A web address, entry:<id>, artifact:<id>, or tool:<name> for a tool you called whose result shows it.',
                  }),
                ),
              }),
              { description: `At most ${HELPER_LIMITS.findings} findings, each with a citation.` },
            ),
          ),
          limitations: Type.Optional(
            Type.Array(Type.String(), {
              description: `At most ${HELPER_LIMITS.limitations} items of at most ${HELPER_LIMITS.limitationChars} characters: what you could not read or check.`,
            }),
          ),
          artifacts: Type.Optional(
            Type.Array(
              Type.Object({
                artifactId: Type.Optional(
                  Type.String({ description: 'Required. The id of a file this helper produced.' }),
                ),
                name: Type.Optional(Type.String({ description: 'Required. One line.' })),
                description: Type.Optional(Type.String({ description: 'Required. One line.' })),
              }),
              { description: `At most ${HELPER_LIMITS.artifacts} files this helper produced.` },
            ),
          ),
          proposals: Type.Optional(
            Type.Array(
              Type.Object({
                kind: Type.Optional(
                  Type.String({
                    description: 'Required. knowledge, work, constraint, profile or skill.',
                  }),
                ),
                change: Type.Optional(
                  Type.String({
                    description: 'Required. The change you propose. You propose; you never apply.',
                  }),
                ),
                source: Type.Optional(
                  Type.String({ description: 'Required. A web address or entry:<id>.' }),
                ),
              }),
              { description: `At most ${HELPER_LIMITS.proposals} proposals.` },
            ),
          ),
          nextAction: Type.Optional(
            Type.String({
              description:
                'One suggested next step. Leave it out when there is none. The main bot decides.',
            }),
          ),
        }),
        (args, _api, _ctx, chat, _bot, capture) =>
          helpers.report(
            chat.id,
            { runId: capture.run.id, account: accountOf(chat) },
            redactDeep(args, vault.redactor(accountOf(chat))),
          ),
        true,
      ),
      prepareArguments: assertReportTypes,
    },
  ];
}
