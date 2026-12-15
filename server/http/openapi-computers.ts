import { envelope } from '../../contracts/index.ts';

import { computers } from '../../contracts/index.ts';

import { botIdParameter, pathParameter, queryParameter } from './openapi-operation.ts';
export const COMPUTER_OUTPUTS = {
  ComputerEnrollment: computers.ComputerEnrollment,
  ComputerEnrollmentProgress: computers.ComputerEnrollmentProgress,
  ComputerBoundaryChecked: computers.ComputerBoundaryChecked,
  ComputerRevoked: computers.ComputerRevoked,
  ComputerAccessChanged: computers.ComputerAccessChanged,
  ComputerToolsChanged: computers.ComputerToolsChanged,
  JobAccepted: computers.JobAccepted,
  JobCancelled: computers.JobCancelled,
  JobEvents: computers.JobEvents,
  NativeSessionResetDone: computers.NativeSessionResetDone,
  BotComputerLease: computers.BotComputerLease,
  BotComputerActed: computers.BotComputerActed,
  BotComputerReleased: computers.BotComputerReleased,
  BotComputerStopped: computers.BotComputerStopped,
  BotComputerActions: computers.BotComputerActions,
  BotComputerClearReceipt: computers.BotComputerClearReceipt,
  PrivateRangeChanged: computers.PrivateRangeChanged,
  BotComputerControl: computers.BotComputerControl,
  BotComputerTakeoverDismissed: computers.BotComputerTakeoverDismissed,
};
export const COMPUTER_INPUTS = {
  NoBody: computers.NoBody,
  ComputerEnroll: computers.ComputerEnroll,
  ComputerAccess: computers.ComputerAccess,
  ComputerTools: computers.ComputerTools,
  ComputerToolsUndo: computers.ComputerToolsUndo,
  JobSubmit: computers.JobSubmit,
  NativeSessionReset: computers.NativeSessionReset,
  BotComputerAcquire: computers.BotComputerAcquire,
  BotComputerAction: computers.BotComputerAction,
  BotComputerRelease: computers.BotComputerRelease,
  BotComputerClear: computers.BotComputerClear,
  PrivateRangeSet: computers.PrivateRangeSet,
  BotComputerTakeover: computers.BotComputerTakeover,
  BotComputerHandback: computers.BotComputerHandback,
  BotComputerDismissTakeover: computers.BotComputerDismissTakeover,
};
export const COMPUTER_ENVELOPES = Object.fromEntries(
  Object.entries(COMPUTER_OUTPUTS).map(([name, schema]) => [`${name}Envelope`, envelope(schema)]),
);
export function computerPaths(json: (name: string) => unknown) {
  const operation = (
    operationId: string,
    description: string,
    response: string,
    {
      parameters = [],
      body,
      status = '200',
    }: { parameters?: unknown[]; body?: string; status?: string } = {},
  ) => ({
    operationId,
    ...(parameters.length ? { parameters } : {}),
    ...(body ? { requestBody: { required: true, content: json(body) } } : {}),
    responses: {
      [status]: { description, content: json(`${response}Envelope`) },
      '403': {
        description: 'The refusal, in words for the person',
        content: json('ErrorEnvelope'),
      },
    },
  });
  const workerId = pathParameter('workerId'),
    chatId = pathParameter('chatId'),
    botId = pathParameter('botId'),
    jobId = pathParameter('jobId');
  const viewResponses = {
    '200': {
      description:
        "One file of the live viewer's web client, with the content type the computer gave it. `app` is the viewer page for the iPhone and Mac apps (D-1195).",
      content: { '*/*': { schema: { type: 'string', format: 'binary' } } },
    },
    '403': {
      description:
        'A token, an account that does not own the bot, or a host that does not serve the viewer',
      content: json('ErrorEnvelope'),
    },
    '404': {
      description:
        "No such chat, no session of the person's own running in it, or a file that is not part of the viewer",
      content: json('ErrorEnvelope'),
    },
  };
  return {
    '/api/v1/computers/enrollments': {
      post: operation(
        'computer.enroll',
        'A one-use code a computer pairs with, for ten minutes; the signed-in account becomes its owner',
        'ComputerEnrollment',
        { body: 'ComputerEnroll', status: '201' },
      ),
    },
    '/api/v1/computers/enrollments/{enrollmentId}': {
      get: operation(
        'computer.enrollment',
        'The setup steps a computer has reported so far for one code, and the computer once it has paired',
        'ComputerEnrollmentProgress',
        { parameters: [pathParameter('enrollmentId')] },
      ),
    },
    '/api/v1/computers/{workerId}/boundary-check': {
      post: operation(
        'computer.boundary',
        'The computer tries a direct connection from a command now and reports what happened and when',
        'ComputerBoundaryChecked',
        { parameters: [workerId], body: 'NoBody' },
      ),
    },
    '/api/v1/computers/{workerId}/revoke': {
      post: operation(
        'computer.revoke',
        "The computer's credential revoked and its unfinished work stopped",
        'ComputerRevoked',
        { parameters: [workerId], body: 'NoBody' },
      ),
    },
    '/api/v1/computers/{workerId}/access': {
      post: operation(
        'computer.access',
        'What bots may run on the computer: full access, ask every time, or off',
        'ComputerAccessChanged',
        { parameters: [workerId], body: 'ComputerAccess' },
      ),
    },
    '/api/v1/computers/{workerId}/tools': {
      post: operation(
        'computer.tools',
        'Which of the tools the computer offers are on for bots; a stale revision refuses',
        'ComputerToolsChanged',
        { parameters: [workerId], body: 'ComputerTools' },
      ),
    },
    '/api/v1/computers/{workerId}/tools/undo': {
      post: operation(
        'computer.tools_undo',
        'The list from before one change put back, while it is still the latest',
        'ComputerToolsChanged',
        { parameters: [workerId], body: 'ComputerToolsUndo' },
      ),
    },
    '/api/v1/chats/{chatId}/jobs': {
      post: operation(
        'job.submit',
        "A command or native agent run on one of the person's computers; the same request id returns the same job",
        'JobAccepted',
        { parameters: [chatId], body: 'JobSubmit', status: '202' },
      ),
    },
    '/api/v1/jobs/{jobId}/cancel': {
      post: operation(
        'job.cancel',
        'An unplaced job cancelled, or a placed one asked to stop',
        'JobCancelled',
        { parameters: [jobId], body: 'NoBody' },
      ),
    },
    '/api/v1/jobs/{jobId}/events': {
      get: operation(
        'job.events',
        "A job's progress after a cursor, a hundred events at a time",
        'JobEvents',
        { parameters: [jobId, queryParameter('after')] },
      ),
    },
    '/api/v1/chats/{chatId}/native-sessions/reset': {
      post: operation(
        'native_session.reset',
        'A fresh Codex or Claude Code context for one workspace; history is kept',
        'NativeSessionResetDone',
        { parameters: [chatId], body: 'NativeSessionReset' },
      ),
    },
    '/api/v1/chats/{chatId}/bot-computer/acquire': {
      post: operation(
        'bot_computer.acquire',
        "A lease on the bot's own desktop for this conversation",
        'BotComputerLease',
        { parameters: [chatId], body: 'BotComputerAcquire' },
      ),
    },
    '/api/v1/chats/{chatId}/bot-computer/actions': {
      post: operation(
        'bot_computer.act',
        "One action on the bot's desktop: a screenshot, a click, typing, keys or a command",
        'BotComputerActed',
        { parameters: [chatId], body: 'BotComputerAction' },
      ),
    },
    '/api/v1/chats/{chatId}/bot-computer/release': {
      post: operation(
        'bot_computer.release',
        'The lease ended, with a checkpoint when the person attests it is safe',
        'BotComputerReleased',
        { parameters: [chatId], body: 'BotComputerRelease' },
      ),
    },
    '/api/v1/chats/{chatId}/bot-computer/takeover': {
      post: operation(
        'bot_computer.takeover',
        "The bot's owner takes control of the computer the bot's lease holds, after the host stops what the bot left running and reloads the open pages. The bot's input is paused, its lease and deadline kept, the change recorded. Refused with 403 operation_denied and reason takeover_update_required, takeover_restart_required or takeover_not_contained when the host cannot confirm the containment; nothing changes then (D-1091)",
        'BotComputerControl',
        { parameters: [chatId], body: 'BotComputerTakeover' },
      ),
    },
    '/api/v1/chats/{chatId}/bot-computer/handback': {
      post: operation(
        'bot_computer.handback',
        'Control of the computer back to the bot, which resumes at its next step, the change recorded',
        'BotComputerControl',
        { parameters: [chatId], body: 'BotComputerHandback' },
      ),
    },
    '/api/v1/chats/{chatId}/bot-computer/dismiss-takeover': {
      post: operation(
        'bot_computer.dismiss_takeover',
        'Clear an active Take control prompt on the bot computer without releasing its lease',
        'BotComputerTakeoverDismissed',
        { parameters: [chatId], body: 'BotComputerDismissTakeover' },
      ),
    },
    '/api/v1/bots/{botId}/computer/stop': {
      post: operation(
        'bot_computer.stop',
        "The bot's computer paused, its files kept",
        'BotComputerStopped',
        { parameters: [botId], body: 'NoBody' },
      ),
    },
    '/api/v1/bots/{botId}/computer/actions': {
      get: operation(
        'bot_computer.actions',
        'The latest steps the bot took on its computer, newest first, for 90 days',
        'BotComputerActions',
        { parameters: [botId, queryParameter('limit')] },
      ),
    },
    '/api/v1/bots/{botId}/computer/still': {
      get: {
        operationId: 'bot_computer.still',
        parameters: [botIdParameter],
        responses: {
          '200': {
            description: "The last frame the bot's computer showed, as a JPEG or a PNG",
            content: {
              'image/jpeg': { schema: { type: 'string', format: 'binary' } },
              'image/png': { schema: { type: 'string', format: 'binary' } },
            },
          },
          '404': {
            description:
              'No such bot, or one the caller may not see, or a computer that has shown nothing yet',
            content: json('ErrorEnvelope'),
          },
        },
      },
    },
    '/api/v1/chats/{chatId}/bot-computer/view/': {
      get: {
        operationId: 'bot_computer.view_page',
        parameters: [chatId],
        responses: viewResponses,
      },
    },
    '/api/v1/chats/{chatId}/bot-computer/view/{asset}': {
      get: {
        operationId: 'bot_computer.view',
        parameters: [chatId, pathParameter('asset')],
        responses: viewResponses,
      },
    },
    '/api/v1/bots/{botId}/computer/clear': {
      post: operation(
        'bot_computer.clear',
        'Clear computer files and website sign-ins after explicit owner confirmation; repeat the same command to read its receipt',
        'BotComputerClearReceipt',
        { parameters: [botId], body: 'BotComputerClear' },
      ),
    },
    '/api/v1/bots/{botId}/computer/private-range': {
      post: operation(
        'bot_computer.private_range',
        "The one private range the bot's computer may reach opened, or closed",
        'PrivateRangeChanged',
        { parameters: [botId], body: 'PrivateRangeSet' },
      ),
    },
  };
}
