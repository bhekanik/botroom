# State transitions need shared enforcement at each domain owner

Botroom contains many partially explicit state machines. Status names exist, but several callers decide transitions independently.

I reproduced two faults. A run outcome can reopen closed work. A recorder startup failure can leave its microphone stream open.

The recommended direction is small models owned by each domain. Each model must name its states, events, guards, effects, and recovery rules.

This report proposes no product changes. No fixes, dependency changes, release, or blueprint decisions form part of this audit.

## Two faults reproduce in isolated probes

### F1. A current run can reopen a closed work item

Priority: high. Evidence: reproduced at the module boundary, with a verified runtime call path.

The normal update and close methods refuse closed work. The outcome method reads the same item and writes a new status without that guard.

The outcome method also lacks the expected-revision input used by update and close. Current-run checks do not check the item's lifecycle.

The runtime exposes this method through run_outcome. The runtime checks request scope, run identity, deadline, and Stop epoch before the call.

Those checks do not prevent the current run from naming an already closed item.

| Given | Event | Observed result |
|---|---|---|
| A work item has status done and a closed timestamp. | The authorized run records continue with that workItemId. | The item becomes open. Its closed timestamp becomes null. |
| A work item has status cancelled and a closed timestamp. | The authorized run records continue with that workItemId. | The item becomes open. Its closed timestamp becomes null. |
| A work item has a closed status. | The normal update method tries to change it. | The method refuses the update. The existing test covers this path. |

