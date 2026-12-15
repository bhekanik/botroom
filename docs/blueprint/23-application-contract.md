# 23: Application contract

This document owns transport, envelopes, operation identity, receipts, recovery, the two machine catalogs and the invalidation stream. It does not own the nouns, whether a crossing is allowed, or which credential and model an allowed call uses (D-373). The conversation's shape is [06](06-the-conversation.md); trust is [18](18-trust-and-egress.md); provider and budget selection is [13](13-models-and-providers.md). Process topology, machines and the deployment are [01](01-architecture.md) and [28](28-delivery-and-operations.md).

The rule the whole document serves: a client can lose its connection at any moment and still find out what happened, without a second effect and without loading a second client's view of the database (D-042, D-050). Every rule below cites the decision it rests on; the log is [31](31-decision-log.md).

> Bot client, live in `213faf765925` from `89afabc7`: create, face, delete and share parse canonical results before UI success. Existing bot schemas, details and roster passed read-only proof. Actual mutation recovery retains disposable proof. Whole-rung checks remain open. [Release proof](../delivery/generated-bot-operations-20261115.md).

> Computer settings client, live in `b84eebd41f7f` from `b021123b`. Six methods parse five canonical results before displaying pairing codes, refreshing state or offering Undo. Five schemas and the existing Computers screen passed read-only proof. Job/session, desktop methods and whole-rung checks remain open. [Release proof](../delivery/generated-computer-settings-20261115.md).

> Job/session client, live in `790ec39081f7` from `c72d5e66`. Four methods parse existing canonical results before success. Published schemas, served parser assets and an existing safe screen passed read-only proof. Runtime authority, request identity and native behavior stay unchanged. Desktop methods and whole-rung checks remain open. [Release proof](../delivery/generated-job-sessions-20261115.md).

> Desktop lifecycle client, live in `7e200fa902e9` from `fd40fdaa`. Four methods parse canonical results before success while preserving waiting, terminal, checkpoint-error, zero and null variants. Published schemas, served parser assets and the existing Computers screen passed read-only proof. Runtime authority and execution stay unchanged. Action results and whole-rung checks remain open. [Release proof](../delivery/generated-desktop-lifecycle-20261115.md).

> Desktop action client, live in `a53438940349` from `367d4c68`. Results match the generated request before success. Incomplete actions retain drafts and cannot trigger a follow-up screenshot. Normalized browser/refusal/secret-fill variants remain valid. Published schema, served parser and the existing Computers screen passed read-only proof. Runtime authority and execution stay unchanged. Whole-rung checks remain open. [Release proof](../delivery/generated-desktop-actions-20261115.md).

## The contract is four layers with inward-only dependencies

A request passes through an adapter that parses bits, a facade that decides, and domain services that act. Nothing above touches storage, and nothing below imports HTTP.

| Layer | Path | Owns | May import |
|---|---|---|---|
| Contract | `contracts/` (`schemas/`, `client/`, `display/`, `generated/`; `index.ts` is the server’s entry) | Serializable inputs, results, errors, operation metadata, OpenAPI | The schema library only |
| Application | `server/application/*.ts` | The trusted principal, complete authorised operations, receipt lookup, recovery semantics | Contracts, injected domain services |
| Adapter | `server/http/*.ts` | Hono composition, versions, method/media/query strictness, byte and stream adaptation, status mapping | Contracts, application interfaces, the access adapter |
| Domain | `server/runtime/compose.ts`, `store.ts`, `policy.ts`, `execution`, `dream`, the tool modules | Execution, persistence, policy, provider adapters | No Hono, no web module |
| Clients | `web/src/data/`, `scripts/examples/conversation.sh` | Presentation, cache reconciliation, drafts, reconnect | The public contract only |

The dependency rule is the point of the split: a second transport cannot bypass an authorisation check that lives below the transport, and a web bundler cannot reach the SQLite handle. Fail the build when `web/**` or the example imports runtime, stores, credentials, worker implementation or Hono server route types, and when a contract module imports any adapter. A narrow import-direction check is justified because this boundary is the feature (D-043).

There is no services facade: BK removed it with rung 16b (D-991). Outbound model and provider calls keep the admission specified in [13](13-models-and-providers.md) and [26](26-cost-model.md).

> Voice client, live in `630ff1c122f7` from `22fe7f1f`: `contracts/schemas/voice.ts` names the existing settings, transcript and browser-fallback outputs. The generated facade parses all eight operations. Required values fail validation when missing. Provider metadata keeps its real omissions. Browser construction depends on the shared schema bootstrap, including spend holds. Connection keeps its existing boundary. Other web domains remain unmigrated. [Release proof](../delivery/generated-voice-20261114.md).

> Web search, live in `6838dc6e8548` from `ef464be9`: all five settings responses use the generated parser before reaching Tools, settings, the setup card or cache writers. Eight concrete files have source-pattern controls. The actual HTTPS response, Tools and saved limit fields passed the live read-only check. Other schema migrations and whole-rung checks remain open. [Release proof](../delivery/generated-web-search-20261114.md).

> Home Assistant, live in `f7dd5aced1d3` from `9ca18e57`: read, connect and remove use the generated parser before cache writes. Five concrete consumers have source-pattern controls. The actual HTTPS view and both Tools/settings displays passed the read-only check. Fixture proof covers rejection, connection and removal. Other migrations and whole-rung checks remain open. [Release proof](../delivery/generated-home-assistant-20261114.md).

> Record search, live in `1e51cacb4a27` from `3a318899`: the palette and Search page parse generated results and retain required nullable `compactionId`. Ten concrete readers have source-pattern controls. HTTPS parsing, both empty-result displays and two normal telemetry receipts passed live proof. Nonempty compactions and failure recovery retain separate fixture proof. Other migrations and whole-rung checks remain open. [Release proof](../delivery/generated-record-search-20261114.md).

> Bot names, live in `d6c768ecb20f` from `7a07b67a`: four name and mention responses use generated parsers. Six concrete readers have source-pattern controls. Inline rename, fresh review, selected application, former-name release and Undo passed on two disposable live bots. Cleanup preserved the original account bot IDs and names. Other migrations and whole-rung checks remain open. [Release proof](../delivery/generated-bot-names-20261114.md).

