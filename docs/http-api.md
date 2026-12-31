# Call the private coordinator

The rung-1 [headless chat surface](api/conversation-with-curl.md) shipped in release `33a0013da14f` and is carried by the current release. It adds authenticated `/api/v1` chat, recovery and invalidations. BK confirmed the deployed app works on 2026-11-06; the automated separate-filesystem walk was not separately recorded. Legacy routes below remain the working application contract.

**Tokens.** The route notes below describe the supported token scopes. D-809 is a design target for expanding them operation by operation, not a change to the current API.

Use the [Botroom CLI](cli.md) to call these operations from a terminal. Send JSON bodies with `Content-Type: application/json`. The deployed coordinator uses Better Auth passkey/password sessions over private HTTPS. Legacy owner Bearer tokens and cookies do not authenticate it. Worker credentials cannot call owner routes. A workspace has at most two accounts, and only the primary owner may invite the second. Each account's bots and their chats are private until the bot is shared; see [groups and sharing](#groups-and-sharing).

A JSON body must be an object; `null`, arrays and primitives get a 400. JSON replies of 1 KiB or more are brotli-compressed (quality 4) when `Accept-Encoding` allows `br`, or gzip-compressed (level 1) when it allows `gzip` (`Vary: Accept-Encoding`, `server/http/json-reply.ts`); the event stream and file or artifact downloads are never compressed. The app's own JS, CSS, SVG, JSON, manifest and HTML (including the app shell) are served brotli or gzip compressed, whichever `Accept-Encoding` prefers (`Content-Encoding`, `Vary: Accept-Encoding`, `Content-Length` of the encoded body). The compressed bytes are the `.br` and `.gz` copies the web build writes beside each file. A file without a matching copy is sent as it is, and so are fonts and images. `HEAD` on the app's pages and files returns the `GET` headers without a body.

