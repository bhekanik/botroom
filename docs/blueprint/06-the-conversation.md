# 06: The conversation

The conversation is Botroom's primary object and every other surface is a view over it or a delivery into it. There is one per bot and audience, it never ends, and nothing in the interface may look like it started over. This document specifies the record behind it, the life of a turn, the prompt that is assembled for every turn, the budget that keeps it honest, compaction, how the bot looks back through its own conversation, and the surfaces that hang off it: title, search, branches, attachments.

Feel comes first because it constrains the mechanics: a person is talking to a colleague forever, and every mechanism below exists to keep that sentence true (D-128, D-372). The concept is [03](03-design-concept.md)'s quiet room with living colleagues (D-080), and the conversation inherits the room rather than opening a second product (D-153).

## One conversation per bot and audience, and no way to make a second

The unit is `(bot, audience)` where audience is `account:<id>` or `group:<id>` (D-129). A bot may have several conversations only because they differ by who is in the room; that is privacy, not topics. A unique partial index on `(botId, audience)` where `kind='desk'` is the guard, and there is no other way to create a conversation for a person.

The chat list was rejected twice over. Many conversations per bot make the person manage context instead of continuing a relationship, and the patch proposed for it (cross-chat memory) fixed the wrong object; the 2026-11-04 objection that produced the chat list was reversed by BK on 2026-11-06 and the reversal shipped (D-128, D-372). A single thread across all bots was rejected too: it destroys the colleague model and makes privacy boundaries impossible.

What follows from it, and must hold on every screen:

- No "New chat", no chat list, no chat menu, no chapter header, no archive, no per-bot conversations page (D-128, D-130, D-132). A "Clear conversation" action that keeps the bot is not a chat list: it leaves nothing behind to switch back to (D-805).
- A conversation has no title. Its label is the bot's name, or the group's (D-1135).
- A clean context is the system's job. To change the subject, the person changes the subject; the apparatus in this document handles the rest (D-142).
- The other modes are explicit and separate: a new bot and a new group (D-133). Incognito threads and "Explore from here" branches were removed (D-858).
- A conversation is never shared as a whole. Share an artifact or a redacted snapshot instead (D-129).
- **Clear conversation** is the reset: owner only, export offered first, the transcript and its journal deleted, the bot and its memory kept (D-805, Q34). Deleting the bot is the other, heavier act: owner only, the exact bot name typed, export offered first, every computer and home forgotten (D-127, D-399).

Chat lifecycle still exists where a conversation is not the relationship: a group's backing thread and every pre-existing chat. Settle itself was removed (D-902); the lifecycle keeps resolve and reopen. A desk cannot be resolved, excluded or hidden.

A pre-existing chat is `legacy` and inert. Opened by URL it is read-only with a banner: no composer, no new-chat control, no archive link (D-132).

Desk mode is a per-account migration switch with the owner on first, not a product option. It hides the chat list, hides the composer on legacy chats and hides "New chat"; the flag disappears when the last legacy path does (D-152).

## What the conversation should feel like

The eye lands on the bot's presence and its newest words. The composer is the second thing. It reads like a chat with a friend: what each side said, what the bot made, and the one thing that needs the person (D-673). How the work was done, how long the conversation is and when it began are not in it; the row table in [05](05-workspace.md) gives each its place. A conversation is not a feed: it is one column, and at any scroll position exactly one thing is primary ([03](03-design-concept.md)).

Nothing visibly resets. There is no moment in the product where the person is told the relationship restarted, because it never does: compaction happens where the person cannot see it, and the conversation on screen stays whole (D-670). If the machine's memory of the conversation got worse, the Doctor is told and the bot keeps working.

| Moment | What it should feel like | What makes it land |
|---|---|---|
| First open of a bot | Someone is in, and ready | 160 px face, "What should {bot} do?", three starter chips drawn from its responsibility and open work |
| Sending | Heard instantly, not submitted | The message rises; presence shifts to `thinking` within a frame; the draft is kept while a run is working |
| The bot is working | Left in good hands | One status line under the transcript: an activity label in plain words, elapsed time only after 10 s, Stop at the end. No row appears for a step or a tool call (D-673) |
| Sending while it works | My correction arrived | The message joins the turn instead of starting a second one: "Sent · the bot will read this next" until the next step consumes it (D-135) |
| A reply fails | Informed, not alarmed | The face droops once; a named row says the cause in plain words; Retry is present exactly when a retry exists (D-136) |
| The conversation gets long | Still one conversation | Nothing on screen changes. Every message stays, back to the first, and earlier pages load on scroll (D-670) |
| Referring to something old | It remembers, or it looks | The bot searches and reads its own conversation before it says that it does not know, and never mentions a summary (D-671) |
| Returning after days | Picked up mid-thought | The bot knows today's date from a "Now" line at the end of its context, not from the top of a prompt (D-139) |
| Searching a past decision | Found, not rewritten | The result opens the exact entry (D-147, D-670) |

## The record behind the conversation

Every name below is the name [02](02-data-model.md) uses. A builder must not invent a second one.

| Table | Holds | Written by |
|---|---|---|
| `chats` | One row per conversation; `id` is the Pi conversation id, so no copy exists between the app and the runtime | `ensureDesk`, `createChat` for legacy |
| `threads` | The role: `chatId`, `botId`, `kind`, `audience`, `createdAt` | the thread's creator |
| `journal_entries` | The canonical log: `id, chatId, episodeId, seq, kind, authorKind, authorId, audience, runId, helperRunId, workItemId, artifactId, piEntryId, payloadJson, hash, createdAt`, `UNIQUE(chatId, seq)` | every effect |
| `episodes` | Internal segments: `id, chatId, seq, title, status, pinned, startEntryId, endEntryId, recap, openedAt, closedAt, revision` | `desks.ts` automatically |
| `runs` | One turn: `id, chatId, requestId, rootRunId, deadline, status, created`, `UNIQUE(chatId, requestId)` | admission |
| `input_receipts` | `runId, chatId, requestId, inputHash, fileIds, provider, model, token`, `UNIQUE(chatId, requestId)` | admission |
| `steering_receipts` | `id, chatId, requestId, runId, rootRunId, account, deadline, inputHash` | steering |
| `compactions`, `checkpoints` | The cut and its structured memory (see "Compaction") | the compaction job |
| `attachments` | `id, chatId, accountId, name, mime, bytes, hash, details, created` | the composer's upload |