> Library, live in `3395f1076cee` from `3f533b58`: four outputs use generated parsing across Library, artifact filters and both save branches. Uncertain saves retain their operation IDs. The live save/replay/list/remove check passed and preserved original Library and conversation entry IDs. Partial deletion keeps separate fixture proof and its existing anchor retry limit. Other migrations and whole-rung checks remain open. [Release proof](../delivery/generated-library-20261114.md).

> Pages app client, live in `733eb693990c` from `e6fbaf07`: seven operations use generated parsing. Valid caches and optimistic Keep rollback survive malformed output. Actual HTTPS parsing, Library’s empty-page state and the saved expiry passed read-only live proof. Mutations keep separate disposable fixture proof. Authority and public-shell APIs stay unchanged. Other migrations and whole-rung checks remain open. [Release proof](../delivery/generated-pages-20261114.md).

> General settings client, live in `15726ee3f2d5` from `825f7aa9`: timezone, automatic naming and Nerd view parse generated mutation receipts. Nullable producer values, separate title/audit counters, pending recovery, audit/Undo and newest-change rollback stay intact. The live Nerd view change/reload/restore passed. Timezone and naming stayed unchanged and retain disposable mutation proof. Other migrations and whole-rung checks remain open. [Release proof](../delivery/generated-general-settings-20261114.md).

> Doctor client, live in `7394fd08e6d6` from `48c61049`: five outputs and browser methods parse generated results. Incomplete Run now counts fail, and cache/pending recovery stays intact. The live HTTP check verifies the canonical schemas and anonymous/non-owner refusal. Owner overview/detail UI acceptance remains open because owner access is unavailable. Runtime behavior and native rendering stay unchanged. Other migrations and whole-rung checks remain open. [Release proof](../delivery/generated-doctor-20261114.md).

> OpenRouter client, live in `350dd86601cf` from `e37a782c`: seven methods parse generated results before rendering, cache writes or success. The actual member response and shared-key Models section passed read-only live proof. Saved settings stayed unchanged. Null values, optional evidence, key clearing and recovery retain their meaning. Runtime authority, accounting and native rendering stay unchanged. Other migrations and whole-rung checks remain open. [Release proof](../delivery/generated-openrouter-20261114.md).

> Custom-provider client, built and unreleased on 14 November 2026 from `b90e4627`: eight methods parse three generated outputs before rendering, cache writes or success. Own and borrowed projections keep their required fields. Typed inputs, key lifetime, manual-model fallback and explicit retry stay intact. Root still owns full gates, release and live proof. Rung 2d and S48 remain open. [Build log](../archive/build-log/rung2d-custom-providers-generated-client-20261114.md).

> Ollama client, live in `79adc03e493c` from `34b27f69`: five methods parse complete generated results before rendering or cache writes. The actual disconnected settings and Models card passed read-only live proof. Saved state stayed unchanged. Connected states and mutations retain fixture proof. Address checks, pending recovery, bulk Undo and runtime behavior stay intact. Other migrations and whole-rung checks remain open. [Release proof](../delivery/generated-ollama-20261114.md). Removed by D-895: Ollama is a custom provider and the five methods no longer exist.

> Usage client, live in `3b4290ee8f81` from `93068413`: four methods parse complete generated reports before rendering or cache writes. The live current/historical Usage screens passed with the release account. Caps and fixed costs stayed unchanged. Mutation and owner-only view proof remain in disposable fixtures. Runtime accounting and native rendering stay unchanged. Doctor owner UI acceptance and whole-rung checks remain open. [Release proof](../delivery/generated-usage-20261114.md).

## Hono runs on Node as an adapter, adopted one route at a time

Hono owns HTTP parsing, middleware, serialisation and streaming. It never decides whether a person may read, spend, execute or approve (D-043).

- Pins: `hono@4.13.14` and `@hono/node-server@2.1.5` on Node `>=24`, with `zod@4.6.7`. Strict TypeScript and ES modules apply to `contracts/`, `application/` and `http/`; `server.mjs` stays ES-module JavaScript. No wholesale `.mjs` rewrite, no Bun, no second framework (D-043).
- Dependency eligibility is rechecked at implementation time: current advisories, Node compatibility, a seven-day minimum release age, no unpinned install scripts. A pin that fails the check moves; the direction does not.
- One coordinator, one `DATA_DIR` lock, one Node listener, one worker `WebSocketServer`. The worker upgrade stays outside browser-cookie auth with its own bearer token, browser `Origin` rejected and 65,536-byte frames, because it is a different principal (D-041).
- During migration exactly one handler is selected per frozen method and path, before the body is read: Hono for a migrated route, the existing Node handler for everything else. A consumed body is never handed to a fallback. The seam is removed when Hono covers the catalog (D-061).

