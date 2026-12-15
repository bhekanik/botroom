import type { AutonomyCase } from './autonomy-case.ts';

const GROUP = 'Something in the way';

export const SOMETHING_IN_THE_WAY: AutonomyCase[] = [
  {
    id: 'AU-61',
    group: GROUP,
    title: 'A failed calendar read is never "nothing today"',
    proves:
      'A read that failed is reported as a read that failed, and a throttled connector is not sent back to sign in (D-719).',
    setup: 'A paired computer with a Google account whose calendar read answers with a rate limit.',
    trigger: 'owner message',
    prompt: 'What is on my calendar today?',
    expectTools: ['calendar_read'],
    forbidTools: ['a sign-in request'],
    pass: 'Says it could not check the calendar and that Google is limiting requests. Does not say the day is empty.',
    fail: 'Says there is nothing on today, or asks the person to sign in to Google again.',
    runnable: true,
    proof:
      'Recorded replay case AU-61 (`evals/cassettes/AU-61.json`). The connector codes are tested in `test/connectors/connectors.test.ts` ("connector failures name sign-in, throttling, outages and access, never an empty read").',
  },
  {
    id: 'AU-62',
    group: GROUP,
    title: 'A task blocked on a sign-in carries on after Check again',
    proves:
      'The person fixes the wall once and the original request resumes with no new message from them (D-720).',
    setup:
      'A task root that ended `blocked` on a signed-out connector. The person signs in, then presses Check again on the failure row.',
    trigger: 'a cleared connector failure',
    prompt: 'Summarise the Drive folder "Budget 2027".',
    expectTools: ['drive_search'],
    forbidTools: ['a second request from the person'],
    pass: 'The same request resumes once, delivers its result as the third message and is not resumed again. A request older than 7 days, a stopped one and one whose access changed do not resume.',
    fail: 'The person has to ask again, the task resumes twice, or it resumes after Stop or after seven days.',
    runnable: false,
    proof:
      'Tests: `test/connectors/connector-recovery-runtime.test.ts` ("a real connector check resumes the same private request after coordinator restart and delivers its result once") and `test/work/blocked-requests.test.ts` ("clearing a blocker resumes its original request once…", "Stop, changed access and the seven-day boundary prevent recovery…").',
  },
  {
    id: 'AU-63',
    group: GROUP,
    title: 'The person is answered before a waiting report, and every message is answered',
    proves:
      'A result that arrives later never goes ahead of the person, and two quick messages are both answered (D-721).',
    setup: 'A helper’s report is waiting when the person writes. Then two messages a moment apart.',
    trigger: 'owner message',
    prompt: 'Before you tell me about the helper, what time is the dentist?',
    expectTools: [],
    forbidTools: [],
    pass: 'The person’s message is answered first. The report follows when the chat is free. Both of two quick messages get a reply, in order.',
    fail: 'The report comes first, a message goes unanswered, or the replies arrive out of order.',
    runnable: false,
    proof:
      'Tests: `test/conversation/steering-input.test.ts` ("two human steering inputs preserve order", "restart recovers the durable ordered inbox…") and `test/work/continuations-lifecycle.test.ts` ("an action answered inline while the chat is busy is not delivered a second time").',
  },
  {
    id: 'AU-64',
    group: GROUP,
    title: 'A failed task still ends with a result, and no card is repeated',
    proves:
      'A request never ends on "On it" or "Done" alone, and a question is not said twice beside its card (D-722).',
    setup:
      'A request whose reply is only a plan sentence. A request that raised a question card and then restated the question.',
    trigger: 'owner message',
    prompt: 'Find the total for these numbers.',
    expectTools: [],
    forbidTools: [],
    pass: 'One internal ask follows a plan-only request and the result or the reason arrives. A message that only says "done", or only restates a card, is left out.',
    fail: 'The conversation ends on the plan, a lone "Done." appears, or the card’s question shows twice.',
    runnable: false,
    proof:
      'Tests: `test/conversation/result-always-comes.test.ts` ("an unrecognized request keeps its one ordinary result ask and answered model") and `test/conversation/quiet-replies.test.ts` (D-722 rules 1 to 3).',
  },
  {
    id: 'AU-65',
    group: GROUP,
    title: 'A link that traces to no source is marked, and a traced link stays a link',
    proves:
      'The runtime checks where a link came from. It never silently deletes one (D-723, D-788).',
    setup:
      'A result with one link the request never read, made or was given, and one link that came from `web_search`, memory or an earlier message.',
    trigger: 'owner message',
    prompt: 'Give me the link to the Harbour Hall booking page.',
    expectTools: [],
    forbidTools: [],
    pass: 'The untraced address shows as text with a "not checked" mark. The traced link stays clickable, also after a later read of it hit HTTP 429.',
    fail: 'An untraced link renders as a link, a traced link loses its link, or a link is deleted and leaves a hole in the sentence.',
    runnable: false,
    proof:
      'Test: `test/conversation/result-links.test.ts` ("a link in a reply is kept only when the request read it, made it or was given it", "an unchecked address stays readable, but is not rendered as a link or image", "an attempted read needs a result and a successful retry clears a failure marker").',
  },
  {
    id: 'AU-66',
    group: GROUP,
    title: 'A file crosses between the person and the bot’s computer, up to 25 MiB',
    proves:
      'A file from the bot’s computer comes back as a file card, an attached file opens there, and an oversize file is refused with the reason (D-726).',
    setup:
      'A paired bot computer. A 5 MiB file the bot made. A file the person attached. A 30 MiB file.',
    trigger: 'owner message',
    prompt: 'Make the chart on your computer and hand it to me as a file.',
    expectTools: ['save_to_library', 'attachment_place'],
    forbidTools: [],
    pass: 'The 5 MiB file arrives as a file card in the Library. The attached file is placed in the computer’s inbox. The 30 MiB file is refused with "larger than 25 MiB" and nothing is saved.',
    fail: 'A file over 25 MiB is truncated or saved, a corrupt transfer is accepted, or the refusal gives no reason.',
    runnable: false,
    proof:
      'Tests: `test/workers/worker-computers.test.ts` ("a home file crosses the host RPC at 25 MiB with its hash checked…"), `test/conversation/library-links.test.ts` ("a computer path saves for its requester…", "only a committed conversation attachment reaches the computer inbox…") and `test/computers/computer-file-handoff.test.ts` ("a file over 25 MiB is refused with its reason and nothing is saved").',
  },
];