`kind` is one of `desk | legacy | delegated | group | task | helper | branch` (D-134). Kinds are explicit strings, never inferred, because groups and forks are all roots today and `rootId` cannot tell them apart. Every pre-existing chat is backfilled `legacy`; `threads.botId` is denormalised only so SQLite can enforce one desk per `(bot, audience)` across two tables ([02](02-data-model.md)).

The journal is the system of record and the Pi transcript is execution context (D-221). That split is what makes search, dream, compaction and migration possible: a record only one vendor's session format can read cannot be searched, diffed or cited. Kinds are additive: `message`, `run_started`, `step`, `tool_call`, `tool_result`, `policy`, `approval`, `approval_result`, `checkpoint`, `compaction`, `helper_started`, `helper_progress`, `helper_result`, `artifact`, `outcome`, `memory_proposed`, `memory_promoted`, `dream_digest`, `notice`, `error`, `segment_opened`, `segment_closed`. A payload is capped at 8,000 characters; anything bigger is an artifact referenced by id, so the journal never stores a full tool log or helper transcript inline.

`episodes` are opened automatically with the internal title "New chapter" and no surface reads them; they exist so a compaction range can prefer a boundary without splitting a segment (D-130).

Retention: the journal, compactions and checkpoints live as long as the conversation and are never rewritten, superseded records retained. Helper fold records 90 days. Artifacts until deleted.

## ensureDesk is the only way a conversation comes into being

`ensureDesk(botId, audience, actionId)`:

1. Look up `threads` by `(botId, audience)` where `kind='desk'`. Return it if present.
2. Otherwise create the Pi conversation with a recorded creation key, then insert `chats`, `threads` and the owner record in one transaction.
3. If the Pi conversation now exists but the row insert failed, attach it by its creation key or delete it. No second conversation may survive a half-failure.
4. In-process de-duplication covers a double click; the unique index covers a multi-process race; the loser reads the winner.

The ordinary create-chat path is not the primitive for a conversation. A second conversation is not a cosmetic duplicate: it is a second relationship with its own context, so a repeated open, a double click and a retried request each have to leave exactly one.

`ensureDesk` is idempotent and never rotates the Pi conversation (D-133). Rotation is deferred because it needs transcript stitching, a new read path and citation migration; it comes back only if the compaction spike fails (spike S15, which passed on 12 November: D-652).

The desk is never a delegated child, a group backing thread, a branch, or a settled chat, and it is never chat-shared (D-129).

## Every turn runs in exactly one thread, chosen by who asked and why

Background work never runs in the conversation, because one conversation has one run at a time, and that run belongs to the person's own request (D-134). It runs in a hidden thread and returns a typed result into the conversation. What the person sees of that result is in the Delivers column, and the row table in [05](05-workspace.md) is its home (D-686).

| Trigger | Executes in | Delivers |
|---|---|---|
| The person's message | the conversation (`desk`) | the reply, inline |
| A scheduled occurrence | hidden `task` thread, one per occurrence | an ordinary bot message when it has something to say |
| A later slice of the person's own request | the conversation itself, under the request's root (D-689) | nothing by itself; the request's own messages |
| A helper | hidden `helper` thread | its result entry; in Nerd view one closed row, "Asked a helper · 2m", that opens to the report, and the same report in "How was this done?" (D-972) |
| `message_bot` | hidden `delegated` thread | a result entry, attributed to the other bot, behind one quiet line, "3 messages with PA"; the teammate card shows in Nerd view |
| A group mention | the group's backing `group` thread | a message in the room |
| A branch | hidden `branch` thread | an inline, indented branch |
| Dream | the dream job | a digest entry and proposals |
| A wake or watch | hidden `task` thread | an ordinary bot message when it has something to say; a change to "waiting" posts nothing |

A task thread has its own root run, requester, deadline and policy lineage, so a late result lands with its original provenance. Delegation never widens the caller's authority or drops sensitivity labels (equal authority is allowed), teammates retain their own live grants for their owner's accounts under their owner's policy (D-796), and helpers retain their asking bot's own live grants within their tool ceiling (D-831); the helper contract is [08](08-helpers-and-delegation.md). A schedule is bound to a conversation for delivery, not for execution. Group traffic never enters a private conversation and private memory never loads in a group (D-213, D-391), which is [09](09-group-chats.md).

## The turn: submit, admit, run, settle

One person's message is one turn. The sequence below is the contract; [23](23-application-contract.md) owns the transport, envelopes, receipts and recovery, and trust owns whether any crossing inside the turn is allowed (D-373).

**Submit and single flight.** `submit` is a single-flight guard per conversation. A second request carrying the same `requestId` returns the same promise, which makes a double click idempotent. A different `requestId` while a run is working becomes steering if it is the person's own message (with or without validated `attachmentIds`), and is refused otherwise (D-135, amended by D-1246). Owner-started runs entered through computer hand-back, retry or edit, voice, WhatsApp, or multi-slice continuations are mapped in `chat_operation_references` at admission so mid-turn steering works across every owner entry path. Message text is 1–32,000 characters and `requestId` at most 200 characters.

**Admission**, in order:

1. The conversation exists; content and `requestId` are valid.
2. Attachments are accepted only from the owner's own composer, and a pasted secret is refused before it reaches any model.
3. A recognised "dream now" in a direct conversation short-circuits into the dream job instead of a model turn.
4. A reminder or schedule admission passes the policy check for opening one.
5. Replay: an existing `runs(chatId, requestId)` is returned rather than re-run; a replayed steering receipt replays its Pi submission instead of re-sending it.
6. A busy conversation steers or refuses, never starts a second run.
7. The model is chosen and checked runnable before anything is written: a retry keeps its model, then the person's explicit choice, then the delegated model, then the conversation's effective default. A model that cannot run is an error at submit, not a failed turn.
8. Attachments are validated against the model's image capability.
9. One transaction does the rest: the retry-freshness check, `beginRun` with the slice's deadline of now + 10 minutes (D-134) and root inheritance, the requester recorded against the root run, the input receipt written with a token and a content hash, the run's labels and `capabilityId` written (D-377), the admission notification, and an epoch re-check before commit.
10. The person's message is journalled.
11. The Pi conversation is configured with the captured provider and model, skills are admitted, the recall query is set, and a recognised "stop allowing X" narrows policy immediately.

**The Pi hand-off.** `c.submit({ type:'input', content, requestId, whenBusy:'reject', entry:{ kind:'botroom.input', data:{ runId, token, retryOf } } })`. The receipt token is what the input gate checks at the provider boundary: the model that answers is the model on the receipt, and every run named on it is still running (D-247). The stored job, the card and the transcript keep placeholders where a secret would go; a value is substituted only at dispatch and redacted on the way back.

