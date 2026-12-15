import {
  MeetingAudioQuery,
  MeetingCreate,
  MeetingCreated,
  MeetingDelete,
  MeetingDeleted,
  MeetingList,
} from '../../contracts/index.ts';
import type { z } from 'zod';
import type { Principal } from '../access/index.ts';
import { ApplicationFailure } from '../access/index.ts';
import type { Meetings } from '../work/index.ts';
import { buildMeetingPrompt } from '../work/index.ts';

export type MeetingsApplicationDependencies = {
  assertPrincipal: (principal: Principal) => Promise<void>;
  meetings: Meetings;
  canSeeBot: (account: string, botId: string) => boolean;
  botName: (botId: string) => string;
  ensureDeskChat: (account: string, botId: string) => Promise<string>;
  transcribeAudio?: (
    principal: Principal,
    input: {
      bytes: Buffer<ArrayBuffer>;
      type: string | undefined;
      chatId: string;
      botId: string;
      signal?: AbortSignal;
    },
  ) => Promise<{ text: string }>;
  dispatchMeetingTurn: (input: {
    account: string;
    chatId: string;
    meetingId: string;
    prompt: string;
    operationId: string;
  }) => void;
};

export function createMeetingsApplication(deps: MeetingsApplicationDependencies) {
  async function session(principal: Principal) {
    await deps.assertPrincipal(principal);
    if (principal.token)
      throw new ApplicationFailure(
        'operation_denied',
        'A token cannot record or manage meetings. Sign in to the app.',
      );
  }

  function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
    const result = schema.safeParse(input);
    if (!result.success)
      throw new ApplicationFailure('invalid_input', 'Send a valid meeting request.');
    return result.data;
  }

  function defaultTitle(): string {
    return `Meeting · ${new Date().toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })}`;
  }

  return {
    meetingsAvailable: () => true,
    async listMeetings(principal: Principal, query: Record<string, string>) {
      await session(principal);
      const botId = query.botId;
      if (botId !== undefined && !deps.canSeeBot(principal.account, botId))
        throw new ApplicationFailure('not_found', 'Bot not found.');
      const items = deps.meetings
        .list(principal.account, botId ?? null)
        .filter((item) => deps.canSeeBot(principal.account, item.botId));
      return MeetingList.parse({ meetings: items });
    },
    async createMeeting(principal: Principal, input: unknown) {
      await session(principal);
      const body = parse(MeetingCreate, input);
      if (!deps.canSeeBot(principal.account, body.botId))
        throw new ApplicationFailure('not_found', 'Bot not found.');
      const chatId = await deps.ensureDeskChat(principal.account, body.botId);
      const title = body.title?.trim() || defaultTitle();
      const durationSec = body.durationSec ?? 0;
      const created = deps.meetings.create({
        account: principal.account,
        botId: body.botId,
        botName: deps.botName(body.botId),
        chatId,
        title,
        durationSec,
        transcript: body.transcript,
        operationId: body.operationId,
      });
      if (!created.replayed) {
        deps.dispatchMeetingTurn({
          account: principal.account,
          chatId,
          meetingId: created.meeting.id,
          prompt: buildMeetingPrompt({ title, durationSec, transcript: body.transcript }),
          operationId: body.operationId,
        });
      }
      return MeetingCreated.parse(created);
    },
    async createMeetingAudio(
      principal: Principal,
      input: {
        query: Record<string, string>;
        context: string | undefined;
        bytes: Buffer<ArrayBuffer>;
        type: string | undefined;
        signal?: AbortSignal;
      },
    ) {
      await session(principal);
      if (input.context !== principal.context)
        throw new ApplicationFailure(
          'idempotency_conflict',
          'Account session changed. Refresh before uploading meeting audio.',
        );
      const query = parse(MeetingAudioQuery, input.query);
      if (!deps.canSeeBot(principal.account, query.botId))
        throw new ApplicationFailure('not_found', 'Bot not found.');
      if (!deps.transcribeAudio)
        throw new ApplicationFailure(
          'unavailable',
          'Audio transcription is not configured on this server.',
        );
      if (!input.bytes.length)
        throw new ApplicationFailure('invalid_input', 'Recording was empty.');
      const chatId = await deps.ensureDeskChat(principal.account, query.botId);
      let transcript: string;
      try {
        const result = await deps.transcribeAudio(principal, {
          bytes: input.bytes,
          type: input.type,
          chatId,
          botId: query.botId,
          signal: input.signal,
        });
        transcript = result.text.trim();
      } catch (error) {
        throw new ApplicationFailure(
          'unavailable',
          error instanceof Error ? error.message : 'Could not transcribe meeting audio.',
        );
      }
      if (!transcript)
        throw new ApplicationFailure('invalid_input', 'No speech was detected in that recording.');
      const title = query.title?.trim() || defaultTitle();
      const durationSec = query.durationSec ? Number.parseInt(query.durationSec, 10) : 0;
      const created = deps.meetings.create({
        account: principal.account,
        botId: query.botId,
        botName: deps.botName(query.botId),
        chatId,
        title,
        durationSec: Number.isFinite(durationSec) ? durationSec : 0,
        transcript,
        operationId: query.operationId,
      });
      if (!created.replayed) {
        deps.dispatchMeetingTurn({
          account: principal.account,
          chatId,
          meetingId: created.meeting.id,
          prompt: buildMeetingPrompt({ title, durationSec, transcript }),
          operationId: query.operationId,
        });
      }
      return MeetingCreated.parse(created);
    },
    async deleteMeeting(principal: Principal, meetingId: string, input: unknown) {
      await session(principal);
      parse(MeetingDelete, input);
      if (!/^[0-9a-f-]{36}$/i.test(meetingId))
        throw new ApplicationFailure('not_found', 'Meeting not found.');
      const deleted = deps.meetings.remove(principal.account, meetingId);
      if (!deleted) throw new ApplicationFailure('not_found', 'Meeting not found.');
      return MeetingDeleted.parse({ id: meetingId, deleted: true });
    },
  };
}

export type MeetingsApplication = ReturnType<typeof createMeetingsApplication>;
