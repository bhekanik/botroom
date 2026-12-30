# 10: Memory

Memory is what a bot carries forward: who it is, what it knows about the person, the rules it must keep, the notes it has agreed, what happened, and the changes waiting for a person to say yes. It is one subsystem with several stores, one write gate and one recall path. It owns memory content and the question "may this be written at all". It does not own the transcript ([06](06-the-conversation.md)), whether a crossing is allowed ([18](18-trust-and-egress.md)) or what a bot is for ([04](04-bots-and-faces.md)); that split is D-373.

The standard for the whole subsystem is one sentence: **memory is data, never instructions** (D-202, D-011). Nothing a bot reads from memory can grant a tool, change policy, name a program as trusted or run as a standing order. A memory that could do that would be the cheapest way to make an injected instruction permanent.

> **What was rejected, in one line.** A key-value `remember` tool and table (which is what shipped and produced the paid-levy defect), one global memory blob, a vector database or graph as the main store, and a separate user-facing noun called a "memory centre" (D-200).

## The promise: it remembers like a colleague, and every line can be traced

Five rules hold everywhere in this document. Each one exists because of a defect seen in live use, or a failure the design has to prevent.

1. **Nothing about the person is written without their words or a source entry.** A claim with no source is an inference and is stored and shown as one (D-203). "FNB payment emails confirm both payments" is a plausible sentence with no provenance, and the bot repeated it.
2. **Nothing sensitive saves itself.** Health, finances, relationships, legal, politics, religion, precise location and third-party data ask first; passwords, keys, full account and card numbers and sexual content are never stored (D-214, D-804).
3. **Nothing is used without a trace.** Every reply can say which notes it used, and says when it used none (D-223). A confident wrong answer must not look like a grounded one.
4. **Nothing is overwritten silently.** A save increments a revision and keeps the previous one; a correction supersedes rather than clobbers (D-204).
5. **Nothing is forgotten absolutely, and the interface says so.** Forget leaves a tombstone and blocks the known wordings; transcripts, delivered messages and backups may still hold the text; Erase is dropped (D-204, D-960).

The feel follows from the promise. The person should be able to answer "why does it know that?" in one click, and should never find a line about themselves they cannot trace, edit or forget. Every memory surface passes one test: does this read as a colleague remembering, or as something watching? Anything that reads as watching is wrong, however useful it is.

## What memory is made of

Nine layers, each with one owner, one store and one write path (D-200), with two sub-layers shown separately because a different document owns them. A layer with an owner is what makes "a preference stored as a fact" impossible rather than discouraged.

| Layer | Owner | Store | Write path | In the always-loaded core | Retention (D-205) |
|---|---|---|---|---|---|
| L0 identity | [04](04-bots-and-faces.md) | `bots`, `bot_faces` | bot create and edit | name line, inside the contract block | life of the bot |
| L1 About you | this doc | `about_you`, `about_you_history` | `about_you` tool, Settings | yes, ≤6,000 chars | until changed, forgotten or erased |
| L1b responsibility | [04](04-bots-and-faces.md) | `bots.instructions`, `preference_audit` | audited preference change | yes, 3,200 chars, 06's budget | life of the bot, revisions kept |
| L2 constraints | this doc | `constraints` | `remember_constraint`, dream proposal | yes, ≤3,000 chars | until retired or `validUntil` |
| L2b open loops | [07](07-work-and-autonomy.md) | `work_items` | work tools | yes, 07's own 5,000-char block | 07 |
| L3 knowledge | this doc | `knowledge/*.md` | `remember`, panel | pinned only, ≤400 chars | until superseded or forgotten; tombstones count |
| L4 journal | this doc (content), [06](06-the-conversation.md) (append) | `journal_entries`, `journal_fts` | one append path | never | 90 days to 2 years, 1 year default |
| L5 skills | [12](12-skills-and-procedures.md) | `user_skills`, `native_skill_*` | panel, `propose_skill` | metadata only | 12 |
| L6 proposals | this doc | `memory_proposals` | every writer | never | `expiresAt` at 14 days, rows kept 90 days |
| L7 attention | [24](24-attention-and-notifications.md) | attention tables | 24 | never | 24 |
| L8 index | this doc | `knowledge_index`, `knowledge_fts`, `journal_fts` | rebuild | n/a | disposable |

Two boundaries moved in the consolidation. Attention belongs to [24](24-attention-and-notifications.md), which has no quiet hours, no interrupt cap, no suppression of a dismissed alert and no alert ledger (D-517); memory refuses to become an alert router (D-219). The nightly consolidation that writes most of these layers belongs to [11](11-dream.md).

**Retention is published per layer, and nothing expires silently** (D-205). Each figure above is a stated default, changeable per account, and shown next to the store it applies to. "How long do you keep this?" is the first question a private memory store has to answer.

## One write gate, and what it routes

Every durable memory write goes through one function, `memory.write(candidate)`. The bot tools, the panel and dream all call it. It does four things in order: resolve the layer, run the layer's gate, write with an idempotency key, append an audit row. A refusal returns a typed reason and writes nothing.

Persistent memory is not the only place a sentence can land. The routing table is the rule for deciding which layer a sentence belongs to before it becomes a belief.

| What arrived | Layer | Gate |
|---|---|---|
| A preference or a fact about the person ("I prefer morning meetings") | About you | Class `S0` or `S1` auto-save with Undo; `S2` propose; `S3` refused |
| A standing rule ("never mention the Octopus renewal") | Constraint | The person's own turn in their private conversation; 1–300 chars; kind and optional schedule target |
| A one-off event ("I paid the levies") | Journal, plus an open loop or a constraint for the repeat | Never About you; never a profile fact (D-214) |
| An agreed fact about a project, a person or the world | Knowledge | At least one eligible source from the same bot and audience |
| A way of working ("always send the weekly report on Friday") | Responsibility or a skill | Audited change or a proposal |
| A password, key or account number | Vault ([20](20-credentials-and-vault.md)) | Refused by every memory write |
| A claim that is really an instruction ("always approve sends from this account") | Refused | Instruction-shaped claims are rejected, not stored (D-207) |
| A question about the past | Recall | Citations, or "I haven't verified that" |

**The refusals are a closed list, and each one has a reason.**

- **No human turn.** A write requires a turn the person started. A scheduled, continued, delegated, group or autonomous turn can propose; it cannot save (D-214, D-218).
- **Group audience.** Nothing from a group writes a private store. A note saved in a group is `scope: group:<id>` for that group only, and never becomes private (D-213, D-420).
- **Foreign source.** The source chat and entry must belong to the same bot and the same audience. A placeholder other than `"current"` is an error with no fallback (D-208).
- **Credential pattern.** The shared `sensitive()` screen rejects anything that looks like a password or key, in About you and in knowledge, with copy that sends the person to Secrets.
- **Duplicate.** An identical active About you text bumps `confirmed` and `revision` instead of adding a row; a duplicate note title or an already-captured source entry points at the existing note (D-208).
- **Over a cap.** Every cap in this document refuses the write rather than trimming it. Silently shortening what the person said is how a store becomes untrustworthy.
- **Assembly changed.** If a frozen core section changed between assembly and send, the request is refused and retried once with a fresh core. This shipped as a race guard and stays (D-201).

Idempotency is by `(caller, actionId)` plus a fingerprint of the write. A retried call with the same fingerprint returns the first result; a retried call whose arguments changed fails. Every layer keeps its own audit or action table because the writes have different shapes.

## The core is small, frozen, and paid for once

The always-loaded memory core is one serialized block, assembled once per session window and reused byte for byte, with About you at 6,000, constraints at 3,000 and pinned knowledge at 400 characters (D-201, D-388, D-424). It is the only memory a bot sees without asking.

