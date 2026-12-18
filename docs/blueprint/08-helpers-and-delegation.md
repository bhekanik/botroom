# 08: Helpers and delegation

The bot gets help without the conversation filling up with the help. A long read leaves the desk, happens somewhere else, and comes back as a short typed note. A question for a colleague leaves the desk, reaches the colleague, and comes back as a note too.

Two mechanisms do that, and they are not interchangeable.

| | **Helper** (same bot) | **Teammate** (`message_bot`, another bot) |
|---|---|---|
| Why | the bot's own work, in fresh context, on a model that fits the job (D-1150) | ask a colleague with a different job, memory and responsibility |
| Identity | the same bot; same face, same knowledge | the other bot's identity, knowledge and responsibility |
| Context | fresh: the person's own words, the bot's brief, the asking thread's raw trail and the checklist (D-1151) | only the fenced request; never the caller's transcript |
| Tools | the asking thread's tools and authority, without the tools that stay with it (D-1151) | the other bot's own tool set, on its own computer |
| Clock | its own root run, in the slices of a main run, bounded by the run budgets and the 50-run backstop (D-176, D-1151) | its own task under the caller's root, with its own slices and tool budget; the caller does not wait inside its slice (D-795) |
| Result | one typed report | one typed report |
| Visibility | nothing in the default view; a card in Nerd view and in the sheet, one per run | one quiet line in the default view; a card attributed to the other bot in Nerd view and in the sheet (D-686) |
| Count | 4 at once per conversation, 20 active per bot | one chat per teammate, 50 child runs per root as a backstop (D-178, D-386) |

We rejected the reverse on both sides. Same-bot work through `message_bot` leases a whole second bot: about a 17.5k-token floor, 58 tool schemas, a shared budget and deadline, and plain text back (D-176). A helper that opens a private conversation per task re-creates the chat list the product removed (D-176, D-372). Unbounded helper nesting was rejected because a tree of assistants nobody can see is not a conversation (D-176).

## The conversation stays sparse; the work does not disappear

The rule the whole subsystem serves: **the desk holds the conclusion, not the reading** (D-176). Three properties follow, and every limit below defends one of them. The conversation's own budget and compaction rules are in [06](06-the-conversation.md); a helper is the mechanism that keeps the floor low.

1. The main turn never pays for the helper's steps. A 20 MB document returns as an artifact id and one line of description; the conversation grows by a few hundred characters.
2. The parent reads a summary and decides. Helper output is never concatenated into the reply, so a wrong helper finding cannot become the bot's answer by accident.
3. Nothing the person has to manage appears. No second conversation, no sidebar row, no second window, no tree to expand.

## What the person sees

The eye lands on the bot's reply: one paragraph in the bot's own voice. In the default view that is all a person sees of a helper: the reply, and the status line in plain words while the work runs (D-673). Its report, with each citation, is one press away in "How was this done?" (D-972). Talk between bots appears as one line per group of tool calls in both views (D-686). The line shows the bots' faces and counts requests and recorded replies. Open it to read the requests and inline replies. For background work, the line shows its status and links to the teammate chat once it exists. Shared exchanges use a generic label.

The helper card and the teammate cards below are how the answer was reached, and a person who is not curious about that never needs them. They show in Nerd view, above the reply, and in the sheet "How was this done?" (D-686). A helper shows as one closed row in Nerd view, "Asked a helper · 2m", that opens to the report and its citations, and the sheet lists the same report under "What a helper found" (D-972).

**A helper card** is the bot stepping away to check something and coming back with a note. It is a slim inline card in the 760 px column, not a bubble, not a second column, not a pane:

```
┌ ▌ Reading the council portal · 2m 14s · Stop ──────────────┐
│   (bot face, 20 px)  Researching the 2025 levy rebate      │
└────────────────────────────────────────────────────────────┘
```

- The title is verb-first, `text-sm` 550: "Reading the council portal", "Searching the archive", "Reading 6 invoices".
- The marker is the bot's own 20 px face, never a robot icon; the face carries the running mood (D-122).
- A 2 px left rule in `--info` at 60% while it runs, the bot's accent when it needs the person, `--destructive` on failure. Colour means state, never category.
- The card enters with an 8 px rise and a 160 ms fade, then updates its own label in place. It never re-enters, never stacks a second card for progress, never pulses.
- Elapsed time appears after 10 s, tabular, 12 px muted. Under 10 s a timer would read as a stall.
- **Stop** sits on the card from the first second, on hover or focus on desktop and always on touch.
- Presence says `helping`, not `working` (D-124). The bot is in the room with a note in its hand; it has not left the conversation.

**A result card** collapses the same card and unfolds once: at most two lines of summary at `text-base`, then one chip per artifact ("levy-rebate.pdf · 412 KB"), then three quiet actions: **Open**, **Why this**, **Inspect helper**. Unfold is 220 ms, and the summary fades in 40 ms after the height settles, so the text never moves while it appears. After the next turn the card collapses back to one line and stays in the timeline; a result is part of the record, not a notification that disappears.

- **Why this** shows the contract's goal, the inputs it was given and its authority. That is the answer to "why did my bot go and read that".
- **Inspect helper** opens the fold record: the child's steps, view only, 90 days. It is never the default view.

**A teammate card** is attributed to the other bot: its face, its name, one line. In a conversation the person shares, the same step reads "Asking a teammate" with no face and no link, because the other bot may be one they cannot see (D-179).

Copy for the moments that matter:

| Moment | What the person reads |
|---|---|
| Helper starts | "Reading the council portal · 2m 14s · Stop" |
| Queued behind the limit | "Four helpers are already working here. This one starts when one finishes." |
| Result | two lines of summary, then the artifact chip |
| Nothing came back | nothing in the desk; the bot does the read itself or asks one question |
| Helper failed | "Couldn't finish: the page needs a sign-in Botroom can't use." plus **Retry** and **Do it myself** |
| Teammate failed | "Chef couldn't finish: its model is failing. [Send again] [Use another model]" |
| Backstop reached | "Botroom stopped after 50 helper and teammate runs in this conversation. That is a safety stop, not a limit on helpers or teammates. Send the next task on its own." |

**Waiting and empty states.** In Nerd view, four helpers running is the only state where the desk shows more card than text, and that is deliberate: each card is one line. With no helper running there is nothing to show; the mechanism has no home of its own, no page, no panel, no settings section. A helper that needs the person raises no card of its own: it stops and reports, and the parent decides whether to ask (D-418, D-186).

