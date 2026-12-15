import { ApiError, getV1, newRequestId, postV1, v1Failure } from '@/data/api';
import type {
  MeetingCreated,
  MeetingDeleted,
  MeetingList,
  MeetingRecord,
} from '../../../contracts/generated/api-types.generated.ts';

export type { MeetingRecord };

export const listMeetings = async (botId?: string): Promise<MeetingList> => {
  const query = botId ? `?botId=${encodeURIComponent(botId)}` : '';
  return (await getV1(`/api/v1/meetings${query}`)) as MeetingList;
};

export const createMeeting = async (input: {
  botId: string;
  title?: string;
  transcript: string;
  durationSec?: number;
}): Promise<MeetingCreated> =>
  (await postV1('/api/v1/meetings', {
    botId: input.botId,
    ...(input.title ? { title: input.title } : {}),
    transcript: input.transcript,
    ...(input.durationSec !== undefined ? { durationSec: input.durationSec } : {}),
    operationId: newRequestId(),
  })) as MeetingCreated;

export const uploadMeetingAudio = async (input: {
  botId: string;
  title?: string;
  durationSec?: number;
  blob: Blob;
  context: string;
}): Promise<MeetingCreated> => {
  const params = new URLSearchParams({
    botId: input.botId,
    operationId: newRequestId(),
  });
  if (input.title) params.set('title', input.title);
  if (input.durationSec !== undefined && input.durationSec > 0)
    params.set('durationSec', String(Math.round(input.durationSec)));
  let response: Response;
  try {
    response = await fetch(`/api/v1/meetings/audio?${params.toString()}`, {
      method: 'POST',
      headers: {
        'Content-Type': input.blob.type || 'audio/webm',
        'X-Botroom-Context': input.context,
      },
      body: input.blob,
    });
  } catch {
    throw new ApiError('Cannot connect to Botroom.', { network: true });
  }
  if (!response.ok) {
    const failed = (await response.json().catch(() => null)) as unknown;
    throw v1Failure(response.status, failed);
  }
  const body = (await response.json().catch(() => null)) as { data?: MeetingCreated } | null;
  if (!body?.data) throw new ApiError('Botroom sent an unreadable response.');
  return body.data;
};

export const deleteMeeting = async (meetingId: string): Promise<MeetingDeleted> =>
  (await postV1(`/api/v1/meetings/${encodeURIComponent(meetingId)}/delete`, {})) as MeetingDeleted;
