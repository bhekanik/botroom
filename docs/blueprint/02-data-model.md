# 02: Data model

The coordinator's durable state is three SQLite databases: `app.sqlite` (ours), `pi.sqlite` (Pi Durable's transcript and task engine) and `access.sqlite` (Better Auth's accounts), plus a private file tree that holds canonical knowledge notes, attachment bytes and credentials (D-059). Each worker keeps its own small journal; it is listed here but it is not part of the coordinator's backup. This document is the schema of record: conventions, the three stores and their owners, the migration rules that keep an old release runnable, every table grouped by subsystem, then idempotency, deletion, retention, privacy between the two accounts, and the backup set.

A builder who has read [01](01-architecture.md) and this document can create the stores from nothing. This document is the target schema; check the code and tests for shipped behaviour (D-1206).

## Conventions: milliseconds, opaque ids, canonical JSON

- **Instants are integer epoch milliseconds, and the name ends in `At`.** `createdAt`, `expiresAt`, `revokedAt`, `lastUsedAt`, `dueAt`, `nextActionAt`. Milliseconds because every deadline in the system is compared to `Date.now()` and a run deadline is 10 minutes ([06](06-the-conversation.md)). A `…At` suffix tells a reader the unit and the type without opening the writer.
- **Legacy time columns may be renamed to `…At` when their table is reshaped.** `created`, `updated`, `closed`, `deadline`, `expires` and `nextDue` appear across many tables. A release that touches a table may rename them in the same change (D-504); a new time field is `…At`.
- **IDs are opaque text and encode nothing.** A reader must never parse an id for meaning, and a writer must never mint an id from content. `chats.id` is deliberately the Pi conversation id, so the app and Pi agree on one identifier ([06](06-the-conversation.md)). Order matters only for journal sequences, which have their own column.
- **Prefixes that carry authority are part of the schema.** `cap_<uuid>` for a capability (D-328); `owner` and `account:<id>` for an account; `account:<id>` and `group:<id>` for an audience; `<workerId>/<containerId>` for a computer; `job-`, `schedule-`, `delegate-`, `action-result-`, `native-result-`, `doctor-delegate-`, `retry-` for request keys. Code branches on these prefixes, so a new prefix is a schema change, not a string.
- **ULID where creation order must sort** (target). Journal entries already sort by `seq`; a table whose listing is "newest first" and whose timestamps can collide gets a ULID primary key rather than a random UUID.
- **JSON lives in a TEXT column, canonicalised, with a hash beside it.** Anything compared, replayed or audited has `…Hash` = SHA-256 hex of the canonical JSON (sorted keys). A replayed request with a different hash is `idempotency_conflict`, never a silent overwrite (D-050). Every JSON column has a validator and a stated maximum, never an unbounded string.
- **Enums are lowercase closed sets, validated on write, and an unknown value fails closed.** `sink`, `dataClass`, `integrity`, `status`, `kind`, `decision` and `reason` are the places where a typo becomes a security answer: an unknown sink asks, a missing label is `untrusted/private`, a decision behind the current revision is invalid (D-325, D-333).
- **Booleans are 0/1 integers and `null` means "not known or not set".** An empty string never means absent, because `''` is a legitimate title, reason or command.
- **Units are in the name.** Money is integer micro-USD (`amountMicros`, `monthlyCapMicros`, `maxCostMicros`); sizes are bytes; durations are milliseconds; text limits are characters, matching the validators that count them.
- **Tables are plural snake_case nouns; side tables are singular in purpose.** `bot_faces`, `policy_settings`, `push_vapid`, `cost_fixed`, `library_links`, `doctor_nightly`. A side table exists when a column would break an older release, so its name states the one thing it holds.
- **No SQLite foreign keys are enforced.** Integrity comes from code plus two schema-derived cascades: bot deletion walks `PRAGMA table_info` for every `botId` column, and workspace reset walks a declared content list. Consequence: a new table that carries `botId` joins bot deletion for free; a new table that does not must be added to the reset list in the same change.
- **One module owns a table and every statement that writes it.** Reads go through the owner's accessor. This is why a 512-entry prepared-statement cache is safe and why invariants (revision checks, fingerprint checks) are enforced in one place.
- **Mutable records carry a `revision` and a write names the revision it read.** A stale write fails; it never merges. Applied to knowledge notes, About you, constraints, work items, groups, schedules (through an audit row), policy state, trust settings, skill scopes. Without it, two tabs and a scheduled run overwrite each other ([05](05-workspace.md)).
- **`app.sqlite` runs in WAL, single-process, with `BEGIN IMMEDIATE` around multi-row writes.** A state read performs no writes; expiry work happens once per snapshot, not per row (D-058). There is no `busy_timeout`, which is acceptable only because one coordinator process owns the file (D-040).
- **Audit tables are append-only and a correction is a new row.** Triggers raise on `UPDATE`/`DELETE` for `cost_events` and `sharing_audit`; the same rule applies by convention to `journal_entries`, `policy_audit`, `computer_audit`, `vault_audit`, `egress_audit`, `capability_usage`, `subscription_audit`, `preference_audit`, `native_skill_audit`, `user_skill_audit` and `doctor_events`.

## The three databases, and what each one owns

| Store | Owner | Holds | Schema authority | In the backup set |
|---|---|---|---|---|
| `DATA_DIR/app.sqlite` | this repo | The application tables below, their indexes and triggers | the module that creates each table | yes |
| `DATA_DIR/pi.sqlite` | Pi Durable | `conversations`, `entries`, `tasks`, `submissions`, `documents`, `document_revisions`, `record_ids`, `durable_metadata` (`repairDanglingPiOwners` in `server/runtime/wire/pi-owner-repair.ts` clears dangling `owner` references and nulls `owner_conversation_id` and `owner_task_id` before opening, D-1270) | Pi's migrations | yes |
| `DATA_DIR/access.sqlite` | Better Auth | `user`, `session`, `account`, `passkey`, `verification`, the rate-limit table, plus our `passkey_origin` and `household_invite` | Better Auth, with two additive ours | yes |
| `DATA_DIR/knowledge/**/*.md` | `knowledge.mjs` | Canonical knowledge notes as Markdown with JSON front matter | forward-fix only (D-206) | yes |
| `DATA_DIR/attachments/` | `attachments.ts` | Raw attachment bytes, one mode-0600 file per id | n/a | yes |
| `DATA_DIR/subscriptions/<sha256(account)>/auth.json` | `subscriptions.ts` | Each account's ChatGPT credential | provider format | yes |
| `DATA_DIR/access-secret` | `server.mjs` | Generated Better Auth secret | n/a | yes, and it is the vault key material |
| `DATA_DIR/coordinator.lock` (+ `.held`) | `coordinator-lock.ts` | Single-writer guard; the kernel lock on `.held` lives as long as the coordinator (D-560) | n/a | **never** |
| `<worker state>/worker.sqlite` | each worker | The worker's own job journal | the worker | separate; see [15](15-computers-and-workers.md) |

Rules:

- **No code in `app.sqlite` reads or writes Pi's or Better Auth's schema.** The app knows four Pi concepts (conversation, entry, task, submission) through the Pi API and one Better Auth concept (session) through the access boundary. Reason: a Pi upgrade must not require a Botroom migration.
- **There are no cross-database transactions.** Admission writes `runs`, `input_receipts` and `run_requesters` in one `app.sqlite` transaction, then hands a request id to Pi; a repeat is recognised by that request id (D-050). Reason: SQLite gives atomicity per file, and the request id already had to exist for replay safety.
- **Knowledge files are the source of truth and `knowledge_index` is disposable.** The index is rebuilt at boot, after each publish and on demand; a state read never writes. Reason: a person can open, diff and fix a note with `git` and a text editor; a corrupt index costs a rebuild, not a memory (D-206).
- **Artifact bytes live in `artifacts.data` as a BLOB; attachment bytes live as files.** An artifact is produced output the person may save; an attachment is input that must be streamed, expired and deleted. Keeping them apart means blob expiry never touches saved work.
- **`DATA_DIR/computer/` is the folder of the removed legacy Docker shell and holds nothing that must survive.** Nothing reads it ([16](16-bot-computers.md)).

## Migration: the schema may change in place

A schema change may reshape a table or drop one when that is the cleaner design (D-504, D-784). Content is not kept or migrated. Credentials and setup are: accounts and passkeys, provider keys and sign-ins, vault secrets, paired computers and their enrolments, and the settings the person chose. The stopped backup comes first (rule 9). Rolling back to an older release under newer data is not supported: the path is a forward repair, or the backup. This replaces D-012's and D-060's additive-only rules and their "Revisit only if: never".

Construction of the owning module is still the migration, and every statement is still idempotent, because a restart should never be an event (D-060).

1. **Create with `CREATE TABLE IF NOT EXISTS` in the owner's constructor.** Every statement is idempotent, so construction self-heals and a restart is not an event.
2. **Add a column only with a guarded `ALTER TABLE … ADD COLUMN … DEFAULT …`.** The guard is `PRAGMA table_info`. A column added without a default breaks an older release's positional `INSERT`.
3. **Write inserts with a column list, and reshape a table when that is cleaner.** A positional `INSERT INTO t VALUES (?, …)` on a table that is still being shaped is a bug to fix, not a reason to add a side table. `chats` was inserted positionally once, which is why the desk role, `bot_faces`, `bot_aliases`, `policy_card_settled`, `policy_settings`, `doctor_nightly`, `push_*`, `cost_fixed` and `library_links` were side tables (`web_search_limits` was also one before D-913 deleted per-reply/per-request search count caps). A release may now fold those into their owners (D-504, D-784).
4. **Add behaviour with a trigger, not a shape change.** `policy_card_settled` fills itself from a status update; `cost_events` and `sharing_audit` refuse `UPDATE` and `DELETE`. A trigger cannot break an old reader.
5. **`STRICT` is allowed on any table the current code owns.** With one live release at a time (D-504), that is every table it writes.
6. **One-off repairs run at construction and are idempotent.** `policy.repairConsumedJobCards`, `privacy.migrate`, and the user-skill bundle sweep. Reason: the alternative is a manual step nobody performs on the VPS at 01:00.
7. **There is no `down`; the recovery is the backup, not an older release on newer data.** A release whose schema change goes wrong is repaired forward, or the stopped backup is restored and the release is rebuilt (rule 8).
8. **Never restore an old database under new code, or a new database under old code.** A restore goes with the release it was taken from, and the release is rebuilt from there. Reason: a restored vault and a newer writer disagree silently, and the failure shows up as lost work days later.
9. **A schema change ships with a stopped-service backup and a rehearsal on a protected copy.** The rehearsal restores all three databases, knowledge and attachments and runs one real journey on the new release (D-504). Reason: the backup is the recovery, so it has to be proved.
10. **A new `kind` value is also a compatibility change.** An older release filters hidden threads by `kind='task'`, so helper rows written as `helper` would appear in its sidebar. The release note carries the one-line migration (`UPDATE threads SET kind='task' WHERE kind='helper'`) instead of discovering it in production.
11. **Every new table is classified content or configuration in the same change.** Workspace reset and the deletion of a discarded desk chat walk that list; an unclassified table leaks into the next reset.
12. **No one-time secret exports, no provider-contacting backfills, no unrelated cleanup inside a migration.** A rename is fine when the same change writes and reads it. Each of the forbidden kinds turns a release into an incident (D-060).

Before adding a table, a builder answers five questions in the change itself: which module owns it, whether it is content or configuration, which column joins bot deletion, what its idempotency key is, and what its retention is. A table that cannot answer all five is not ready.

## The schema, by subsystem

Field lists name the columns that carry meaning. `…` marks further columns that this document does not constrain. "(target)" marks a table or column the decisions require and the shipped code does not have.

### Accounts, access and ownership

| Table | Key fields | Indexes/uniqueness | Written by |
|---|---|---|---|
| `user`, `session`, `account`, `passkey`, `verification`, rate-limit | Better Auth's schema: `user(id, email, name, emailVerified)`, `session(id, userId, token, expiresAt)`, `passkey(id, userId, credentialID, publicKey, counter, deviceType, backedUp)` | Better Auth's own | better-auth via `access.mjs` |
| `passkey_origin` | `passkeyId` PK, `origin` | PK | `access.mjs` |
| `household_invite` | `id=1`, `email`, `digest`, `expires` | single row | `access.mjs` |
| `bot_owners` | `botId` PK, `account`, `created` | PK | `privacy.ts` |
| `bot_shares` | `(botId, account)` PK, `by`, `created` | PK | `privacy.ts` |
| `chat_owners` | `chatId` PK, `account`, `created` | PK | `privacy.ts` |
| `privacy_migration` | `id=1`, `completed` | single row | `privacy.ts` |
| `sharing_audit` | `id`, `at`, `actor`, `subject`, `subjectId`, `action`, `person`, `detail` | append-only triggers | `privacy.ts` |
| `sharing_actions` | `actionId` PK, `fingerprint`, `result` | PK | `privacy.ts` |

The invitation is one-use, bound to the invited email and expires in 24 hours (D-354). The passkey origin is stored because a passkey is bound to the address that made it, and the account page must say which address works (D-357). Ownership and share rows are the only source of visibility: a bot or chat with no owner row fails closed to the workspace owner (D-355).

### Bots, faces and onboarding

| Table | Key fields | Indexes/uniqueness | Written by |
|---|---|---|---|
| `bots` | `id` PK, `name` (NOCASE unique), `instructions`, `provider`, `model`, `created` | unique name | `store.ts`, `server/bots/bot-admin.ts` |
| `bot_roster_preferences` (D-774) | `(account,botId)` PK, `pinned`, `pinOrder` nullable, `revision`, `updatedAt` | account-leading PK, allocate pin order in one transaction | `bot-roster.ts`, only the signed-in viewer changes its own row |
| `bot_faces` | `botId` PK, `face` (JSON), `updated` | PK | `store.ts` (validated by `faces.ts`) |
| `bot_aliases` | `name` (NOCASE) PK, `botId`, `since` | PK | `server/bots/bot-names.ts` |
| `bot_onboarding` | `botId` PK, `introChatId`, `editorChatId`, `status`, `step`, `revision`, `baseRevision`, `base`, `answers`, `questions` | PK | `interactions.ts` |
| `starter_bot_seeded` | `account` PK, `seededAt` | PK | `server/bots/starter-state.ts` (marks first-run PA seeding once per account so deleting PA never respawns it, D-1216) |
| `intent_questions` | `id` PK, `chatId`, `requestKey` unique, `fingerprint`, `runId`, `rootRunId`, `deadline`, `principals`, `responsibilityRevision`, `payload`, `answers`, `step`, `revision`, `status`, `created` | unique request key; partial `(created) WHERE status='pending'` | `interactions.ts` |
| `conversation_requests` | `id` PK, `chatId`, `account`, `requestKey`, `fingerprint`, `runId`, `question`, `status`, `revision`, `sourceEntryId`, `answerRunId`, resolution receipt fields, `created`, `updated`, `metadataJson` (optional question `kind` and `tried`) | unique `requestKey`; `(chatId,account,created)` | `conversation-requests.ts` |
| `question_feedback` | `requestId`, `account`, `chatId`, `runId`, `sourceEntryId`, `created`. A row marks a visible question unneeded, not answered. References only, no copied content. | PK `(requestId,account)` | `user-requests.ts` |
| `setting_cards` | `id` PK, `chatId`, `requestId`, `payload`, `timezoneAtRequest`, `status`, `timezone`, `proposalId`, `scheduleId`, `created`; unique `(chatId,requestId)` | unique pair | `setting-cards.ts` |
| `setting_card_aliases` | `(chatId, requestId)` PK, `cardId` | PK | `setting-cards.ts` |

A face is JSON beside the bot row, never a column, so a release without faces still reads `bots` (D-123). A rename keeps the old name in `bot_aliases` so a mention of the old name still resolves ([04](04-bots-and-faces.md)). Onboarding answers are configuration, never consent, and never create a grant, credential or schedule (D-125).

### Conversations, desks, threads, runs, receipts and compaction

| Table | Key fields | Indexes/uniqueness | Written by |
|---|---|---|---|
| `chats` | `id` PK (the Pi conversation id), `botId`, `title`, `parentId`, `rootId`, `lineage` (JSON bot chain), `created` | `chats_bot_parent(botId,parentId)` | `store.ts`, `server/conversation/chats.ts`; `title` is a helper, task or hand-off thread's own words and empty for a desk and a group's conversation (D-1135) |
| `threads` | `chatId` PK, `botId`, `kind`, `audience`, `createdAt` | unique `(botId,audience) WHERE kind='desk' AND audience IS NOT NULL`; unique `(botId,audience) WHERE kind='group' AND audience IS NOT NULL` (`threads_group_audience`); `(kind,createdAt)`; `(botId,kind)` | `store.ts` (`setThread`), called by `desks.ts`, `wake.ts`, `groups.ts` |
| `journal_entries` | `id` PK, `chatId`, `episodeId`, `seq`, `kind`, `authorKind`, `authorId`, `audience`, `runId`, `helperRunId`, `workItemId`, `artifactId`, `piEntryId`, `payloadJson`, `hash`, `createdAt`; unique `(chatId,seq)` | `(chatId,seq)`, `(chatId,kind,seq)`, `(episodeId,seq)` | `journal.ts` via `store.ts` |
| `episodes` | `id` PK, `chatId`, `seq`, `title`, `status`, `pinned`, `startEntryId`, `endEntryId`, `recap`, `openedAt`, `closedAt`, `revision`; unique `(chatId,seq)` | `(chatId,status,seq DESC)` | `store.ts`, called by `episodes.ts` |
| `runs` | `id` PK, `chatId`, `requestId`, `rootRunId`, `deadline`, `status`, `created`; unique `(chatId,requestId)` | partial `(status,deadline) WHERE status='running'`; partial `(created) WHERE status='failed'`; `(chatId,created)` | `store.ts` |
| `runs.failure` | typed reason from the fixed list (target, D-392) | — | `store.ts` |
| `runs.slice` | the number of this slice within its root, 1 for the first. Every slice of a task is a `runs` row with the task's one `rootRunId`, and the 50-call budget counts by root and slice (target, D-681, D-689, [07](07-work-and-autonomy.md)). Built as the table `run_slices(runId, slice)`, because the previous release inserts into `runs` positionally (D-012, D-694) | — | target |
| `run_tools` | `taskId` PK, `rootRunId` | PK | `store.ts` |
| `run_untrusted` | `rootRunId` PK (legacy mark, still written for an older release; boot backfills `run_labels` from it, D-549) | PK | `store.ts` |
| `run_origins` | `runId` PK, `source`, `inputHash` | PK | `reminder-requests.ts` |
| `run_requesters` | `rootRunId` PK, `account` | PK | `requesters.ts` |
| `run_done_when` | `rootRunId` PK, `doneWhen` (written from the request when it arrives, and again when the person steers; in the fixed grammar of `conversation/turn/done-check.ts`), `createdAt` — what `done` on a person's request is checked against (D-668, D-698, [07](07-work-and-autonomy.md)). Built without `workItemId`: nothing sets it yet | PK | `done-when.ts` |
| `run_follow_through` | `sourceRunId` PK, `chatId`, `rootRunId`, `account`, `scope`, `stopEpoch`, `status`, `created`. Keep these eight columns unchanged: the shipped writer uses positional insertion, and rollback changes code without restoring the database. | PK, pending status and creation order | `work/follow-through.ts` |
| `run_follow_through_meta` | `sourceRunId` PK and FK to `run_follow_through.sourceRunId` with `ON DELETE CASCADE`, `reason`. The same owner writes the obligation and reason in one savepoint. A row written by older code has no metadata and reads as `continue`. This is metadata for the existing workflow, not another scheduler. | PK/FK | `work/follow-through.ts` |
| `input_receipts` | `runId` PK, `chatId`, `requestId`, `inputHash`, `fileIds`, `provider`, `model`, `token`; unique `(chatId,requestId)` | unique pair | `attachments.ts` |
| `steering_receipts` | `id` PK, `chatId`, `requestId`, `runId`, `rootRunId`, `account`, `deadline`, `inputHash`, `fileIds`, `token`, `provider`, `model`, `scope`; unique `(chatId,requestId)` | unique pair | `attachments.ts` |
| `message_reply_sources` | `(chatId,requestId)` PK, `quoteJson` | admission-bound source, stored in the same transaction as the input | `server/application/message-reply-storage.ts` |
| `message_reactions` | `(chatId,entryId,messageIndex,accountId)` PK, `emoji`, `revision` | one current choice per account and stored message | `server/application/message-reaction-storage.ts` |
| `message_reaction_operations` | `(accountId,operationId)` PK, `chatId`, `payloadHash`, `acceptedRevision` | exact-body replay returns the accepted revision and current message state | `server/application/message-reaction-storage.ts` |
| `message_reaction_identities` | `(accountId,operationId)` PK | content-free identities survive content deletion to prevent command reuse | `server/application/message-reaction-storage.ts` |
| `attachments` | `id` PK, `chatId`, `accountId`, `name`, `mime`, `bytes`, `hash`, `details`, `created`, `expires`, `status` | PK | `attachments.ts` |
| `compactions` | `id` PK, `chatId`, `reason`, `coveredFrom`, `coveredTo`, `coveredCount`, `keptEntryId`, `pinned`, `summary`, `status`, `created`, `updated`, `generation` (the cut's place in its conversation; 0 on a record from before it), `auditJson` (the covered time span and the entries Pi kept) | PK; `(chatId,created)` | `compactions.ts` |
| `compactions` (target columns) | `coveredEntryIds`, `keptEntryIds`, `summaryHash`, `checkpointId`, `model`, `promptVersion`, `inputTokens`, `outputTokens`, `quality` (`ok` or `degraded`), `supersedes`, and the summary audit's result in `auditJson`; unique `(chatId,generation)` (target, [06](06-the-conversation.md)) | unique `(chatId,generation)` | target |
| `checkpoints` | `id` PK, `chatId`, `fromEntryId`, `toEntryId`, `summary`, `decisionsJson`, `openWorkJson`, `constraintsJson`, `artifactIdsJson`, `sourceIndexJson`, `tokensBefore`, `tokensAfter`, `reason`, `createdAt` (target, [06](06-the-conversation.md)) | `(chatId,createdAt)` | target |
| `conversation_life` | `chatId` PK, `revision`, `resolved`, `pinned`, `excluded` | PK | `conversation-life.ts` |
| `conversation_life_actions` | `id` PK, `chatId`, `fingerprint` | PK | `conversation-life.ts` |
| `conversation_recaps` | `chatId` PK, `account`, `botId`, `upToEntryId`, `recap`, `model`, `created` | `(account,botId,created)` | `recaps.ts` |
| `chat_briefs` | `chatId` PK, `runId`, `account`, `brief`, `created` | PK | `recaps.ts` |
| `chat_models` | `chatId` PK, `provider`, `model` | PK | `preferences.ts` |
| `chat_thinking` | `chatId` PK, `level` (`low`, `medium` or `high`; no row means automatic, D-1296) | PK | `chat-thinking.ts` |
| `helper_reports` | `chatId` PK, `runId`, `botId`, `account`, `summary`, `findings`, `limitations`, `created` | PK; kept 90 days, with its helper row (D-1150) | `server/work/delivery-receipts.ts` |
| `helper_runs` | `id` PK, `deskChatId`, `childChatId` unique, `parentRunId`, `rootRunId`, `anchorId`, `profile`, `goal`, `doneWhen`, `inputsJson`, `toolsJson`, `authority`, `authorityJson`, `labelsJson`, `requester`, `budgetJson`, `mode`, `dedupeKey`, `status`, `progress`, `resultJson`, `artifactIdsJson`, `errorCode`, `errorText`, `sourceEntryId`, `workItemId`, `startedAt`, `endedAt`, `createdAt`, `modelJson`, `startedBy` (`bot` or `stall`), `trailJson`, `round` ([08](08-helpers-and-delegation.md), D-1150 to D-1153; rows are kept 90 days; `mode`, `toolsJson`, `authority`, `authorityJson`, `labelsJson`, `modelJson`, `startedBy`, `trailJson` and `round` are written, and the contract, budget and anchor columns are still empty) | `(deskChatId,createdAt)`, `(status)`, `(rootRunId)` | `server/work/bounded-helpers.ts` |
| `delegated_runs` | `id` PK, `rootRunId`, `parentChatId`, `childChatId`, `targetBotId`, `requestId` (`delegate-<taskId>`) unique, `authorityJson`, `labelsJson`, `status`, `errorCode`, `startedAt`, `endedAt` ([08](08-helpers-and-delegation.md)); `authorityJson` and `labelsJson` are written at reservation (`attenuation.ts`); `errorCode` is not written yet | unique `requestId` | `delegated-runs.ts` |
| `delegated_models` | `chatId` PK, `provider`, `model`, `rootRunId`, `senderBotId`, `created` | PK | `delegated-models.ts` |
| `native_continuations` | `jobId` PK, `chatId`, `rootRunId`, `status`, `content`, `deadline` | PK | `continuations.ts` |
| `action_continuations` | `id` PK, `kind`, `referenceId`, `chatId`, `rootRunId`, `deadline`, `status`, `content` | PK | `continuations.ts` |
| `todo_operations` | `id` PK, `requestKey` unique, `chatId`, `botId`, `input`, `rootRunId`, `deadline`, `status`, `waitingJob`, `result`, `principals` | unique request key | `todo-operations.ts` |
| `activity` | `id` PK, `chatId`, `kind`, `text`, `created` | PK | `store.ts` |
| `journal_fts` | FTS5 index over the text of searchable `journal_entries` (D-388; schema in [10](10-memory.md)); it is not external-content: the text is stored in the index | derived, written by `journalAppend`, rebuilt at boot | `store.ts` |
| `records_fts` | FTS5 over work items, artifacts, constraints and proposals: `kind`, `ref`, `bot_id`, `account`, `chat_id`, `at`, `title`, `body` | derived, kept current by triggers on its source tables and rebuilt at boot | `search.ts` |
| `search_events` | `id`, `account`, `session`, `event` (`opened` or `result_opened`), `kind`, `elapsedMs`, `at`; unique `(account,session,event)`; no query text | `(account,session,event)` | `search.ts` |
| `compaction_runs` | `compactionId`, `chatId`, `runId`; which turns a cut covered | PK, `(runId)` | `compactions.ts` |

The journal is the record and Pi's transcript is a view of it ([06](06-the-conversation.md)). `threads.kind` is a closed set: `desk`, `legacy` (a chat with no row, in practice), `delegated`, `group`, `task`, `helper` (`branch` was removed by D-990). Only `desk` and `group` are ever visible in the room; the rest are hidden from every list, count and attention query ([06](06-the-conversation.md), [08](08-helpers-and-delegation.md), [09](09-group-chats.md)). `seq` is monotonic per chat and never reused; a pruned entry leaves a gap on purpose and the counter never wraps, because a citation is `entry:<id>` and reusing a number would open the wrong entry. `payloadJson` is capped at 8,000 characters; anything larger becomes an artifact and the entry carries `artifactId` ([06](06-the-conversation.md)). `threads` exists so one desk per `(bot, audience)` is a uniqueness rule rather than a code convention (D-372). `compactions` records what Pi actually covered, what was kept and the deterministic pinned summary; generation-CAS compaction is the target and is specified in [06](06-the-conversation.md). Helpers and delegated children write `helper_runs` and `delegated_runs` beside these, with the run contract in [08](08-helpers-and-delegation.md). A task's slices are `runs` rows that share one `rootRunId`, so every table keyed by `rootRunId` holds for the whole task (D-689).

### The application contract

| Table | Key fields | Indexes/uniqueness | Written by |
|---|---|---|---|
| `chat_operation_references` | `(account,operationId)` PK, `chatId`, `payloadHash`, `nativeRequestId` unique, `ownerKind` (`run` or `dream`), `ownerId`, `createdAt` — STRICT | unique native request; `(ownerKind,ownerId)` | `server/application/chat-operation-references.ts` |
| `chat_operation_identities` | `(account, operationId)` PK — STRICT, nothing else | PK | same, inside admission's transaction |
| `application_operation_receipts` | `(account,operationId)` PK, `operation`, `targetId`, `payloadHash`, `status`, `outcome` and `reasonCode` (nullable; written when the receipt completes, from the closed lists in [27](27-doctor-observability-and-evals.md), D-958), `result`, `created`, `updated` — STRICT | `(operation,targetId)` | `server/application/receipts.ts` |
| `operation_request_dispatches` | `(runId, requestKey)` PK, `createdAt`, `uncertainAt` — STRICT; `requestKey` is the JSON array `[kind, version, taskId, phase, compacted, …]` | PK | `server/application/request-dispatches.ts` |

These four tables are the reason a dropped response is recoverable. The identity row is kept forever and holds exactly `(account, operationId)`: deletion removes every reference but not the identity, so a replay cannot become a second effect (D-052). The dispatch claim records that a paid provider request may have left, keyed without restart counters or request-only prompt text, so recovery does not mistake a retry for a new request (D-050). When every model route is refused before it opens a stream, the claim is withdrawn, because nothing left (D-1299).

### Work, goals, watches and schedules

| Table | Key fields | Indexes/uniqueness | Written by |
|---|---|---|---|
| `work_items` | `id` PK, `botId`, `account`, `chatId`, `title`, `kind`, `status`, `doneWhen`, `nextAction`, `nextActionAt`, `waitingOn`, `authority`, `priority`, `evidence`, `dedupeKey`, `revision`, `source`, `created`, `updated`, `closed`, `lastRunId`, `lastOutcome` | `(botId,account,status,updated)`; unique open `dedupeKey` | `work-items.ts` |
| `work_item_actions` | `taskId` PK, `fingerprint`, `result` | PK | `work-items.ts` |
| `run_outcomes` | `runId` PK, `chatId`, `botId`, `account`, `outcome`, `reason`, `nextAction`, `waitingOn`, `wakeAt`, `evidence`, `workItemId`, `created` | PK | `work-items.ts` |
| `work_watches` | `id` PK, `workItemId` unique, `botId`, `account`, `url`, `everyMinutes`, `fingerprint`, `etag`, `lastModified`, `lastChecked`, `lastChanged`, `nextCheck`, `failures`, `revision`, `created`, `updated` | unique `workItemId`; `(nextCheck)` | `watches.ts` |
| `work_mandates` | `workItemId` PK, `rootRunId`, `chatId`, `botId`, `account`, `cardId`, `spendLimitMicros`, `endsAt`, `approvedAt`, `endedAt`, `endReason`, `limitNoticeAt` — the scope a person approved for one goal. What it allows is the goal card's capabilities, keyed by `rootRunId`; what it has spent is summed from `cost_events` of the root's runs since `approvedAt` (D-571, D-688, D-906, [07](07-work-and-autonomy.md)) | PK; `(rootRunId)` where live | `mandates.ts` |
| `standing_actions` | `id` PK, `watchId`, `wakeKey`, `runId`, `botId`, `chatId`, `account`, `tool`, `targetRef` (an id, never content), `words` (a plain sentence with no subject, D-1067), `connectionId`, `undoJson` (the reverse call, ids only), `undoneAt`, `created` — one row for each standing action, read by the Trust ledger for Undo (D-572, D-1065). Current code: built; it stays when a conversation is cleared so Undo keeps working, and bot deletion removes its rows | `(account,created)`; `(watchId,wakeKey)` | `arrivals/standing-actions.ts` |
| `watch_offers` | `account`, `mailAccountId`, `created`; PK `(account, mailAccountId)` — the inbox that was already offered the whole-inbox watch (D-1068). Kept on a content clear | PK | `arrivals/inbox-offer.ts` |
| Question evaluation records | D-790 amends D-574's proposed `question_log`. Existing question records retain optional `kind` and `tried`; `question_feedback` retains owner-scoped unneeded marks. No search prerequisite, matching-answer cache or release gate. | Existing question and feedback keys | `conversation-requests.ts`, `interactions.ts`, `user-requests.ts` |
| `watch_sources` | `watchId` PK (the `schedules` row's id), `watchKind` (`work` or `schedule`), `workItemId`, `botId`, `account`, `chatId`, `tool`, `argsJson`, `everyMinutes`, `salt`, `seenJson` (salted id hashes, at most 500), `baselined`, `newestItemAt`, `lastArrival`, `lastChecked`, `nextCheck`, `failures`, `wakesJson` (wake times of the last hour), `created` — an arrival watch's source; a page watch has no row (D-495, D-1036, [07](07-work-and-autonomy.md)). Current code: the standing list is `spec.standing` on the schedule, not a column here (D-1065), and `computerId` and `capabilityId` are not built; an indexed mailbox finds its computer when it is read | PK; `(nextCheck)`; unique `(workItemId)` where set | `arrivals/watch-sources.ts` |
| `work_watch_actions` | `taskId` PK, `fingerprint`, `result` | PK | `watches.ts` |
| `wake_runs` | `id` PK, `workItemId`, `botId`, `account`, `dueAt`, `deskChatId`, `taskChatId`, `runId`, `status`, `content`, `reply`, `error`, `created`, `trigger`, `watchId`, `fingerprint` | unique `(workItemId,dueAt)`; partial unique `(watchId,fingerprint)` | `wake.ts` |
| `conversation_goals` | `chatId` PK, `account`, `scope`, `revision`, `items` (≤20 × 200 chars), `paused`, `updated` | PK | `todo-list.ts` |
| `conversation_goal_updates` | `taskId` PK, `chatId`, `fingerprint`, `result` | PK | `todo-list.ts` |
| `schedules` | `id` PK, `botId`, `chatId`, `prompt`, `spec` (JSON), `nextDue`, `enabled`, `lastDay` | PK | `automation.ts` |
| `schedule_occurrences` | `id` PK = `schedule-<scheduleId>-<due>`, `scheduleId`, `due`, `status`, `error` | PK | `automation.ts` |
| `schedule_runs` | `requestId` PK, `scheduleId`, `deliveryChatId`, `taskChatId`, `account`, `scope`, `scheduleState` (JSON), `prompt`, `model` (JSON), `status`, `runId`, `entryId`, `created`, `delivered`, `botId`, `chatId` | PK; unique task chat | `schedule-runs.ts` |
| `schedule_deliveries` | `runId` PK, `requestId`, `botId`, `chatId`, `status`, `piRequestId`, `entryId`, `reply`, `replyAt`, `message` (JSON), `submissionId` (JSON) | PK; unique Pi request key | `schedule-runs.ts` |
| `schedule_proposals` | `id` PK, `chatId`, `prompt`, `spec`, `status`, `proposedAt` (when a bot proposed it; WhatsApp orders its cards by it) | PK; ≤20 pending | `automation.ts` |
| `schedule_requests` | `requestId` PK, `scheduleId`, `fingerprint`, `created` | PK | `automation.ts` |
| `schedule_trash` | `id` PK, `botId`, `chatId`, `row` (JSON), `deleted` | PK | `automation.ts` |
| `schedule_changes` | `id` PK, `chatId`, `requestKey` unique, `fingerprint`, `botId`, `account`, `changes`, `note`, `status`, `created`, `decided` | unique request key | `automation.ts` |
| `schedule_requesters` | `scheduleId` PK, `account` | PK | `requesters.ts` |
| `reminder_requests` | `runId` PK, `chatId`, `body`, `spec`, `status`, `scheduleId`, `created` | PK | `reminder-requests.ts` |
| `delivery_receipts` | `id` PK, `chatId` and `targetEntryId` (the target: the chat and the journal entry the delivery lands in), `source` (`schedule`, `wake`, `helper` or `delegate`), `sourceId` (the idempotency key of the delivering run), `result`, `failure` (typed, D-392), `outcome` and `reasonCode` (the outcome and capability code from the closed lists in [27](27-doctor-observability-and-evals.md), written by the statement that writes the receipt; nullable, NULL on receipts from before the columns, D-835), `createdAt` (D-404, D-506; helper and delegate shapes in [08](08-helpers-and-delegation.md); helpers, teammate tasks, scheduled occurrences and wakes write it, with `result = delivered`, or `failure` = `stopped`, `refused`, `desk_deleted`, `run_failed` or the model kind the run failed with, D-957; a silent-OK run keeps its own wake or schedule row instead; read by `server/work/delivery-endings.ts` for the work row, the schedule row and the bot's Details, D-1025, D-1026) | unique `(source,sourceId)`, which is the key (D-506) | `server/work/delivery-receipts.ts` |
| `webhook_triggers` | `id` PK, `botId`, `chatId`, `account`, `label`, `prompt`, `authMode`, `headerName`, `filterJson`, `debounceSeconds`, `trustedSource`, `enabled`, `revision`, `testCaptureUntil`, `lastDeliveryAt`, `lastWakeAt`, `wakesJson`, `created`, `updated`, `sourceKind` (`webhook` or `composio`), `composioSlug`, `composioConnectionId`, `composioRemoteAccountId`, `composioTriggerId`, `composioConfigJson` — inbound webhook and Composio app trigger definitions (D-1209, [07](07-work-and-autonomy.md)). Encrypted per-trigger signing secrets live in `provider_keys`. Kept on conversation clear (`KEPT` in `server/store/table-classification.ts`); cascades child tables on bot deletion (`PARENTS` in `server/store/owned-rows.ts`) | PK; `(botId,created DESC)`; `(sourceKind,composioTriggerId,composioSlug)` | `server/work/webhooks/webhook-store.ts` |
| `webhook_requests` | `requestId` PK, `triggerId`, `fingerprint`, `created` — idempotency table for trigger creation | PK | `server/work/webhooks/webhook-store.ts` |
| `webhook_deliveries` | `id` PK, `triggerId`, `deliveryKey`, `entityKey`, `status` (`accepted`, `filtered`, `debounced`, `dispatched`, `delivered`, `quiet`, `failed`, `test_captured`), `httpStatus`, `headersJson` (redacted), `payloadPreview`, `payloadJson` (capped at 64 KiB), `matchReason`, `runId`, `wakeId`, `error`, `receivedAt`, `processAfter`, `processedAt` — durable inbox and delivery audit log (at most 200 rows retained per trigger, D-1209) | PK; unique `(triggerId,deliveryKey)`; `(triggerId,receivedAt DESC)`; `(status,processAfter)` | `server/work/webhooks/webhook-deliveries.ts` |
| `webhook_trusted_tasks` | `taskChatId` PK, `triggerId`, `deliveryChatId`, `created` — records task chats admitted under an explicit `trustedSource` webhook trigger so policy treats them as scheduled roots instead of untrusted initiatives (D-1209) | PK | `server/work/webhooks/webhook-deliveries.ts` |
| `workspace_quiet_hours` | `account` PK, `windowsJson`, `revision`, `updated` — shared per-account quiet windows enforced across daily plans and unattended work wakes (D-1235, D-1245) | PK | `server/work/heartbeat/heartbeat-store.ts` |
| `bot_heartbeats` | `botId` PK, `account`, `state`, `intervalMinutes` (default `1440`), `nextBeatAt`, `morningTime`, `quietWindowsJson`, `ownerQuietWindowsJson`, `stateBeforePause`, `reason`, `agenda`, `agendaRevision`, `orientationDone`, `dailyRole`, `consecutiveSilent`, `consecutiveFailures`, `quotaHoldUntil`, `pausedByOwner`, `lastBeatAt`, `lastPlanDay`, `pendingDeliveryJson`, `lastOutcome`, `lastSummary`, `lastSummaryTainted`, `lastFingerprint`, `siblingChangeId`, `updated` — daily dream-and-plan state, separate owner and bot quiet windows, local-date cap, and durable quiet-hours delivery queue (D-1235, D-1245) | PK; `(state,pausedByOwner,nextBeatAt)`; `(account,state)` | `server/work/heartbeat/heartbeat-runs.ts`, `heartbeat-history.ts` |
| `heartbeat_runs` | `id` PK, `botId`, `account`, `dueAt`, `trigger`, `deskChatId`, `taskChatId`, `runId`, `status`, `verdict`, `summary`, `tainted`, `error`, `failureSignature`, `created`, `finished` — daily plan execution history with delivery taint tracking (D-1235, D-1245) | PK; unique `(botId,dueAt)`; `(account,created DESC)`; `(botId,created DESC)`; `(taskChatId)`; `(deskChatId)`; `(status)` | `server/work/heartbeat/heartbeat-runs.ts`, `heartbeat-history.ts` |
| `heartbeat_dedupe` | `botId`, `dedupeKey`, `cooldownUntil`, `lastSentAt`, `tainted` — 24-hour delivery duplicate suppression independent of prompt visibility (D-1235, D-1245) | PK `(botId,dedupeKey)` | `server/work/heartbeat/heartbeat-history.ts` |
| `heartbeat_outcomes` | `runId` PK, `verdict`, `summary`, `dedupeKey`, `cooldownMinutes`, `nextIntervalMinutes`, `nextBeatAt`, `reason`, `tainted`, `created` — structured outcome record required before a daily plan posts to chat (D-1235, D-1245) | PK | `server/work/heartbeat/heartbeat-history.ts` |

Work items are the ledger and `run_outcomes` is how a run advances it; both are bot-scoped and readable only in the bot owner's private chat ([07](07-work-and-autonomy.md)). `wake_runs`' unique `(workItemId,dueAt)` is the whole replay guarantee: one wake per due time, ever. A schedule's occurrence id is derived from the due instant, so a crash after submit reconciles instead of firing twice (D-169). `delivery_receipts` is the table that makes "delivered once, with a typed failure if it failed" checkable rather than inferred from a journal entry (D-404). Its key is `(source, sourceId)`: `sourceId` is the idempotency key of the delivering run, and `chatId` with `targetEntryId` name the target (D-506).

### Memory, knowledge, constraints, proposals and dream

| Table | Key fields | Indexes/uniqueness | Written by |
|---|---|---|---|
| `knowledge_index` | `id` PK, `botId`, `revision`, `record` (JSON) | PK | `knowledge.mjs` |
| `dream_staging`, `dream_receipts`, `dream_rollbacks` | the staged copy of one dream pass by `jobId`, one row for each note it published with the file hash, and where the previous copies are until `expiresAt` (D-389, [11](11-dream.md)) | `jobId` PK; `(jobId,noteId)` PK; `jobId` PK | `dream.ts` |
| `knowledge_fts` | FTS5 over `id`, `bot_id`, `title`, `tags`, `body` with `bm25` weights 0/0/8/4/1 (D-388; schema in [10](10-memory.md)); active notes only | derived, rebuilt at boot and with each publish | `knowledge.mjs` |
| `about_you` | `id` PK, `account`, `text`, `category`, `pinned`, `origin`, `botId`, `chatId`, `entryId`, `created`, `confirmed`, `removedAt`, `revision`, `quote`, `forgottenAt`, `noteId`, `noteRevision` (D-1163) | `(account)` | `about-you.ts` |
| `about_you` (target columns) | `claimType`, `confidenceBasis`, `sensitivityClass`, `quote`, `scope`, `status`, `lastUsedAt`, `lastUsedBy`, `erasedAt` (target, [10](10-memory.md)) | `(account)` | target |
| `about_you_history` | `(entryId,revision)` PK, `account`, `text`, `category`, `changedAt` ([10](10-memory.md)) | PK | `about-you-corrections.ts` |
| `about_you_settings` | `account` PK, `enabled` | PK | `about-you.mjs` |
| `about_you_actions` | `(account, actionId)` PK, `fingerprint`, `result` | PK | `about-you.mjs` |
| `constraints` | `id` PK, `botId`, `account`, `text`, `kind`, `source`, `status`, `revision`, `created`, `updated`, `targetKind`, `targetId` | `(botId,account,status,updated)`; ≤20 active | `constraints.ts` |
| `constraint_actions` | `taskId` PK, `fingerprint`, `result` | PK | `constraints.ts` |
| `memory_proposals` | `id` PK, `botId`, `account`, `chatId`, `kind`, `changeJson`, `evidence`, `sourceIds[]`, `sensitivity`, `scope`, `origin`, `status`, `expiresAt`, `dedupeKey`, `createdAt`, `decidedAt`, `decidedBy`, `blockSalt`, `blockHash` (D-217, D-1006; defined in [10](10-memory.md)). Current code: `kind: profile` rows only, written by `server/memory/memory-proposals.ts`; `origin` is `dream` or `helper` (D-1046). A decided row keeps no words, no chat and no source ids; `chatId` is `''` after a decision. A bot's deletion removes its rows, and clearing a conversation removes the pending rows that quote it | partial unique `(account,kind,dedupeKey)` while pending; `(botId,account,status,expiresAt)` | `memory-proposals.ts` |
| `recall_records` | `id`, `chatId`, `runId`, `mode` (`auto`, `explicit` or `journal`), `query`, `results` (JSON list of `{noteId, revision, score, chars}`), `characters`, `failure`, `createdAt` (target, [10](10-memory.md)) | [10](10-memory.md) names no index | target |
| `dream_jobs` | `id` PK, `botId`, `chatId`, `requestId`, `status`, `created`, `deadline`, `authority`, `window`, `proposal`, `report`; unique `(botId,requestId)`; `account` and `audience` (target) | `(botId,created)`; partial unique one running per `(botId,audience)`, because a bot with a private desk and a group runs one pass per audience (target, D-129, [11](11-dream.md)); the shipped index allows one running job per `botId` | `dream.mjs` |
| `dream_cursors` | `chatId` PK, `cursor` | PK | `dream.mjs` |
| `dream_progress` | `botId` PK, `lastChat` | PK | `dream.mjs` |
| `dream_note_reads` | `(botId, noteId)` PK, `revision`, `readAt`, `reader`: the revision of each of the bot's own notes that dreaming last read for person facts, and the version of the reading rules it used (D-1163, D-1294) | PK | `dream-promotion.ts` |
| `dream_requests` | `(botId,requestId)` PK, `chatId`, `jobId` | PK | `dream.mjs` |
| `dream_effects` | `id` PK, `jobId`, `status`, `result` | PK | `dream.mjs` |
| `dream_settings` | `botId` PK, `enabled`, `spec`, `nextDue`, `lastDay` | PK | `dream.mjs` |
| `dream_previews` | `id` PK, `botId`, `spec`, `expires` | PK | `dream.mjs` |
| `dream_metadata` | `jobId` PK, `intent` | PK | `dream.mjs` |
| `dream_all_runs` | `id` PK, `requestId` unique, `account`, `status`, `created`, `finished` | unique request; partial unique one running | `dream-all.mjs` |
| `dream_all_items` | `(runId,position)` PK, `botId`, `status`, `jobId`, `reason` | PK | `dream-all.mjs` |
| `dream_all_previews` | `id` PK, `spec`, `bots`, `expires` | PK | `dream-all.mjs` |

The canonical note is a Markdown file, not a row; the record shape lives in [10](10-memory.md) and carries `revision`, `history[≤100]`, `blockedSources[≤1,000]`, `sources[≤100]` and `scope: private|shared` (D-206). `dream_staging` holds dream's staged copy: a pass writes a copy, verifies it against the journal and work ledger, then swaps it; `dream_rollbacks` says where the previous copy is, for a one-step undo (D-389). `knowledge_fts` and `journal_fts` are FTS5 tables with no embeddings and no vector store until an eval shows lexical misses (D-388). `memory_proposals` replaces the five fragmented pending states that shipped: one row per pending memory change, expired at 14 days, with surfaces that stay quiet per kind (D-217).

### Skills

| Table | Key fields | Indexes/uniqueness | Written by |
|---|---|---|---|
| `native_skill_versions` | `(id,version)` PK, `payload` | PK; ≤32 versions per id | `native-skills.ts` |
| `native_skill_scopes` | `scope` PK, `revision`, `value` | PK | `native-skills.ts` |
| `native_skill_audit` | `id` PK, `scope`, `revision`, `beforeValue`, `afterValue`, `created` | PK | `native-skills.ts` |
| `native_skill_runs` | `runId` PK, `botId`, `selection` | PK | `native-skills.ts` |
| `native_skill_used` | `(runId,id)` PK, `payload` | PK; ≤3 loads per run | `native-skills.ts` |
| `native_skill_calls` | `(runId,callId)` PK | PK; one row per skill tool call, so a group request can tell whose result it is (D-822) | `native-skills.ts` |
| `user_skills` | `id` PK, `account`, `slug`, `state`, `archivedFrom`, `revision`, `version`, `scope`, `created`, `updated`; unique `(account,slug)` | unique pair; ≤100 per account | `user-skills.ts` |
| `user_skill_versions` | `(skillId,n)` PK, `name`, `description`, `body`, `files`, `sha256`, `bytes`, `source`, `created` | PK; ≤100 per skill | `user-skills.ts` |
| `user_skill_audit` | `id` PK, `account`, `skillId`, `action`, `revision`, `actionId`, `detail`, `created`; unique `(account,actionId)` | unique action | `user-skills.ts` |
| `user_skill_bundle_files` | `(skillId,n,path)` PK, `kind`, `text`, `bytes`, `sha256` | PK | `skill-bundles.ts` |
| `user_skill_version_meta` | `(skillId,n)` PK, `metadata` | PK | `skill-bundles.ts` |
| `user_skill_imports` | `id` PK, `account`, `manifest`, `bytes`, `created`, `expires` | PK; ≤40 staged | `skill-bundles.ts` |
| `skill_proposals` | `id` PK, `chatId`, `botId`, `requestId`, `account`, `payload` (an `updates` entry names the skill and version a change is made from, D-1052), `status` (`pending`, `approved`, `rejected`, `expired`), `skillId`, `created`, `decided`, `expiresAt` (14 days, D-1051); unique `(chatId,requestId)` | unique pair; ≤5 pending per chat | `skill-proposals.ts` |
| `bot_routine_scripts` | `id` PK, `botId`, `account`, `name`, `description`, `code`, `version`, `sha256`, `inputExampleJson`, `stateJson`, `runCount`, `successCount`, `failureCount`, `lastRunAt`, `lastStatus`, `lastDurationMs`, `lastError`, `createdAt`, `updatedAt` (D-1248) | unique `(botId,account,name)`; `(botId,account,updatedAt DESC)`; `AFTER DELETE ON bots` trigger; ≤50 per bot and account | `server/tools/code-mode-store.ts` |
| `script_runs` | `occurrenceId` PK (the `schedule_runs.requestId`), `scheduleId`, `botId`, `chatId`, `taskChatId`, `account`, `scriptId`, `name`, `version`, `code`, `inputJson`, `stateJson`, `startedAt`, `seed`, `status`, `segment`, `activeMs`, `firstRunId`, `lastRunId`, `wakeAt`, `resultJson`, `error`, `updated` (D-1266) | `(status,wakeAt)`; `(botId,account,name,startedAt)`; `AFTER DELETE ON bots` trigger; `code` and `stateJson` are blanked when the run ends; ended rows go after 14 days |
| `script_calls` | `(occurrenceId,id)` PK, `botId`, `chatId`, `kind` (`tool`, `sleep`, `event`), `name`, `args`, `dueAt`, `seq`, `at`, `outcome` (D-1266) | the replay journal of an open script run; deleted when the run ends |
| `script_events` | `id` PK, `occurrenceId`, `botId`, `chatId`, `event`, `dataJson`, `at` (D-1266) | `(occurrenceId,event)`; events a script has not read yet; ≤100 per run; deleted when the run ends |

A skill version is immutable once written; editing appends a version. Bundled bodies are checked against their recorded hash at startup, so a shipped skill cannot silently change under the same version number (D-231). Reading a skill never executes its scripts; if a task needs a bundled script, the bot inspects it first and runs it only as a separate ordinary job on its own isolated computer under normal policy (D-807, D-917, [12](12-skills-and-procedures.md)).

### Groups

| Table | Key fields | Indexes/uniqueness | Written by |
|---|---|---|---|
| `groups` | `id` PK, `name`, `owner`, `persistent`, `created`, `lastActivity`, `botReplyAt`, `resolvedAt`, `closingSince`, `closeError`, `closeAttempts`, `revision`; `status` and `closedAt` (target; the shipped table has `archivedAt` and derives the state) | PK; `status` is `open`, `closing`, `retrying` or `archived` ([09](09-group-chats.md)) | `groups.ts`, `group-closing.ts` |
| `group_members` | `(groupId,member)` PK, `kind`, `addedBy`, `added` | PK | `groups.ts` |
| `group_messages` | `id` PK, `groupId`, `author`, `kind`, `body`, `addressed`, `requestId`, `created` | unique `(groupId,requestId)` | `groups.ts` |
| `group_cursors` | `(groupId,botId)` PK, `throughAt` | PK | `groups.ts` |
| `group_queue` | `id` PK, `groupId`, `botId`, `messageId`, `account`, `status`, `created`, `error` | unique `(messageId,botId)` | `groups.ts` |
| `group_actions` | `actionId` PK, `groupId`, `fingerprint`, `result` | PK | `groups.ts` |
| `group_reads` | `(groupId,account)` PK, `throughId`, `at` | PK | `groups.ts` |
| `group_escalations` | `id` PK, `groupId`, `chatId`, `botId`, `replyId`, `account`, `created`, `status`, `clearedAt`, `clearedBy` | unique `(replyId,account)`: a reply escalates to a person once (D-841) | `groups.ts` |
| `group_exchanges` | `id` PK, `groupId`, `openedBy`, `messageId`, `rounds`, `botMessages`, `hops`, `created` (target, D-419) | the counters of D-391, one row per exchange ([09](09-group-chats.md)) | target |

Each bot's backing thread is a `threads` row of kind `group`, hidden from the sidebar and from every list ([09](09-group-chats.md)). Group messages are the room's record; a bot's private memory is never a row here, and the prompt builder refuses to assemble it (D-213, D-391).

### Models, providers, cost and voice

| Table | Key fields | Indexes/uniqueness | Written by |
|---|---|---|---|
| `model_fallback` | `account` PK, `models` (≤4, ≤3 distinct) | PK | `model-fallback.ts` |
| `model_routes` | `account` PK, `sameModel` | PK | `model-fallback.ts` |
| `run_model_attempts` | `(runId,seq)` PK, `provider`, `model`, `outcome`, `failure` | PK | `model-fallback.ts` |
| `run_failures` | `runId` PK, `kind`, `provider` | PK | `model-fallback.ts` |
| `run_usage` | `runId` PK, `modelCalls`, `inputTokens`, `cacheReadTokens`, `cacheWriteTokens`, `outputTokens`, `firstPromptTokens` | PK | `store.ts` (`addRunUsage`), called from `metered-models.ts` |
| `model_settings` | `key` PK, `value` (workspace job→model) | PK | `model-settings.ts` |
| `model_ranking_cache` | `source` PK, `fetched`, `value` | PK | `model-rankings.ts` |
| `openrouter_settings` | `account` PK, `monthlyCapMicros` | PK | `openrouter.ts` |
| `openrouter_picker_choices` | `(account,model)` PK, `enabled`, `updated` | PK | `openrouter.ts` |
| `subscription_accounts` | `account` PK, `created` | PK | `subscriptions.ts` |
| `subscription_expiry` | `(account,provider)` PK | PK | `subscription-expiry.ts` |
| `subscription_audit` | `id` PK, `account`, `action`, `at` | PK | `subscriptions.ts` |
| `subscription_reconnect_requests` | `id` PK, `account`, `connectionId` (the account), `chatId`, `title`, `status`, `created`, `settled` | PK, one pending per `connectionId` | `reconnect-requests.ts` |
| `subscription_installation` | `id=1`, `deviceId` | single row | `subscriptions.ts` |
| `account_job_models` | `(account,job)` PK, `provider`, `model` | PK | `background-models.ts` |
| `provider_sessions` | `sessionId` PK, `chatId` | PK | `metered-models.ts` |
| `provider_keys` | `(account,provider)` PK, `version`, `iv`, `ciphertext`, `tag`, `last4`, `keyId`, `updated` — HKDF per account | PK | `provider-keys.ts` |
| `cost_events` | `id` PK, `at`, `account`, `botId`, `chatId`, `runId`, `source`, `kind`, `resource`, `quantity` (JSON), `amountMicros`, `currency`, `pricing`, `meta` | `(account,at)`, `(account,chatId,runId)`, `(botId,kind,at)` (each bot's computer time this period, read on every state read), `(runId)`, `(kind,at)`, `(chatId,kind,at)` (the last prompt of a chat, D-1171), `(at)` where `meta.via` is `owner` (owner-key sums, D-1201); append-only triggers | `costs.ts` |
| `cost_caps` | `(account,source)` PK, `monthlyCapMicros` | PK | `cost-budgets.ts` |
| `cost_fixed` | `id` PK, `account`, `name`, `monthlyMicros`, `startsAt`, `endsAt`, `created` | PK; `(account)` | `cost-budgets.ts` |
| `voice_settings` | `account` PK, `sttProvider`, `ttsEngine`, `voice`, `speed`, `autoRead`, `updated` | PK | `voice.ts` |
| `voice_provider_config` | `(account,provider)` PK, `config`, `updated` | PK | `voice.ts` |
| `connector_defaults` | `(account,provider)` PK, `email` | PK | `connectors.ts` |
| `connector_checks` | `(account,workerId,email,service)` PK, `computer`, `code` (from the connector failure list in [14](14-tools-and-connectors.md)), `message`, `fix`, `link`, `checked`, `failingSince`, `dismissedCode` — the result of the nightly real read through each connector on each computer; never what the read returned (D-667, [27](27-doctor-observability-and-evals.md)). Paired-computer `gog` failures stay in computer diagnostics and do not raise attention items when a ready App connection already covers that Google account and service (D-920) | PK | `connector-checks.ts` |

`cost_events` is append-only by trigger, because a cost row that can be edited cannot be reconciled against a provider invoice ([26](26-cost-model.md)). A free local route may be *known-unmetered by Botroom*, never "zero cost" as a claim about hardware. `run_model_attempts` keeps the actual provider and model per attempt so the reply can say which route answered (D-245).

### Execution, workers, computers and cloud

| Table | Key fields | Indexes/uniqueness | Written by |
|---|---|---|---|
| `execution_enrollments` | `hash` PK, `capabilities`, `bots`, `expires` | PK; one-use | `execution.ts` |
| `execution_workers` | `id` PK, `name`, `tokenHash`, `capabilities`, `bots`, `inventory`, `seen`, `revoked` | PK | `execution.ts`, `computer-tools.ts` |
| `execution_jobs` | `id` PK, `requestKey` unique, `botId`, `chatId`, `input`, `requirements`, `status`, `reason`, `workerId`, `generation`, `deadline`, `created`, `updated`, `result`, `principals`, `received`, `dispatchedAt`, `mode`, `requester`, `untrusted`, `labels`, `capabilityId`, `egress`, `unattended`, `workItem`, `reasonCode`, `direct` | unique request key; `(created,id)`, `(workerId,status)` (a worker's active jobs, D-1171), `(chatId,created,id)` and 3 partial indexes by status | `execution.ts` |
| `execution_jobs.labels`, `.capabilityId` | `labels` written on every job at submit (the clean label when the request read nothing) and read at dispatch; `capabilityId` written when a grant allows the job or is granted from its card, not yet at submit (D-377, D-549) | — | `execution.ts`, `policy.ts` |
| `execution_jobs.reasonCode` | typed reason from the closed list in [27](27-doctor-observability-and-evals.md) (D-466, D-834), written with the status that settles a job that did not complete; NULL while live, when completed, and on rows from before the column. `execution_jobs.reason` stays the prose beside it | — | `execution.ts`, `execution/job-reasons.mjs`, `policy.ts` |
| `execution_events` | `id` PK, `jobId`, `workerSequence`, `kind`, `payload`; unique `(jobId,workerSequence)` | unique pair | `execution.ts` |
| `execution_sessions` | `(chatId,engine,workspaceId)` PK, `workerId`, `nativeId`, `model` | PK | `execution.ts` |
| `execution_approvals` | `id` PK, `jobId`, `generation`, `workerId`, `fingerprint`, `payload`, `status`, `decision`, `acknowledged`, `review` | `(created)`, partial `(created) WHERE status='pending'` | `execution/approvals.ts`; status only through `moveStatus` (D-893) |
| `execution_file_grants` | `(workerId,botId,workspaceId,action)` PK | PK | `governance.ts` |
| `execution_todo_jobs` | `jobId` PK, `operationId` | PK | `execution.ts`, `todo-operations.ts` |
| `t3_thread_watches` | `id` PK, `threadId`, `workerId`, `workerName`, `chatId`, `botId`, `account`, `principals`, `rootRunId`, `project`, `title`, `link`, `provider`, `model`, `branch`, `previousRunId`, `status`, `settledKey`, `readyContent`, `nextCheckAt`, `failures`, `createdAt`, `updatedAt`, `expiresAt` | `(status,nextCheckAt)`, `(chatId,status)` | `server/tools/t3-code.ts`, `server/tools/t3-code-route.ts` |
| `artifacts` | `id` PK, `jobId` unique, `name`, `bytes`, `hash`, `data` (BLOB), `created` | unique job | `execution.ts`, `saved-files.ts` |
| `artifact_saves` | `artifactId` PK, `botId`, `chatId`, `entryId`, `account`, `key` unique | unique key | `saved-files.ts` |
| `computer_audit` | `id` PK, `created`, `event`, `workerId`, `workerName`, `botId`, `chatId`, `jobId`, `command`, `decision`, `reason`, `exitCode`, `actor` | PK; deduped per job+event+decision+command | `computer-access.ts` |
| `computer_settings` | `workerId` PK, `account`, `access` | PK | `computer-access.ts` |
| `computer_enrollment_settings` | `hash` PK, `account`, `access` | PK | `computer-access.ts` |
| `computer_tool_changes` | `id` PK, `workerId`, `account`, `before`, `after`, `actor`, `created` | `(workerId,id)` | `computer-tools.ts` |
| `computer_action_log` | `id`, `createdAt`, `botId`, `jobId`, `rootId`, `chatId`, `computerId`, `hostId`, `profile`, `actor` (`bot` or `person:<accountId>`), `op`, `host`, `url` (≤2,048), `target` (≤200), `decision`, `reason` (≤80), `outcome`, `revision`, `endedAt` (values and rules in [17](17-browser-and-desktop-use.md)) | `(botId, id)`; no uniqueness beyond `id` (D-1096) | `lease-actions.ts` through `cloud-action-log.ts` |
| `botroom_computers_state` | `id=1`, `version`, `data` (JSON) | single row | `server/computers/manager.ts` |
| `botroom_computers_forget` | `computerId` PK, `requestedAt`, `outcome` (`forgotten`, `not_found`, `refused_not_stranded`), `doneAt` | PK | `server/computers/manager.ts`, `scripts/admin/forget-stranded-computers.mjs` (D-624) |
| `botroom_computers_state` (takeover) | `controller` (`bot` or `person:<accountId>`), `controllerRevision`, `takenOverAt`, `handedBackAt`, `waitingReason` (target, D-381) | — | target |
| `cloud_bindings` | `id` PK, `requestKey` unique, `chatId`, `botId`, `rootId`, `lease`, `created`, `owner` (`1` for person-initiated bindings checked by `stopWorkSuperseded`, `0` for bot-initiated bindings) | unique request key | `cloud.ts` |
| `cloud_checkpoint_approvals` | `id` PK, `computerId`, `jobId`, `generation`, `expires`, `used` | PK | `cloud.ts` |
| `cloud_cancelled_roots` | `rootId` PK | PK | `cloud.ts` |
| `cloud_binding_requesters` | `id` PK (the binding id), `account` | PK | `cloud.ts` |
| `cloud_budget_limit` | `id=1`, `minutes` | single row | `governance.ts` |
| `cloud_monthly_limit` | `id=1`, `minutes` | single row | `governance.ts` |

`execution_jobs` is the coordinator's only durable statement that work was handed to a computer, and its `requestKey` uniqueness is what makes a duplicate dispatch return the same answer (D-294). `direct` is `1` only for person-submitted direct jobs (`POST /api/v1/chats/:chatId/jobs`) and `0` for bot-initiated jobs; `stopWorkSuperseded` checks `direct = 1` alongside `cloud_bindings.owner = 1` so work emitted by an uncancelled run cannot block retrying its Stop. `labels` is written on every job at submit from the request's labels, so a job keeps the class it was admitted with, and a missing label decides as untrusted/private. `capabilityId` is written when a grant allows the job, not at submit (D-377, D-549). A paired computer's job has no proxy, so its crossing is attributed in the coordinator; a bot computer's proxy attributes each tunnel to its lease and grant with a per-lease token (D-578). Takeover is state on the computer lease, not a separate lease: `controller` moves to `person:<accountId>` with a bumped `controllerRevision`, the bot's next action is refused `controller_is_person` and waits in `waiting_controller` without failing its job, and handing back returns control in one audited state change (D-381, [17](17-browser-and-desktop-use.md)). `computer_audit.actor` records `person:<accountId>` for the duration.

### Trust: labels, capabilities, usage and the destination ledger

| Table | Key fields | Indexes/uniqueness | Written by |
|---|---|---|---|
| `run_labels` | `rootRunId` PK, `integrity`, `confidentiality`, `sources` (JSON `{kind,id,name,at,url?}`, deduped by `kind\0id`; `url` is kept only when it is `https:` and at most 2,048 characters, D-476), `markedAt` | `(markedAt)` | `store.ts` (`markLabels`) |
| `standing_tainted` | `kind` (`agenda`, `reason`, `labels`, `work`, `note`), `id`, `markedAt`, `confidentiality` (`public`, `private`, or `secret`, default `'private'`) — tracks standing text, work items, and notes written by untrusted runs alongside the writer's confidentiality so later reads restore the writer's confidentiality instead of forcing `'private'`. New marks store `private` at most (D-1241, D-1247, D-1308) | PK `(kind,id)` | `server/trust/standing-taint.ts` |
| `run_given_addresses` | `(rootRunId,kind,value,origin)` PK, `kind` (`address` or `host`), `value` (the exact address, ≤2,048 characters, or a registrable host that the owner named or pointed at), `origin` (`typed`, `tab`, `search` or `link`), `created` — the given-address set of a request. The runtime writes it from its own parse, never from a tool result or the model (D-677, [18](18-trust-and-egress.md)) | PK; `(created)` | `given-addresses.ts` |
| `capabilities` | `id` PK (`cap_<uuid>`), `account`, `botId` (a bot id, or `'*'` for every bot of `account`, D-475), `sink`, `scope` (JSON, closed keys), `dataClass`, `createdAt`, `expiresAt`, `revokedAt`, `createdBy`, `lastUsedAt` | `(account,botId,sink,revokedAt,expiresAt)` | `policy.ts` |
| `capability_usage` | `id` PK, `capabilityId`, `jobId`, `host`, `method`, `bytes`, `decision`, `createdAt` | `(capabilityId,createdAt)`, `(jobId)`; dedupe per capability+job+decision | `policy.ts` |
| `egress_audit` | `id` PK, `createdAt`, `jobId`, `workerId`, `botId`, `chatId`, `host` (≤253), `method`, `bytes`, `decision`, `capabilityId`, `reason` (≤80) | `(createdAt)`, `(botId,createdAt)` | `policy.ts` |
| `trust_settings` | `id=1`, `enabled`, `revision`; no longer a switch, only the mark that boot cut the database over, kept so an older release rolled back runs trust v2 (D-549) | single row | `policy.ts` (`cutOver`) |
| `credential_bindings` | `id` PK, `account`, `botId`, `secretName`, `field`, `hosts`, `methods`, `header`, `location`, `mode`, `scheme`, `username`, `bodyField`, `created`, `updated`, `createdBy`, `revokedAt` (target, D-378; defined in [20](20-credentials-and-vault.md)) | `(account,botId)`; `hosts` is a list of 1–3 exact hosts, so no index is unique per host (D-452) | target |

Labels are written only by the coordinator from its own record of what the run touched, never from tool output or model text (D-326); failed or unexecuted reads that returned no outside content do not mark the run (D-914). `run_labels` is one row per root run: a later read joins and appends a source, and the row is deleted with the run (D-359). `run_given_addresses` is keyed by the same root, so a later slice of a task keeps the set (D-689); there is no 20-read cap on search-given reads (D-680, D-714). A capability is authority over a destination and carries no secret; `secret` is not a grantable data class (D-328). `credential_bindings` is the target that lets a bot computer hold a placeholder while the worker-owned proxy substitutes the value at the host, with TLS termination only for hosts named here (D-378).

### Policy, cards and preference audit

| Table | Key fields | Indexes/uniqueness | Written by |
|---|---|---|---|
| `policy_state` | `id=1`, `revision` | single row | `policy.ts` |
| `policy_rules` | `id` PK, `rule` (JSON: scope, botId, action, decision, program/command/hostPath/recipients/hosts, `exact`), `created` | PK | `policy.ts` |
| `policy_audit` | `id` PK, `revision`, `event`, `payload` (before/after), `created` | PK | `policy.ts` |
| `policy_cards` | `id` PK, `chatId`, `requestKey` unique, `fingerprint`, `revision`, `payload` (≤16 KiB, D-449), `status`, `deadline`, `created` | unique request key; `(status)`, `(created)`, `(chatId,created)`; ≤100 pending, then `approval_backlog` (D-451) | `policy.ts`, `knowledge.mjs`; status only through `moveCards`, which writes with `moveStatus` (D-893) |
| `policy_outcomes` | `cardId` PK, `result` | PK | `policy.ts` |
| `policy_card_settled` | `cardId` PK, `settled` | PK; filled by a trigger on status change | `policy.ts` |
| `policy_card_dwell` | `cardId` PK, `dwellMs` (a duration, never content, D-347) | PK; written when a decision carries `dwellMs` | `policy.ts` |
| `policy_settings` | `id=1`, `autoReview` | single row | `policy.ts` |
| `preference_audit` | `id` PK, `setting`, `beforeValue`, `afterValue`, `actor`, `created` | `(setting,id)` | `store.ts`, called by `preferences.ts` |
| `workspace_settings` | `id=1`, `timezone` | single row | `store.ts`, `preferences.ts` |
| `view_settings` | `account` PK, `nerdView` (0 or 1; no row means off), `updated` — the Nerd view switch of one account. It changes what the conversation shows and nothing else (D-673, [05](05-workspace.md)) | PK | `view-settings.ts` |

A card's fingerprint is `sha256(JSON.stringify({chatId,payload,deadline}))`: the same request key with a different fingerprint throws "Changed action requires a fresh review" instead of applying a stale decision (D-342). Any mutation of rules, auto-review, access or a capability (a revocation) invalidates pending and approved cards (D-333, D-523). `preference_audit` doubles as the revision source for schedules and settings, which is why it has a `(setting,id)` index.

### Vault and credential requests

| Table | Key fields | Indexes/uniqueness | Written by |
|---|---|---|---|
| `vault_secrets` | `id` PK, `account`, `name`, `label`, `purpose`, `fields`, `uses` (≤8 hosts, ≤8 programs), `bots` (`'*'` or ids), `version`, `created`, `updated`, `lastUsed`; unique `(account,name)` | unique `(account,name)` | `vault.mjs` |
| `vault_values` | `(secretId,field)` PK, `iv`, `ciphertext`, `tag` — AES-256-GCM, AAD = `account\0secretId\0name\0field` | PK | `vault.mjs` |
| `vault_retired` | `id` PK, `account`, `secretId`, `name`, `field`, `secret`, `iv`, `ciphertext`, `tag`, `until` | purged 15 minutes after replace/delete | `vault.mjs` |
| `vault_audit` | `id` PK, `created`, `account`, `event`, `name`, `botId`, `chatId`, `jobId`, `detail` | PK | `vault.mjs` |
| `credential_requests` | `id` PK, `chatId`, `requestKey` unique, `fingerprint`, `runId`, `rootRunId`, `deadline`, `account`, `botId`, `kind`, `payload`, `status`, `actionId`, `autoFillResult`, `created` | unique request key | `credential-requests.ts` |

A value never leaves the vault into a transcript, a card payload or a model prompt; `{{secret:name}}` is substituted at dispatch and redacted on the way back (D-351). The retired row exists so a replace during a 10-minute job cannot break the job, then it is purged, which is why the window is 15 minutes ([20](20-credentials-and-vault.md)).

### Push and attention

| Table | Key fields | Indexes/uniqueness | Written by |
|---|---|---|---|
| `attention_events` | `id` PK, `chatId`, `messageKey`, `kind`, `timestamp`; unique `(chatId,messageKey)` | unique pair | `attention.ts` |
| `attention_events` (target columns) | `deskChatId`, `journalEntryId`, both nullable (target, [24](24-attention-and-notifications.md)) | — | target |
| `attention_reads` | `(accountId,eventId)` PK | PK | `attention.ts` |
| `failure_seen` | `(accountId,runId)` PK | PK | `attention.ts` |
| `push_vapid` | `id=1`, `version`, `publicKey`, encrypted private half (`iv`, `ciphertext`, `tag`), `created` | single row | `push.ts` |
| `push_subscriptions` | `endpoint` PK, `account`, `sessionContext`, `p256dh`, `auth`, `label`, `created`, `lastSuccess`, `legacyUntil` | PK; `(account)`; `(sessionContext)`; ≤10 per account | `push.ts` |
| `push_sent` | `key` PK, `created` | PK; kept 30 days | `push.ts` |
| `push_devices` | `id` PK, `account`, `sessionContext`, `token`, `voipToken`, `environment` (`sandbox` or `production`), `platform` (`ios` or `macos`), `bundleId`, `appBuild`, `label`, `createdAt`, `lastSeenAt`, `lastSuccessAt` (D-109; routes in [the APNs guide](../native-apps/apns-server.md)) | unique `token`, unique `voipToken` | `devices.ts` |
| `push_muted_bots` | `(account, botId)` PK, `createdAt` | PK | `bot-notifications.ts` |

Attention rows are presentation metadata: they never rewrite a transcript, run or authority row (D-056). Push carries the bot's name, the message and a link (D-1221); [24](24-attention-and-notifications.md) has the payload. On the web `kind` is `needs-you`, `escalation`, `result` or `test`, and APNs says `input` for `needs-you` (D-511, D-693). It is encrypted per device, because a lock screen is the least private surface in the product (D-185).

### Doctor

| Table | Key fields | Indexes/uniqueness | Written by |
|---|---|---|---|
| `doctor_cases` | `id` PK, `chatId`, `account`, `status`, `kind`, `attempts`, `nextAt`, `runId`, `reason`, `created`, `updated`, `provider` | `(chatId,status)`, partial `(nextAt)`, `(runId)`, `(updated)` | `doctor.ts`, `doctor-judge.ts`, `doctor-retention.ts` |
| `doctor_case_refs` | `caseId` PK, `ref` (128-bit hex) | unique `ref`; filled by trigger, backfilled at startup | `doctor.ts` |
| `doctor_events` | `id` PK, `caseId`, `account`, `at`, `type`, `detail` | `(at)`, `(caseId,id)` | `doctor.ts` |
| `doctor_settings` | `id=1`, `enabled` | single row | `doctor.ts` |
| `doctor_nightly` | `id=1`, `time` | single row | `doctor-nightly.ts` |
| `doctor_judgements` | `runId` PK, `caseId`, `botId`, `decision`, `reason`, `at` | PK; one per failure | `doctor-judge.ts` |
| `doctor_judge_calls` | `botId` PK, `night` | PK; one call per bot per night | `doctor-judge.ts` |

The page and API never expose a case id, only `ref`, so a link cannot be walked to another case. Statuses and reasons are the fixed lists in [27](27-doctor-observability-and-evals.md); retention is 90 days for closed cases and 365 for audit rows (D-037).

### Library and saved files

| Table | Key fields | Indexes/uniqueness | Written by |
|---|---|---|---|
| `library_links` | `id` PK, `account`, `botId`, `chatId`, `entryId`, `url`, `name`, `source`, `created`, `removed`; unique `(account,botId,url)` | unique triple | `library-links.ts` |
| `library_hidden` | `(account,artifactId)` PK, `created` | PK | `library-links.ts` |
| `artifact_saves` | `artifactId` PK, `botId`, `chatId`, `entryId`, `account`, `key` unique | unique key | `saved-files.ts` |
| `created_items` | `id` PK, `rootRunId`, `botId`, `account`, `chatId`, `tool`, `itemRef` (the item's id at its provider, never its content), `createdAt`, `deletedAt` — one row for each item a `creates: own-private` tool made. The runtime reads it to tell a write to an item this request created from a write to an item that existed before, and the Library reads it for Delete and "Delete everything this request made" (D-678, D-680, D-690, [14](14-tools-and-connectors.md)) | `(rootRunId)`, `(account,botId,createdAt)` | `connector-reads.ts` |

| `pages` | `id` PK (128 random bits), `botId`, `account`, `chatId`, `title`, `visibility` (`owner`, `household`, `network`, `public`), `currentVersion`, `keep`, `expiresAt`, `created`, `updated`, `removed`, `removedReason` (`deleted`, `expired`), `fromCall` (the `show_html` call a person made it from) — built except `public` (rung 3c); the row of a removed page stays so its link answers (D-582, D-583, [14](14-tools-and-connectors.md)) | `(account,botId,updated)` | `pages.ts` |
| `page_versions` | `(pageId, version)` PK, `entryId` (unset today), `runId`, `marked`, `scriptsOnBy`, `scriptsOnAt`, `files`, `bytes`, `hash`, `created` — the bytes are files under `DATA_DIR/pages/<id>/<version>/`, in every backup (`ops/release/activate.sh`) and removed by the reset script (D-584) | PK | `pages.ts` |
| `page_grants` | `tokenHash` PK, `pageId`, `version`, `account`, `kind` (`handoff`, `cookie`, `content`), `expires` — a handoff grant works once. Built: `pages.ts` | `(pageId)`, `(expires)` | `pages.ts` |
| `page_audit` | `id` PK, `at`, `account`, `botId`, `pageId`, `version`, `event` (`publish`, `visibility`, `scripts_on`, `scripts_off`, `delete`, `expire`), `detail` (the mode, never content), `actor` (`bot`, `person`, `system`); kept 365 days. Settings → Safety reads it as `pageAudit` | `(account,at)` | `pages.ts` |
| `page_settings` | `account` PK, `expiryDays` (7, 30 or 90): the default life of a page. A chosen setting, so a reset keeps it | PK | `pages.ts` |
| `email_inline_images` | `token` PK (64-hex random token), `owner`, `chatId` nullable, `png` BLOB, `createdAt`, `expiresAt` (90-day TTL, <= 2,000 rows, D-1269) — serves Composio-only `gmail_send` and `gmail_create_draft` `inlineImages` at `/m/<token>.png`; never populated on `secret`-tainted runs | `email_inline_images_expires` on `(expiresAt)`; cleared on conversation clear (`conversation-clear-tables.ts`) | `server/connectors/managed/gmail-inline-images.ts` |

A saved artifact copies the bytes into `artifacts` with an `artifact_saves` row; a library link keeps only an address, because the person wanted the reference and not a second copy of the page.

### The worker's own journal

| Table | Key fields | Indexes/uniqueness | Written by |
|---|---|---|---|
| `jobs` | `id` PK, `generation`, `status`, `result`, `sequence`, `acked`, `events_truncated` | `(acked,status)` | `workers/agent.mjs` |
| `events` | `(job_id,sequence)` PK, `message` | PK | `workers/agent.mjs` |
| `sessions` | `id` PK, `engine`, `cwd`, `model` | PK | `workers/agent.mjs` |
| `approvals` | `id` PK, `job_id`, `generation`, `fingerprint`, `request`, `deadline`, `decision` | PK | `workers/agent.mjs` |
| `retired_jobs` | `id` PK, `generation`, `originalStatus`, `resultHash`, `result` | PK | `workers/journal.ts` |

A worker's receipt is committed before it spawns, so a duplicate dispatch returns the stored answer and never runs twice (D-294). Retention keeps the newest 256 acknowledged details; compacted operations keep an id/generation marker and a result hash forever, and answer `needs_review` rather than inventing a result. This database is not part of the coordinator's backup set and is restored only with its worker ([15](15-computers-and-workers.md)).

## Content versus configuration

A workspace reset removes content and preserves the person's configuration. Some tables contain both. For example, policy keeps workspace-wide rules and removes rules for deleted bots. The cost ledger survives so deletion cannot hide spend (D-127).

[The table classification](../../server/store/table-classification.ts) owns these decisions. [The reset test](../../test/scripts/admin-reset.test.ts) checks that each table in a booted workspace has one classification. The reset command refuses an unknown table. Bot deletion also follows references that the table classification cannot describe. [Bot deletion](04-bots-and-faces.md) owns that cascade.

## Every retryable write carries an idempotency key

A repeated request returns the first answer; a repeated request with different content is a conflict (D-050). Every write path that can be retried by a person, a client, a crash or a sweep has a key.

| Path | Key | A repeat with the same key |
|---|---|---|
| Message submit | `runs` unique `(chatId, requestId)` + `input_receipts` unique `(chatId, requestId)` | returns the same run and receipt; the token replays the Pi submission |
| Steering | `steering_receipts` unique `(chatId, requestId)` | replays the stored submission, never sends twice |
| v1 operation | `chat_operation_identities` + `chat_operation_references` (chat submit, dream) or `application_operation_receipts` (approval, stop), keyed `(account, operationId)` | returns the original receipt; a different `payloadHash` is `idempotency_conflict` |
| Provider dispatch | `operation_request_dispatches` claimed key | refused and latched `unknown`, never re-dispatched into a duplicate effect. A request refused before it was sent has no claim (D-1299) |
| Approval card | `policy_cards.requestKey` + fingerprint | same fingerprint returns the card; a changed action is "Changed action requires a fresh review" |
| Card decision | `policy_outcomes` per card | an identical answer returns the record and applies nothing |
| Execution job | `execution_jobs.requestKey` | returns the existing job; the worker returns its stored receipt |
| Job event | `execution_events` unique `(jobId, workerSequence)` | ignored as a duplicate |
| Schedule occurrence | id = `schedule-<scheduleId>-<due>` | one occurrence per due instant |
| Schedule create | `schedule_requests` requestId + fingerprint | returns the schedule, `replayed: true` |
| Wake | `wake_runs` unique `(workItemId, dueAt)`; partial unique `(watchId, fingerprint)` | one wake per due time and per changed fingerprint |
| Work item create/update | partial unique `dedupeKey`; `work_item_actions` per task | returns the existing item, no revision bump on a no-op |
| Constraint write | `constraint_actions` per task id + fingerprint | returns the first result |
| Knowledge save | note `expectedRevision` | a stale revision fails instead of overwriting |
| About you | `about_you_actions(account, actionId)`; text dedupe | returns the first result; saying it again bumps `confirmed` |
| Dream pass | `dream_jobs` unique `(botId, requestId)`; `dreamReceipt` per note | replay of a validated plan is idempotent |
| Skill draft | `skill_proposals` unique `(chatId, requestId)` | a dropped response does not duplicate |
| Skill save | `user_skill_audit` unique `(account, actionId)` | returns the first result |
| Sharing | `sharing_actions.actionId` + fingerprint | returns the first result |
| Import | `user_skill_imports` staged row | one staged import per upload |

Two rules make this list work. A key includes everything that changes authority — account, resource, model, attachment ids, approved input — so two different acts cannot share one key. And a key without a fingerprint is not enough: `requestKey` alone answers "did this run", not "did this exact act run".

## Deletion cascades from the schema

- **Bot deletion forgets the bot's computers and homes on every host** (D-399). The route is owner-only, requires the exact bot name typed, stops the bot's chats first, removes knowledge notes before the bot row, calls `cloud.forgetBot` on every host (queued for an offline host) and keeps the append-only `cost_events`. Reason: deletion that leaves a container, a home volume or a proxy network has not deleted the bot's access.
- **The cascade is derived from the schema.** Every table with a `botId` or `chatId` column is swept, so a new table joins deletion by construction ([04](04-bots-and-faces.md)). Rows that reach the bot another way go in the same transaction: rows keyed by the bot's runs, jobs, cases, cards, schedules and computer bindings (`server/store/owned-rows.ts`), and rows that carry its id inside a setting key, a JSON list or a receipt (`server/bots/bot-references.ts`). The append-only `cost_events` and the audits `policy_audit`, `sharing_audit` and `user_skill_audit` keep the id and never the name (D-935). A test that fills a row naming the bot in every table fails on a table the sweep misses (`test/bots/bot-deletion-references.test.ts`).
- **A bot's conversation can be cleared without deleting the bot.** Clearing deletes the transcript and its journal and keeps the bot, its memory, knowledge, schedules, work items and computer; the export is offered before the button (D-805). Deleting the bot also exports first, and the confirmation names what is lost (D-127).
- **Erasure keeps the operation identity and nothing else.** `chat_operation_identities` holds `(account, operationId)` forever so a deleted effect cannot be replayed into a new one; nothing else about the operation survives (D-052).
- **Forget leaves a tombstone; erase is a separate published operation.** A forgotten note is a body-free private tombstone with blocked sources, because a paraphrase would otherwise be recaptured. Erase hard-deletes and redacts derivatives, leaving a salted-hash tombstone with reason and timestamp (D-204, D-216).
- **Group close is not deletion.** A quiet group is dreamt, then archived; memory stays and any member can restore it (D-183).
- **Removing a person revokes access at once.** Share rows go, their sessions end, their receipts and attention rows stay theirs, and nothing is transferred implicitly (D-355). They keep a read-only record of their own conversations and nothing of the other person's (D-456).
- **Account deletion is not a product feature.** Two accounts at most and unrelated people get separate deployments; the operator retires a deployment instead of building tenancy (D-354).

What the person is promised, in the two places it matters: the delete dialog names what is lost and offers export before the button, and the erase dialog states the windows plainly — out of prompts at once, indexes within a day, derived text within seven, backups within 30. Both are short because they are read at the worst moment to be vague, and the exact wording belongs to [05](05-workspace.md).

## Retention is published per store, and nothing expires silently

Retention is published per layer and nothing expires silently (D-205). Each row needs an owner that enforces it; where the sweeper does not exist, the table says so.

| Data | Default | Enforced by |
|---|---|---|
| Journal entries, episodes | 90 days to 2 years, default 1 year, configurable per account (D-205) | hourly sweep `sweepJournal`, one year, one workspace value, tombstone in `journal_pruned` (D-1057) |
| Compactions, checkpoints | life of the conversation; superseded records retained | conversation or bot deletion |
| Knowledge notes | until superseded or forgotten; tombstones count against 500 | note lifecycle, not a TTL |
| About you | until changed, removed or erased | no TTL |
| Constraints | until retired or invalidated | no TTL |
| `memory_proposals` | `expiresAt` at 14 days; accepted and expired rows kept 90 days; a rejected row keeps no words and goes after 90 days; its block is a salted hash in `about_you_blocked`, beside Forget's (D-1006) | expiry on read, and the retention sweep (`sweepRetention`, `MemoryProposals.expire`) |
| Schedule occurrences | newest unsent kept; older than 24 h `missed` | 2 s scheduler tick |
| `run_labels` | deleted with the run | run end (target) |
| `run_given_addresses`, `run_done_when` | deleted with the run, as `run_labels` is | run end (target) |
| `created_items` | until its bot is deleted or the workspace is reset | bot deletion and reset |
| `connector_checks` | the latest result for each connector and computer; replaced by the next check | nightly check |
| Revoked capabilities | tombstoned (`revokedAt`); deleted only with their bot or by a workspace reset | revocation |
| `capability_usage`, `egress_audit` | 90 days | hourly sweep (`trust-retention.ts`) |
| `computer_audit` | 90 days (target) | nightly sweep (target) |
| `computer_action_log` | 90 days ([17](17-browser-and-desktop-use.md), D-1086) | hourly sweep (`trust-retention.ts`) |
| `vault_audit` | 90 days ([20](20-credentials-and-vault.md)) | hourly sweep (`trust-retention.ts`) |
| Attention events | 90 days; reads with their event; an event with no timestamp stays | hourly sweep, first run 10 minutes after start (`Attention.expire`, D-838) |
| `activity` (one-line tool log) | 90 days (target, D-403) | sweep (target) |
| Doctor closed cases | 90 days; audit rows 365; open cases never | nightly sweep (D-037) |
| `push_sent` | 30 days | sweep |
| Unlinked attachments | 24 hours | hourly + startup cleanup |
| Linked attachments | 30 days from the last successful link | hourly + startup cleanup |
| `vault_retired` | 15 minutes after replace/delete | purge on next vault write |
| Operation receipts | terminal receipts at least 30 days; unknown and unsettled receipts longer; compacted replay markers for the life of the deployment (target, Q19, [23](23-application-contract.md)) | sweep (target) |
| Worker journal | newest 256 acknowledged; markers forever | `JournalRetention` |
| Release backups | the newest 10, and one a day for 14 days; a backup a person made stays (D-650) | release pipeline |
| `cost_events` | kept; deleted only with the workspace | append-only |

Pruning the journal is the one retention that touches the record. The sweep drops entries older than the window, never the newest entry of a chat, and never edits an entry in place. It writes no cold export: a removed entry leaves a tombstone of its id, its chat and the day it went (D-1057). A citation into a range that a cut covered opens the original entry, because a cut removes nothing from the journal (D-670). A citation into a pruned range says it was removed and when. Compactions and checkpoints stay for the life of the conversation ([06](06-the-conversation.md), [10](10-memory.md)). [06](06-the-conversation.md) still says the journal lives as long as the conversation; D-205's published window outranks that sentence for entries, and "never rewritten" still holds because pruning is deletion under a stated window, not an edit.

A retention number is a product statement, not an implementation detail: Settings shows it beside the store it applies to, and a change to one is a decision-log entry.

## Privacy between two accounts

The workspace holds at most two people who trust each other; this is privacy, not tenancy (D-354).

- **Every list query filters before it returns.** Bots and one-to-one chats are visible to their owner until explicitly shared; a row with no ownership entry fails closed to the workspace owner alone (D-355).
- **The audience is stored, not inferred.** `audience` is `account:<id>` or `group:<id>`; a chat's audience decides which prompt blocks may be assembled, and the prompt builder refuses private blocks for a shared or group audience ([09](09-group-chats.md)).
- **Capabilities, audits and grants are filtered by bot visibility.** A capability for another account's bot is invisible, and granting one is refused at the route and again in `grantCapability` (D-338).
- **Per-account stores never mix.** About you, provider keys and subscriptions, voice settings, cost caps, push subscriptions, attention receipts, secrets, model fallbacks and computers are keyed by account. A background job bills and authenticates as its requester, and a mixed audience is refused rather than assigned one person's credential (D-356). A member's call on the owner's key is recorded against the member with `meta.via = 'owner'`; the owner's per-service "Household can use this" switch is `household_sharing_off` (D-646).
- **A delegated thread is visible only to someone who can see every bot between it and the root.** Otherwise a share of a bot would leak the delegating conversation.
- **Computers belong to the account that added them.** Only that account changes access, revokes grants or decides their cards (D-281).
- **Rules never cross accounts.** No rule may apply across accounts or skip review; the account-scoped "all my bots" secret audience names who may reference a secret, and every use still passes secret-use review (D-394).
- **The owner's workspace-wide powers are listed, not general.** Auto-review, trust, all-bot rules, workspace models, fixed costs and skills for every bot are owner-only actions, audited as preference or policy changes (D-338).
- **Refusals are indistinguishable from absence.** Another account's secret reports exactly like a missing one (D-348); a chat the asker cannot see answers 404, not 403 (D-044).
- **Two indexes exist for this reason.** `capabilities(account,botId,sink,revokedAt,expiresAt)` and `egress_audit(botId,createdAt)` keep the filtered read cheap, so visibility is not the reason a page is slow (D-058).

## The backup set

The unit of backup and rollback is the coherent set, never one file (D-059).

- **Stop the coordinator, then copy with the SQLite backup API:** `app.sqlite`, `pi.sqlite`, `access.sqlite`. A file copy of a live WAL database is not a backup.
- **Include the file stores:** `knowledge/**/*.md`, `attachments/`, the Library's retained files, `pages/`, `subscriptions/<sha256(account)>/auth.json`, `access-secret`, and any retained artifact exports.
- **Never copy `coordinator.lock` or `coordinator.lock.held`.** A restored lock blocks the restored process for no reason. The `.held` file carries no lock in its bytes, but it belongs to the runtime that made it.
- **Worker state travels with its worker:** `worker.sqlite`, `credentials.json`, the computer state directory and the egress state. A coordinator restore that loses a worker's journal turns every in-flight job into `needs_review`.
- **A backup contains the keys to everything in it.** Vault ciphertext is useless without `BETTER_AUTH_SECRET`, and with it the backup is plaintext-equivalent. Backups are encrypted at rest, off the release host, and treated as secret material; a lost `access-secret` means lost vault values, not a repair task ([20](20-credentials-and-vault.md)).
- **Restore all three databases together and inspect unsettled work before resuming.** A partial restore is not a recoverable state, and resuming with an unsettled job can double an external effect ([28](28-delivery-and-operations.md)).
- **A schema change is rehearsed on a protected copy of this set,** with empty private credential stores, before activation. The rehearsal is the proof of rule 7 in the migration section.

## Growth and the state read

A single state read issues hundreds of statements, so growth is a data-model concern rather than a query concern (D-058).

- The read stays flat because expiry happens once per snapshot, the statement cache holds 512 prepared statements, and additive indexes exist only for measured queries. One measured history: 37 ms to 205 ms over eight months of transcripts.
- A probe that must use a partial index writes the partial index's own predicate as a literal: a bound `status IN (?)` scans the table (D-1171).
- A per-chat lookup in the state read loads its table once per read, not once per chat. The privacy checks read through `privacy.view()`, which loads `chats`, `chat_owners`, `bot_owners`, `bot_shares`, `bots`, `threads` and group backing chats once, and the snapshot reads every chat's latest run in one statement. A view lives for one synchronous stretch of the read; a step after an `await` takes a new one. Measured on 221 chats: 11,210 to 4,658 statements for a desk chat read (D-1172). The per-chat model, run, cost, usage, doctor, lifecycle and attention lookups load once per read too: 4,281 to 609 statements on 221 chats (D-1185). The per-bot owner, sharee, dream settings, dream job, computer minutes and private range lookups and the per-chat title and desk preview lookups load once per read: 513 to 263 statements for the owner's account read and 439 to 266 for the second account, on 221 chats with 205k runs (D-1187). A chat read runs its synchronous stretches inside `store.reads.during`, which loads each chat row, the bot list, the policy rules and the privacy tables once and drops them on any write; a read with `transcript=none` builds no transcript: 572 to 362 statements for a chat read on the same fixtures (D-1192).
- The usage report keeps a tally per (account, timezone, month) and adds each new cost row to it on the next read: about 1.5 ms after a new event on 108k events and on 208k, where a full build took 62 ms and 530 ms. The first read after a start, and any read inside a transaction, builds it in full (D-1201). A knowledge search lists the note files once per read scope and clones only the notes it returns (D-1196).
- An index is added only with the query it serves and the measurement that justifies it. An index added "for safety" is a write cost with no reader.
- What grows without a boundary: `journal_entries`, `attachments`, `cost_events`, `activity`, `execution_events` and `doctor_events`. Each has a retention rule or a compaction rule above; a table that has neither is a defect in this document.
- What must not grow: the always-loaded prompt blocks, which are capped in characters by [10](10-memory.md) (D-201), and `state` rows, which stay per-bot and per-open-conversation rather than per-message.
- The next measured step, if a read regresses, is persisting the last indexed entry, not a speculative cache. That is the only growth remedy the code map records as planned.

## Machine representations map to canonical domain state

D-768 and [33](33-state-machines.md) preserve this document's one-owner rule.
A machine definition declares its model version. S103 selects the tested codec and any required per-domain persisted version.
Existing status and revision columns remain canonical.
A machine snapshot cannot become a second independently writable copy.

For SQL-owned state, commit its change, effect intent, and required audit evidence in the owner's transaction.
External effects run after commit through existing receipt identities.
File and worker protocols retain their own commit and recovery evidence.
No transaction here claims atomicity across SQLite and an external effect.

Machine compatibility is distinct from database migration versioning.
This convention adds no global migration-version table or generic machine-instance store.
Unsupported state refuses unsafe recovery instead of silently starting a fresh instance.
D-504 still determines which content may be replaced and which setup must survive.

## Roster recency comes from the visible conversation's journal

D-774 adds viewer preferences, not a copy of conversations. Derive each normal desk's latest visible message from indexed `journal_entries`.
Use its stored entry ID and `createdAt`. A tool, helper, group backing chat, journal maintenance entry or private inspection row cannot contribute.
Keep only the newest qualifying message for each roster bot. Do not read full transcripts once per bot or infer rank from a model run.
Return no message time when the normal visible conversation has no qualifying message.

A pin row belongs to `(account,botId)`, not to the shared bot's owner or its global settings.
An absent row means unpinned, no pin order and revision zero. A new pin receives the next account-local order.
Repeated pinning keeps its existing order. Unpinning clears its pin order. A later pin appends again.
The expected revision and existing operation receipt prevent a late write from undoing another device's edit.
Preserve these settings through backup and release. Removing visibility hides the pin without granting access.