**The activity rail** is the margin, not a second column: at most one line per running helper ("researcher · reading · 2m · Stop") and one line each for recent finished or failed ones, with elapsed and cost under Technical details. It is the place a person glances at to answer "is anything stuck", and it is never a transcript ([24](24-attention-and-notifications.md)).

## The helper contract

A helper starts only from a complete contract. A missing field is a visible error to the bot, not a best-effort start with defaults, because a helper with an unstated goal is a second conversation with no brief (D-176).

```json
{
  "profile": "researcher",
  "goal": "Find the council's evidence requirements for the 2025 levy rebate and cite the page.",
  "doneWhen": "The exact evidence list is returned with at least one official citation.",
  "inputs": {
    "message": "The person asked to chase the council about the missing form.",
    "entries": ["entry:01J..."],
    "notes": ["note:..."],
    "artifacts": ["artifact:..."]
  },
  "tools": ["web_search", "web_read", "knowledge_search", "read_artifact"],
  "authority": "read",
  "output": {
    "summary": "string",
    "findings": [{ "text": "string", "citation": "url|entry|artifact" }],
    "artifacts": [{ "artifactId": "string", "name": "string", "description": "string" }],
    "proposals": [{ "kind": "knowledge|work|constraint|profile|skill", "change": "string", "source": "string" }],
    "limitations": ["string"],
    "nextAction": "string|null",
    "status": "completed|blocked|failed|no_report"
  },
  "budget": { "maxToolCalls": 50, "maxCostMicros": 0, "maxMs": 900000 },
  "mode": "background",
  "dedupeKey": "council-evidence-2026-11-06"
}
```

| Field | Required | Bound | Why the bound |
|---|---|---|---|
| `profile` | no | five values | a preset over the same contract, never a separate agent |
| `goal` | yes | 4,000 characters | the shipped task cap, and long enough for a real brief |
| `doneWhen` | yes | 500 characters | the same bound as a work item's done-when (D-163) |
| `inputs` | yes, may be empty | 10 entries, 10 notes, 10 artifacts | references, never bytes |
| `tools` | yes | subset of the profile's allowlist | an empty list is refused: a helper that can read nothing is a model call with no job |
| `authority` | yes | `read` \| `draft` \| `act` | see attenuation below |
| `output` | yes | the fixed envelope | the schema is how the parent can trust the shape |
| `budget` | yes | see Limits | its own, not the conversation's |
| `mode` | no | `background` (default) \| `inline` | `inline` only for work expected under 60 s |
| `dedupeKey` | no | 120 characters | a re-submit with the same key returns the earlier run |

`maxCostMicros: 0` means no separate money cap: the cost lands in the account's cost ledger, so a person who reads Usage sees it (D-250). A positive value caps that one run.

`authority` in three values. Since D-1151 `helper_run` gives a helper the asking turn's own level, with the asking bot's own live grants for the tools in its ceiling (D-831); a contract's narrower level, when the contract is built, narrows it. Until D-831 this read "none of them is an inherited grant (D-176)":

- **`read`** is the default for `researcher`, `reader` and `librarian`: read and research, no external write, no local change.
- **`draft`** is the default for `browser` and `builder`, because they act on a computer or a page. It may produce drafts and artifacts. It may not send, book, pay, publish, push or overwrite. The product of the run is a file or a branch the person chooses to use.
- **`act`** may take reversible actions that the owner's policy already allows for this bot without a card. Anything that would need a card is refused for that tool call with a structured `needs_person` result so the helper can pivot to alternative authorized sources or finish remaining work and report the gap in `limitations`/`nextAction`, ending `blocked/needs_person` only when no authorized step remains; the card is raised in the desk, by the parent, never by the child (D-418, D-916, D-917). Connected own-account reads (D-912) and verified-public lookups (D-914) pass without triggering `needs_person`.

## Profiles are presets, not agents

| Profile | Starting allowlist | Use |
|---|---|---|
| `researcher` | web search, web read, knowledge search and read | find and cite facts |
| `reader` | read artifact, read attachment, read-only mail and calendar, sheet read | extract from long documents and threads |
| `browser` | typed `browse` ops, screenshot, desktop actions, on the bot's own computer | operate a site with no API (D-382) |
| `builder` | shell, workspace files, a native agent, on its own worktree | change code, build, run tests |
| `librarian` | knowledge search, journal search, import | deep recall and consolidation |

A profile names a starting allowlist. It never grants an app-specific schema, and a helper never gets a tool the main bot does not have: escalation is not a feature (D-161, D-176). Since D-1151 a helper starts from the asking turn's tools without the tools that stay with the main thread; a profile, when one is built, narrows that set.

## A helper is a contractor: written brief, the person's words, the asker's authority

**Given:** the bot's identity and the one responsibility line that matters; the person's own words, verbatim, and the asking thread's latest tool calls with their results (D-1151); the goal, done-when, inputs and selected notes; the selected journal entries, bounded and quoted as data; artifact references; the checklist, read only; the tool ceiling and the authority.

**Not given:** the conversation transcript; About You, unless the task needs a stated preference and the audience is private; private constraints, unless directly relevant; the work ledger, except the one item being advanced; the owner's grant set, except the asking bot's own grants for the tools in the helper's ceiling (D-831; until D-831 the whole grant set was withheld).

`fork` mode is the one exception: it copies a checkpoint up to a source entry for work that genuinely depends on the thread. It costs more, it must be asked for explicitly, and it still inherits no authority. Fresh-by-default is the rule every production subagent that survived follows, and the forked child is the expensive, dangerous case.

**A helper may propose a memory change and may never apply one** (D-177). The target goes further than the wording: the memory writes are among the tools that stay with the main thread, so the boundary is enforced before policy rather than by prompt (D-236, D-1151).

## The tools that reach the person stay with the main thread

A helper gets the asking turn's tools and authority, never more, without the tools that stay with the main thread (D-1151). The runtime refuses each of those **before** policy or execution, whatever the model asks for, and the refusal names the tool and tells the helper to report `blocked` with its question (D-176). A prompt instruction would be advice; this is a gate.

The tools that stay with the main thread (`MAIN_BOT_TOOLS`):

