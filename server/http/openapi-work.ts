import { envelope } from '../../contracts/index.ts';

import {
  BotSchedules,
  GoalAction,
  GoalActed,
  WorkControl,
  WorkControlled,
  Schedule,
  ScheduleChangeDecided,
  ScheduleCreate,
  ScheduleCreated,
  ScheduleDecided,
  ScheduleDecision,
  ScheduleDelete,
  ScheduleDeleted,
  ScheduleEdit,
  ScheduleEdited,
  ScheduleEnable,
  SchedulePreview,
  SchedulePreviewed,
  ScheduleRun,
  ScheduleRunStarted,
  ScheduleSkip,
  ScheduleSnooze,
  ScheduleStanding,
  ScheduleStandingSet,
  StandingUndone,
} from '../../contracts/index.ts';
import {
  DreamAllNightly,
  DreamAllPreview,
  DreamAllRun,
  DreamConfigure,
  DreamExclusion,
  DreamExclusionChange,
  DreamJob,
  DreamPreview,
  DreamPreviewAsk,
  DreamSettings,
  DreamStart,
  DreamUndone,
} from '../../contracts/index.ts';

import { pathParameter, operationBuilder } from './openapi-operation.ts';
export const WORK_OUTPUTS = {
  WorkControlled,
  BotSchedules,
  GoalActed,
  Schedule,
  SchedulePreviewed,
  ScheduleCreated,
  ScheduleEdited,
  ScheduleDeleted,
  ScheduleStandingSet,
  StandingUndone,
  ScheduleDecided,
  ScheduleChangeDecided,
  ScheduleRunStarted,
  DreamJob,
  DreamUndone,
  DreamPreview,
  DreamSettings,
  DreamExclusion,
  DreamAllRun,
  DreamAllPreview,
  DreamAllNightly,
};
export const WORK_INPUTS = {
  WorkControl,
  GoalAction,
  SchedulePreview,
  ScheduleCreate,
  ScheduleEnable,
  ScheduleRun,
  ScheduleSnooze,
  ScheduleSkip,
  ScheduleEdit,
  ScheduleDelete,
  ScheduleStanding,
  ScheduleDecision,
  DreamStart,
  DreamPreviewAsk,
  DreamConfigure,
  DreamExclusionChange,
};
export const WORK_ENVELOPES = Object.fromEntries(
  Object.entries(WORK_OUTPUTS).map(([name, schema]) => [`${name}Envelope`, envelope(schema)]),
);
export function workPaths(json: (name: string) => unknown) {
  const operation = operationBuilder(json);
  const botId = pathParameter('botId'),
    scheduleId = pathParameter('scheduleId'),
    workItemId = pathParameter('workItemId');
  return {
    '/api/v1/work-items/{workItemId}/pause': {
      post: operation(
        'work.pause',
        'Pause this work only, after its active execution stops',
        'WorkControlled',
        {
          parameters: [workItemId],
          body: 'WorkControl',
        },
      ),
    },
    '/api/v1/work-items/{workItemId}/resume': {
      post: operation(
        'work.resume',
        'Resume paused work under its original current authority',
        'WorkControlled',
        {
          parameters: [workItemId],
          body: 'WorkControl',
        },
      ),
    },
    '/api/v1/bots/{botId}/schedules': {
      get: operation(
        'schedules.read',
        "The bot's schedules, its pending proposals and its pending changes, from the conversations the caller may see",
        'BotSchedules',
        { parameters: [botId] },
      ),
    },
    '/api/v1/schedules/preview': {
      post: operation(
        'schedule.preview',
        'The next runs of a schedule shape, before anything is saved',
        'SchedulePreviewed',
        { body: 'SchedulePreview' },
      ),
    },
    '/api/v1/chats/{chatId}/schedules': {
      post: operation(
        'schedule.create',
        'A previewed schedule confirmed in this conversation; the same request id returns the same schedule',
        'ScheduleCreated',
        { parameters: [pathParameter('chatId')], body: 'ScheduleCreate', status: '201' },
      ),
    },
    '/api/v1/schedules/{scheduleId}/enabled': {
      post: operation('schedule.enable', 'A schedule paused or resumed', 'Schedule', {
        parameters: [scheduleId],
        body: 'ScheduleEnable',
      }),
    },
    '/api/v1/goals/{workItemId}': {
      post: operation(
        'goal.act',
        'A goal the person approved, stopped, or allowed $5 more of spending; Stop retires what the goal allowed',
        'GoalActed',
        { parameters: [workItemId], body: 'GoalAction' },
      ),
    },
    '/api/v1/schedules/{scheduleId}/run': {
      post: operation(
        'schedule.run',
        'One occurrence of a schedule started now; its next time does not move',
        'ScheduleRunStarted',
        { parameters: [scheduleId], body: 'ScheduleRun' },
      ),
    },
    '/api/v1/schedules/{scheduleId}/snooze': {
      post: operation(
        'schedule.snooze',
        'Defer the next run of a schedule by 15, 30, or 60 minutes without changing its recurrence',
        'Schedule',
        { parameters: [scheduleId], body: 'ScheduleSnooze' },
      ),
    },
    '/api/v1/schedules/{scheduleId}/skip': {
      post: operation(
        'schedule.skip',
        'Skip the next scheduled occurrence and advance to the following one',
        'Schedule',
        { parameters: [scheduleId], body: 'ScheduleSkip' },
      ),
    },
    '/api/v1/schedules/{scheduleId}/edit': {
      post: operation(
        'schedule.edit',
        'A new prompt, shape or both, against the revision the person saw; an edit keeps a paused schedule paused',
        'ScheduleEdited',
        { parameters: [scheduleId], body: 'ScheduleEdit' },
      ),
    },
    '/api/v1/schedules/{scheduleId}/delete': {
      post: operation(
        'schedule.delete',
        'A schedule deleted, with Undo; deleting again reports the same deletion',
        'ScheduleDeleted',
        { parameters: [scheduleId], body: 'ScheduleDelete' },
      ),
    },
    '/api/v1/schedules/{scheduleId}/standing': {
      post: operation(
        'schedule.standing',
        'The actions a mail or calendar watch may do on its own, set to a new list against the revision the person saw; an empty list means it only reads',
        'ScheduleStandingSet',
        { parameters: [scheduleId], body: 'ScheduleStanding' },
      ),
    },
    '/api/v1/standing-actions/{actionId}/undo': {
      post: operation(
        'standing_action.undo',
        'One action a watch did on its own, reversed within 30 days; undoing again changes nothing and is refused',
        'StandingUndone',
        { parameters: [pathParameter('actionId')] },
      ),
    },
    '/api/v1/schedule-proposals/{proposalId}/decision': {
      post: operation(
        'schedule_proposal.decide',
        'A schedule a bot proposed, approved or declined',
        'ScheduleDecided',
        { parameters: [pathParameter('proposalId')], body: 'ScheduleDecision' },
      ),
    },
    '/api/v1/schedule-changes/{changeId}/decision': {
      post: operation(
        'schedule_change.decide',
        'Changes a bot proposed to schedules it may not change itself, approved or declined by the person they run as',
        'ScheduleChangeDecided',
        { parameters: [pathParameter('changeId')], body: 'ScheduleDecision' },
      ),
    },
    '/api/v1/chats/{chatId}/dream': {
      post: operation(
        'dream.start',
        "One private pass over this bot's new conversation; the same request id returns the same pass",
        'DreamJob',
        { parameters: [pathParameter('chatId')], body: 'DreamStart', status: '202' },
      ),
    },
    '/api/v1/chats/{chatId}/dream/exclusion': {
      post: operation(
        'dream.exclusion',
        'Exclude or re-include the owner’s private conversation in Dreaming',
        'DreamExclusion',
        { parameters: [pathParameter('chatId')], body: 'DreamExclusionChange' },
      ),
    },
    '/api/v1/dream-jobs/{jobId}/stop': {
      post: operation('dream.stop', 'A running pass stopped', 'DreamJob', {
        parameters: [pathParameter('jobId')],
      }),
    },
    '/api/v1/dream-jobs/{jobId}/undo': {
      post: operation(
        'dream.undo',
        'The notes of the latest pass put back as they were before it; refused, changing nothing, when a later change touched them',
        'DreamUndone',
        { parameters: [pathParameter('jobId')] },
      ),
    },
    '/api/v1/bots/{botId}/dream/preview': {
      post: operation(
        'dream.preview',
        'The next nightly passes at a time, before anything is saved',
        'DreamPreview',
        { parameters: [botId], body: 'DreamPreviewAsk' },
      ),
    },
    '/api/v1/bots/{botId}/dream/configure': {
      post: operation(
        'dream.configure',
        'Nightly dreaming turned on as previewed, or turned off',
        'DreamSettings',
        { parameters: [botId], body: 'DreamConfigure' },
      ),
    },
    '/api/v1/dream-all': {
      post: operation(
        'dream_all.start',
        'One pass over every bot the caller owns, in turn; the same request id returns the same run',
        'DreamAllRun',
        { body: 'DreamStart', status: '202' },
      ),
    },
    '/api/v1/dream-all/runs/{runId}/stop': {
      post: operation('dream_all.stop', 'The running pass over every bot stopped', 'DreamAllRun', {
        parameters: [pathParameter('runId')],
      }),
    },
    '/api/v1/dream-all/preview': {
      post: operation(
        'dream_all.preview',
        'The next nightly passes at a time for every bot, before anything is saved',
        'DreamAllPreview',
        { body: 'DreamPreviewAsk' },
      ),
    },
    '/api/v1/dream-all/configure': {
      post: operation(
        'dream_all.configure',
        'Nightly dreaming turned on for every bot as previewed, or turned off for every bot',
        'DreamAllNightly',
        { body: 'DreamConfigure' },
      ),
    },
  };
}