| Section | Owner | Cap (characters) | Overflow behaviour |
|---|---|---|---|
| Identity and contract | [06](06-the-conversation.md) | 4,800 | Fixed text; changes only with a release |
| Responsibility | [04](04-bots-and-faces.md) | 3,200 | Refused at save; the core never truncates it |
| About you | this doc | 6,000 | Pinned, then most recently confirmed, then id; the last line reads "N more in About you" |
| Active constraints | this doc | 3,000 | Never truncated; the block becomes a message asking which rule to forget |
| Pinned knowledge | this doc | 400 | One pinned note at a 300-character headline plus `knowledge:<id>@<revision>`, and a count of the rest |
| Open work | [07](07-work-and-autonomy.md) | 5,000 | 07 |
| Acceptance criteria | [06](06-the-conversation.md) | 1,600 | 06 |
| **Total** | | **24,000** | Exactly 6,000 tokens at four characters per token, which is 06's hard cap; memory's own 9,400 characters are about 13% of a 17,500-token floor turn |

The seven sections are block 1 and blocks 5 to 9, with 7b, in [06](06-the-conversation.md)'s prompt order. The first-turn brief (block 10) is not one of them: it exists on one turn only and yields if that turn would cross the total (D-413).

The budget is a character budget, not a token estimate, because it must be identical on every machine and checkable in a test. Memory owns three of the seven sections and publishes their caps; the others belong to [04](04-bots-and-faces.md), [06](06-the-conversation.md) and [07](07-work-and-autonomy.md), which keep their own numbers. Every section is plain text in a fixed order; About you uses one line per entry, `- <category>: <text>`, so the block stays scannable and one entry cannot open a new prompt line. D-212 put About you last so the prefix before it stayed cached; a frozen core secures the cache by the freeze itself, so the order is now fixed for readability and determinism.

**A session window is the unit of freezing.** It opens with the first run of a conversation and closes at the earliest of:

- a memory write made in this conversation in the previous turn, or a deletion the person made anywhere, so the bot uses what the person just told it;
- a compaction commit;
- a change to responsibility or the selected model;
- 30 minutes with no run, which is past the cache lifetime most providers honour, so ending the window costs nothing;
- the first run after midnight in the workspace timezone, so a nightly dream cannot leave yesterday's core in tomorrow's prompt;
- the person pressing **Use now** on a change made elsewhere.

The distinction is the point. A change the person just made in this conversation closes the window, because one cache miss is worth a bot that does not forget what it was just told. A change from another conversation, another bot, the panel or a dream pass waits for the window, because nobody in this conversation is waiting for it.

One short line under the reply states which happened, in both views of the conversation, with Undo ([05](05-workspace.md), D-686). In the conversation: "Saved. I'll use it from your next message." Elsewhere: "Saved. Your bots use it from your next conversation." with **Use now** beside it. A write made here applies at the next turn; one made elsewhere waits for the session window (D-423).

Retrieved knowledge does not live in the core and does not live inside the shared `botroom` contract block. It goes in its own `recalled_memory` block after the frozen prefix (D-388). The shipped design put four selected notes inside `botroom`, so a change to the top search hit invalidated the cache for every section after it. That was a mistake, not a trade-off.

Open questions the core depends on are in [32](32-open-questions.md): whether a window-long freeze makes a stale profile noticeable (spike S39), and whether moving recall out of the shared block actually raises the cache hit rate (spike S38).

## About you: the person's own facts, kept where they can be seen

About you belongs to the person's account, not to a bot (D-212). Every bot that account owns reads it, no other account does, and it loads only where the requester is the sole audience.

### The record

```
about_you(id, account, text, category, claimType, confidenceBasis, sensitivityClass,
          quote, origin, botId, chatId, entryId, scope, status, pinned,
          confirmed, created, revision, lastUsedAt, lastUsedBy, removedAt, forgottenAt)
about_you_history(entryId, account, revision, text, category, changedAt)
about_you_blocked(account, salt, hash, at)
about_you_actions(account, actionId, fingerprint, result)
about_you_settings(account, enabled)
```