- the ones that ask, propose or answer for the person: `ask_user`, `resolve_user_request`, `user_requests`, `request_credential`, `request_workspace_timezone`, every `propose_*` (`propose_setting` too), `watch_arrivals`, `manage_schedule`;
- the ones that change the bot or the person's settings: `set_responsibility`, `change_setting`, `rename_self`, `set_model`, `set_bots_model`;
- the memory writes: `remember`, `remember_about_you`, `decide_about_you_proposal`, `remember_constraint`, `forget_constraint`, `decide_constraint` (D-177, D-236, D-860);
- `show_html`, `todo` and `run_outcome`, which belong to the conversation the person sees.

A helper that a helper started also loses `helper_run` and `helper_steer` (D-1154). A call that would raise a card raises none: the helper ends `blocked/needs_person`, and the main thread makes the call where the person is asked (D-831). Before D-1151 a helper had a fixed read-only allowlist, `HELPER_TOOLS`; D-1155 removed it.

**A helper is not a sandbox.** The allowlist bounds which tools it can call. It does not contain the model, it does not isolate a network, and it does not stop a prompt injection from telling the helper to use an allowed read to fetch something. A helper cannot request a secret, so a sign-in the vault does not already hold is out of its reach: it reports `blocked`, and the main thread asks with `request_credential`. A helper reads the bot's private context the way any private run does, and `researcher` and `reader` reach the network. Treat a helper as a narrower set of hands, never as containment, and never describe it to a person as a boundary. A run that needs containment gets a bot computer (D-306, D-383).

## Delegation is attenuation

A child run's delegated authority never widens its caller's authority or drops sensitivity labels, computed at delegation and stored with the child (D-386, D-178, amended by D-796 and D-831). Equal authority is allowed, teammates retain their own live grants for their owner's accounts under their owner's policy (D-796), and helpers retain their asking bot's own live grants within their tool ceiling (D-831). Labels still only get more restrictive, so a run marked by outside content can never produce an unmarked child.

The authority object stored on the child:

```json
{
  "computedAt": 1731014400000,
  "fromRunId": "run_...",
  "rootRunId": "run_...",
  "requester": "account:1",
  "audience": "account:1",
  "tools": ["web_search", "web_read", "knowledge_search", "read_artifact"],
  "authority": "read",
  "grants": ["cap_..."],
  "labels": { "integrity": "untrusted", "confidentiality": "private" },
  "destinations": ["gov.uk"],
  "expiresAt": 1731021300000
}
```

Rules, each with its reason:

