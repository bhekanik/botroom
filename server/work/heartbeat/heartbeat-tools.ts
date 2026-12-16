import { setStandingTaint, type Confidentiality } from '../../trust/index.ts';
import type { TSchema, Type as TypeBuilder } from '@earendil-works/pi-ai';
import type { BotRow, ChatRow, RunRow } from '../../store/index.ts';
import type { BotHeartbeatView, HeartbeatPatch, HeartbeatVerdict } from './heartbeat-schema.ts';
import { HEARTBEAT_LIMITS, type HeartbeatStore } from './heartbeat-store.ts';
import type { QuietWindow } from './quiet-windows.ts';

type ToolFactory<Tool> = <Args>(
  name: string,
  description: string,
  parameters: TSchema,
  run: (
    args: Args,
    api: { taskId: unknown },
    ctx: unknown,
    chat: ChatRow,
    bot: BotRow,
    capture: { run?: RunRow | null },
  ) => unknown,
  safe?: boolean,
) => Tool;

export type HeartbeatToolDeps<Tool> = {
  tool: ToolFactory<Tool>;
  Type: typeof TypeBuilder;
  heartbeats: HeartbeatStore;
  accountOf: (chat: ChatRow) => string;
  ownsBot: (account: string, botId: string) => boolean;
  siblingBotId: (chat: ChatRow, bot: BotRow, ref: string | undefined) => string;
  changeSibling: (botId: string, account: string, patch: HeartbeatPatch) => BotHeartbeatView;
  isUnattended?: (chat: ChatRow, run: RunRow | null | undefined) => boolean;
  isTainted?: (run: RunRow | null | undefined) => boolean;
  taintConfidentiality?: (run: RunRow | null | undefined) => Confidentiality | null;
  onChanged?: () => void;
};

const VERDICTS: readonly HeartbeatVerdict[] = [
  'no_change',
  'prepped',
  'notify',
  'needs_you',
  'blocked',
];