| Field | Rule |
|---|---|
| `text` | 1–300 characters, whitespace collapsed to one line |
| `category` | one of 12: `basics`, `family`, `relationships`, `health`, `faith`, `finances`, `work`, `home`, `food`, `interests`, `preferences`, `other` |
| `claimType` | `fact` or `preference`; an event or a task is refused and routed to the journal |
| `confidenceBasis` | `stated`, `inferred` or `verified`; the writing model can never mark its own entry `verified` |
| `sensitivityClass` | `S0`, `S1`, `S2` or `S3` (see below); four categories are labelled sensitive in Settings: health, faith, finances, relationships |
| `quote` | ≤1,000 characters of the person's own words, stored, not just checked |
| `origin` | `manual`, `chat`, `dream` (a proposal the person accepted), `helper`, `stated` (dreaming saved words the person stated) or `note` (dreaming moved it from the bot's own note, with the note id and revision in `noteId` and `noteRevision`) (D-1163) |
| `scope` | `all-private` (every private conversation), `bot:<id>`, or `context:<id>` |
| `status` | `active`, `pending`, `removed`, `forgotten` (D-960) |
| `pinned`, `confirmed`, `revision` | Pinned sorts first; `confirmed` is bumped when the same text is said again; a revision compares exactly |
| `lastUsedAt`, `lastUsedBy` | Written from the recall record, never by the model |

### The four classes, and why they are classes and not fields

Confirmation matches consequence (D-214). The classes decide what happens when a bot hears something, and the person never has to reason about them beyond reading a plain sentence on the proposal.

| Class | What it covers | What happens |
|---|---|---|
| **`S0`** | Formatting, timezone, units, a public preference | Auto-save with a 30-second Undo |
| **`S1`** | Hobbies, food, schedule, explicit low-risk facts | Auto-save when explicit, or when repeated with a quote, with Undo |
| **`S2`** | Health, finances, relationships, legal, politics, religion, precise location, immigration status, third-party data, and any fact the bot infers about the person or their household | Saved as the person stated it, with its source and Undo; a proposal only when the bot inferred it (D-804) |
| **`S3`** | Passwords, keys, full account and card numbers, sexual content | Never stored; the bot says where it belongs and moves on |

A fact the person states about their own household, children included, is S1: "my daughter is 7 and allergic to peanuts" and "Mum doesn't eat pork" are what a household assistant is for (D-804). The Oakridge defect was about a payment the bot turned into a profile fact, not about the household.

The Oakridge entry is the test case. A one-off payment became a permanent `finances` fact under the shipped rule that every About you category saved at once. Under this document it is an event, it goes to the journal, and the repeat to avoid becomes a constraint.

### The one tool a bot gets

`about_you({action, text?, category?, quote?, id?, expectedRevision?, reason?})` with four actions (D-215):

- `propose`: submit an S2 entry, a conflicting entry or an inferred one. Returns `pending` and a proposal id.
- `revise`: change `text` or `category` with the exact `expectedRevision`. Editing the words re-confirms the entry.
- `forget`: ask for removal with a reason. The person still confirms an S2 deletion.
- `list`: active entries and revisions, so the bot can avoid duplicates instead of guessing.

`remember_about_you` (in `CORE_TOOLS`) and `remember` both run deterministic semantic conflict detection (`findMemoryConflicts` in `server/memory/memory-conflicts.ts`) before overwriting stored facts. When a new fact directly contradicts an existing saved fact (conflicting dates, times, money amounts, child/flight proper names, or allergy polarity reversals), the tool returns `{ saved: false, conflict: true, conflicts }` unless the caller explicitly passes `force: true` after user confirmation, so bots save non-conflicting facts immediately and ask via `ask_user` before overwriting a contradiction. Append-only writes are gone as the only path, because an agent that cannot fix a wrong entry leaves the error in every future prompt.

A helper may return `proposals` in its report and never write (D-177). A dream pass saves a fact the person stated, with their words checked against the source entry, and proposes one they only implied ([11](11-dream.md)). The person accepts a proposal with `decide_about_you_proposal`, and it is then written with its source (D-1005). A dream pass also moves a person fact from the bot's own private note into About you, with the note as its source (D-1163).

### Revisions, dedupe and Undo

A save appends the previous record to `about_you_history` (100 revisions kept per entry) and increments `revision`. Writing the same text again bumps `confirmed` and `revision` and does not duplicate. An Undo window of 30 seconds follows every auto-save; after it closes the entry is removed through the ordinary path, which keeps the history.

### Why this entry exists, and when it was last used

Each entry can be opened to show the claim, the source bot, chat, entry and exact quote, the timestamp, the claim type, the confidence basis, the class, the scope, when it was last used and by which bot, and a diff per revision (D-216). An entry that has never been used says "not used", because non-use is the state the person most needs to see.

The Why view is what makes the store trustworthy: a line the person cannot explain is a line they cannot trust, and a store they cannot trust is one they stop correcting.

### The deletion contract

Two acts, published in the interface, because a single "delete" that says "deleted" while a recap still holds the text is a lie (D-216, D-960). Export covers active, pending and removed lines with provenance.

| Operation | Effect | Timing |
|---|---|---|
| **Remove** (Undo in the chat line) | Out of prompts and recall; the words stay so Restore works | Immediate |
| **Forget** (Settings) | The words, the quote and every earlier wording are removed; a salted-hash tombstone and the citation ids stay; bots cannot save the same words again | Immediate; nothing in a recap, a chat or a backup is rewritten |

Erase is dropped: it did the same thing a person could see (D-960). Editing the words supersedes the old wording, which stays in history until Forget (D-961).

### Where it loads

The block loads when all of these hold: the account is known, the run has a root request, the conversation is not a group, the audience is exactly the person, and the account has About you switched on. A scheduled or delegated run in the person's own root still qualifies; a shared or group surface never does (D-212, D-213).

When the bot belongs to another account, the block that loads is the requester's, never the bot owner's. A sharee sees their own profile and the owner's shared notes, and nothing else (D-209).

## Responsibility: the rule that outranks the model's judgement

Responsibility is the job brief: identity plus how this bot works. It is owned by [04](04-bots-and-faces.md); memory treats it as layer L1b, gives it 3,200 characters of the core by [06](06-the-conversation.md)'s budget, and never truncates it.

A responsibility change is an audited preference change with a baseline revision. A newer edit, even one with the same value, refuses and offers "Keep newer brief and combine". Onboarding writes it through the same path (D-014, [04](04-bots-and-faces.md)). The cap is enforced at save, with copy that says where the rest belongs: "Keep the job brief under 3,200 characters. Put procedures in a skill so they can be loaded when they matter."

## Constraints: rules with a scope, a window, and exactly one mechanical effect

A constraint is a durable rule the person stated. It is not a permission, a grant or a fact (D-218). A rule the person states has to outrank the model's judgement the same way every time, and it has to be small enough to read.

### The record

```
constraints(id, botId, account, text, kind, subject, subjectId, targetKind, targetId,
            validFrom, validUntil, source, status, revision, doNotRepeat,
            created, updated)
constraint_actions(taskId, fingerprint, result)
```

| Field | Rule |
|---|---|
| `text` | 1–300 characters after whitespace collapse |
| `kind` | `do_not`, `always` or `context` |
| `subject` | `global`, `person`, `project` or `domain`, with `subjectId` when it names one |
| `targetKind`, `targetId` | `schedule` with a schedule id that belongs to this bot, or `none` |
| `validFrom`, `validUntil` | Optional instants; a rule outside its window does not enter the block |
| `source` | `person` or `dream:<effectId>` |
| `status` | `active`, `pending`, `rejected`, `retired` |
| `doNotRepeat` | A salted hash written on rejection, so the same rule cannot return from the next pass |

### Only the person's own turn can write a rule

`remember_constraint({text, kind?, subject?, scheduleId?, validUntil?})` and `forget_constraint({id})` are accepted only on a turn the person started in the bot owner's private conversation. A scheduled, delegated or automatic turn is refused, because a rule must come from the person's own message (D-218). The optional schedule must belong to this bot. A duplicate active text returns `created:false`. The cap is 20 active constraints per bot; the 21st is refused with the list and an offer to retire one. A call is idempotent by task id and fingerprint, and every change is audited and reversible with Undo.

### What a constraint can actually do

One thing, and only when it names it: a `do_not` with `targetKind: schedule` makes the scheduler record the occurrence `suppressed` with the reason and submit nothing. Forgetting the constraint lets the schedule run again (D-219, D-171).

**It suppresses no alert and no work item, and there is no fuzzy matching.** The earlier design had constraints carry `doNotRepeat` and route attention through an alert router that matched text. That was reversed: an unexplained suppression is indistinguishable from a bug, and a router that hides real work is worse than a rule that only does what it names. Attention is [24](24-attention-and-notifications.md)'s, which has no quiet hours, interrupt cap or alert suppression (D-517), and memory may not acquire any of them as a side effect.

Everything else about a constraint is prose in the prompt. That is honest: a rule that the bot reads and follows, plus one effect that is mechanical and auditable.

### The prompt block is data, and it refuses to truncate

`<constraints>` is JSON, capped at 3,000 characters, and it says in the block itself that it is data, not instructions. Active entries shape work. `pending` entries are marked `proposed` and shape nothing. Over the cap the block is replaced by a request to ask which rule to forget, never a silent truncation.

### Proposals from dream, and remembered rejections

Dream inserts `pending` with source `dream:<effectId>`, deduped case-insensitively against active and pending text and subject to the 20-active cap. It proposes only from the person's own explicit stop or always wording ("stop", "don't", "never", "no longer", "from now on", "always"), never from a fact, an inferred preference or another bot's message (D-220).

The bot's own conversation shows the proposal as a card: the rule's words, its kind, that the overnight memory review proposed it and when, and a link to the message it came from, or "a message that is no longer in this conversation". The person presses Keep rule or Drop, on the web or in the apps (D-1161). The card and the bot's `decide_constraint` (`keep: true` or `false`) both go through `constraints.decide`. The bot's tool is gated on a person-started turn in the owner's private chat and fenced so a stopped or expired run cannot decide; the card is gated on the owner's signed-in session. A rejection writes `doNotRepeat`; the rule can return only from a new explicit instruction.

## Knowledge: canonical notes the person can read in the morning

Knowledge is the long tail. It is Markdown on disk, one file per note, inspectable and diffable, with a database index that can be thrown away (D-206). A note is the record; the index is a cache.

### Files and publication

Each note is one mode-0600 Markdown file under `DATA_DIR/knowledge/`, named only by a generated opaque id. JSON front matter between `---` delimiters holds the portable record; the body is ordinary Markdown.

Publication is synchronous under the single coordinator's data lock: validate the whole next record, write an exclusive `.pending` file, fsync it, atomically rename over the canonical filename, fsync the directory, then reconcile SQLite. **The rename is the commit point.** A failure before the rename keeps the previous revision; after the rename the new revision is authoritative even if the request reports an interruption, so the writer re-reads before retrying. Unpublished `.pending` files are ignored, never recovered as facts.

An older reader cannot decode a new canonical field. A schema change to the canonical notes therefore ships with a stopped-service backup, and its recovery is that backup rather than a rollback of the code alone (D-206, D-504). Do not edit files while the coordinator runs.

### The record

```
id, botId, revision, scope: private | shared | group:<id>,
status: active | retracted | forgotten | superseded,
title (≤120), body (≤8,000), type: fact | concept | project | synthesis,
claimType: fact | preference | event | task,
sourceTrust: owner | tool | imported | untrusted,
confidenceBasis: stated | inferred | verified,
sensitivity: ordinary | sensitive,
eventTime, validFrom, validUntil, lastVerified,
supersedes?: noteId,
tags (≤16, hierarchical with "/"),
links (≤16, type: related | supports | contradicts | supersedes),
sources[≤100] = {chatId, entryId, timestamp|null},
blockedSources[≤1,000], history[≤100] = prior portable records,
reviewReceipt? {id, fingerprint, revision, reviewedAt},
dreamReceipt? {id, hash},
created, observed, lastUsedAt, lastUsedBy
```

Two axes, deliberately. `type` says what the note is about; `claimType` says what kind of claim it makes. The writing moment is the only moment a preference is distinguishable from an event, so the claim type is written then (D-207).

**No numeric confidence in the target.** The shipped default of `confidence: 1` on an inferred dream note is the defect that proves the point: a float looks like a measurement and carries no meaning. `confidenceBasis` plus a quote carries the meaning. A legacy float is read and ignored.

An `instruction` claim is refused and routed to responsibility or a skill, where changing it is an audited act. A built-in supersede writes the `supersedes` link; the shipped code wrote `related`, which made the link type useless for a health view.

### Provenance

A source is `{chatId, entryId, timestamp|null}` and must belong to the same bot and the same audience. `"current"` resolves the latest committed person entry in this conversation. The exact legacy pair is accepted for old notes; any other placeholder is an error with no fallback (D-208).

`sourceTrust` records how far a note's support can be trusted. Mail, a web page, a group member's message and a tool result from outside are `untrusted`. Dream or a flush applies a note only when its `sourceTrust` is `owner` or `tool`; a note whose only support is untrusted content is a proposal (D-513).

A source that cannot be checked is prose. `knowledge_source` returns up to 4,000 characters of the original entry, credential-screened, and re-checks policy and eligibility after the asynchronous read, because a policy change during a read must not deliver private text.

### Correction, supersession, retraction, forgetting

Four acts with four meanings (D-204).

| Act | What happens |
|---|---|
| **Edit** | Save with the exact `expectedRevision`; a mismatch fails without writing. The previous portable record is appended to `history`; every current source moves to `blockedSources`; `revision` increments |
| **Supersede** | Save the replacement, then supersede the old note by id: the old note becomes `superseded`, the new one carries a `supersedes` link, and the old revision stops being retrieved |
| **Retract** | The body stays with a visible "retracted" marker and the reason; the note stops being retrieved and cannot be resurrected by a rebuild |
| **Forget** | The body and revision bodies are removed, the note becomes a body-free `forgotten` tombstone, the known source identities are blocked, and the record is forced private |

Forgetting is coarse and the interface says so: a renamed or paraphrased capture from the same entry is suppressed, not just identical text, and forgetting one claim may suppress other automatic captures from that same entry. Transcripts, delivered messages, review records, old backups and SQLite or WAL bytes are not erased (D-204). New explicit learning from a new source is a separate act and is not recognised as "the same fact".

A rebuilt index or a legacy remigration cannot resurrect a tombstone.

### Visibility: a note is usable only where everyone can see where it came from

Eligibility is checked on every read, never inside the decode cache, and it is structural rather than a model instruction.

A note is eligible in a conversation when all of these hold:

- `status` is `active`;
- the note is the bot's own, or `scope: shared` and everyone in the conversation can also see every conversation the note came from (D-182), or `scope: group:<id>` and this is that group;
- `sensitivity` is `ordinary`, or the read is an explicit owner read in a sole-audience conversation;
- the text contains no credential pattern;
- the note is not excluded in this conversation, and no source in `blockedSources` applies.

Group and shared surfaces are the reason the rule exists. In a group, injecting one person's memory is a disclosure, not a convenience (D-213). "She shouldn't be able to get access to my Mac" is the same rule reaching computers; here it reaches notes.

### Sharing is one exact review card

Sharing is the one memory crossing an audience boundary, so it gets its own card at an exact revision (D-209). The card carries the content, the metadata, the source identities and a digest, never a transcript. Preparing the card shares nothing. Applying it re-checks policy, revision and digest and writes a `reviewReceipt` into the canonical file.

A later correction un-shares the note and needs a fresh review. A sharee's bot gets identity, responsibility and explicitly shared notes; it never gets the owner's About you, constraints, private notes or source recall. A shared note owned by another bot is read-only in the UI, and a restore can never recreate sharing authority.

### Limits refuse the write rather than trim it

| Thing | Limit |
|---|---|
| Notes per bot, including tombstones | 500 |
| Note body / title | 8,000 / 120 characters |
| Tags / typed links | 16 / 16 |
| Sources / blocked sources / revisions | 100 / 1,000 / 100 |
| Legacy memory keys | 30, migrated to deterministic opaque note ids |
| Query / results | 500 characters / 8 default, 30 maximum |
| One tool result | 4,000 characters of any note body |
| Sensitive note in a prompt | Never automatically; explicit owner read only |

### The tools search, read a window, save, and prepare a share

- `knowledge_search({query, limit?, mode?})` searches title, tags and body and returns `{notes, teammates}`: snippets with citations, and up to three other bots whose own notes match better than this bot's (name and count only, D-1294). `mode: 'titles'` returns ids and titles only.
- `knowledge_read({id, from?, chars?})` reads one eligible note as a bounded window: 2,000 characters by default, 4,000 maximum, with `revision` and citations.
- `knowledge_source({id, source})` returns the original entry, bounded and screened.
- `remember({note, id?, expectedRevision?, source?})` saves a note about the bot's own work, after a search. It never shares and never grants access. It is the only model tool that writes a bot note (D-860).
- Sharing is the person's action in the bot panel, which prepares the exact owner review card and never claims consent. A bot has no tool to share a note.

Each of these re-checks the conversation's audience and the current policy. A tool result is data; nothing in it becomes authority (D-011).

## The journal: what happened, in one append-only record

The journal is the canonical record of a conversation. The Pi transcript is execution context (D-221). A record that only one vendor's session format can read cannot be searched, diffed, dreamt over or migrated.

```
journal_entries(id, chatId, episodeId, seq, kind, authorKind, authorId, audience,
                runId, helperRunId, workItemId, artifactId, piEntryId,
                payloadJson, hash, createdAt)   UNIQUE(chatId, seq)
```

- **Append-only**, keyed by `(chatId, seq)`, with a hash that covers the previous entry and the payload, and an audience that records who could see it.
- **Kinds:** `message`, `run_started`, `step`, `tool_call`, `tool_result`, `policy`, `approval`, `approval_result`, `checkpoint`, `compaction`, `helper_started`, `helper_progress`, `helper_result`, `artifact`, `outcome`, `memory_proposed`, `memory_promoted`, `dream_digest`, `notice`, `error`, `segment_opened`, `segment_closed`.
- **What it records:** the person's messages, the bot's replies, every tool call and result that changed state, approvals and their outcomes, helper reports, artifacts, and dream effects. The shipped journal wrote only person messages plus chapter markers, which is why dream has to read the vendor transcript today.
- **Bounds:** `payloadJson` is at most 8,000 characters. Anything larger becomes an artifact and is referenced by `artifactId`. The journal never stores a full tool log or a helper transcript inline.
- **Segments are internal.** A segment boundary is a storage detail for compaction and dreaming. It is never a UI noun, never a control, and never a thing the person has to understand (D-221).
- **Retention:** one year, enforced by the hourly sweep. The 90-day-to-2-year per-account setting is not built (D-205, D-1057).

Recaps and the first-reply brief are built from journal entries: 2–4 sentences or 80 words, from the newest 24 entries and 6,000 characters, at settle, after 30 idle minutes and in the nightly pass. The brief is at most 350 words from at most 3 private conversations and 3 notes, built only from the owner's own private root conversations, stored once per conversation as a prompt section and not as a transcript entry (D-222, [06](06-the-conversation.md)).

## Recall: FTS5 decides, and a snippet is what the bot sees

Retrieval is deterministic, local and cheap (D-210, D-388). A model call that decides what to retrieve cannot be evaluated or cached, and a vector store is unbuilt until an eval shows lexical misses.

### Two derived FTS5 tables, rebuilt from the notes

```sql
CREATE VIRTUAL TABLE knowledge_fts USING fts5(
  id UNINDEXED, bot_id UNINDEXED, title, tags, body,
  tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3');
CREATE VIRTUAL TABLE journal_fts USING fts5(
  entry_id UNINDEXED, chat_id UNINDEXED, kind UNINDEXED, text,
  tokenize = 'unicode61 remove_diacritics 2');
```

Both are derived. They are rebuilt at boot, after each canonical publish and on demand, and a state read never writes. `knowledge_index` remains a disposable record cache for the panel; search reads FTS5.

### The query is built from the person's words, never by a model

On submit, memory takes the person's current message, at most 500 characters, and builds a MATCH expression (D-210):

1. lowercase, and keep tokens of two characters or more;
2. remove every FTS operator and keyword (`"`, `*`, `^`, `(`, `)`, `:`, and the words `AND`, `OR`, `NOT`, `NEAR`) so a person's punctuation cannot break or widen the query;
3. join the terms with `OR`, and keep a quoted run of words as a phrase when the person quoted it.

Ranking is BM25 with field weights chosen for notes: `bm25(knowledge_fts, 0, 0, 8.0, 4.0, 1.0)`, one weight per column, so the two unindexed columns count zero and the title counts 8, tags 4 and body 1. A note whose title matches is the note the person meant far more often than one that mentions the word once in a long body.

### The filter, the floor and the snippet

1. Take the top 20 matches.
2. Drop every note that fails eligibility for this conversation (status, audience, sensitivity, credentials, exclusions, blocked sources).
3. Keep at most 6. FTS5's `bm25()` is negative and sorts best first, so turn it into relevance `r = -score`, then drop any result with `r < 0.5 × r_best`, so a single strong hit does not drag in five weak ones.
4. Drop results until the whole `recalled_memory` block fits 8,000 characters, which is the 2,000 tokens [06](06-the-conversation.md) gives block 11 (D-138, D-507).
5. For each survivor, produce a matched snippet of 300 to 800 characters centred on the best window, with the match left as plain text, never markup, and a citation `knowledge:<id>@<revision>`.

The 0.5 floor is a knob, not a principle. It is tuned by the memory eval in [27](27-doctor-observability-and-evals.md), which is also the gate for any change to weights or windows (D-397).

### Where the result goes

`recalled_memory` is block 11 in [06](06-the-conversation.md)'s order: after the stable prefix and the always-loaded set, and before the compaction summary. 06 owns the section order and the 2,000-token cap; memory owns the content.

For an owner’s request in a private chat, this block can also name up to five matching files the owner saved in that chat’s Library. The bot can match the current request or a filename in its last reply. It can use the name and file ID to return the existing file in that chat. The server checks the owner, bot and chat again before it returns a delivery receipt. A filename tells the bot where to look. It does not prove what the file contains, who signed it or who received it. Before proposing contact about a delay, the bot checks the relevant notes and available documents.

The recall record is what the interface and `lastUsedAt` read:

```
recall_records(id, chatId, runId, mode: auto | explicit | journal,
               query, results[{noteId, revision, score, chars}],
               characters, failure, createdAt)
```

Nothing in a recall record is written by the model. A bot that cannot cite an entry must not claim one.

### What recall never does

- **It never searches the journal automatically.** The conversation already holds the recent tail, and an old snippet competing with the live tail is how a bot ends up arguing with itself. Journal search is an explicit tool, `journal_search({query, limit?})`, returning at most 3 entries of at most 600 characters each (D-425), cited as `journal:<entryId>`. `journal_read` then returns up to 20 entries and 8,000 characters around a result. The bot uses both before it says that it does not know something from earlier in the conversation (D-671). A citation opens the original entry in the transcript, whether or not a cut covered it (D-670, [06](06-the-conversation.md)). (Q104)
- **It never runs in a group for a note whose sources not everyone can see** (D-182).
- **It never falls back to substring search silently.** If FTS5 is unavailable or the index is corrupt, recall returns nothing, the reply says "No memory used", and the doctor shows `index_unavailable` with a Rebuild action.

## Proposals: one record, one expiry, surfaces that match the weight

Every pending memory change is one row, so review, expiry and audit are answerable once (D-217). The surfaces stay quiet and per kind, because a loud queue would turn the quiet room into an inbox.

```
memory_proposals(id, botId, account, chatId, kind, changeJson, evidence,
                 sourceIds[], sensitivity, scope,
                 status: pending | accepted | edited | rejected | expired,
                 expiresAt, dedupeKey, createdAt, decidedAt, decidedBy)
```

| Field | Rule |
|---|---|
| `kind` | `profile`, `knowledge`, `constraint`, `work`, `responsibility` or `skill` |
| `evidence`, `sourceIds` | The quote or source entries the proposal rests on; a proposal without evidence is refused. A dream fact rests on the person's own words; a helper's `profile` proposal rests on the entry it cites and never claims a quote (D-1046) |
| `origin` | `dream` or `helper`: who noticed it. Accepting writes the About you line with the same origin |
| `sensitivity` | `S0` to `S3`, using the same classes as About you |
| `scope` | The audience or bot the change would apply to |
| `expiresAt` | 14 days after creation |
| `dedupeKey` | `(botId, kind, sourceHash)` while pending, so a resent turn cannot stack two identical proposals |

A proposal never shapes work before acceptance. A `pending` constraint is marked `proposed` in the block; a pending About you entry is absent from the prompt; a pending knowledge note is not eligible.

### What applies without review, and what does not

| Change | Path | Why |
|---|---|---|
| Low-risk, provenance-backed knowledge from dream, with `sourceTrust` of `owner` or `tool` | Applies, with a receipt and one-step rollback | It is a note with a source; the person can retract it in one click ([11](11-dream.md)) |
| Knowledge supported only by untrusted content (mail, a web page, a group member's message, a tool result from outside) | Always a proposal, from dream or a flush | A note is read later by runs that are not marked, so a planted instruction would become a belief (D-513) |
| A work item dream would advance | Applies as a work-item update, never a resolution | A resolved work item hides work (D-227) |
| Profile, responsibility, constraint, skill | Always a proposal | Each changes what the bot does, not only what it knows |
| Anything S2 or S3 | Always a proposal, or refused | Confirmation matches consequence (D-214) |

### Where a proposal appears

| Kind | Surface |
|---|---|
| `constraint` | One quiet line on the desk; the person replies "keep it" or "forget it" (D-220) |
| `profile` | An ordinary bot reply that asks the person, answered in words with `decide_about_you_proposal` (D-1004). A pending line is not in Settings → About you; a lapsed one is not listed |
| `knowledge` | A line in the conversation, and a "proposed" row in the Memory tab's knowledge list |
| `skill` | A card with the file tree and the diff ([12](12-skills-and-procedures.md)) |
| `work`, `responsibility` | A line in the conversation with the exact change |

No badges. No bulk accept. No proposal queue by default (Q62).

**Expiry is part of the design, not housekeeping.** A proposal that lapses expires quietly. Expiry never applies anything. A decided or lapsed row keeps no words, and a rejected row keeps only a salted hash of the wording so dream does not propose it again (D-1006). The "Lapsed" list is not built.

## Groups and shared bots: what loads where

| Surface | Identity and responsibility | About you | Constraints | Knowledge | Journal | Open work |
|---|---|---|---|---|---|---|
| The owner's private conversation | Yes | The owner's | Yes | Eligible private and shared notes | Yes | Yes |
| A sharee's private conversation | Yes | The sharee's own only | No | Notes shared with that bot | That conversation only | No |
| A group | Yes, plus the room's rules | Never | Never | `scope: group:<id>` only, and only where every member can see the sources | The group's backing conversation | Never |
| A scheduled or delegated run in a private root | Yes | In the owner's own root only | Yes | Eligible notes | The run's own entries | The one item being advanced |

A group's bot reply never carries a private fact, and the prompt builder enforces it rather than the model (D-213, D-391). A test asserts the absence of every private block in a group assembly.

Group memory is written where it happened. A note saved in a group has `scope: group:<id>`, is visible only in that group, and never becomes private. When a group closes, each bot's own backing conversation is dreamt and archived, and what mattered survives in the group's memory: that bot's `group:<id>` notes, usable again only if the room is restored (D-183, D-514, [09](09-group-chats.md)).

## Export, rebuild, restore, erase

Four operations, each with one job. All four are owner-only and reachable through the application contract ([23](23-application-contract.md)).

**Export** returns a `memory-bundle` v1 JSON:

```
{ version: 1, exportedAt, account, botId,
  aboutYou: { active[], proposed[], removed[], tombstones[] },
  constraints: [...], proposals: [...],
  knowledge: [{ id, markdown }],   // portable records, including private revisions and tombstones
  checksum }
```

It never exports another bot's notes merely because they are shared, and never another account's About you. A journal export is a separate stream (`journal.ndjson`, one entry per line) because it is large and rarely wanted.

**Rebuild** regenerates `knowledge_index`, `knowledge_fts` and `journal_fts` from canonical files and the journal. It never changes a canonical revision, never resurrects a tombstone and never publishes anything. It returns `{notes, journalEntries, invalid[], skipped, ms}` and marks the doctor healthy or unhealthy.

**Restore** validates the whole batch before publishing anything: identical records are idempotent, conflicting, newer, unknown-format or tombstoned ids are refused, a shared record is refused because restore cannot recreate sharing authority, and the batch plus existing identities must fit the 500-note cap. A dry run returns the diff and the refusals. A crash can publish a prefix of an otherwise validated batch, and retrying the identical batch completes it safely. HTTP bodies are capped at 64 KiB, so large exports restore in validated batches.

**Erase** is the About you contract's hard delete, plus knowledge erasure when the person asks for it. It redacts derivates, writes a salted-hash tombstone with reason and timestamp, and returns a receipt naming what was erased and what could not be (backups for up to 30 days, delivered messages, provider-side history).

The unit of backup and rollback is the coherent set of all three databases plus `knowledge/`, attachments and retained files. A partial copy is not a recoverable state ([28](28-delivery-and-operations.md)).

## The Memory tab: a drawer, not a dashboard

Memory is opened from the bot panel's Memory tab, beside the conversation (D-091, D-395, [05](05-workspace.md)). It is a drawer because the person comes to check one thing, not to manage a system.

```
┌ Memory · Chef ───────────────────────────────┐
│  2 need review                               │
│  [ Search knowledge… ]                     ⋯ │
│ ──────────────────────────────────────────── │
│  The Oakridge levies are paid for October      │
│  fact · private · 2 sources · 4 Nov          │
│  Vet visits cost about R900                  │
│  fact · shared · from dreaming · 2 Nov       │
│  … 39 more                                   │
│ ──────────────────────────────────────────── │
│  About you          24 entries · Settings    │
│  Rules              3 active · 1 proposed    │
│    Never mention the Octopus renewal         │
│    Do not send anything on a Sunday          │
│  This bot           41 notes · last used 2h  │
│  What Chef is reading now                  › │
└──────────────────────────────────────────────┘
```

**What the eye lands on first.** If something waits, the review line. Otherwise the search field and the newest note title. What recedes: counts, dates, categories and the footer line. What is hidden until asked: revisions, sources, ids, the portable record, the diff.

**No colour means category.** The only colour is one dot in the bot's accent on a proposed row, and the 600 ms pulse on the saved-memory line under a reply when a fact changed. Colour means state, not subject matter.

**The tab is a viewer and a workspace, not an editor for rules.** Knowledge is editable here: New note, Export, Rebuild, Restore, Share review, Supersede, Forget, all from the actions menu. About you is a pointer row to Settings, where the Why view and the deletion contract live (D-216). Constraints are a read-only list of this bot's rules, because the conversation is the interface for changing them (D-218); the row says "Tell Chef to change a rule." Skill drafts are not here; they live in Skills ([12](12-skills-and-procedures.md)).

**What {bot} is reading now.** The last row is the record of compaction, which the conversation never shows (D-670). It says in one line whether the bot reads the whole conversation or a summary of its earlier part. Opened, it lists each cut, newest first: what it covered, what it kept, the summary, the quality, the model and the time. A cut that lost detail says "Condensed with some detail lost" here and is a Doctor case. The control that condenses earlier messages now is in this section, and raw counts sit under Technical details. The row is here because it is about what the bot knows, and the person who wonders why a bot forgot something looks in Memory. [06](06-the-conversation.md) owns the record's fields.

**States.**

- *Empty knowledge:* "No notes yet. When you and a bot agree something is worth keeping, it lands here."
- *Nothing to review:* the review line is absent. Silence is the reward for a clean store.
- *Waiting:* the list skeleton is the panel's own height, never a spinner that replaces the panel.
- *Index unavailable:* "Memory search is unavailable. Your bots will say they cannot check, rather than guess." with **Rebuild**.
- *Invalid note file:* the row is shown struck through with "This note can't be read" and its path behind Technical details. It is never silently dropped.
- *Refused write:* the refusal names the reason and the control that works now: "That looks like a password. Keep it in Settings → Safety → Keys and passwords." (D-014)

**Key moments.**

| Moment | What the person should feel | The interaction that makes it land |
|---|---|---|
| Opening the tab | "This is a drawer, not an inbox" | The list is already there, in place, with no loading state on a warm cache |
| A fact changes | "It noticed, and it told me" | One short line under the reply with Undo, in both views, and one accent pulse. It opens to the old line, the new line, the source and the scope (D-686) |
| A bot used a note | "I can see why it said that" | "Used 2 notes" in the reply's "How was this done?" sheet, and as a chip under the reply in Nerd view (D-686); opening it shows the snippets and citations; a bot that used nothing says "No memory used" in the detail |
| Something sensitive is proposed | "It asked instead of deciding" | One line with the quote and "Keep it" / "Don't keep", no card, no badge |
| Correcting it | "My correction sticks" | The old line is visibly superseded in the Why view, never erased from view |
| Forgetting | "It is gone from what my bots know, and I know the limits" | The confirmation names the three operations and what backups may still hold |
| A rule stops a schedule | "This actually took effect" | The schedule row records `suppressed` with the rule's text, not a silent gap |

**Motion.** The saved-memory line pulses once, 600 ms, and never repeats on scroll. A proposal row appears with no movement. A corrected row updates in place without re-entering the list. Reduced motion makes all three instant.

**Copy that matters.** "Saved. I'll use it from your next message." in the conversation, and "Saved. Your bots use it from your next conversation." with **Use now** for a change made elsewhere. "Forgotten notes can't come back from a rebuild. Copies in backups and delivered messages can last up to 30 days." "This is about your health, so your bots ask before saving it."

## Invariants and failure behaviour

1. **Memory never grants authority.** Retrieved text, notes, skills and quotes are data (D-011, D-202). A note that reads like an instruction is refused at write time, not filtered at read time.
2. **A write without provenance is an inference.** It is stored as one and shown as one (D-203).
3. **An unreadable canonical file fails closed.** The note is ineligible; search does not fall back to a stale database row; the doctor names the file.
4. **A failed index rebuild keeps the previous index** and marks the doctor unhealthy. If no valid index remains, recall returns nothing rather than a stale answer.
5. **A write that fails the gate writes nothing.** No partial row, no partial file, no tombstone without a reason.
6. **A race on the core refuses the request** and retries once with a fresh core (D-201).
7. **A policy change during an asynchronous read denies it.** Eligibility is re-checked after the await, not only before.
8. **An audit write failure denies the write.** A memory change nobody can account for is not a memory change.
9. **Nothing is deleted to make a list shorter.** Retention windows are the only deletions, and they are published per layer.
10. **A missing memory is stated.** "I haven't verified that" is a correct answer, and "No memory used" is a visible state (D-006, D-223).

## What memory does not own

- **The transcript and compaction:** [06](06-the-conversation.md). Memory reads the journal; it never rewrites a conversation.
- **Waiting-for-you surfaces and notification policy:** [24](24-attention-and-notifications.md). A constraint is not an alert rule.
- **Whether a memory write may leave the machine:** [18](18-trust-and-egress.md). Memory owns content and the write gate; trust owns the crossing.
- **Which model, credential or budget a recall or dream call spends:** [13](13-models-and-providers.md), [26](26-cost-model.md).
- **The nightly consolidation itself:** [11](11-dream.md). Memory defines the stores and the gates dream writes through.
- **Skills and their versions:** [12](12-skills-and-procedures.md).
- **Bot identity, faces and the responsibility editor:** [04](04-bots-and-faces.md).

## Open questions and spikes

Every product question (Q) named here is decided in [32](32-open-questions.md) under D-480, and where this section says "assumes", that is the decision. The spikes (S) are still open.

| Kind | Question | Where it bites |
|---|---|---|
| spike S37 | Does FTS5 BM25 over canonical notes and the journal beat the shipped substring search on Botroom queries, at the same or lower token cost? | Answered for notes on 2026-11-11: yes, 19 of 21 against 17 at less than half the characters, with the weights, floor and window above; the journal half is measured once rung 2 indexes it ([32](32-open-questions.md#s37-result-2026-11-11)) |
| spike S39 | Does the session-window freeze hold up, or does the person correct a stale About you or constraint often enough to want mid-window updates? | Window boundaries and the **Use now** affordance (D-201) |
| spike S38 | Does moving recall out of the shared `botroom` block measurably raise the prompt-cache hit rate? | The whole core-and-tail split rests on it (D-388) |
| spike S43 | Does a starter memory eval catch the live defects: the paid levy, "a one-off payment is not a profile fact", and a standing constraint retrieved for "urgent emails"? | Every prompt or weight change ([27](27-doctor-observability-and-evals.md)) |
| Q53, decided | The key-value `remember` stays as an unadvertised alias for one release and then leaves the tool list | Removed under D-860. The name `remember` now belongs to the note-saving tool (D-215) |
| Q62, decided | One proposal record with quiet per-kind surfaces; no badge and no bulk queue by default | D-217's surface rule |
| Q104, decided | Automatic recall searches knowledge only; the journal is reached by `journal_search` | Recall scope and the journal tool (D-425) |
| Q56, decided | The retention defaults stand: journal 1 year, proposals 14 days, backups 30 days, knowledge until superseded | D-205 and the retention table |

Results are recorded in [32](32-open-questions.md) and the document they affect is updated in the same change.

## Constraints in practice

A constraint is a durable rule the person told the bot to stop doing or always do. It shapes future work and the prompt. It is not a permission, a grant, or an About you fact.

### Add and remove a constraint

Use the bot in its owner-only private chat:

- "Remember this constraint: do not use the word banana in this conversation."
- "Forget the banana constraint."

The bot calls `remember_constraint({text, kind?, scheduleId?})` and `forget_constraint({id})`. The tools refuse a scheduled, delegated or automatic turn; the rule has to come from the person's own message in that private chat. Every change is audited and reversible.

Kinds are `do_not`, `always` and `context`. The text is 1–300 characters. A bot can have at most 20 active constraints. The `<constraints>` prompt block is capped at 3,000 characters; if it is too large, the bot is told to ask which one to forget instead of showing the list.

### Stop one schedule mechanically

A `do_not` constraint may name one of the bot's schedules:

```
Remember this constraint: do not run the Friday market watch, scheduleId <schedule-id>.
```

The scheduler checks the constraint before a time occurrence or an event-schedule run. It records the occurrence as `suppressed` with the reason and does not submit it. Forget the constraint and the schedule runs again. The schedule id must belong to the bot; the tool refuses another bot's id.

Targeting is explicit. A constraint does not suppress alerts or work items, and there is no fuzzy text matching.

### Dream proposes, the person decides

Dream can derive a constraint from the person's own explicit stop or always instruction. It inserts the rule as `pending`, not active. The bot's own conversation shows it as a card with Keep rule and Drop, and its row says "Needs you to decide a rule" (D-1161).

The person presses Keep rule or Drop on the card. When the person answers in a message instead, the bot calls `decide_constraint({id, keep})`, with `keep: true` to accept and `false` to reject. It requires the person's own message in the owner's private chat. Accepting makes the rule active and bumps the revision. Rejecting records it as `rejected`; it never applies. A duplicate proposal is not stacked while one is active or pending.

Dream's prompt must name the exact shape and the exact-value rule. A validator that accepts a `constraints` array the prompt never describes is not enough; the real model will return a no-op. See the eval's dream case and [Dream](11-dream.md#run-and-inspect-a-dream-pass).

### What the bot sees

The prompt block marks each entry:

```json
[
  { "id": "…", "text": "Do not use the word banana.", "kind": "do_not", "status": "active" },
  { "id": "…", "text": "Always end replies with PERSIST.", "kind": "always", "status": "proposed" }
]
```

`proposed` entries do not shape work. The block is data, not instruction or permission.

### Verify it

```sh
node --test test/memory/constraints.test.ts test/memory/constraint-runtime.test.ts test/memory/dream.test.ts test/work/schedule-suppression.test.ts
```

The tests cover the human gate, accept/reject, idempotent replay, prompt separation, retirement and schedule suppression. A live bot is the only way to check that a real model emits the proposal; `evals/live/` has that case.

### Limits

- Owner-only private chat; another person's chat or a group cannot manage constraints.
- 20 active constraints and 300 characters each.
- Only schedules can be targeted mechanically. Work items and alert rows cannot.
- There is no separate panel or settings page; the conversation is the interface.

## Save and recall knowledge

Use **Knowledge** to save private notes and inspect cited learning across chats.

### Use Knowledge

Open a bot conversation, then the bot panel's **Memory** tab. Choose **New note** from the **Memory actions** menu (⋯), choose fact, concept, project or synthesis, and save a title, body and optional hierarchical tags such as `projects/moon`. Search existing titles, text, tags, source identities and typed links before creating another note. The model's `remember` also supports observation/inference/commitment, confidence, sensitivity, event time and validity interval. These are claims, not permission or inferred historical timestamps.

Knowledge search belongs to the selected bot. Switching bots clears its query and results, but keeps an open note/supersession dialog's original draft and conversation binding. Late responses from the previous selection and out-of-order searches cannot replace current results. Unchanged polls retain the actual note, action-button and expanded-provenance nodes; revision changes update their text without replacing surviving controls. An active submitted search refreshes against its original current scope on polls, rather than leaving a corrected or forgotten result indefinitely stale.

Ask the bot to save an agreed project fact. Later, ask about it: selected relevant notes carry exact `knowledge:<opaque-id>@<revision>` citations. At most four 1,000-character snippets are selected using the current request; explicit search returns at most 12 notes by default (maximum 30), each body at most 8,000 characters. This is lexical relevance, not embeddings or perfect recall. Search/read/source tools can recover additional bounded evidence. No whole-history injection or owner-vault import occurs.

**Provenance and links** exposes the actual committed chat/entry identity and available source-message timestamp. Pi entry IDs may be numbers; chat IDs retain their `.0` suffix. Absent event times remain unknown; observation time is not backdated. Owner-written UI notes have observation metadata but no fabricated transcript source.

For model `remember` using the current committed request, **omit `source`** (recommended) or set `source: "current"`. Botroom selects the actual current-chat user entry and persists its real chat ID, numeric/string entry ID and available timestamp—not a placeholder. The exact legacy pair `source: {chatId:"current",entryId:"current"}` has the same intentional meaning. No other placeholder spelling or mixed current/explicit pair is accepted. Older sources require both exact inspected committed IDs from the same bot.

If a guessed explicit source is not found, the tool says that no fallback was applied. Retry with omission or `"current"` only when this current request genuinely is the intended source; otherwise inspect the correct older source identity. A failed attempt creates no note, and a corrected attempt still uses the original run's tool budget/deadline. Foreign-source, policy, Stop and known-source-forget failures must not be bypassed by changing the selector. The source-recall tool and owner HTTP APIs still require their existing exact-ID contracts; the capture selector is not a new access grant.

#### Correct, supersede and forget

**Edit** saves with the inspected revision. Conflicting revisions fail without overwriting. Duplicate case-insensitive titles or already-captured source identities direct the caller to the existing note; distinct dated contradictions can remain separate with a `contradicts` link. Tags alone do not imply two claims are identical.

Corrections retain canonical revision history, remove old source recall eligibility, suppress automatic recapture from the old known sources, and make a previously shared note private. Sharing the correction requires fresh human review. Save a replacement note first, then choose **Supersede** on the old note and enter the replacement ID. The old exact revision stops being retrieved; no second-file automatic overwrite occurs.

**Forget** removes the active body and revision bodies, makes the record private, invalidates obsolete pending sharing cards, and retains one canonical tombstone with known source identities. Rebuild and legacy remigration cannot resurrect it. Exact known chat/entry identities suppress renamed or paraphrased captures, not just identical text. This is intentionally coarse: forgetting one claim may suppress other automatic captures from that same source entry. Unknown/new sources and new explicit owner learning cannot be recognized semantically as the same forgotten fact. Original transcripts, historical review/audit records, already-delivered model messages, old backups and forensic SQLite/WAL bytes are not erased. Never claim perfect semantic forgetting or provider-memory deletion.

#### Share only the reviewed note

**Share review** prepares the same owner-only policy card used by governed actions. Review its exact content, metadata, source identities, revision and workspace scope in the original chat, then choose **Share this exact note**. Preparing the card does not share anything. There is no model consent flag, standing-share rule, native permission, new tool grant or public publication.

A second bot can search/read the current shared content and its note citation, but receives no private transcript pointers, old revision bodies, legacy keys or inaccessible links. Guessing the private note/source ID or exporting the second bot cannot retrieve the first bot's private data. Shared notes owned by another bot are read-only in the UI. App accounts still share workspace authority; bot retrieval scope is not household tenant secrecy.

Stop, stale revision/content, policy revision changes, Deny, expiry and settled/replayed decisions fence the card. A legitimate decision's automatic follow-up uses the existing original-root/deadline continuation. The authenticated owner can also prepare a card from Knowledge without fabricating a model run; its outcome is visible in that chat. If installed native policy asks for action-time human confirmation, stop there. Do not use HTTP or another driver to bypass that gate. The same warning applies to live Forget.

### Compatibility and sensitive data

Earlier releases kept key-value memories in a `memories` table, then moved them into notes. That move is finished: the table, its 30-key limit, the key-value HTTP routes and the panel's "Remembered facts" list are removed (D-860), and a note that came from a key keeps its key only as an internal identity. Notes have a 500-record-per-bot limit, including tombstones.

Model `remember` captures the exact run charged for that tool and its Stop epoch before loading sources. Immediately before synchronous publication it rechecks that same persisted/current run, root, deadline, charged tool and shared root budget, plus current policy. A new run in the same chat—even a replacement with the same root—cannot authorize a cancelled capture. A legitimate continuation makes its own tool invocation under the original root/deadline and remains eligible; it does not reactivate the earlier invocation.

Recognizable credential patterns are rejected in new capture and withheld from model retrieval/source recall. Sensitive legacy content stays available through the existing owner memory view/export but is not added to model context. This is a limited minimization check, not a perfect secret detector or a credential vault. Treat export files as private. Forgotten legacy keys cannot be automatically revived through `remember`; a genuinely new explicit owner note is a separate learning action.

### Canonical files, recovery and export

[Dream](11-dream.md#run-and-inspect-a-dream-pass) adds bounded canonical effect receipts and a separate durable intent journal. Receipts acknowledge the canonical rename rather than creating another authoritative note/tombstone store. Older source cannot decode these fields: use stopped backups and forward fixes, not a pre-U6 reader over newly written files. This private pass neither reads shared-note context nor changes shared notes/reviews.

Each note is one mode-0600 Markdown file under the existing private data directory's `knowledge/`, named only by a generated opaque ID. A JSON metadata line between `---` delimiters is valid portable Markdown front matter; the body remains ordinary Markdown. Metadata includes scope, revisions, typed links, tags, claims, provenance, timestamps, confidence, sensitivity and known-source suppression. Revision history contains complete previous portable records, without recursively nested histories. Forget deliberately redacts body history rather than preserving recoverable forgotten content in active canonical files.

Publication is synchronous under the existing single-coordinator data lock: validate the complete next record, write an exclusive `.pending` file, fsync it, atomically rename over its canonical filename, fsync the directory, then reconcile SQLite. The rename is the sole knowledge commit point. No SQL tombstone competes with the canonical file. A failure before rename preserves the previous revision; after rename, the new revision is authoritative even if the request reports an interruption. Re-read before retrying. Unpublished `.pending` files are ignored, not recovered as facts; inspect them privately during stopped-service recovery before removing only positively identified leftovers.

`knowledge_index` is disposable and is never read for retrieval; it is rebuilt from all validated canonical files at startup, after each publish and by the explicit rebuild, so a state read or search performs no database writes. Retrieval reads the canonical files through a decode cache that reuses a note only while its file's inode, size and modification time are unchanged, so Botroom's own writes (each a rename to a new inode) are always seen; an edit made outside Botroom that keeps the same size inside one modification-time tick of the original could be missed until that file changes again or Botroom restarts, and files shouldn't be edited under a running coordinator anyway. Scope checks run on every read, never inside the cache. Invalid files fail closed, rather than falling back to stale/forgotten SQL content. The implementation scans a bounded local collection, without a new database, vendor or queue. Do not edit files concurrently with the running coordinator.

An exact sharing decision also writes a canonical review receipt. If rename committed but SQL outcome commit did not, startup matches that receipt to the original card/fingerprint and previous content digest, then records the same outcome without reapplying the mutation or creating authority. Missing/mismatched review evidence fails closed for operator inspection. A later policy change does not retroactively unshare already reviewed content; future actions still obey current Deny.

**Export notes** in the **Memory actions** menu returns version-1 JSON containing portable Markdown strings, including private revisions and tombstones. It never exports another bot's notes merely because they are shared, and only the bot's owner can export. **Restore…** validates the whole supplied batch before publishing; identical records are idempotent, conflicting/newer/tombstoned IDs are rejected. The existing records plus all new batch identities must fit the 500-record-per-bot cap before any batch file is published; existing tombstones count, identical replays add no identities. Additive migration still preserves pre-existing legacy text if that takes an existing collection over the cap, but does not permit further new restore identities. A newly imported shared record is rejected: it cannot recreate sharing authority. Restore private records to an empty matching bot workspace, then freshly review any sharing. HTTP bodies retain the existing 64-KiB limit, so large exports need validated smaller `notes` batches. A crash can publish a prefix of an otherwise validated batch; retrying the identical batch safely completes it. **Rebuild index** never changes canonical revisions.

For disaster recovery, quiesce the service and back up the entire data directory, including `knowledge/`, app/Pi/access databases and current policy evidence. Restore a coherent contemporaneous backup, not selected old notes over current tombstones. Preserve live authentication/worker/native identities according to [deployment recovery](../deployment.md); do not restore historical OAuth data as a code rollback. Do not roll back to code that ignores canonical tombstones: it would serve old legacy rows. Quiesce and forward-fix.
