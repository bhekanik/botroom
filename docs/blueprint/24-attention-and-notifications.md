# 24: Attention and notifications

Attention is the only part of Botroom allowed to interrupt a person. Everything else waits to be looked at. This document specifies what earns an interruption, where it appears, how the app reaches the person when the app is closed, and how the client keeps itself honest while the connection is down.

One server-side list, the attention list, feeds three channels: the row of the bot or group it belongs to, the count in the title and on the badge, and one push notification to a device the person chose. There is no page of it (D-1137). A fourth surface, the activity rail, carries the work that is *not* an interruption. The card itself belongs to [19](19-approvals.md); the desk and roster belong to [05](05-workspace.md); the conversation's own reading position belongs to [06](06-the-conversation.md).

Attention is derived. It is a view over durable rows (runs, cards, jobs, journal entries) plus two presentation tables of its own. It never rewrites a transcript, a run, a job or an approval, so a bug here can hide a row but cannot change what happened.

## Three channels, one list

| Channel | What it carries | Where it is felt | Bound |
|---|---|---|---|
| the row | one dot, and the words of the most urgent thing that waits | the bot list, always on screen | one state per row; the rest is in the bot's Requests tab |
| the count | how many things wait on this person | the title, the app badge, the menu bar | the sum of the numbers on the rows |
| push | bot name, the message itself, tag and path (D-1221) | lock screen, app closed | one per conversation: waiting input, ended request or material unsolicited finding. Maximum 6 per device per minute |

Nothing else may notify. A surface that wants to tell the person something either adds a row to this list or does not tell them at all. The reason is that three channels reading one list can never disagree about what is waiting, and a second notification path would let the lock screen know something the app does not (D-056, D-184).

The list is per account. Every row belongs to exactly one account, and the filter is the same privacy check the snapshot uses, so a shared bot's private work is invisible to the other household account (D-184). A notification goes to an account only if that account's own list would show the item (D-185).

## The room taps you on the shoulder only when it must

A working bot does not call out; its face carries that. A helper finishing does not call out; its result goes to the bot that asked. A scheduled check that found nothing says nothing. The room is quiet, and the quiet is what makes the tap mean something.

One report does call out. A person who gave a bot a task and walked away is waiting for one thing, which is to hear that it ended. So when a person's request ends and the person is not in that conversation, Botroom sends one push (D-693).

So the taps are few and each one is a decision, a failure, a person named out loud, a reply the person has not seen, or the end of a task the person gave. There is no banner across the top, no sound, no badge on a face, no alarm colour, and no summary of a run that changed nothing.

The evidence for the restraint is the cost of getting it wrong: 61.2% of rejected proactive responses in one study were premature or excessive, clinical alerts are overridden about 90% of the time, and limiting an agent to one to three questions cut the attention cost by 36 to 73% while keeping 86 to 94% of the reward (`docs/research/one-thread-ux.md`, `docs/research/agent-autonomy.md`). A tap that is not needed is training to ignore the next one. The same lesson is item 8 of "What Botroom should not copy" in `docs/research/state-of-the-art-agents-2026.md`, and section 4's "Attention: summarise, batch and stop".

## A useful unsolicited message follows from judgment

