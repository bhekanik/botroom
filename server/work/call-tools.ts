import type { WorkToolOptions } from './work-tool-contracts.ts';

const MAX_PENDING_CALLBACKS = 3;
const MIN_CALLBACK_MINUTES = 5;
const MAX_CALLBACK_MINUTES = 720;

export function callTools<Tool extends object>({ tool, Type, deps }: WorkToolOptions<Tool>) {
  const { accountOf, humanTurn, groups, automation } = deps;
  return [
    tool(
      'call_me',
      'Ring the person’s iPhone like a phone call. Use done or needs_you only when the person requests a callback. For urgent, give the specific input only this person can provide in need and the imminent real-world consequence of waiting in reason. Phrase both as short sentences to say on answer. Routine questions, approval timeouts and status updates stay in chat. Never include secrets.',
      Type.Object(
        {
          when: Type.Union([
            Type.Literal('done'),
            Type.Literal('needs_you'),
            Type.Literal('urgent'),
          ]),
          need: Type.Optional(Type.String({ minLength: 1, maxLength: 160 })),
          reason: Type.Optional(Type.String({ minLength: 1, maxLength: 240 })),
        },
        { additionalProperties: false },
      ),
      async (args, api, _ctx, chat, bot, capture) => {
        if (groups.groupOfChat(chat.id))
          throw new Error('Calls can only be placed from a direct conversation, not a group.');
        const calls = deps.calls;
        if (!calls)
          return { status: 'unavailable', notice: 'Calls are not available on this server.' };
        const account = accountOf(chat);
        const isOwnerRequest = humanTurn(chat);

        if (args.when === 'urgent') {
          const need = args.need?.trim();
          const consequence = args.reason?.trim();
          if (
            !need ||
            !consequence ||
            need === consequence ||
            need.length + consequence.length > 239
          )
            return {
              status: 'use_chat',
              notice:
                'Use chat unless the person must act now. A call needs both the specific action and the imminent consequence of waiting, together at most 239 characters.',
            };
          const armed = calls.queuedRequestCall(
            account,
            'request_needs_you',
            capture.run.rootRunId,
          );
          if (armed && (armed.botId !== bot.id || armed.chatId !== chat.id))
            return { status: 'not_enabled', notice: 'That callback belongs to another chat.' };
          if (!armed && !calls.botCallsOn(account, bot.id))
            return {
              status: 'not_enabled',
              notice: 'Urgent calls are off for this bot. Leave the request in chat.',
            };
          const result = await calls.ringCall({
            account,
            botId: bot.id,
            botName: bot.name,
            chatId: chat.id,
            trigger: armed ? 'request_needs_you' : 'urgent',
            existingCallId: armed?.id,
            target: armed?.target ?? `urgent:${capture.run.rootRunId}`,
            reason: `${need} ${consequence}`,
            fallbackPush: {
              kind: 'escalation',
              priority: 'urgent',
              botId: bot.id,
              botName: bot.name,
              tag: `urgent:${chat.id}`,
              url: `/b/${bot.id}?chat=${encodeURIComponent(chat.id)}`,
            },
          });
          if (result.ringed) {
            return {
              status: 'ringing',
              callId: result.call?.id ?? null,
              notice: `Ringing the person’s iPhone now as ${bot.name}. Keep your message concise and lead with the urgent issue so it’s ready when they answer.`,
            };
          }
          const explanation =
            result.status === 'calls_off'
              ? 'Calls are off on their iPhone, so send an ordinary notification instead.'
              : result.status === 'no_device'
                ? 'No iPhone is registered for calls right now; send your urgent message in the chat.'
                : result.status === 'fuse'
                  ? 'The hourly call limit was reached; falling back to an ordinary notification.'
                  : result.status === 'busy'
                    ? 'Another call is already active; send your urgent message in the chat.'
                    : 'Could not ring the iPhone; send your urgent message in the chat.';
          return { status: result.status, notice: explanation };
        }

        if (!isOwnerRequest) {
          throw new Error(
            'A request call ("done" or "needs_you") can only be armed in a request the person started themselves. Nothing was armed.',
          );
        }
        const armed = calls.armRequestCall({
          account,
          botId: bot.id,
          botName: bot.name,
          chatId: chat.id,
          when: args.when,
          target: capture.run.rootRunId,
          reason: args.reason ?? null,
        });
        if (armed.status === 'calls_off') {
          return {
            status: 'calls_off',
            notice:
              'Calls are off on their iPhone. Tell them calls are off and that you’ll send a normal notification instead (they can turn on Calls in Settings → Notifications).',
          };
        }
        return {
          status: armed.status,
          callId: armed.call?.id ?? null,
          notice:
            args.when === 'done'
              ? 'Armed: their iPhone will ring when this request finishes.'
              : 'Use call_me with urgent for this request only if their input cannot wait. A pending card alone will not ring.',
        };
      },
    ),
    tool(
      'call_back_later',
      'Book a one-off callback phone ring for the person (e.g. when they say "I am driving, call me back in 20 minutes" or "call me at 7:30 instead") without changing their recurring schedules. Pass either minutes (5 to 720) or an ISO timestamp at within the next 12 hours, plus an optional topic.',
      Type.Object(
        {
          minutes: Type.Optional(
            Type.Integer({ minimum: MIN_CALLBACK_MINUTES, maximum: MAX_CALLBACK_MINUTES }),
          ),
          at: Type.Optional(Type.String({ minLength: 10, maxLength: 60 })),
          topic: Type.Optional(Type.String({ minLength: 1, maxLength: 400 })),
        },
        { additionalProperties: false },
      ),
      async (args, _api, _ctx, chat, bot) => {
        if (groups.groupOfChat(chat.id))
          throw new Error('Callbacks can only be booked in a direct conversation, not a group.');
        if (!humanTurn(chat))
          throw new Error('Only the person in an active turn can ask for a callback.');
        const calls = deps.calls;
        if (!calls)
          return { status: 'unavailable', notice: 'Calls are not available on this server.' };
        const account = accountOf(chat);
        if (!calls.accountCallsOn(account)) {
          return {
            status: 'calls_off',
            notice:
              'Calls are off on their iPhone. Tell them to turn on Phone calls on iPhone in Settings → Notifications before booking callbacks.',
          };
        }
        const now = Date.now();
        let targetMs: number | null = null;
        if (typeof args.minutes === 'number') {
          targetMs = now + args.minutes * 60_000;
        } else if (typeof args.at === 'string') {
          const parsed = Date.parse(args.at);
          if (Number.isFinite(parsed)) targetMs = parsed;
        }
        if (targetMs === null)
          throw new Error('Provide either minutes (5-720) or a valid ISO timestamp in at.');
        const deltaMin = (targetMs - now) / 60_000;
        if (deltaMin < MIN_CALLBACK_MINUTES - 0.5 || deltaMin > MAX_CALLBACK_MINUTES + 1)
          throw new Error('Callback time must be between 5 minutes and 12 hours from now.');
        const pendingCallbacks = automation
          .list()
          .filter(
            (s) =>
              s.chatId === chat.id &&
              s.enabled === 1 &&
              s.spec.type === 'once' &&
              s.spec.delivery === 'call',
          );
        if (pendingCallbacks.length >= MAX_PENDING_CALLBACKS) {
          return {
            status: 'limit_reached',
            notice: `Already ${MAX_PENDING_CALLBACKS} pending callbacks for ${bot.name}. Manage or cancel an existing one before booking another.`,
          };
        }
        const iso = new Date(targetMs).toISOString();
        const topic = args.topic?.trim() || 'Follow up on our conversation as requested.';
        const created = automation.create(
          {
            chatId: chat.id,
            prompt: `Callback: ${topic}`,
            spec: { type: 'once', at: iso, delivery: 'call' },
          },
          { reviewed: true, account },
        );
        return {
          status: 'scheduled',
          scheduleId: created.id,
          at: iso,
          notice: `Callback booked for ${iso}. Your iPhone will ring then without altering any recurring schedules.`,
        };
      },
    ),
    tool(
      'phone_call_outbound',
      'Place a real outbound phone call to an external phone number on your owner’s behalf (e.g. to book a restaurant, confirm an appointment, or chase an order). Always requires owner approval via an approval card showing the destination number, goal, allowed details, and whether you may commit/book or only inquire. Emergency and premium-rate numbers are mechanically blocked.',
      Type.Object(
        {
          toNumber: Type.String({
            minLength: 8,
            maxLength: 24,
            description:
              'Destination phone number in international E.164 format, e.g. +442079460958 or +14155551234.',
          }),
          calleeName: Type.String({
            minLength: 1,
            maxLength: 100,
            description: 'Name of the business or person you are calling.',
          }),
          goal: Type.String({
            minLength: 3,
            maxLength: 400,
            description: 'Clear goal for the phone call.',
          }),
          allowedDetails: Type.Optional(
            Type.String({
              maxLength: 800,
              description:
                'Specific personal or booking details you are allowed to share on the call (name, preferred times, party size, booking ref). Never include passwords or payment card details.',
            }),
          ),
          canCommit: Type.Optional(
            Type.Boolean({
              description:
                'True if authorized to confirm/book within the goal; false (default) to inquire only and report options back.',
            }),
          ),
          initialGreeting: Type.Optional(
            Type.String({
              maxLength: 240,
              description: 'Optional opening sentence to say when the recipient answers.',
            }),
          ),
        },
        { additionalProperties: false },
      ),
      async (args, _api, _ctx, chat, bot) => {
        if (groups.groupOfChat(chat.id))
          throw new Error('Outbound phone calls can only be placed from a direct conversation.');
        const phone = deps.outboundPhone;
        if (!phone)
          return {
            status: 'unavailable',
            notice: 'Outbound phone calling is not available on this server.',
          };
        const account = accountOf(chat);
        const cfg = phone.settings(account);
        if (!cfg.connected || !cfg.readable) {
          return {
            status: 'not_configured',
            notice:
              'Outbound phone calling is not connected yet. Ask your owner to connect a phone provider in Settings → Phone.',
          };
        }
        const created = await phone.placeCall({
          account,
          botId: bot.id,
          botName: bot.name,
          chatId: chat.id,
          toNumber: args.toNumber,
          calleeName: args.calleeName,
          goal: args.goal,
          allowedDetails: args.allowedDetails ?? null,
          canCommit: args.canCommit === true,
          initialGreeting: args.initialGreeting ?? null,
        });
        return {
          status: created.status,
          callId: created.id,
          provider: created.provider,
          toNumber: created.toNumber,
          fromNumber: created.fromNumber,
          calleeName: created.calleeName,
          notice: `Dialing ${created.calleeName} (${created.toNumber}) now via ${created.provider}. The full transcript and outcome will arrive here automatically once the call finishes.`,
        };
      },
    ),
  ];
}