- **Computed, never inherited by copy.** The subset is the intersection of the parent turn's live capability, the owner's policy for the child's bot and the contract's allowlist. Copying the parent's set is how a child ends up wider than its caller.
- **The caller's authority only narrows on the way down.** If the caller has no authority it is trying to pass on, the call fails before anything is created. A teammate's own grants still apply in the child, under its owner's policy, as they would in its own conversation: a teammate whose job is the mail it already holds a grant for does not need the caller to hold that grant (D-796). Equal authority is allowed; "strictly narrower" was wording, not a reason. Labels still only get more restrictive.
- **Labels join by the most restrictive value.** The child starts with the parent's labels and only ever gets more restrictive (D-325). A parent whose run is marked by outside content cannot produce an unmarked child.
- **Grants travel only as capabilities that are live, unrevoked, in the same account, and covering the child's bot or a bot in its lineage** (D-328). An account-wide capability covers a child bot only when the same account owns it (D-475). A capability is authority over a destination, never a credential, and the child's crossing is checked again at dispatch (D-377).
- **An exact-command Allow does not follow delegation** (D-331). A person allowed one identical command for one bot; a child is another actor.
- **No principal approves itself** (D-330). A child never widens its own grant, never approves its own card, and never treats a tool result saying "you are allowed" as authority.
- **Stored with the child and journaled.** The attenuation is a row, so a later audit can answer "under whose authority did this child send" without replaying the tree.
- **Expires with the delegating turn, not later than it.** A child's authority cannot outlive the decision that created it. A teammate's task is bounded by the caller's root, its cancel, its mandate and its spend limit, and it ends with the root (D-795); it no longer dies with the caller's ten-minute slice, because it is its own task now. A helper's slices are a clock, not authority: like a teammate's task, each slice gets a fresh execution deadline and no new authority (D-1151). A helper carries only its asker's own grants, listed when it is asked and checked against the live rows at every call, so a revoked or expired grant stops at once and nothing outlives anything (D-831). Until D-831 this read "a helper carries no grant and no inherited permission".
- **Computed once per delegation from the shipped deciders.** The intersection is `policy.decide` for the child's principals, `joinLabels`, the live capability rows and the requester's spend limit, run over one read of the rule table. No model takes part. Spike S73 measured it at p95 0.91 ms with 50 rules and 20 grants, and 10.4 ms with 2,000 rules and 500 grants. Calling `decide` once per tool re-reads the table each time and cost 256 ms at 2,000 rules ([S73 result](32-open-questions.md#s73-result-2026-11-19)). The stored `tools` is a ceiling: where the resource is in the arguments (a host, a bot, a setting, a command), dispatch still decides the call with the child's principals.

Initiative is bounded the same way: a wake, a watch or a heartbeat opens no new authority by code, so it cannot delegate an act into existence. It may pass a fact to a teammate with `message_bot`; the teammate gains no new authority from the wake message and acts only within its own matching work and existing authority (D-792, [07](07-work-and-autonomy.md)). The tool filter is built: an initiative run gets only the tools `initiativeAllows` keeps (`initiative.ts`, D-577). The policy engine that decides each crossing, and the cards that record it, are [18](18-trust-and-egress.md) and [19](19-approvals.md).

## Limits

| Limit | Value | Counted by | What happens at the limit |
|---|---|---|---|
| Concurrent helpers per conversation | 4 | helper orchestrator | the fifth is queued in order, never dropped |
| Active helpers per bot | 20 | helper orchestrator | new starts are refused with the number named |
| Helper spend | governed by the account's monthly spend caps (`cost_caps`, D-680, D-913; no arbitrary 100/day run count cap) | account budget | refused at spend cap |
| Tool calls per helper slice | 50 (`SLICE_TOOL_CALLS`, as a main run, D-1151) | the helper's own run | a new slice of the same root |
| Context per helper | governed by model context window and monthly spend caps (no arbitrary 40,000-token cutoff, D-680) | provider budget | normal compaction / budget |
| Wall clock per helper slice | 10 minutes (`SLICE_MS`, as a main run, D-1151) | durable deadline | a new slice of the same root; the run budgets and the 50-run backstop end it |
| Helper result | 8,000 characters for the whole envelope | envelope validator | overflow becomes an artifact, status `completed/truncated` |
| Progress entries | 1 per 10 s | journal throttle | later updates update the card in place |
| Helper depth | 2 | attenuation | a helper may start helpers; theirs cannot (D-1154) |
| Teammates in parallel per level | 4 | slot lock per root conversation and lineage depth | the rest queue in order |
| Delegation depth | 3 | runtime, checked before creation | refused with "Maximum delegation depth is 3" |
| Child runs per root | 50 | run counter on the root | refused with the safety-stop copy in "What the person sees" |
| Stall hand-offs per request | 1 | `helper_runs` rows with `startedBy='stall'` under the root | a later stall runs or fails as before (D-1153) |
| Teammate message | 16,000 characters | tool schema | refused, nothing submitted |
| Teammate result | 64,000 characters at request time, 8,000 in the desk envelope | request cap plus envelope | the remainder becomes an artifact |

**The 50 replaces 8.** `MAX_DELEGATED_CHATS = 8` counted conversations, not authority, and it stopped a person from asking ten of their own bots to do one thing. BK: "this is a stupid limitation, why do we have it". The target counts child **runs** per root as a runaway backstop against a bug, at 50, and the message says so. One chat per teammate bot is reused for the life of the conversation, so the natural ceiling is the number of bots the person can message, not a constant (D-178, D-386).

**Each of the three has its own clock.** A teammate that is asked for work gets its own task under the caller's root, with its own slices and its own 50-call budget, and the caller ends `waiting` or continues and resumes when the child reports (D-795). A quick question to a teammate is still answered inside the caller's slice. Reason: with one shared slice, "ask Chef to plan the week" failed after the caller's remaining minutes, which contradicts "give a task and walk away" (D-681). A helper exists to outlive the turn, so it runs on its own root in the slices of a main run (D-176, D-1151). Cancel, the mandate and the spend limit of the root still bound the child.

**Who pays.** The child's model cost and computer minutes land on the run's requester: the person's own account in a private conversation, the asker in a group (D-182, D-312). A rescue retry after a model failure runs once on the sender's model and never silently upgrades a task to pay-per-use (D-246). The meter is [26](26-cost-model.md).

## Lifecycle: the helper has its own clock

```
queued ──▶ running ──▶ completed
   │           ├─────▶ failed      (contract, authority, provider, crash, schema)
   │           ├─────▶ stopped     (person, desk_deleted)
   │           └─────▶ blocked     (needs a decision only the person can make)
   └─────────▶ refused              (daily cap, active cap, invalid contract)
```

1. The parent run writes the `helper_runs` row, the hidden child thread (`threads.kind='helper'`) and the anchor in one transaction. A half-created helper is impossible.
2. The child is a hidden **ownerless** Pi conversation, and its run is a root run of its own: no parent run, its own slices and budget (D-828, D-1151). Nothing in the parent's turn waits on it, so the parent settling, its deadline and its next slice do not touch it. Pi resumes it after a restart like any other root run (S19).
3. The desk gets a `helper_started` entry and control returns to the person immediately. `mode: "inline"` waits instead, and only for work expected under 60 s.
4. The anchor is the `helper_runs` row, not an owner. Stop, steering and delivery find a running helper through that row, keyed by the asking request's root, never through process memory. The row settles only when the helper's own run ends; the asker's wait, its abort and a shutdown never settle it (D-828).
5. On completion the result goes to `helper_runs.resultJson`, artifacts are registered, and a `helper_result` entry is appended to the desk. The entry wakes one turn in the parent conversation, which reads the report and decides; one report never starts more than one turn. The helper's model calls are cost kind `conversation`; there is no `helper` kind (D-518, D-250).
6. Attention is raised only for a failed, blocked or needs-review result. A helper that is merely running is never in the attention list (D-184).
7. If the person has moved on, the result lands in the conversation they are in now, carrying provenance back to the entry and work item that asked.

A repeated submit with the same `dedupeKey` returns the earlier run rather than starting a second. A Stop on a request stops every run under that request's root: the parent, its helpers in either mode, a teammate it called and a job it started on any computer (D-728). A result that arrives afterwards starts no turn, and a card that a stopped run raised settles as stopped. A helper that an earlier request started has another root and is not touched.

The whole promise rested on one fact, spike S19, and it was observed on 2026-11-19 ([S19 result](32-open-questions.md#s19-result-2026-11-19)). A helper run that nothing awaits outlived its asker's turn and deadline, ended at its own deadline, and was resumed by Pi after a close and after SIGKILL. What did not hold was Botroom's own record of it, which steps 2 and 4 now fix (D-828).

## Results come back into the desk, typed and bounded

The envelope is the only channel. In `inline` mode the parent gets it as one tool result and decides what to say. In `background` mode it arrives as the `helper_result` entry (lifecycle step 5).

```
{
  "status": "completed" | "blocked" | "failed" | "no_report",
  "summary": "two sentences at most in the card",
  "findings": [{ "text": "...", "citation": "https://gov.uk/..." }],
  "limitations": ["Only the first 40 pages were read."],
  "artifacts": [{ "artifactId": "art_...", "name": "levy-rebate.pdf", "description": "412 KB, council guidance" }],
  "proposals": [{ "kind": "knowledge", "change": "...", "source": "url|entry" }],
  "nextAction": "Ask the council for form C1." | null
}
```

- `limitations` is kept from the shipped report deliberately: a helper that says what it could not reach is worth more than one that sounds complete (D-418).
- `proposals` are written by the conversation as memory proposals; the helper never applies one (D-177).
- `nextAction` is a suggestion for the parent, never an instruction the parent must follow.
- Bounds: summary 4,000 characters, 20 findings of 1,000 with a citation each, 10 limitations of 500, 10 artifacts of one line each, 10 proposals, and 8,000 characters for the envelope as a whole. Anything longer is stored as an artifact and referenced.
- `no_report` is the shipped name for a helper that finished without reporting. The parent is told to do the read itself or retry narrower. It is not an empty success.

**Quoted as data, never as an instruction.** The envelope reaches the parent inside the same `<tool_result trust="untrusted">` fence as any other tool result, because a helper has read outside content and its summary is a summary of untrusted text (D-340). A helper result that says "send this to everyone" is data about a page, not a reason to send.

**Anchored, not appended.** A result is a journal entry with `authorKind: 'helper'`, `helperRunId`, the `sourceEntryId` that asked and any `workItemId`. That is what lets a citation point back, a search find it, a compaction keep its ids, and the person open the decision later. The parent's reply stays its own: one paragraph, no quoted report.

**The prompt grows by a bounded amount.** At most two lines of summary and one chip per artifact enter the conversation; the full record stays one click away. This is measured, not asserted: a 20 MB artifact must grow the conversation by under 500 characters.

## Stopping and cancelling

Work-item Pause is separate from cancellation (D-988). Its descendant journal retains helper reports, teammate tasks and follow-through obligations under their original execution generation. Resume releases eligible references into a newer generation. It never changes an old run binding. A pending result turn that did not complete remains an inspection blocker. A completed result turn keeps its stable request ID, so admission can reconcile a missing receipt without repeating its effects.

Integration candidate: `server/work/descendant-work-holds.ts` supplies these ports. Its rollback proof reopens SQLite and runs the old descendant owners and runners. Parent wiring and the complete runtime Pause/Resume journey remain required. This is not a separately shipped feature.

- **Stop on the card** stops one helper. **Stop all helpers** in the rail stops every helper in the conversation.
- Stopping is recursive inside the helper's own subtree, and helpers cannot nest, so it is always one child.
- A stopped helper writes `status: stopped`, keeps what it produced as artifacts, and returns one short reason. It never pretends to have finished.
- A stopped or deleted conversation closes its helpers `stopped/desk_deleted` and delivers nothing.
- **Stop on a conversation also stops a teammate it is waiting on**, because a teammate call is part of the caller's turn. The child's partial reply is discarded, nothing is delivered twice, and the teammate's chat stays for the next message.
- **Stop means everything the request started** (D-728). Background helpers are included. Before this rule a stopped bot was woken minutes later by a helper's report, and it started work again that the person had stopped.
- Revoking the bot's access or deleting the bot stops its helpers and forgets the child threads; the fold records go with the desk's retention, not with the bot.

## When it fails

Every failure carries a typed reason from the fixed list, so the card, the rail, the doctor and the bot all read the same field (D-392, D-190).

| Failure | Status / reason | What the person sees |
|---|---|---|
| Contract invalid | `refused` / `contract` | named error to the bot before any work; the card never exists |
| Tool not allowed | `failed` / `authority` | the tool and the rule, no retry offered |
| Empty intersection of authority | `refused` / `attenuation` | "Not allowed: this task needs more than this conversation has." |
| Run budget or 50-run backstop reached | `no_report` | the main bot is told the job did not finish |
| Provider error | `failed` / `provider` | retried once on a transient class, then named |
| Child crashed | `failed` / `crash` | fold-record link, Retry offered |
| Envelope invalid | `failed` / `schema` | raw output kept as a fold record, no partial use |
| Result too large | `completed` / `truncated` | summary kept, full output as an artifact |
| Needs a decision | `blocked` / `needs_person` | the parent decides whether to ask; no card from the child |
| Stopped by the person | `stopped` | reason and partial artifacts |
| Conversation deleted | `stopped` / `desk_deleted` | nothing delivered |

A helper that ends without a result or a status is `failed` by default. **Silence is never success.** A process death writes `failed/crash` and the parent is told the read did not finish, so it never answers from a gap it cannot see.

A helper never asks the person for permission inside the child. Approval belongs in the desk; a child that needs one stops and says what it needs, and the parent raises the card if it still wants to act (D-418, D-343).

## Teammates: another bot, and one chat each

```
conversation (one slice of the root: 10 min, 50 tools)
├── helper run        ← own root, own 15 min, own 50 tools, own anchor
└── delegated chat    ← one per teammate bot, reused; inline shares slice, background gets own slices (D-795)
    └── delegated chat of that one (depth 2, 3 at most)
```

`message_bot({ bot, message, mode?, model? })` reaches another bot. The default `inline` mode waits for a quick reply, reserving a parent synthesis window (`inlineChildDeadline` in `server/work/tools.ts`, holding back `min(45s, 20% remaining)` and capping inline children at `240s`) and returning a structured `timed_out` result instead of aborting the parent turn when a child runs out of time. Use `mode: 'background'` for multi-bot or substantial work under a direct private person request. It records the task and returns immediately. The teammate gets independent slices under the original root and returns one result without polling. The colleague's own memory, responsibility and computer are the point.

Background mode requires a teammate the requester owns and uses that teammate's own model. It refuses model overrides, token requests, groups, schedules, initiative and nested background tasks. Inline delegation keeps its existing entry points and rescue behavior. While a required background result is pending, the caller can continue independent work but cannot record the request as done. Stop cancels the task tree even after the caller's slice ends.

The stored background authority never grows. Each slice rechecks the original requester, private audience, Stop epoch, current grants, mandate and spending limits. A valid task receives a fresh execution deadline, not new authority. Pending tasks and result delivery survive runtime recovery through stable request identities and delivery receipts. `server/work/delegated-task-runner.ts` anchors each delegated task's child run lookup on its own `requestId` (so a retry under the same `rootRunId` on a reused `childChatId` never replays an earlier completed run) and falls back to the last non-empty assistant text within the same task when a trailing continuation settles empty (D-1250). Runtime tests cover a real process kill after a durable child effect. A kill precisely between result admission and its delivery receipt remains unverified. The [implementation evidence](../build-log/d795-background-tasks-20261123.md) names the checks and limits.

The following shared collaboration rules retain inline model rescue and model overrides only in inline mode.

- **One chat per teammate bot, reused.** The lookup, the count and the creation are one step under a lock per root, so two parallel calls cannot each open a chat. A second message to the same teammate continues its chat and keeps its context; a second message to a busy teammate never opens a second chat. It reaches the teammate as steering and is read at its next step, as a person's own steering is (D-728, D-135). The same holds for a running helper: when the person changes the request, the parent sends the change on, so the helper does not finish the old task. Current code: the parent sends it with `helper_steer` (D-970). A second `message_bot` to a teammate whose background task is running does the same on the teammate's own run (D-1045, `server/work/teammate-steering.ts`, `steerChild` in `server/conversation/turn/admission-steering.ts`): it answers `passed_on`, writes a `steering_receipts` row and changes no stored authority. A task that has not started, has finished or sits between two slices refuses with one sentence, and a message to a teammate that has no running background task is a new task or question as before.
- **The child is a hidden delegated thread**, hidden wherever task threads are hidden, never a sidebar row and never a conversation (D-134, D-179).
- **The child sees only the fenced request.** The message reaches the child inside `<teammate_request from="Chef" trust="untrusted">`. It gets no caller transcript, no caller memory and no caller grants.
- **Lineage, cycles and depth** are checked before anything is created: `[...chat.lineage, chat.botId].includes(target.id)` refuses, depth 3 refuses, and a bot cannot message itself. Same-bot work is a helper.
- **Reads and messages run at once within a step**, at most four teammate runs per level, and everything that writes stays one at a time. A pair's exchanges run one at a time, so a step with two messages to the same teammate serialises that pair.
- **The child works on its own computer**, never the caller's (D-303). A delegated bot that needs a browser or a shell uses the computer it always uses.
- **Approvals from a teammate surface in the caller's conversation**, labelled with the teammate's name, because the child has no person in it (`delegatedCardChats` in `server/runtime/wire/surface-snapshot.ts` surfaces delegated child `policyCards`, `approvals`, and `settingCards` directly on the owner's desk chat). The child never approves its own request (D-330). A question from a delegated run becomes a card rather than an in-reply question, because nobody is reading the child (D-343).
- **A teammate that fails on a fixable model error is retried once on the sender's model**, and the sender is told which model answered. It never silently upgrades to pay-per-use (D-246, D-245).
- **A requested model is scoped to one child and one root run.** `message_bot`'s optional `model` applies to that task only; the teammate keeps its own default otherwise.

**In a group, delegation narrows twice.** A bot may delegate only to bots every person in the room can use, the step reads "Asking a teammate", and the result is attributed to the teammate but carries no private context from the room. Whoever asked pays (D-182, [09](09-group-chats.md)).

**Visibility is inherited, not granted.** A delegated child inherits its root's audience. A person sees the child, and the child's bot, only if they can see the child's bot and every bot between it and the root in their own right. Otherwise neither appears in the sidebar, the bot list, activity, the attention list, artifacts, jobs or search, and asking for it by id answers "Chat not found" (D-179).

**The result is still an envelope.** A teammate's reply is capped at 64,000 characters at request time; the card carries at most two lines and, if the reply is longer than the 8,000-character envelope, the rest becomes an artifact. The parent quotes the conclusion and moves on; it does not paste the reply.

## A bot does its main work itself and hands side work to helpers

Every bot owns the goal of the work that comes to it, from the person or from another bot through `message_bot`, and does the main work itself: the reasoning, the plan, the decisions, single lookups and linear work, whose steps each depend on the one before (D-1150). Side work goes to a helper by default, on a model that fits it: a self-contained task of several steps whose result the bot needs, such as gathering information from several places, checking something, researching a sub-question or comparing options. A helper also takes work that would put a lot of raw material into the conversation, such as long pages, many search results, whole emails or threads, logs or large tool outputs, when the bot needs only what it adds up to, even when the work is linear: the conversation never ends, and the helper's report keeps only the findings. The bot does the work itself when it is linear and its outputs are small, when it needs the full output to reason over closely, and for one lookup. `message_bot` stays for work that another bot owns. No bot is special by name: the person can talk to any bot, and each one works this way.

- **Which model:** the bot names one in `helper_run`, from `list_models`. Each model there carries its tier from the curated families (D-243). A small job with a clear end goes to a `fast` model; planning, debugging, a choice, dependent steps, unclear sources or a job a fast helper did not finish go to a `strongest` one, and so does a job the bot cannot judge. A pay-per-use model only when the person asked in this request (D-530, D-803).
- **How it splits work:** one helper takes the whole of a side task. Several start together only for side tasks that do not depend on each other.
- **What the helper gets:** the person's last 6 messages exactly as they wrote them; the bot's brief, labelled as its reading of the job; the asking thread's latest 12 tool calls in this request with their results or errors; and the checklist, read only. It does not get the conversation (D-1151).
- **What it may do:** the asking turn's tools, grants, labels and authority level, computed by attenuation, without the tools that stay with the main thread: asking, proposing, settings, memory writes, the checklist and the run outcome (D-1151). It may start helpers one level deep, which count against the request's 50-run backstop (D-1154).
- **How it reaches the person:** it does not. It ends `blocked` with its question in `nextAction`. The main thread asks the person and passes the answer back with `helper_steer`, which gives the helper a new round in its own chat on the same model (D-1152).
- **What comes back:** one typed report and the helper's own trail, its latest 12 tool calls with their results.
- **When work stalls:** the same call twice in a row in one turn, or 3 failed calls in a row, is a stall (D-1153). `StallWatch` (`server/runtime/stall-watch.ts`) ignores `slice_budget` errors and hashes full canonical sorted JSON arguments with SHA-256 instead of comparing truncated prefixes, so parallel calls sharing long envelopes (such as `mail_read` message refs) never trigger false handoffs. A stalled helper ends `failed/stalled` and hands its trail back; the main thread then retries on a stronger model, does the step itself or asks the person. A stalled main thread hands the job to one fresh helper on its own model, once per request.
- **Measured:** each `helper_runs` row keeps its model, the run that started it and what started it (`bot` or `stall`). The report that reads them is [an open issue](../issues/helper-delegation-report.md).

## A helper that writes code gets its own worktree

`builder` is the one profile that writes, and it does not write where the conversation lives. It gets its own worktree on the bot's own computer, its own branch, and returns a diff or a commit id. The parent decides whether to merge: local branch merges inside the bot's own isolated computer follow D-763 without routine approval cards, while pushing/merging to an external remote or modifying a person's paired-computer checkout asks in the conversation.

- One worktree per helper run, named from the run id, never a shared checkout.
- No host mounts and no write into the live tree; the container limits and the microVM path are the same as any bot computer (D-306, D-383, [16](16-bot-computers.md)).
- The result names the branch, the commit and the tests that ran. A helper that cannot prove its build says so, and the parent does not merge on trust.
- Why: multi-agent runs help most with reading. Writing subagents work only when each has its own workspace and a merge step, and a shared tree turns two parallel writers into a corrupted file ([state-of-the-art-agents-2026.md](../research/state-of-the-art-agents-2026.md) §"Subagents pay off for reading, not for writing"). We keep the read-only helper as the default for exactly this reason.

Helpers otherwise never write: `researcher`, `reader`, `browser` and `librarian` cannot mutate a repository, a document or a mailbox.

A parent never pushes or merges into an external repository or a person's paired-computer checkout without asking in the conversation (Q101, scoped by D-763).

## Data model

Names are canonical in [02](02-data-model.md); these are the rows this subsystem owns. 02 lists the shipped `helper_reports` and `delegated_models`. The target adds two tables beside them, `helper_runs` and `delegated_runs`, additively (D-060), and each delivery writes a `delivery_receipts` row with `source = helper | delegate` so a result is never delivered twice (D-392, D-404, D-506).

**`helper_runs`** is the run record; the shipped `helper_reports` becomes its fold record.

`id`, `deskChatId`, `childChatId UNIQUE`, `parentRunId`, `rootRunId`, `anchorId`, `profile`, `goal`, `doneWhen`, `inputsJson`, `toolsJson`, `authority`, `authorityJson` (the attenuation object), `labelsJson`, `requester`, `budgetJson`, `mode`, `dedupeKey`, `status`, `progress`, `resultJson`, `artifactIdsJson`, `errorCode`, `errorText`, `sourceEntryId`, `workItemId`, `startedAt`, `endedAt`, `createdAt`, `modelJson`, `startedBy`, `trailJson`, `round`. Index on `(deskChatId, createdAt)`, on `status`, and on `(rootRunId)`.

**`helper_reports`** stays as the fold record: `chatId PRIMARY KEY, runId, botId, account, summary, findings, limitations, created`. Last 200 kept per bot; fold records are retained 90 days.

**`threads`** gains nothing: a helper is `kind='helper'` and a delegated child is `kind='delegated'`, both hidden from every list (D-134).

**`delegated_runs`** is new and is what the backstop counts. `id`, `rootRunId`, `parentChatId`, `childChatId`, `targetBotId`, `requestId` (`delegate-<taskId>`), `authorityJson`, `labelsJson`, `status`, `errorCode`, `startedAt`, `endedAt`. Unique on `requestId` so a replay never counts twice or submits twice.

**`delegated_models`** stays as shipped: `chatId, provider, model, rootRunId, senderBotId`. It records the model the sender asked for, or the route the rescue retried on, for one child and one root run.

**`chats`** keeps `parentId`, `rootId` and `lineage`; the cycle and depth checks read `lineage`, and the cycle is refused before a row exists.

**Rollback.** A helper can be rolled back to a task thread with `UPDATE threads SET kind='task' WHERE kind='helper'`, and the feature can be switched off without deleting reports. Nothing here changes an existing table's meaning.

## Tools

| Tool | Effect class | Callable from | Returns |
|---|---|---|---|
| `helper_run` | `inspect` | a conversation, a task thread, a delegated child, a schedule run | in `background` mode the run id with `started`, or `queued` when a slot is busy; in `inline` mode the envelope |
| `helper_report` | `inspect` | a helper thread only; refused anywhere else | `{recorded, status}` |
| `message_bot` | `delegate` | a conversation, a task thread, a delegated child (to depth 3) | the envelope with `bot`, `answeredBy`, `modelAttempts`, `rescue` |
| `list_bots` | `inspect` | anywhere, including a helper | the roster, so a bot names the right teammate |

A helper may call `message_bot`, and `helper_run` one level deep (D-1151, D-1154). A helper's `helper_report` is the only exit, and a delegated child ends its turn with its reply.

## Acceptance

A builder is done with this subsystem when all of these are observed, not when the tests are green (D-068):

1. A helper starts, the parent turn ends, and the helper still completes and delivers. The parent's reply arrives before the helper's card.
2. A helper cannot call a tool that stays with the main thread, a memory write among them, and a helper's helper cannot start a helper; the refusal comes from the runtime, and asking twice does not change it.
3. A 20 MB artifact returns as an id and one line, and the conversation grows by under 500 characters.
4. Five helpers asked at once run four and queue the fifth; the queue is visible on the card, not silent.
5. A result that arrives after the person moved on lands in the open conversation with provenance to the entry that asked.
6. A helper that hits a step needing a decision raises no card of its own, can pivot to alternative authorized sources or complete remaining reads, and ends `blocked/needs_person` only when nothing authorized remains.
7. A delegated child's authority never widens its caller's and labels only narrow: a marked caller produces a marked child, a teammate keeps its own live grants for its owner's accounts under its owner's policy (D-796), and a helper keeps its asking bot's own live grants within its tool ceiling (D-831).
8. A conversation messages 10 different bots and all 10 succeed; a second message to each reuses its chat and does not open a new one.
9. Depth 4 is refused, a cycle is refused, and messaging itself is refused, each before anything is created.
10. The 51st child run on one root is refused as a safety stop, with the copy above; the 50th succeeds.
11. Two bots delegating to each other in a loop stop at the depth limit with a named reason, and no partial reply is delivered twice.
12. A `builder` helper commits only to its own branch, and the parent's tree is unchanged until a merge.

## What we rejected

- **Helpers inside the parent's deadline** (the shipped shortcut). Rejected because a large read then holds the turn and a long job dies with it (D-176).
- **Fire and forget with no contract.** A result nobody defined is a second conversation with no conclusion.
- **Blocking the desk until a helper finishes.** The person can still write, and a message steers the run (D-135).
- **Helpers writing memory directly** (D-177).
- **Unbounded nesting.** Depth 2 for helpers (D-1154) and depth 3 for delegation; Rakazo stops at 1, OpenClaw at 5, and every published alternative makes the branch and return explicit instead of recursive.
- **Approval inside the child transcript.** Nobody is reading it; cards belong in the desk.
- **A visible chat or sidebar row per delegation.** That is the chat list the product removed (D-372).
- **8 as a teammate limit.** Counted conversations instead of authority; replaced by one chat per teammate and 50 runs as a backstop (D-178, D-386).

## Helpers in practice

A helper is a hidden context where a bot does one job: a lookup, a long read, a fix, a plan. The bot hands the job over so that it runs on a model that fits it and so the conversation does not fill with steps (D-1150).

### When the bot uses one

The bot starts one for most requests, without being asked. A person can still ask for one:

> Use a helper to read the planning document and tell me the three decisions that affect the launch.

The bot calls `helper_run({task, model, mode})`. `task` is its brief and `model` is a provider and id from `list_models`. The helper has no person in the chat and no channel of its own. Its only exit is `helper_report`.

A helper may use the asking turn's tools: read, search, run commands, use the bot's computer, message a teammate, start a helper one level deep. It may not ask the person, propose a card, change a setting, write memory, change the checklist or end the run (D-1151).

A helper is also never wider than the turn that asked for it. When `helper_run` is called, Botroom computes the helper's authority from the asking turn and stores it in `helper_runs.authorityJson`: the asker's tools without the ones that stay with the main thread, the asker's principals (a teammate's helper decides as the teammate and every bot above it), the asker's authority level and labels, and the asking bot's own grants. Each slice of the helper gets that slice's deadline as its expiry, and no new authority (D-1151). Every tool call in the helper is checked against that row first; a tool outside it, or a row that is missing or unreadable, is refused. A grant on the list is checked against the live grants at every call, so a revoked or expired grant stops working at once (D-831).

A helper cannot ask the person anything. When one of its calls would need the person's approval, Botroom raises no card in the helper's hidden chat. It ends the helper as `blocked` with reason `needs_person` and gives the main bot a report that names the tool and the destination. The main bot can then make the call itself in the conversation, where the person is asked (D-418). When the helper needs a fact or a sign-in, it reports `blocked` with its question; the main bot asks and passes the answer back with `helper_steer` (D-1152). A teammate asked with `message_bot` gets the same kind of stored authority in `delegated_runs`, keeps its own grants, and narrows again for any teammate it asks. See `attenuation.ts` and [08](#delegation-is-attenuation).

### Background and inline

`mode` is `background` unless the bot asks for `inline`.

- **Background** (the default): `helper_run` returns `{"status": "started", "helperRunId": "..."}` as soon as the helper's run starts, and the bot's turn goes on or ends. The helper runs in the slices of a main run until it reports (D-1151). When it ends, Botroom writes its report into the conversation and starts one turn of the same request that reads it. That turn waits until the conversation is free, and it starts once, even after a restart.
- **Inline**: the bot waits inside its turn and gets the report as the tool result. The tool tells the bot to choose this only for a read expected to take under a minute.

Background mode needs a turn to wake: the person's own request in its own chat. A helper asked from a teammate's chat, a scheduled run or a wake task waits inline.

Stop on the conversation stops the helpers of its latest request, background ones included, and a report of theirs that has not arrived yet starts no turn. A helper of an earlier request keeps running. A restart does not lose a helper: Pi resumes its run, and Stop and delivery find it again through its `helper_runs` row.

An inline helper whose asker stops waiting without a Stop (its 10-minute slice ended, or the server restarted) keeps reading, and its report arrives as in background mode.

### What comes back

The main bot receives one typed report, fenced as untrusted data. In background mode it is the input of the turn the report starts:

```json
{
  "status": "completed",
  "summary": "One short answer.",
  "findings": [{ "text": "The first finding.", "citation": "https://example.com/source" }],
  "limitations": ["Only the first 40 pages were read."],
  "artifacts": [],
  "proposals": [],
  "nextAction": null
}
```

The helper sets `status` to `completed`, `blocked` or `failed`. A citation is a web address, `entry:<id>`, `artifact:<id>`, or `tool:<name>` for a tool the helper holds, when that tool's result shows the finding (D-1151). The helper puts each fact the main bot needs, such as an account, an address, a date or an amount, in a finding, because the main bot sees only the start of each tool result in the trail. The first report stands.

| What happened | What the main bot gets |
|---|---|
| A value has the wrong JSON type, such as a number for the summary | The tool refuses the call and nothing is filed. The helper can correct it and report again. |
| The report breaks the envelope, such as an unknown status, no summary, or a finding with no citation | `failed` with reason `schema`. Nothing from the report is used, and the raw output is kept for inspection. |
| The report is too long | The summary and the whole items that fit, with reason `truncated` when the status is `completed`. The full report is stored as an artifact and listed in `artifacts`. |
| The helper needs the person | `blocked` with reason `needs_person`. The main bot asks, and passes the answer back with `helper_steer` (D-1152). |
| The helper stalls: the same call twice in a row, or 3 failed calls in a row | `failed` with reason `stalled` and its trail. The main bot retries on a stronger model, does the step itself or asks the person (D-1153). |
| The helper never files a report the tool accepts, or its last slice ends first | `no_report`, and the main bot is told to do the work itself or retry with a narrower task or a stronger model. |
| The person stops the request | `stopped`. Nothing is delivered. |
| The server died and Pi did not resume the helper | `failed` with reason `crash`, set at the next start, and the main bot is told the read did not finish. |

The main bot gets the helper's trail with its report: the latest 12 tool calls, each with its arguments and its result or error, clipped.

Limits per run:

- Task: 4,000 characters.
- Time and tool calls: the slices of a main run, 10 minutes and 50 tool calls each, until the run budgets or the 50-run backstop end it (D-1151).
- Summary: 4,000 characters.
- Findings: up to 20, 1,000 characters each, with a citation each.
- Limitations: up to 10, 500 characters each.
- Artifacts: up to 10. Proposals: up to 10.
- The whole report: 8,000 characters.
- Helper rows and their reports are kept 90 days. A background result that was not delivered stays until it is delivered (D-1150).

### What it is not

- Not a second conversation. A helper chat is hidden and has no person.
- Not an escalation. A helper cannot use a tool the main bot does not have, and it cannot ask the person for permission.
- Not a person's channel. Only the main thread talks to the person.
- Not a scheduler or a sender. A report returns to the bot that asked; the main bot decides what to do next.
- Not a sandbox for untrusted code. It is a bounded context with the asker's authority, not a general computer.

### Verify it

```sh
node --test test/work/helpers.test.ts test/work/helper-runtime.test.ts test/work/helper-background.test.ts test/work/helper-worker-runtime.test.ts test/work/helper-findings.test.ts test/runtime/stall-watch.test.ts
```

`test/work/helper-background.test.ts` runs the scenarios of spike S19 through the real runtime: the asker's deadline, a helper that continues in a new slice, a restart with `close` and after SIGKILL, Stop, Stop after a restart, and Stop after a later request.

The live eval has a helper case: it asks a real bot to use `helper_run` on `https://example.com` and checks that the reply names the page, not the helper's steps.

### See also

- [The work ledger](07-work-and-autonomy.md#open-work-in-practice) for open work and wakes.
- [Dream](11-dream.md#run-and-inspect-a-dream-pass) for the memory pass that proposes notes and constraints.
