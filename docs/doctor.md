# The conversation doctor

Generic private-owner deadline, tool-budget and restart recovery is not Doctor retry. The [busy-handoff candidate](build-log/durable-slice-busy-handoff-20261125.md) records the obligation in the existing follow-through ledger. Local checks cover busy side turns, restart and original-permission fences. Parent integration and live acceptance remain pending. A pending row means work is owed, not finished.

The doctor retries a direct chat's failed reply by itself when the failure clears up on its own. On that path it is deterministic: no model decides anything, and tokens are spent only by the retried turn. Only the workspace owner knows it exists ([D-UI-220](archive/blueprints/ui/09-decision-log.md), [D-UI-221](archive/blueprints/ui/09-decision-log.md)). Code: `doctor.ts`. Shipped: stage 1, the deterministic rules for delegated chats (3a and 3b), the [nightly checkup](#nightly-checkup) (4), [dream's judgement](#old-failures-dreams-judgement) of failures older than 72 hours (5), re-sending [hand-offs made by scheduled tasks](#a-hand-off-a-scheduled-task-made) (6a), and [retention](#retention) (6b). Group chats remain out of scope.

## What it retries

A failure becomes a case when all of these hold:

- the chat is a direct chat (no parent, not a group's bot chat) and its latest run `failed`;
- that run belongs to an owner-origin root with an input receipt. The candidate also accepts a same-root Doctor retry bound by its persisted run-start event. Other later slices stay excluded;
- it was created in the last 24 hours (the [nightly checkup](#nightly-checkup) looks back 72);
- the asker may still send there (`privacy.canSendIn`), and the conversation is not resolved;
- the failure kind is one that clears up on its own. It is the kind `trackRun` recorded for the run (`run_failures`, saved before the run ends), or, for a run with no record, the one `classifyModelFailure` reads from the Pi submission's raw provider text. The doctor reads the kind's `retryClass` in the reason registry (`contracts/display/failure-reasons.ts`, D-955): only `transient` kinds are its to retry, `rate_limit` and `outage` on the fast ladder and `not_entitled` and `unavailable` on the slow one. Every other class (`quota`: `quota`, `credits`, `cap`, `overall_cap`; `auth`: `authentication`; `config`: `cancelled`, `refusal`, `context`, `invalid_request`; `unknown`: `unknown`, `restart`) is not the doctor's to retry. A used-up limit needs a person (D-392, Q100): when an attempt fails on `quota`, `credits`, `cap` or `overall_cap`, the case ends `gave_up` with reason `limit` and the plain sentence, and nothing tries again;
- the doctor's switch is on.

The kind is read in one function, `Doctor.failureOf` (the Pi-text fallback is one helper, `kindFromSubmission`). The sentence shown on the page and in the timeline is `describeFailureKind(kind, provider)`, word for word what the failure row and sidebar say.

## What it never retries

- A direct reply that used a tool without recorded replay safety is not retried automatically (D-808). Local arithmetic and time calls record that proof. The candidate adds the certified local page list described below. Sends, writes, spend, computer actions and older or unknown calls stay blocked. Other later task slices and delegated hand-offs retain their earlier recovery rules.
- A turn that is no longer the chat's latest, or a chat the asker can no longer send in, or one that was resolved, checked again at the moment of every attempt.
- `interrupted` and `expired` runs, and groups. A delegated chat is only ever sent again through the [hand-off door](#re-sending-a-failed-hand-off), never through a person's Retry.

### Certified local page lists can recover under the original admission

Candidate, not live-verified: `page_list` declares a pure local read beside its implementation. The handler only queries the local page and version tables for the account and bot. The wrapper rejects a route on a certified handler and persists its exact task charge in `run_retry_safe_tools`. Local arithmetic and time calls retain their existing certification. The Pi replay flag does not certify Doctor recovery.

Do not certify a charged external call from its name, read label, HTTP method or result. Unknown, external, spending and mutating calls still block the whole retry. A successful tool result alone proves no repeat safety.

Automatic recovery now uses the saved input and original model under the same root, requester, labels, scope and Stop epoch. It keeps the failed run's deadline. It does not record fresh owner authority, renew a capability or reset root spending. Current policy still checks each tool. Missing legacy snapshots, expired deadlines and changed original access end through the existing `not_allowed` blocker. The original admission is checked again after awaits and inside admission, so sharing and then unsharing does not revive it.

See the [candidate proof and limits](build-log/doctor-certified-local-read-20261125.md). The [earlier blocked investigation](build-log/doctor-verified-read-recovery-20261125.md) is historical. Other later slices and hand-offs retain their own safeguards.

## Superseded hand-offs

A failed hand-off (a bot asked another bot for something and that run failed) that a later hand-off already redid is closed, not retried ([D-UI-222](archive/blueprints/ui/09-decision-log.md)). A delegated chat D whose latest run `failed` is closed when another delegated chat D′ exists with all of these:

- the same target bot (`chats.botId`);
- a parent chat whose bot is the same sending bot as D's parent's;
- the same owning account (`privacy.chatOwner`);
- a latest run that `completed` and was created after D's failed run (equal timestamps resolve by row order, `created DESC, rowid DESC`).

The case is keyed by the failed run, `status = 'superseded'`, `reason = 'later_handoff'`, with the events `found` and `superseded {reason, by: D′ chat id, runId: D′ run id}`. When a delegated run ends (`trackRun` → `Doctor.runEnded`), discovery has no age window. The periodic scan and startup discovery look at failures from the last 24 hours; existing waiting cases are still checked regardless of age. In each path, with nothing to close it is reads only (the failed runs without a case, via `runs_failed_created`, and one lookup for each).

`Attention` is given `doctorSuperseded(chatId, runId)` and drops the failure of such a run from "Didn't finish", the unread failure reply and the failed-latest-run row alike, for every account. It is keyed by run: if D fails again later, that run has no case and is listed as a new failure.

What it never does: retry anything, deliver a result to the parent, call a model, or look at a failure with no qualifying later success (a different target, a different sending bot, another account's conversation, or a success older than the failure). Only `failed` runs count; `interrupted` and `expired` ones are left. With the switch off nothing new is closed, and what is closed stays closed. There is no undo.

On the page the case shows under All as "Closed: a later hand-off to <bot> succeeded"; it is not counted in Waiting, Gave up or the summary. For a chat the owner can't see the timeline carries no chat, run or replacement id.

## Nightly checkup

Once a night the doctor looks further back than the live window ([D-UI-224](archive/blueprints/ui/09-decision-log.md), [D-UI-225](archive/blueprints/ui/09-decision-log.md), [D-UI-226](archive/blueprints/ui/09-decision-log.md)). Code: `doctor-nightly.ts`; the doctor itself changed only by a `window` and a `by` on `discover` and `scan`.

- **When.** At `doctor_nightly.time` in the workspace timezone, 02:30 unless the owner moved it on the doctor page (`POST /api/v1/doctor/settings { nightlyTime, expectedRevision }`). 02:30 runs before dream's 03:00, so dream reads chats that have already healed. The occurrence comes from `nextOccurrence` (`automation.ts`), shared with reminders: a time the clocks skip runs at the first valid minute after the gap, a repeated time runs once.
- **What.** Every direct chat whose latest turn failed less than 72 hours ago, with no newer turn and no case, goes through `Doctor.discover` with that window. The rules, the ladder, the three-attempt cap and the switch are the live doctor's, because it is the same code; a found case's `found` event carries `by: 'nightly'` and its timeline says "Found by the nightly checkup". A failure 73 hours old or more is left for the dream's judgement (stage 5). It does not run the hand-off rule (that stays on the five-minute scan) and calls no model.
- **When it does not run.** With the doctor switched off, and with no workspace timezone (the page says "Set the workspace timezone in Settings to run the nightly checkup" and opens Settings → General; no timezone is guessed). Changing the time or the timezone, or turning the doctor on, schedules the next occurrence and never runs one that already passed.
- **Restarts.** The night it last ran is in memory. The first look after a start runs a checkup that was due in the six hours before (a restart mid-night), and nothing older. A restart after the checkup ran does it again, which is harmless: discovery skips a failure that already has a case.
- **Connector reads.** After the scan and the judgement, the sweep runs `server/connectors/connector-checks.ts` (D-667): one small real read through each service of each Google account a computer is signed in to, whose result shows in Settings → Tools → On your computers. It calls no model, a failure of it is logged and never costs the night's result, and it runs only when the checkup runs.
- **What it writes.** No `nightly` event when the checkup found, revived and judged nothing; retention can still write its separate `pruned` event (see [Retention](#retention)). When it found, revived or judged something it writes one `nightly` event `{ checked, found, retried }`, plus `judged` when dream judged anything (`caseId` null), beside the cases' own events. `retried` counts cases put on the ladder; each attempt happens later, on the ladder's clock.
- **The page.** The header has "Nightly checkup" with a time field (Enter or leaving the field saves, a stale revision or a bad value puts the old time back with the reason) and one line for the last result: "Last nightly checkup 02:30 · retried 2", "· found 1, none retried", "· judged 2" (alone when only judgements happened) or "· nothing to do". The result is an in-memory heartbeat like "Last checked", so it is empty after a restart. Only the owner sees any of it.
- **Data.** `doctor_nightly(id = 1, time)`, a side table: no row means 02:30. The time is audited as the preference `doctor_nightly`. A rollback needs no step.
- **Run now.** `POST /api/v1/doctor/run` runs the same sweep on demand (owner only, empty body) and then the normal tick, and returns the overview plus `ranNow: { checked, found, retried, judged }`. The page prints that result under the header ("Run now: checked 4 failed replies, found 2, retried 1" or "no failed replies in the last three days to look at"), so a check that found nothing is distinguishable from a button that did nothing. A manual run scans the same 72-hour window as the night, and a noop still writes no `nightly` event.
- **Injectable** for tests and the e2e fixture: `createRuntime(dir, { doctor: { now, nightly: { tickMs } } })`.

## Old failures: dream's judgement

A direct chat whose latest turn failed more than 72 hours ago, and less than 30 days ago, is past the live doctor and the nightly checkup. Dream judges it, once ([D-UI-360](archive/blueprints/ui/09-decision-log.md) to [D-UI-364](archive/blueprints/ui/09-decision-log.md)). Code: `doctor-judge.ts`; the nightly pass calls it after its scan.

- **Which failures.** The latest root run of a direct chat failed, with no newer run, no doctor case (a case at `gave_up` is the one exception, judged once and never re-run), no judgement yet, the chat not resolved, settling, a group's or excluded from dreaming, and the doctor switched on. Exactly 72 hours is still the checkup's and exactly 30 days is out of reach. Only the bot owner's own conversations qualify (the asker, the chat's owner and the bot's owner are one account), so one call never mixes two people's chats.
- **The call.** At most one per bot per night and at most 10 failures in it; the rest wait for the next night. The night is recorded per bot (`doctor_judge_calls`) just before the call, so a restart that sweeps the same night again, or a call that failed, never leads to a second call that night. The bot's dream model runs through dream's own call path (`createDreamGenerator`, with this file's prompt and a 1200-token cap) and the same guards: a message that looks like a credential is never sent and never judged, an answer that looks like one is refused, and a model that is unavailable, slow (45 seconds) or invalid leaves everything as it was, so the next night asks again. With nothing qualifying there is no call and no write. Each failure goes in as `{ ref, message (600 characters), failure (the plain reason), failedAt, ageDays, canRerun, laterChats }`; `laterChats` are the labels and start dates of the person's helper and task threads with that bot that began after the failure. Never another thread's messages.
- **The answer.** Exactly `{ judgements: [{ ref, decision: 'rerun' | 'done' | 'unfinished', reason }] }`: a plain object, exact keys, supplied refs once each, a reason of at most 140 characters. Anything else, including a prototype key, a wrong type, or `rerun` for a failure the doctor already gave up on, is invalid and changes nothing. A failure the model leaves out is asked about again.
- **Effects, one transaction per failure.** Every rule is read again after the model call. `rerun` goes through `Doctor.discover` with `by: 'judge'`: every live rule, the ladder and the three-attempt cap apply, and the case's timeline says "Found by dream's judgement". `done` closes the case as `superseded` with reason `judged_done`. `unfinished` first writes the private note `Unfinished from <date>: <reason>` to that bot's memory under the key `doctor-unfinished-<hash of the failed run>`, sourced from the failed turn's chat and entry, so it can be read, edited or forgotten like any other note and a replay replaces it instead of adding another; then it closes the case as `superseded` with reason `judged_unfinished`. If the memory is full (the 30-memory limit) the case still closes, with `{ note: 'not_saved', why: 'memory_full' }` on its `judged` event and the timeline saying so, so it is never judged again; any other write failure leaves the failure open. A closed judged case drops out of the attention list (`Attention` is given `doctorJudged`).
- **The page.** Each judgement shows under All and under the **Judged** chip with the model's one-line reason ("Dream: already done: Booked in a later chat."), and the timeline has a "Dream judged this ..." line. For a chat the owner can't see the decision shows but the reason is withheld ("reason hidden, private chat"), because the model's words may quote the chat. Nobody but the owner sees the doctor.
- **Data.** `doctor_judgements(runId PRIMARY KEY, caseId, botId, decision, reason, at)`, a side table written with the effect; a rollback needs no step. It follows runs and chats in the workspace reset. The nightly event gains `judged` when it judged anything.
- **Injectable** for tests and the e2e fixture: `createRuntime(dir, { doctor: { judge: { generate, timeoutMs } } })`.

## Re-sending a failed hand-off

A failed hand-off that no later hand-off replaced is sent again by the doctor, word for word, as the person whose turn it came from ([D-UI-227](archive/blueprints/ui/09-decision-log.md)). The ladder, the same-model rule, the fallback and paid-model rules, the three attempts, `settle`, the restart re-attach and the 24-hour window are the direct chat's own: `check`, `attempt`, `settle` and `attemptThrew` in `doctor-attempts.ts` serve both, and a case is a hand-off's when its chat has a parent.

A hand-off becomes a case when all of these hold ([`Doctor.discoverHandoff`](../server/doctor/doctor-handoffs.ts), reading `handoffState` in `server/conversation/turn/retry.ts`):

- the delegated chat's latest run `failed`, it is a `delegate-…` run (or the doctor's own earlier re-send, below), and it was created in the last 24 hours;
- the turn it was made in (the run's root run) began as a person's message (`run_origins.source = 'owner'`) or was a **scheduled task's turn** (below), and has **ended as `completed` or `failed`**. A turn still running may redo the hand-off itself, and a `cancelled` turn is a person's Stop, which is their word. A hand-off made by a reminder is never re-sent;
- the 3a rule has already looked: a hand-off a later one replaced is closed as `superseded`, never opened as a case. `scan` runs `supersedeHandoffs` first, and a hook when the delegating turn ends looks at that conversation's hand-offs after it;
- the person can still send in the delegating chat, the delegating bot's `message_bot` to that bot is still `allow`ed, the bot is still usable by everyone in that chat, and neither chat is a group's, settling or resolved;
- the failure kind is one the doctor retries (the same fast and slow kinds), and **the failed run used no tool with an effect** (D-808).

"No tool" is read from the hand-off chat's own `activity` rows (`kind = 'tool'`, written when a tool is called, since the run began). The root-wide `run_tools` count the direct chat uses would always say yes here: it is shared with the delegating bot, whose own `message_bot` call is in it.

At every attempt the doctor re-checks all of it, in this order, and ends the case instead of starting anything when one fails:

| Check | Ends as |
| --- | --- |
| the chat is gone, the latest run is no longer that failed run, or someone else now owns the turn | `superseded` (`gone`, `newer`, `asker`) |
| the doctor's switch is off | `off` |
| a later hand-off replaced it (the 3a rule, read again now) | `superseded`, `later_handoff` |
| the conversation is resolved | `superseded` (`resolved`) |
| the person can no longer send in the delegating chat, or it is a group's | `superseded`, `cannot_send` |
| delegation to that bot is no longer allowed (`policy.decide` for `message_bot`, or the bot is no longer usable in that chat), or, for a scheduled task's hand-off, the schedule no longer allows it | `not_retried`, `not_allowed` |
| the failed run used a tool that may have changed the world (D-808) | `not_retried`, `tools` |

### A hand-off a scheduled task made

A scheduled task's turn is a root run with origin `internal` and the request id of its occurrence (`schedule-<scheduleId>-<due>`, a row in `schedule_occurrences`); `scheduledRoot` in `server/runtime/wire/admission.ts` recognises it by that row, not by the prefix alone, so a forged `schedule-…` id with no occurrence behind it is not one ([D-UI-580](archive/blueprints/ui/09-decision-log.md)). A **reminder occurrence is never one**: it runs as origin `reminder`, is notification-only and can call no tool, so it cannot hand anything off, and `scheduledRoot` also refuses any occurrence of a schedule a reminder request created.

On top of every rule above, the schedule's own permission is read again at every check, discovery included (`scheduleAllowsHandoff`, called from `handoffRefusal`), and any miss ends the case as `not_retried`, `not_allowed` (no case is opened if it fails at discovery):

- the schedule still exists (a deleted one waits in `schedule_trash`, which does not count) and is **enabled**. A schedule that has no next run, such as a one-time task after it fired, is disabled, so its hand-offs are not re-sent;
- the schedule is still in the chat its turn ran in, and `policy.decide({ action: 'schedule' }, [...chat.lineage, chat.botId])` for that chat is `allow`, the check `performSubmit` makes before a scheduled delivery;
- the schedule's requester (`schedule_requesters`) is the account the doctor acts for, and that account may still run schedules in the chat (`automation.mayRun`, the scheduler's own SEC-7 check), besides still being able to send in the delegating chat.

A doctor re-send is its own root run, so the second attempt finds its schedule through the chat's latest `delegate-` run (a re-send only ever follows the latest run, so nothing newer can sit between) and reads it the same way. Paid models are unchanged: the re-send's origin is `internal`, so neither the scheduled turn nor the bot a re-send wakes may choose a pay-per-use model ([D-UI-581](archive/blueprints/ui/09-decision-log.md)).

While the hand-off chat or its delegating chat is busy the attempt waits 30 seconds with the same attempt number, as a direct chat does. A waiting case is also closed at once, not when it falls due, when the 3a rule finds a later hand-off.

### The hand-off door

`handoffs.resend` (`resendHandoff` in `server/conversation/turn/retry.ts`) is the only way in. A live hand-off is admitted under the `delegate-` rule, which needs the delegating turn still `running` and is unchanged. A re-send uses a separate request id, `doctor-delegate-<caseId>-<n>`, and a separate rule, `assertHandoffResend`, which runs **inside the transaction that begins the run**, after every `await`:

- the submission is `source: 'internal'`, has no parent run, carries `handoffResend: true` (a field of `submit`'s options; no HTTP route accepts it) and `retryOf` the failed run, and its request id starts `doctor-delegate-`;
- the chat's latest run is still that failed run (the `retryOf` check in the same transaction), and it is a hand-off in the sense above;
- the root run's requester (`requesters.root`) is the account the doctor acts for, and that account can still send in the delegating chat (`privacy.canSendIn`), the bot is usable there (`privacy.botUsableIn`), and `policy.decide(toolEffect('message_bot'), [...parent.lineage, parent.botId])` says `allow`; for a scheduled task's hand-off, the schedule still exists, is enabled and runs as that account, and `policy.decide({ action: 'schedule' }, …)` for its chat is `allow` (see above);
- the doctor's switch is on and the failed run used no tool.

The re-send is its own root run: a fresh ten-minute deadline, recorded for the original person (`run_requesters`), origin `internal`. It does not reuse the delegating turn and does not make it `running`. What it may do is what any request may: depth, cycle and teammate limits are read from the chat tree, and its 50-tool budget is its own. Its input is the original text read from the failed run's saved input entry (the same read a person's Retry does), never composed again, on the model the failed run was admitted with, so the usual fallback and paid-model rules apply and no model is chosen. Because its origin is `internal`, the bot it wakes cannot choose a pay-per-use model.

A re-send that fails again is a failed run in the same chat: the next attempt reads it the same way, and the case follows it. A doctor re-send never counts as the "later hand-off" of the 3a rule: it redoes an older task, so it must not close a different failed hand-off from the same sender to the same bot.

What it never does: deliver the result to the delegating chat or make the sending bot continue (the answer lands in the hand-off chat, and the failure leaves "Didn't finish" because a later run of that chat completed), act for anyone other than the turn's requester, send after a tool ran, choose a model, call a model to decide, or touch group chats and failures older than a day.

## The ladder

At most three attempts. The delay before each depends on the kind of the latest failure:

| Attempt | Fast kinds | Slow kinds |
| --- | --- | --- |
| 1 | +1 min | +30 min |
| 2 | +5 min | +2 h |
| 3 | +30 min | +6 h |

After the third failure the case is `gave_up`. The ladder, the clock and the tick are injectable (`createRuntime(dir, { doctor: { ladder, now, tickMs, scanMs } })`) for tests and the e2e fixture; production uses the table above.

## How an attempt runs

The candidate wires Doctor to `retryDoctorTurn` with the original asker and deterministic action ID. It reads the saved input and root model receipt, then submits an internal same-root continuation with `retryOf`. The admission transaction checks the failed run and original private admission again. A person’s manual Retry still uses the existing separate owner-input path. Neither path lets Doctor choose a model.

The attempt is persisted as `retrying` with its number before `retryTurn` is called, and the action id is derived from the number, so no attempt can run twice.

## Cases

One row per original failed turn in `doctor_cases`, following the attempt's run:

`waiting` → `retrying` → `healed`, or back to `waiting` for the next step, or `gave_up` (`exhausted`, `tools`, `changed` when the last failure is not retryable, `interrupted`, `error`). Other final states: `not_retried`, `stopped` (Stop on the attempt), `superseded` (a newer message or a person's own retry; `resolved`, `cannot_send`, `asker`, `gone`; or `later_handoff` for a delegated chat, below), `skipped` (Don't retry) and `off` (the switch was turned off; turning it on looks again and revives the case).

### A summary that lost detail

A condensing cut whose summary failed Botroom's own check opens one case at once (`Doctor.cutAudited`, called from the compaction hook, D-696): id `cut-<compaction id>`, kind `compaction_degraded`, status `not_retried`, reason `summary`. Nothing is retried, and the conversation shows nothing of it (D-670). The case reads "A summary of earlier messages lost some detail"; the Memory tab's "What {bot} is reading now" holds the record and the failed check. A later cut of the same conversation whose summary passes closes it as `superseded` (reason `later_cut`). It is not opened while the switch is off. A person cannot dismiss it yet; closed cases leave with the rest after the retention period.

## Discovery

A failure is looked at when a run ends (`trackRun`), at startup after reconcile and resumed runs, and by a periodic scan every five minutes (one indexed read over failed runs of the last day with no newer run and no case). The due-case tick every five seconds is one indexed read and writes nothing when nothing is due.

## Restart

- `waiting` cases are rows; they survive and run when due.
- `retrying` with its run present: the case re-attaches to the run by request id (`retry-doctor-<caseId>-<n>`, or `doctor-delegate-<caseId>-<n>` for a hand-off) and settles from the run's status. A hand-off re-send that died before Pi took its input is marked `unsent` at startup, like a retry, so it never becomes the chat's latest run.
- `retrying` with no run yet: back to `waiting`, due now, with the same attempt number and therefore the same action id.

## The switch

One workspace setting, owner only, on by default (no row means on), audited as the preference `doctor` and changed from the doctor page's header (`POST /api/v1/doctor/settings`). It covers every account's chats; each retry still runs as that chat's asker. Turning it off ends waiting cases (`off`); an attempt already running finishes and is judged but not followed by another.

## Who sees it

Only the workspace owner (`account === WORKSPACE_OWNER`). For anyone else the state has no `doctor` or `doctorSettings` key, `GET`/`POST /api/v1/doctor*` answer exactly like an unknown route (404), there is no page, sidebar entry, ⌘K command or Settings line, the failure row is what it always was, and nothing the doctor does is written to a chat's activity (`store.log`). A healed reply simply arrives; the retried input carries the same `retryOf` marker a person's own Retry does, and the `retry-doctor-…` request id is internal and in no response.

The owner's page lists cases across the workspace. For a chat the owner cannot see (`privacy.canSeeChat` false) a case shows the bot, the failure kind and plain reason, the status, attempts and times; the title reads "Private chat" and there is no link and no run id. Case ids on the page and in `GET /api/v1/doctor/case?id=` are the opaque `ref`, never the run id, and for such a chat the timeline drops `runId`, the attempt's `actionId` and a superseded event's `by`; a test asserts that no part of the chat's id or run ids appears in the serialized overview or detail.

## Data

- `doctor_case_refs(caseId, ref)`: the opaque id (a random 128-bit hex string) the page and API use for a case, filled by a trigger on insert and backfilled at startup. A side table so the previous release's inserts still work.
- `doctor_cases(id, chatId, account, status, kind, attempts, nextAt, runId, reason, created, updated, provider)`: `id` is the original failed run's id and stays internal; `runId` is the run the case is following now; `account` is the asker.
- `doctor_events(id, caseId, account, at, type, detail)`: written in the same transaction as each case change, never on a noop tick, and only ever deleted by the nightly retention pass ([Retention](#retention)). `detail` holds ids, kinds, plain reasons and run ids; never a prompt, message or reply. Types (a re-sent hand-off writes the same ones): `found`, `not_eligible`, `scheduled`, `attempt_started`, `run_started`, `attempt_failed`, `healed`, `gave_up`, `superseded`, `stopped`, `skipped`, `switched_off`, `resumed`, `deferred`, `restarted`, `switch`, `pruned`, `judged` (dream's decision on a case), and `nightly` (a checkup's summary; `caseId` null).
- `doctor_settings(id = 1, enabled)`: the switch; no row means on.
- `doctor_nightly(id = 1, time)`: the nightly checkup's time; no row means 02:30.
- Index `runs_failed_created` on `runs(created) WHERE status='failed'`, so the scan stays small.
- Indexes `doctor_cases_updated` on `doctor_cases(updated)` and `doctor_events_at` on `doctor_events(at)`, so the nightly retention read is a search however long the history grows.

They were built as side tables. D-504 and D-784 now allow a release to reshape or drop them, with the stopped backup as the recovery; the side tables stay until a release folds them in. "Last checked" is an in-memory heartbeat set by each tick, so a tick that finds nothing writes nothing.

## Retention

The nightly checkup ends by pruning what is past its window ([`DoctorRetention`](../server/doctor/doctor-retention.ts), [D-UI-582](archive/blueprints/ui/09-decision-log.md)): after the sweep and the judge, in the same pass, so a failure the checkup could still heal or dream could still judge is never deleted first. No model, no setting.

| What | Kept | Then |
| --- | --- | --- |
| A closed case (`healed`, `gave_up`, `not_retried`, `superseded`, `stopped`, `skipped`, `off`) | 90 days after its last change (`doctor_cases.updated`) | the case, all its events except a `skipped` one, its page ref (`doctor_case_refs`) and its judgement (`doctor_judgements` with that `caseId`) are deleted together |
| An audit row: an event with no case (`switch`, `nightly`, `pruned`), or a `skipped` event | 365 days after the event (`doctor_events.at`) | deleted; a skipped case's own event therefore outlives its case, and the page's "You chose not to retry one reply" still lists it |
| An open case (`waiting`, `retrying`) and its non-audit events | never pruned | |

A window is "more than": a case last changed exactly 90 days ago, or an audit row exactly 365 days old, stays until the next millisecond. `doctor_judge_calls` already holds one row per bot (the latest night), so it needs no pruning, and a judgement that belongs to no case (a `rerun` that found nothing to do) is not this pass's.

One exception keeps a failure out of the attention list: a `superseded` case with reason `later_handoff`, `judged_done` or `judged_unfinished` is what hides its failed run there ([D-UI-222](archive/blueprints/ui/09-decision-log.md), [D-UI-361](archive/blueprints/ui/09-decision-log.md)). It stays for as long as that run is still its chat's latest, because deleting it would list a failure someone already dealt with; once the chat has a later run the case does nothing and goes like any other.

A night with nothing due reads twice (one index search for cases, one for audit rows) and writes nothing: no delete, no update and no event. When it deletes, it writes one `pruned` event with no case, `{ cases, events }`, in the same transaction as the deletes. A pruning error is logged and never costs the night's result. Nothing changes shape: two indexes were added, so schema rollback needs no step (the previous release ignores `pruned` events and the new indexes). A rollback does not restore expired history that was already deleted.

The owner's page shows "Keeps 90 days of closed cases" under its changes (`retention.closedCaseDays` in `GET /api/v1/doctor`). Nobody else has the page.

## The page

`/doctor`, a sidebar entry with a lucide `Stethoscope`: no face, no chat, not in the bot list, the room, ⌘K bot results or Usage "By bot". The header has the switch and one status line ("Last checked 2 min ago · Next retry 14:05", "Nothing to do"). Below: a seven-day summary, case filters (All, Waiting, Healed, Gave up, Not retried, Judged), the cases with the bot's own face, and a timeline for each case. A failed reply's row shows one quiet line (`DoctorLine`): "Botroom will try again at 14:05 · Don't retry", "Botroom tried 3 times.", or "Botroom didn't retry: this reply had already started using tools."

See [HTTP API](http-api.md) for the routes and [safety](safety.md#fallback-models) for how it relates to fallback models.
## Requested artifacts can remain unverified

For a direct request naming a sheet or page, an HTTP link alone cannot establish completion (D-915). The explicit-outcome completion guard checks successful original-root receipts or reopened contents through an isolated model judgment.

If the tool says the artifact is unverified, inspect its original-root tool results. Reopen the artifact and read its complete contents before retrying `run_outcome done`. A setup link, failed creation, old page from another root, truncated read or unavailable verifier does not certify the result. Record `ask` or `blocked` if the contents cannot be checked. Do not create another artifact just to obtain a new receipt.

The Work artifact closure candidate checks both terminal tools for items bound through their original creation journal to a recognized owner artifact request. A fresh successful built-in receipt must belong to the closing root and account. It proves structural existence without another read or model call. For an artifact created under an older root, readback must belong to the closing root. The verifier checks the original admitted request and the item's current criterion. A model edit cannot replace the original request. If the item changes during the check, read its current revision before retrying. This rule does not infer provenance for legacy items or unmatched freeform criteria. See the [candidate scope and proof](build-log/work-item-artifact-closure-20261124.md).

This check adds no routine approval or provider setting. Existing budgets and account rules still apply. [The owning spec](blueprint/07-work-and-autonomy.md#done-is-checked-against-the-request) gives the contract. [The artifact proof](delivery/verification/checked-artifact-completion-20261124/README.md) lists unsupported observations. [The live record](delivery/checked-artifact-completion-20261124.md) separates accepted behavior from remaining checks.

## A missing task outcome receives one same-root repair

Candidate source `802287059f5ff8bae03af13b1d6d4f5823cf8733`, not live-verified: inspect `run_follow_through` when a recognized private artifact or choice request stops without an outcome.
Admission first saves its scope and Stop epoch in an `observing` row. Normal explicit outcomes settle that observation without scheduling repair.
A missing outcome promotes `reason='missing_outcome'` to `pending` with the slice end. A pending row is owed recovery, not completed work.
The eight-column `run_follow_through` table stays writable by the shipped code after rollback. `run_follow_through_meta` holds its reason under the same owner.
An old writer's row has no metadata and reads as `continue` after reupgrade. The metadata leaves with its parent obligation.
Boot recovery promotes the observation if Pi finished before application settlement. It retains the original admission scope rather than adopting current authority.
The existing runner resumes it after restart or a side question. It does not replay the owner's original message or start another root.
Stop, clear, changed sharing or a changed requester prevents recovery under the old authority.

The repair checks existing artifacts through the normal `run_outcome` guard. Do not publish another page to obtain another receipt.
If the repair also omits its outcome, the failed run and truthful unverified-result notice commit in one transaction.
That notice is already the result. The notification path does not request another model-written result for it.
If checked recovery needs no further reply, the journal retains the original reply under its original run and stable reply ID.
Recovery does not need to repeat the result merely to put it in the journal.
An admission failure uses the existing paused-work notice instead of silently claiming completion.

Ordinary replies and explicit `wait`, `ask` or `blocked` outcomes do not start this repair.
Only the existing persisted sheet, spreadsheet, page and choice forms qualify. This is not a general task classifier.
The substantial-request candidate extends eligibility beyond the artifact/choice parser when existing request preparation returns a validated `standard` or `multi_part` brief. It persists classification and criteria before execution, including cached briefs. `simple`, unavailable and invalid briefs add no requirement. No extra classifier call runs. Requests outside both existing parser coverage and validated substantial preparation remain outside this check.

`run_follow_through` also stores immutable admission observations for simple private requests. Observation alone never starts repair. Terminal observations settle during boot so they do not keep task capabilities alive. `run_completion_briefs` references those observations and clears with them. Do not reconstruct missing old admission rows from current privacy. This candidate does not change Doctor retries, certify repeat-safe effects, or expand the D-915 artifact verifier. See the [candidate handover](build-log/substantial-request-outcomes-20261125.md).
Use the [scoped proof](delivery/verification/missing-task-outcome-20261124/README.md) for commands, fixture coverage and the remaining parent-owned checks.
