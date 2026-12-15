import type { TSchema, Type as TypeBuilder } from '@earendil-works/pi-ai';
import type { RunRow } from '../../store/index.ts';
import type { AppleHealth } from './service.ts';

type AssertPrivateConnection = (
  account: string,
  context: { chatId: string; botIds: string[] },
) => void;

type ToolChat = { id: string; lineage: string[] };
type ToolBot = { id: string };
type ToolCapture = { run: RunRow; stopEpoch: number; route: string };
type ToolFactory<Tool> = <Args>(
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
) => Tool;

export function buildAppleHealthTools<Tool>({
  tool,
  Type,
  appleHealth,
  assertPrivate,
  accountOf,
}: {
  tool: ToolFactory<Tool>;
  Type: typeof TypeBuilder;
  appleHealth?: AppleHealth | null;
  assertPrivate?: AssertPrivateConnection | null;
  accountOf: (chat: ToolChat) => string;
}) {
  if (!appleHealth) return [] as Tool[];
  return [
    tool<{
      action: 'today' | 'sleep' | 'trends' | 'workouts' | 'pillars' | 'status';
      date?: string;
      days?: number;
    }>(
      'apple_health',
      'Read Apple Health sleep, readiness, HRV, resting heart rate, body strain, training load, deduplicated workouts, fitness pillars, and today exercise recommendation.',
      Type.Object(
        {
          action: Type.Union(
            [
              Type.Literal('today'),
              Type.Literal('sleep'),
              Type.Literal('trends'),
              Type.Literal('workouts'),
              Type.Literal('pillars'),
              Type.Literal('status'),
            ],
            {
              description:
                'today: morning briefing packet (sleep, readiness, body strain, training load, recommended exercise). sleep: recent nights. trends: daily readiness/vitals/steps. workouts: deduplicated recent workouts. pillars: 28-day endurance/strength/mobility balance. status: sync freshness and detected sources.',
            },
          ),
          date: Type.Optional(
            Type.String({ description: 'Optional local YYYY-MM-DD date (defaults to today).' }),
          ),
          days: Type.Optional(
            Type.Integer({
              minimum: 1,
              maximum: 60,
              description: 'Number of days for sleep, trends, or workouts (default 7).',
            }),
          ),
        },
        { additionalProperties: false },
      ),
      (args, _api, _ctx, chat, bot) => {
        const account = accountOf(chat);
        assertPrivate?.(account, { chatId: chat.id, botIds: [...chat.lineage, bot.id] });
        return appleHealth.query(account, {
          action: args.action,
          date: args.date,
          days: args.days,
        });
      },
      true,
    ),
    tool<{
      localDate?: string;
      stress?: number;
      soreness?: number;
      energy?: number;
      mood?: number;
      workoutStartAt?: number;
      workoutRpe?: number;
      notes?: string;
    }>(
      'apple_health_checkin',
      'Log optional user-reported stress, soreness, energy, mood (1-5), or workout RPE (1-10) to refine Apple Health readiness.',
      Type.Object(
        {
          localDate: Type.Optional(
            Type.String({ description: 'Optional local YYYY-MM-DD date (defaults to today).' }),
          ),
          stress: Type.Optional(
            Type.Integer({
              minimum: 1,
              maximum: 5,
              description: 'Perceived stress 1 (low) to 5 (high).',
            }),
          ),
          soreness: Type.Optional(
            Type.Integer({
              minimum: 1,
              maximum: 5,
              description: 'Muscle soreness 1 (fresh) to 5 (very sore).',
            }),
          ),
          energy: Type.Optional(
            Type.Integer({
              minimum: 1,
              maximum: 5,
              description: 'Subjective energy 1 (low) to 5 (high).',
            }),
          ),
          mood: Type.Optional(
            Type.Integer({ minimum: 1, maximum: 5, description: 'Mood 1 (low) to 5 (great).' }),
          ),
          workoutStartAt: Type.Optional(
            Type.Integer({ description: 'Epoch ms of a workout to attach RPE to.' }),
          ),
          workoutRpe: Type.Optional(
            Type.Integer({
              minimum: 1,
              maximum: 10,
              description: 'Session RPE 1 (very easy) to 10 (max).',
            }),
          ),
          notes: Type.Optional(Type.String({ maxLength: 500 })),
        },
        { additionalProperties: false },
      ),
      (args, _api, _ctx, chat, bot) => {
        const account = accountOf(chat);
        assertPrivate?.(account, { chatId: chat.id, botIds: [...chat.lineage, bot.id] });
        return appleHealth.logCheckin(account, args);
      },
      true,
    ),
  ];
}