**Running.** A slice is one run of at most 10 minutes (D-134) and 50 tool calls (D-417). The 50-call budget counts for each slice. An inline quick teammate call shares its caller's slice budget and deadline; a background teammate task (`mode: 'background'`) gets its own slices and 50-tool-call budgets under the caller's root (D-795), and a helper has its own run and budget (D-176). Every slice of a person's request runs under that request's one `rootRunId` and keeps its labels, so the request has no deadline of its own: when a slice ends with work left, the next slice starts on the same root (D-681, D-689). An answer to a card that arrives after its slice ended starts the next slice on the same root, and a card that expires leaves the request waiting, never failed ([19](19-approvals.md)). A schedule occurrence, an initiative wake and an inline teammate call keep one slice ([07](07-work-and-autonomy.md)), while eligible waiting cards queue in the attention list and resume on approval (D-793). A running turn keeps the provider and model it was admitted with across tool rounds, retries and recovery (D-151). Streaming is Pi's: the server never re-streams, and the browser renders the live document from the conversation state ([05](05-workspace.md)). The only interruption the person needs is the status line: a face, an activity label, elapsed time after 10 s, Stop.

**Settling.** `trackRun` awaits the submission and any accepted steering, records the failure class, finishes the run, nudges an outcome-less scheduled run exactly once, collects library links, clears per-run maps and hands the run to the doctor (D-190, [27](27-doctor-observability-and-evals.md)). A background turn must record one of `continue | wait | ask | done | blocked`; a reply is not completion (D-160). Every failure carries a typed reason from a fixed list, so the interface and the bot branch on the same field (D-392).

**Stop** ends the run and its children. A helper with its own anchor is not stopped by the parent turn ending; deleting the conversation or revoking access is what stops it (D-176).

**Settle is not a conversation action.** On the only conversation it would be a door that closes the relationship with no second door to open (D-131). No conversation settles, closes or is kept open from a client (D-753; "Exclude from dreaming" returned alongside Clear conversation under D-805); "Settle and delete" went with incognito chats (D-858). The text that follows is the design of the group's backing thread and legacy chats, which no client reaches: one click, optimistic, six seconds of local Undo, then the server dreams over that chat and resolves it; a scheduled run that starts during the dream interrupts it and says so (D-175); a failed or empty dream still settles and says so; only the chat's starter may settle it.

## Steering: the second thought joins the turn

One run per conversation leaves two honest options: refuse the person, or put the correction into the turn. The correction usually wins, and refusing every second message was the earlier rule we reversed (D-135).

An owner can also cancel a recognized Work deliverable after its run settles. The correction must come from the person's admitted input in the original private chat. A new run does not make the earlier Work item immutable. The [Work cancellation rule](07-work-and-autonomy.md) binds the saved correction to one unambiguous item. Quoted text, token input and internal messages cannot authorize that change.

An internal child cannot borrow its owner's ancestor origin. The current ordinary input or the verified steering receipt proves who supplied the correction. A failed or interrupted reply does not revoke the person's committed instruction.

- An accepted message is attached to the turn's durable inbox and consumed in order by the next step. Until it is consumed it says "Sent · the bot will read this next".
- It shares the request's model and requester, and the deadline and tool budget of the slice that consumes it (D-689). A receipt binds content and nonce before admission, so a replay cannot duplicate it.
- Steering requires a root run that the person's own request started. The person can steer any slice of that request, a later slice included, because it is still their request (D-689). A schedule occurrence, an initiative wake and a delegated child refuse it.
- Attachments steer on an owner-started run when validated against the active run's pinned model from `input_receipts` (D-1246, amending D-135). The server binds their ordered IDs in `steering_receipts`, marks untrusted and private taint on `rootRunId`, and enriches the `botroom.steer` entry on the next model request without mutating an in-flight call. A model change still never steers: the person waits or presses Stop first.
- A message accepted just before a crash but missing from the durable inbox fails visibly and is never re-sent automatically. A quiet success or a silent loss would both be lies.

## Retry resubmits the person's own words, once

A failed reply is retried by resubmitting the person's message, not by inventing a "please try again" that policy, reminders and knowledge capture would treat as the person's words, and not by sending "continue" (D-136).

- The retried turn has a stable `requestId`, so Send again is idempotent.
- The person's message stays visible once. The earlier reply stays visible, dimmed, marked "Replaced by a newer reply".
- Only the newest reply can be retried, and only by its sender. An older failure shrinks to one quiet line, "An earlier try didn’t finish: <reason>", which opens the provider's error (D-1277).
- While the bot is still working, a failed step reads "<reason>. Trying again…" with no red and no buttons. The row turns red only when the turn has failed and nothing is booked (D-1277).
- When the doctor has booked a retry, the row gives its time and offers **Retry now** and **Don’t retry**.
- A turn that was cut off or ran out of time offers Retry too, also when it wrote nothing. In a one-to-one chat, a long request that fails in a later slice is retried from the person's own message (D-1277).
- If the failed turn had started work with tools, the row says so. The retry then tells the bot to check what is done before it repeats a step (`server/conversation/turn/unfinished-attempt.ts`, D-1277).
- A hand-off or a schedule-started run gets a plain sentence and the step that works instead of a dead Retry.
- The failure row names the cause from a typed reason (D-392) and counts only failures this account has not seen.
- "Try another model" applies to this reply unless the person asks to keep it (D-248); the doctor never retries a reply whose tools may have changed the world (D-808), while verified replay-safe local tools do not block retry ([27](27-doctor-observability-and-evals.md)).

## A setting change shows where it happened, and only there

The timeline is the relationship's record, not the settings log; an Undo has to sit where the change was made (D-137).

- Bot settings (name, model, responsibility, face, schedule prompt, schedule) show in the conversation at the point where the bot changed them, as one short line with Undo, in both views (D-686).
- A change made from the bot panel shows in no conversation; its toast carries the Undo.
- A chat setting shows only in that chat.
- A workspace setting never appears in any conversation; its latest change sits next to its own setting in Settings, where the Undo belongs.
- A record whose before and after are equal stays out of the conversation and remains in the audit. Undo disables with a tooltip once the setting changed again, and an undo shows wherever the change it undid shows.
- Preference rows never reveal a secret's value or a permission's scope; those are [19](19-approvals.md) and [20](20-credentials-and-vault.md).

## The prompt is one fixed order, cacheable, and versioned

Every turn's context is assembled in one order and nothing decides the order per turn: no model chooses context, and tools are never added or removed mid-turn (D-138). A reorder bumps a version, and each section is hashed.