The conversation (open a desk, read the transcript, add, download and delete a file) is on `/api/v1` ([conversation operations](#conversation-operations)). Private file upload and current-chat model routes are in [composer files](blueprint/06-the-conversation.md#choose-a-conversation-model-and-attach-private-files). Upload is the bounded raw-byte exception to JSON; the existing JSON limit remains 64 KiB. No public file bearer links or provider-file API are introduced. Actual provider/client proof remains separate.

`workspace.read` includes `connectorChecks`: the viewer's Google services whose last nightly read failed (D-667), each `{email,service,label,code,message,fix,link,checked}`; an empty list when every read was good. `workspace.read` includes the viewer's `backgroundModels`: `subscription` is whether their own included models are usable. Each of `dream` and `understanding` has `{chosen,inherited,revision,skip,model}`. `chosen` is `{provider,model}` or null; null is Automatic for `dream` and Off for `understanding`; `model` is the available start/fallback `{provider,id,name}` or null. `skip` is null or `no_key`, `not_offered`, `offline`, `images`, `cap`, `overall_cap`. A null available model means that job cannot currently run for the viewer.

## Skills

The skill routes are on `/api/v1` (rung 2d, D-744); the legacy `/api/skills*` routes are retired and answer `404`. Every call answers `{data, meta}` and fails with `{error}`. A `read` token calls `skills.read` (with `?bot=` for a bot it names; with none, only a token that names no bots), `user_skill.list` and `user_skill.read` (the same rule); every write is for a signed-in session and a token gets `403`. Bodies take the fields below and no others (`400 invalid_input`).

`GET /api/v1/skills?bot=<botId>&chat=<chatId>` (`skills.read`) returns scope/global revisions, inherited/effective skills, exact current bodies/provenance/licenses, selectable scoped versions, latest 60 audit entries and 20 chat runs with admission/used-version evidence. Omit both query parameters for global defaults; `chat` must belong to `bot`. Unknown query fields fail. The result includes the generated real registered-tool/settings guide (`appGuide`).

`POST /api/v1/skills/change` (`skills.change`) accepts `{botId?:null|<botId>,id,expectedRevision,expectedGlobalRevision,enabled?:boolean,version?:string,text?:string,reset?:true,revert?:auditId}`. Choose at most one of version/text/reset/revert; reset/revert cannot combine with enabled. With a bot, only its owner may (`403`); with none, only the workspace owner. Both exact nonnegative revisions are mandatory. Empty updates, wrong types, unknown/prototype fields, noncatalog IDs, foreign imported versions, oversized/recognizable-credential text and stale edits fail with `400` without effects. Success returns updated inspection. Revert restores only the latest edit of that exact scope, as a new audited revision. There is no origin/permission/install/owner-consent flag.

### Your own skills

All of these act for the signed-in account only; another account's skill answers as not found. Writes carry `actionId` (8–80 letters, numbers, `-` or `_`): repeating one that already succeeded returns the same skill without applying it again. Every write also carries `expectedRevision`, and a stale one fails with `This skill changed; reload before saving.` (`409`). The skill is named in the path. Request bodies may be up to 256 KiB on the create, update, parse and draft routes.

- `GET /api/v1/skills/mine` (`user_skill.list`) lists summaries (`id`, `slug`, `modelId` like `user:release-notes`, `name`, `description`, `state` active/disabled/archived, `revision`, `version`, `scope`, `files`). `GET /api/v1/skills/mine/:skillId` (`user_skill.read`) adds the body, support file text, up to 100 versions and the latest 60 audit entries.
- `POST /api/v1/skills/mine/parse` (`user_skill.parse`) `{files:[{path,text}]}` reads a SKILL.md and its support files and returns `{name,description,body,metadata,files,skipped,warnings}`. It saves nothing.
- `POST /api/v1/skills/mine/import` (`user_skill.upload`) takes a raw zip (`Content-Type: application/zip`, up to 32 MB) holding `SKILL.md` at its top or in one top folder. It returns `{importId,name,description,body,metadata,files:[{path,kind,text,bytes}],skipped,warnings}`, where `kind` is `reference`, `script`, `asset` or `other`. The files are kept for an hour for that account; nothing is a skill until `create`. One import is read at a time (`503` otherwise); at most three wait per account, and a fourth replaces the oldest.
- `POST /api/v1/skills/mine` (`user_skill.create`) `{actionId,name,description,body,files?,metadata?,source?:'created'|'imported',scope?}` or `{actionId,importId,name,description,body,source:'imported',scope?}` returns `201` with the skill. Name must give a unique slug for the account. A skill also carries `bundle` `{files,bytes,kinds}` in summaries and `bundleFiles` and `metadata` when read by id.
- `POST /api/v1/skills/mine/:skillId/update` (`user_skill.update`) `{expectedRevision,actionId,name?,description?,body?,files?}` or `{expectedRevision,actionId,restoreVersion}` saves a new version. The slug can't change. `{expectedRevision,actionId,importId}` saves the staged import as the next version (optional `name`, `description` and `body` override the import's text; `files` is refused): it takes the import's text, metadata and files (the old version keeps its own files), consumes the import, and first restores the skill if it was deleted. An import from another account answers like an unknown one. A stale `expectedRevision` is `409`.
- `POST /api/v1/skills/mine/:skillId/state` (`user_skill.state`) `{expectedRevision,actionId,action:'enable'|'disable'|'archive'|'restore'}`.
- `POST /api/v1/skills/mine/:skillId/scope` (`user_skill.scope`) `{expectedRevision,actionId,all?:boolean,bots?:{<botId>:boolean|null}}`. `null` returns that bot to the default. Bots must be ones the account can see (`404` otherwise).

Skill drafts from a bot (`propose_skill`) appear in the state snapshot as `skillProposals` for the account they were drafted for, and as a `skill-<id>` item in `attention.items`. `POST /api/v1/skill-drafts/:draftId/approve` (`skill_draft.approve`) `{chatId,edit?:{name?,description?,body?,files?,scope?}}` saves the draft, with any edits, as one of that account's skills and returns the proposal with its `skillId`; repeating it returns the same skill. A draft carries `expiresAt` (14 days after it was made) and an `expired` status once the hourly sweep has lapsed it; approving a lapsed draft answers `400`. A draft whose name matches one of the account's own skills carries `updates` (the name, description, body, files and `version` it was made from); approving it saves the next version of that skill, and answers `400` if the skill moved on, and `scope` edits are ignored. `POST /api/v1/skill-drafts/:draftId/reject` (`skill_draft.reject`) `{chatId}` dismisses it. A chat the caller can't see, and a draft in such a chat, answer `404`; a draft meant for another account answers `400`; nothing is saved on failure.

Rules that dream proposed appear in the state snapshot of the bot's own conversation as `constraintProposals`: `{id,text,kind,status,created,decided,message}`, where `status` is `pending`, `active` or `rejected`, and `message` is `{chatId,entryId}` for the source message, or `null` when it can no longer be opened. A pending one is a `constraint-<id>` item in `attention.items` and a `constraint` row in the request ledger. `POST /api/v1/constraint-proposals/:proposalId/decision` (`constraint_proposal.decide`) `{chatId,keep}` keeps or drops it through `constraints.decide` and returns `{id,status,kept}` (D-1161). A token cannot call it. A chat the caller can't see answers `404`; a proposal that is not waiting answers `400` and changes nothing.

Limits: description 1,024 characters, body 80 KiB, 8 written support files of 64 KiB each, 256 KiB of written text per skill, 100 skills per account (archived included), 100 versions per skill. An imported zip adds up to 500 files, 10 MB each and 25 MB in all, within 250 MB per account; edits and restores keep them. Unknown, prototype or wrong-typed fields, unsafe paths, binary text and recognizable credentials fail with `400` and no effect. `skill_load({id})` also loads `user:<slug>` ids, and `skill_file({skill,path,offset?})` reads up to 32,768 characters of one listed text file of a skill already loaded in that run; it is `inspect/resource:skill_load` too, so a rule on `skill_load` covers it. See [native skills](native-skills.md).

These routes retain authenticated owner/household sessions and existing same-origin/media/body limits; worker credentials and model tools cannot configure skills. `skill_load({id})` and `skill_file` are the model tools, both classified as `inspect/resource:skill_load`; it binds actual run/bot server-side, checks enabled/admitted/current version, and preserves root tool budgets/deadlines/Stop. At most three distinct loads per run. No filesystem skill loader or U7 promotion API exists. See [usage, limits and recovery](native-skills.md).

### About you

All of these act for the signed-in account only (D-UI-234); another account's entry answers `400 That isn't in About you any more.` (the entry is named in the path of an update, remove or restore) Unknown, prototype or wrong-typed fields fail with `400` and no effect, and recognizable credentials are refused.

- `GET /api/v1/about-you` (`about_you.read`) returns `{enabled, name, categories, sensitiveCategories, limits, entries:[{id,text,category,sensitive,pinned,origin:'chat'|'manual'|'dream',botId,chatId,entryId,created,confirmed,revision,removed,forgotten,quote,earlier:[{text,changedAt}]}]}`, pinned first, then the most recently confirmed. No query fields. A `read` token that names no bots may call it; a token narrowed to bots is refused (`403`).
- `GET /api/v1/about-you/export` (`about_you.export`) returns `{markdown}`, grouped by category. Session only.
- `POST /api/v1/about-you/entries` (`about_you.add`) `{text,category?,actionId?}` returns `201` with the entry. Saying the same thing again (case-insensitive) confirms the existing entry instead of adding a duplicate. A repeated `actionId` returns the first answer.
- `POST /api/v1/about-you/entries/:entryId/update` (`about_you.update`) `{expectedRevision,text?,category?,pinned?,actionId?}`; a stale revision fails with `This changed since you opened it.`
- `POST /api/v1/about-you/entries/:entryId/remove` and `/restore` (`about_you.remove`, `about_you.restore`) `{expectedRevision}`: remove is the Undo-able delete; repeating a remove is one removal.
- `POST /api/v1/about-you/entries/:entryId/forget` (`about_you.forget`) `{expectedRevision}` removes the words, the quote and the earlier wordings for good, leaves a hash that stops a bot saving the same words again, and returns the entry with `forgotten: true` and empty `text`. Repeating it is one forgetting. Editing the words keeps the old wording in `earlier`.
- `POST /api/v1/about-you/setting` (`about_you.setting`) `{enabled}` turns "Use About you in my chats" on or off and returns About you.
- Every write is for a signed-in session; a token gets `403`. The legacy `/api/about-you*` routes are retired (D-744).
- `workspace.read` with `chat=<id>` adds `aboutYou: {used, reason: null|'shared'|'group'|'off'|'unknown', saved:[entry]}` for the viewer and that chat, or `null` without a chat.

Limits: 300 characters per entry, 300 entries per account. The model tool is `remember_about_you({text, category, quote})`, classified as `memory`. An entry's `origin` is `manual`, `chat`, `dream` (a proposal the person accepted), `helper`, `stated` (dreaming saved words the person stated) or `note` (dreaming moved it from the bot's own note; `quote` holds the note's words and `chatId` is `null`) (D-1163).

## Account routes

| Method/path | Input | Result |
| --- | --- | --- |
| `GET /api/access` | None | Current account summary, first-setup eligibility (`setupRequired`, `setup`, `setupMode`: `'local' \| 'tailscale' \| 'token' \| 'disabled'`, `setupEmail`), `canInvite`, and `recentSignIn`. No password or session token. |
| `POST /api/access/register` | `{name,password,invite?}` | Better Auth account creation/session. First owner requires the configured Tailscale identity through the loopback Serve proxy; otherwise a valid one-use invitation is required. Email is resolved server-side; at most two accounts. |
| `POST /api/access/invite` | `{email}` | Primary-owner-only private invitation URL, valid for 24 hours; replaces earlier invitation. Treat the returned fragment as sensitive. |
| `POST /api/access/invitation` | `{invite}` | Exact invited email if unused/unexpired; otherwise `403`. |
| `POST /api/auth/sign-in/email` | `{email,password}` | Better Auth session cookie; rate-limited to five attempts per minute behind Serve. |
| `POST /api/auth/sign-out` | `{}` | Revokes the current session. |
| `POST /api/auth/change-password` | `{currentPassword,newPassword,revokeOtherSessions:true}` | Password change through Better Auth; other devices signed out. |
| `GET /api/auth/passkey/generate-register-options` | Optional passkey name | Session-required WebAuthn registration challenge, fixed RP ID/origin and required resident key/device verification. |
| `POST /api/auth/passkey/verify-registration` | Better Auth client WebAuthn response | Verifies and stores the current account's passkey; cannot create a public account. |
| `GET /api/auth/passkey/generate-authenticate-options` | None | One-use passwordless sign-in challenge. |
| `POST /api/auth/passkey/verify-authentication` | Better Auth client WebAuthn response | Verifies origin, RP, challenge, signature and device verification, then sets the session cookie. |
| `GET /api/auth/passkey/list-user-passkeys` | None | Current account's passkeys only. |
| `POST /api/auth/passkey/delete-passkey` | `{id}` | Removes the current account's specified passkey. |

| `GET /api/v1/tokens` | None | The signed-in account's personal tokens that are not revoked: `{data:{tokens:[{id,name,scopes,bots,created,expires,lastUsed,expired}]}}`. Never a secret. Session only: no token scope reaches it, and a headless session counts as a token (D-749). |
| `POST /api/v1/tokens` | `{name,scopes,bots,days}` | Makes a personal token for the signed-in account. `scopes` is `["read"]`, `["chat"]` or both (`approve` answers `400`). `bots` is `null` for every bot the account can see, or a list of bots it can see. `days` is 1 to 30, 7 by default; give `hours` (1 to 24) instead for a token that lives hours. Needs a session made in the last 5 minutes, else `403` with "Sign in again to create a token.". Answers `201` with `{data:{id,token,…}}`; the `brt_…` secret is in this answer only and only its SHA-256 is stored. Session only. |
| `POST /api/v1/tokens/{id}/revoke` | `{}` | Revokes one of the account's tokens: `{data:{revoked:true}}`, or `{data:{revoked:false}}` for an unknown or already revoked id. Open streams and downloads of that token end at once. Session only. |
| `GET /api/access` also returns | | `recentSignIn`: the session is under five minutes old, so a token can be made without signing in again. |

A personal token is sent as `Authorization: Bearer brt_…`. It reaches `/api/v1` and no other route (a legacy route, `/api/access` and `/api/auth` answer `403`), and a bearer header that fails never falls back to a cookie. `read` covers state, events, approvals, receipts, `transcript.read` and `resource.read` (a download that stops at the next chunk once the token is revoked); `chat` covers `desk.open`, sending a message, `attachment.upload`, `attachment.delete`, Stop, and the receipts of the operations its own token made. The curl walk-through is [conversation-with-curl](api/conversation-with-curl.md). A token for named bots reaches only those bots, cannot search, and sees no event that names no chat or bot. A `chat` token posts only in a conversation that its own account alone reads. A revoked token answers `401` with `This token was revoked`; an expired one, `This token expired`. Nothing a token sends is the person's own words for an address, a goal, a setting, a pay-per-use model, a kept constraint, an About you entry or a reminder (D-706).

Other Better Auth paths, including direct public sign-up, are not mounted. The old `POST /api/session` token exchange is gone (D-749). `GET /api/access`, `POST /api/access/register`, `POST /api/access/invitation` and `POST /api/access/invite` are the sign-in and account-creation surface beside `/api/auth/*`: they answer with no session, so they stay outside `/api/v1` (catalog status `platform`).

## Owner routes

### Private dream routes

These routes are on `/api/v1` (rung 2d, D-746); the legacy `/api/dream*` routes are retired and answer `404`. Every call answers `{data, meta}` and fails with `{error}`. Every one is for a signed-in session: a token gets `403`, because a pass spends the person's money and writes the bot's notes, and nightly dreaming is a setting. A token that sends a message saying "dream" still starts one, as before. Unknown body fields are rejected; a client cannot supply provenance, a deadline or model authority. A conversation or a bot the caller may not see is `404`; a bot the caller sees and does not own is `403` for the nightly operations. See [bounds, UI steps and recovery limits](blueprint/11-dream.md#run-and-inspect-a-dream-pass).

| Method/path | Input | Result |
| --- | --- | --- |
| `POST /api/v1/chats/:chatId/dream` (`dream.start`) | `{requestId}` | `202`, durable bot-private job; overlap joins and joined request aliases survive replay. The caller must be able to send in the conversation, and never straight into a group's own bot chat (`400`). |
| `POST /api/v1/dream-jobs/:jobId/stop` (`dream.stop`) | none | Persisted Stop for that job, independent of chat-turn completion. Returns the job. |
| `POST /api/v1/dream-jobs/:jobId/undo` (`dream.undo`) | none | Puts back the notes of the bot's latest pass that published, byte for byte: `{jobId, restored, removed, undoneAt}`. `409`, changing nothing, when a later change touched one of its notes ("The notes from that night have changed since. Not undone."), for an earlier pass, after 30 days, or for a pass that did not finish. A repeat answers with what the first did. The caller must be able to send in the job's conversation (D-839). |
| `POST /api/v1/chats/:chatId/dream/exclusion` (`dream.exclusion`) | `{excluded,expectedRevision,actionId}` | Sets whether Dreaming may use this private desk. Signed-in bot and conversation owner only. Returns `{chatId,excluded,revision}`. Does not delete existing notes or change the nightly schedule. |
| `POST /api/v1/bots/:botId/dream/preview` (`dream.preview`) | `{time}` | Bot-bound five-minute exact nightly preview with `nextDue` and the next three `occurrences`, in the saved timezone. |
| `POST /api/v1/bots/:botId/dream/configure` (`dream.configure`) | `{previewId,confirmed:true}` or `{enabled:false}` | Explicit exact configuration or disable; no reminder-consent inheritance. Returns the bot's nightly settings. |
| `POST /api/v1/dream-all` (`dream_all.start`) | `{requestId}` | `202`, one run that dreams every bot in turn. The same `requestId`, or any request while a run is going, returns that run. The body cannot choose bots. |
| `POST /api/v1/dream-all/runs/:runId/stop` (`dream_all.stop`) | none | Stops the queue and the running bot's job. Only the account that started the run (`404` for another). |
| `POST /api/v1/dream-all/preview` (`dream_all.preview`) | `{time}` | Combined five-minute nightly preview for every bot with a conversation: `spec`, `nextDue`, `occurrences`, and per bot `{botId,chats,totalChats,eligible}`. |
| `POST /api/v1/dream-all/configure` (`dream_all.configure`) | `{previewId,confirmed:true}` or `{enabled:false}` | Applies each bot's own preview in one transaction, or turns nightly off for every bot. Returns the nightly summary and the bot ids changed. |

Every snapshot includes `dreamAll:{run,nightly}`: the active or most recent run (`id`, `status` of `running`/`completed`/`stopped`/`interrupted`, `items[]` of `{botId,status,reason,jobId,chatId,summary}`) and the nightly state across bots (`enabled`, `total`, `time`, `timezone`, `mixed`). Selected-chat state includes `dream.jobs`/`dream.settings`; each chat includes `lifecycle`. Reports may include `selectedModel:{provider,model}` and fixed `failure:{phase,category}` diagnostics, never arbitrary exception/provider/model output. A null proposal is explicitly distinguished from retained validated effects. An exact authenticated direct-owner dream message returns an `OperationReceipt` with `native: {kind:'dream', jobId}` from `chat.submit` (`POST /api/v1/chats/:chatId/messages`) and uses this same engine without a second model turn. Quoted, internal and reminder text cannot invoke it. API availability and private journey acceptance are release-specific; the recorded f93 journey ran these routes but failed private learning.

Attention: the account-scoped [receipt contract](blueprint/24-attention-and-notifications.md#unread-replies-and-receipts). `workspace.read` adds `attention` (same section). Ownership comes from Better Auth `user.id`, never request selectors. Receipts do not settle cards or authorize effects. The receipts and the presence report are `/api/v1` operations: see [Attention and push operations](#attention-and-push-operations).

`workspace.read` chats add `lastRunId`. A `message_bot` result adds `modelAttempts` and, after a rescue on the sender's model, `rescue: {failedModel, reason, retriedOn, notice, advice}` (D-UI-170, D-UI-171).

For direct private person requests, `message_bot` accepts `mode: 'background'` and returns `{status, delegatedTaskId, bot, notice}` before the teammate finishes. It uses the teammate's own model and refuses a model override. The result returns once under the original root. `workspace.read` chats add `pendingTeammateTask` so Stop remains available after the caller slice ends. Default inline mode keeps the reply and model-rescue fields above.

`POST /api/v1/goals/:workItemId` with `{action: 'stop'}` ends the mandate and fences future item wakes and watch checks immediately. This holds before the item's due time. Evidence and due intent stay recorded. The response keeps the existing goal state `ended`. Stop is not reversible Pause and cannot restore revoked authority. The internal Work suspension foundation adds no public Pause or Resume operation yet.

Setup and questions: `POST /api/v1/chats/:chatId/onboarding` for revision-checked direct-bot configuration, `POST /api/v1/chats/:chatId/questions/:questionId/answer` for fingerprint/revision-bound task data, and selected-chat `onboarding`/`intentQuestions` state. See [exact interaction fields, bounds and continuation semantics](#onboarding-and-ask_user-routes). These owner routes are not model tools. The coordinator accepted the deployed U3 ordinary functional paths as U4 prerequisites; U2b human permission Save and U3 pixel/phone-Back/draft-deletion gaps remain separate and unwaived.

Policy and preferences: the [routes](action-policy.md#api-and-tools), `policy`/`policyCards`/`preferenceAudit`/`access`/`todoOperations` state, audited bot/model preferences and durable internal decision/To Do results. Owner authentication and worker credential separation are unchanged.

| Method/path | Input or query | Result |
| --- | --- | --- |
| `GET /api/v1/workspace` (`workspace.read`) | Optional `chat=<chatId>`, optional `transcript=none`, optional `scope=chat` with `chat` | Bots, chats, models, current chat view/memory, workers, jobs, approvals and task notifications for the selected chat, artifacts, schedules/proposals, cloud status and disabled-vault notice. No worker tokens or vault values. With `chat`, `view.entries` is only the tail of the transcript (see [transcript windows](#transcript-windows)); `transcript=none` leaves `view` out (`null`). Any other `transcript` value is `400`. A speculative read (the web's desk warming) sends `botroom-prefetch: 1`; with it, a `chat` that is hidden or gone answers `204` with no body instead of `404`, so a chat deleted between the account read and the warm logs no browser error. `scope=chat` (D-1190, D-1203) returns the chat fields without the 29 account fields (`WORKSPACE_ACCOUNT_FIELDS` in `contracts/schemas/surface.ts`), and its `attention` holds only `context`, `received` and `unread`. On the server, `scope=chat` runs chat-only snapshot, attention and privacy filtering (`chatSnapshot`, `chatAttentionSnapshot`, `filterSnapshot` with `{ scope: 'chat' }`) and validates once with `WorkspaceChatScope`; the returned bytes match a sliced full read. `scope` without `chat` is `400`. |
| `workspace.read` also returns | | `credentialRequests` (the open chat's cards for this account) and `secrets` (this account's, without values). See [Trust, policy, vault and token operations](#trust-policy-vault-and-token-operations) and [Settings and services operations](#settings-and-services-operations) for the `/api/v1` vault, voice and media image routes. |

| `GET /api/v1/web-search` | None | The signed-in account's web search state: provider, key status (never the key), price, set-up steps, and this month's budget. |
| `POST /api/v1/web-search/key` | `{provider,key}` | Checks and saves the signed-in account's own search key (Tavily keys start `tvly-`). Household members may save their own key or use the owner's shared key (D-820); `HomeBackedSearch` also blends or falls back to Exa when `BOTROOM_EXA_API_KEY` is configured and falls back to home Firecrawl when `BOTROOM_FIRECRAWL_URL` is configured. `503 no_storage` without `BETTER_AUTH_SECRET`, `400 bad_key` for a key of the wrong shape or one the provider refuses, `502 provider_unreachable` when the check can't reach it (nothing is saved). Returns the same shape as `GET /api/v1/web-search`. |
| `POST /api/v1/web-search/key/remove` | `{provider}` | Removes the key and drops that account's cached results. Returns the same shape. |

A verified key save can unblock an existing direct private person's missing-key request. The server resumes its original request once through the durable continuation owner. The client must not send the request again after save or reload. No new endpoint is needed. Stop, clear, account and access changes still prevent recovery. Rejected and unreadable keys and older setup rows remain manual recovery paths. See [web search](blueprint/14-tools-and-connectors.md#web-search-is-botrooms-tool-not-a-providers-feature).

The fallback operations (`/api/v1/model-fallback*`, see [Providers, models and budgets](#providers-models-and-budgets)) act on the signed-in account only and accept no `account` field. `workspace.read` adds `modelFallback` (that account's list, as above), `chats[].modelAttempts` (the latest run's attempts: `{provider,model,outcome,failure}`, outcome `failed`, `skipped` or `answered`) and `chats[].requestedModel` (the model a delegating bot asked a delegated chat to use, or null). See [fallback models](safety.md#fallback-models).

`workspace.read` adds that account's shown OpenRouter models to `models` with `payPerUse: true`, `lab`, `tier`, `price` and the curated-list flags (`curated`, `visible`, `older`); other accounts never see them. `chats[].lastRunCost` is the latest run's metered cost (`{amountMicros, currency}`) or null. `runCosts` lists, for the open chat (`?chat=`), the signed-in account's own runs: `{runId, started, at, amountMicros, tokens}`, with `amountMicros` null when nothing in the run was metered. `POST /api/v1/preferences/change` accepts an OpenRouter `model` or `chat_model` only from a person, and only from that person's own list. A bot's `set_model` tool can choose one only when a person asked in their own message in that chat ([bots choosing models](safety.md#bots-choosing-models)).

| Method/path | Input or query | Result |
| --- | --- | --- |
| `GET /api/v1/capabilities` | none | `{data: {contractVersion, operations, limits, clients?}, meta}`. `clients.apple.minimumBuild` (an integer, UTC `yyyyMMddHHmm`) is present only while `BOTROOM_APPLE_MINIMUM_BUILD` is set on the server: an Apple app build below it asks the person to update (D-NAT-078). The server does not start when the value is not a real UTC time from 2025 to 2100. |
| `GET /api/v1/state` | optional `chat=<chatId>` | `{data: {bots, chats, selected, view, attention?, botComputers?}, meta}`. Each bot is `{id, name, face, activity?}`: `face` is the face record `{v, body, color, eyes, eyeScale}` and `activity` is `{state, chatId?, label, since?, needsYou, with?}`, both exactly as `workspace.read` gives them for this account. `activity` is absent for a bot seen only through a shared chat or a group. `attention.count` is the number on this account's attention badge: asks waiting on it, runs that did not finish and connector fixes, never unread results. For signed-in sessions, `botComputers` maps each owned bot's `botId` to `{state, host, controlledBy?, needsYou?, needsReason?}` (matching `BotComputerState` in `contracts/schemas/operations.ts`); it is omitted for non-owners and read tokens. Another account's bots, activity, computers and items never appear. |
| `GET /api/v1/events` | `Last-Event-ID: <epoch>:<cursor>` header | Server-sent invalidations `{type, epoch, cursor, resources, data?}` (the `Invalidation` schema). Only `bot.activity` carries `data`: `{activity}`, the same shape as in `state`, and only while the chat and teammate it names are still visible to you; otherwise the event comes without `data`. No event carries message text. |
| `GET /api/v1/search` | `q=<words>` (at most 500 characters), optional `kinds=<comma list of message, decision, result, work_item, artifact, knowledge, constraint, proposal>`, `bot=<botId>`, `person=<account>`, `artifact=<id>`, `from`, `to` (a date such as `2026-11-12`, an ISO time or epoch milliseconds; `to` as a date includes that day), `limit` (1 to 20, default 6) | Search across what the signed-in account may see, from one local SQLite FTS5 query per source, with no model call. Terms are joined with `OR`; a quoted run of words is a phrase; operators and punctuation are ignored. Returns the v1 envelope `{data: {query, results}, meta}`. Each result is `{kind, botId, botName, chatId, date, role, snippet, citation, anchor, compactionId}`: `snippet` is 300 to 800 characters of plain text around the match (the whole text when shorter); `citation` is `journal:<entryId>`, `knowledge:<id>@<revision>`, `work:<id>`, `artifact:<id>`, `constraint:<id>` or `proposal:<id>`; `anchor` is `entry-<journalEntryId>`, the id of the transcript row to open in `chatId`, and `null` for anything that is not a conversation entry; `compactionId` is set when the entry lies in a compaction's covered range, and the client opens that record instead of treating any summary as the source. An unknown or repeated query key, a bad date or limit, or a query over 500 characters is `400`; `503` while the index rebuilds. Another account's conversations, bots, notes and items never appear. |
| `POST /api/v1/search/events` | `{session, event: 'opened' \| 'result_opened', kind?}` (`session` is 8 to 80 characters of `A-Za-z0-9_-`, chosen by the client when search opens) | Records that search opened and that a result was opened, with the time between, for the "Time to find" measure ([27](blueprint/27-doctor-observability-and-evals.md)). One row per account, session and event: a repeat is ignored. No query text is stored. Any other field is `400`. |
| `POST /api/v1/chats/:chatId/doctor/skip` | `{chatId,actionId}` | "Don't retry": ends the chat's waiting doctor case. `actionId` is the `actionId` of `chats[].doctor` (`doctor-<caseId>-<n>`), so a replay answers `200 {skipped:true,replayed:true}` and a stale click is `400`. Workspace owner only, and only for a chat the owner asked in; anyone else gets the 404 of an unknown route. |
| `POST /api/v1/doctor/run` | `{}` | Owner-only **Run now**: one nightly checkup sweep out of schedule, then the normal tick. Returns `200` with the doctor overview and `ranNow` counts; another account gets the same 404 as an unknown route. |
| `POST /api/v1/doctor/settings` | `{enabled,expectedRevision}` or `{nightlyTime,expectedRevision}` | One setting a request. `enabled` turns the conversation doctor on or off for the whole workspace (default on); `expectedRevision` is `doctorSettings.revision`; audited as the preference `doctor`; `200 {enabled,revision,auditId}`. `nightlyTime` (`HH:MM`, default `02:30`) moves the nightly checkup ([doctor](doctor.md#nightly-checkup)); `expectedRevision` is `nightly.revision` of `GET /api/v1/doctor`; audited as the preference `doctor_nightly`; `200 {time,timezone,status,revision,last,auditId}`. Any other field, a time that is not `HH:MM`, or both settings at once is `400`. Workspace owner only (404 for anyone else). |
| `GET /api/v1/doctor` | `?status=waiting\|healed\|gave_up\|not_retried\|judged&cursor=` | The doctor page: `{settings:{enabled,revision}, nightly:{time,timezone,status:'on'\|'off'\|'needs_timezone',revision,last:{at,checked,found,retried,judged?}\|null}, retention:{closedCaseDays:90}, heartbeat:{lastCheckAt,nextDueAt}, summary:{days:7,healed,waiting,gave_up,not_retried}, cases[], next, audit[]}`. `cases` are newest first, 30 a page; each is `{id (an opaque ref, not a run id),status,kind,failure,reason,attempts,maxAttempts,nextAt,created,updated,mine,private,chat:{id,botId,title}\|null,bot:{id,name,face},judgement:{decision:'rerun'\|'done'\|'unfinished',reason,withheld}\|null}`. `judgement` is dream's verdict on a failure older than 72 hours ([doctor](doctor.md#old-failures-dreams-judgement)); `reason` is null with `withheld:true` for a chat the owner can't see. A chat the owner can't see is `private:true`, `chat:null`. No message bodies. A `superseded` case with `reason:'later_handoff'` is a failed hand-off a later one redid ([doctor](doctor.md#superseded-hand-offs)); it appears only without a status filter. A case for a delegated chat is a failed hand-off the doctor sends again ([doctor](doctor.md#re-sending-a-failed-hand-off)): the same statuses, with `not_retried` and `reason:'not_allowed'` when permissions no longer allow it. Unknown query fields are `400`. Workspace owner only (404 for anyone else). |
| `GET /api/v1/doctor/case` | `?id=` (a case's `id` from the page) | One case and its timeline: `{case, events:[{id,at,type,...}]}` (ids, kinds and plain reasons; run ids and `actionId` only for a chat the owner can see, and a `superseded` event's `by` and `runId` only when the viewer can see both chats). Workspace owner only. |

| `POST /api/v1/settings/view` | `{nerdView:true}` | Saves what this account's own screen shows: today only Nerd view, off until turned on. The caller's account only; display only, so no bot, rule or record reads it. `GET /api/v1/workspace` returns it as `viewSettings:{nerdView}`; the table is `view_settings`. Not a model tool. |
| `POST /api/v1/settings/timezone` | `{timezone:"Europe/London"}` | Saves the workspace IANA timezone. Owner session and same-origin checks required. New bot daily proposals use it; existing schedules and proposals retain their original timezone. Not a model tool. |
| `POST /api/v1/chats/:chatId/setting-cards/:cardId/answer` | `{id,chatId,timezone}` | Answers a same-chat timezone card. Atomically saves the explicit zone and either creates the original directly requested reminder (`scheduleId`) or prepares another automation proposal (`proposalId`). The card discloses which continuation applies. Identical retries return the original result; conflicting/stale/cancelled answers fail. |
| `POST /api/v1/chats/:chatId/setting-cards/:cardId/cancel` | `{id,chatId}` | Cancels an unanswered same-chat setting card without changing settings or creating a proposal. Stop cancels pending cards for its chat tree. |
| `POST /api/v1/work-items/:workItemId/pause` (`work.pause`) | `{operationId,expectedRevision}` | Pauses one work item after its active execution stops, returning `{item}` (`WorkControlled`). |
| `POST /api/v1/work-items/:workItemId/resume` (`work.resume`) | `{operationId,expectedRevision}` | Resumes a paused work item under its original current authority, returning `{item}` (`WorkControlled`). |
| `POST /api/v1/schedules/preview` (`schedule.preview`) | `{spec}` | Up to three future UTC millisecond occurrences: `{occurrences}`. The schedule routes moved to `/api/v1` in rung 2d (D-746) and the legacy `/api/schedules*` routes answer `404`. Every operation that writes, and this preview, is for a signed-in session, and a token gets `403`: a schedule makes a bot run later, as the person who confirmed it. Only the two reads below take a `read` token. |
| `POST /api/v1/chats/:chatId/schedules` (`schedule.create`) | `{prompt,spec,confirmed:true,requestId}` | Creates an owner-confirmed schedule: `{schedule,replayed}`. `requestId` (8-80 letters, digits, `-` or `_`) makes a retry safe: the same id with the same chat, prompt and spec returns the schedule it already made (`200`, `replayed:true`); the same id with anything different is a `409`. The first confirm is `201`. A read-only conversation is `403`; a group's own bot chat is `400`. |
| `POST /api/v1/schedules/:scheduleId/enabled` (`schedule.enable`) | `{enabled:boolean}` | Pauses/enables a schedule and returns it (`enabled` is a boolean). Anyone who can see the schedule may pause it; turning one on needs the right to work in its conversation (`403`). An expired one-time schedule cannot be re-enabled. |
| `POST /api/v1/schedule-proposals/:proposalId/decision` (`schedule_proposal.decide`) | `{approved:boolean}` | Approves or denies the exact persisted bot proposal once: `{schedule,approved}`. A proposal already decided is `400`. |
| `POST /api/v1/schedules/:scheduleId/edit` (`schedule.edit`) | `{prompt?,spec?,expectedRevision}` | Edits a schedule's prompt, shape or both against the revision you saw (each schedule carries `revision`); a newer edit is a 409. A paused schedule stays paused. Sending what it already says writes nothing and returns `changed:false`, so a double click or retry is harmless. Returns `{schedule,changed,auditId,revision}`. Only the account the schedule runs as may edit it (403); a schedule in a chat you can't see is a 404; a read-only chat is refused like `enabled:true`. |
| `POST /api/v1/schedules/:scheduleId/delete` (`schedule.delete`) | `{expectedRevision?}` | Deletes a schedule and cancels its pending occurrence: `{deleted,botId,auditId,revision}`. Undo is `POST /api/v1/preferences/undo {botId,id:auditId,expectedRevision:auditId}`, which restores the same schedule (same id and requester), paused if its one-time moment has passed. Deleting again returns the same `auditId`. Allowed for the account it runs as or its bot's owner. |
| `POST /api/v1/schedules/:scheduleId/standing` (`schedule.standing`) | `{standing:string[],expectedRevision}` | Sets what a mail or calendar watch may do on its own: any of `mail_archive`, `mail_mark_read`, `mail_label` and `calendar_hold`, at most four, each allowed for the watch's source. An empty list means it only reads. Returns `{schedule,changed,revision}`. `400` for a name that is not allowed (a send, reply, forward or delete never is) or a Gmail sign-in that does not allow organising mail; `409` for a stale revision. Session only: no token reaches it. |
| `POST /api/v1/standing-actions/:actionId/undo` (`standing_action.undo`) | none | Reverses one action a watch did on its own, within 30 days, once: `{action}` with `undoable:false` and `undoneAt`. `400` when it is done already or too old; `404` for another account's action. Session only. |
| `POST /api/v1/schedule-changes/:changeId/decision` (`schedule_change.decide`) | `{approved:boolean}` | Approves or declines a bot's proposed schedule changes (see `manage_schedule` below). Only the account the schedules run as may decide (403 otherwise). Approving applies every change or none; if any schedule changed since, the card settles as `stale` and nothing changes (409). The same answer again returns the settled card. |
| `GET /api/v1/bots/:botId/schedules` (`schedules.read`) | none | `{schedules,proposals,changes}` for one bot, cut to the conversations the caller may see: each schedule with `revision` and `runsAsYou`, the pending proposals with their next `occurrences`, and the pending changes with `canDecide`. A `read` token calls it for the bots it names (`404` for another). |
| `GET /api/v1/bots/:botId/heartbeat` (`heartbeat.read`) | none | `{heartbeat,workspaceQuietHours,recentRuns,upcomingWakes,activeWatches}` for one owned bot: its daily plan state (`active` daily plan, `dormant` event-only, `paused`, or `auto_paused`), daily plan time, standing focus, per-bot quiet windows, workspace quiet hours, recent daily plan runs, upcoming self-scheduled work wakes, and active page or arrival watches (D-1245). |
| `POST /api/v1/bots/:botId/heartbeat/pause` (`heartbeat.pause`) | `{paused:boolean}` | Pauses or resumes one owned bot's daily plan without changing its daily plan time, daily-role eligibility, or standing focus. Resuming clears failure auto-pause and quota holds. Session only. |
| `POST /api/v1/bots/:botId/heartbeat/run` (`heartbeat.run`) | `{}` | Runs one owned bot's daily plan check immediately outside its daily time and quiet windows without overwriting today's automatic plan slot or clearing a queued quiet-hours delivery. Refuses if the bot is already replying in its desk conversation. Session only. |
| `POST /api/v1/bots/:botId/heartbeat/quiet-hours` (`heartbeat.quiet_hours`) | `{quietWindows,expectedQuietWindows?}` | Send the owner’s last displayed `heartbeat.quietWindows` as `expectedQuietWindows`, including labels and order. If that list changed, the server returns 409 without replacing it. Older callers may omit the check. Replaces one owned bot's extra quiet windows (`daily` or `weekly` HH:MM ranges, at most 16) without altering its state or daily plan time, shifting `nextBeatAt` outside quiet windows when active. Session only. |
| `GET /api/v1/heartbeats/runs` (`heartbeat.runs`) | `?botId=` (optional) | `{runs,bots,workspaceQuietHours}` listing recent daily plan runs and current daily plan states across owned bots, optionally filtered to one owned `botId`. |
| `GET /api/v1/settings/quiet-hours` (`quiet_hours.read`) | none | `{account,windows,revision,updated}` for the caller's shared workspace quiet hours enforced across daily plans and unattended work wakes. |
| `POST /api/v1/settings/quiet-hours` (`quiet_hours.update`) | `{windows,expectedRevision?}` | Replaces the caller's shared workspace quiet hours (`daily` or `weekly` HH:MM ranges, at most 16) with optimistic revision checking, re-shifting active bots' `nextBeatAt` outside quiet windows. Session only. |
| `GET /api/v1/bots/:botId/routine-scripts` (`routine_scripts.list`) | none | `{botId,scripts}` listing one visible bot's saved `code_mode` routine scripts for the acting account (version, run counters, last status, duration, timestamps, and `live`: the newest open scheduled run with `status`, `startedAt` and `wakeAt`, and `waitingFor` with the events that any open run of the script waits for, or `null`). Session only (`403` for tokens, `404` for an invisible bot). See [code mode](code-mode.md). |
| `GET /api/v1/bots/:botId/routine-scripts/:name` (`routine_scripts.read`) | none | `{botId,script}` returning one saved routine script's source code, `sha256`, `inputExample`, persisted `state` cursor, and run history. Same auth as `routine_scripts.list`; invalid names return `400` and missing scripts return `404`. |
| `POST /api/v1/bots/:botId/routine-scripts/:name/reset-state` (`routine_scripts.reset_state`) | `{}` | Clears one saved routine script's persisted `state` cursor and returns `{botId,script}`. Session only (`403` for tokens). |
| `POST /api/v1/bots/:botId/routine-scripts/:name/delete` (`routine_scripts.delete`) | `{}` | Deletes one saved routine script for the acting account and returns `{botId,name,deleted}`. Session only (`403` for tokens). |

Owner APIs are not model tools. The offered model tools cannot create enrollment codes, grant bot access, approve schedule proposals or mint checkpoint approvals. This separation requires keeping owner credentials outside trusted-host job access; an arbitrary same-account command is not an isolation boundary. Origin and Fetch-Metadata checks reject cross-site API, asset, `iframe`, `cors`/`no-cors`, and write requests with `403`, while allowing cross-site `GET` and `HEAD` `Sec-Fetch-Mode: navigate` requests with `Sec-Fetch-Dest` of `document` or `empty` (service-worker-forwarded navigations) to SPA routes so email deep links open directly (`server/http/request-listener.ts`, `web/pwa/sw.js`). Unauthenticated `GET` and `HEAD` requests to `/m/<64-hex>.png` serve immutable 256-bit-token inline PNG assets created for Composio-only `gmail_send` and `gmail_create_draft` `inlineImages` (when no online `mxr` worker is available to attach `cid:` MIME parts directly; secret-tainted runs never host images on `/m/`). Most validation errors return `400`; missing owner authentication returns `401`, cross-origin requests `403`, unknown routes/artifacts `404` (a browser asking for an unknown HTML page instead gets the app shell with status `404`), unsupported request media `415` and enrollment throttling `429`.

Keep subscription requests and responses out of proxy body/query logging and client telemetry. The manual callback contains a one-use authorization code and state. Pending login flow status exists only in coordinator memory; restart interrupts the attempt. Pi stores the owner’s completed credentials at `PI_AUTH_PATH` or its default auth location and other accounts’ credentials under `data/subscriptions/<account hash>/auth.json`, not in Botroom transcripts or worker job records. Never expose that store to an agent workspace.

`GET /api/v1/providers/subscription` includes `expired: boolean` for the caller’s own rejected ChatGPT sign-in. A `401` authentication failure, or a renewal that OpenAI refuses at start or in the hourly model check, records only its account/provider in `subscription_expiry`; other accounts stay unchanged. It also raises one `chatgpt-<id>` attention item for the account (D-1260). A renewal that could not be checked records nothing and keeps the models. `connected` reports whether another subscription route remains usable. Refresh keeps rejected credentials unavailable. Saved renewed OpenAI credentials clear that provider’s prior expiry before loading models; if that model refresh fails, a later Refresh can finish reconnecting without retaining the old rejection. Fallback attempt metadata uses `failure: "authentication"`, with no raw provider body or credential.

### Transcript windows

A chat can have thousands of entries, so `workspace.read` with `chat=` carries only the tail and `GET /api/v1/chats/:chatId/transcript` (`transcript.read`) serves the rest.

`view` in a chat snapshot is `{conversation, entries, docs, window}`. `entries` are the last 150 or so committed entries, starting where a turn starts (an entry holding a user message), so a tool call is never cut from its result. A person's entry that sent files carries `data.attachments`, a list of `{id, name, mime, bytes, status}`; read one with `GET /api/v1/resources/attachment:<id>/content`. `docs` holds the live documents, including `pi.live`, the reply being written. `window` says where `entries` sits in the whole transcript:

| Field | Meaning |
| --- | --- |
| `start` | Position of the first returned entry in the whole transcript (0 is the oldest) |
| `firstId`, `lastId` | Ids of the first and last returned entry, `null` when none |
| `total` | Entries in the transcript now |
| `hasEarlier` | `start > 0` |
| `hasLater` | More entries follow the returned ones |

The transcript is the whole conversation back to the first entry, in time order (D-670): Pi's summary of a cut is never an entry, and a cut never moves a position, so `start` and `total` only grow. In a desk's transcript, an entry carries `journalEntryId` when the journal holds a record of it: the person's message or delivered result (the `botroom.input` entry) and the bot's final reply for each settled run. The web anchors that row at `entry-<journalEntryId>`, which is what `GET /api/v1/search` returns. The snapshot's `wakeResultIds` lists, beside `wakeResults` and in the same order, the journal entry id each wake result anchors at, or `null` for a result from before the journal recorded them. `wakeReplies` lists, in the same order, what the bot said for each wake (the message the conversation shows), or `null` when it had nothing to say; `wakeResults` is the record of the wake. `wakeResultTimes` lists, in the same order, each wake's delivery time in epoch milliseconds (`COALESCE(delivery_receipts.createdAt, wake_runs.created)`). The web transcript merges wake replies chronologically using `wakeResultTimes`, omits wakes older than the loaded window when `window.hasEarlier` is true, places newer wakes ahead of pending tail cards, and excludes wake replies from latest-reply regeneration and turn work summaries.

`GET /api/v1/chats/<id>/transcript` returns `{data: {entries, window, receipts}, meta}`, and adds `docs` for the tail and for `after`. `view=all`, the default when `view` is missing, returns every entry; `view=default` returns the messages of the default view: the person's words, the bot's replies and failures, and what the bot made, without the tool calls and their results. A call that changes a preference (`set_model`, `rename_self` and the others in `PREFERENCE_TOOLS`) stays as a mark: its id, its name and its time, with no arguments and no result, so a client can place the line for that change (D-NAT-175). A `web_search` call whose result says `no_key` stays as a mark too: its id and name with no arguments, and a result whose only text is `{"status":"no_key"}`, with `"resumable"` when the result had it, so a client can draw the search setup card (D-1199). An entry that held only other steps is left out, and `window` still describes the whole transcript. A cursor that is no longer in the transcript is `409 stale_cursor`. `receipts` are the attention events (`{id, messageKey, kind, timestamp}`) of the page's entries, so a reader of older messages can post their ids to `POST /api/v1/attention/read`. A chat the account can't see answers like a chat that does not exist (`403 operation_denied`, the same body). Unknown parameters, more than one cursor, or a `limit` that is not a whole number from 1 to 200 (201 and above are refused, not capped) are `400`.

| Query | Returns |
| --- | --- |
| none | The tail, 150 entries by default |
| `before=<entryId>` | The page of entries before that entry (up to `limit`, 150 by default), starting at a turn start |
| `after=<entryId>` | The entries after that entry, up to `limit` (200 by default); `window.hasLater` says whether more follow |
| `around=<runId>` | The run's whole turn (input to the next user message) with some context before it, so the run's cost line has its replies. `404` if the run is not in this chat |
| `journal=<journalEntryId>` | The window around the row a journal entry anchors at: the person's message or a delivered result by its run (as `around`), a bot's reply by its Pi entry (as `entry`). Used alone with `chat`. The transcript holds every entry, so the row is always there. `404 {error}` when no message or result of this chat has that id; `error` is one sentence |
| `entry=<entryId>` | That entry with some context before it |

Entries are appended in order and their ids are the stored entry ids, so an id stays a valid cursor across requests and restarts. Positions are stable too, because a compaction leaves the earlier entries in the transcript (D-670). An unknown `before`, `after` or `entry` id is `409` (fetch the snapshot again). A client places each page by `window.start` and merges as a union, but first checks that an `after` page starts right after the last entry it holds and a `before` page ends where its run starts; if not, it discards the run and takes a full snapshot.

`GET /api/v1/events` carries them unchanged. `transcript.appended` and `transcript.live` still carry only `{chatId}` and keep their audience rules; a client reacts by asking for `after=<last entry it holds>`.

## Conversation operations

Rung 2c moved the conversation onto `/api/v1`. The legacy routes `POST /api/desks`, `GET /api/transcript`, `GET /api/attachments`, `GET /api/attachments/download`, `POST /api/attachments/upload`, `POST /api/attachments/delete` and `GET /api/artifacts?id=` are retired and answer `404`. Each call is under the caller's session, answers `{data, meta}` and fails with `{error}` as the other `/api/v1` operations do. A chat the caller may not see answers `403 operation_denied`, the same as an id that never existed.

| Operation | Route | Input and result |
| --- | --- | --- |
| `desk.open` | `POST /api/v1/desks` | `{botId, operationId?}` (`application/json`, nothing else). `201 {chatId, botId}`: the bot's one conversation for the caller, created on first open. Opening again, or five opens at once, return the same `chatId`. A bot the caller cannot see is `404 not_found`. |
| `transcript.read` | `GET /api/v1/chats/:chatId/transcript` | Query: at most one of `before`, `after`, `around`, `entry`, `journal`; optional `limit` (1 to 200) and `view`. `200 {entries, window, receipts, docs?}` (see [transcript windows](#transcript-windows)). |
| `attachment.upload` | `POST /api/v1/chats/:chatId/attachments?operationId=<uuid>&name=<file name>` | The body is the file, with its exact `Content-Type` (`image/png`, `image/jpeg` or `text/plain`), at most 4 MiB. `201 {attachmentId, resourceId, chatId, name, mime, bytes, status, expires, ...}`. `operationId` is the attachment id that `chat.submit` takes in `attachmentIds`. The same file again returns the same receipt; other bytes under the same id, or a deleted id, are `400`. |
| `attachment.delete` | `POST /api/v1/chats/:chatId/attachments/:attachmentId/delete` | Deletes the file, also before its upload commits. `200` with the receipt, `status: 'deleted'`. |
| `resource.read` | `GET /api/v1/resources/:resourceId/content` | `resourceId` is `attachment:<attachmentId>` or `artifact:<artifactId>` (a file a bot's computer made, or a saved Library file). The bytes as a download: `Content-Disposition: attachment`, `nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `no-store`. An id that names nothing and one the caller may not see are both `404`. |
| `run.details` | `GET /api/v1/runs/:runId/details` | No query. `200 {runId, chatId, startedAt, steps, approvals, read, cost}` for the request that run belongs to: `steps` are `{id, name, label, status}` with `status` `working`, `done` or `failed`; `approvals` are the settled cards of the request as `{id, kind, verb, what, outcome, done, at}` (`verb` is `You allowed`, `You denied`, and so on); `read` are the sources the request read; `cost` is `{amountMicros, tokens, local}` as the caller carried it, or `null`. A token needs `read` for the run's bot. A run that does not exist and one the caller may not read both answer `404 Run not found.` |
| `conversation_request.dismiss` | `POST /api/v1/chats/:chatId/conversation-requests/:requestId/dismiss` | `{}` (empty JSON body). Dismisses one pending ordinary question (`conversation_requests`) in the caller's private direct chat, setting `status: 'withdrawn'` and `lastResolution: 'dismissed_by_person'`. Returns `200 {id, status, dismissed}` (idempotent when already settled: `dismissed: false`). Session only (`403` for tokens); `404` for unknown or non-visible chats/questions. |

### Message targets and reactions

`transcript.read` adds `messageTarget: {entryId, messageIndex}` to each stored model message before default-view filtering.
Use that target rather than the message's index in the returned page.
`chat.submit` accepts an optional `replyTo` target. The server resolves its text and role from the visible stored message.
The operation identity binds that target as well as the typed text and attachments.
The resulting user entry carries `data.replyTo: {target, role, text}`.

| Operation | Route | Input and result |
| --- | --- | --- |
| `message.interactions.read` | `POST /api/v1/chats/:chatId/message-interactions/read` | `{targets: [{entryId, messageIndex}]}`, 1–100 targets. Returns `{messages: [{target, revision, reactions: [{emoji, count, mine}]}]}`. |
| `message.reaction.set` | `POST /api/v1/chats/:chatId/reactions` | `{operationId, target, emoji, expectedRevision}`. `emoji` is one Unicode emoji, or explicit `null` to remove the caller's choice. Direct chats allow reactions only on bot messages (`role === 'assistant'`); reacting to a user message answers `400 invalid_input` (D-1207). Adding or changing a reaction in a direct chat submits a hidden `source: 'reaction'` turn keyed as `reaction:<operationId>` that never grants permission. Removing a reaction or replaying an unchanged operation starts no turn. Returns `{operationId, acceptedRevision, message}` with the current reaction state. |

Both operations require a session. Tokens cannot act as a person's reaction.
Reads require current conversation visibility. Changes also require send access.
Unknown or hidden messages answer `404`. Unknown fields, invalid emoji and invalid revisions fail without a write.
Each person has one reaction per message. `revision` tracks that person's choice.
A stale `expectedRevision` answers `409 idempotency_conflict`. Reload before choosing again.

After a lost response, repeat the exact mutation with its original operation ID, target, emoji and revision.
The receipt reports its accepted revision and the current message state. Recovery does not apply the choice again.
A successful change publishes the existing `chat.updated` invalidation. It starts no bot turn.

### Group targets stay inside their group

`group.post` accepts optional `replyTo: {entryId, messageIndex: 0}` and returns `{id, addressed}`.
Use the visible group item's full ID as `entryId`. The server resolves and stores the quote.
The same operation ID binds content, recipients and source target.

| Operation | Route | Input and result |
| --- | --- | --- |
| `group.message.interactions.read` | `POST /api/v1/groups/:groupId/message-interactions/read` | The same batched target read, with group item IDs and index zero. |
| `group.message.reaction.set` | `POST /api/v1/groups/:groupId/reactions` | The same reaction choice and receipt, scoped to the current group member. |

These operations require current group membership. Tokens cannot act as a person's reaction.
A group reaction publishes the existing group invalidation and starts no bot turn.

`GET /api/v1/groups/:groupId/transcript` accepts one of `before`, `after` or `entry`, plus `limit` from 1 to 200.
A windowed response includes `window: {start, total, firstId, lastId, hasEarlier, hasLater}`.
Clients request 100 items and check positions before merging. A no-query read retains the legacy response.
Membership is checked again after awaited backing reads.

## Bot operations

Rung 2d moved the bot routes onto `/api/v1`. The legacy routes `POST /api/bots`, `POST /api/bots/rename`, `POST /api/bots/aliases/release`, `GET /api/bots/mentions`, `POST /api/bots/mentions/apply`, `POST /api/bots/face`, `POST /api/bots/delete`, `GET /api/bots/export`, `POST /api/bots/share` and `POST /api/bots/model` are retired and answer `404`. The model of a bot still changes through `POST /api/v1/preferences/change` with `setting: 'model'`. Every call answers `{data, meta}` and fails with `{error}`, as the other `/api/v1` operations do. The bot is named in the path, never in the body. Bodies take the fields below and no others (`400 invalid_input`). A bot the caller may not see, and a bot that does not exist, both answer `404 Bot not found.` The caller must own a bot to change it (`403`). Taking a share back stops that person's work with the bot at once.

A `read` token calls `bot.list` and `bot.read` for the bots it names (`404` for another bot). Every other operation here is for a signed-in session: a token's `403` is the same whatever its scopes (D-742).

| Operation | Route | Input and result |
| --- | --- | --- |
| `bot.list` | `GET /api/v1/bots` | `{bots: [{id, name, face, faceCustom, owned, provider, model, created, activity?}]}`: the bots the caller may see. `owned` is false for a bot shared with the caller. |
| `bot.read` | `GET /api/v1/bots/:botId` | The same fields, and `instructions` and `formerNames`, which only the owner reads (`null` and `[]` for anyone else). |
| `bot.create` | `POST /api/v1/bots` | `{name, instructions?, provider?, model?, face?, templateId?, focusOptions?, greet?, firstRun?}`. `201` with the bot as `bot.read` gives it. `face` is `{v, body, color, eyes, eyeScale?}`. Passing interactive creation fields (`templateId`, `focusOptions`, `greet`, or `firstRun`) synthesizes a tailored role brief, records `starter_bot_seeded` when `firstRun` is true, and starts a live opening greeting when `greet` is true. Omitting those fields keeps default instructions so programmatic callers and replay tests stay deterministic (D-1216). `400` for a name that is taken or a model Botroom does not know. Open its conversation with `desk.open`. |
| `bot.suggest` | `POST /api/v1/bots/suggest` | `{name}`. Signed-in session only (`403` for tokens). Returns `{kind, source, confidence, templateId, roleSummary, tagline, suggestedFace, focusOptions, defaultFocuses, instructions, recommendedConnections}` where `kind` is `template`, `domain`, or `vague` and `source` is `library`, `domain`, `model`, or `fallback`. Resolves library templates and 13 everyday domains immediately, and refines novel specialist names through a 4-second utility-model lookup with silent fallback. |
| `bot.rename` | `POST /api/v1/bots/:botId/rename` | `{name, expectedRevision?}`. `{changed, auditId, revision, bot:{id,name,formerNames}, formerName, mentions}`. The old name stays as a former name. `mentions` lists only places in bots the caller owns. |
| `name.release` | `POST /api/v1/bots/:botId/names/release` | `{name, expectedRevision?}`. `{auditId, revision, bot}`. The former name becomes free for another bot. |
| `mentions.read` | `GET /api/v1/bots/:botId/mentions?name=` | `{mentions:[{kind, id, botId, label, editable, reason?, before, after, count, lines}]}`: the places that still say a former name. |
| `mentions.apply` | `POST /api/v1/bots/:botId/mentions/apply` | `{formerName, items:[{kind, id, before}]}`. `{applied:[{kind, id, botId, auditId, revision}], mentions}`. A text that changed since the review refuses the whole batch. |
| `face.set` | `POST /api/v1/bots/:botId/face` | `{face}`; `face` is a face object, or `null` for the seeded face. `{face, faceCustom, auditId, revision}`. `POST /api/v1/preferences/undo` with `auditId` restores the previous face. |
| `conversation.clear` | `POST /api/v1/bots/:botId/conversation/clear` | `{operationId}`. For a signed-in session and the bot's owner only; a token gets `403`, a person the bot is shared with `403`, a person who cannot see it `404`. Empties the caller's own private conversation with the bot and keeps the bot, its memory, knowledge, schedules, work items and computer. `200` with `{botId, chatId, runs, chats, attachments, replayed}`, where `chatId` is the same conversation, or null when there was none. A repeat of the same `operationId` answers the first result with `replayed: true` and removes nothing sent since; the same `operationId` for another bot is `409`. `503` when its work is still stopping; nothing is cleared then. |
| `bot.delete` | `POST /api/v1/bots/:botId/delete` | `{confirmName}`, the exact current name (`400` otherwise). `200` with `{botId, name, chats, removed, skipped, computers}`. `503` when its work is still stopping or its computers could not be removed; nothing is deleted then. |
| `bot.export` | `GET /api/v1/bots/:botId/export` | No query. The owner's Markdown copy as a download (`text/markdown`, `Content-Disposition: attachment`, `Cache-Control: no-store`). |
| `bot.share` | `POST /api/v1/bots/:botId/share` | `{person, shared, operationId}`; `person` is an account key from `people`, not the caller. `{subject:'bot', id, person, shared, changed}`. A repeat of the same `operationId` returns the same answer. |

The TypeScript types of these shapes are in `contracts/generated/api-types.generated.ts`, made from the OpenAPI document by `npm run contract:export`. `test/scripts/contract-types.test.ts` fails when they are stale.

## Workspace, groups, the Library and pages operations

Rung 2d slice 7c moved the web app's snapshot, groups, the Library and pages onto `/api/v1` (D-753). Every operation is for a signed-in session except `library.list`, which a `read` token calls for the bots it names (`404` for another). A body is strict. A write carries an `operationId` (a UUID) where the legacy route carried an `actionId` or `requestId`, and the thing it changes is named in the path. A conversation, group or bot the caller may not see is `404`. The legacy routes `workspace.read`, `GET /api/v1/events`, `POST /api/messages`, `/api/messages/retry`, `/api/stop`, `/api/chats`, `/api/chats/share`, `/api/chats/settle`, `/api/chats/lifecycle`, `/api/chats/fork`, `GET /api/artifacts`, `POST /api/artifacts/save`, `/remove`, `/delete-request`, `/api/groups*` and `/api/pages*` (but `GET /api/pages/open`) are gone. `/api/chats/fork`, `/lifecycle`, `/api/pages/page` and `/api/pages/scripts` have no operation.

| Operation | Route | Body or query | Answer |
| --- | --- | --- | --- |
| `workspace.read` | `GET /api/v1/workspace` | `chat?`, `transcript=none?`, `scope=chat?` | The account's whole snapshot as the web app draws it (including account-scoped `starterBotSeeded`, or only the selected chat's fields and chat-scoped attention when `scope=chat`), brotli- or gzip-compressed when 1 KiB or more. A chat it may not see is `404 Chat not found.` A token reads `state.read` instead. |
| `chat.retry` | `POST /api/v1/chats/{chatId}/retry` | `{operationId, model?, scope?, regenerate?, content?, expectedRunId?}` | `202` `{id, replayed?, chatModel?}`: the latest turn run again; `400` words when there is nothing to retry, or when `expectedRunId` is not the chat's current run. A repeated `operationId` replays its first outcome before that check. |
| `group.read` | `GET /api/v1/groups/{groupId}/transcript` | | `{group:{id,name,revision}, items, status, queued, retry, readThrough}`. |
| `group.window.read` | `GET /api/v1/groups/{groupId}/windows/{runId}` | | `{runId, botId, botName, askedBy, total, shown, leftOut, leftOutCount, memory:{allowed, withheld}}`: what one bot reply was given. `404` for a non-member or a run with no saved window. |
| `group.create` | `POST /api/v1/groups` | `{name?, people, botIds, persistent, operationId, message?}` | `201` `{id, ...}`. |
| `group.post` | `POST /api/v1/groups/{groupId}/messages` | `{content, addressed?, operationId}` | `202` `{id, addressed}`. |
| `group.retry` | `POST /api/v1/groups/{groupId}/retry` | `{botId, operationId, model?}` | `202`, as `chat.retry`. |
| `group.mark_read`, `group.member`, `group.settings`, `group.leave`, `group.restore` | `POST /api/v1/groups/{groupId}/read`, `/members`, `/settings`, `/leave`, `/restore` | `{through?}`, `{person\|botId, add, operationId}`, `{name?, persistent?, operationId}`, `{operationId}` | `{}`. |
| `library.list` | `GET /api/v1/bots/{botId}/library` | | `{artifacts}`: files, saved messages and links, newest first; `mine` marks what the viewer may remove. |
| `library.save` | `POST /api/v1/chats/{chatId}/library` | `{entryId, text, name?, operationId}` or `{entryId, image:{url,signature}, operationId}` | `201` `{id, name}`; `400` with `reason: 'library_full'` at 200 saves. |
| `library.remove`, `library.delete_request` | `POST /api/v1/library/{id}/remove`, `/delete-request` | `{context}` | `{}`, and `{deleted, failed}`; `409` for another session's `context`; `503` when some items could not be deleted. |
| `page.list` | `GET /api/v1/pages` | `bot?` | `{pages, expiryDays, networkAllowed, pagesHost}`, newest first. |
| `page.visibility`, `page.keep`, `page.delete` | `POST /api/v1/pages/{pageId}/visibility`, `/keep`, `/delete` | `{context, visibility}`, `{context, keep}`, `{context}` | `{page}`; the rules of each are those of [Pages](#pages). |
| `page.from_card` | `POST /api/v1/chats/{chatId}/pages` | `{context, callId}` | `{page}`: the card published as a page. |
| `page_settings.read`, `page_settings.set` | `GET`, `POST /api/v1/page-settings` | `{context, expiryDays}` (7, 30 or 90) | `{expiryDays}`. |

`GET /api/pages/open?page=<id>&v=<n>` is a navigation, not an API call. It starts the sign-in handoff: a browser with no session goes to `/sign-in?next=…`, a browser with one is sent to the page host with a grant that works once for 60 s.

## Attention and push operations

Rung 2d moved attention receipts and web push onto `/api/v1` (D-745). The legacy routes `POST /api/attention/read`, `/api/attention/read-through`, `/api/attention/seen`, `/api/attention/present`, `POST /api/since-away/seen`, `GET /api/push/public-key` and `POST /api/push/subscribe`, `/api/push/unsubscribe` and `/api/push/test` are gone. `POST /api/v1/attention/since-away/seen` (`attention.sinceAwaySeen`) is gone too, with the summary it marked (D-1164). `workspace.read` still carries `attention` for the app. The APNs device operations (`devices.register` and the rest) are in [the APNs guide](native-apps/apns-server.md).

A `read` token calls `attention.read`, and a token narrowed to bots gets only those bots' rows (`404` for the chat of another bot). Every other operation here is for a signed-in session, because a receipt says what a person has on screen and a device is a setting of the account: a token's `403` is the same whatever its scopes. Each body is strict (`400` for a field the contract does not name) and carries the `context` that `attention.read` returned. A `context` that is not the caller's session's is `409`: reload and send again. A chat the caller may not see is `404 Chat not found.`.

| Operation | Route | Input and result |
| --- | --- | --- |
| `attention.read` | `GET /api/v1/attention?chat=&window=` | `{context, chats[{chatId, botId, unread, replies, failures, pending, actionable}], items[{chatId, kind, target, eventId?, messageKey?, at, crossing?}], unread[{eventId, chatId, messageKey, kind, at}], received[...]}`. `unread` and `received` cover the chat named by `chat`. The number in the title and on the badge is `attention.count` of `state.read`. |
| `attention.receipt` | `POST /api/v1/attention/receipts` | `{chatId, context, eventIds}`, 1 to 100 positive ids that belong to the chat. `{saved: true}`. A repeat is a no-op. |
| `attention.readThrough` | `POST /api/v1/attention/read-through` | `{through, context, chatId?, groups?}`. Marks every unread reply up to `through` in the chats the caller can see, in one transaction, and never a failure. Each `groups` entry `{groupId, through, replyAt}` marks that group through the message and reply the page showed. `{saved: true, marked}`; a retry marks 0. |
| `attention.seen` | `POST /api/v1/attention/seen` | `{chatId, runId, context}`. The failed run (or `job-<id>`) is in front of the person. `{saved}` is `false` for a run that has not failed. |
| `attention.present` | `POST /api/v1/attention/present` | `{chatId, viewId, context}`; `chatId` may be `null`. Records which chat this window shows, visible and focused, so a task that ends now sends no push (D-693, D-695). A report counts for 60 seconds and only while one of the account's event streams is open; the client repeats it every 30 seconds and sends `null` when it hides or leaves. `viewId` is 1 to 64 characters. `{saved: true}`. The push it gates has `kind: 'result'` and the shape in [24](blueprint/24-attention-and-notifications.md#what-leaves-the-server). |
| `push.read` | `GET /api/v1/push` | `{publicKey}`, the server's VAPID public key (base64url), made on first use. A browser needs it to subscribe. `503` when the server has no secret. |
| `push.subscribe` | `POST /api/v1/push/subscriptions` | `{endpoint, keys:{p256dh, auth}}`. Registers this browser for attention notifications under the signed-in account. The endpoint must be https on a known push service (Google FCM, Mozilla, Apple or Microsoft hosts); the keys must be a 65-byte P-256 public key and a 16-byte secret (`400` otherwise). A browser already registered by another account moves to this one. At most ten devices per account; the eleventh drops the oldest. `{subscribed: true}`. |
| `push.unsubscribe` | `POST /api/v1/push/subscriptions/remove` | `{endpoint}`. Removes this account's own subscription for that endpoint. Another account's endpoint is left alone and the answer is the same: `{subscribed: false}`. |
| `push.test` | `POST /api/v1/push/test` | `{endpoint}`. Sends one test notification to that device of the signed-in account: `{delivered}`. `404` when the account has no such device. |

## Computer operations

Rung 2d, slice 5 (D-747). The paired computers, the jobs run on them, the native session of Codex or Claude Code, and each bot's own desktop. A token reaches two of them: a `read` token reads a job's progress, and a `chat` token stops a job, each only for the bots it names (another bot's job is `404`). Every other operation here pairs, widens, runs or opens a computer, so it is for a signed-in session only; any token is refused with `403`. Each operation checks the session again before it answers.

- `POST /api/v1/computers/enrollments` (`computer.enroll`) `{capabilities:string[], botIds:string[], access?:"full"|"ask"|"off"}` returns `201` with `{id, code, expires, access, notice, server}`: a one-use code for ten minutes, and the id its setup steps are read by. `*` in `botIds` is an explicit all-bots grant. `access` defaults to `ask`. The signed-in account becomes the computer's owner. A bot the account cannot see is `404`. `server` is the address a computer connects to, which can differ from the one the page opened on.
- `GET /api/v1/computers/enrollments/:enrollmentId` (`computer.enrollment`) returns `{id, expires, steps:[{id, status, detail?, fix?}], workerId}`. `id` is one of `code`, `helper`, `checks`, `connect` and `service`; `status` is `running`, `done` or `failed`; `workerId` is `null` until the computer pairs. Only the account that made the code reads it (`404` for another). The steps live in the coordinator's memory for the code's life and 30 minutes after.
- `POST /api/v1/computers/:workerId/boundary-check` (`computer.boundary`) `{}` asks the computer to try a direct connection from a child process now and returns `{directSocket:"open"|"blocked"|"unknown", checkedAt}`. Owner only. A computer that is offline, or does not answer in 15 seconds, is `400`.
- `POST /api/v1/computers/:workerId/revoke` (`computer.revoke`) `{}` returns `{revoked:true}`. It revokes the credential, asks the computer to cancel and marks unfinished effects `needs_review`.
- `POST /api/v1/computers/:workerId/access` (`computer.access`) `{access:"full"|"ask"|"off"}` sets what bots may run on the computer and audits it. `off` cancels its shell jobs.
- `POST /api/v1/computers/:workerId/tools` (`computer.tools`) `{tools:[name], expectedRevision}` switches which of the tools the computer offers are on for bots. A tool the computer does not offer is `400`, a stale `expectedRevision` is `409`. The answer carries the change `id`.
- `POST /api/v1/computers/:workerId/tools/undo` (`computer.tools_undo`) `{id}` puts the list from before change `id` back, only while it is the computer's latest change (`409` otherwise).
- These are for the account that added the computer. Any other account, the workspace owner included, gets `403` `Only the account that added this computer can change it.`
- `POST /api/v1/chats/:chatId/jobs` (`job.submit`) `{requestId, job}` returns `202` with the job: its id, placement state and reason, and a bounded result when there is one. The same `requestId` with the same input returns the same job. The chat must be visible (`404`) and one the account may work in (`400` `Send this in the group.` for a group's bot chat, `403` for a chat of a bot no longer shared, which is read-only). A Google read is `400`: it runs only through a bot's own `drive_search` or `calendar_read`.
- `POST /api/v1/jobs/:jobId/cancel` (`job.cancel`) `{}` cancels an unplaced job, or asks a placed one to stop and waits for the computer to acknowledge. Scope `chat`.
- `GET /api/v1/jobs/:jobId/events?after=<id>` (`job.events`) returns `{events:[{id, kind, payload, ...}]}`: up to 100 durable events after the cursor. Scope `read`. An unknown job is `404`.
- `POST /api/v1/chats/:chatId/native-sessions/reset` (`native_session.reset`) `{engine:"codex"|"claude", workspaceId, confirmed:true}` starts the next job in that workspace with a fresh native context. It is `400` while a job of that engine is active in the chat. Botroom's history and the computer's own native files are kept.
- `POST /api/v1/chats/:chatId/bot-computer/acquire` (`bot_computer.acquire`) `{requestId}` opens a lease on the bot's own desktop, or answers with the reason it is not ready. Reuse a waiting request's id.
- `POST /api/v1/chats/:chatId/bot-computer/actions` (`bot_computer.act`) `{jobId, action}` sends one validated action (screenshot, click, type, keys, shell) through the stored lease and controller fence. `jobId` is the lease's id.
- `POST /api/v1/chats/:chatId/bot-computer/release` (`bot_computer.release`) `{jobId, status?, attestation?}` pauses the computer. An attestation from the owner can approve a clean primary checkpoint. The app-wide policy never blocks a release.
- `POST /api/v1/chats/:chatId/bot-computer/takeover` (`bot_computer.takeover`) `{jobId, note?}` moves control to the owner after the host contains the bot's work. Returns `{controller, revision}` and emits `chat.updated` SSE. The lease stays open. Active `cloud.jobs` and `botComputer` payloads include `needsReason` when `needsYou` is set (`server/computers/cloud-views.ts`).
- `POST /api/v1/chats/:chatId/bot-computer/handback` (`bot_computer.handback`) `{jobId}` returns control to the bot, emits `chat.updated` SSE, and answers with `{controller, revision}`. When the chat is idle after a human-needed pause, handback automatically submits an owner continuation message so the bot inspects the current page and resumes (`server/runtime/wire/computers.ts`).
- `POST /api/v1/chats/:chatId/bot-computer/dismiss-takeover` (`bot_computer.dismiss_takeover`) `{jobId}` clears a pending `needsHuman` prompt on the chat's active lease without releasing the computer, emits `chat.updated` SSE, and returns `{ok: true, dismissed: boolean}` (`server/computers/cloud-takeover.ts`). Raising a credential or one-time code card in the same chat also clears `needsHuman` automatically.
- Clients may send `X-Botroom-Surface` (`iphone`, `ipad`, `mac`, `mobile-web`, `desktop-web`; parsed by `server/conversation/client-surface.ts`) on conversation and turn requests so bots prefer credential and one-time code cards over live desktop takeover on mobile screens (`iphone`, `mobile-web`).
- `GET /api/v1/chats/:chatId/bot-computer/view/` returns the sandboxed viewer document for the owner's current lease. The browser uses the app's address, and the sandbox gives the document an opaque origin. The response uses `Cache-Control: no-store`.
- `GET /api/v1/chats/:chatId/bot-computer/view/:asset` serves the viewer's fixed asset set: `index.html`, `app` (the viewer page for the iPhone and Mac apps, D-1195), `client.js`, `worker.js`, `favicon.ico` and `inter.woff2`. These routes use the same owner and lease checks.
- `GET /api/v1/chats/:chatId/bot-computer/view/ws?jobId=<id>&mode=<watch|control>` upgrades the parent app's connection to a WebSocket. The server checks the app origin and the owner's session. The job and mode must match the current lease. After upgrade, `4403` means access was refused or ended, `4409` means another viewer holds the computer, and `4410` means the current view ended or changed.
- `POST /api/v1/bots/:botId/computer/stop` (`bot_computer.stop`) `{}` pauses the bot's computer, files kept, and ends any lease.
- `GET /api/v1/bots/:botId/computer/still` (`bot_computer.still`) returns the last frame the bot's computer showed, as the image itself (`image/jpeg` for a browser step, `image/png` for a desktop screenshot), with `Cache-Control: no-store`; 404 when the bot is not visible to you or has shown none. A signed-in session only: no token reaches it.
- `GET /api/v1/bots/:botId/computer/actions?limit=` (`bot_computer.actions`) returns `{actions: [...]}`, the newest steps the bot took on its computer, `limit` 1 to 100 (default 20). Each row has `id`, `at`, `endedAt`, `botId`, `jobId`, `computerId`, `hostId`, `profile`, `actor` (`bot` or `person:<accountId>`), `op`, `host`, `url`, `target`, `decision` (`allowed`, `asked`, `denied`, `waited`), `reason`, `outcome` (`ok`, `failed`, `unavailable`, `unknown`) and `revision`. It holds no typed text, command, page body or secret. Only the bot's owner may read it, in a session: a token gets `403`, an account that cannot see the bot `404`, and any other query `400`. Rows older than 90 days are gone. The trust read (`GET /api/v1/trust`) carries `computerActions`, the rows that were not `allowed`.
- `POST /api/v1/bots/:botId/computer/private-range` (`bot_computer.private_range`) `{cidr, reason, expiresAt}` opens the bot's one private range, replacing any earlier one, or `{remove:true}` closes it.
- The two bot-computer routes with `:botId` are for the bot's owner: a bot the account cannot see is `404`, one it sees but does not own is `403`.
- Left on the legacy router: `POST /api/worker/enroll` and the WebSocket upgrade `/api/worker/connect`. A paired computer calls them with its own credential, not a client.
- A decision on a computer's approval card is `POST /api/v1/approvals/:approvalId/decision`, and a policy card's is `POST /api/v1/policy-cards/:cardId/decision`. The legacy `POST /api/approvals/decide` and `POST /api/cloud/reconcile` are gone: nothing called them.

## Native recheck never runs the action

`approval.recheck` is in v1 without changing the API version.
These operations require the signed-in account that owns the computer and requested the job.
Personal tokens and worker credentials cannot recheck or decide a card.

| Operation | Request | Result in `{data, meta}` |
|---|---|---|
| `approval.read` | `GET /api/v1/approvals/:approvalId` | The exact payload, parsed review, fingerprint, generation, status, decision, `checkError`, `released`, `created` and `updated`. |
| `approval.recheck` | `POST /api/v1/approvals/:approvalId/recheck` with `{operationId, fingerprint, expectedRevision}` | `{operationId, operation, approvalId, status, approval}`. `approval` is the same typed read shape. |
| `approval.decide` | `POST /api/v1/approvals/:approvalId/decision` with `{operationId, fingerprint, decision, expectedRevision?, dwellMs?}` | The existing decision receipt. An allow after recheck requires the current reviewed revision. Deny needs no review. |

A failed check keeps approval status `pending` and sets `checkError` to `native_check_failed`.
A new or legacy action that still needs a check uses `native_check_required`.
Neither error permits an allow. `released` marks a possibly sent earlier allow. Legacy unacknowledged allows use that marker because their past execution is uncertain. A recheck is available for held actions, not already checked actions or completed denials.

Recheck receipt status is `checked`, `held`, `denied`, `pending` or `unknown`.
`checked` leaves the approval pending for a separate owner decision. Recheck never sends an allow or action frame, creates a continuation, or records capability use.
A granted crossing still needs its check audit. A successful recheck records that audit without changing capability usage or `lastUsedAt`.

Keep one `operationId` with the exact fingerprint and displayed `expectedRevision` until its response is known.
`GET /api/v1/operations/:operationId` recovers its durable receipt. Replaying the same request returns its recorded outcome even after the approval revision changes.
Changing the target, fingerprint or reviewed revision under that identity returns `409`.
An explicit retry can resume an interrupted pending or unknown receipt only while its exact fingerprint and held revision remain unchanged. A replacement revision keeps the prior receipt and is never checked under that operation ID. A committed result replays without another check. A recorded failed check advances the held revision, so the next explicit retry uses a new operation ID.
Do not fetch a newer revision and silently repeat a check or owner decision.
Missing or foreign approvals return `404`. Wrong revisions or fingerprints return `409`. Invalid inputs return `400`.
The generated contract includes read, recheck, decision and operation-recovery envelopes with the actual HTTP wrapping.

## Trust, policy, vault and token operations

Rung 2d, slice 7a (D-749). What a bot or a computer may do, the cards a person decides, the secrets an account keeps, the owner's lending of provider keys and personal tokens. Every one changes a grant, a rule, a credential or a setting, so every one is for a signed-in session: a token of any scope gets `403` `operation_denied`, and the reads are session-only too, because they name every grant and secret. A body is strict. A bot, card or request the caller may not see is `404`; one it sees and may not change is `403`. Answers are `{data, meta}`.

- `GET /api/v1/trust` (`trust.read`) returns `{capabilities, audit, status, metrics, pageAudit, computerActions}` for the account. `metrics.unneededQuestions` is `{window, asked, unneeded, rate}`: the questions the person marked "You could have found this" against the questions asked, over 30 days. `GET /api/v1/trust/computers` (`trust.computers`) returns `{computers:[{id,name,online,boundaries}]}`.
- `POST /api/v1/trust/capabilities` (`capability.grant`) `{botId, sink, scope, dataClass, expiresAt, cardId?, fingerprint?}` returns `201` with `{capability}`. Only the bot's owner (`403`). `POST /api/v1/trust/capabilities/:capabilityId/revoke` (`capability.revoke`) `{}` returns `{capabilities}`; an unknown id is `404`.
- `POST /api/v1/policy/rules` (`policy.rule_save`) `{rule, id?, expectedRevision}` and `POST /api/v1/policy/rules/:ruleId/revoke` (`policy.rule_revoke`) `{expectedRevision}` return the policy as the caller may see it. A rule for every bot, or for a bot the account does not own, is the workspace owner's.
- `POST /api/v1/policy/auto-review` (`policy.auto_review`) `{enabled, expectedRevision}`, the workspace owner only. `POST /api/v1/policy/test` (`policy.test`) `{botId, chatId?, effect}` returns what the policy would do, and changes nothing.
- `POST /api/v1/policy-cards/:cardId/decision` (`policy_card.decide`) and `POST /api/v1/policy-cards/:cardId/narrow` (`policy_card.narrow`) `{fingerprint, workspaceId, path}`. A computer's actions are decided by the account that added it (`403`).
- `POST /api/v1/computers/:workerId/access-grants/revoke` (`access_grant.revoke`) `{botId, workspaceId, action, expectedRevision}`, the account that added the computer.
- `GET /api/v1/vault` (`vault.read`); `POST /api/v1/vault/secrets` (`secret.add`); `POST /api/v1/vault/secrets/:name/update`, `/replace` and `/delete` (`secret.update`, `secret.replace`, `secret.delete`). The name is in the path. Each write answers the vault view, which never holds a value.
- `POST /api/v1/credential-requests/:requestId/answer` (`credential_request.answer`) answers a bot's card for a secret or one-time code. Requests with `retention: 'one_time'` keep values in memory only (`server/vault/one-time-secrets.ts`, 5-minute TTL, consumed on first fill, never stored in `vault_secrets`) and release with `status: 'submitted_once'`. When `autoFill` (`{jobId, host, steps}`) is present, the server runs deterministic browser fill and click steps on the active lease (`server/computers/credential-autofill.ts`), stores `autoFillResult`, and delivers the resulting page state to the resumed turn. `POST /api/v1/household/sharing` (`household.sharing`) `{service, enabled}` is the owner's.
- `GET /api/v1/tokens` (`token.list`), `POST /api/v1/tokens` (`token.create`, `201`) and `POST /api/v1/tokens/:tokenId/revoke` (`token.revoke`), as in [Account routes](#account-routes). A token is made only by a session of the last five minutes.

### Starling access uses the owner’s vault session

For the web controls, see [Starling setup](starling.md). The [vault contract](../contracts/schemas/vault.ts) defines both request shapes. These operations require an authenticated owner session.

`GET /api/v1/vault` returns `canConnectStarling`. When the saved key qualifies, `savedStarling` contains `botId`, `approved` and an opaque `fingerprint`. Read the current values before displaying the review.

For the saved key, send only the following body to `POST /api/v1/vault/secrets/starling_read_token/update`. Use the bot ID and fingerprint from the review the owner saw.

```json
{
  "starling": {
    "action": "approve",
    "botId": "<savedStarling.botId>",
    "fingerprint": "<savedStarling.fingerprint>"
  }
}
```

Check that the returned view has `savedStarling.approved` set to `true`. For revocation, use `"action": "revoke"` with the current fingerprint. The result has `approved` set to `false`. A stale review returns HTTP 409. Fetch the view again and show the changed details before asking for a decision. Do not retry automatically. The server rejects changes to `use`, `botIds` or `allBots` in the same request.

For a dedicated key, `POST /api/v1/vault/secrets` takes `connector: "starling_read"`, `name: "starling_server_read"`, a `label`, one owned bot in `botIds` and the token in `values.value`. Omit `fields` and `use`. To remove this connection, send `{}` to `POST /api/v1/vault/secrets/starling_server_read/delete`. This deletes the dedicated key.

## Settings and services operations

Rung 2d, slice 7b (D-750). The legacy routes for settings, a bot's preferences, speech, web search, Home Assistant, the doctor, the cards and questions of a conversation, and a reply's picture and card are gone. Each answers in the contract's envelope. A `read` token reads the doctor (`doctor.read`, `doctor.case`, only a token that reads every bot) and a reply's picture or card (`media_image.read`, `html_card.read`). A `chat` token answers a question card (`question.answer`), cancels a setting card (`setting_card.cancel`) and declines a retry (`doctor.skip`), each only in a conversation of a bot it names. Every other operation is for a signed-in session. A failure of speech, search or Home Assistant carries its cause as `error.reason` (`missing_key`, `bad_key`, `cap_reached`, `not_allowed`, `too_short`), and a body names no `account`: a field an operation does not take is `400`.

- Settings: `GET /api/v1/settings/connection` (`connection.read`; read-only: the mode in force, the addresses and the session `context`), `POST /api/v1/settings/timezone` and `/settings/view`.
- A conversation's cards: `POST /api/v1/chats/:chatId/setting-cards/:cardId/answer` `{timezone}` and `/cancel`, `POST /api/v1/chats/:chatId/questions/:questionId/answer` `{fingerprint, expectedRevision, action, answer?}`, `POST /api/v1/chats/:chatId/onboarding` `{botId, expectedRevision, action, answer?, expectedResponsibilityRevision?}`.
- Preferences: `POST /api/v1/preferences/change` `{botId, chatId?, setting, value, expectedRevision?}` and `POST /api/v1/preferences/undo` `{botId, chatId?, id, expectedRevision}`. The undo answers for every audited change the other operations offer (a rename, a face, a schedule, a model, a title, a model for every bot).
- One model for every bot: `POST /api/v1/preferences/bots-model` `{provider, model}` sets every bot the signed-in person owns and, for the workspace owner, the new-bot model, in one transaction. It answers `{setting, before, after, auditId, revision, model, changedBots, newBots, chatsKeepingModel}`; `setting` is `bots_model:<account>`. Each bot's change is also its own `model:<botId>` row with `batch` set to `auditId`. `POST /api/v1/preferences/bots-model/undo` `{id, expectedRevision}` puts each bot and the new-bot model back while none changed since; otherwise it is `400` and nothing changes. A token is `403` (D-706, D-1148).
- Speech: `GET /api/v1/voice`, `POST /api/v1/voice/settings`, `/voice/keys`, `/voice/keys/remove`, `/voice/providers`, `/voice/providers/remove`, `POST /api/v1/voice/transcribe?chat=&provider=` (the recording is the body, at most 8 MiB), `POST /api/v1/voice/speak?chat=` `{text, provider?, voice?}`, and `POST /api/v1/voice/prepare?chat=` `{text, mode?}` (up to 40,000 characters; `mode` is `'full'` or `'block'`). The last three need the `X-Botroom-Context` header. `speak` answers audio, with the engine in `X-Botroom-Voice`, or `{browser: true, reason}` in the envelope. `prepare` returns `{text, segments, mode, cached, specialBlocks}`: plain prose passes straight through (`mode: 'passthrough'`), while fenced code blocks, tables, and dense technical syntax are adapted for speech (`mode: 'llm'` with deterministic fallback `mode: 'deterministic'`).
- Realtime speech uses a WebSocket upgrade at `/api/v1/voice/realtime/ws?chatId=<id>`. A supplied Origin must match the host. On authenticated servers, use a session with read and send access to the chat. API tokens are refused. Optional `engine` overrides the account choice for this connection. Send binary mono PCM16 at 16 kHz by default, or declare the input rate with `{"type":"hello","inputSampleRate":16000}`. Output is 24 kHz PCM16. JSON controls include `mute`, `barge_in`, `commit` and `end`. `session.ready` identifies the engine. [Check both audio directions](live-calls.md#check-both-directions) separately.
- In-app calls use `GET /api/v1/calls/active`, `GET /api/v1/calls/:callId`, `POST /api/v1/calls/start` and `POST /api/v1/calls/:callId/{ringing,answer,decline,unanswered,end}`. Change incoming calls with `POST /api/v1/account/calls` and read or change the bot switch with `GET` or `POST /api/v1/bots/:botId/calls`. [Outbound phone calls](outbound-phone.md) use separate routes.
- Computer Google checks: `POST /api/v1/connectors/check` (`connector.recheck`) `{workerId, email, service}` (`service` is `'drive'`, `'calendar'` or `'sheets'`) runs one live check for a paired computer's Google CLI row, and `POST /api/v1/connectors/check/dismiss` (`connector.dismiss`) `{workerId, email}` hides failing checks for that computer and Google account until the failure changes.
- Web search: `GET /api/v1/web-search`, `POST /api/v1/web-search/key` and `/key/remove`.
- App connections: `GET /api/v1/managed-connections` and `POST` on the same path with a strict `ManagedConnectionChange` (`connect`, `check`, `reconnect`, `cancel`, `remove`). Setup is session-only and account-scoped. [What ships](managed-connectors/IMPLEMENTATION.md).
- Outside services: `GET /api/v1/outside-services` lists every outside service, what each receives, its DPA and privacy links, whether it is on for this account, and the technology Botroom is built on. It reads local settings only and is session-only.
- Home Assistant: `GET /api/v1/home-assistant`, `POST /api/v1/home-assistant/connect` `{url, token}` and `/remove`.
- WhatsApp ([message your bots on WhatsApp](whatsapp.md)): `GET /api/v1/whatsapp`, `POST /api/v1/whatsapp/pair` `{ownerPhone, mode?, botPhone?}` (`mode` is `'qr'` or `'code'`, and `'code'` needs `botPhone`), `/recipient` `{ownerPhone?, defaultBotId?, voiceReplies?, followUps?}` (`voiceReplies` is `'auto'`, `'always'` or `'never'`), `/test` and `/disconnect` `{logout?}`.
- Apple Health ([connect Apple Health](apple-health.md)): `GET /api/v1/apple-health`, `POST /api/v1/apple-health/config`, `/webhook/rotate`, `/webhook/revoke`, `/disconnect` `{deleteData}`, `/checkpoint-rebase`, and `/sync-pages` (up to 2 MiB for atomic iOS HealthKit change-pages). Push ingestion from Health Auto Export or Shortcuts posts JSON up to 2 MiB to the unauthenticated token-bound endpoint `POST /api/webhooks/apple-health/<token>` (`brh_` token).
- The doctor, for the workspace owner (anyone else gets `404`): `GET /api/v1/doctor?status=&cursor=`, `GET /api/v1/doctor/case?id=`, `POST /api/v1/doctor/run`, `POST /api/v1/doctor/settings` and `POST /api/v1/chats/:chatId/doctor/skip` `{actionId}`.
- A reply's content: `GET /api/v1/media/image?u=&s=&dl=` and `GET /api/v1/chats/:chatId/html-card?call=&theme=&accent=`.

## Groups and sharing

A bot and its 1:1 chat belong to the account that made them. Another account sees the bot only once it is shared with them (`bot.share`) or inside a group they are both in. A chat is never shared on its own (D-908). A chat or group the caller can't see answers like one that doesn't exist. `workspace.read` adds `people` (`{key,name,email,you}` for each account), `bots[].access` (`{mine,owner,sharedWith,limited,groupOnly}`), `chats[].access` (`{mine,owner,sharedWith,canSend}`), the caller's `groups` and `sharingAudit` (the caller's latest 50 sharing changes).

| Method/path | Input or query | Result |
| --- | --- | --- |
| `group.create` `POST /api/v1/groups` | `GroupCreate` | `201`. A group of people and bots, with a first message if the person sent one. The same `operationId` returns the same group. |
| `group.read` `GET /api/v1/groups/{groupId}/transcript` | `before`, `after`, `entry`, `limit` | Messages, bot replies, status and retries visible to this account, as a bounded window. |
| `group.window.read` `GET /api/v1/groups/{groupId}/windows/{runId}` | none | `GroupWindowView`. The messages one bot reply was given, the ones left out, and the notes it could use. Session only. |
| `group.post` `POST /api/v1/groups/{groupId}/messages` | `GroupMessage` | `202`. A message to the group, addressed to the bots the person named. |
| `group.retry` `POST /api/v1/groups/{groupId}/retry` | `GroupRetry` | `202`. One bot's latest turn in the group, run again. |
| `group.mark_read` `POST /api/v1/groups/{groupId}/read` | `GroupRead` | The group marked read up to a message, or to the newest. |
| `group.member` `POST /api/v1/groups/{groupId}/members` | `GroupMember` | One person or one bot added to, or taken out of, the group. |
| `group.settings` `POST /api/v1/groups/{groupId}/settings` | `GroupSettings` | The group's name, or whether it is kept. |
| `group.leave` `POST /api/v1/groups/{groupId}/leave` | `GroupOperation` | The caller leaves the group. |
| `group.restore` `POST /api/v1/groups/{groupId}/restore` | `GroupOperation` | A group that was tidied away, back. |
| `group.message.reaction.set` `POST /api/v1/groups/{groupId}/reactions` | `GroupReactionSet` | The member's reaction on one group message, without starting work. |
| `group.message.interactions.read` `POST /api/v1/groups/{groupId}/message-interactions/read` | `GroupMessageInteractionsRead` | Reactions on visible group messages for the current member. |

A repeated `actionId` (or `requestId` for messages) returns the first result; the same id with different input is refused. Group writes are published to the group's people as `group.updated`.

## Live updates, bot activity and faces

These routes are additive. A client ignores a field or an event type it does not know.

### `GET /api/v1/events` streams change notices

`events.observe` (D-753) is the one stream, for a signed-in session and for a token that reads (see the [application contract](blueprint/23-application-contract.md)). Each frame is `id: <epoch>:<cursor>`, `event: <type>` and a JSON `Invalidation`: `{type, epoch, cursor, resources, data?}`. `resources` names the ids the event is about (`chatId`, `botId`, `groupId`, `jobId`, `runId`, `entryId`, `cardId`), and `data` carries a derived value: a bot's `activity` for `bot.activity`, and the `tool` in use for `progress`. A stream of a signed-in session counts as the person being present; a token's does not. The table below lists each event by type with the ids in `resources`.

| Event | Data | Published when |
| --- | --- | --- |
| `bot.activity` | `{botId, activity}` | A bot's derived activity changes (see below) |
| `chat.updated` | `{chatId, botId}`, and for a session that can read the chat `data.chat`, its run status (`ChatStatus`, no text) | A chat is created, its run starts or finishes, or its lifecycle changes |
| `transcript.appended` | `{chatId}` | A committed transcript entry arrives |
| `transcript.live` | `{chatId}` | The live generation (`pi.live`) or queued steering inbox (`pi.inbox`) changes; at most one per chat every 50 ms |
| `progress` | `{chatId, tool}` | A tool starts (`tool` is its registered name) or ends (`tool: null`) |
| `cards.changed` | `{chatId}` | A pending approval, policy, question, setting or schedule card appears or settles |
| `attention.changed` | `{}` | Attention changes: `null` when it concerns everyone, or the receiving session's own context after a read receipt by its account. Every device of that account receives it; another account's receipt is never sent to you |
| `jobs.changed` | `{chatId, jobId}` | A worker job changes status or records an event |
| `workers.changed` | `{}` | A worker connects, disconnects, goes online or offline, or is revoked |
| `dream.changed` | `{botId}` or `{botId,runId}` or `{runId}` | A bot's dream job starts, changes status or finishes; a dream-all run starts, moves to the next bot or ends (`runId`, with `botId` when it concerns one bot) |
| `settings.changed` | `{key}` or `{key,botId}` | A setting changes. `key` names it: for example `timezone`, `names` (a bot is created, renamed or releases a former name), `subscription`, `whatsapp`, `household`, `calls`, `view`, `doctor`, `notifications` or `voice`. The last two, and some `calls` events, carry `botId`. Ignore a key you do not know |
| `group.updated` | `{groupId}` | A group's messages, members, settings, bot status or closing change. Sent only to the group's people |
| `reset` | `{}` | The `Last-Event-ID` you reconnected with is older than the buffer, from before a restart, or unreadable. Refetch everything |

Reconnecting with `Last-Event-ID` replays missed events from an in-memory buffer of the last 1,000. Events are not persisted. A client that stops reading is disconnected once about 256 KiB is waiting for it; it reconnects and replays or resets.

### `workspace.read` adds `bots[].face`, `faceCustom` and `activity`

- `face`: the bot's resolved face `{v:1, body, color, eyes, eyeScale}`. Without a saved face it is seeded from the bot id with the same FNV-1a function as `web/src/faces/face-spec.ts`.
- `faceCustom`: `true` when a face is saved.
- `activity`: `{state, chatId, label, since, needsYou}`. `state` is one of `idle`, `thinking`, `writing`, `working`, `waiting`, `needs-you`, `failed`, `offline` or `dreaming`; when several apply the order is needs-you, failed, working, writing, thinking, waiting, dreaming, offline, idle. `label` is a privacy-safe live status phrase derived per account from allowlisted tool targets, parallel tool counts, extracted reasoning summary headings, active checklist steps, bounded slow-pause status narration, or fixed phase text (`Thinking…`, `Writing a reply…`) in single-owner private chats, and from generic tool names and fixed phase text only in group and multi-account chats, never raw message text, raw tool arguments, or raw chain-of-thought (D-1212). `since` is an ISO time, and `needsYou` counts pending cards and approvals for the badge. See [bot faces](blueprint/04-bots-and-faces.md#one-derivation-rules-every-surface).

### Faces are owner preferences

The face is set with `face.set`, and a bot is made with its face by `bot.create` ([bot operations](#bot-operations)).

Each face change is audited as preference `face:<botId>` and appears in the bot's preference audit, so `POST /api/v1/preferences/undo` with that row's id restores the previous face, including the seeded one. Faces are stored in the `bot_faces` table; resetting deletes the row. Models cannot change faces; `change_setting` has no face setting.

### Bot names

Rename, release a former name, and review and apply the mentions of an old name are `bot.rename`, `name.release`, `mentions.read` and `mentions.apply` ([bot operations](#bot-operations)). A rename keeps the old name as a former name (`bot_aliases`), so `message_bot`, `store.bot()` and every other lookup by name still reach the bot. A name, current or former, belongs to one bot only. `workspace.read` adds `bots[].formerNames`, newest first.

All three writes are owner-only (`403` for the invited household account, and for undoing a `name:` or `schedule_prompt:` row), take bot ids only (`404` otherwise) and reject unknown fields with `400`.

Each rename or release is audited as preference `name:<botId>`, holding `{name, aliases:[{name, since}]}` before and after. `POST /api/v1/preferences/undo` with that row's id restores the old name and drops exactly the alias that change created; it refuses if another bot took the name since. Old releases read `bots.name` and insert into `bots` positionally as before: the aliases live in their own table.

Bots learn about renames three ways. Each prompt's roster lists every bot as `"Butler (formerly ButlerBot)"`, and the bot's own `You are …` line is rendered before every model request, so a running chat uses the new name from its next request. `list_bots` returns `{id, name, formerNames, responsibility}`. A `message_bot` call that used a former name returns `note: "Note: ButlerBot is now called Butler. Use the new name from now on."`.

`rename_self {name}` lets a bot rename itself, only on a turn that began with the person's own message in the bot's own chat (`run_origins.source = 'owner'` and no parent chat). Delegated, scheduled and continued turns are refused, and the tool has no target, so a bot can't rename another. The audit row's actor is `bot`, which the chat shows as "Renamed ButlerBot → Butler · by Butler at your request · Undo".

## Job bodies

Selected-chat state also reports `progress: {tool:string}|null` while a real tool body is executing. Each chat includes `runStarted`, `runDeadline` and `lastRunStatus` from its persisted run, and `lastRunUsage: {modelCalls,inputTokens,cacheReadTokens,cacheWriteTokens,outputTokens,firstPromptTokens}|null` (that run's conversation model calls summed, and `firstPromptTokens`, the whole first prompt: input plus cache reads and writes; `null` when the run made no call); `busy` covers the harness task or a still-valid active run. These are user-visible phase/elapsed hints, not chain-of-thought, progress percentages or proof an external worker has completed. Active tool names are transient and reappear when the executor resumes; run times survive coordinator restart. Worker-job and approval state remain their own authoritative records. Clients must show connection uncertainty when polling fails rather than infer ongoing thinking from cached state.

Selected-chat state also adds `acknowledgement: {runId,text,plan}|null`, the short line shown while a private request is being prepared. `text` and `plan` are each optional. `text` is the contextual receipt. `plan` appears once the preparation brief exists and is a bounded projection of that brief (up to three concrete steps, or the distinct asks of a multi-part request); a simple request has no plan. It is possible for `plan` to arrive before `text` if preparation wins the race. The plan costs no extra model call, belongs to the preparing run, is not the executor's answer, and carries no permission or routing authority. It is removed on the first real output, Stop, a share change or completion.

`chats[].title` is the label of a conversation, in `workspace.read`, `state.read` and the Doctor: the bot's name, a group's name, or the words of a helper, task or hand-off thread. It is never empty. A conversation has no name of its own, and no route changes the label (D-1135).

Use configured names and workspace IDs, not arbitrary executable paths:

```json
{"kind":"command","command":"node-version","args":[],"workspaceId":"scratch"}
```

```json
{"kind":"agent","engine":"claude","prompt":"Review the test files without changing them.","workspaceId":"scratch"}
```

```json
{"kind":"file","action":"read","path":"report.txt","workspaceId":"scratch"}
```

Commands/agents may include a `workerId` override, which cannot bypass eligibility. Command, agent and file jobs may include `dependsOn: ["<job-id>"]` with at most eight existing jobs in the same bot/chat. Dependencies wait for successful completion, not merely approval; unsuccessful prerequisites cancel dependent work without dispatch. Agents may specify a verified `model`; follow-ups inherit a previously explicit model when omitted. Model changes need a new chat or owner-confirmed fresh context. Exact native session IDs are selected by the coordinator, not accepted from this endpoint. File jobs support `read`, `list` and owner-granted `write`; writes include canonical base64 `data`. All transfers are bounded to 256 KiB. See [worker trust and limits](workers.md).

### Schedule shapes

Schedule `spec` is one of:

- `{"type":"once","at":"2099-01-01T09:00:00Z"}`
- `{"type":"interval","minutes":30}`, every N minutes from when it starts
- `{"type":"interval","minutes":120,"days":[1,2,3,4,5],"start":"08:00","end":"22:00","timezone":"Europe/London"}`, at 08:00, 10:00 … 22:00 (end included) on the chosen days only. `days` uses 0 for Sunday and names the day a window starts; an `end` before `start` crosses midnight into the next morning. 5-1440 minutes.
- `{"type":"daily","time":"09:00","timezone":"Europe/London"}`
- `{"type":"weekly","days":[0,1,2,3,4,5],"time":"08:00","timezone":"Europe/London"}`
- `{"type":"monthly","day":20,"time":"09:00","timezone":"Europe/London"}`; `day` is 1-31 or `"last"`, and a day the month lacks runs on its last day

Zoned shapes run on wall-clock time in their timezone: a time the clocks skip runs at the first minute after the gap, and a time that happens twice runs once. Unknown fields are dropped and wrong types refused (`server/work/schedules/schedule-spec.ts`). Preview before confirming. Bot proposals do not activate until the owner decides. Releases before these shapes can't read them: before rolling back, pause or turn weekly, monthly and windowed schedules back into daily or interval ones, or the older scheduler stops on them.

`manage_schedule {action:'list'|'pause'|'resume'|'edit'|'delete'|'fold', bot?, scheduleId?, prompt?, schedule?, remove?, note?}` is the bots' tool. `list` shows the bot's own schedules, or another visible bot's. Changes need a turn that began with the person's own message in a one-to-one chat (no scheduled, delegated, continued or group turns) and schedules that run as that person. A bot's own schedules change at once, each audited as preference `schedule:<scheduleId>` with actor `bot`, so the chat shows the change with Undo. Another bot's schedules, or its own when policy says Ask, become one `schedule_changes` card in the chat; `fold` is one edit plus deletes, applied together. Selected-chat state carries `scheduleChanges` with `canDecide` for the viewer, and the attention list holds pending ones as `schedule-change-<id>` for the person they run as only.

`workspace.read` includes `settings: {timezone: string|null}`, selected-chat `settingCards`, and `scheduleProposals` with pending/approved/denied history. Pending schedule entries include up to three `occurrences` in UTC milliseconds; an expired one-time proposal has none and cannot activate. Daily `propose_schedule` uses the saved workspace timezone, ignoring model guesses. If unset, it returns `needs_input` and a persisted in-chat setting card. For generic automation, saving the answer prepares the original proposal; direct requested reminders follow the continuation below. `request_workspace_timezone` can offer a proposed value but cannot apply it. Each chat has at most five pending setting cards; state returns pending cards first, then bounded history. Owner-created schedules can explicitly choose another timezone in the existing preview/confirm form. The read-only `app_status` exposes actual settings, pending same-chat cards and implemented controls/limitations; it cannot answer cards or grant access.

Selected-chat `reminderRequests` contains bounded request history and the actual referenced `schedule` (or `null`). For recognized authenticated direct-owner daily/interval reminders, `propose_schedule` returns `scheduled` with the actual schedule instead of another approval. The server uses the source-derived body/time, rejects substituted recurrence/time, and reuses the same schedule on tool replay or restart. A paused reminder stays paused on retry. If timezone is missing, its card carries `reminderRequestId`; answering schedules that already-authorized reminder, whereas historical/generic cards continue to produce proposals. Scheduled reminder occurrences are marked notification-only server-side and all model tool calls are denied under the original run budget. Delegation, other scheduled tasks, continuations, tool output and historic runs without provenance cannot create direct-owner reminder consent. This exception adds no worker, account, spending or external-message authority. `reminderRequests` also lists schedules saved directly from the person's own words (D-1254). Their `kind` is `reminder` when occurrences are notification-only and `schedule` when an ordinary scheduled run follows.

Cloud actions and attestation fields are listed in [cloud computers](computers.md). Raw screenshot data and shell output are sensitive task results, not operational log payloads. There is no API for reading secrets, protected login or vault provisioning.

## Worker protocol

`GET /install/computer.sh` and `GET /install/helper.tgz` need no credential: the script carries the SHA-256 of the archive it downloads and installs the helper, and neither holds a secret. `POST /api/worker/enroll/progress` takes `{code, step:{id, status, detail?, fix?}}` while the one-use code lives (and for 30 minutes after it pairs), answers `{access, capabilities}` for that code, and is limited to 120 calls a minute for each address.

`POST /api/worker/enroll` takes `{code,name}` and returns a one-time raw `{workerId,token}` response. It does not accept the owner token as a worker credential. Keep the code/response private; the worker writes its credential under its protected state directory.

`WS /api/worker/connect?workerId=<id>` requires `Authorization: Bearer <worker-token>` and rejects browser `Origin` headers. Version 1 messages include `hello`, `heartbeat`, `execute`, `receipt`, `event`, `complete`, `cancel` and `ack`. Opted-in native workers also use `approval_request`, `approval_decision` and `approval_ack`; those messages are bound to the job, generation, request ID and exact-payload fingerprint. Each execution message carries a durable job/operation ID and generation. The coordinator's persisted assignment is an outbox: lost dispatches retry only the same operation/generation on the same worker. The worker receipt/tombstone prevents duplicate process starts. Acknowledged completion commits before event buffers are discarded. Frame size is bounded to 65,536 bytes. See [native approvals](approvals.md) for the opt-in and failure behavior.

See [worker setup, reconnect and crash behavior](workers.md) before implementing another worker client.
## HTTPS read permissions use existing policy routes

`POST /api/v1/policy-cards/:cardId/decision` retired `hostScope` under Trust v2; capability grants now send `grant: true`, `expiry` and `scope: "bot" | "account"` with `decision: "allow"` and without `remember: true`. The card must contain a live offer; destinations are recomputed from the current shell job. Only its requesting account, owning both bot and computer, can save it. All-bot scope is owner-only and covers only bots that account owns. A settled retry cannot add or change grant scope. Stale fingerprints/revisions/deadlines, changed inputs/access, revoked ownership and secret-use review reject the grant. Narrowing cards also accept `decision: "deny"` (**Don't add rule**).

`POST /api/v1/policy/rules` accepts explicit host rules with `action:"computer_run"`, `decision:"allow"`, `account`, one to three exact HTTPS `hosts`, and nonempty `methods` containing only `GET` and/or `HEAD`. A bot scope requires `botId`; global scope requires `account:"owner"` and no bot ID. Other command patterns cannot be combined with host rules. The authenticated account must match and own the target bot. Existing owner-only command rule editing remains unchanged; other accounts can create/remove only host rules for their own bots.

`POST /api/v1/policy/rules/:ruleId/revoke` takes `{expectedRevision}`. Removal affects subsequent admission and invalidates pending policy reviews. See [the parser boundary and precedence](action-policy.md#exact-https-host-permissions-cover-only-reads).

## Knowledge routes

The knowledge routes are on `/api/v1` (rung 2d, D-744); the legacy `/api/knowledge*` routes are retired and answer `404`, and so does `POST /api/knowledge/source`, which no client called (a bot still recalls a source with its `knowledge_source` tool). All routes retain authenticated household-owner sessions, origin checks and worker-credential rejection. Bot scope comes from the conversation in the path (`/api/v1/chats/:chatId/…`), not a bot/account field. Household authority is shared; model tools instead bind the actual current conversation server-side. Unknown mutation fields fail closed. A conversation the caller can't see answers `404 Chat not found.` A `read` token reads the notes of the bots it names (`knowledge.search`, `knowledge.read`); every other operation here is for a signed-in session.

| Route | Contract |
| --- | --- |
| `GET /api/v1/chats/:chatId/knowledge?q=…` (`knowledge.search`) | `{notes:[…]}`: bounded eligible private/shared notes and exact revision citations |
| `GET /api/v1/chats/:chatId/knowledge/notes/:noteId` (`knowledge.read`) | One eligible note |
| `GET /api/v1/chats/:chatId/knowledge/export` (`knowledge.export`) | Version-1 `{version:1,notes:["portable Markdown",…]}` for that bot only, including canonical history/tombstones. Bot owner only |
| `POST /api/v1/chats/:chatId/knowledge/notes` (`knowledge.save`) | `{id?,expectedRevision?,source?:{entryId},note:{title,body,type?,tags?,links?,claim?,eventTime?,validFrom?,validUntil?,confidence?,sensitivity?}}`; corrections become private. `source` records the message in entry `entryId` of the conversation (a Pi entry id or a journal entry id) as the note's source, stored as its journal entry id when the journal holds it (D-652) ("Save as memory" on a message), so who can see the note follows who can see that chat (D-UI-054); a second note from the same message is refused as a duplicate. Bot owner only, as before. |
| `POST /api/v1/chats/:chatId/knowledge/notes/:noteId/share` (`knowledge.share`) | `{expectedRevision,requestId}` prepares an exact owner-only policy card, never applies consent |
| `POST /api/v1/policy-cards/{cardId}/decision` | Exact `{fingerprint,decision:"allow"\|"deny",remember?,grant?,expiry?,scope?,dwellMs?}`; `remember:true` saves the card's `rememberRule` (a typed file rule, or on a shell card the exact-command Allow rule, owner only, D-UI-263) and errors when the card has none; sharing disallows remembered authority; repeating the answer a card already records returns that card without applying anything again, a different answer errors. Session only |
| `POST /api/v1/chats/:chatId/knowledge/notes/:noteId/forget` (`knowledge.forget`) | `{expectedRevision,replacement?}`; optional eligible replacement supersedes the old note |
| `POST /api/v1/chats/:chatId/knowledge/restore` (`knowledge.restore`) | `{bundle:{version:1,notes:[…]}}`; validate aggregate existing-plus-new 500-record cap before any publication; identical records add no identities; no overwriting current revisions/tombstones or recreating sharing |
| `POST /api/v1/chats/:chatId/knowledge/rebuild` (`knowledge.rebuild`) | Reconciles index from canonical files, without changing notes |

Existing 64-KiB request limits apply; restore large exports in bounded batches. New captures allow 120-character titles, 8,000-character bodies, 16 hierarchical tags and 16 typed links. Note types: `fact`, `concept`, `project`, `synthesis`; claims: `observation`, `inference`, `commitment`; links: `related`, `supports`, `contradicts`, `supersedes`. Metadata is runtime-validated in this plain ESM application; no TypeScript/lint build is implied. Tools `knowledge_search/read/source/save/share` bind the current bot and preserve root budgets/deadlines. Model capture defaults to the current actual committed user source; source text is not fresh authority. See [Knowledge usage, privacy and recovery](blueprint/10-memory.md#save-and-recall-knowledge) before using exports or activating the migration.

Source-loading awaits in `remember` retain the exact charged originating run and Stop epoch. Publication requires that same run to remain current/running with its original root/deadline, charge and available root budget. A replacement run cannot lend authority to an old capture. Legitimate internal continuations obtain their own invocation under the preserved root/deadline. Owner HTTP note writes retain their separate authenticated human boundary.

Model-only `remember.source` is optional: omission or the literal `"current"` selects the actual committed current-chat user source. The exact compatibility object `{chatId:"current",entryId:"current"}` means the same thing; mixed selectors, arbitrary/unknown IDs, foreign sources and stale IDs never fall back. An explicit older source remains `{chatId,entryId}` with both exact committed IDs, strings bounded to 160 characters; a journal entry id (from `journal_search` or a note's own sources) is the stable form, and a Pi entry id the journal holds is stored as its journal id. Missing supplied identities produce actionable current-source retry guidance without saving a note. Only actual resolved IDs/timestamps are persisted. This does not change any owner HTTP request shape or the exact-ID `knowledge_source` recall contract.

## Providers, models and budgets

The `/api/v1/providers/ollama*` routes are gone (D-895): Ollama is a custom provider, added through `custom_provider.create` with the computer's address plus `/v1` and the key `ollama`.

Rung 2d, slice 6 (D-748). The legacy `/api/openrouter*`, `/api/ollama*`, `/api/providers/custom*`, `/api/subscriptions*`, `/api/models/*`, `/api/settings/models*`, `/api/settings/background-models*`, `/api/household/sharing` and `/api/costs/*` routes answer `404`. Each call acts for the signed-in account only and names no other account. Only `usage.read` takes a token (see [Usage and costs](#usage-and-costs)); every call below is for a signed-in session, and a token gets `403`: each one holds a key, a sign-in, a limit or a choice of model, and a provider's status shows the tail of a key or the address of a server. A runtime refusal (a bad key, a stale `expectedRevision`, an address that does not pass) is `400` with its words; an owner-only call from a member is `403`. Bodies are strict: an unknown field is `400`.

| Method/path (operation) | Body | Result |
| --- | --- | --- |
| `GET /api/v1/providers/openrouter` (`openrouter.read`) | none | The account's OpenRouter settings: `{connected, readable?, last4?, storage, monthlyCapMicros, spend:{from,amountMicros,reservedMicros,currency}, models:{curated,others}\|null, modelsError, rankings}`. `curated` entries carry `tier` (`fast`/`strongest`), `lab`, `price` (USD per 1M tokens) and `enabled`; `others` add `hidden` for preview, beta, dated and free-tier variants. Never the key: only its last four characters. Loads the model list with the account's key at most once an hour. |
| `POST /api/v1/providers/openrouter/key` (`openrouter.key.set`) | `{key}` | Checks the key with OpenRouter, then saves it encrypted for the account, replacing any earlier one. Errors never echo the key. Answers the settings above. |
| `POST /api/v1/providers/openrouter/key/remove` (`openrouter.key.remove`) | `{}` | Removes the account's key; its connected same-model routes and fallback list may answer under its existing preferences. |
| `POST /api/v1/providers/openrouter/models/enabled` (`openrouter.model.enable`) | `{id,enabled}` | Shows or hides one OpenRouter model in the account's pickers. Curated models start shown, the rest hidden. |
| `POST /api/v1/providers/openrouter/refresh` (`openrouter.refresh`) | `{}` | Reloads the account's OpenRouter model list now. |
| `POST /api/v1/providers/openrouter/rankings/key` (`rankings.key.set`), `.../rankings/key/remove` (`rankings.key.remove`) | `{key}`, `{}` | Owner only. Checks and saves the Artificial Analysis key that ranks models into Fast and Strongest, or removes it and its cached rankings. Both answer the OpenRouter view. |
| `GET /api/v1/providers/custom` (`custom_provider.list`) | none | The OpenAI-compatible providers the account may use (D-657): `{providers:[{id,name,mine,filter,fetched,models:[{id,enabled,manual,contextWindow,vision}]}], limit, storage}`. Its own add `baseUrl`, `reachVia`, `key:{last4,readable}` and, for the owner, `householdCanUse`. The owner's providers, shared with a member, show `household: true` and none of those. The key is never returned. |
| `POST /api/v1/providers/custom/test` (`custom_provider.test`) | `{name, baseUrl, key, reachVia?, filter?, models?}` | Calls `GET {baseUrl}/models` with the key and saves nothing. Answers `{url, count, models}`. A fault answers `400` with a plain message that names the URL. |
| `POST /api/v1/providers/custom` (`custom_provider.create`) | the same | Tests, then saves one provider and its key (encrypted), and answers `201` with the provider. Address rules as Ollama's, except a trailing `/v1` is kept. `filter` is a list or comma-separated text of `prefix/*` patterns and exact ids; empty means all, a bare `*` is `400`. `models` are ids typed by hand, accepted only when the server has no `/models`. At most 5 per account, and the name is unique per account, so a retry cannot add a second one. |
| `POST /api/v1/providers/custom/:providerId/refresh` (`custom_provider.refresh`) | `{}` | Re-reads the provider's model list with its own key. Models typed by hand stay; others the server no longer lists are forgotten. |
| `POST /api/v1/providers/custom/:providerId/filter` (`custom_provider.filter`) | `{filter}` | Replaces the filter. Models it no longer allows leave the catalogue at once, and a bot, chat or fallback list that names one is refused at admission with nothing sent. |
| `POST /api/v1/providers/custom/:providerId/models/enabled` (`custom_provider.model.enable`) | `{model,enabled}` | Shows or hides one model in the account's pickers. |
| `POST /api/v1/providers/custom/:providerId/models` (`custom_provider.model.add`) | `{model}` | Adds a model by hand. It must match the filter. |
| `POST /api/v1/providers/custom/:providerId/remove` (`custom_provider.remove`) | `{}` | Removes the provider, its models and its key; answers the providers left. A provider that is not the account's is `400`. |
| `GET /api/v1/providers/subscription` (`subscription.read`) | none | The account's own ChatGPT connection (`connected`), rejected-sign-in state (`expired`) and pending sign-in `flow`. A member with no sign-in of their own uses the owner's while the owner shares it (D-646). May include an authorization URL and manual callback prompt id, never tokens. |
| `POST /api/v1/providers/subscription/flows` (`subscription.start`) | `{}` | Starts one five-minute OpenAI OAuth attempt for the account; repeated calls join the pending attempt. Only one person signs in at a time (Pi's callback listens on one local port); a second person gets `400` until it settles. `202`. |
| `POST /api/v1/providers/subscription/flows/:flowId/respond` (`subscription.respond`) | `{promptId,value}` | Submits the full final loopback callback URL to the matching active prompt. Provider verifies PKCE/state. Never submit a password or API key. |
| `POST /api/v1/providers/subscription/flows/:flowId/cancel` (`subscription.cancel`) | `{}` | Aborts a pending sign-in without removing existing credentials. |
| `POST /api/v1/providers/subscription/sign-out` (`subscription.sign_out`) | `{}` | Deletes the account's own stored ChatGPT credential and audits it. Pi and OpenAI's ChatGPT OAuth expose no revoke call, so the removal is local. New requests refuse subscription models for that account, and same-model routes and its fallback list take over. Signing out with nothing stored answers `{connected:false}`; `400` only when the store can't be changed. |
| `POST /api/v1/providers/subscription/refresh` (`subscription.refresh`) | `{}` | Rechecks OAuth-backed model availability, fetches newly listed chat models from `https://api.openai.com/v1/models`, and persists synthesized specs in `subscription_live_models` (D-1208). A rejected credential stays expired until renewed sign-in succeeds. |
| `POST /api/v1/model-settings/:job` (`model_setting.set`) | `{value,expectedRevision}` | Owner only. `job: 'picker'` with `value: {show?:[modelId],hide?:[modelId]}` sets which offered models the pickers list; `ranking` takes `measured` or `curated`; `new_bot` or `dream` take `{provider,model}` (an offered subscription model) or `null`. Audited as preference `models:<job>`; a stale `expectedRevision` is `400`. Answers `{revision}`. `workspace.read` returns the result as `modelSettings: {picker, jobs}`. |
| `POST /api/v1/model-settings/:job/undo` (`model_setting.undo`) | `{id,expectedRevision}` | Puts back the value from before change `id`, only while it is that job's latest change. |
| `POST /api/v1/background-models/:job` (`background_model.set`) | `{value,expectedRevision}` | Sets only the signed-in caller's model. `job` is `dream` or `understanding`; `value` is `{provider,model}` from the caller's own models. `null` is Automatic for Dreaming and Off for preparation. Answers `{revision}`. Unavailable entitlement and stale revisions are `400`. |
| `POST /api/v1/background-models/:job/undo` (`background_model.undo`) | `{id,expectedRevision}` | Restores that caller's previous choice only while `id` is the latest revision for the job. Answers `{ok:true}`. No other account's change can be undone. |
| `POST /api/v1/model-fallback` (`model_fallback.set`) | `{models:[{provider,model}],expectedRevision}` | Replaces the account's "If a model fails" list, in order (at most 4, no repeats, each a model that account can use). Audited as preference `model_fallback:<account>`. Answers `{models:[{provider,model,name,payPerUse,available}],revision,limit,maxAttempts,maxTries,sameModel:{enabled,revision},auditId}`. A stale `expectedRevision` is `400`. |
| `POST /api/v1/model-fallback/undo` (`model_fallback.undo`) | `{id,expectedRevision}` | Puts back the list from before change `id`, only while that change is still the account's latest. |
| `POST /api/v1/model-fallback/same-model` (`model_fallback.same_model`) | `{sameModel,expectedRevision}` | Turns "Try the same model through my other providers first" on or off for the account (on by default; D-UI-202). `expectedRevision` is `modelFallback.sameModel.revision`. Answers the shape of `model_fallback.set`. |
| `POST /api/v1/household/sharing` (`household.share`) | `{service,enabled}` | Owner only: the per-service switch for letting the household use their key (`openrouter`, `chatgpt`, `tavily`, a speech credential or a custom provider's `id`; D-646). A member gets `403`, and a service that cannot fall back is `400`. Answers `{service,enabled}`. |

`openrouter.read`, `subscription.read` and the web search and voice views say `usingHouseholdKey` (`usingHouseholdSignIn` for ChatGPT) for a member on the owner's key, and `householdCanUse` for the owner. `workspace.read` has `viewer.ownerName`. It also adds the shown models of every provider the account may use, Ollama included, with `custom: true` and `group` (the provider's name), and the account's shown OpenRouter models with `payPerUse: true`, `lab`, `tier`, `price` and the curated-list flags (`curated`, `visible`, `older`); other accounts never see them. A run on a custom provider's model is a `custom_model` cost event with its tokens and no `amountMicros`.

## Usage and costs

`GET /api/v1/usage?month=YYYY-MM` (`usage.read`) returns the signed-in account's usage for a month in the workspace timezone (`month` defaults to the current one; a future month or any other query key is `400`). It has this month's `totals` and the `previous` totals for the same stretch of last month (`comparedTo: "same_time_last_month"`) or all of it for a past month, subscription tokens per `plans` entry (ChatGPT, Codex, Claude Code, with `unreported` sessions whose agent reported no usage), a `daily` series per source for money (micro-dollars), tokens and computer seconds, `bots`, `jobs`, the ten most expensive `topRuns`, this month's `budgets`, the owner's `fixed` costs and, for the workspace owner only, the `workspace` total across every account and `householdUse`: per member and source, the calls and cost on the owner's keys, never content. Nobody gets another account's breakdown. A `read` token reads it, for the whole account: a token narrowed to bots gets `403`, because the cost covers every bot.

`POST /api/v1/budgets {source, monthlyUsd}` (`budget.set`) sets or clears (`null`) the account's own monthly limit for `openrouter`, `cloud_computer`, `speech`, `web_search` or `overall`; it is the one call for every limit, the OpenRouter one included. `POST /api/v1/fixed-costs {name, monthlyUsd}` (`fixed_cost.add`) and `POST /api/v1/fixed-costs/:id/remove` (`fixed_cost.remove`) add and stop a fixed cost; only the workspace owner may (`403` otherwise). Each answers with the current month's report. Unknown fields are `400`. No token reaches these three.

`workspace.read` chats carry `retry:{runId,canRetry,failedModels:[{provider,id}]}` while the latest turn failed and can be retried (else `null`), and each provider error in `view.entries` and in the transcript carries `failure:{kind,retryable,text}` (plain reason, from `describeFailure` in `model-fallback.ts`) beside the raw `errorMessage`. OpenRouter models in `models` carry `overCap:true` when the account's monthly limit is used up.

For the workspace owner only, `workspace.read` also carries `doctorSettings:{enabled,revision,waiting,lastGaveUpAt}` and each chat `doctor:{status,attempts,maxAttempts,nextAt,reason,actionId}\|null` (the doctor's line for the latest turn, for a direct chat or a delegated one, only where the owner asked; `status` is `waiting`, `retrying`, `gave_up` or `not_retried`). For every other account both keys are absent, not null ([doctor](doctor.md)).

## Pages

These routes are for the Library and Settings, on the app origin, under the person's session. All of them act on the signed-in account's own pages: another account's page answers 404. A write carries `x-botroom-context` (the session's context, as for attachments) and a JSON body of at most 4 KiB with only the fields named here. The bar over an open page does not use these routes. It runs on the page host and has its own, listed in [14](blueprint/14-tools-and-connectors.md#what-the-owner-does-from-the-bar).

A page is `{id, botId, botName, chatId, title, visibility, version, keep, expiresAt, created, updated, removed, removedReason, link, scriptsOff}`. `version` is the newest. `expiresAt` is `null` for a kept page. `removed` is a time once the page is deleted or expired, and `removedReason` is then `deleted` or `expired`. A removed page keeps its row so its link can answer.

- `GET /api/pages/open?page=<id>&v=<n>` is a navigation, not an API call. It starts the sign-in handoff: a browser with no session goes to `/sign-in?next=…`, a browser with one is sent to the page host with a grant that works once for 60 seconds. With no page host it goes to `/p/<id>/`.

`GET /api/v1/trust` also returns `pageAudit`: `[{id, kind: 'page', createdAt, botId, pageId, version, event, detail, actor}]` for this account, newest first. `event` is `publish`, `visibility`, `scripts_on`, `scripts_off`, `delete` or `expire`. `detail` is the visibility chosen, or "scripts on" or "scripts off" for a publish.

An unknown id, another account's page and a page the caller cannot open all answer 404. A page that has gone answers 410 on its own host.

## Trust results use the generated client

The browser client validates trust reads, boundaries, capabilities, rules, decisions, narrowing and file-grant revocation against their complete output schemas.
An incomplete accepted result reports uncertainty. Recovery reads current state without submitting another mutation.
The operation paths and authorization stay unchanged.

## Message actions and work results validate generated outputs

Use `message.interactions.read` to read personal reactions and `message.reaction.set` to change one reaction.
Both bind the stored message target. Submit a reply through `chat.submit` with its optional `replyTo` target.
The server resolves the quote and keeps quoted content outside typed-word grants.
Schedule and dream adapters validate complete generated results before success or cache writes.
If an accepted result is incomplete, read current state before another change.

## Onboarding and ask_user routes

Optional per-bot setup and per-task intent questions store answers before returning success. Neither treats answers as consent or exposes an owner-answer route as a model tool. [Try the setup flow](blueprint/04-bots-and-faces.md#give-a-new-bot-a-job).

### State and setup commands

Selected direct-chat `workspace.read` (`GET /api/v1/workspace`) adds `onboarding` or `null`; delegated chats return `null`. Existing bots without a row stay unchanged. Fields include `botId`, `introChatId`, `editorChatId`, `status` (`active`, `paused`, `saved`), `step`, `revision`, `baseRevision`, `questions`, `question`, `answers`, proposed `brief`, `currentResponsibility`, `currentRevision` and `conflict`. One introduction stays anchored to the first direct chat; resuming in another chat moves the editor, not the introduction.

`POST /api/v1/chats/:chatId/onboarding` accepts only:

```json
{"botId":"<bot-id>","chatId":"<direct-chat-id>","expectedRevision":0,"action":"answer","answer":"Compare primary sources"}
```

Actions: `answer`, `back`, `skip`, `pause`, `resume`, `edit`, `save`, `reconcile`. `answer` requires a nonempty string of at most 1,000 characters. `reconcile` additionally requires `expectedResponsibilityRevision` matching the displayed current revision, retains the newer responsibility as baseline and preserves answers. `save` writes responsibility through `Preferences.change` with `actor: human_setup`; audit and setup state commit atomically. It requires an unchanged baseline revision and current policy authorization. The complete brief must fit the existing 16,000-character responsibility limit. All commands require the latest interaction revision and a matching direct bot/chat.

Setup is configuration, not a suspended task: pausing/skipping does not complete external work, start a model turn or grant authority. No existing bot responsibility changes during migration.

### Task questions

Model tool `ask_user` has the existing `inspect` effect, resource `ask_user`; unknown tools still fail closed. Example validated arguments:

```json
{"questions":[{"question":"Which subject should I investigate?","options":["History of maps","Navigation technology"]}],"kind":"decision","tried":["Read the project notes"]}
```

Use `ask_user` only after completing all independent authorized work, for ambiguous irreversible actions, direct memory contradictions, or blocking missing secrets. Never ask clarifying trivia before researching; use sensible reversible defaults instead. Closely related details can stay together when they are easy to understand. Required permission scope and consequences must not be shortened away.

New requests accept one focused question (`kind` required: `decision`, `consent`, `credential`, or `missing_fact`; non-empty `tried` required for `missing_fact` and `decision`, D-1152), with nonempty text up to 500 characters and zero to three suggested strings of at most 200 characters. Use no suggestions for a free-text answer. Custom answers are always available. Arrays/objects as strings, prototype keys and unknown fields are rejected. The server binds current chat, tool task, original run/root/deadline, lineage and responsibility revision; the model cannot choose them. Replaying changed question input fails. Only one new pending card is allowed per chat; expired or invalidated cards do not block a follow-up. Previously stored multi-question cards remain answerable and replayable without changing their payload, fingerprint, answers or deadlines. Presentation returns the latest 50.

In direct private 1:1 chats started by the person (including continuation runs), `ask_user` registers a tracked `conversation_requests` entry answered naturally in the person's next message, settled with `resolve_user_request`, dismissible via `POST /api/v1/chats/:chatId/conversation-requests/:requestId/dismiss`, and auto-expired after 7 days; in scheduled, delegated, helper, and group runs, it creates an intent question card (`needs_input`). See [user requests](user-requests.md).

`ask_user` returns `needs_input` for a pending card, not completed work. Independent eligible tools remain usable; the model must not poll. A replay of a settled card can return its answer inline without also delivering another continuation.

`workspace.read` (`GET /api/v1/workspace`) adds selected-chat `intentQuestions` with stable `id`, `fingerprint`, `revision`, `step`, `questions`, `answers`, `status` and `delivery` journal status. Owner answer route:

```json
{"id":"<card-id>","chatId":"<original-chat-id>","fingerprint":"<card-fingerprint>","expectedRevision":0,"action":"answer","answer":"History of maps"}
```

Send it to `POST /api/v1/chats/:chatId/questions/:questionId/answer` with the normal authenticated same-origin JSON session. Actions are `answer`, `back` and `cancel`; answer length is 1–1,000 characters. Final answers are immutable; duplicate/stale/conflicting submissions reject with 400 and cannot duplicate effects. Worker credentials, missing authentication and cross-origin calls are rejected before mutation. `owner`, consent, bot/worker IDs, grant selectors and extra fields are unsupported.

### Continuation and invalidation

Question creation and its `action_continuations` identity commit together. The final answer updates the same durable row; the continuation worker releases it once with key `action-result-intent-<id>`, original root tool budget and original deadline. Submission provenance is `internal`, not owner/reminder consent. The existing chat supplies the original request context; no fresh task authority is minted.

Stop/cancel, expiry, changed lineage, policy Deny or any responsibility revision invalidate release. Checks run again after asynchronous busy/admission seams. Saved answers remain inspectable, but invalidated/expired answers cannot restart effects. A coordinator restart retries only the stable continuation identity. Current policy, worker grants, exact reviews and remaining tool budget still govern all subsequent actions. The UI retains unsent composer/answer text across polling; unsaved partial drafts are in-memory and do not survive a full page reload.

### Persistence and rollback

Additive tables: `bot_onboarding`, `intent_questions`; continuation kind `intent` reuses `action_continuations`. Inserts name their columns. Worker protocol remains version 1; no host configuration, account, native history or credential migration is required. Older clients can ignore the additive state and continue chat, but cannot display/answer the new controls.

## Inbound webhooks and app triggers

Inbound webhook intake runs outside browser session and CSRF checks (`server/http/webhook-intake.ts`), while management routes require a signed-in owner session (`server/http/webhook-routes.ts`, D-1209).

### Intake routes

- `POST /api/webhooks/{triggerId}` (`wh_[a-f0-9]{32}`): verifies the raw request body (at most 256 KiB, `413` over limit) in constant time against the trigger's secret (`standard_webhooks`, `github`, `stripe`, `linear`, `hmac_sha256`, or `shared_secret`). Rate-limited at 120 requests/min per IP and 60/min per trigger (`429`). Returns `202` when accepted, `200` on a duplicate delivery key, `401` on invalid or missing auth, `404` on an unknown or disabled trigger, and `405` on non-POST methods.
- `POST /api/webhooks/composio`: verifies Composio v3.1 Standard Webhooks headers (`webhook-id`, `webhook-timestamp`, `webhook-signature`) against `BOTROOM_COMPOSIO_WEBHOOK_SECRET`. Fails closed with `503` (`composio_webhook_unconfigured`) when the secret is unset, `401` on bad auth, and `202` (`{ok, matched, deliveryIds, duplicate}`) on valid deliveries.

### Owner management routes

All routes below scope to the bot owner's private chat and return the generated OpenAPI envelopes in `contracts/schemas/webhooks.ts`:

- `GET /api/v1/bots/{botId}/webhooks` (`webhooks.read`): lists visible webhook and app triggers, available Composio app triggers for the owner's connected accounts, `webhookOrigin`, `composioWebhookUrl`, and `composioWebhookConfigured`.
- `POST /api/v1/chats/{chatId}/webhooks` (`webhooks.create`, `201`): creates a generic inbound webhook trigger and returns its generated secret once.
- `POST /api/v1/chats/{chatId}/app-triggers` (`webhooks.createAppTrigger`, `201`): provisions a Composio v3.1 trigger instance for a connected app and stores the linked trigger row.
- `POST /api/v1/webhooks/{triggerId}/edit` (`webhooks.edit`): updates label, prompt, filters, debounce (0 to 300 s), or `trustedSource`.
- `POST /api/v1/webhooks/{triggerId}/enabled` (`webhooks.enable`): pauses or resumes the trigger and syncs remote enabled state for Composio triggers.
- `POST /api/v1/webhooks/{triggerId}/delete` (`webhooks.delete`): deletes the trigger, its encrypted secret, and its remote Composio instance when applicable.
- `POST /api/v1/webhooks/{triggerId}/rotate-secret` (`webhooks.rotateSecret`): rotates a generic webhook's signing secret and returns the new value once.
- `POST /api/v1/webhooks/{triggerId}/test-capture` (`webhooks.testCapture`): arms or cancels test-event capture mode (up to 900 s) so incoming deliveries record without waking the bot.
- `GET /api/v1/webhooks/{triggerId}/deliveries` (`webhooks.deliveries`): lists recent delivery records (up to 200 stored per trigger, headers redacted).
- `POST /api/v1/webhook-deliveries/{deliveryId}/replay` (`webhooks.replay`): re-queues a stored delivery through the runner.

Verify both surfaces offline with:

```sh
node --test test/work/webhooks.test.ts test/work/composio-triggers.test.ts
```
