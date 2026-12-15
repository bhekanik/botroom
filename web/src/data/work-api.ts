import {
  parseGoalActed,
  parseSchedulePreviewed,
  parseScheduleCreated,
  parseSchedule,
  parseScheduleEdited,
  parseScheduleDeleted,
  parseScheduleDecided,
  parseScheduleChangeDecided,
  parseScheduleRunStarted,
  parseDreamJob,
  parseDreamUndone,
  parseDreamPreview,
  parseDreamSettings,
  parseDreamExclusion,
  parseDreamAllRun,
  parseDreamAllPreview,
  parseDreamAllNightly,
  parseScheduleStandingSet,
  parseStandingUndone,
} from '../../../contracts/generated/client.generated.mjs';
import { newRequestId, postV1 } from '@/data/api';
import type {
  DreamConfigure,
  DreamExclusionChange,
  GoalAction,
  DreamPreviewAsk,
  DreamStart,
  ScheduleCreate,
  ScheduleDecision,
  ScheduleDelete,
  ScheduleEdit,
  ScheduleEnable,
  SchedulePreview,
  ScheduleRun,
  ScheduleSkip,
  ScheduleSnooze,
  ScheduleStanding,
} from '../../../contracts/generated/api-types.generated.ts';

const part = encodeURIComponent;
const schedule = (scheduleId: string) => `/api/v1/schedules/${part(scheduleId)}`;
const bot = (botId: string) => `/api/v1/bots/${part(botId)}`;

export const previewSchedule = async (spec: SchedulePreview['spec']) =>
  parseSchedulePreviewed(
    await postV1('/api/v1/schedules/preview', { spec } satisfies SchedulePreview),
  );
export const createSchedule = async (chatId: string, input: Omit<ScheduleCreate, 'confirmed'>) =>
  parseScheduleCreated(
    await postV1(`/api/v1/chats/${part(chatId)}/schedules`, {
      ...input,
      confirmed: true,
    } satisfies ScheduleCreate),
  );
export const enableSchedule = async (scheduleId: string, enabled: boolean) =>
  parseSchedule(
    await postV1(`${schedule(scheduleId)}/enabled`, { enabled } satisfies ScheduleEnable),
  );
export const actOnGoal = async (workItemId: string, action: GoalAction['action']) =>
  parseGoalActed(
    await postV1(`/api/v1/goals/${part(workItemId)}`, { action } satisfies GoalAction),
  );
export const runSchedule = async (scheduleId: string, operationId: string) =>
  parseScheduleRunStarted(
    await postV1(`${schedule(scheduleId)}/run`, { operationId } satisfies ScheduleRun),
  );
export const snoozeSchedule = async (scheduleId: string, minutes: 15 | 30 | 60) =>
  parseSchedule(
    await postV1(`${schedule(scheduleId)}/snooze`, {
      operationId: newRequestId(),
      minutes,
    } satisfies ScheduleSnooze),
  );
export const skipSchedule = async (scheduleId: string) =>
  parseSchedule(
    await postV1(`${schedule(scheduleId)}/skip`, {
      operationId: newRequestId(),
    } satisfies ScheduleSkip),
  );
export const editSchedule = async (scheduleId: string, input: ScheduleEdit) =>
  parseScheduleEdited(await postV1(`${schedule(scheduleId)}/edit`, input));
export const deleteSchedule = async (scheduleId: string, expectedRevision?: number) =>
  parseScheduleDeleted(
    await postV1(`${schedule(scheduleId)}/delete`, {
      ...(expectedRevision !== undefined ? { expectedRevision } : {}),
    } satisfies ScheduleDelete),
  );
export const setScheduleStanding = async (
  scheduleId: string,
  standing: ScheduleStanding['standing'],
  expectedRevision: number,
) =>
  parseScheduleStandingSet(
    await postV1(`${schedule(scheduleId)}/standing`, {
      standing,
      expectedRevision,
    } satisfies ScheduleStanding),
  );
export const undoStandingAction = async (actionId: string) =>
  parseStandingUndone(await postV1(`/api/v1/standing-actions/${part(actionId)}/undo`, {}));
export const decideScheduleProposal = async (proposalId: string, approved: boolean) =>
  parseScheduleDecided(
    await postV1(`/api/v1/schedule-proposals/${part(proposalId)}/decision`, {
      approved,
    } satisfies ScheduleDecision),
  );
export const decideScheduleChange = async (changeId: string, approved: boolean) =>
  parseScheduleChangeDecided(
    await postV1(`/api/v1/schedule-changes/${part(changeId)}/decision`, {
      approved,
    } satisfies ScheduleDecision),
  );

export const startDream = async (chatId: string, requestId: string) =>
  parseDreamJob(
    await postV1(`/api/v1/chats/${part(chatId)}/dream`, { requestId } satisfies DreamStart),
  );
export const setDreamExclusion = async (chatId: string, change: DreamExclusionChange) =>
  parseDreamExclusion(await postV1(`/api/v1/chats/${part(chatId)}/dream/exclusion`, change));
export const stopDream = async (jobId: string) =>
  parseDreamJob(await postV1(`/api/v1/dream-jobs/${part(jobId)}/stop`, {}));
export const undoDream = async (jobId: string) =>
  parseDreamUndone(await postV1(`/api/v1/dream-jobs/${part(jobId)}/undo`, {}));
export const previewDream = async (botId: string, time: string) =>
  parseDreamPreview(
    await postV1(`${bot(botId)}/dream/preview`, { time } satisfies DreamPreviewAsk),
  );
export const configureDream = async (botId: string, change: DreamConfigure) =>
  parseDreamSettings(await postV1(`${bot(botId)}/dream/configure`, change));
export const startDreamAll = async (requestId: string) =>
  parseDreamAllRun(await postV1('/api/v1/dream-all', { requestId } satisfies DreamStart));
export const stopDreamAll = async (runId: string) =>
  parseDreamAllRun(await postV1(`/api/v1/dream-all/runs/${part(runId)}/stop`, {}));
export const previewDreamAll = async (time: string) =>
  parseDreamAllPreview(
    await postV1('/api/v1/dream-all/preview', { time } satisfies DreamPreviewAsk),
  );
export const configureDreamAll = async (change: DreamConfigure) =>
  parseDreamAllNightly(await postV1('/api/v1/dream-all/configure', change));