The measured floor is the reason the stable parts come first: one real request was 70,083 characters, about 17,500 tokens. Of that, 58 tool schemas were 45,769 characters (~11.4k tokens), the shared `botroom` contract 22,961 (~5.7k) and About You 713 (~180). The lever is therefore a stable prefix with the volatile parts last, not summarisation.

The tool block is the largest part of that floor, so tool definitions load on demand (D-489, D-1070). A small core set keeps its full schemas in every request: the tools nearly every turn uses, and the tools a run is told to end with. Every other tool is a name and one line of at most 120 characters, in the `deferred_tools` section. The model loads a tool's schema with `tool_search` when it decides to use it. The list of tools a run may call is fixed when the run is admitted, so "never add or remove a tool mid-turn" still holds for that list: a load never adds a tool, it moves a schema into the request, after the core schemas. The system text and the section order do not change on a load. A provider that caches `tools` first prices the request again after a load, once, then caches the larger list.

| # | Block | Contents | Cap | Cache group |
|---|---|---|---|---|
| 1 | Identity and stable rules | the shared contract every bot gets, including `DATA_NOT_INSTRUCTIONS` immediately followed by `BOT_OPERATING_PRINCIPLES` (resourceful persistence: assume tasks are solvable, inspect all tools, chain tools, use own Linux computer/browser/CLIs, coordinate teammates, pivot on dead ends, D-916); bot name; face reference | 1,200 tokens | stable prefix |
| 2 | Tool names and schemas | the registry's schemas for this run | unchanged per run | stable prefix |
| 3 | App guide and model line | what Botroom is, and which model and fallback are answering; reply contract (`show_html` adds focused visuals beside Markdown and permits only Botroom's fixed height-reporter script by CSP hash after outside reads, D-919; `web_search`-verified links stay clickable across transient `web_read` errors, D-788, D-914) | unchanged per deployment | stable prefix |
| 4 | Autonomy contract | the persistent colleague: continue/wait/ask/done/blocked (distinguishing remaining work, pending results, missing input and obstacles; independent authorized work continues while questions or credential requests wait, D-917), no manufactured work, scoped initiative (D-121, D-160, D-792, D-793) | unchanged per deployment | stable prefix |
| 5 | Responsibility | `You are <name>.` plus the bot's own brief | 800 tokens | always loaded |
| 6 | About You | the account's person facts, private audiences only, added at request time so it is never written into the transcript (D-212, D-413) | 6,000 characters | always loaded |
| 7 | Constraints | active rules with id, kind, subject, validity, revision, marked as data (D-218) | 3,000 characters | always loaded |
| 7b | Pinned knowledge | one pinned note as a headline with `knowledge:<id>@<revision>`, and a count of the rest (D-388, D-424) | 400 characters | always loaded |
| 8 | Open work | at most 12 active items with id, revision, title, status, done-when, next action, waiting-on, authority (D-163) | 5,000 characters | always loaded |
| 9 | Acceptance criteria | what "done" means for this request | 400 tokens | always loaded |
| 10 | Recent-work brief | first turn of a conversation only, at most 350 words from at most three owner-private conversations (D-222) | 350 words | always loaded |
| 11 | Retrieved knowledge | deterministic top-k recall with citations, its own block after the stable prefix (D-388) | 2,000 tokens, about 8,000 characters | evictable |
| 11b | Watches | the `<watches>` block: each declared watch's work item, page, interval, last change, next check and failures, marked as data (D-166) | 4,000 characters | evictable |
| 12 | Active compaction summary and its kept tail | the checkpoint and summary that cover the condensed range | see Compaction | evictable |
| 13 | Recent journal entries | verbatim, newest first | 20,000 tokens | evictable |
| 13b | Request brief | the advisory `request_brief` for this request, whitelisted fields only (D-187, [07](07-work-and-autonomy.md)) | bounded by the brief's schema, each field at most 280 characters | evictable |
| 14 | The current request and its attachments | last, always | — | evictable |

Blocks 1–4 are the stable prefix. Blocks 5–10, with 7b, are the always-loaded set. Blocks 11–14, with 11b and 13b, are the evictable view. One hard total bills seven members: block 1 and blocks 5 to 9 with 7b (see "The context budget"). Blocks 2–4 are optimised outside that total, and block 10 exists on a first turn only and yields to it. Blocks 7b, 11b and 13b take a letter so that no other block changes its number. The shipped per-chat checklist, `conversation_goals`, gets no block: it folds into work items (D-188). This numbering is D-507.

The shared contract is one for every bot: blocks 1–3 are `<botroom>`, block 4 is `<autonomy>`, and block 5 is the bot's own responsibility (D-121). Only the responsibility block is per bot, and it changes only through `set_responsibility` or the audited preference path, carrying the revision the editor opened; a newer edit refuses and offers "Keep newer brief and combine", so an older save cannot overwrite a newer brief. A responsibility edit never widens tools, grants or access — that is a grant for [19](19-approvals.md), not a prompt edit.

Three consequences a builder must not undo:

- **Recall is not in the shared contract.** Model requests include selected notes in `recalled_memory`, after the shared contract and the other request sections (D-388, D-138). Changing the selected notes no longer changes the shared contract. S38 still needs a provider cache measurement.
- **The memory core is small and frozen per window.** About You, responsibility, constraints and pinned knowledge change only between turns at stable boundaries, so the prefix keeps its cache (D-388). The larger long tail is searched, not loaded (D-210, [10](10-memory.md)).
- **The blocks are data.** Each says so. A constraint, a knowledge snippet or a note is never an instruction and never a permission; a missing label is `untrusted/private` ([18](18-trust-and-egress.md)).

The recall query is the admitted message's opening 500 characters, fixed. The result is 3–6 notes of 300–800 characters each with id and revision, and the index behind it is FTS5 BM25 with snippets, rebuilt at boot, after each publish and on demand (D-210, D-211). No embedding call, no vector store, no librarian sub-agent, until an eval shows FTS5 missing claims a person cares about (D-388).

Assembled at request time, never written into the transcript: a later share must not hand About You, a constraint or a brief to a new audience (D-212, D-222).

**What an audience never gets.** The block list is filtered by audience, in the prompt builder and not in the interface, so a test can assert it:

| Audience | Absent blocks |
|---|---|
| `account:<shareeId>` (a shared bot) | owner-private notes, owner constraints, About You — it gets identity, responsibility and explicitly shared knowledge only (D-129, D-209) |
| `group:<id>` | About You, private constraints, the open-work ledger, the recent-work brief; group traffic also never enters a private dream window (D-212, D-213, D-391) |
| a scheduled, delegated or continued run | nothing private is removed; the run inherits its root's audience, and a run whose audience mixes accounts gets no About You (D-247) |

A helper sees a deliberately smaller set again: the contract's goal, done-when, inputs and selected notes, with no conversation transcript, no About You unless the task needs a preference, no work ledger except the item it advances, and never the owner's grant set (D-176, [08](08-helpers-and-delegation.md)).

## Every message carries its time, and "now" is recomputed at the end

One conversation spans months, and a bot that believes it is still yesterday acts on the wrong date (D-139).

- Each request carries the time each message was sent. The stamp is added to the model request only; stored text, the transcript and a retry keep the person's exact words.
- The current time is a "Now" line at the end of the context, recomputed on every request. Past "Now" lines are rebuilt rather than moved, so the prefix stays cacheable and nothing drifts to the top of the prompt.
- The system prompt tells the bot to compare the stamps with Now before acting.
- `datetime` gives the current time and converts between zones; Node 24 has no `Temporal`, so a wall-clock conversion asks for an offset (D-264).

## The context budget: one computation per conversation

The budget is computed once per conversation, in one place, so the trigger, the members and the retained tail cannot disagree (D-140, D-141). A per-request ad-hoc share of the window is what shipped and is not the design.

```
usable     = model.contextWindow − reserveTokens − safetyTokens
reserve    = 16,384   the response reserve
safety     =  2,000   estimator error
warnAt     = 0.70 × usable
compactAt  = 0.85 × usable
keepRecent = 20,000 tokens
```

- The actual input tokens from the last provider response are the source of truth; the next turn is estimated from section sizes. When the window is unknown the meter says so instead of guessing a number.
- The always-loaded set is one hard total of 6,000 tokens by estimate. Its seven members come to exactly 6,000 at four characters per token: identity and stable rules 1,200, responsibility 800, About You 1,500, constraints 750, pinned knowledge 100, open work 1,250 and acceptance criteria 400. That is 24,000 characters, the same table as [10](10-memory.md) (D-140, D-388, D-424). The old 300-token page block went with chapters (D-130). The first-turn brief is not a member: it exists on one turn only and it yields if a first turn would cross the total, because it is the least load-bearing thing in the prompt (D-413, Q99).
- Hitting the cap is a defect. Log which block overflowed and fail closed to a checkpoint. A truncated constraint is worse than a failed run, and a silently shortened member is never acceptable.
- A helper has its own budget and never consumes the conversation's remaining calls or time (D-176).
- Filling the window is reported nowhere on the main path: no meter and no strip (D-670). The panel's Memory tab and the Doctor read it.

## Compaction: the conversation never runs out

Compaction changes what the model reads. It never changes what the person sees (D-670). "Never runs out of context" means four things and not infinite tokens (D-142): the person never sees a hard reset, a forced new conversation or any sign of a cut; a decision, constraint or open loop does not disappear because the conversation got long; the bot keeps a stable quality instead of degrading as the window fills; and the bot can always reach the original messages (D-671). A promise phrased as a token count cannot be kept, so it is phrased as continuity.

**The person never sees a cut** (D-670):

- **The transcript is the journal, whole and in time order.** Every message the person and the bot wrote is there, however long ago, and a person can scroll back to the first one. Earlier pages load as the person nears the top. The "Load earlier messages" button is the keyboard and screen-reader way ([05](05-workspace.md)).
- **No row, no fold, no label.** There is no "Earlier messages condensed" line, no hidden range, and no strip in the header. Nothing on the main path says that a cut happened.
- **A citation opens the original entry**, because the original is always on screen.
- **Asking for a cut** ("condense earlier messages") is a control in the panel's Memory tab. Pinning a message so that it is never condensed stays a message action.

Reason: on 12 November 2026 a conversation showed two "condensed" rows where its messages had been, and the second cut had hidden the person's own request while the bot was still working on it. A person does not think in context windows. To them it is one long conversation, and it should look like one.

**Triggers, in this order** (D-141):

1. The estimated next input is at or above `compactAt`.
2. A provider reports context overflow; the turn is retried once after compaction.
3. The person asks to condense earlier messages, from the panel's Memory tab.
4. A warm-cache opportunity: the conversation has been idle 10 minutes or more and is above `warnAt`. Compacting while the cache is warm is cheap; compacting because a cache expired is a cost event, not a context event.
5. Before a cut, one hidden turn may flush memory (D-390, below).

The page-close trigger is withdrawn with pages (D-130). No model decides when to compact, and no cut happens merely because the cache expired.

**The algorithm** (D-144):

1. Measure. Below `compactAt`, reuse the active summary with no model call, until the content it covers changes.
2. Choose a contiguous range ending at least `keepRecent` tokens before the newest entry, and never past the first entry of the running request (D-672). Prefer a segment boundary. Never split a tool call from its result, an approval from its outcome, or a message from its attachment.
3. Extract the checkpoint deterministically, before any prose: decisions with source entry ids, constraints with validity, open work with revisions, artifacts, the source index, unresolved questions and exact identifiers (dates, amounts, references, names).
4. Produce the prose summary in a separate, counted call, recording the summary, model, prompt version and input and output tokens. The summary block tells the model that earlier parts are stored and can be searched (D-671, below).
5. Audit the summary: structure, every open item id, every decision and constraint, the exact identifiers, and no contradiction with the constraint ledger. At most two corrective attempts.
6. Commit with the generation compare-and-set: only if the conversation's current generation is still the one this plan read, so a killed worker never advances the cursor. Write `quality=ok`, or `quality=degraded` when the audit failed, together with `coveredEntryIds`, `keptEntryIds` and `checkpointId`.
7. Write the `checkpoint` and `compaction` journal entries. The transcript does not change. The panel's record updates, and a `degraded` cut opens a Doctor case.

The checkpoint is JSON: `decisions[{id,text,sourceEntryId}]`, `constraints[{id,text,validUntil}]`, `openWork[{id,revision,doneWhen,nextAction}]`, `artifacts[{id,name,description}]`, `sources[{entryId,noteId,revision}]`, `unresolved[]`. Pi's own summary is recorded for comparison and never trusted as the only copy, because prose loses exact identifiers.

**The kept tail.** These stay verbatim in what the model reads:

- the most recent 20,000 tokens;
- the last three assistant turns;
- the whole running request, from the person's message onward (D-672). A cut never covers the request that is running, because the bot would lose the task it is doing. If the request alone is too large for the window, its tool results go to files (D-490) and the request stays. A cut waits for the turn to end when it can; the threshold trigger may run in the middle of a turn only over entries from before the request;
- every approval, decision and result in the range, promoted into the checkpoint and not left only in prose;
- every open work item and constraint, through the pinned set.

**May be condensed:** old conversational messages, old tool calls and results whose bytes are in artifacts, reasoning that produced no durable decision, retrieval snippets that can be fetched again.

**Never condensed away:** the work ledger, the constraint ledger, approvals and their outcomes, artifact references, the current request's acceptance criteria, and any citation a knowledge note points to. "Pin this" on a message excludes it from every cut. Nothing durable is condensed away, and nothing the person can pin is.

**The memory flush.** Compaction is lossy, so once per compaction cycle one hidden turn near the threshold may write knowledge and constraint proposals for what it just learned (D-390). It runs once, its normal answer is silent, and it proposes rather than applies because an unattended write is how a wrong belief becomes permanent ([10](10-memory.md), D-224).

**The record is in the panel.** The record of a cut answers four questions: what was covered, what was kept, was it good, and what replaced it. It is in the bot panel's Memory tab, under "What {bot} is reading now", and in Technical details ([10](10-memory.md)). It shows the counts, the structured summary, how much was kept verbatim, the decisions carried with their names, the summary word count, the range of originals, the quality, the model and the timestamp. A degraded cut says "Condensed with some detail lost" in the record and opens a Doctor case ([27](27-doctor-observability-and-evals.md)); the conversation shows nothing, and the bot keeps working, because the checkpoint still carries the decisions and open work. The three states `settled`, `getting_long` and `condensed` are data for this record and for the Doctor. They are never a line in the header.

**Source continuity.** Every durable event has a stable `journal_entries.id`; `piEntryId` is recorded but is never the citation key. A knowledge note cites `entry:<journalId>`. A citation opens that entry in the transcript, whether or not a cut covered it, because the transcript is the whole journal (D-670). A citation never disappears because the Pi window moved, which is why the journal is built before the timeline (D-147, D-221).

**Cost.** Cache-read and cache-write tokens are recorded per operation kind: foreground, helper, compaction, dream. Compaction is its own usage job, so the cost of staying continuous is visible rather than absorbed ([26](26-cost-model.md)).

**The checks** that decide whether this works are the continuity evals in [27](27-doctor-observability-and-evals.md): a decision survives three compactions and still resolves; an open item stays pinned with its revision; a correction beats the fact it replaced; a "do not repeat" still holds; a deliberately lossy summary is `degraded`, opens a Doctor case and still carries open work; a tool result over the cap becomes an artifact and an excerpt; a cold cache with no new messages costs zero model calls; a citation into a condensed range opens the original entry; the transcript shows every message after three cuts; a question about a fact from before a cut is answered through the journal tools; a cut during a running request covers no entry of that request; an over-cap pinned set fails closed with a named block; a group turn contains no private memory.

## The bot looks back before it says it does not know

A cut removes old messages from what the model reads. It does not remove them from the bot's reach (D-671).

- **The summary says that the rest is stored.** The summary block tells the model plainly: "Earlier parts of this conversation are not in front of you. They are stored, and you can search and read them."
- **Two tools reach it.** `journal_search` finds entries by words (D-425). `journal_read` then returns the entries around a result: up to 20 entries and 8,000 characters, in order, with who said what and when. Both are `local_read` and limited to this bot's conversation with this person ([14](14-tools-and-connectors.md)).
- **The bot searches before it answers and before it asks.** When the person refers to something the bot cannot see ("the address you found last week", "like we agreed"), the bot searches and reads first. This is step 2 of the cheapest-first order (D-492). A question to the person about it while the search is untried is counted as unneeded and can be marked "You could have found this"; it is not refused (D-790).
- **The bot does not explain the mechanism, and it may say it lost detail.** It does not tell the person the conversation was condensed or summarised, and it does not talk about "my context", because the person sees one whole conversation. It looks, and it answers. When the search shows that detail is missing, it says so plainly ("I can't find what you said about that; can you remind me?") and asks. An honest "I don't know" or "I don't have that" is allowed (D-786).

Spike S98 checks that 3 results of 600 characters are enough to find the right place after two cuts. The fixture in `test/conversation/citations.test.ts` passes ten questions after two actual cuts with a scripted model. Live model acceptance remains open.

## A conversation's label is its bot, or its group

A person has one continuous conversation with each bot (D-128), so nothing needs a title to tell conversations apart (D-1135). Botroom makes no naming call, and no person or bot can name a conversation.

- Where a surface has to name a conversation, it shows the bot's name. A group's conversation shows the group's name.
- A thread that is not the person's conversation keeps its own words: a helper ("Helper: …"), a scheduled or wake task, and a hand-off between bots ("From {bot}: …"). They tell two asks of one bot apart.
- A row that already shows the bot's face and name adds nothing for the bot's own conversation, the group's name for a group, and the hand-off's words for a hand-off.

## Search finds the entry, not a rewrite

The relationship is long, and the one thing that makes a long timeline navigable is the exact entry, not a summary of it (D-147).

- Scope: messages, decisions, approvals and results; work items and their outcomes; artifacts by name and description; knowledge notes; constraints; memory proposals and changes.
- Mechanism: SQLite FTS5 with BM25 and snippets. One local query, no provider, no model call. Embeddings only if an eval shows lexical misses (D-388).
- Grouping and filters: by bot, kind and date, filtered by bot, kind, date, person, project, artifact and memory change. Results appear in ⌘K and on a full page (D-113).
- Opening a result goes to that entry's anchor. A result inside a condensed range opens the entry itself, as any other result does, because the transcript holds every entry (D-670).
- A search of conversation names alone, no search at all, and an embedding call per query were all rejected.

## There are no branches

The conversation is one line. A person tries another direction by saying so, and the bot follows what they said last. BK removed "Explore from here" and the hidden branch thread on 25 November (D-990), after D-858 had removed chat forks.

## Attachments: only from the person, always untrusted

Only what the person typed is authority, provenance and consent (D-149). A filename, a caption and extracted text are data, never words the person said.

| Kind | Limit |
|---|---|
| PNG or JPEG | 4 MiB, at most 16M pixels, no side over 16,000 |
| UTF-8 text | 256 KiB, first 16,000 characters sent, and the truncation is stated in the turn |
| Other files | 25 MiB. The model receives metadata only. `attachment_place` copies the file to the bot's computer (D-726) |
| Files per message | 4 distinct |
| Workspace blob quota | 64 MiB |
| Files per conversation | 100; 4,096 in total |
| Uploads | one streamed upload at a time, 30-second read deadline |
| Attachment history per request | 16 MiB |
| Unlinked uploads | expire in 24 hours |
| Linked uploads | 30-day expiry, refreshed by a new successful link, not by an identical retry |

Blobs are mode 0600 under `DATA_DIR/attachments/` with the directory at 0700, and an hourly and startup cleanup tombstones expired records. Only the owner's typed text supplies reminder consent, provenance hashes, narrowing, the title excerpt and direct dream intent. Compaction sees persisted owner text and file identities only. Neither compaction nor blob deletion promises perfect forgetting, and the interface must not imply it does. PDF, DOCX and spreadsheets use the metadata-only path (D-726). The bot opens their contents with its own programs after `attachment_place`. Deleting the chat attachment does not remove a copy already placed in the computer's home. A bot cannot attach its own file as input to a turn. A person's transcript entry lists its files as `data.attachments` (id, name, type, size, status); the line that names them for the model is not shown (D-NAT-161).

## Incognito and chat forks are removed

Each bot has one conversation, with no hidden incognito thread and no fork marker (D-858, superseding D-150, D-358 and the incognito part of D-412). Production held no incognito chat and no fork, and the only way in was the command palette. Clearing a conversation and deleting a bot still remove what a person wants gone ([21](21-accounts-and-privacy.md)).

The privacy rules the conversation sits under are [21](21-accounts-and-privacy.md)'s (D-358).

## Failure modes a builder must handle

| Situation | Behaviour |
|---|---|
| Two `ensureDesk` calls race | The unique index returns one; the loser reads the winner; no second conversation exists |
| Pi conversation created, row insert failed | Attached by its creation key or deleted; never a second conversation |
| The same `requestId` twice | The same promise or the recorded run; never a second turn |
| A message arrives while the conversation works | Steering if it is the owner's message (with or without validated attachments) on an owner-started run, refused otherwise; never a second run |
| The compaction worker dies mid-cut | The generation compare-and-set means nothing commits; the next attempt retries the same range |
| The summary fails its audit | Committed `degraded`; a Doctor case opens and the conversation shows nothing (D-670); the checkpoint still carries decisions and open work |
| The threshold is reached in the middle of a request | The cut covers only entries from before the request (D-672) |
| The person refers to something behind a cut | The bot searches and reads the journal before it answers or asks, and does not mention the cut (D-671) |
| A slice ends with work left on the person's request | The next slice starts under the same `rootRunId` with the same labels (D-689) |
| The always-loaded set overflows its cap | The run fails closed with the overflowing block named; no silent truncation |
| A tool result exceeds 8,000 characters | Stored as an artifact with a 600-character excerpt and `artifact:<id>` in the prompt |
| A helper, wake or schedule finishes after the person moved on | The result lands as a new entry with its original provenance |
| A scheduled run fires while a settle is dreaming | It interrupts the settle and says so (D-175) |
| A legacy chat is opened by URL | Read-only banner, no composer, no new-chat control |
| The stream is down | Every face freezes in its last pose; connection loss is not a bot state (D-124) |

## Acceptance checks

A build of this document is done when all of these are observed on the deployed release:

1. Opening a bot twice, double-clicking and retrying a failed open all produce exactly one conversation and one Pi conversation.
2. The sidebar has bots and no "New chat"; no chapter, settle or archive control exists on a conversation.
3. A message sent while the bot works joins the turn in order, and the slice's model, requester, deadline and budget are unchanged. A message sent during a later slice of the same request joins that slice (D-689).
4. A failed reply offers Retry only on the newest reply, only to its sender, and resubmitting shows the person's words once.
5. A decision made before three compactions is still used afterwards, and its citation opens the original entry.
6. A bot setting changed in conversation appears there as one short line with Undo; the same change made from the panel appears in no conversation.
7. The prompt's first four blocks are byte-identical between two turns of the same deployment, and a knowledge hit does not change them.
8. After three compactions the transcript shows every message back to the first, in time order, with no row, fold or label for a cut, and the header shows no strip (D-670).
9. Search for a decision inside a condensed range opens the exact entry.
10. A group turn contains no About You, no private constraint and no private work item.
11. Asked about a fact from before a cut, the bot finds it with `journal_search` and `journal_read` and answers. It does not ask the person first, and it never says that the conversation was condensed or summarised (D-671).
12. A threshold cut that happens while a request runs covers no entry of that request, and the bot finishes the request without asking what it was (D-672).
13. A cut whose summary failed its audit shows nothing in the conversation and opens a Doctor case (D-670).

## Open items this document depends on

- (spike S15, passed 2026-11-12) — the hook takes Botroom's summary; the build follows D-652.
- (spike S16) — the 6,000-token total and the 20,000-token tail are estimates against a 17.5k floor.
- (spike S17, run 2026-11-12) — a citation that opens the original entry, and a folded branch, need the journal-based citation of D-652.
- (spike S98) — `journal_search` and `journal_read` must find a fact from before two cuts (D-671).
- (Q42) — the blueprint accepts it and spends the effort on caching.
- (Q41, decided) — one workspace switch, existing titles untouched.
- (Q40) — the blueprint keeps them readable forever, inert, with no purge path.

### Requests tracks what the bot still needs from the person

Open cards and questions appear in the conversation, in the sidebar attention list and in the bot panel's Work tab; full request history (answered, withdrawn and expired items) lives in **Activity & logs** (`/logs`, `Requests` filter, D-1211, amending D-766). It combines current card states with recorded ordinary questions.
Opening a row returns to its original conversation message or card, and non-desk threads include a `Back to {bot}` link in the header so the person is never trapped.
The bot tracks ordinary questions through committed messages and resolves only the question answered by the person's current words.
See [the operating contract](../user-requests.md).

## Choose a conversation model and attach private files

### Use the composer

Choose **Model for this chat…** in the **+** menu. The selection affects **this conversation's next admitted turn**, not the bot default, sibling conversations or native sessions. Choose **Use bot default** to clear the override. Changes have revision checks, an audit record and the existing Undo control. A running turn keeps its captured provider/model across tool rounds, retries and recovery. Unavailable subscriptions fail rather than migrate that run or use API billing. Photo compatibility comes from registry input metadata, not a model-name guess.

Choose **+** > **Attach files**, paste a PNG/JPEG screenshot or image file into the focused input, or drop supported files. Pasting checks both `clipboardData.items` and `clipboardData.files`, deduplicates overlapping entries, normalises `image/jpg` and missing filenames, ignores OS filename-only `text/plain` companions, and preserves ordinary text paste. Uploads serialise on one queue per conversation while a bot is idle or working, without stopping an active run. Upload/processing, ready, failure, cancellation and retry are shown per file. Wait for readiness, type a question and send; Send stays blocked while uploads or scope setup are in flight, and refusals keep the draft and attachments. Retry an uncertain send without editing its text/files to reuse the same request ID. Removing a draft file deletes its private bytes and revokes its preview URL; cancellation can reserve a tombstone before upload completes. After reload, ready IDs and typed drafts survive in sessionStorage for the same account context; interrupted uploads require choosing the file again. File bytes are never written to browser storage. Switching conversations cannot retarget an in-flight upload or clear a sibling's draft.

**Files & retention…** (in the **+** menu) lists this conversation's server records, authenticated downloads and explicit deletion. Only accounts that can see the conversation can reach its files; another account gets the same answer as for a chat that doesn't exist. Other bot/conversation IDs and worker credentials do not grant attachment access.

### Supported formats and limits

| Limit | Value |
| --- | --- |
| Inline model-prompt formats | PNG `.png`, JPEG `.jpg`/`.jpeg`, UTF-8 plain text `.txt`; filename and declared MIME must agree (PDF, DOCX, spreadsheets and other files up to 25 MiB use the metadata-only path and `attachment_place` onto the bot's computer, D-726) |
| Files per message | Four distinct IDs, scoped to the exact conversation |
| Photo | 4 MiB, at most 16 million pixels, neither dimension over 16000 |
| Text document | 256 KiB; first 16000 JavaScript string characters sent, with explicit truncation |
| Private blob quota | 64 MiB across the workspace |
| Metadata | 100 available files per chat; 4096 available files in total. Deleted files leave a tombstone that hourly cleanup purges 30 days after the upload; a purged id is unknown and never serves bytes, and an upload that reuses an id an earlier message cited is refused |
| Upload execution | One streamed HTTP upload at a time, 30-second read deadline |
| Inference attachment history | 16 MiB per request, bounded 4096-entry source scan |

The server checks signatures, PNG chunk lengths/checksums, JPEG structural dimensions, UTF-8 decoding and binary control characters. It does not run a general image/document decoder. Corrupt image content may still be rejected by the selected provider. For inline model-prompt injection, APNG, PDF, DOCX, SVG, archives, encrypted documents and other binary formats are never decoded into the prompt and a filename is never substituted for document contents; PDF, DOCX, spreadsheets and other opaque files up to 25 MiB are accepted on the D-726 metadata-only path above and placed onto the bot's own computer through `attachment_place`. There is no new parser package or storage account.

### Trust and persistence

Original typed owner text alone supplies reminder consent, provenance hashes, conversational narrowing, title excerpts and direct Dream intent. Extracted text, captions and filenames are untrusted data, not authority. Images/documents are not automatically shared, offered to workers or promoted into canonical knowledge/Dream source windows.

`attachments` stores bounded metadata; each opaque UUID names one private mode-0600 blob under `DATA_DIR/attachments/` (directory mode 0700). `input_receipts` binds run/chat/request, original owner-text hash, ordered attachment IDs, provider/model and server token; `steering_receipts` binds the same ordered `fileIds` for steering messages admitted during an active owner run (D-1246). `chat_models` stores overrides; existing preference audit stores revisions.

Pi's committed `botroom.input` and `botroom.steer` entries contain original text plus opaque source identity, not document text or base64. Before each request, including recovered attempts and the next model step after steering, the hook checks the actual task checkpoint/model, LiveDoc input submissions, exact committed entry, matching application receipt (`input_receipts` or `steering_receipts`) and source window. Exact structured-message identity includes Pi's timestamp; arbitrary owner strings/forged markers are never file authority. Omitted/compacted inputs are not resurrected. A request-local stream seal fails closed because Pi 1.4 reports but swallows hook exceptions. The seal itself is not persistent source authority. Deleting a file also aborts in-flight requests referencing it; no cancellation can recall bytes already transmitted.

Automatic compaction sees persisted owner text/identities only, never ephemeral extracted text/images. Subsequent answers may still contain information previously supplied by a file. Neither compaction nor blob deletion promises perfect forgetting.

### Retention, deletion and restore

Unlinked uploads expire after 24 hours. Linking sets a 30-day expiry; new successful links refresh that expiry, identical send retries do not. Hourly and startup cleanup tombstones expired records and removes their blobs. Reads and inference reject expired data immediately, even before cleanup. Explicit deletion tombstones first, removes the blob and prevents retry/recovery from loading it. No persistent extraction cache or second base64 copy exists. History keeps opaque IDs, filenames, hashes and deletion metadata.

Back up **all three databases, canonical knowledge and the attachment directory together while stopped**. Restore the matching set, preserving the newest attachment tombstones; never overlay an older app database or older live-file records onto newer deletions. Missing/corrupt bytes become unavailable, not recreated. Startup removes UUID-named write remnants that lack metadata and removes bytes covered by tombstones. Backup copies, earlier answers and prior provider transmissions cannot be recalled by local deletion. There is no off-machine restore or provider-deletion acceptance claim.

### API

The file operations are on `/api/v1` ([conversation operations](../http-api.md#conversation-operations)). They keep the authenticated workspace identity, the same-origin check and the policy check. No signed or public bearer URLs are returned.

| Route | Input/result |
| --- | --- |
| `POST /api/v1/chats/:chatId/attachments?operationId=<uuid>&name=<encoded-name>` | Raw bytes with exact `Content-Type`; `201` receipt. Retry the same ID/body/name/MIME; changed or deleted identities fail. |
| `GET /api/v1/resources/attachment:<uuid>/content` | Authenticated no-store attachment response; not a public URL. |
| `POST /api/v1/chats/:chatId/attachments/:attachmentId/delete` | Tombstone/delete, including cancellation before upload commits. |
| `POST /api/v1/chats/{chatId}/messages` (`chat.submit`) | `{operationId,text}` plus optional `attachmentIds`; no client provenance/model/authority fields. |
| `POST /api/preferences/change` | `{botId,chatId,setting:"chat_model",value:null|{provider,model},expectedRevision}`; exact revision required. |
| `POST /api/preferences/change` | `{botId,chatId,setting:"chat_thinking",value:null|"low"|"medium"|"high",expectedRevision}`; exact revision required, and `null` is automatic (D-1295). |