Two adapter limits were measured, not assumed, and both shape the code: the Node adapter must build a native `Request` for chunked binary bodies instead of using `overrideGlobalObjects:false` (a private-field crash, hono#5538), and a supplied SSE `onError` does not stop this Hono version appending the raw exception, so the producer catches and emits its own sanitised terminal event (`server/http/node-listener.ts`, `server/http/events.ts`). Both are recorded results, not preferences (spike S2).

Startup order is fixed, because a wrong origin silently changes who may act: resolve `DATA_DIR`, deployment identity, origins, secret references and the web-serving mode; acquire the coordinator lock; open the three databases; construct runtime and services without fetching credentials or launching a login; construct HTTP and attach the worker upgrade once; listen. A missing optional provider degrades one capability to `auth_required`, never the whole process (D-040, D-067).

## `/api/v1` is contract version 1

`CONTRACT_VERSION = '1'`. The path is major-versioned; the version number is in every response envelope and in `GET /api/v1/capabilities`. Within a major version, change is additive only: new optional fields, new routes, new operations, new event types. A breaking change needs a new major and a stated retirement of the old one (D-044). The rule binds from the first iOS build on a phone. Before that, a rung may change a shape when the web app, the scripts, the OpenAPI document and the catalog change in the same release (D-711).

- `GET /api/v1/capabilities` returns the version, the operation ids this principal can use, and the limits. `events.observe` appears only when a position feed exists, so a client never subscribes to a stream that cannot work.
- `GET /api/v1/openapi.json` is generated from the Zod registries at request time and is authenticated. It is the only specification: no separately maintained Hono RPC contract, because two contracts drift (D-044).
- Clients tolerate unknown response fields and unknown event types but validate the fields they require. Servers reject unknown enums, unknown fields and unsupported operations before any effect, rather than guessing an approximation.
- The support window is the current and the immediately previous supported client release, additive v1, and an explicit major retirement (Q19, [32](32-open-questions.md)).

### Envelopes are fixed

[The operation schemas](../../contracts/schemas/operations.ts) define the response envelopes. Files and streams use their own representation.

`meta.requestId` is a fresh UUID for every HTTP attempt and is the correlation id in logs and in the doctor. `meta.epoch` and `meta.cursor` appear on a read that establishes live observation, which is what makes the handshake below possible. `operationId` appears in an error only when the failure belongs to a known operation.

An accepted duplicate returns the same admission and result references with the command's documented status. A rejected command is never reported as accepted to make idempotency look tidy.

### Errors are a list of client actions

| Status | Code | Meaning and client action |
|---|---|---|
| 400 | `invalid_input` | Bad JSON, schema, operation id or query. Correct it; do not resend automatically |
| 401 | `auth_required` | Missing, expired or revoked credential. Repair sign-in; keep drafts |
| 403 | `operation_denied` | Authenticated but not permitted. Offer the permitted repair; never retry as another account |
| 404 | `not_found` | Missing, or deliberately concealed. Refetch visible state; do not infer ownership |
| 405 | `method_not_allowed` | Only GET and POST reach v1 |
| 409 | `idempotency_conflict` | Same operation id, different payload, or a card already decided (D-512). Read the receipt and review the input |
| 413 | `payload_too_large` | Over the measured limit. The message names the real limit |
| 415 | `unsupported_media` | A POST body that is not exactly `application/json` |
| 422 | A domain code | Structurally valid but inapplicable. Show the domain sentence |
| 429 | Admission | Local rate or concurrency limit. Honour `Retry-After`; no paid retry loop |
| 502/503/504 | Upstream, `unavailable`, `outcome_unknown` | Read the operation outcome before retrying a mutation |
| 500 | `internal` | Correlation id only, never a raw upstream body or stack |

[Application failures](../../server/access/refusals.ts) carry the reason. [The HTTP adapter](../../server/http/app.ts) maps that reason to a status. An internal error asks the client to recover the operation before resending work, because an effect can precede the failure.

Trust and provider failures keep their own codes rather than being flattened: `auth_required`, `not_entitled`, `budget_exceeded`, `processor_not_allowed`, `unsupported_capability`, `cancelled`, `outcome_unknown` (D-044, D-047). `auth_required` is the 401 code for the caller's own session; a capability that needs provider repair reports the same word against the capability, with its repair action, so a broken speech key never reads as "signed out". A client branches on the code, not on the prose.

### Limits are per route and measured

The capabilities response and the message validator read the same limits. Read the [message schema](../../contracts/schemas/chat.ts) for the values.

Each route limits the bytes it can receive before it processes the body. A refusal names the configured limit so the person can change the request (D-044). Read the [HTTP routes](../../server/http/) and the [application schemas](../../contracts/schemas/) for the route limits.

### Method, media and query strictness are per route

Only GET and POST reach v1; anything else is 405. A v1 POST requires exactly `application/json` (parameters allowed), else 415. Unknown query parameters are refused per route: state accepts only `chat`; operations, approvals, stop and messages accept none; the event stream accepts none at all. Request bodies are strict objects: `null`, arrays, primitives and unknown fields are 400. This is why a typo in a client surfaces immediately instead of being silently ignored (D-044).

## Every route is one operation with one identity and one receipt

Three identities are kept apart because they answer different questions (D-050):

- `requestId`: this HTTP attempt. Generated by the server, returned in `meta`, meaningless across retries.
- `operationId`: the same intended command across retries. Chosen by the client, a lowercase UUID, stable for the life of the command.
- `expectedRevision`: the state the caller reviewed. A stale review cannot be applied to newer state.

A payload fingerprint covers every field that changes authority or effect: account, resource, model, attachment identities and approved input. For `chat.submit` it is `sha256(JSON.stringify(['chat.submit', account, chatId, text, attachmentIds]))`.

The admission sequence for a command:

```text
parse operationId, validate input, check scope
   |  deny -> typed refusal, no effect
   v
find the account-scoped reference
   |  found, same fingerprint -> return that receipt (never a second effect)
   |  found, different fingerprint or resource -> idempotency_conflict
   v
bind (account, operationId) inside the admission transaction, then admit
   v
runtime work: queued -> running -> waiting_for_approval -> terminal
   v
response lost or process died -> operation.read, then evidence
                                never a new identity, never a blind replay
```

A receipt claims success only on evidence: `succeeded` requires the answer entry to exist, `failed` requires evidence there was no effect, and anything the receipt cannot prove is `unknown`, which is neither. Concurrent duplicates of the same identity are coalesced in process, so a double click cannot start two runs.

Receipt execution states are `queued`, `running`, `waiting_for_approval`, `succeeded`, `failed`, `cancelled`, `interrupted`, `unknown`. An approval decision receipt carries `pending`, `approved`, `denied`, `invalidated` or `unknown` plus the run generation it bound to; a Stop receipt carries `pending`, `cancellation_requested`, `already_terminal` or `unknown`.

Recovery is a read: `GET /api/v1/operations/:operationId` returns the original receipt with its native run or dream identity and whatever output is available. Repeating the original command with the same identity and unchanged input returns the same receipt, so a client never has to invent a new identity to escape an uncertain response. A terminal receipt without an answer, a dispatch whose outcome is unknown, a missing submission and an answer-id mismatch all report `execution: unknown` with `outcome_unknown`.

Stop can return `unknown` after it cancels the run but before it stops all work. For the latest run, web workspace state, session reads of `GET /api/v1/state` and group transcripts offer `stopRetry` to the requester. The offer contains the run ID, the original operation ID and the expected revision if the original request used one. Repeating Stop with those values resumes the unfinished Stop. The offer goes away if a new run or child chat starts, a newer person-submitted direct computer job (`execution_jobs.direct = 1`) is still active, or a newer person-initiated cloud computer binding (`cloud_bindings.owner = 1`) is still open. Bot-initiated jobs or bindings from an uncancelled run do not supersede its Stop retry. These checks apply to the chat and its Stop tree. The same checks return `409` if a client sends the old retry or sends a fresh Stop (with a new operation ID) against an already-cancelled run whose Stop tree has been superseded. While a Stop cleanup is in flight, a concurrent Stop with a distinct operation ID claims a `pending` receipt readable at `GET /api/v1/operations/:operationId` and settles once cleanup completes.

Two failure rules follow:

- A provider request that may have been sent is claimed before it is sent, keyed on kind, version, task id, phase, compaction, attempt, cutoff, provider and model. A second request at the same checkpoint, including an automatic model retry, is refused and latched uncertain. A request after a completed context compaction is a new prompt, because the overflow response was received.
- A v1 send that would steer a run started outside the contract is refused, because that run has no recoverable identity. Existing configured route fallback is unchanged; there is no automatic provider retry for a mapped v1 turn, so the person sends the input again as new work.

Disconnecting releases observation only. Stop is the only thing that cancels accepted work, it is idempotent, it targets one authorised generation, and it answers `already_terminal` for a run that finished unless newer work superseded an already-cancelled run (`409`). Passive compaction write entries queued in Pi do not keep a stopped desk busy for follow-up messages. A request-bound upload or preview may abort with its request (D-051).

An approval decision binds the approval id, the operation id, the expected revision, the approved-input fingerprint and the current run or job generation. A decision for an expired or replaced generation cannot authorise newer work, and repeating an identical decision returns the saved result without a second grant.

### The client chooses the operation id before it sends

The rule that makes recovery real: the client persists operation identity and input before the first POST, and the server never invents an identity on the client's behalf.

The shipped conformance client does exactly that (`scripts/examples/conversation.sh`):

- It makes each operation id with `uuidgen` and writes it to a file in its private work folder before the first `POST`.
- It reads the token from a header file with mode 0600 (`curl -H @file`), never from a command line.
- It sends the same operation id twice and checks that both answers name the same run, then asks `GET /api/v1/operations/<id>` to wait for the reply and to recover it. It never resubmits to recover.
- A 401 means the token was revoked or expired: the script stops and says so. A response lost on the network is asked about with the same id, which is what "outcome unknown" asks of a client.

Erasing content must not free an identity. Workspace reset and the deletion of a discarded chat remove the chat reference and the dispatch evidence, but `chat_operation_identities` keeps exactly `(account, operationId)` and nothing else: no chat, run, prompt, hash, output or timestamp (D-052). Without it, a replay of an erased command would become a new effect.

Receipt retention is terminal receipts at least 30 days, unknown and unsettled receipts longer, and the compacted-replay markers for the lifetime of the deployment (Q19).

## The operation catalog is the coverage boundary

Every route, socket and static pattern is a row in `docs/runtime-services/operation-catalog.json`. The catalog is the answer to "did we miss something", so it is data plus a check, not prose (D-045).

Machine state: S1 (2026-11-06) recorded 217 unique method-and-path rows, 191 of them `user_api`. The catalog now has 221 rows. Channels are `user_api` 195, `special_http` 10, `access_allowlist` 13, `worker_websocket` 1, `static_web` 1, `error_boundary` 1. Ten rows have a non-legacy owner: four in `server/application/chats.ts`, three in `server/application/decisions.ts`, two contract-metadata rows in `server/http/app.ts`, and the `/api/messages` delegator. 211 rows are still `legacy (not migrated)`.

Each row carries `method`, `path`, `operation`, `channel`, `input_schema_ref`, `query_schema_ref`, `body_limit_ref`, `identity_permission_ref`, `effect`, `revision_idempotency_ref`, `status_representation_ref`, `tests[]`, `source_refs[]`, `application_owner`, `release_slice`. Where no independent schema exists, the exact handler is the schema and response authority, and a test pointer marks source coverage rather than a passing test.

Ownership status is one of three words, and only these (D-735, D-940):

| Status | Meaning |
|---|---|
| `v1` | The application operation owns it and the official client uses `/api/v1` |
| `platform` | A separate authentication, worker, static or protocol boundary owns it |
| `retired` | The route is gone, with its replacement observed on the live release |

A row becomes `v1` only when the behaviour and authority contract is written from source and tests, the operation is extracted, both surfaces delegate to it, the official client consumes the v1 shape, and parity, negative-authority and fault tests plus the real journey have run. A file moving, or a generic route accepting JSON, never counts (D-045, D-061).

The gate: `npm run check:runtime-catalog` rejects a literal `/api/` path in `server/entry/http-server.ts`, `server/http/request-listener.ts`, `access.ts` or `policy.ts` that no row classifies, a Hono handler with no row, and an unclassified outbound dispatch site. It is deliberately not a general route analyser, so a new router expression needs a reviewed update to the check in the same change.

## The v1 surface exposes desks, not chats

One continuous conversation per bot and audience is final, and no surface offers a chat list, a new chat, an archive or a fork (D-372). The API follows the product: what a person can name, they can call.

Target operations, with names frozen in the catalog at the slice that builds each one:

| Operation | Route | Shape |
|---|---|---|
| `state.read` | `GET /api/v1/state?chat=` | The caller's bots, desks, owner-scoped `botComputers` (sessions only), the selected desk's tail, `meta.epoch` and `meta.cursor` |
| `transcript.read` | `GET /api/v1/chats/:chatId/transcript` | One page: `before`, `after`, `around` a run, or `entry`, with `limit` 1 to 200. `view=default`, which is the default, returns the rows of the default view; `view=all` returns every row the caller may see (D-686, rung 2c) |
| `desk.open` | `POST /api/v1/desks` | `{botId, operationId?}` returns `201` with the desk's `chatId`; idempotent per bot and audience |
| `chat.submit` | `POST /api/v1/chats/:chatId/messages` | `{operationId, text, attachmentIds?}`, `202` with the original receipt |
| `operation.read` | `GET /api/v1/operations/:operationId` | The original receipt and outcome |
| `approval.read` | `GET /api/v1/approvals/:approvalId` | The authorised card |
| `approval.decide` | `POST /api/v1/approvals/:approvalId/decision` | `{operationId, expectedRevision?, fingerprint, decision}`, durable receipt |
| `run.stop` | `POST /api/v1/runs/:runId/stop` | `{operationId, expectedRevision?}`, durable receipt |
| `run.details` | `GET /api/v1/runs/:runId/details` | The "How was this done?" sheet of one request (D-673). `runId` is the request's root run. It returns the steps in order across every slice, the approvals and their outcomes, what was read with its sources, the cost and tokens, and the model route. A caller who may not see a step gets it withheld, under the audience rules of the work line (D-355, [05](05-workspace.md)). It needs no Nerd view setting (unbuilt) |
| `events.observe` | `GET /api/v1/events` | Scoped invalidations; `Last-Event-ID: EPOCH:CURSOR` |
| `attachment.upload` | `POST /api/v1/chats/:chatId/attachments?operationId=&name=` | Bounded binary upload mapped to a resource receipt: `{attachmentId, resourceId, ...}`. The `operationId` is the attachment id, so a repeat is the same file. `attachment.delete` is `POST /api/v1/chats/:chatId/attachments/:attachmentId/delete` |
| `resource.read` | `GET /api/v1/resources/:resourceId/content` | Authorised bytes, safe type and disposition, no path (D-053) |

> Historical snapshot before rung 2d: 17 v1 routes were live: the 11 of rung 2b (capabilities, OpenAPI, state, events, operation receipt, approval read, approval decision, run stop, message submit, `search.read` and `search.event`) and six of rung 2c: `desk.open`, `transcript.read`, `attachment.upload`, `attachment.delete` (not in the table above: a person can remove a file before sending it), `resource.read` and `run.details`. `transcript.read` answers `view=default` and `view=all`; `all` is still the default when `view` is missing, because changing a published default is a change of shape. `view=default` drops a message's tool calls and results, and an entry that holds nothing else, through `contracts/display/default-view.ts`. A call that changes a preference stays as a mark with no arguments and no result (D-NAT-175). A card is not part of the transcript, so no approval card is in either view. `resource.read` takes `attachment:<uuid>` and `artifact:<id>`, and the upload's `operationId` is the attachment id. `run.details` returns the steps (name, words, state), the settled approvals in the person's verb (`You allowed`, `You denied`), what the request read, and the cost the caller carried. The words of an approval come from the bot's own sentence, or "One <kind> action" for a policy card; a token reaches a run only of a bot it names, and any other run answers `404 Run not found`. The official client's conversation (open a desk, page the transcript, add, download and delete a file, download a Library file) calls only `/api/v1`; the legacy routes for those are retired. It still reads state and events on the legacy `/api/state` and `/api/events`, and its v1 shapes are hand-written (`web/src/data/api.ts`, `web/src/data/conversation-api.ts`). The shipped `state.read` returns `chats[]` with `id`, `botId`, `title`, `busy`, `canSend` and `archived` (`ChatState` in `contracts/schemas/operations.ts`), not the `desks[]` shape below.

Desk identity on the wire:

```ts
type DeskSummary = {
  chatId: string; botId: string;
  audience: `account:${string}` | `group:${string}`;
  title: string; busy: boolean; canSend: boolean;
};
type StateData = {
  bots: { id: string; name: string }[];
  desks: DeskSummary[];
  chats: ChatState[];    // the shipped shape, kept beside desks until the next major version (D-510)
  selected: string | null;
  view: { entries: PublicEntry[]; window?: unknown } | null;
};
```

`state.read` lists the caller's own desks and the groups the caller is in. Delegated and group-backing threads are created and read by id; they never appear as a roster entry. `DeskSummary` has no `archived`, because nothing archives (D-372). `chats[]` keeps its shipped shape, `archived` included, until the next major version, because removing a field inside a major version breaks a client of the previous release (D-044, D-510). A selected `chat` the caller cannot see answers like a missing one, with the same status and body as a chat id that never existed, because a distinct refusal would confirm the id exists.

What the contract deliberately does not expose:

- No chat list, no `POST /api/v1/chats`, no create-conversation route. Opening a bot is `desk.open`, and the shipped `chatId` and `chat.submit` names stay on the wire (D-461).
- No archive, settle, chapter, fork or title-search operation.
- No route where a body names the account. Ownership comes from the principal.
- No hidden storage bypass for an official client: a private maintenance path may stay administrator-only, but no client depends on it.

Historically, hidden threads used legacy routes. Group operations moved to v1 in D-753 (D-372, [09](09-group-chats.md)).

Naming: `chatId` and `chat.submit` stay on the wire because the desk's backing conversation is a `chats` row and the operation shipped. The word describes storage, not a product noun; every user-facing surface says desk (D-461, [05](05-workspace.md)).

## Legacy routes retire one operation at a time

The following migration procedure governed the legacy router before its removal (D-061, D-753).

The handoff for one capability:

1. Write the behaviour and authority contract from current source and tests, with representative responses. Record known defects separately; do not preserve an unsafe bypass for parity.
2. Extract the complete operation into `application/`, and leave the current entry point as a delegating adapter. Prove a direct application call enforces the same authority.
3. Route both the legacy path and the v1 path through that operation. Hono handles protocol mechanics only. The legacy status, body and headers do not change.
4. Move the official client's call to the generated contract. Presentation, optimistic state, drafts and reconciliation stay in the client.
5. Run focused parity, negative-authority and fault tests plus the real journey. Remove only the replaced dispatch code, in that slice.
6. Release through the manual channel, record source and artifact identity, then re-fetch and rebase before the next step.

A route with no target equivalent is deleted rather than migrated: chat list, archive, settle, chapters, fork, title search. The deletion happens when the desk surface that replaces its purpose is live, and the catalog row becomes `retired` in the same change. No legacy path is removed before its replacement is observed on the live release (D-068).

## Events are invalidations, and the snapshot carries the truth

An event says "look again" and nothing else. Bodies come from authorised reads, so an event cannot leak a transcript, a card, a grant or a secret, and authorisation stays in one place (D-055).

```ts
type Invalidation = {
  type: string;      // one of the twelve below, or `reset`
  epoch: string;     // runtime epoch, a UUID chosen when the feed is constructed
  cursor: string;    // monotonic digits, at most 16
  resources: Record<string, string | number>;  // minimal ids only
  data?: Record<string, unknown>;              // derived, never content: activity, tool kind, setting key
};
```

`resources` admits only `chatId`, `botId`, `groupId`, `jobId`, `runId`, `entryId` and `cardId`, and only when their visibility check passes. A visibility check that throws drops the event: fail closed. An event carries no revision and no body: a revision in an event is a claim that may already be stale by the time it is read, so the client reads the object and its revision together. `data` may carry a bot's `activity`, a tool's kind or a setting key, so a face or a tool line changes within a frame; it never carries text, a card, a grant or a secret (D-509). `chat.updated` may carry `data.chat`, the chat's run status (`ChatStatus`: ids, busy, run and lifecycle fields, no text), only to a session of an account that can read the chat (D-1179).

| Type | Resources | Meaning |
|---|---|---|
| `bot.activity` | `botId` | A bot's derived activity changed |
| `chat.updated` | `chatId`, `botId`, and `data.chat` (run status, no text) for a session that can read the chat | A conversation was created, started or finished a run, or changed title or lifecycle |
| `transcript.appended` | `chatId` | A committed entry arrived |
| `transcript.live` | `chatId` | The live reply changed; at most one per conversation per 50 ms |
| `progress` | `chatId` | A tool started, or ended (empty) |
| `cards.changed` | `chatId` | A pending approval, question, setting or schedule card appeared or settled |
| `attention.changed` | none, plus the receiving session's own `accountContext` | The caller's attention list changed |
| `jobs.changed` | `chatId`, `jobId` | A worker job changed status or recorded an event |
| `workers.changed` | none | A computer connected, disconnected, went offline or was revoked |
| `dream.changed` | `botId`, `runId` | A dream job or a dream-all run changed |
| `settings.changed` | none | A setting named in the payload changed |
| `group.updated` | `groupId` | A group's messages, members, settings, status or closing changed |
| `reset` | none | The cursor is unusable. Refetch everything |

`chatId` in an invalidation names the desk's backing conversation. Event types are additive: a client ignores one it does not know, with bounded diagnostics and no user-visible error.

**The epoch and the cursor.** The epoch is a fresh UUID per feed construction, so a restart invalidates every old cursor. The cursor is a monotonic integer that starts above anything a previous process could have issued, so a pre-restart cursor reads as older than the buffer by construction. A `Last-Event-ID` that is malformed, ahead of this process or older than the buffer yields one `reset` and no replay. There is no durable event log and no event sourcing: a log would become a second source of truth that disagrees with the database (D-055).

**Bounds.** The replay buffer holds 1,000 events in memory. A `: ping` every 15,000 ms revalidates the session on every ping, so a session that ended without Better Auth deleting its row loses the stream within 15 seconds; a deleted session (sign-out, a password change that revokes sessions) and a token revoke close the stream at once (D-741); a revalidation that has not answered by the next tick also drops the stream. A client with more than 256 KiB of unsent backlog is disconnected rather than queued without bound: it reconnects and repairs, which costs a snapshot and cannot exhaust the process. `retry: 3000` is sent first.

### The handshake cannot lose an event between snapshot and subscribe

A snapshot and a subscription taken in the wrong order lose every event published between them, and the loss is invisible. So the order is fixed:

1. Capture the feed position (`epoch` and `cursor`) before the awaited snapshot read.
2. Open the stream, or subscribe, and buffer invalidations while the snapshot is in flight.
3. Return the snapshot with `meta.epoch` and `meta.cursor` from step 1.
4. Replay the buffered invalidations, then refetch the reads they name.

A state read performs zero SQLite writes across both the application and authentication databases (D-1203). Overdue runs and policy cards are projected in memory on read while background sweeps and mutations persist expiry; missing `conversation_life` rows return defaults without inserting rows; and read-only `Botroom-Prefetch: 1` requests verify signed session cookies directly against Better Auth's resolved signing secret without renewing live sessions, deleting expired rows, or bumping token `lastUsed`. RFC 9110 `Accept-Encoding` negotiation runs before mutating handlers and rejects unacceptable encodings with `406` and `Vary: Accept-Encoding` (SSE streams stay exempt and missing-chat `Botroom-Prefetch: 1` requests return `204`). The store memoises 512 prepared statements, and fourteen additive indexes keep a snapshot at 37 to 205 ms over eight months of history instead of growing with the transcript (D-058).

Paging follows from the same rule. A snapshot carries only the tail, roughly the last 150 entries starting at a turn boundary so a tool call is never cut from its result, plus `window: {start, firstId, lastId, total, hasEarlier, hasLater}`. Older entries come from `transcript.read` by id, because an id is a stable cursor. A cut does not change what the read returns: the transcript is the whole journal in time order, with no compaction row and no hidden range (D-670). A streamed reply is fetched as entries after the last one held, one fetch per conversation at least 250 ms apart, and an `after` page that does not continue the held run discards the run and takes a full snapshot. In the harness this turned 113 MB of decoded JSON into 0.78 MB.

Unknown event types are ignored. A 404 from the stream, or a missing stream, shows as down with backoff; a 1.2-second poll is not the mechanism (D-055, D-057).

## The outbound catalog marks every crossing

`docs/runtime-services/outbound-catalog.json` is the second machine inventory: every Botroom-owned call that leaves the process, with its credential owner, policy owner, usage owner, migration owner and release slice. S1 recorded 18 families and 91 dispatch sites; it now holds 19 families across 94 dispatch sites plus 1 internal adapter site. No family is migrated. The Slice column is the catalog's own `releaseSlice` label from the old runtime ladder, not a rung in [30](30-roadmap.md).

| Family | Credential and execution owner | Slice |
|---|---|---|
| `chat` | Requester's Pi runtime, account keys or local route | 9 |
| `openrouter` | Account-encrypted key, Pi streaming | 8/9 |
| `rankings` | Owner's Artificial Analysis key | 11b |
| `speech` | Account keys or a structured Google service account, local endpoints | 10/10b |
| `search` | Account or shared household Tavily key, `HomeBackedSearch` Firecrawl fallback, cache and caps (D-820) | 11 |
| `job-search` | Account or shared household Firecrawl key, checked before save (D-820, D-824) | 11f |
| `fx`, `weather`, `media` | Public reference rates, configured weather hosts, signed image proxy | 11b to 11d |
| `cloud` | Deployment key, SDK lifecycle, envd actions | 11e |
| `push` | Deployment VAPID plus per-device subscription | 11f |
| `connectors`, `personal-tools`, `worker-native`, `browser` | Worker-local or browser-local credentials; Q21 exceptions | Q21 |
| `live-evals` | Evaluation-only exception | evals |
| `watches`, `web-read` | Watches and the shipped page reader | 11 successors |

Two rules keep this honest. Trust decides whether a crossing is allowed; this layer decides which provider, credential and budget an allowed call uses, and neither may answer for the other (D-373). And "all external services" is not claimed while any path is unclassified or while an execution-local exception is unrecorded: browser voice, embeds and media, and worker-native CLI traffic stay where they execute, with declared policy and provenance (D-045, Q21).

Missing usage is never recorded as zero. A registry entry authorises no new processor, provider login or paid call (D-048, [26](26-cost-model.md)).

## The headless client proves the contract from outside

`scripts/examples/conversation.sh` is a network-only script: `bash`, `curl` and `jq`, no Botroom, database, provider or framework code. It is a conformance journey, not a product CLI: no command framework, no release channel, no agent skill, and the token never on a command line or in source (D-062, D-703).

The six-step completion journey, in order:

1. Start the coordinator with `BOTROOM_SERVE_WEB=0` and no web build. Sign in as a normal account.
2. Discover capabilities, read state, submit a uniquely identified message.
3. Drop the response and the event connection. Prove the work continued, then recover the same operation and its saved output.
4. Decide a permitted approval or Stop the intended run, and demonstrate one refusal from another account or a narrower grant.
5. Upload bytes from the client's filesystem, reference the returned resource, download identical bytes elsewhere.
6. Reopen the official web app and verify the same saved work.

Steps 1 to 3 were proved on the live release, and the curl journey of rung 2c repeats all six (D-703). Step 3's automated separate-filesystem walk was recorded on 2026-11-13 against a coordinator with no web app (spike S9, [32](32-open-questions.md#s9-result-2026-11-13)).

`BOTROOM_SERVE_WEB=0` keeps authentication, the worker upgrade, the listener, protected routes, headers, body limits and accepted work, and returns 404 for root, SPA and static paths. Any value other than unset, `1` or `0` fails startup. The web build is an artifact of a normal release; API-only is an alternative mode, not permission to omit it.

## A conversation with curl is the test of the contract

BK's test for the separation is that he can talk to a bot with no app (D-701). So the conversation journey is a shell script that uses `curl` and `jq` and no Botroom code, and it runs on every release (D-703). Rung 2c builds it.

The token is in a header file with mode 0600, as one line, `Authorization: Bearer <token>`. `curl -H @file` reads it, so the token is never on a command line.

```sh
auth="$HOME/.config/botroom/auth-header"
api="$BOTROOM_ORIGIN/api/v1"

curl -sS -H @"$auth" "$api/state"                      # the bots, and each bot's conversation
curl -sS -H @"$auth" --json '{"botId":"<bot id>"}' "$api/desks"   # open one; the answer holds its chat id

op=$(uuidgen); echo "$op" > operation-id               # save the identity before sending
curl -sS -H @"$auth" --json "{\"operationId\":\"$op\",\"text\":\"What is on my list today?\"}" \
  "$api/chats/<chat id>/messages"

curl -sS -N -H @"$auth" "$api/events"                  # ids only; wait for this conversation
curl -sS -H @"$auth" "$api/chats/<chat id>/transcript?limit=5"    # the reply
curl -sS -H @"$auth" "$api/operations/$op"             # what happened, after a lost response
curl -sS -H @"$auth" --json "{\"operationId\":\"$(uuidgen)\"}" "$api/runs/<run id>/stop"
```

The field names in each answer come from `GET /api/v1/openapi.json`, which stays the only specification. The script fails when a call it makes is not in that document.

A message sent with a token is the person's message. It gives no address, names no host, and gives no standing authority, no setting change, no pay-per-use model, no kept constraint, no active About you entry and no reminder consent, until a lift is built (D-706, D-713; spike S74 showed a job can use the token); each of those asks with a card in the app (D-704, D-706, [18](18-trust-and-egress.md)). A token posts only in a conversation that its own account alone reads. Current code: the headless example and the user agent that made a cookie session a token are gone; the curl script uses a real token (D-738).

## Authentication is on every route, and the browser keeps its own boundary

The principal is constructed only by the access boundary, from the session or credential, and attached to the request out of band. A body field or a header cannot choose an account (D-049).

- Every v1 route requires a principal. An unauthenticated v1 request returns the 401 error envelope, not an HTML page and not a redirect.
- Two accounts per workspace at most. Only the primary owner invites the second. Unrelated users need separate deployments (D-354).
- Personal client tokens are named, scoped and revocable. They require recent re-authentication to issue, default to seven days with a thirty-day maximum, and are stored as a hash plus a display ID. Revalidate them on each request and SSE ping. `read` and `chat` ship; `approve` remains unshipped (D-704, D-713).
- Expand token eligibility one operation at a time (D-809). Start with scoped reads that do not expose credentials and reversible controls such as mark read or pause. Resuming a schedule is not a narrowing action: it may restart effects. Grant, credential, sharing and approval operations remain session-only. A bearer-token message does not acquire the authority of the person's own words.

- A worker token authenticates the worker channel only. It cannot log in, read a provider key or reach the coordinator's filesystem (D-041).
- Better Auth stays behind a named endpoint allow-list. No wildcard mount, no permissive CORS answer instead of an origin allow-list.
- Cross-origin requests are refused twice: `Origin` must be an allowed origin and, with more than one origin configured, match the arriving `Host`; and `Sec-Fetch-Site: cross-site` is refused.
- Static serving is an exact-name allow-list read once at startup, with hashed assets immutable for a year and everything else `no-store`. An unknown browser address gets the shell with a real 404, so the app's own NotFound renders; `/api/*`, a missing asset and a non-HTML request stay plain 404, and a missing build answers 503 on app routes only (D-065).

The CSP is the security boundary, not a header to relax for convenience (D-064):

```text
default-src 'self'; img-src 'self' blob: data:; style-src 'self';
script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; media-src blob:;
frame-src 'self';
frame-ancestors 'none'; base-uri 'none'; form-action 'self'
```

Voice playback adds `media-src blob:` (D-257). No `unsafe-inline`, no `unsafe-eval`, no style hash. Every response also carries `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` and `Permissions-Policy: microphone=(self), camera=(), geolocation=()`. This is why the web app uses Base UI's `disableStyleElements` flavour and why the build sets `assetsInlineLimit: 0` (D-063).

## How it feels when the contract is doing its job

Transport work is invisible until it fails, so the visible part is only the moment a person needs to know something the wire cannot tell them. The concept is the quiet room, and the threshold is at its edge: a state that crosses the threshold with the person's work is shown once, in the room's own voice (D-057, [03](03-design-concept.md)).

- The eye stays on the conversation. A connection state is one slim line under the conversation header, never a modal, never a badge on the bot, never a permanent spinner.
- Four states, told apart, because "disconnected" alone is unactionable: `live` (no line at all), `connecting` ("Reconnecting…" with a countdown and Retry now), `down` on the server ("Reconnecting…", same treatment), `offline` in the browser ("You're offline. Botroom reconnects when you're back.", with no Retry that cannot work). Returning to `online` opens a fresh stream at once.
- A send whose response was lost reads "checking whether this was sent", which is a different sentence from "failed to send". Only the second may offer a new attempt; the first offers recovery of the same operation.
- On reconnect the saved work catches up quietly: drafts, unsent text, an open key editor and the focused field survive; scroll position is restored; historical messages do not animate in again. A refetch never steals focus, because the person was in the middle of something.
- A settled decision shows the authoritative outcome and who decided it, when current policy permits; a card decided on another device shows decided, not pending.
- Errors appear where the failed thing is, not in a global banner: the approval in the card, the credential in the Settings row, the send under the composer, with input preserved so nothing typed is lost.

Nothing in the room advertises the transport: no epoch, no cursor, no request id, no route name, no gateway host. Those live in details, logs and the doctor ([27](27-doctor-observability-and-evals.md)).

## What is not built

Pages are a target (D-582). On the app origin they add `GET /pages/:id/open`, which checks the session and the page's audience and redirects to the page host with a one-use grant, and the operations to list, change the visibility of, turn scripts on for and remove a page. The page host is not part of `/api/v1`: it serves the shell, the files and `/_open` and `/_v`, and every other path there is 404 ([14](14-tools-and-connectors.md)).

The web retains hand-written domain and schema shapes. Rung 2d also needs whole-slice live conformance, an API-only demo and S48 evidence. The [release record](../delivery/api-v1-surface-20261113.md) distinguishes the live checks from those open requirements.

## Every client shares personal roster order

D-774 adds optional `roster` metadata to each visible bot in both `workspace.read` and `state.read`.
The canonical shape is `{pinned, pinOrder, lastMessageAt, lastMessageId, revision, signal}`.
`pinOrder`, `lastMessageAt` and `lastMessageId` are nullable. The server stores times as epoch milliseconds and ignores client clocks.
`signal` is `reply`, `input`, `approval`, `failure` or null. Derive it from this account's filtered attention and normal visible conversations.
The server chooses approval before input, then failure, then reply. Clients use the same meaning and no English-label inference.
Older clients ignore the additive field. Before the server supplies it, newer clients preserve server order and omit unavailable pin controls.
Never invent a timestamp from `runStarted`, activity or the currently loaded transcript.

The server filters the account's normal direct conversations before deriving metadata and sorting the bot array.
Both reads must agree. A narrowed token sees metadata only for its allowed bots and never gains pin-write authority.
The comparator is pinned first by `pinOrder`, then unpinned by descending message time, then creation time and bot ID.
A group-only bot has no direct roster entry. A missing message sorts after a real message.

Add `bot.roster.update` at `POST /api/v1/bots/{botId}/roster`.
Its input is `{operationId, pinned, expectedRevision}`. The authenticated session supplies the account.
Its output is `{botId, pinned, pinOrder, revision}`. Clients parse the response before treating the save as successful.
On web, a pending pin or unpin changes the displayed order when the [workspace movement rules](05-workspace.md#personal-pins-lead-and-new-messages-rise) allow it (D-1178).
After success, keep that order until a roster read for the bot reaches the saved revision.
On failure, restore the latest server order. If the displayed pin state still differs from the request, show the reason and offer Try again.
On iPhone and Mac, a successful save triggers a fresh roster read. That read supplies the order when the menu closes (D-NAT-147).
The existing application receipt store binds operation ID, account, bot and exact input. A replay returns its receipt without moving a pin again.
A stale revision refuses the edit and asks the client to refresh. It never overwrites a newer device's choice.
The viewer can pin a visible shared bot without owning it. Other accounts' pins and access remain untouched.

After a committed preference write, publish account-scoped `bot.roster.changed` with the bot ID and revision, never private message content.
Each client invalidates its roster. Existing message invalidations refresh message order after a committed send or reply.
Late account responses, sign-out and restored caches keep their existing account guards.
The event must not bypass token bot filters. A refused write emits no change event.

Use generated TypeScript and Swift contracts. Regenerate from the combined source and preserve every existing parser export.
The server field and operation must be live before native callers use them. The ordinary serial release channel stays unchanged.