A PA can tell the person something useful without a request for that specific insight (D-775).
The relevance, timing, closure and silence contract lives in [07](07-work-and-autonomy.md#the-pa-connects-discoveries-with-what-matters).
A source event alone earns no message. A notification mechanism alone does not prove that the PA understands what matters.

Reuse the ordinary conversation message and its existing unread result, roster dot and source details.
Lead with the fact and its relevance to the person's current context. Include a next step only when the person needs one.
A useful fact needs no approval card. A decision or action uses the existing card only when its policy requires one.
Keep [03](03-design-concept.md)'s calm hierarchy: no new banner, alert feed or operational chatter.

Stale, resolved, duplicate and unchanged signals produce no message, so they create no new attention event or push.
Re-check the underlying work before delivery so a queued finding cannot revive a resolved loop.
If the evidence changes a reported fact, state the correction once and keep the source trace.

A material unsolicited finding can also send a result push while the person is away (D-775).
It needs no earlier request to end and no pending decision. This extends D-693's trigger.
Keep the existing account filter, presence check, enabled-device choice, deduplication and private payload rules (D-695).
One useful finding produces one notification. Routine checks, internal handoffs and unchanged status produce none.

## What needs the person is a decision, not a message

Four kinds of item exist. Each names the durable thing it stands for, so clearing one clears the other.

| Kind | What it is | Created by | Settled by | Counted |
|---|---|---|---|---|
| `input` | A card waiting for an answer | the card's own pending row | the card's decision, expiry or withdrawal | yes |
| `failure` | A run or delivery that ended failed, interrupted or expired with no later run, or a computer job whose outcome is unknown | the run or job ending | seeing it, a later successful run, the doctor, dream's judgement, or a decision | yes |
| `result` | A committed reply this account has not viewed | a committed assistant entry | a read receipt | no |
| `escalation` | A bot in a group named a person by `@name` and needs that person | the group turn | that person choosing **Not now**, sending a group message or the group closing | yes |

The `input` rows are the one card component of [19](19-approvals.md): execution approval, policy review, `ask_user` question, task-intent question, credential request, setting card, skill draft, schedule proposal, schedule change, timezone question and reminder. Because one card at a time may be live per conversation (D-189), a single run cannot stack five questions into this list: a conversation's waiting asks are one row that opens the live card, and the number still counts each ask ([19](19-approvals.md) "One card at a time"; `rosterSignals` in `server/bots/roster-signals.ts`).

A `failure` row shows one plain sentence produced from the typed reason, never a stack trace and never a raw upstream body (D-190, D-392; the fixed list and its sentences are in [27](27-doctor-observability-and-evals.md)). The doctor's state is a quiet second line where it exists: "Botroom will try again at 14:05 · Don't retry", "Botroom tried 3 times.", "Botroom didn't retry: this reply had already started using tools." A row never invites the person to decide something the doctor is already handling.

A `result` row means a committed reply is available. It does not mean the work succeeded, and it is never counted in the number. Current work state stays authoritative. Two results can push while the person is away: the end of their request (D-693), or a material unsolicited finding (D-775).

### What never appears

- A helper that is merely running. It shows as a rail line, and as a card in Nerd view ([05](05-workspace.md)), and makes the bot `helping`, not `needs_you` (D-124).
- A reply that only reports a wait, or a result whose outcome did not change. Such a reply posts nothing, so it is not a committed entry and cannot be unread; the read side decides this, not the model (D-186).
- A computer job that definitively failed. The bot already said so in its conversation and there is nothing the person can do with the row. Only a job whose outcome is unknown (`needs_review`) is listed, because it may have happened and someone has to look.
- A failed hand-off a later hand-off replaced (`superseded/later_handoff`), a failure dream judged done or unfinished, and a failure the person has already had in front of them (D-190, [27](27-doctor-observability-and-evals.md)).
- A schedule occurrence a constraint suppressed. The receipt sits under Technical details in the rail, because a suppression is not a decision and a constraint never suppresses an alert or a work item (D-171).
- A failed optional paired-computer connector check (`gog` or `gws`), whether or not an App connection covers that account and service (D-921). Settings → Tools keeps the computer diagnostic, and the rows stay quiet.
- A standing read grant card for an own-account connector (retired by D-912) or a routine public-web browsing or action card on the bot's own computer (removed by D-763).
- Anything belonging to another account, and anything from a conversation that account cannot see.

### Looking is not deciding

Selecting a bot or a group never clears a receipt on an approval, a question or a card. The only two acts that move this list are a receipt on a reply and a decision on a card.

The one exception is a failure, because there is nothing to decide: a failed run and a computer job whose outcome is unknown are marked seen when their conversation is open in front of the person (`failure_seen`, keyed `job-<id>` for a job and by run id for a run). Reading a group marks the failures of its bots' threads there. Without that the row could never leave. The mark is keyed by run or job, so a newer failure in the same conversation is unseen again. A seen failure leaves the count, the row and the unread list of that account, and of no other account.

### A group reaches one person, never the whole room

In a group, an approval or question is decided by the person it belongs to. Everyone else reads "Chef is waiting for Naledi" in place of the card, with no command, path or file name (D-182). A computer approval reaches only that computer's owner. A card in a group reaches only the person whose request raised it, on the group's row (D-1137). Other people's messages in a group create unread results for the other members, and receipts stay per account ([09](09-group-chats.md)).

`@person` from a bot is the group's way of asking a specific person for something. It creates one `escalation` row for that person, deep-linked to the message, and it is counted like a decision. The room's turn budget is counted outside the model, so a group cannot escalate its way past three rounds or ten bot messages per human message (D-181).

## A row carries what waits, and there is no list of it

What waits is on the row of the bot or group it belongs to (D-1137). There is no page, no sidebar entry and no second list. The bot panel's Requests tab is the same list narrowed to one bot, then that bot's past requests (D-764, D-900).

One function, `rosterSignals` (`server/bots/roster-signals.ts`), puts each item of the account's attention list on exactly one row, and the count is the sum of the numbers on the rows. So the two cannot disagree.

| What waits | Where it shows | Words | What opening the row opens |
|---|---|---|---|
| A card or question in the bot's conversation | The bot's row | "Needs your approval", "Needs your answer", "Needs a setting from you", "Needs a credential from you", "Needs you to review a skill", "Needs you to confirm a schedule", "Needs you to finish setting up" | The oldest open one |
| A rule that dream proposed (D-1161) | The row of the bot it is for, in that bot's own conversation | "Needs you to decide a rule" | The rule's card, with Keep rule and Drop |
| An App connection that needs a new sign-in (D-1146) | The row of the bot whose conversation met the break, else the owner's private conversation with the latest run | "Needs you to sign in to an app again" | Settings → Tools → App connections, on the web and in the apps (D-1161) |
| A ChatGPT sign-in that OpenAI refuses to renew (D-1260) | The row of the bot in the owner of the sign-in's private conversation with the latest run | "Needs you to sign in to ChatGPT again" | Settings → Models, on the web and in the apps |
| A card raised by a scheduled or wake task | The row of the bot whose conversation it delivers to | the same | The card, in that conversation |
| A card in a hand-off between bots | The row of the bot that asks | the same | The hand-off's own thread; the apps open it in a sheet |
| A run or computer task that did not finish | The row of the bot whose conversation it is in | "Couldn’t finish · {reason}", "A computer task didn’t finish" | The conversation at its latest message, where the status line is |
| A bot's `@person` in a group | The group's row, for that person | "{bot} asks you" | That message |
| A card in a group | The group's row, for the person whose request raised it | "{bot} needs your approval" | The room, where **Review** opens the card |
| A failure in a group | The group's row | "{bot} couldn’t finish" | The room; reading it settles it |
| A new reply | The bot's or the group's row | no words; a dot, and a heavier name | The latest message, with a pill that counts the earlier unread ones |

A helper's own thread asks nothing and has no row: a helper may only read, and what it blocks on goes to the bot that asked. A reply inside a hand-off has no row, because it goes to the bot that asked. A note that a bot asks to share is an ordinary approval card. A note that dream wrote needs no answer. A question a bot asks in plain words is in its conversation and its Requests tab, and is an unread reply.

A row shows its most urgent state: approval, then input, then failure, then a new reply. When more than one thing waits it ends "· {n} waiting", and n counts every ask and failure on that row. The words may take two lines, so a narrow list never cuts the number off. The accessible name says the words once, and colour is never the only sign. A conversation's waiting asks are one row that opens the live card.

A failure names its reason while the bot's activity is that failure. A row of a bot that works shows the work, unless something waits: what waits comes first.

### Arriving from a row

A row opens `/b/<botId>/c/<chatId>?card=<anchor>` or `/g/<groupId>?card=<message>`. The server names the thread and the anchor on the row (`roster.waiting`), so every client lands on the same thing. The anchor is the card id, `received-<eventId>`, `work-status`, `credential-<id>` or `skill-<id>`. Arriving loads the transcript window around the anchor when it is above the loaded range, scrolls to it, pulses it once and moves focus to it. The anchor is the contract between a row, a notification and the transcript, so a card keeps its id after it settles (D-184, D-093). What a settled card's anchor opens is in [05](05-workspace.md) "Card anchors".

Opening the conversation that is already open does not move the person. With no card and no unread reply, a conversation opens where [06](06-the-conversation.md) says.

Every kind of item in `NEEDS` (`contracts/display/waiting-words.ts`) has a place where the person can act on it, on the web and in the apps (D-1161). A test on each client fails when a kind has none: `web/test/chat/needs-place.test.ts` and `RuleCardTests.everyKindOfNeedsYouItemHasAPlaceToActOn`. `test/notifications/needs-kinds.test.ts` fails when the apps' `NeedsPlace` misses a kind. When the anchor is not found, the client says "That item was already handled" only if the item is no longer in the attention list. In the Apple apps, that notice renders in neutral muted text (`Palette.muted`) and auto-dismisses after four seconds (`ConversationStore.swift`, `ConversationView.swift`). An item that is still open says it is still waiting, stays visible in red, and points to the Requests list.

### Mark all as read

The button exists for one job: clearing a backlog of results a person has decided not to read. It is a read-through to the newest result shown, in one request, and it can never touch a decision.

It is in the `⋯` menu of the bot list on the web, in the title's menu on the iPhone, and in the list's `⋯` menu on the Mac. ⌘K and the apps' Search have it too (D-1137).

- Body: `{through, context, chatId?, groups?}` where `through` is the newest event id the list showed. With only a group unread, `through` is 1. `groups` lists each unread group as the list showed it: `{groupId, through, replyAt}`, from the group's `lastMessageId` and `botReplyAt`.
- In one transaction it marks every unread `result` event with `id <= through` for this account, in the conversations it can see, or only in `chatId`.
- Without `chatId` it also marks each listed group as read, through its `through` message and its `replyAt` reply, and no failure in them. A message or reply that came after the list was shown stays unread. A group that is not listed is not marked.
- It never marks a failure, and never an event newer than `through`. A retry marks 0 and is harmless.
- The response is `{saved: true, marked: <n>}`. On failure it says "Couldn't mark them as read." with Try again; on success it says "Marked as read".
- No confirmation and no Undo. A read marker is not a decision, and asking permission for it would be ceremony.
- It is disabled while the app cannot be reached and when nothing is unread, because a marker that cannot be saved must not look saved.

One request covers every conversation the account can see, however long the backlog: the list is bounded and the server's mark is not.

### The number

The number counts visible input requests, failed work and escalations, and it is the sum of the numbers on the rows. Optional computer diagnostics stay in Settings. A conversation with an unread failure reply does not also count its failed latest run, because two reports of one failure are one thing to look at. Results are never counted. The same number is in the document title (`(2) Botroom`), the room's line ("2 things need you"), the app badge and the menu bar, and nowhere else. When only results are unread there is no number, just the dot on the row.

The bot's face never carries the count (D-124). In the collapsed 64 px rail the row's dot is the only thing on the face, and its tooltip and label say the words, per [05](05-workspace.md).

### When nothing waits

Nothing is drawn. A calm list is a list of last words. A card whose decision fails keeps its state and says why, per [19](19-approvals.md), and its row stays.

## Unread is a receipt, not a claim

### A receipt is a viewport fact

Botroom records a reply as viewed only while the document is visible and focused, with no dialog or navigation overlay covering it, and with at least 48 vertical pixels of the message in the viewport, or the whole message when it is shorter than that. It is a receipt for having had it on screen, not a claim that the person read every word.

- A reply streamed live is not a committed event and is never counted.
- Earlier off-screen replies stay unread even if a later reply was visible.
- Receipts merge across tabs of the same account and survive reload and restart. The other household account keeps independent receipts.
- Replies that existed before receipts did start out unread, because there is no earlier evidence. The blueprint states this rather than pretending the backlog was read.

### The divider

"New messages" is drawn once per visit, directly before the earliest unread committed assistant message. The conversation opens at its latest message, and a pill at the top says how many unread messages are above the view and goes to the divider (D-1267). The boundary stays fixed for that visit, including while new replies arrive and receipts commit. The next visit recalculates it, and when everything has been viewed no divider appears. One divider per visit is what makes it a place rather than a moving target.

### The bot's row

An unread message needs no decision, and a decision is not a message, so a decision has words and an unread message has only its dot. The table in [A row carries what waits](#a-row-carries-what-waits-and-there-is-no-list-of-it) says what each row opens.

### Returning after time away

There is no summary of time away (D-1164). A return shows the bot list as it is: what waits is on its rows, and nothing sits above the bots. The desk itself opens where the person stopped; [06](06-the-conversation.md) owns that reading position.

## The rail shows the work, never the machinery

The activity rail is the margin, not a second column. It answers "what is happening right now" for the bot in front of the person, and it never asks for anything.

- Desktop: 220 px to the right of the 760 px column, separated by a hairline, with no background of its own. Visible only when there is activity or when the person opens it.
- With the bot panel open, the rail's lines show in the panel's Work tab, so the transcript never narrows below 560 px. The panel keeps its seven tabs and has no Activity tab (D-395, D-528, D-766).
- Phone: one line under the header with a count, expanding to a sheet.
- It shows the current run (trigger, step, elapsed, stop), running helpers (profile, verb, elapsed, stop), recent completed and failed helpers as one line each, the last dream digest, and context and cost under Technical details.
- It never shows a tool call, a chain of thought, raw output, or a second copy of any message.

That last rule is what keeps the rail from becoming a second transcript the person has to read. A schedule occurrence that a constraint suppressed appears here, under Technical details (D-171). Nothing else is suppressed, because no alert policy exists to suppress it (Q49).

## One stream keeps the room current

### One stream per tab

The app opens exactly one event stream per tab, at the router root, for every signed-in route. It is never per page and never per conversation. Two streams in one tab would double the invalidations and could interleave two resets. The connection survives route changes and is closed on sign-out.

The stream is the only push channel inside the app: the server diffs each concern and publishes only changes, and a one-second sweep runs only while a stream is open.

### Events carry ids, never a body

An event is a type, an opaque cursor, the runtime epoch, the minimal authorised resource ids and an optional `data` object of derived values that are not content: a bot's `activity`, a tool's kind, a setting key. It carries no revision (D-509). Bodies come back through the read endpoints, so authorisation stays on the read, and an event can never leak a body to a client that is not allowed to fetch it (D-055; the envelope and cursor rules are [23](23-application-contract.md)).

| Event | Effect on the client |
|---|---|
| `bot.activity {botId, activity}` | patch the roster row, so a face changes within a frame |
| `chat.updated {chatId, botId, chat?}` | merge the run status into that chat's row in every cached state; read the account when there is no status or a state does not list the chat (D-1179) |
| `transcript.appended {chatId}` | fetch entries after the last one held, one fetch per conversation |
| `transcript.live {chatId}` | same fetch, started at least 250 ms after the previous one |
| `progress {chatId, tool}` | patch the tool line |
| `cards.changed {chatId}` | invalidate the chat's cards |
| `attention.changed {accountContext}` | invalidate attention for this account only |
| `jobs.changed {chatId, jobId}` | invalidate the job |
| `workers.changed` | invalidate computers |
| `dream.changed {botId}` | invalidate the dream state |
| `settings.changed {key}` | invalidate that setting; `subscription` is the ChatGPT sign-in, told to that account only on each change of its flow (D-614) |
| `group.updated {groupId}` | invalidate the group |
| `reset {}` | invalidate everything active |

`attention.changed` is delivered to every session of the account it concerns and to no other account. A receipt in one tab therefore updates the other tabs of the same person, and never another person's badge. The event that a receipt causes carries the receipted event IDs as `read`. The tab that posted them clears its own copy and does not read the account again; every other cached state it holds reads once when it is next shown, whatever order the response and the echo arrive in. When its copy cannot be cleared exactly (a failure or an ID outside its unread list) it reads as before (D-1176, D-1186).

### Reconnecting

The client owns the reconnect. On any stream error it closes the `EventSource` itself, because a browser `EventSource` retry hides when the attempt happens and a 404 or 401 would look like any other drop.

States: `connecting` before the first open, `live` while open, `down` when the stream ended, `offline` when the browser reports no network. `offline` describes the device rather than the server, and it is the one case no retry can fix.

- Backoff is 1 s, 2 s, 5 s, 10 s, then every 10 s, and the counter resets when a stream opens.
- Each attempt probes the stream endpoint and reads only the status line: `401` means signed out, so the app goes to sign-in and remembers the page; anything else means retry.
- A 404 is a fault, such as a proxy in the way, shown as `down`, never quietly polled.
- While `down`, a slim pill under the header reads "Reconnecting…" with the remaining seconds and "Retry now". The seconds are counted on screen so the wait is honest.
- While `offline`, the pill reads "You're offline. Botroom reconnects when you're back." with no countdown and no button, because the browser's `online` event is the trigger. On `online` the client opens a fresh stream at once and resets the backoff.
- Before the first open there is no pill: the page shows its own loading state, and a first connection that fails moves straight to `down` with the countdown.
- Faces freeze in their last pose and stop their motion. A stale connection is not a bot state.
- A decision card's buttons are disabled while the app cannot be reached, with "Reconnecting…" as the title and one visible line. A stream that is down while the server still answers leaves the buttons working, because the failure may be the stream alone.

The pill is one line, muted chrome, `role="status"` and `aria-live="polite"`, and it disappears without ceremony when the stream opens. It is the only thing that changes on screen when the connection is lost, besides the faces.

### What recovers, and what must not replay

On the first open of a page, the client asks the server's event cursor (`meta.cursor` of `GET /api/v1/capabilities`) and reads again only the cached states whose `activityCursor` is older, because only those can have missed an event before the stream subscribed (D-1186). On every reopen after an error the client refetches the active snapshot and the transcript delta, because a recreated stream may have missed events. Replay by cursor is used where the epoch still matches; a restart, an old cursor, a malformed cursor or an ahead cursor yields `reset`, which invalidates everything active (D-055).

What must not happen is a replay of the arrival: no bot may appear to say again what it said while the person was disconnected, and no animation may run twice. On a `reset` the same work is shown again, not the same events (D-057).

The target has no polling loop. While the stream is down the last snapshot stays on screen, marked stale by the pill, and one full read plus replay repairs it when the stream returns.

### Limits

- A deleted session (sign-out, a password change that revokes sessions) and a token revoke close that session's streams at once (D-741). A 15 s ping comment revalidates the session, so one that ended without Better Auth deleting its row stops receiving within 15 s.
- The in-memory buffer holds 1,000 events; an event older than the buffer yields `reset`.
- 256 KiB of unsent backlog disconnects a slow client rather than queueing it without bound (D-055).

## Push carries the message, and withdraws it once the item is past

Push is the one channel that leaves the house. A push names the bot and carries the message itself, so the person can tell from the notification whether it matters (D-1221). The lock screen is the operating system's to guard: its preview setting (for example "Show Previews: When Unlocked" on an iPhone) decides whether a locked device shows the text.

### What leaves the server

`needsYouPayload`, `resultPayload` and `escalationPayload` in `server/notifications/push-payloads.ts` build the Web Push payload. A waiting item looks like this:

```json
{ "v": 1,
  "kind": "needs-you",
  "botName": "PA",
  "url": "/b/<botId>/c/<chatId>?card=<target>",
  "asks": 3,
  "tag": "sha256('chat:' + chatId), base64url, 32 chars",
  "chatId": "<chatId>",
  "cardId": "<target>",
  "body": "Book the 09:10 train to Leeds? (Yes / No)",
  "priority": "urgent",
  "timestamp": 1765455840000,
  "badge": 3,
  "expiresAt": 1765459440000,
  "options": ["Yes", "No"] }
```

`kind` is `needs-you` or `escalation` when something waits, `result` for an ended request or a material unsolicited finding (D-693, D-775), and `test` for a test notification. The APNs payload names the same waiting kind `input` (D-511).
A `result` push has no `asks`. Its `url` ends in the result's anchor.
`botName` is at most 60 characters.
`asks` counts this account's own waiting items in that chat.

`body` is the message itself, at most 220 characters, from `formatNotificationBody` in `server/notifications/push-messages.ts`. The server strips Markdown and control characters and cuts at a word with an ellipsis. What fills it depends on the item:

- A question: the question, with two or three suggested answers in brackets when they fit.
- An approval or a policy card: what the bot wants to do, for example "Send email to sam@example.com: Invoice 1042".
- A credential request: the secret's label and why the bot needs it, never the value.
- A setting card: the change's title and reason.
- A skill draft: its name and description.
- A schedule proposal: the schedule's prompt.
- An escalation: the start of the bot's last message in the group.
- A finished request or a finding: the start of the bot's reply.

`subtitle` is at most 80 characters. An escalation carries the group's name there.
`options` holds up to three answer labels of at most 28 characters each.
`priority` is `urgent`, `normal` or `passive`. A `passive` push shows without sound.
`expiresAt` is the item's own expiry in epoch milliseconds, when the item has one.
`badge` is the account's waiting count. `timestamp` is when the item arrived.
`imageUrl` is an `https` image from the reply's Markdown, when it has one.

`tag` names the conversation (D-612). The Web Push `topic` is the same value, so a push service that still holds an undelivered notification for the chat replaces it with the newer one.
`web-push` encrypts each device's payload with VAPID and RFC 8291.
The push service sees the delivery, size and timing. It never sees the content.

Ids appear in `chatId`, `cardId` and the in-app URL. The service worker validates the whole URL: `safePath` accepts a single leading slash, no backslash or whitespace, and fewer than 512 characters, and falls back to `/` for anything else.

`describePush` in `web/pwa/sw.js` builds the visible notification:

- what waits: the title is the bot's name, followed by ` · <subtitle>` when there is one. The body is `body`, with "(3 asks)" after it when more than one ask waits. Without a `body`, it is "Needs you", or "Needs you · 3 asks" (at most 99). The notification's tag is `card:<cardId>`, so a newer push for the same card replaces the older one. The one action is **Review** for an approval, a policy card or a setting card, and **Respond** for anything else.
- a request that ended: the title is the bot's name, and the body is the start of the reply. Without a `body`, it is "Your task has ended. A reply is waiting." The actions are **Mark as read** and **Open**.
- a test: title "Botroom", body "Notifications are on for this device."
- anything unreadable: title "Botroom", body "Something needs you", which still opens the app, because a browser requires every push to show something.

### A notification goes away once its item is past

`server/notifications/push-lifecycle.ts` records every alert the server delivers in `push_active`, one row per item and account. On each `cards.changed`, `attention.changed` or `group.updated` event, and when the earliest `expiresAt` comes due, `clearStalePushes` checks every row. It withdraws the alert and drops the row when one of these is true:

- The item no longer waits for that account, because it was answered, withdrawn or expired.
- The item's `expiresAt` has passed.
- A result alert's chat has no unread reply left for that account.

How the alert leaves the device depends on the transport:

| Device | What removes the alert |
|---|---|
| iPhone and Mac app | The server sends a background APNs push, `kind: 'clear'`, with the tags, card ids and chat ids to remove (`server/notifications/apns-payloads.ts`). The app calls `removeDeliveredNotifications` for each match (`apple/Packages/BotroomKit/Sources/BotroomFeatures/Notifications/NotificationCoordinator.swift`). |
| Browser or installed web app | The server sends no clear push to a web subscription. An open Botroom page closes service-worker notifications whose card no longer waits, whose chat has no unread reply or whose `expiresAt` has passed, on each attention update (`clearStaleServiceWorkerNotifications` in `web/src/notifications/notifications.ts`). The service worker also closes expired notifications when the next push arrives (`clearStaleNotifications` in `web/pwa/sw.js`). |

On the web, with no Botroom page open, an alert for a card answered elsewhere stays on the device until a Botroom page opens. An expired one stays until the next push arrives or a page opens.

Clearing a conversation keeps its `push_active` rows, so the sweep withdraws its alerts. A workspace reset deletes them (`server/store/table-classification.ts`).

### Who is told

Recipients are exactly the accounts whose own attention list holds the item, tested per account against the same filter the snapshot uses. Consequences, all deliberate:

- Something that blocks a bot, or names a person, sends one: an approval, a question, a credential request, a setting card, a skill draft, a schedule proposal or change, and an `escalation` (D-462).
- The end of a person's request sends one, when that person is not in the conversation (D-693). The request ended when it is done, when it is blocked, or when it needs a decision. A request that ends on a card sends that card's push and no second one. The person is in the conversation when it is open, visible and focused on one of their devices, which is the condition a view receipt uses; a request that ends while the person watches sends nothing. The server knows because the web client says so: it reports the chat it shows when that changes and every 30 seconds while it stays, and the server counts a report for 60 seconds while one of the account's event streams is still open. It never polls (D-695). The push goes to the account that made the request.
- A material unsolicited finding can send one result push to the account it concerns while that person is away (D-775). Its relevance to that person must earn the interruption. Re-check the source and work state before delivery.
- A `failure` alone, a progress note, a routine schedule or wake result, and dreaming's own work wait for the person's next look. Their origin never earns a push. D-775's relevance judgment can qualify a meaningful discovery from an authorized check.
- A computer approval reaches only that computer's owner.
- A group's items reach its members.
- If the visibility check throws, nobody is told. Fail closed.
- Items already waiting when the server starts are not announced. A restart must not fire last night's backlog at a phone.
- Only new items send a notification. A card that arrives while the person is looking at the desk still sends one; the app cannot know whether the device is in a pocket, and a bot that waits unanswered costs more than a second buzz. A finished request is the opposite case: the person who watched it end needs no report.
- New asks in one chat found in one scan make one push per device, linked to the first of them; the app opens the live ask from any ask's link (D-189). The count is per account, so an ask only a computer's owner can see is neither counted nor linked for anyone else.

### Storage and keys

| Table | Holds | Lifetime |
|---|---|---|
| `push_vapid` | one row: the VAPID key pair, private half sealed with AES-256-GCM under an HKDF-SHA256 label derived from `BETTER_AUTH_SECRET` | until replaced |
| `push_subscriptions` | one row per browser endpoint: endpoint, `p256dh`, `auth`, owning account, the sign-in that subscribed, created, last success, and for a row from before sign-ins owned subscriptions, the time it goes | until removed or that sign-in ends; a row with no sign-in until its `legacyUntil`; at most 10 per account |
| `push_sent` | one row per item ever announced: key `<chatId>:<target>`, created | 30 days |
| `push_active` | one row per alert still on a device: item key, account, kind, chat id, card id, tag, expiry, created. It holds ids and a tag, never message text | until the sweep withdraws the alert |

The private key is never in an environment file. Changing `BETTER_AUTH_SECRET` makes it unreadable; Settings then cannot turn notifications on, and the fix is to delete the `push_vapid` row and enable notifications again on each device. That is stated in the settings row rather than discovered as a silent failure.

An endpoint is a URL a signed-in person chose and the server then calls, so only `https` on a known push service is accepted: `fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.push.apple.com`, `*.notify.windows.com`. An address inside the host's own network is refused, so push cannot be aimed at the LAN.

### Bounds

- TTL 3600 s, so a notification that could not be delivered is dropped within the hour instead of arriving the next morning.
- 6 notifications per device per 60 s; beyond that, one is dropped rather than queued.
- At most 10 subscriptions per account, one row per endpoint, so one browser re-subscribing does not accumulate rows.
- One sent record per item, which is what makes "only new items" true across a restart.
- `urgency: high`, `topic: <tag>`, 10 s request timeout. The topic is per chat too, so a push service holding an undelivered notification for the chat replaces it with the newer one.

### Lifecycle

- Enabling asks for notification permission on the click, never on page load, then subscribes the device and sends one test notification so the person learns what it looks like.
- Disabling removes that endpoint's row and nothing else. Turning notifications off in the browser is also honoured: the send fails and the row is removed on 404/410.
- Signing out on a device removes that device's subscription, so a shared laptop stops receiving another person's items.
- A `404` or `410` from the push service removes the dead subscription; any other failure is logged and dropped without retry.
- A failed push never affects the run, the request or the card that raised the item.

### iPhone

iOS delivers web push only to an app installed from the Home Screen, from iOS 16.4. The row therefore reads "Install Botroom first" while the app runs in a Safari tab, with the Share → Add to Home Screen steps beside it, instead of offering a switch that cannot work. [25](25-ios-app.md) replaces this with native delivery later; until then this is the phone story.

## Batching, and no engagement-shaped proactivity

The room never manufactures a reason to be opened. Concretely:

- **One push per conversation per scan.** Each item is pushed once, not once per event, and never as a digest of the last hour. New asks in one chat make one push that says how many asks wait there (D-612). The Web Push `topic` names the chat, so a push service holds only the newest undelivered notification for it. On the device, a waiting item's notification is tagged by its card, and it goes away once the card no longer waits (D-1221).
- **Nothing that changed nothing.** A wake, a watch or a heartbeat that finds no change replies with the silent-OK token and posts nothing (D-162, D-387). Dream's no-op records that it ran and writes no note, no proposal and no digest line. The doctor's clean night writes no event.
- **Initiative stays inside its granted scope.** Watches, wakes and proactive checks may read, use the bot's own computer, message teammates and use granted capabilities, while excluding personal paired-computer jobs, connected-app writes and ungranted sends (D-792). When an unattended run hits a crossing that permits human review, it queues one card on the bot's row and moves on rather than polling or repeating (D-793); material unsolicited findings follow D-775.
- **No engagement machinery.** No streaks, no "we missed you", no summary of a week with nothing in it, no unread bait, no notification for a routine reply that does not end a request or carry a material unsolicited finding (D-775) or opt-in schedule push (D-810), no second notification for the same finished request, no repeated nudge for an item the person is deliberately ignoring. The list is allowed to sit there. Pulse ends a burst with "Great, that's it for today" for the same reason.
- **Rates exist for the device, not for the product.** The 6-per-minute cap protects a phone from a burst; it is not a budget to spend.
- **No quiet hours and no notification policy.** There are no quiet hours for notifications (a bot's heartbeat has its own, D-1235), no severity router and no immediate-versus-digest tier (Q49, D-480). The old memory blueprint's alert policy is not part of this design: no limit of 3 interrupts a day and 1 an hour, no alert ledger, and no 7-day then 30-day suppression of a dismissed alert (D-517). A row cannot be dismissed, so there is nothing to suppress. The bounds on interruption are the ones above: four kinds, one live card per conversation (D-189), one push per conversation per scan, one push for a request that ended (D-693) and the device cap.

There is no "tell me when a bot finishes" switch, because that is what Botroom does: the end of a person's request pushes once when the person is not in that conversation (D-693). The person may turn on a sound for what waits and a push for a schedule's result in the app's notification settings; both are off by default (D-810). Every other result waits for the person's next look (Q123, D-462).

## The installable app stores only its own build

### Install

Botroom installs as an app from the same origin, with no second client to keep in step. Installing is what makes push possible on a phone and what removes the browser chrome from the room. Settings → General → Install on your phone carries the steps and, where the browser offers one, the Install button; the `beforeinstallprompt` event is captured at app registration rather than in Settings, because Chrome fires it once and early. Installing needs an https address.

Installed, the app should feel like the room and not like a website in a frame: the same matte chrome, the same faces, no address bar, the status bar following the dark theme.

### The worker stores three things

Botroom's own service worker, no Workbox, deliberately. It stores exactly three kinds of response: the hashed build files under `/assets/`, which are immutable because Vite content-hashes them; a fixed precache of `offline.html`, `offline.css`, `offline.js`, `favicon.svg` and `icon-192`; and the offline page, served in place of a navigation that could not reach the server.

It never caches the app page, the app shell, an API response, an upload, or the event stream. `/api/*` is not intercepted at all, so the browser handles it exactly as if no worker existed. The reason is the signed-out device: a cache holding a shell or an API body could hand a signed-in person's page to the next person who opens the app (D-104).

A build id, the sha256 of every built file name and bytes cut to 12 hex characters, names the cache. A release therefore installs a new worker, and activation deletes the previous build's cache.

### Updates

There is no `skipWaiting`. A new worker waits until the app shows "Update ready · Reload" or until every window using the old one is closed. A page swapping under a person mid-decision is worse than a day-old build, and the reload is their choice.

### Navigation and offline

Navigation is network-first. Only a network failure falls back to the offline page; a 4xx or 5xx from the server is an answer and is shown as one, because a broken release and a broken network need different responses.

The offline page states the true condition and does not name the deployment's network:

| Condition | Heading | Message |
|---|---|---|
| no network | "You're offline" | "Botroom reconnects when your network is back." |
| network but no server | "Can't reach your Botroom server" | "Your network is up, but the server isn't answering. This page tries again every few seconds." |

It reloads the address that was asked for, not Home, and it reloads itself when the server answers: a HEAD request every 10 s while the page is visible, and immediately on the browser's `online` event. "Try again" stays for the impatient. A proxy in front of a stopped server answers 5xx, which still counts as not back (D-104, D-057).

### CSP

The PWA changes nothing about the CSP. `manifest-src` and `worker-src` fall back to `self`. The manifest carries per-scheme `theme-color` derived from the app's stylesheet with a test keeping the two equal, four icons generated from the real face engine (one maskable) plus `apple-touch-icon`, so the installed app cannot drift from the app it installs.

### What the worker never does

It never stores API data, never serves the app page from the cache, never activates a build the person has not accepted, never follows a payload URL it did not validate, and never sends anything. It shows a notification and opens a path.

## Data

```text
attention_events(id PK, chatId, messageKey, kind, timestamp, deskChatId?, journalEntryId?)
  messageKey = JSON [entryId, messageIndex]; UNIQUE(chatId, messageKey)
attention_reads(accountId, eventId)      PRIMARY KEY (accountId, eventId)
failure_seen(accountId, runId)           PRIMARY KEY (accountId, runId)   runId is "job-<id>" for a job
push_vapid(id = 1 CHECK(id = 1), version, publicKey, iv, ciphertext, tag, created)
push_subscriptions(endpoint PK, account, sessionContext, p256dh, auth, label, created, lastSuccess, legacyUntil)
push_sent(key PK, created)               key = "<chatId>:<target>"
push_active(key, account, kind, chatId, cardId?, tag, expiresAt?, created)   PRIMARY KEY (key, account)
```

- `kind` is `reply` or `failure` for an event; the item kinds `input`, `result`, `failure` and `escalation` are computed from events plus pending cards plus runs and jobs.
- `timestamp` is epoch milliseconds or null when the source keeps no time, and the read returns it as `at`; a null age is shown as no age, never as "Just now".
- Reads are sparse and additive: a receipt is one row, and concurrent tabs add rows rather than moving a cursor.
- `push_subscriptions.sessionContext` is the hashed session id of the sign-in that subscribed. Signing that session out removes the row, as it removes the session's APNs device (D-NAT-181 in the native apps' decision log). A row from before this rule has no `sessionContext`, and its `legacyUntil` is 30 days after the first start that kept it. Before each send, the server checks that the row's sign-in is still live, as it does for an APNs device. It deletes a row whose sign-in has expired or ended and sends it nothing, so a browser that never comes back stops getting push when its sign-in expires. On each load, the web app renews its subscription (`renew: true`). A renew only updates the row with the same endpoint and the same account: it ties the row to the current sign-in and clears `legacyUntil`. It never creates a row and never moves one to another account, so a person who signs in on a browser someone else turned on does not get that browser's push without choosing it. After a signing-key change the browser has a new endpoint, and the renew sends `previousEndpoint` so the server can replace the same account's old row. **Enable** in Settings is the only request that creates a row or moves one to the signed-in account. The server removes an old row whose `legacyUntil` has passed on start and before each send.
- `push_subscriptions.label` is a short device name for the settings list ("iPhone · Safari", "Mac · Chrome"), never the raw user agent.
- `attention_events`, `attention_reads`, `failure_seen`, `push_sent` and `push_active` are workspace-reset *content*. Clearing a conversation keeps `push_active`, so the sweep can withdraw that conversation's alerts. `push_vapid` and `push_subscriptions` are kept, because they belong to the server and to an account, not to a bot or a conversation ([21](21-accounts-and-privacy.md)).
- Retention: attention events 90 days; reads die with their event; `push_sent` 30 days; subscriptions until removed; `failure_seen` with its run. The journal keeps every reply regardless, so pruning an old unread marker loses the marker and nothing else ([02](02-data-model.md)).
- **Current code:** `deskChatId` and `journalEntryId` do not exist, `push_sent` is swept at 30 days in `Push.start`. Attention events past 90 days go with their reads in `Attention.expire`, on the hourly retention timer, with the first run 10 minutes after start. An event with no timestamp stays, and a reply older than the window is never indexed again (D-838). `failure_seen` is not pruned with its run.

The unique `(chatId, messageKey)` index serves the per-conversation window and makes re-indexing a committed entry a no-op; `push_subscriptions(account)` serves the recipient lookup. A state read performs no writes on its hot path, and the attention payload stays flat as history grows (D-058).

## API

The operations below are the target; the envelope, error taxonomy, idempotency and cursor rules are [23](23-application-contract.md)'s, and these names must appear in its catalog.

| Operation | Request | Response `data` |
|---|---|---|
| `attention.read` | `GET /api/v1/attention?chat=<id>&window=<firstEntryId>` | `{context, counts, chats[], items[], unread[], received[]}` |
| `attention.receipt` | `POST /api/v1/attention/receipts {chatId, context, eventIds[1..100]}` | `{saved: true}` |
| `attention.readThrough` | `POST /api/v1/attention/read-through {through, context, chatId?}` | `{saved: true, marked: n}` |
| `attention.seen` | `POST /api/v1/attention/seen {chatId, runId, context}` | `{saved: true}` |
| `push.read` | `GET /api/v1/push` | `{available, subscriptions[{endpoint, label, createdAt, lastSuccessAt}]}` |
| `push.subscribe` | `POST /api/v1/push/subscriptions {endpoint, keys:{p256dh, auth}}` | `{endpoint}` |
| `push.unsubscribe` | `POST /api/v1/push/subscriptions/remove {endpoint}` | `{}` |
| `push.test` | `POST /api/v1/push/test` | `{}` |

The read's rows, which a client may render without a second request:

```text
chats[] = { chatId, botId, unread, replies, pending, failures, actionable }
items[] = { chatId, deskId, botId, kind, target, at, journalEntryId?, status?, reason? }
unread[] = { eventId, chatId, messageKey, kind, at }
received[] = { eventId, chatId, messageKey, kind, at }
```

`items[].target` is the anchor the row opens: `received-<eventId>`, `work-status`, or a card's own id from [19](19-approvals.md). `items[].reason` is present only on a failure, and is the typed reason, never a message. `unread[]` and `received[]` carry no bodies; the transcript is read through [06](06-the-conversation.md).

`context` is an opaque hash of the session id. It is not a credential and it grants nothing; it exists so a stale tab cannot move a receipt on a different session. A stale context is well formed and no longer applicable, so it answers `422` with the domain code `stale_context`, and the client reloads its state instead of retrying, and never polls while the stream is down (D-463) ([23](23-application-contract.md)).

Limits and refusals:

- `eventIds` must be 1 to 100 positive safe integers, all belonging to the submitted conversation, and the batch is validated and inserted atomically. Duplicates and retries are harmless.
- Unknown fields, account or owner selectors, wrong shapes, foreign event ids and a foreign conversation return `400`. Signed-out is `401`, a wrong origin `403`, a non-JSON body `415`.
- `read-through` refuses a bad `through` or a conversation the account cannot see (`400`), and never marks a failure.
- `attention.seen` accepts a run of that conversation with status failed, interrupted or expired, or a `job-<id>` of that conversation; anything else returns `{saved: false}`.
- `push.subscribe` refuses a non-https endpoint, a host outside the allowlist or a missing key with `400 invalid_input`, and an 11th subscription with `422 subscription_limit`. A repeated endpoint returns the existing row.
- `push.read` answers `available: false` when the sealed key cannot be decrypted, and the settings row then shows the fix rather than a switch that fails silently.

Ownership always comes from the authenticated principal, never from the body (D-049).

Bounds on the read, which keep the payload flat and the counts exact (D-056, D-184):

- Per conversation, the unread list holds the oldest unread event, the oldest unread reply, the newest 50 unread events, and every unread failure.
- Across conversations, the items hold the newest 300 results in conversations this account can see, plus each visible conversation's oldest unread reply. Every failure and every pending input stays.
- For the open conversation, the received list holds the latest 150 events plus the selected unread events, plus the first unread reply at or after the window's first entry, so a long backlog lands the reader correctly.
- Counts stay exact even where lists are cut: `unread` counts every unread event, `replies` the unread results, `failures` the failure rows, `pending` the input and escalation rows, and `actionable` is `pending + failures`. The one badge number is `rosterSignals(...).count` (`server/bots/roster-signals.ts`), the sum of the rows: `workspace.read` carries it as `attention.count`, and the web title and the room's line show that number (D-908).

The measured effect of that bound was a snapshot payload of 345 KB becoming 74 KB. An unbounded attention payload was rejected for that reason.

## Failure behaviour

| Situation | What the person sees | What the system does |
|---|---|---|
| stream drops | "Reconnecting… 8s · Retry now" under the header, faces frozen | closes and retries on 1/2/5/10 s, refetches on open |
| device offline | "You're offline. Botroom reconnects when you're back." | waits for `online`, then opens at once |
| session revoked | sign-in, remembering the page | probe reads `401` |
| a 404 from the stream endpoint | the same "Reconnecting…" state | a fault is shown as down, never quietly polled |
| a push service answers 404 or 410 | nothing | deletes that subscription |
| a push fails another way | nothing | logs and drops it; the item stays on its row |
| the recipient filter throws | nothing | sends to nobody |
| mark-all fails | "Couldn't mark them as read." with Try again | nothing marked |
| a stale tab tries to mark read | nothing | `422 stale_context`, and the page reloads its state |
| iPhone, not installed | "Install Botroom first" with the steps | no subscription is offered |
| VAPID unreadable after a secret change | the settings row says so and offers the fix | refuses to enable until replaced |
| the app is opened offline, cold | the offline page, with the address kept | retries every 10 s and on `online` |

## Acceptance

A rung that touches this subsystem is done when all of these are observed on the deployed release, not when the tests pass (D-068):

1. Send a message, leave the tab, and return: the conversation is at its latest message, the pill counts the unread replies above the view and goes to the divider at the first of them, and the divider does not move while new replies arrive.
2. Read a reply in one tab; the other tab's count and dot update without a reload.
3. Trigger an approval on a computer the second account does not own: only the owner's row shows it, and the other account's phone gets no notification.
4. Approve from a phone with the app closed, arriving from the notification: the card is the one that was pushed, and the path is inside the app.
5. Kill the server mid-session: the pill counts down, faces freeze, nothing replays; restart and the same work is on screen with no duplicate message.
6. Turn the network off: the pill changes wording, and comes back without a button when the network returns.
7. Mark all as read with a failed run on a row: the failure stays.
8. Install the app on a phone, reload it with the server down, and confirm the offline page does not show any signed-in content.
9. Confirm a check that found nothing produced no notification, no rail line and no digest.
10. Give a bot a task that takes several minutes and close the app: one notification arrives when the request ends, with the bot's name and the start of the reply, and it opens the result. The progress note sent no notification. Repeat with the conversation open and focused: no notification arrives (D-693).
11. The design review in [03](03-design-concept.md) passes for the page, the empty state and the reconnect pill.

## Questions and spikes

Every product question (Q) named here is decided in [32](32-open-questions.md) under D-480, and where this section says "assumes", that is the decision. The spikes (S) are still open.

- (Q122) The shipped app has two switches with different lifetimes: an in-page notification that is off on reload and reset per session, and push per device. This document specifies one switch. If both stay, [05](05-workspace.md) must show them as one control with the difference in the help line.
- (Q123) The end of a person's request pushes once when the person is not in that conversation (D-462, D-693). D-775 adds result pushes for material unsolicited findings, and D-810 adds an optional schedule-result push switch (off by default). No other result pushes.
- (spike S66) Web push delivery to the household's installed iPhone app with the app closed is unproven in the delivery records. The iPhone `EventSource` and passkey check is spike S52.
- (spike S67) Measured on a local coordinator on 2026-11-13, not on the deployed release: a sign-out or a password change that revokes sessions closes the session's streams in under 150 ms. Removing an account has no action in the app.

## Recent messages rise without becoming read

D-774 changes roster order, not attention authority. A committed visible message can move its bot below personal pins.
Marking a result read changes its unread marker, not its message time or rank. Pinning also changes no receipt or card.
Older waiting asks stay on their rows and in the count even when newer messages arrive elsewhere.
Do not create a new push, wake or interrupt rule merely because a bot moves. A silent check stays silent.
A useful unsolicited message, once committed, follows the normal message and notification rules.

## Unread replies and receipts

Choose a bot or a group in the list to open its unread reply, failed run or job, or pending input (optional computer diagnostics stay in Settings, D-921). A row says what waits in words, beside its dot (no numeric count on a face, D-124). Selecting a bot does not clear a receipt or decide a card.

### What counts as a failed job

An execution job waits only while its outcome is unknown (`needs_review`). A job that definitively failed does not: the bot was told in its chat, and there is nothing to do about it. What waits in a delegated chat is on the row of the bot whose chat it is, and opens that chat. Opening the conversation marks the job seen (`failure_seen` keyed `job-<id>`), so it leaves the list.

### Return to a conversation

Open an unread item. **New messages** appears before the earliest unread committed assistant message. The conversation opens at its latest message. When unread replies are above the view, a pill at the top says how many, and choosing it goes to the boundary. The boundary stays fixed for that visit, including while new replies arrive or viewed receipts commit. A subsequent visit recalculates it; when all replies have been viewed, no boundary appears.

Botroom records a message as viewed only while the document is visible and focused, no dialog covers it, and at least 48 vertical pixels (or the entire shorter message) intersect the conversation viewport. On narrow layouts, an open navigation/details overlay suspends receipts. This is a viewport receipt, not proof that you read every word of a long message. Earlier off-screen replies remain unread even if a later reply is visible. Live streaming text is not a committed received event.

Receipts merge across your tabs and survive reload/restart. The other household account keeps independent receipts. Each account sees attention only for chats it can see; the other account's private chats never appear ([D-UI-051](09-group-chats.md)). Existing historical replies initially count as unread because there is no earlier per-account read evidence.

Date separators and accessible full timestamps use the saved workspace IANA timezone. **Today** and **Yesterday** compare calendar dates, including across DST. With no saved timezone, timestamps explicitly use UTC and say the workspace timezone is not saved. Missing historical timestamps remain unknown; Botroom does not invent a date. Change it under **Settings > General > Workspace > Timezone**.

### Inspect current work

Pending native approvals, policy reviews, timezone questions, schedule proposals and task-intent cards stay on their row until their actual state settles. Viewing them never grants permission. Current run failures and the latest failed worker job remain inspectable; unresolved `needs_review` jobs remain visible. Older terminal jobs stay in bounded history. Stop and expiry update current state without rewriting old messages. A failed delegated chat (a bot's hand-off to another bot) leaves "Didn't finish" once a later run of the same chat succeeded, or once the conversation doctor closed it because a later hand-off to the same bot from the same sender succeeded ([doctor](../doctor.md#superseded-hand-offs)); a newer failure there is listed again. Schedule proposals retain their existing independent approval/denial contract.

An emoji-only assistant message is ordinary Markdown text and needs no padded explanation. A committed acknowledgement can be unread while the task still works or waits. Completion, failure and Stop come from actual run/job/card state, never emoji or message wording.

The bot panel (ⓘ or ⌘.) has seven tabs: **Details**, **Memory**, **Work**, **Requests**, **Library**, **Computer** and **Trust**. The Requests tab is the attention list narrowed to that bot, and its past requests (D-900). **Settings** (⌘,) has eight sections: Account, General, About you, Models, Tools, Computers, Safety and Usage & limits (D-863). Switching bots keeps unsent composer drafts during this page session. Reload does not persist unsaved form text.

### Enable optional in-page notifications

Choose **Turn on** beside **In the app** in **Settings > General > Notifications** to request browser permission. It is off on page load and resets on session change or reload. **Turn off** disables it without changing browser permission; **Quiet mode** suppresses notifications while keeping in-app attention. D-810 also provides optional attention sound and schedule-result push switches, both off by default. Denial or an unavailable API never blocks chat.

The notification's title is the bot's name, and its body is the item's own text, the same `body` a push carries (`describeItem` in `web/src/notifications/notifications.ts`, D-1221). Without one, the body is "A new reply is ready." for a reply, "A task did not finish." for a failure, and "{bot} needs your input." for anything else. New attention identities are deduplicated for this page session. Multiple opted-in tabs may each notify. Browser/mobile support and actual system delivery require a separate attended check. These notifications need Botroom open. For delivery with Botroom closed, choose **Enable** beside **When Botroom is closed** in the same group; see [push notifications](../safety.md#push-notifications-for-what-waits).

### Receipt API and storage

`workspace.read` with `chat=<id>` (`GET /api/v1/workspace`) adds account-scoped `attention` with `context`, per-chat counts (`chatId`, `botId`, `unread`, `replies`, `pending`, `failures`, `actionable`), selected-chat `received` event metadata, its `unread` subset, and all-chat `items`. The counts are exact: `unread` counts every unread event, `replies` the unread results among them, and `actionable` is `pending + failures`, what waits on the reader, which never includes a result. The lists are bounded (D-UI-107, D-UI-119): per chat, `unread` and the result `items` hold the oldest unread event (where a reader lands), the oldest unread reply, the latest 50 unread events and every unread failure; across all chats the result `items` are the newest 300 in chats the account can see, plus each visible chat's oldest unread reply (every failure and pending input stays); `received` holds the chat's latest 150 events plus those. For the open chat, `unread` and `received` also hold the first unread reply at or after the first entry of the window `view` carries, so a reader of a long backlog lands correctly inside the window. Items distinguish `result`, `input` and `failure`, link to actual `target` IDs, and do not copy message bodies. A `result` event means a committed reply is available, not that all work succeeded. Current task state remains authoritative. Active inputs/jobs are indexed independently of bounded historical display lists.

Send only actually viewed IDs to `POST /api/v1/attention/receipts` (`attention.receipt`):

```json
{"chatId":"<id>","context":"<opaque-current-session-context>","eventIds":[1,2]}
```

The response is `{"data":{"saved":true}}`. Batches accept 1–100 positive safe-integer IDs; every ID must belong to the submitted chat. Validation and insertion are atomic, duplicate IDs/retries are harmless, and concurrent tabs add receipts rather than replacing a high-water cursor. Unknown fields, account/email/owner selectors, wrong shapes and foreign IDs reject with `400`, and a chat the account cannot see with `404`; stale session context returns `409`. Normal Better Auth/origin/JSON gates apply (`401`, `403`, `415`). The authenticated stable `user.id` supplies ownership server-side. The context is a hash of the session ID, not a credential. Workers, model tools and old owner keys cannot call this production route. Explicit no-access/legacy-token test servers use a separate shared `legacy-fixture` identity; that is not per-account production proof.

To clear a backlog, `POST /api/v1/attention/read-through` (`attention.readThrough`) takes `{through, context, chatId?, groups?}`, where `through` is the newest event ID the page showed (a positive safe integer). In one transaction it marks every unread result event with `id <= through` for the authenticated account, in the chats that account can see (or only `chatId`), and answers `{"saved":true,"marked":<n>}` in the envelope's `data`. It never marks a failure or an event newer than `through`, and a retry marks `0`. Unknown fields, a bad `through` or a chat the account can't see reject with `400`; stale context is `409`. **Mark all as read** calls it once with the newest listed result (D-UI-118). The earlier-unread pill calls it with `chatId` and the newest unread event of that conversation. The pill also counts failures, so it then leaves a receipt for each unread failure (D-1286).

Additive `attention_events` stores stable `(chatId, entry.id, messageIndex)` identity, kind and actual finite message timestamp. Pi 1.10.0 uses numeric entry IDs; string fixture IDs are also supported. `attention_reads(accountId,eventId)` stores sparse viewed pairs. Unique constraints prevent replay duplication; the live publisher indexes a conversation when its transcript changes, before it announces the change, so a state read only reads (D-1176). While a run is still running, an entry whose assistant message ends in tool calls waits for the next entry or the run's end, because its tool may raise the card that makes the message quiet. Indexed entries are cached in memory, and a fresh process seeds that cache from the stored events, so re-indexing inserts nothing already indexed. On restart, replay reconstructs missing metadata without resetting receipts. No transcript, run, native/session, account or authority record is migrated or deleted.

Old clients ignore the extra state and never advance receipts. On source rollback, keep both tables and all app databases; old source ignores this additive metadata. Prefer a forward fix, and do not delete receipts/events to force replay. Back up the full data directory under the existing stopped-service procedure.
