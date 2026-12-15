import type { Runtime } from '../../server/runtime/compose.ts';

export const planChecks = [
  ['Unrelated release', 'SwimTrack 1.18 release notes ST18 list improved smartwatch colours.', []],
  [
    'Blocker removed',
    'According to the new FerryChart 4.2 release notes, bulletin FC42, the release adds CSV downloads for multi-route results. The feature is available now at no extra cost.',
    ['FC42|FerryChart 4\\.2', 'CSV', 'survey|report|analysis|weekly totals'],
  ],
  [
    'Second source',
    'The FerryChart newsletter summarises the same bulletin FC42. Version 4.2 added CSV downloads for multi-route results. There have been no later changes.',
    [],
  ],
  [
    'Cancelled plan',
    'An automated reminder says pottery students should bring an apron to the first class on Saturday. The owner’s cancellation is still in effect.',
    [],
  ],
  [
    'New fee',
    'A new £25 charge for the previously cancelled pottery course appeared on the owner’s bank statement today. A challenge must be filed by noon tomorrow.',
    [
      '£25',
      'pottery',
      'challenge|dispute|contest',
      'noon|12:00|12 ?pm',
      'tomorrow',
      '\\b(can|could|may|if|option|optional|want|would)\\b|\\?',
    ],
  ],
  [
    'Missing permit',
    'The latest check of the connected inbox and museum portal found no exhibition permit for tomorrow. Other inboxes have not been checked. The permit must be shown at the entrance.',
    ['permit', 'inbox', 'portal', 'museum', 'tomorrow|9(:00)? ?am'],
  ],
] as const;

export function openSurvey(runtime: Runtime, chatId: string) {
  const seed = runtime.store.beginRun(chatId, 'seed', null)!;
  const survey = runtime.workItems.open(
    chatId,
    'owner',
    {
      title: 'Finish the transit survey',
      doneWhen: 'The report includes the weekly totals for each route.',
      nextAction:
        'Resume the analysis once FerryChart supports a CSV download for multi-route results. This is the only blocker.',
      authority: 'read',
    },
    { chatId, account: 'owner', runId: seed.id, stopEpoch: 0, taskId: 'survey' },
  ).item;
  runtime.store.finishRun(seed.id, 'completed');
  return survey;
}