export function heartbeatTools<Tool>(deps: HeartbeatToolDeps<Tool>): Tool[] {
  const {
    tool,
    Type,
    heartbeats,
    accountOf,
    ownsBot,
    siblingBotId,
    changeSibling,
    isUnattended,
    isTainted,
    taintConfidentiality,
    onChanged,
  } = deps;

  const quietWindowSchema = Type.Union([
    Type.Object(
      {
        kind: Type.Literal('daily'),
        start: Type.String({ pattern: '^([01]\\d|2[0-3]):[0-5]\\d$' }),
        end: Type.String({ pattern: '^(([01]\\d|2[0-3]):[0-5]\\d|24:00)$' }),
        label: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
      },
      { additionalProperties: false },
    ),
    Type.Object(
      {
        kind: Type.Literal('weekly'),
        startDay: Type.Integer({ minimum: 0, maximum: 6 }),
        start: Type.String({ pattern: '^([01]\\d|2[0-3]):[0-5]\\d$' }),
        endDay: Type.Integer({ minimum: 0, maximum: 6 }),
        end: Type.String({ pattern: '^(([01]\\d|2[0-3]):[0-5]\\d|24:00)$' }),
        label: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
      },
      { additionalProperties: false },
    ),
  ]);

  return [
    tool(
      'set_heartbeat',
      'Configure your once-a-day planning time (morningTime), standing focus, per-bot quiet windows, or stay event-only (dormant: true) when idle. Botroom has no periodic polling; use work_open or work_update with nextActionAt for concrete one-shot follow-ups during the day, or work_watch / watch_arrivals for zero-token event watches. You can also adjust the daily planning timing of another bot you own, never its agenda, reason or quiet window labels. Only quietWindows sets quiet hours, and it replaces your whole list; naming them in the agenda or reason sets nothing.',
      Type.Object(
        {
          botId: Type.Optional(
            Type.String({
              minLength: 1,
              maxLength: 120,
              description: 'Optional sibling bot ID owned by the same account. Omit for yourself.',
            }),
          ),
          intervalMinutes: Type.Optional(
            Type.Integer({
              minimum: HEARTBEAT_LIMITS.minIntervalMinutes,
              maximum: HEARTBEAT_LIMITS.maxIntervalMinutes,
            }),
          ),
          nextBeatAt: Type.Optional(
            Type.Union([Type.String({ minLength: 1, maxLength: 64 }), Type.Integer(), Type.Null()]),
          ),
          morningTime: Type.Optional(
            Type.Union([Type.String({ pattern: '^([01]\\d|2[0-3]):[0-5]\\d$' }), Type.Null()]),
          ),
          quietWindows: Type.Optional(Type.Array(quietWindowSchema, { maxItems: 16 })),
          agenda: Type.Optional(Type.String({ maxLength: HEARTBEAT_LIMITS.agendaMaxChars })),
          expectedAgendaRevision: Type.Optional(Type.Integer({ minimum: 0 })),
          reason: Type.Optional(
            Type.Union([Type.String({ maxLength: HEARTBEAT_LIMITS.reasonMaxChars }), Type.Null()]),
          ),
          dormant: Type.Optional(Type.Boolean()),
        },
        { additionalProperties: false },
      ),
      (
        args: {
          botId?: string;
          intervalMinutes?: number;
          nextBeatAt?: string | number | null;
          morningTime?: string | null;
          quietWindows?: QuietWindow[];
          agenda?: string;
          expectedAgendaRevision?: number;
          reason?: string | null;
          dormant?: boolean;
        },
        _api,
        _ctx,
        chat,
        bot,
        capture,
      ) => {
        const account = accountOf(chat);
        const targetBotId = siblingBotId(chat, bot, args.botId);
        const isSibling = targetBotId !== bot.id;
        if (!ownsBot(account, targetBotId)) {
          throw new Error('You can only configure heartbeats for bots this account owns.');
        }
        const tainted = Boolean(isTainted?.(capture.run));
        const taintedUnattended = Boolean(isUnattended?.(chat, capture.run) && tainted);
        if (isSibling && taintedUnattended) {
          throw new Error(
            'Cannot modify another bot’s heartbeat after reading untrusted external content in an unattended run.',
          );
        }
        if (isSibling && heartbeats.heartbeatTaskTrigger(chat.id) === 'orientation') {
          throw new Error('An orientation beat is read-only for other bots. Set your own rhythm.');
        }
        const writesStandingText =
          args.agenda !== undefined ||
          args.reason !== undefined ||
          args.quietWindows?.some((window) => window.label !== undefined) === true;
        if (isSibling && writesStandingText) {
          throw new Error(
            'Another bot’s agenda, reason and quiet window labels steer what it does, so only that bot or the person writes them. Change its rhythm here, or propose a new role with set_responsibility for the person to approve.',
          );
        }
        if (taintedUnattended && writesStandingText) {
          throw new Error(
            'Cannot write a standing heartbeat agenda, reason or quiet window label after reading untrusted external content in an unattended run.',
          );
        }
        const patch: HeartbeatPatch = {
          intervalMinutes: args.intervalMinutes,
          nextBeatAt: args.nextBeatAt,
          morningTime: args.morningTime,
          quietWindows: args.quietWindows,
          agenda: args.agenda,
          expectedAgendaRevision: args.expectedAgendaRevision,
          reason: args.reason,
          dormant: args.dormant,
        };
        const standing = [
          ...(args.agenda !== undefined ? [{ kind: 'agenda' as const, tainted }] : []),
          ...(args.reason !== undefined ? [{ kind: 'reason' as const, tainted }] : []),
          ...(args.quietWindows !== undefined
            ? [
                {
                  kind: 'labels' as const,
                  tainted:
                    tainted && args.quietWindows.some((window) => window.label !== undefined),
                },
              ]
            : []),
        ];
        const writerConfidentiality = tainted
          ? (taintConfidentiality?.(capture.run) ?? 'private')
          : 'private';
        const markStanding = (phase: 'tainted' | 'clean') => {
          if (isSibling) return;
          for (const entry of standing)
            if (entry.tainted === (phase === 'tainted'))
              setStandingTaint(
                heartbeats.db,
                entry.kind,
                targetBotId,
                entry.tainted,
                Date.now(),
                writerConfidentiality,
              );
        };
        const db = heartbeats.db;
        const own = !db.isTransaction;
        let updated: BotHeartbeatView;
        if (own) db.exec('BEGIN IMMEDIATE');
        try {
          markStanding('tainted');
          updated = isSibling
            ? changeSibling(targetBotId, account, patch)
            : heartbeats.configure(targetBotId, account, patch);
          markStanding('clean');
          if (own) db.exec('COMMIT');
        } catch (error) {
          if (own) db.exec('ROLLBACK');
          throw error;
        }
        onChanged?.();
        return {
          botId: updated.botId,
          state: updated.state,
          intervalMinutes: updated.intervalMinutes,
          nextBeatAt: updated.nextBeatAt ? new Date(updated.nextBeatAt).toISOString() : null,
          morningTime: updated.morningTime,
          quietWindows: updated.quietWindows,
          botQuietWindows: updated.botQuietWindows,
          agendaRevision: updated.agendaRevision,
          reason: updated.reason,
        };
      },
      false,
    ),
    tool(
      'heartbeat_outcome',
      'Record the structured outcome at the end of a heartbeat run so Botroom settles quiet checks without noise, logs reversible preparation, deduplicates alerts, and applies your next pacing update.',
      Type.Object(
        {
          verdict: Type.Union(VERDICTS.map((v) => Type.Literal(v))),
          summary: Type.Optional(Type.String({ maxLength: HEARTBEAT_LIMITS.summaryMaxChars })),
          dedupeKey: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
          cooldownMinutes: Type.Optional(Type.Integer({ minimum: 1, maximum: 10_080 })),
          nextIntervalMinutes: Type.Optional(
            Type.Integer({
              minimum: HEARTBEAT_LIMITS.minIntervalMinutes,
              maximum: HEARTBEAT_LIMITS.maxIntervalMinutes,
            }),
          ),
          nextBeatAt: Type.Optional(
            Type.Union([Type.String({ minLength: 1, maxLength: 64 }), Type.Integer(), Type.Null()]),
          ),
          reason: Type.Optional(Type.String({ maxLength: HEARTBEAT_LIMITS.reasonMaxChars })),
        },
        { additionalProperties: false },
      ),
      (
        args: {
          verdict: HeartbeatVerdict;
          summary?: string;
          dedupeKey?: string;
          cooldownMinutes?: number;
          nextIntervalMinutes?: number;
          nextBeatAt?: string | number | null;
          reason?: string;
        },
        _api,
        _ctx,
        _chat,
        _bot,
        capture,
      ) => {
        const runId = capture.run?.id;
        if (!runId) throw new Error('heartbeat_outcome requires an active run.');
        let parsedNextBeat: number | null = null;
        if (typeof args.nextBeatAt === 'number' && Number.isFinite(args.nextBeatAt)) {
          parsedNextBeat = Math.round(args.nextBeatAt);
        } else if (typeof args.nextBeatAt === 'string' && args.nextBeatAt.trim()) {
          const parsed = Date.parse(args.nextBeatAt.trim());
          if (!Number.isFinite(parsed)) throw new Error('Choose nextBeatAt as an ISO timestamp.');
          parsedNextBeat = parsed;
        }
        const tainted = Boolean(isTainted?.(capture.run));
        heartbeats.saveOutcome({
          runId,
          verdict: args.verdict,
          summary: args.summary?.trim() || null,
          dedupeKey: args.dedupeKey?.trim() || null,
          cooldownMinutes: args.cooldownMinutes ?? null,
          nextIntervalMinutes: args.nextIntervalMinutes ?? null,
          nextBeatAt: parsedNextBeat,
          reason: tainted ? null : args.reason?.trim() || null,
          tainted: tainted ? 1 : 0,
        });
        return { recorded: true, runId, verdict: args.verdict };
      },
      false,
    ),
  ];
}