Source: [work-items.mjs:232–347](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/work-items.mjs#L232-L347).
Runtime scope and guards: [runtime.mjs:762–795](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/runtime.mjs#L762-L795).
Tool call: [runtime.mjs:3557–3573](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/runtime.mjs#L3557-L3573).

The probe output is:

```json
{"before":"done","after":"open","closedBefore":true,"closedAfter":false,"revision":3}
{"before":"cancelled","after":"open","closedBefore":true,"closedAfter":false,"revision":3}
```

A completed item can return to active work through an inconsistent write path. This violates the closure rule that update and close enforce.

The first fix must apply one lifecycle guard to every item mutation. A closed item must stay closed unless an explicit reopen event exists.

Keep run-outcome recording and item mutation as separate decisions within their existing transaction. Give agents a clear reason when the guard refuses an item update.

Do not add a reopen feature for this refactor. No product requirement for that feature forms part of this task.

The existing suite passed all nine tests. The probe still reproduced both reopen cases. Passing those tests does not cover this event sequence.

### F2. Recorder startup failure keeps an acquired microphone stream open

Priority: high. Evidence: reproduced with an injected MediaRecorder failure. The probe used fake resources throughout.

Recorder.start() acquires a stream and saves it on the recorder. It then calls MediaRecorder.start() without a failure cleanup boundary.

When that call throws, the recorder remains active in its starting phase. The stream's track receives no stop call.

The dictation hook catches the error and sets its UI phase to idle. That catch does not cancel the recorder.

Source: [recorder.ts:75–107](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/web/src/voice/recorder.ts#L75-L107).
Hook catch: [use-dictation.ts:88–99](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/web/src/voice/use-dictation.ts#L88-L99).
Existing cleanup: [recorder.ts:113–156](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/web/src/voice/recorder.ts#L113-L156).

| Probe point | Recorder active | Recorder recording | Track stop calls |
|---|---|---|---|
| After the injected startup failure | true | false | 0 |
| After an explicit cancel | false | false | 1 |

The class-level leak reproduces. The UI return to idle follows the inspected hook code. I did not reproduce the whole path in a browser.

The fix belongs in the resource owner. Every failure after stream acquisition must release the stream and return the recorder to a valid phase.

Use a state shape that ties owned resources to their phase. Keep cancellation safe during the permission prompt and during finalization.

## High-risk boundaries need explicit event rules

The following findings concern model structure. They are not additional reproduced production faults.

| Boundary | Checked source | Why the current representation needs care | Recommended decision |
|---|---|---|---|
| Stop and late results | [runtime stopTree](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/runtime.mjs#L1556-L1588), [Stop epochs](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/stop-epochs.mjs#L1-L26) | Stop fans out across many owners. A removed local run does not describe all outstanding effects. | Define a Stop event contract for each participant. Keep durable epochs and stale-result checks. |
| Worker job cancellation | [worker receipts](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/execution.mjs#L280-L398), [cancel and tick](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/execution.mjs#L860-L1005) | Assignment, dispatch, approvals, worker generation, and cancellation change allowed events. | Enumerate job edges once. Preserve needs_review when execution cannot be confirmed. |
| Approval release | [approval handling](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/execution.mjs#L706-L827), [policy consumption](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/policy.mjs#L850-L890) | A decision, an authority check, release, acknowledgement, and effect consumption are different facts. | Use separate regions with guards between them. Approved must not imply applied. |
| Computer recovery | [actions and release](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/computers/manager.mjs#L709-L798), [reconcile](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/computers/manager.mjs#L918-L1005) | Physical state, lease ownership, pending action, checkpoint, and provider evidence interact. | Keep those models separate. Represent uncertain actions explicitly. |
| Web reconnect freshness | [stream open](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/web/src/data/live.tsx#L61-L81), [decision hold](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/web/src/chat/cards/DecisionCard.tsx#L76-L79) | The reconnect path clears catchingUp when invalidation settles. It does not check refresh success there. | Separate transport connection from confirmed snapshot freshness. Trace query-error handling before changing the UI gate. |
| Scheduled delivery | [schedule store](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/schedule-runs.mjs#L1-L73), [runtime delivery checks](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/runtime.mjs#L1282-L1337) | The store and runtime share responsibility for delivery eligibility. The runtime rechecks after awaits. | Preserve those checks during extraction. Do not judge safety from a store method alone. |
| Native command recovery | [composer](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/apple/Packages/BotroomKit/Sources/BotroomCore/ComposerStore.swift#L1-L240), [retry](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/apple/Packages/BotroomKit/Sources/BotroomCore/ReplyRetryStore.swift#L79-L147) | A sent command, an accepted command, a confirmed run, and a received reply are different events. | Keep stable command identities and read-based recovery. Never turn unknown into permission for a new command. |

The reconnect observation does not prove that the server applied a stale decision. The server still owns revision and authority checks.

The schedule store also demonstrates why a generic terminal-state rule can be wrong. Its callers carry guards that an extraction must preserve.

## Small models give the best UX, DX, and AX tradeoff

UX means the person's experience. DX means the developer's experience. AX means the experience of bots and coding agents.

A single domain owner must decide each transition. Web views, native views, bot tools, background loops, and recovery paths must use that owner's rules.

A model is explicit when a reader can enumerate these facts:

1. The valid states and the data each state requires.
2. The events that can arrive, including timeouts, restart, duplicates, and late results.
3. The guards for each event, including authority, revision, generation, and deadline.
4. The next state or the reason for rejection, replay, or a safe no-op.
5. The effects to perform and the identity used to recover each effect.
6. The state to persist before an external effect and the evidence needed afterward.

A status enum alone does not satisfy this test. A library does not satisfy it unless every writer uses the same transition rules.

Use a pure transition function or a small event table for most domains. Use discriminated unions for data that is valid only in one phase.

Use named guards for authority and freshness. Keep persistence and external effects in the existing owner.

These functions are domain logic, not a new framework. Botroom already demonstrates the small-table pattern in user skill enablement.

Consider a statechart library only for a bounded workflow whose hierarchy, timers, and parallel regions remain hard to express and review.

Voice mode is a possible evaluation target. It already has a centralized event-driven owner, so a library needs to prove an improvement.

Do not add XState across the app as the first step. That adds persistence and integration work before it fixes existing lifecycle gaps.

| Decision | UX outcome to preserve or improve | DX outcome | AX outcome |
|---|---|---|---|
| One transition owner for every writer | The same action obeys the same rules on every surface. | Developers inspect one rule set. | Agents cannot bypass a guard through another tool path. |
| Phase-specific state data | A failed action releases its resources and leaves a usable control. | Types rule out invalid field combinations. | Agents see clear required inputs and next actions. |
| Separate operation outcome from connection state | A lost response does not look like confirmed failure. | Recovery has a named protocol. | Agents check the original operation instead of repeating an effect. |
| Preserve independent regions | Stop, approval, and reconnect show accurate progress. | Models avoid a large cross-product enum. | Agents distinguish permission, progress, and delivery. |
| Keep activity and attention derived | The app shows one consistent view of work. | No second status store needs synchronization. | Agents and people read the same canonical facts. |
| Reuse current receipts and guards | Existing retry and recovery behavior survives. | The refactor changes fewer storage boundaries. | Stable identities protect repeated requests. |
| Return typed refusal and recovery reasons | People see a useful next action. | Callers stop parsing incidental error text. | Agents can choose a valid next event. |

No audit can guarantee that every refactor improves all three experiences or causes no regressions. Each slice needs evidence against these outcomes.

## Existing explicit models form the starting point

Keep these patterns:

- [User skill action table](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/user-skills.mjs#L356-L371) names allowed source states and target states.
- [Doctor change and check](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/doctor.mjs#L115-L132) combines guarded changes with an event record.
- [Doctor retry claim](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/doctor.mjs#L526-L580) rechecks after awaits and saves the claim before starting work.
- [Provider dispatch claim](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/application/request-dispatches.ts#L1-L89) preserves uncertainty across recovery.
- [Worker retired receipts](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/workers/journal.mjs#L1-L61) preserves execution identity after the worker compacts result detail.
- [Optimistic changes](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/web/src/data/optimistic.ts#L1-L100) use a union and attempt tokens to reject stale results.
- [VoiceSession](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/web/src/voice/voice-session.ts#L1-L180) centralizes host events and injected effects.
- [Native account state](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/apple/Packages/BotroomKit/Sources/BotroomCore/AccountStore.swift#L1-L176) uses phase enums and generation guards.
- [Activity priority](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/activity.mjs#L1-L116) derives a view from canonical work.
- [Request adapters](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/user-requests.mjs#L1-L73) project existing request tables instead of duplicating their decision state.

These are not proofs that every edge is valid. They show useful representations already present in this codebase.

## Several state dimensions must stay independent

| Domain | Keep these dimensions separate |
|---|---|
| Execution | Root request, run slice, worker job, continuation, result delivery. |
| Approval | Decision, current validity, review/check result, release, acknowledgement, effect consumption. |
| Computer | Physical provider state, lease ownership, action outcome, checkpoint, persistent home label. |
| Conversation | Resolved, pinned, excluded, memory settlement, unread state, incognito deletion. |
| Client | Account session, transport, snapshot freshness, command outcome, draft, reading position. |
| Schedule | Schedule enablement, proposal, occurrence, watch probe, generated result, delivery. |
| Memory | Note lifecycle, revision, visibility, review receipt, source suppression, Dream effect. |
| Provider | Sign-in flow, connection health, selected model, fallback attempt, spend hold. |

Do not flatten these dimensions into one global status. Define guards at the events that cross their boundaries.

A completed slice does not mean the root request ended. An approved action does not mean a worker applied it.

A connected stream does not prove a fresh snapshot. A cancelled command does not prove an external effect never happened.

## The catalog separates implicit rules from useful explicit state

The catalog contains 113 workflow-family entries. These are audit groupings, not counts of independent runtime machines or bugs.

I split independent lifecycles when they need different guards. I grouped repeated forms and decorative interactions when separate entries added no useful distinction.

| Mark | Meaning | Treatment |
|---|---|---|
| I | State and transitions depend mainly on flags, callbacks, maps, or timers. | Make events and ownership explicit. |
| P | Named states or guards exist, but the full event rules remain spread across paths. | Preserve working guards and enumerate the protocol. |
| E | A central event API, table, or guarded protocol already makes the main rules explicit. | Preserve and document it. Check missing edges locally. |
| D | The value is mainly a projection of canonical data. | Keep it derived. Do not add another lifecycle store. |
| C | Source signals identify a workflow, but I did not trace every relevant writer and recovery path. | Treat it as a candidate, not a defect or complete state enumeration. |

Mixed marks identify a family with both kinds. State descriptions below name inspected fields and phases, not a complete list of legal edges.

Each source link names an anchor. Cross-file families also need their callers, consumers, tests, and recovery paths during implementation.


### Requests and work cross several owners

| ID and workflow | Mark | State and incoming events | Smallest useful change |
|---|---|---|---|
| SM-001. [Request admission and preparation](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/runtime.mjs#L204-L245) | I | Preparation, submitting, admitted, aborted, or unknown are spread across maps, locks, and captured run identity. Events: Message, steering, Stop, provider reply, restart. | Name admission events and own each preparation attempt. Keep dispatch uncertainty separate. |
| SM-002. [Run slices and root requests](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/store.mjs#L322-L385) | P | running, completed, failed, cancelled, expired, and interrupted coexist with root and slice deadlines. Events: Start, tool budget, deadline, finish, recover. | Define slice transitions separately from request completion. Preserve finishSlice handling of expired slices. |
| SM-003. [Stop across a conversation tree](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/runtime.mjs#L1556-L1588) | I | Stop uses an epoch, removed active runs, abort controllers, and cancellation across many services. Events: Stop, late callback, child completion, restart. | Use a Stop event contract and a participant checklist. Keep the durable epoch as the fence. |
| SM-004. [Native-result continuations](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/continuations.mjs#L1-L126) | P | observing, pending, submitting, delivered, inline, late, needs_review, and cancelled. Events: Result, busy release, original window expiry, Stop. | Use an event table with original-root eligibility and stable delivery identity. |
| SM-005. [Action continuations](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/continuations.mjs#L127-L230) | P | pending, submitting, delivered, inline, expired, and cancelled. Events: Decision, input, job result, deadline, Stop. | Share transition vocabulary where rules match. Keep action and native continuations distinct. |
| SM-006. [Blocked-request recovery](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/blocked-requests.mjs#L1-L60) | P | A blocked request owns metadata. Its continuation owns delivery status. Events: Grant becomes ready, new root, expiry, Stop. | Keep the adapter. Specify eligibility and delivery guards in the continuation owner. |
| SM-007. [Request-end notification](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/request-end.mjs#L1-L36) | P | A completed slice still waits for open continuations and inputs before request-end notification. Events: Root settles, input clears, continuation settles. | Name request-ended as a derived guard and preserve the root notification identity. |
| SM-008. [Provider dispatch claim and uncertainty](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/application/request-dispatches.ts#L1-L89) | E | A durable claim and uncertainAt distinguish an attempt from a proven repeat. Events: Claim, dispatch, recovery, compaction proof. | Preserve this protocol. Document its transition table rather than replace it. |
| SM-009. [Application effect receipts](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/application/receipts.ts#L1-L78) | P | pending, succeeded, failed, and unknown record effects and approval consumption. Events: Claim, execute, completion, response loss. | Define completion edges at the receipt owner. Preserve identity and transactions. |
| SM-010. [Work-item lifecycle](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/work-items.mjs#L232-L347) | P | open, waiting, blocked, done, and cancelled have different guards in update, close, and outcome. Events: Open, update, close, run_outcome, stall. | Use one transition decision for all three write paths. Fix F1 separately. |
| SM-011. [Wake delivery](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/wake.mjs#L85-L147) | P | pending and running become delivered, recorded, or failed. Work due time is another state. Events: Due work, watch change, invoke, result. | Separate claiming a wake from delivering its result. Keep recorded distinct from delivered. |
| SM-012. [Work-page watches](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/watches.mjs#L280-L326) | P | Baseline, unchanged, changed, failure, and backoff depend on fingerprints and timing fields. Events: First probe, changed content, failure, disable. | Name probe outcomes and timing events. Keep the first read as a baseline. |
| SM-114. [Goal mandate lifecycle](https://github.com/bhekanik/botroom/blob/ffec00890836/server/work/mandates.ts#L1-L103) | P | working, limit, and ended derive from endedAt, endsAt, and spend against spendLimitMicros, with one-shot limit notice and root task retirement. Events: Create/replace, spend limit, note limit, raise, end/expire/sweep. | Export a mandate transition table, refuse raising an expired mandate, and retire the previous root on cross-root replacement. |

### Schedules contain several separate machines

| ID and workflow | Mark | State and incoming events | Smallest useful change |
|---|---|---|---|
| SM-013. [Schedule enablement and revision](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/automation.mjs#L173-L236) | P | Enabled, paused, and removed behavior also depends on spec, revision, and nextDue. Events: Create, pause, resume, remove, Undo. | Use a schedule command table. Keep occurrence history separate. |
| SM-014. [Occurrence dispatch](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/automation.mjs#L356-L417) | P | pending, submitted, missed, suppressed, blocked, and cancelled depend on due time and authority. Events: Clock, constraints, placement, retry, Stop. | Define occurrence events and a guarded claim. Preserve timezone and repeated-day rules. |
| SM-015. [Scheduled result delivery](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/schedule-runs.mjs#L1-L73) | P | Preparation, execution, reply storage, submission, and delivery span two owners. Events: Run settles, reply ready, authority changes, delivery. | Move eligibility into named transition guards without dropping runtime rechecks after awaits. |
| SM-016. [Schedule proposals](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/automation.mjs#L48-L124) | P | pending becomes approved or denied. Approval also creates the schedule. Events: Propose, decide, replay. | Make decision and schedule creation one named transition with the existing transaction. |
| SM-017. [Schedule-change review](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/automation.mjs#L275-L351) | P | pending becomes applied, denied, or stale against schedule revision. Events: Propose change, decide, competing edit. | Enumerate stale and replay outcomes. Preserve revision checks. |
| SM-018. [Schedule watch baseline and backoff](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/schedule-watches.mjs#L1-L81) | P | Fingerprint absence, next probe, errors, and enabled state encode probe phases. Events: First read, content change, failed read, pause. | Use a small probe state model, shared only where work-watch semantics match. |
| SM-019. [Owner reminder and timezone input](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/reminder-requests.mjs#L93-L141) | P | pending, scheduled, cancelled, and a paused schedule combine with missing-timezone input. Events: Owner request, timezone answer, save, pause, replay. | Model input readiness separately from schedule enablement. Do not add another approval. |

### Execution already contains safeguards worth keeping

| ID and workflow | Mark | State and incoming events | Smallest useful change |
|---|---|---|---|
| SM-020. [Coordinator worker jobs](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/execution.mjs#L280-L398) | P | Queued and waiting states progress to running, waiting_approval, cancelling, and terminal outcomes. Events: Tick, dispatch, worker receipt, timeout, cancel. | Centralize edge decisions. Keep authorization immediately before dispatch. |
| SM-021. [Worker pairing and revocation](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/execution.mjs#L160-L279) | P | Pairing and worker records combine enrollment, account ownership, and revocation. Events: Enroll, attach, revoke, capability change. | Give enrollment its own event table and preserve account checks. |
| SM-022. [Worker connection ownership](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/execution.mjs#L258-L279) | P | Socket identity and worker generation fence messages from replaced connections. Events: Attach, disconnect, reconnect, stale frame. | Make connection replacement explicit. Do not fold online state into job status. |
| SM-023. [Worker execution receipt and cancellation](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/workers/agent.mjs#L530-L680) | E | Durable jobs, cancel-before-execute tombstones, acknowledgement, and retired receipts prevent replay. Events: Execute, duplicate, cancel, finish, acknowledge, restart. | Keep durable identities and tombstones. Add a readable protocol table beside this owner. |
| SM-024. [Worker result compaction](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/workers/journal.mjs#L1-L61) | E | Acknowledged terminal details retire into a receipt tombstone. Compacted results do not replay work. Events: Acknowledge, compact, duplicate request. | Preserve the distinction between missing detail and permission to execute again. |
| SM-025. [Native harness startup and control](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/workers/native.mjs#L51-L150) | P | Initialization, session identity, pending native approvals, terminal messages, and child process state interact. Events: Initialize, start, approval response, exit, cancel. | Use separate process and approval regions with session-bound events. |
| SM-026. [Native approval review and release](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/execution.mjs#L706-L827) | P | Decision status combines with review, checkError, released, and acknowledged fields. Events: Request, review, decide, release, ack, invalidate. | Model decision, review, and delivery separately. Approved must not mean executed. |

### Cards and authority need shared rules, not shared permissions

| ID and workflow | Mark | State and incoming events | Smallest useful change |
|---|---|---|---|
| SM-027. [Policy-card decision and consumption](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/policy.mjs#L800-L895) | P | pending, approved, applied, denied, expired, invalidated, and cancelled span review and effect consumption. Events: Review, decide, expire, policy edit, consume. | Use a card transition table with exact revision and fingerprint guards. |
| SM-028. [Capability lifetime](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/trust.mjs#L61-L81) | P | Revocation and expiry fields determine whether a scoped capability is live. Events: Grant, revoke, clock, use. | Name capability lifetime events. Keep permission evaluation as a pure decision. |
| SM-029. [Trust decision projection](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/trust.mjs#L255-L325) | E | Ordered rules evaluate labels, sinks, grants, and missing evidence. Events: Each proposed action and live authority check. | Preserve the decision function. A state library must not create new authority. |
| SM-030. [Request labels and accumulated provenance](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/store.mjs#L400-L451) | P | Root-scoped labels and sources affect later tool crossings. Events: Read outside data, mark labels, attempt egress. | Specify label update rules separately from the action lifecycle. |
| SM-031. [Credential request](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/credential-requests.mjs#L1-L168) | P | pending becomes saved, cancelled, or expired. Carry and release belong to the original request. Events: Ask, save secret, carry slice, expire, Stop. | Enumerate request events and continuation handoff. Keep secrets outside transition logs. |
| SM-032. [Intent question and answer](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/interactions.mjs#L93-L160) | P | pending, answered, cancelled, expired, and invalidated also depend on steps and revisions. Events: Ask, answer step, edit responsibility, release, Stop. | Use an answer-step union and explicit invalidation events. |
| SM-033. [Responsibility setup](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/interactions.mjs#L16-L92) | P | active, paused, and saved combine with step, baseRevision, and responsibility conflicts. Events: Advance, pause, resume, save, conflict. | Define setup events and the step-specific data each event needs. |
| SM-034. [Setting card](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/setting-cards.mjs#L55-L92) | P | pending becomes answered or cancelled. An answer can also schedule a reminder. Events: Answer, duplicate answer, cancel, Stop. | Keep the existing transaction and make replay versus conflicting answer explicit. |
| SM-035. [Skill proposal](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/skill-proposals.mjs#L60-L91) | P | pending becomes approved or rejected and approval creates a user skill. Events: Propose, approve, reject, Stop. | Name the one decision transition and preserve replay behavior. |
| SM-036. [To Do operation and result release](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/governance.mjs#L1-L179) | P | Operation status combines with waitingJob and continuation delivery. Events: Start, worker result, cancel, expire, revoke. | Separate performed effect from permission to release its result. |
| SM-037. [Needs you request adapter](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/user-requests.mjs#L1-L73) | D | Answerable and expired views project several canonical request tables. Events: Snapshot, local clock, canonical decisions. | Keep this projection. Do not persist a second request lifecycle. |
| SM-038. [Vault and credential-use lifetime](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/vault.mjs#L120-L180) | C | Saved values, replaced values, retirement, grants, and injection form several candidate protocols. Events: Save, replace, remove, inject, retire. | Trace every injection carrier before choosing a model. Do not log secret material. |

### Computers need independent state regions

| ID and workflow | Mark | State and incoming events | Smallest useful change |
|---|---|---|---|
| SM-039. [Physical computer lifecycle](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/computers/manager.mjs#L400-L486) | P | creating, resuming, running, checkpointing, pausing, paused, and error combine with providerState. Events: Allocate, resume, pause, provider reply, reconcile. | Define a provider-confirmed lifecycle. Keep intended and observed state distinct. |
| SM-040. [Computer lease and placement](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/computers/manager.mjs#L486-L641) | P | waiting_resource, acquiring, leased, and terminal job outcomes combine with lease and generation. Events: Acquire, host unavailable, release, cancel. | Use a lease model separate from the physical computer. |
| SM-041. [Computer action uncertainty](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/computers/manager.mjs#L709-L777) | I | actionPending, dirty, generation, and job status record incomplete external work. Events: Act, timeout, response, restart, reconcile. | Name prepared, dispatched, confirmed, and uncertain action outcomes. Preserve current uncertainty rules. |
| SM-042. [Checkpoint lifecycle](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/computers/manager.mjs#L435-L461) | P | pending, committed, and failed combine with source identity and provider recovery. Events: Checkpoint, provider result, restart. | Keep a separate checkpoint model and check source identity. |
| SM-043. [Computer recovery and orphan handling](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/computers/manager.mjs#L918-L1005) | I | Identity mismatch, orphan flags, provider state, and pending actions control recovery. Events: Boot reconcile, status read, unknown allocation, host return. | Enumerate each recovery case and permitted next operation. |
| SM-044. [Cloud binding and keepalive](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/cloud.mjs#L429-L452) | I | Bindings, pending work, run activity, lease ownership, and keepalive determine release. Events: Need computer, run settles, continuation waits, release. | Name binding events and keep release eligibility derived from canonical work. |
| SM-045. [Computer home clearing](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/computers/home-clears.mjs#L1-L86) | P | clearing and cleared combine with prepared, follower commands, and per-host removal queues. Events: Clear, pause, queue removal, host confirms, restart. | Use command and per-host removal phases. Preserve the no-new-lease boundary until confirmation. |
| SM-046. [Computer file handoff](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/computer-file-handoff.mjs#L20-L80) | P | Authority checks, external transfer, identity checks, and artifact receipts form a commit protocol. Events: Place, read, source removed, Stop, save, replay. | Name transfer stages and keep post-await checks and immutable save identity. |
| SM-047. [Legacy computer queue](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/computer.mjs#L1-L87) | C | The legacy container and command queue own another cancellation and execution protocol. Events: Queue, run, cancel, container result. | Check current callers before changing this parallel implementation. |
| SM-048. [Browser takeover and protected login](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/browser-tabs.mjs#L1-L97) | C | Browser sessions and protected login depend on live leases and authority. Events: Take over, login, session ends, token renewal, revoke. | Trace browser and protected-login transitions before any consolidation. |
| SM-049. [Host container lifecycle and backstop](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/workers/computer-host.mjs#L238-L282) | P | Container inspection, pause/resume mode, stored deadlines, timers, and serial commands govern the actual host. Events: Create, resume, act, pause, deadline, host restart. | Specify host-observed states and deadline events. Keep null lifetime cutoff support. |
| SM-050. [Egress token and tunnel lifetime](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/workers/computer-egress.mjs#L138-L170) | I | Token file, expiry, current grant, open flag, and socket callbacks control each tunnel. Events: Connect, authorize, audit open, revoke, expire, socket closes. | Name tunnel events and preserve live revocation and audit-before-open. |
| SM-051. [Persistent computer-home labels](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/computers/home-labels.mjs#L1-L33) | E | ensure, join, and cleared define label changes across requests and restarts. Events: Create home, read labeled data, confirmed clear. | Keep this small owner and label join. Only confirmed clearing resets the label. |
| SM-115. [Live computer viewer relay](https://github.com/bhekanik/botroom/blob/ffec00890836/server/computers/view-relay.ts#L1-L125) | P | deciding, waiting_worker, piping, and ended coordinate browser upgrade, one-shot worker ticket, open RPC, lease watch, and close. Events: Decided, worker attached, open failed, ticket expired, close. | Drive ViewRelay through an explicit phase table so late open failures after worker attach cannot kill a live viewer. |

### Memory and maintenance use durable protocols

| ID and workflow | Mark | State and incoming events | Smallest useful change |
|---|---|---|---|
| SM-052. [Dream per bot](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/dream.mjs#L61-L145) | P | running, interrupted, partial, recovery_waiting, expired, completed, no-op, stopped, and failed combine with receipts. Events: Start, infer, apply, recover, Stop. | Separate job progress from each saved effect. Keep saved inference and recovery receipts. |
| SM-053. [Dream effect application](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/dream.mjs#L200-L385) | P | Window, proposal, effect receipt, and checkpoint state govern whether an effect can apply again. Events: Propose, check, apply, crash, recover. | Make the effect protocol explicit without rerunning inference on recovery. |
| SM-054. [Dream all aggregation](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/dream-all.mjs#L1-L180) | P | Parent progress and per-bot outcomes have separate state sets. Events: Queue bot, start, finish, stop, restart. | Keep parent and child models separate. Retain guarded item updates. |
| SM-055. [Procedure review and candidate](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/procedures.mjs#L100-L271) | P | Checking, generating, candidate, no-op, and failure states differ from candidate activation. Events: Observe outcome, review, generate, dismiss, Stop. | Use review and candidate models. Preserve the requirement for explicit activation. |
| SM-056. [Knowledge lifecycle and sharing](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/knowledge.mjs#L231-L300) | P | active, forgotten, and superseded combine with private/shared scope, revision, and review receipt. Events: Save, edit, retire, share exact revision, recover. | Keep lifecycle separate from sharing. Preserve tombstones and exact reviewed content. |
| SM-057. [User skill enablement](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/user-skills.mjs#L356-L371) | E | active, disabled, and archived use an explicit action-to-from/to table. Events: Enable, disable, archive, restore. | Reuse this small-table pattern elsewhere. Keep archivedFrom for restoration. |
| SM-058. [Constraints and About you changes](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/constraints.mjs#L1-L140) | C | Active content, proposals, revisions, and correction receipts form candidate edit protocols. Events: Propose, accept, edit, remove, Undo. | Trace acceptance and correction paths before sharing a transition helper. |
| SM-116. [About you proposals](../../server/memory/memory-proposals.ts) | C | pending, accepted, rejected and expired decide whether a line dreaming noticed reaches About you. Events: Propose, accept, reject, expire, sweep. | Keep one table with one writer. A decided row keeps no words, and a rejected row keeps a salted hash so the same wording is not proposed again. |
| SM-060. [Conversation life flags](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/conversation-life.mjs#L1-L38) | P | Resolved, pinned, and excluded state express different choices. Events: Resolve, reopen, pin, include, exclude. | Use named commands and guards. Do not turn independent flags into one status. |
| SM-061. [Group closing and archive](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/group-closing.mjs#L14-L117) | P | open, kept, closing, retry, and archived derive from timestamps, attempts, and persistent choice. Events: Idle timer, keep, new activity, Dream, archive, restore. | Make the closing protocol explicit. Preserve rechecks after each Dream result. |
| SM-062. [Incognito deletion](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/incognito.mjs#L1-L162) | P | Marking, due time, deleting, external transcript deletion, and local cleanup span storage systems. Events: Start, activity, TTL, busy check, deletion, restart. | Name deletion stages and partial-failure recovery. |
| SM-063. [Compaction commit and recovery](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/compactions.mjs#L107-L196) | P | started, committing, recorded, and superseded use guarded claims and cross-store evidence. Events: Reserve cut, claim, native commit, record, recover. | Document the commit protocol. Preserve proof before recovering a dispatch. |
| SM-064. [Context flush and generated metadata](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/context-flush.mjs#L1-L95) | C | Flush, title, recap, naming, and acknowledgement services use timeouts, cancellation, and current-source checks. Events: New input, generate, stale result, Stop. | Trace each owner before extracting common cancellation code. |
| SM-065. [Doctor retries](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/doctor.mjs#L489-L641) | E | waiting and retrying advance through guarded changes to healed, stopped, superseded, and other final outcomes. Events: Discover, due time, claim, retry result, skip, recover. | Preserve change(), check(), and the second check after busy awaits. Add an enumerable event table. |
| SM-066. [Doctor nightly and judging](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/doctor-nightly.mjs#L16-L104) | P | fresh, upcoming, ticking, enabled, and timezone control sweeps. Judging has a separate owner. Events: Startup, clock, setting edit, sweep, judge. | Name timer events and keep harmless repeated discovery separate from effect retries. |

### Providers and connected accounts have recovery rules

| ID and workflow | Mark | State and incoming events | Smallest useful change |
|---|---|---|---|
| SM-067. [Subscription sign-in](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/subscriptions.mjs#L74-L163) | P | pending, finishing, completed, failed, expired, and cancelled combine with prompt and flow identity. Events: Start, answer prompt, provider callback, timeout, cancel. | Use a sign-in event model. Preserve the finishing boundary and flow identity. |
| SM-068. [Provider account readiness](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/subscriptions.mjs#L195-L365) | P | Account generation, signingOut, connected providers, and expired-provider records govern usable models. Events: Load, sign in, authentication failure, sign out. | Keep account and flow state separate. Reject old-generation failures. |
| SM-069. [Model fallback and route backoff](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/model-fallback.mjs#L1-L190) | P | Failure classes, attempted routes, strike counts, and account/provider backoff choose the next attempt. Events: Model failure, retry, route unavailable, success. | Keep the explicit failure table. Name attempt and backoff events without widening retry eligibility. |
| SM-070. [Spend holds](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/personal-spend-holds.mjs#L1-L68) | P | held, dispatched, settled, and unknown determine release and accounting. Events: Reserve, dispatch, settle, unknown response. | Enumerate permitted edges. Preserve the current deliberate in-memory policy. |
| SM-071. [Cost warning and cap](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/cost-budgets.mjs#L1-L151) | D | ok, warning, and reached derive from spending plus registered in-flight sources. Events: Usage or reservation changes. | Keep this derived. Do not create a second reservation ledger. |
| SM-072. [Connector failure and recovery](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/connectors.mjs#L110-L211) | P | A standing sign-in failure clears only after a later real check for the exact service and account. Events: Read fails, check succeeds, worker offline. | Use named observed outcomes. Offline must not count as a successful check. |
| SM-073. [Connector check coalescing](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/connector-checks.mjs#L1-L128) | P | In-flight check maps coexist with ok, problem, and not_checked results. Events: Check request, duplicate, result, offline. | Separate check execution from the standing connection-health result. |
| SM-074. [Managed connector consent and removal](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/managed-connectors/accounts.ts#L1-L220) | P | Consent intents, ready/reconnect_required/blocked/removing/removed connections, and effect receipts are separate. Events: Consent callback, duplicate, expiry, remove, provider cleanup. | Keep the three lifecycles distinct. Preserve live activation and processor gates. |
| SM-075. [Local provider probes and readiness](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/custom-providers.mjs#L1-L150) | C | Custom providers, Ollama, search, image, and speech setup have asynchronous readiness checks. Events: Edit key or endpoint, test, stale result, worker offline. | Inventory each probe result and generation guard before choosing shared form logic. |

### Published content, sharing, and startup add more protocols

| ID and workflow | Mark | State and incoming events | Smallest useful change |
|---|---|---|---|
| SM-076. [Page publish, version, keep, and removal](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/pages.mjs#L97-L125) | P | Version numbers, keep, expiresAt, removed, and removedReason define page lifetime. Events: Publish, replace version, keep, expire, remove, sweep. | Use a page command table and a separate file commit protocol. |
| SM-077. [Page access grants and host calls](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/pages.mjs#L280-L320) | P | Page visibility, removal, grants, and current account control embedded access. Events: Open, grant, revoke, remove page, host call. | Name grant lifetime separately from page lifetime and recheck access for each call. |
| SM-078. [Library save and resource access](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/saved-files.mjs#L1-L83) | C | Artifact save records, source availability, ownership, and byte storage form candidate commit and deletion protocols. Events: Save, replay, source deletion, access read. | Trace Library save and resource read paths before sharing file-state helpers. |
| SM-079. [Bot sharing and content deletion](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/privacy.mjs#L90-L175) | C | Bot ownership, audience membership, removal, and dependent cleanup span multiple stores. Events: Create, share, revoke share, remove bot or account. | Map audience changes and deletion separately. Preserve credentials and setup under the release rules. |
| SM-080. [Helpers and delegated work](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/helpers.mjs#L1-L73) | C | Child admission, parent authority, parallel limits, result delivery, and Stop form a parent-child protocol. Events: Delegate, admit, child result, cancel parent. | Trace helper and teammate paths together. Keep delegated authority narrower than the parent. |
| SM-081. [Preference change and Undo](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/computer-tools.mjs#L30-L70) | P | Revision, audit identity, and current value decide whether an edit or Undo can apply. Events: Save, competing save, Undo, replay. | Use the existing guarded revision pattern. An Undo must not remove a later change. |
| SM-082. [Backend speech and image requests](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/voice.mjs#L320-L381) | C | Provider health, spend hold, request abort, streaming, and result persistence span service owners. Events: Start, provider response, timeout, cancel, account change. | Trace service execution separately from client recording and playback. |
| SM-083. [Native media and message interactions](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/apple/Packages/BotroomKit/Sources/BotroomCore/MessageInteractions.swift#L1-L140) | C | Local pending operations, server receipts, media requests, and account invalidation form candidate protocols. Events: React, save, play, response loss, switch account. | Trace each command's receipt support before using a common retry machine. |
| SM-084. [Server startup and shutdown](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/server.mjs#L725-L785) | P | Runtime recovery, heartbeat ownership, shutdown requests, and close operations govern service availability. Events: Start, recover, worker ping, signal, close. | Name startup and drain phases. Keep shutdown distinct from per-chat Stop. |
| SM-085. [Runtime completion and quiet result rules](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/done-check.mjs#L1-L51) | C | Request understanding, done evidence, run outcome, and quiet-reply suppression decide whether work can end. Events: Prepare request, check done, finish, suppress repeat. | Trace completion gates with outcome recording. Prompt instructions alone must not define legal transitions. |

### Conversation clients encode command and reading protocols

| ID and workflow | Mark | State and incoming events | Smallest useful change |
|---|---|---|---|
| SM-086. [Web send and draft ownership](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/web/src/chat/Composer.tsx#L1-L180) | I | Draft revision, in-flight send, carried failure, mounted state, and receipt recovery span multiple stores. Events: Edit, upload, send, response loss, switch chat. | Use an operation union with stable identity and draft ownership. Keep editable drafts independent. |
| SM-087. [Web attachments and send recovery](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/web/src/data/composer-files.ts#L1-L190) | P | uploading, ready, linked, and error coexist with checking/landed/not_landed/unknown operation recovery. Events: Upload, cancel, prepare send, check receipt. | Separate upload state from send receipt state. Keep payload signatures and attempt tokens. |
| SM-088. [Server attachment lifecycle](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/attachments.mjs#L66-L156) | P | ready, linked, `deleted`, and derived expired state combine file bytes and SQLite metadata. Events: Upload, cancel, link, expire, remove, startup recovery. | Name file commit and deletion events. Preserve upload cancellation tombstones. |
| SM-089. [Web retry, reactions, and once-only actions](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/web/src/chat/use-retry.ts#L13-L61) | P | Pending flags and saved action identities distinguish refusal, acceptance, and uncertain completion. Events: Click, duplicate click, response, refresh, recovery. | Use small operation unions. Check each command's recovery contract before sharing a helper. |
| SM-090. [Optimistic edits and Undo](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/web/src/data/optimistic.ts#L1-L100) | E | A pending/failed union, attempt token, delay timer, and Undo fence protect local changes. Events: Edit, Undo before send, timer, server result. | Keep this design. Make the delayed versus dispatched phase explicit if it changes allowed actions. |
| SM-091. [Web stream and snapshot freshness](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/web/src/data/live.tsx#L35-L135) | I | connecting/live/down, offline, retryAt, catchingUp, and private reconnect flags express independent facts. Events: Open, error, reconnect, snapshot success or failure. | Separate transport and snapshot freshness. Use snapshot confirmation to release decision holds. |
| SM-092. [Decision card and grant sheet interaction](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/web/src/chat/cards/DecisionCard.tsx#L25-L110) | P | inflight, accepted grace, refresh, local expiry, visit, and fingerprint control available actions. Events: Decide, receive response, refresh, reopen, expire. | Keep canonical server status separate from local submission. Preserve the grant sheet's exact visit binding. |
| SM-093. [Transcript window and reading position](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/web/src/data/transcript-window.ts#L1-L180) | P | Window cursors, pending reads, reveal requests, read markers, and rewrite detection form a reading protocol. Events: Load earlier, new tail, reveal, cursor stale, view change. | Use read intents and generation-bound results. Keep viewport state separate from read receipts. |
| SM-094. [Group membership, queue, and delivery](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/groups.mjs#L150-L170) | P | Membership and room archive state coexist with queued/delivering/delivered/cancelled turns. Events: Message, address bot, leave, retry, Stop, restart. | Use separate membership and turn-delivery models. Preserve runner membership rechecks. |
| SM-095. [Group composer recovery](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/web/src/data/group-draft-recovery.ts#L1-L24) | P | Saved drafts include pending operation identity and recipient/reply context. Events: Edit, send, lost response, reload, membership loss. | Keep operation identity tied to the exact group payload. |
| SM-096. [Native account and session](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/apple/Packages/BotroomKit/Sources/BotroomCore/AccountStore.swift#L1-L176) | E | `launching`, signedOut, signedIn, and updateRequired use profile and generation guards. Events: Start, authenticate, switch account, sign out, incompatible server. | Preserve the enum and stale-result guards. Keep connection health separate. |
| SM-097. [Native room live baseline](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/apple/Packages/BotroomKit/Sources/BotroomCore/RoomStore.swift#L117-L256) | P | Stream state, baselinePending, state revision, activity epoch, and account context control command readiness. Events: Start, read, stream event, disconnect, account change. | Define baseline readiness independently from a live transport. |
| SM-098. [Native submit, Stop, and command ledger](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/apple/Packages/BotroomKit/Sources/BotroomCore/ComposerStore.swift#L1-L240) | P | Composer flags combine with recorded/sent/accepted/unknown/notAccepted/settled ledger states. Events: Send, Stop, response loss, check, startup recovery. | Model command progress explicitly. Preserve ledger-before-POST and unresolved-command blocking. |
| SM-099. [Native retry recovery](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/apple/Packages/BotroomKit/Sources/BotroomCore/ReplyRetryStore.swift#L9-L148) | P | busy, awaitingRun, pending, result, and lastRetriedFailure control retry and checking. Events: Retry, accepted, unknown, transcript confirmation. | Use a retry union. Preserve transcript checking rather than blind reposting. |
| SM-100. [Native direct and group transcript reads](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/apple/Packages/BotroomKit/Sources/BotroomCore/ConversationStore.swift#L83-L120) | P | Explicit phase enums coexist with read intents, held windows, generation, and replacement flags. Events: Open, close, load earlier, jump, tail update, stale cursor. | Keep one read scheduler per owner and type its intents and result guards. |

### Voice, attention, and delivery have smaller machines too

| ID and workflow | Mark | State and incoming events | Smallest useful change |
|---|---|---|---|
| SM-101. [Microphone resource lifetime](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/web/src/voice/recorder.ts#L55-L156) | P | idle, starting, and recording coexist with stream, recorder, finishing promise, and generation. Events: Start, permission, recorder start, stop, error, cancel. | Tie resource ownership to phases and release on every startup failure. Fix F2 first. |
| SM-102. [Dictation operation](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/web/src/voice/use-dictation.ts#L25-L100) | P | idle, starting, recording, and transcribing combine with run token, draft target, and abort controller. Events: Tap, permission, clip ready, transcription result, cancel. | Model transcription separately from microphone ownership. Keep the captured draft target. |
| SM-103. [Voice conversation session](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/web/src/voice/voice-session.ts#L1-L180) | E | Central event methods govern idle/listening/transcribing/queued/sending/thinking/speaking/paused and microphone state. Events: Voice, typing, visibility, bot activity, playback. | Keep the host-driven class. Strengthen its state data and transition table. |
| SM-104. [Read-aloud playback and silence detection](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/web/src/voice/player.ts#L1-L180) | P | Playback uses idle/loading/playing/paused plus request/session guards. Silence uses timing and heard-speech fields. Events: Chunk, play, pause, cancel, loud frame, quiet interval. | Keep playback and silence as separate small models. Preserve stale-session checks. |
| SM-105. [Activity, faces, and world behavior](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/activity.mjs#L1-L116) | D/E | Server activity uses an explicit priority table. Client completion overlays and animation timers add local state. Events: Canonical activity, finish confirmation, animation clock. | Keep canonical activity derived. Model only temporal overlays and animation protocols. |
| SM-106. [Unread, attention, and Since away](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/attention.mjs#L80-L205) | D/P | Pending input derives from canonical requests. Per-account seen cursors and acknowledgements add history. Events: Snapshot, mark read, receive, dismiss, account change. | Keep projections pure where possible. Give cursor changes named events. |
| SM-107. [Push and device registration](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/push.mjs#L145-L235) | P | Subscription presence, per-root send records, dead endpoints, and retry attempts govern notification delivery. Events: Register, revoke, notify, transient failure, dead token. | Keep notification delivery separate from request success. Preserve visibility checks. |
| SM-108. [Authentication and access screens](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/web/src/auth/SignIn.tsx#L1-L160) | P | Access mode and phase enums coexist with busy state, passkey offers, invite tokens, and setup. Events: Read access, register, password/passkey, invite error. | Keep the auth library as session authority. Type the local access operation. |
| SM-109. [Personal token lifetime](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/personal-tokens.mjs#L40-L115) | P | revoked and expires determine live/expired/revoked behavior and open-stream access. Events: Issue, use, revoke, clock. | Specify lifetime events and stream invalidation. Do not add a separate live status store. |
| SM-110. [PWA install and update](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/web/src/pwa/register.ts#L1-L58) | P | Browser install support, waiting service worker, notification, and controller change govern user actions. Events: Install prompt, new worker, accept update, activation. | Document local browser events. Keep user-controlled update activation. |
| SM-111. [Forms, palette, dialogs, and selection](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/web/src/settings/use-action.ts#L1-L26) | C | Saving, errors, dirty drafts, selection, confirmation, and focus vary across local components. Events: Open, edit, submit, cancel, navigate, key event. | Review per interaction. A boolean alone does not justify a state machine refactor. |
| SM-112. [Release pipeline and rollback](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/ops/release/pipeline.mjs#L147-L263) | P | running/waiting/held and final results combine with per-step started/done markers and activation boundaries. Events: Tick, approval, cancel, main advances, crash, health failure. | Use a release event table plus step progress. Preserve backup and schema-aware rollback rules. |
| SM-113. [Journey queue and result](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/ops/journeys/queue.mjs#L90-L140) | P | unknown, busy, queued, running, and done derive from queue files, run files, and result records. Events: Enqueue, take newest, run, finish, fresh retry. | Name file-protocol transitions and preserve commit/shard identity. |

## Fix narrow faults before extracting the wider protocols

| Order | Scope | Completion evidence |
|---|---|---|
| 1 | Fix F1 and F2 in separate changes. | Closed-item outcomes cannot reopen work. Every recorder startup failure releases its acquired tracks. Normal use still works. |
| 2 | Make request, slice, Stop, worker job, and continuation transitions enumerable. | Late results, duplicates, deadlines, and restart preserve the original request and cancellation boundaries. |
| 3 | Make approvals, input requests, and result release enumerable. | Stale cards and changed authority refuse execution. Repeated decisions preserve the original effect identity. |
| 4 | Make computer, lease, action, checkpoint, home clear, and egress transitions enumerable. | Host disconnects and uncertain actions recover without an unauthorized repeat or early label reset. |
| 5 | Make client command, freshness, dictation, and reading protocols explicit. | Web and native clients recover unknown sends without duplicates. Drafts, focus, and reading position survive the supported flows. |
| 6 | Make schedules, Dream, compaction, and maintenance events enumerable. | Clock changes, Stop, restart, and new work preserve occurrence identity and existing recovery evidence. |
| 7 | Trace candidate entries and finish local interactions and operational protocols. | Each candidate receives a checked model or a recorded reason to remain a derived view or simple local state. |

Start each extraction with the accepted traces and guards already present. Keep the public operation names, receipt identities, and storage formats stable where possible.

Fix demonstrated illegal edges in separate commits. A refactor must not silently change the events that users or bots can perform.

Introduce a library only after a bounded trial proves that it makes the chosen model easier to inspect and recover.

Unresolved questions: none block this report. No implementation or library adoption starts in this audit.

## Each implementation slice needs outcome checks

The user-visible completion check is a demonstrated workflow on the live release. A passing command does not establish that result.

Before a slice ships, check these properties where they apply:

1. Every state-event pair returns an allowed transition, explicit refusal, replay, or defined no-op.
2. Invalid transitions leave the state and effect count unchanged.
3. Stop, timeout, account change, and authority revocation reject old callbacks after each await.
4. Duplicate delivery uses the same operation identity and does not create another external effect.
5. Restart at each persistence boundary produces a defined recovery result.
6. Unknown outcomes stay unknown until evidence resolves them. They do not become a fresh retry.
7. Web, native, and bot tools agree on canonical status, refusal reason, and permitted next action.
8. Existing successful flows retain their drafts, focus, reading position, and expected feedback.
9. Existing setup survives release, including accounts, passkeys, provider keys, vault secrets, and paired computers.
10. The deployed workflow passes the blueprint design gate and its live demo.

For pure transition rules, table tests fit the problem. For asynchronous owners, use race and restart tests around real effect boundaries.

Avoid tests that only repeat a reducer's assignments. Assert invariants such as no reopened work, released resources, and no duplicate external action.

Use existing audit and event records for transition evidence. Record state, event, reason, revision, and operation identity without secret values or private payloads.

For AX, expose the canonical state and typed next-action requirements through existing contracts. A reported available action still needs authority checks when it executes.

Do not expose an unrestricted event dispatcher to bots. A machine model describes allowed behavior. It does not grant permission.

## This audit uses a pinned remote snapshot

Primary source: origin/main at fc5539dadba164408a621544ee79af881bbd41de.

I fetched main through authenticated HTTPS after SSH authentication failed. I read the pinned commit in a disposable checkout.

I checked two later remote heads during closeout: 4444d62c7d16b8286a8d1656ff0d510328133086 and c49379fcf37ee6335371d3a530c507555b130ca1.

The intervening merge changed native Home loading and attention presentation, related tests, evidence, and docs. It did not change either reproduced fault's files.

I inspected that delta, including the new RosterPendingView and its HomeView use. Cached roster data and presentation are part of the native room family.

Delta source: [4444d62c HomeView](https://github.com/bhekanik/botroom/blob/4444d62c7d16b8286a8d1656ff0d510328133086/apple/Packages/BotroomKit/Sources/BotroomFeatures/HomeView.swift).
Delta source: [4444d62c RosterPendingView](https://github.com/bhekanik/botroom/blob/4444d62c7d16b8286a8d1656ff0d510328133086/apple/Packages/BotroomKit/Sources/BotroomFeatures/RosterPendingView.swift).

The final checked head was c49379fcf37ee6335371d3a530c507555b130ca1. Its additional merge changed attachment presentation in runtime.mjs and Composer.tsx.

I read that diff. It strips attachment bookkeeping from messages shown in the conversation and changes attachment labels. It does not change either fault or its guards.

Delta source: [c49379fc runtime projection](https://github.com/bhekanik/botroom/blob/c49379fcf37ee6335371d3a530c507555b130ca1/runtime.mjs#L1480-L1510).

All other catalog and finding links pin the primary SHA. These source claims do not establish which release runs on the VPS.

The local main checkout was stale. I did not switch it, reset it, or change its existing work.

### The scan covers source signals, not semantic completeness

The final scan selected 1,000 source and tooling files. It found state-related signals in 709 files.

The selection includes first-party JavaScript, TypeScript, Swift, Python, and shell code. It includes delivery tooling because that code controls the live product.

The scan excludes test and fixture directories, generated files, Textual vendor code, prototypes, spike directories, and web development components.

The evidence directory contains the exact filters, selected paths, and signal lines. These counts do not measure state machines or review depth.

I traced the main risky paths and recorded lower-confidence families as candidates. I did not enumerate every menu, animation, form, or helper callback.

I did not inspect the internal state machines of Pi Durable, the auth library, browsers, operating systems, or external providers.

Their integration boundaries remain in the catalog. Those dependencies own their internal state.

This is a repository-wide audit, not a proof that no implicit machine remains. The candidate entries show where deeper tracing must precede implementation.

### The probes reproduce two faults without production effects

| Check | Result |
|---|---|
| Node version | v26.13.0. The repository requires Node 24 or newer. |
| English review | Simple-English rules applied. One vocabulary warning remains because checking a guard and confirming an outcome name different actions. |
| Work-item probe | In-memory SQLite. Both done and cancelled reopened through outcome. |
| Recorder probe | Bun loaded the checked-in TypeScript. An injected start failure left its fake track open until cancel. |
| Existing work-item suite | agent-work run -- node --test test/work/work-items.test.mjs. Nine passed, zero failed. |
| Source anchors | Checked paths and line bounds against the pinned source. |
| Full backend, web, and native suites | Not run. This task changed no product code. |
| Browser, device, and live release | Not exercised. I make no claim about production incidents or microphone leak frequency. |

Audit artifacts sit beside this report in [implicit-state-machines-2026-11-16/](implicit-state-machines-2026-11-16/):

- [inventory.tsv](implicit-state-machines-2026-11-16/inventory.tsv) lists every selected file and its signal lines.
- [scan.py](implicit-state-machines-2026-11-16/scan.py) reproduces the source inventory.
- [work-item-probe.mjs](implicit-state-machines-2026-11-16/work-item-probe.mjs) reproduces F1 with in-memory data and a current-run guard.
- [recorder-probe.ts](implicit-state-machines-2026-11-16/recorder-probe.ts) reproduces F2 with fake resources.
- [results.json](implicit-state-machines-2026-11-16/results.json) records the observed outputs and focused test result.

From a checkout at the primary SHA, run:

```sh
python3 /absolute/path/to/scan.py /path/to/pinned-checkout
node /absolute/path/to/work-item-probe.mjs /path/to/pinned-checkout
bun /absolute/path/to/recorder-probe.ts /path/to/pinned-checkout
```

The probes read source from the supplied checkout. They create no on-disk application database and contact no provider.

### The blueprint remains the authority for product changes

This report does not supersede the blueprint, its decision log, or any gated spike.

Relevant existing decisions include [D-760 and D-763](https://github.com/bhekanik/botroom/blob/fc5539dadba164408a621544ee79af881bbd41de/docs/blueprint/31-decision-log.md#L4745-L4800).
Household computers have no lifetime cutoff. Bot-owned computer use does not require routine site or action cards.

Keep those decisions during lifecycle work. Token expiry and physical computer shutdown are different events.

Keep the deliberate in-memory spend-hold policy until a separate decision changes it. This audit does not authorize a new accounting architecture.

Before implementation, read the affected blueprint sections, reuse map, spikes, and design gate. Record a new decision only if the proposed behavior changes direction.

## The next agent can start with the two probes

Current state: report complete. Product code unchanged. I created no fixes, issues, commits, PRs, or releases.

Exact next action: re-fetch main and compare it with the two pinned fault paths. Re-run both probes before proposing the first fix.

Then implement F1 and F2 as separate small slices, after BK authorizes implementation. Use the catalog to find their callers and recovery boundaries.

Blocker: none for this report. Deeper tracing remains for entries marked C. Live behavior remains unverified.

Evidence: this report, its pinned source links, the two probes, and results.json.
