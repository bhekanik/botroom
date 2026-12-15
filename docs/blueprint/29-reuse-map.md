# 29: Reuse map

Policy: **reuse before writing new code, and rewrite Botroom's own modules freely when that gives the better shape** (D-504, D-812). Replacing a foundation (Pi, SQLite, the store format) or adding a second framework needs a decision entry. Third-party code is vendored only with a licence and a header; everything else is installed at a pin or read and re-derived. Write down why.

Three lanes, because "reuse" meant three different things in the old maps (D-468):

1. **Adapt in place.** The module already exists in this repo and stays its owner. The table says what changes and which decision forces it. This is the default: the trust layer is an extension of the current engine, not a second product (D-334), and the data model keeps the tables that already work (D-059, D-060).
2. **Vendor with a header.** Third-party source copied into the tree carries `// Adapted from <repo> <path> @ <sha>` on its first line, the licence beside it, and a NOTICE entry. Only the face engine qualifies today (D-122). Nothing is copied without a licence file at the pinned SHA.
3. **Install at a pin.** A binary, CLI or dependency that the bot-computer image or the coordinator runs is pinned by version or commit and verified at boot. Vendoring a Rust CLI we never modify would cost maintenance and buy nothing.

Two rules that decide hard cases:

- **No licence, no copy.** wrapvm has no licence file at its HEAD, so its Containerfile and Smolfile are read for their arrangement and re-derived in our image, not copied (D-378, D-379, D-380, D-381). mxr is Apache-2.0 and BK's, and still read as a pattern, because a Rust daemon's contracts do not port into a Node coordinator (D-269).
- **Extract shared code only when three consumers need it.** Inside the repo, a new module may depend on `store`, `journal` and `privacy`; it may not import `runtime`, which wires everything. The module-boundary test enforces the arrows.

Provenance (D-001, per [28](28-delivery-and-operations.md)): for every copied component record repository, source paths, base commit, local destination, licence and notices, and its dependencies. Monitor advisories for those paths. Add a regression test before taking an upstream fix, and never merge an upstream change into diverged code automatically. Learning from a design never creates an obligation to adopt its implementation.

Source commits, as reviewed on 2026-11-10:

- Botroom: `bhekanik/botroom` @ `0bae528efc16e49a0e238293677846839e6e1a80` (this repo's HEAD at review). `origin/main` had already moved to `6517ebba59568cacd1b9f35edc85faf9ab94a607` (2026-11-10); fetch and diff before editing any row below.
- mxr: `planetaryescape/mxr` @ `cf313d46ff70162a3dfa67d40b3ea1af7fa05f06` (Apache-2.0).
- OpenMausBot: `milind-soni/OpenMausBot` @ `542f8e55f3f9c5be5550aac0e99fcec050308d69` (Apache-2.0). The vendored copy was taken at `597e70d7930db632747acfb4ea047ca520bd958c`, and the default branch has moved since, so diff before taking anything new.
- wrapvm: `tobi/wrapvm` @ `41e3b0b3ef40fde457241cd7f17ae3410455256f` (no licence file). Its code was read in full on 2026-11-11; the notes are in [wrapvm implementation notes](../research/wrapvm-implementation-notes.md). It runs the agents inside the machine. Botroom does not: the loop stays on the coordinator.
- agent-browser: `vercel-labs/agent-browser` @ `e7519957b9067c541825afa21a792fbe1f483047` (Apache-2.0).
- agent-desktop: `vercel-labs/agent-desktop` @ `ab7dfb218cddc1594aa1d87a5bfcd0ac76da2276` (Apache-2.0).
- voxl: `tembo/voxl` @ `b00f3b8b8c156b14e0c75abdfcf5cae9a14a865f` (MIT).
- Pi: `earendil-works/pi` @ `4ea8837927564c592b1d184c956ab7d28c88119b` (MIT). The installed dependency is `@earendil-works/pi-durable@1.4.0`.
- Rakazo: `elie222/rakazo` @ `c76070c83a40f655fef2e298c43941f249407512` (Apache-2.0, read only; the claims quoted in the research are from `b365d73`).

Before copying, `git fetch` and diff these paths against these SHAs. Sizes are line counts at review, so they say what the change costs, not what to copy. Every number moves.

## What is already adapted or installed

So the builder does not re-decide settled work:

- **Faces.** `web/src/faces/engine/` is vendored from OpenMausBot (8 files, 1,987 lines, plus the build script `web/scripts/faces/generate-bodies/`, 985 lines) with `LICENSE-OpenMausBot` in place. Botroom's own eyes were generated to replace the unlicensed gist data, and the `cursor` body and product names were dropped (D-122). Per [04](04-bots-and-faces.md).
- **Pi Durable.** `@earendil-works/pi-durable@1.4.0` is a dependency, wrapped not replaced: `Harness`, `Conversation`, `compact`, `CompactionHooks`, `LiveDoc` and the Node SQLite storage (D-033). Its database is its own file (D-059).
- **mxr.** One behaviour is reused: mxr's own `--local-read` mode, which mxr enforces, is a local read that cannot send, and it runs without asking (D-1147). Every plain `mxr` command asks. A send is its own effect: it asks, no rule allows it, and a send to static recipients may take a capability that always expires (D-269, D-481). No mxr code is in this repo.
- **opencode browse.** The bot-computer image installs the `browse` CLI and unpacks its extension at build time (the two `RUN` steps after the "browse CLI" comment in `workers/image/Containerfile`). This is the one reuse being **retired**: it is replaced by the typed ops driving agent-browser inside the guest (D-382, D-309). Do not build on it.

## Adapt in place: the coordinator's domain modules

| Botroom piece | Copy from | Size | Adapt |
|---|---|---|---|
| Coordinator lifecycle | botroom `server.mjs` (process start and close around `createHttpServer`, lock takeover) | 1,422 | Keep the single owner of the process, the lock and the data directory. Mount the HTTP adapter behind it; no domain module sees a status code (D-040, D-061) |
| Domain services | botroom `server/runtime/compose.ts` (`createRuntime`) and its stages in `server/runtime/wire/` | 2,351 | Wrap complete operations and extract them through the facade one at a time. Do not rewrite Pi or the store: they are foundations under D-812. This file is the wiring, and it shrinks as operations move; extracting operations may replace its own code (D-061, D-504) |
| Policy engine | botroom `policy.ts` (`Policy`, `EFFECTS`, `decide`, `authorizeShell`, `decideCrossing`) | 810 | Add sinks and typed capability validation. Keep default-deny, forbid-wins and the fail-closed unknown effect (D-327, D-330, D-334) |
| Jobs and cards | botroom `execution.ts` (`Execution`, `submit`, `JOB_STATES`) | 803 | Write `capabilityId` at submit so the proxy can attribute a crossing; `labels` are written on every job (D-377, D-549); bind cards to the state revision and make them single use (D-342) |
| Shell decision | botroom `computer-access.ts` (`decideComputerRun`, `decideNativeAction`, `shellCrossing`, `nativeCrossing`, `sendTarget`) | 401 | Built in PR #260: `shellCrossing` and `nativeCrossing` give the sink, `decideTrust` decides, and the boolean classifier is gone (D-375, D-549) |
| Command review | botroom `computer-review.ts` (`reviewCommand`, `nativeReviewCommand`) | 569 | Keep the table. Add a sink hint for known verbs and map every native tool to a sink, unknown = ask (D-327, D-385) |
| Vault and secret review | botroom `vault.mjs`, `secret-use-review.ts` | 389 + 159 | Keep write-only, per account, AAD per account and provider. Add the binding (host, method set, header, location) the proxy substitutes on, and keep `{{secret:name}}` shell substitution as the fallback (D-348, D-378) |
| Trust ledger | botroom `trust.mjs`, `governance.ts` | 241 + 179 | Keep the tables. Compute the bot's three properties from tools, grants and computers instead of storing a constant (D-393) |
| Access boundary | botroom `access.mjs` | 191 | Keep the allow-list, session and setup gate as the only source of a principal (D-357) |
| Event replay | botroom `events.ts` | 111 | Keep authority, repair and backpressure semantics behind the stream adapter (D-061) |
| Provider keys | botroom `provider-keys.ts` | 85 | Keep account and provider as AAD; no second namespace until proof (D-356) |
| Model streaming and fallback | botroom `metered-models.ts`, `model-fallback.ts` | 324 + 217 | Keep Pi's event shapes, route order and usage accounting; move them behind the provider contract, not into a gateway (D-046) |
| Attachments | botroom `attachments.ts` | 192 | Keep validation, bounds and tombstones; add portable resource ids when a second filesystem needs them (mxr row below) |
| Journal and chapters | botroom `journal.ts`, `episodes.ts`, `store.ts` (`journalAppend`, `episodeOpen`) | 9 + 11, over a 492-line store | The append-only record and chapter ranges exist as thin seams over the store. Add the hash chain, FTS5 search and `journal_read`, so the bot can look back past a cut (D-221, D-388, D-671). Per [06](06-the-conversation.md) |
| Recorded compaction | botroom `compactions.ts` | 93 | Keep the row that names what was covered and kept. Add the flush turn before the cut (D-390) and the rule that a cut never covers the running request (D-672). Show the record in the panel's Memory tab, not in the transcript (D-670) |
| Constraints | botroom `constraints.ts` | 174 | Keep the ledger and its prompt cap; the scheduler already suppresses the one schedule a `do_not` constraint names (D-219). A constraint shapes the prompt and is never a grant: the two are different tables ([18](18-trust-and-egress.md)) |
| Helpers | botroom `server/work/bounded-helpers.ts` and the runtime's helper fence | 417 | Keep the helper as the bot's worker, with the asker's authority and a chosen model (D-1150, D-1151). Delegation becomes attenuation with 50 child runs per root (D-386) |
| Dream | botroom `dream.mjs` | 353 | Keep the bounded pass, receipts, idempotency and honest no-op. Add the staged copy, deterministic verify and one-step rollback (D-389) |
| Knowledge | botroom `knowledge.mjs` | 307 | Keep provenance, revisions, supersede and forget. Add FTS5 BM25 recall and typed proposals; no vector store until an eval asks (D-388) |
| About you | botroom `about-you.mjs` | 227 | Keep the private-audience rule. Never assemble it for a group turn (D-391) |
| Work ledger | botroom `work-items.ts` (`WorkItems`, `WORK_STATUSES`) | 330 | Keep revisions and dedupe. Add the typed failure reason to every run and delivery (D-392) |
| Recaps | botroom `recaps.ts` | 313 | Reuse the generator and the cleaner for chapter recaps and the desk brief; a recap is a view, never the record (D-388) |
| Settle | botroom `settle.ts` | 116 | Keep idempotency and the dream delta. Change the meaning: settle closes a chapter, it never hides the conversation (D-372) |
| Schedules | botroom `automation.ts` | 413 | Keep the five schedule shapes, occurrences and the proposal path. Add the owner bot, a Test button and the typed failure rule (D-392) |
| Watches and wake | botroom `watches.ts`, `wake.ts` | 326 + 168 | Keep the durable queue and revalidation. Initiative runs with a scoped tool set that opens no new authority while allowing own-computer work, granted capabilities, connected own-account reads and `message_bot` (D-792, D-793, D-912, amending D-387) |
| Attention | botroom `attention.ts` | 217 | Keep unread, failures and reads. Add suppression receipts and compute the four human-cost numbers (D-347) |
| Groups | botroom `groups.ts`, `group-runner.ts`, `group-closing.ts` | 191 + 239 + 117 | Keep hidden per-bot threads and closing. Add room rules counted outside the model (D-391). Per [09](09-group-chats.md) |
| Privacy roots | botroom `privacy.ts` (`visible`, `chatAudience`, `canSendIn`) | 267 | Keep root ownership. Add the audience segment and the sharee rule; unrelated people get separate deployments (D-354, D-355) |
| Tool fence | botroom `tool-envelope.ts` (`envelope`, `withToolEnvelopes`) | 99 | Extend the fence from tool results to journal entries, helper results and native output. Labels are written by the coordinator, never read from data (D-326, D-340) |
| Egress proxy | botroom `workers/computer-egress.ts` | 280 | Keep the internal network, the dual-homed forwarder and the CONNECT proxy: `egress:public-web` (all public HTTPS open, private/LAN/tailnet/metadata blocked) for regular bot-owned computers (D-763), and host allowlist mode for explicit controlled profiles. Add provenance and credential substitution for bound hosts, and refuse every private range (D-316, D-378, D-379, D-763) |
| Bot computers | botroom `server/computers/manager.ts`, `server/computers/worker-host.ts` | 683 + 317 | Keep the durable state row and fail-closed allocation. Add the microVM profile and the start-time assertions listed in [16](16-bot-computers.md) (D-306, D-314, D-383) |
| Workers | botroom `workers/agent.mjs`, `workers/native.ts` | 832 + 484 | Keep enrolment, the protocol and the worker journal. Add the sandbox and proxy handshake and the capability id on every job (D-289, D-297) |
| Worker skill discovery | `workers/agent/inventory.ts`, `workers/protocol/skill-inventory.ts`, `server/execution/tools.ts` | metadata only | Reuse inventory, the importer's lenient name/description projection, existing credential-pattern detection and ordinary worker/native-agent routes. Keep YAML imports on the coordinator and the installed worker portable with `ws` alone. No new tool or skill registry. |
| Typed browse | botroom `workers/protocol/computer-browse.ts` (`browseScript`) | 118 | Keep the typed operations, the URL rules and the second address check. The guest-side driver becomes agent-browser (D-309, D-382). Per [17](17-browser-and-desktop-use.md) |
| E2B adapter | botroom `server/computers/e2b.ts`, `cloud.ts` | 191 + 301 | Keep it dormant and spending nothing. Do not plan around it (D-398) |
| Costs | botroom `costs.ts`, `cost-budgets.ts`, `currency.ts` | 199 + 144 + 113 | Keep per-account metering and the monthly check inside the serializer (D-312). Per [26](26-cost-model.md) |

## Adapt in place: the web app

| Botroom piece | Copy from | Size | Adapt |
|---|---|---|---|
| Decision card | botroom `web/src/decision-cards/DecisionCard.tsx` | 231 | One card for every decision. Add the threshold variant, the provenance chip and the grant sheet (D-342, D-345) |
| Shell and command cards | botroom `web/src/decision-cards/approvals/ShellApprovalCard.tsx`, `ProvenanceChip.tsx` | 89 + 39 | Extend with the sink preview and the Trust link. The card says what can leave, not which program ran (D-345) |
| Roster | botroom `web/src/app/Sidebar.tsx` | 280 | Keep bot rows, faces and the attention list. Remove chat rows; there is one conversation per bot (D-372). The preview becomes the start of the bot's last message (D-661) |
| Bot panel | botroom `web/src/panel/*` | 1,284 in the top-level files, tests excluded | Seven tabs: Details, Memory, Work, Requests, Library, Computer, Trust, defined once (D-395, D-766) |
| Conversation | botroom `web/src/chat/Conversation.tsx`, `web/src/chat/TranscriptList.tsx`, `transcript-window.ts` | 479 + 231 + 94 | Keep the renderer and the windowing. Make the default view what it renders: messages, what the bot made and the one card (D-673). Move the step group, the answered one-time approval, the source counts, the cost line and the route line into one work line that shows only in Nerd view, add the "How was this done?" sheet, and remove the compaction row (D-659, D-670). Per [05](05-workspace.md) |
| Client transport | botroom `web/src/data/api.ts`, `web/src/live/live-events.ts` | 336 + 131 | Keep local draft repair and event invalidation; generate the contract types from the operation schema (D-061). Per [23](23-application-contract.md) |
| Design tokens | botroom `web/src/index.css` | 397 | Inherit. Add only the components the concept needs; no second token set (D-033, [03](03-design-concept.md)) |
| Face renderer | botroom `web/src/faces/engine/*` (already OpenMausBot) | 1,987 + 985 | Keep the shared clock, the 20 fps cap for small faces, reduced motion and the generated eyes. Diff against upstream only to take a bug fix, never new eye data (D-122) |

## mxr: the transferable contracts, read not ported

mxr is a Rust mail daemon. Its value is a handful of separations it got right, and none of them requires its code.

| Botroom concern | Read in mxr | Size | What to adapt |
|---|---|---|---|
| Transport-independent contract | `crates/protocol/src/lib.rs` (wire types, framing, version rules) | 3,022 | Requests, results and events that describe no screen and no provider; an explicit compatibility rule for added fields and enum variants. Do not copy its length-prefixed UDS codec into HTTP (D-061) |
| One client, one HTTP adapter | `crates/client/src/lib.rs`, `crates/web/src/lib.rs` | 2,389 + 5,229 | Request correlation, origin and typed failures surviving every adapter, with dependency direction enforced. Botroom's adapter is one file, not a bridge crate |
| Reviewed operation and outcome | `crates/core/src/types.rs` (operation identity, expected revision) | 3,079 | Keep operation id, expected revision, acceptance and recovery evidence apart. This is `requestId` plus the state revision in [23](23-application-contract.md) |
| Lost-response and replay proof | `crates/daemon/src/handler/tests/archive_recovery.rs` | 436 | Port the fault scenarios: lost response, concurrent retry, unknown outcome. Assert Botroom receipts, never mail semantics (D-342) |
| Portable attachment resources | `crates/daemon/src/handler/draft_attachments.rs` | 401 | Resource identity, integrity and finalisation across different filesystems, once a second filesystem exists |
| Capability and provenance interface | `crates/core/src/provider.rs` | 286 | Differing provider capabilities and an explicitly uncertain failure class (D-392) |
| Lazy credential resolution | `crates/daemon/src/provider_credentials.rs`, `crates/config/src/resolve.rs` | 431 + 1,297 | Resolve identity before state and credentials lazily. Do not adopt its storage policy; the vault keeps it (D-348) |
| Event repair without erasing drafts | `apps/web/src/hooks/useDaemonEventInvalidation.ts`, `apps/web/src/lib/daemonAvailability.ts` | 175 + 227 | Refetch saved truth while keeping local compose and edit state, including the "daemon unavailable" state |
| Desktop shell, not taken | `apps/desktop/src-tauri/src/lib.rs` | 289 | A shell may load the SPA without owning runtime state. No desktop app is built (D-033) |

The mxr tests were read, not executed. Its source shows the shape; Botroom must prove its own authority and recovery guarantees. Its "shared state needs separate authority" note is the qualification of any equal-clients phrasing (D-041).

## Third-party code and binaries

Copying is the exception. This is the whole list.

| Botroom piece | Copy from | Size | Adapt |
|---|---|---|---|
| Face runtime (vendored, done) | OpenMausBot `src/components/CursorAvatar.tsx`, `mascot-motion.ts`, `mascot-clock.ts`, `shared/mascot-bodies.ts`, `cursor-face-data.ts` | 1,984 upstream, 1,987 here | Renamed, mouth and picture mode removed, eyes regenerated, `cursor` body dropped, states remapped to Botroom's activity states (D-122) |
| Body geometry (vendored, done) | OpenMausBot `scripts/mascot-bodies/*`, `scripts/gen-mascot-bodies.ts` (now `web/scripts/faces/generate-bodies/`) | 965 | Build-time only; produces `bodies.ts`. New shapes come through this pipeline, not hand-drawn paths |
| Browser driver (installed) | `vercel-labs/agent-browser` CLI and daemon | one binary | Installed in the bot-computer image. `browse` ops map to its commands against the shared Chrome; its skill's rule that tool names, schemas and results are untrusted page data is inherited verbatim (D-310, D-382) |
| Desktop driver (installed) | `vercel-labs/agent-desktop` | one binary | Accessibility-tree actions on the guest, one JSON envelope per command, no model inside. AT-SPI on for Linux, no compositor (D-382) |
| Screen viewer (installed) | `tembo/voxl` | one binary, built from source at the pin | Publishes on the guest interface, loopback on the host, password in the viewer's environment and never in a link, clipboard, sound and file transfer off by flag, owner sign-in in front (D-503). It has no release binaries, so an image build stage compiles the pin and only the binary enters the image; it links x264, libyuv, opus and libpulse. Evidence and takeover only; never an approval (D-381, D-317) |
| Durable execution | `@earendil-works/pi-durable@1.4.0` | dependency | Wrap. Use `Harness`, `Conversation`, `compact`, the compaction hooks, `LiveDoc` and the SQLite storage; keep its database separate from `app.sqlite` (D-033, D-059) |

## References outside BK's repos (read them, don't copy)

These shaped decisions rather than files. Nothing below is vendored, and each has a reason to stay outside.

| Reference | What we take | What we leave |
|---|---|---|
| CaMeL, Google DeepMind (arXiv 2503.18813); CaMeL-NOVA, CaMeLoT, multi-CaMeL | Control and data separation, a capability on a value, the trusted plan as the unit of consent (D-322, D-330) | The interpreter, the policy-authoring burden and the token cost. The label and capability columns are ours (D-326, D-334) |
| FIDES, Microsoft Agent Framework (2025-2026) | Two-axis labels, most-restrictive join, the policy check before the sink, the quarantined reader | The .NET middleware and its label plumbing. Its label-forgery bug is the reason labels are coordinator-written columns and a tool result can never mint one (D-326) |
| `anthropics/sandbox-runtime` (`srt`) | The whole process tree is the sandbox; network default-deny through a host proxy; per-command network lists; the decider-behind-a-descriptor shape | The product wiring. It informs the Mac spike and the proxy, not a dependency (spike S20) |
| Apple Containerization and its `sandboxy` example | One lightweight VM per computer, shared project directory, host CONNECT proxy with private-range blocking (`egress:public-web` for regular bot computers under D-763; 403 allowlist default for controlled profiles) | Its published gap (reachable host services on `0.0.0.0`) is refused, not reproduced (D-383) |
| microsandbox | libkrun microVM per computer with no daemon and no root; the private/metadata/CGNAT block lifted only by naming a range | Its TLS details for anything but bound-host substitution |
| smolvm `CredentialBinding` | The credential binding vocabulary: name, environment variable, allowed hosts, injection location, methods, `set_header`; placeholders refused wherever they are not substituted | Every credential shape that needs no binding. This is the spec for D-378 |
| Apple Seatbelt (`sandbox-exec`, `mkke/seatbelt`) | The profile-at-`exec` mechanics, children inherit and cannot drop it, fail-closed by breakage | Any claim it is a durable Apple API; it is a spike with a runtime assertion (D-384, spike S20) |
| Hermes Agent | Room rules for a group: three bot rounds and ten bot messages per human message, a pass token, `@person` escalation, a bot-to-bot hop limit of 4, a capped member window that says what it left out (D-391) | The `once`/`session`/`always` approval ladder (D-330) |
| Letta | Agent, conversation and session as three things; memory as versioned files; consolidation in its own workspace so it cannot conflict | A git-backed memory in v1 and a second memory chat. SQLite plus Markdown first (D-388) |
| OpenClaw | The pre-compaction memory flush, the summary quality audit, the degraded marker, hard-denied child tools, `HEARTBEAT_OK` suppression | Compaction that leaves no record, unbounded nesting, its prompt and session code (D-390) |
| Anthropic Dreams and the community `dream` tool | Staged copy, verify, abort if the live store changed, one-step rollback, a diary beside the store | Opaque consolidation and auto-promotion of inferred facts (D-389) |
| Rakazo | One thread per bot per audience, the compaction cursor and generation, the subagent contract (fresh context, no inherited authority, bounded result, visible card, depth 1) | Its schema, its Next.js stack, its missing chapters. Rakazo is a reference only, with no fork and no upstream watcher (D-001) |
| OpenHands, Manus, OpenAI and Anthropic compaction | Append-only log plus a derived view; restorable compression (a dropped result keeps its URL or path); a stable prompt prefix for cache | Provider-owned opaque compaction as the only record (D-388) |
| WebMCP and Chrome's declarative API | A page-declared `consequentialHint` may raise a card, never lower one; the fill-then-human-Submit form is the preferred shape | Treating any page annotation as permission (D-310) |
| Steel and Browserbase takeover | A live viewer is evidence and a takeover surface; an approval must stop the run before the final click | The viewer as the approval surface (D-317, D-381) |
| Chrome Enterprise agentic browsing | The per-bot work log and history tagged as agent actions | The model-based alignment critic as a control |
| 1Password's fill model | Fill into the page, never return the value; the guarantee is real because the owner is the developer | 1Password or Infisical as the store (D-348) |
| MCP authorization (RFC 8707 resource indicators) | Audience-bound tokens and no token passthrough between services | A full OAuth server at this scale |
| Cedar, OPA/Rego, CEL; macaroons, Biscuits, attenuating tokens | Default deny, forbid wins, order-independent evaluation; authority only shrinks as it is handed on (D-386) | The engines and the token formats. The decisions live in rows and a recheck (D-334) |
| OWASP Agentic Top 10, Agents Rule of Two, AISI SandboxEscapeBench | The test list behind the start-time assertions: no runtime socket, not privileged, no host mounts, no dangerous capabilities, no host PID, patched runtime (D-383, [16](16-bot-computers.md)) | A checklist-only posture, and any claim that a container is a boundary against a capable agent |

## Not reused

Each of these was considered and rejected for a stated reason. Read the reason before reopening one: a later session may reopen an entry with new evidence or at BK's request, and its decision entry says why (D-783).

- **Convex.** The stack is SQLite plus Pi Durable on one coordinator (D-033). A hosted reactive database would put the record outside the machine that must own it and make the single-writer lock and the backup set unverifiable.
- **Next.js, TanStack Start and any SSR server.** The web app is a static SPA; a second server would own auth, CSP and the API beside the one that already does (D-033, D-063).
- **E2B as the primary computer provider.** Worker-hosted computers are production; E2B keeps a dormant adapter that spends nothing (D-398, D-312).
- **Infisical or 1Password as the secret store.** A second trust boundary the coordinator cannot run, and no partner access (D-348).
- **Cedar, OPA or a policy language.** A schema, a bundle pipeline and two systems to operate for a decision table with a dozen effects. The semantics are copied into the existing engine (D-334).
- **A separate authorization service.** Cards, grants and the audit row must be written by the service that holds the state they bind to; a token checked elsewhere is the failure the research describes (D-342, D-359).
- **Macaroons, Biscuits and attenuating tokens as the format.** They solve offline attenuation; our problem is binding an approval to exact arguments and a state revision, which is a row and a recheck (D-342, D-386).
- **FIDES as a dependency.** .NET-first, and its label-forgery bug is a warning about the class. Labels are coordinator-written columns (D-326).
- **The CaMeL interpreter.** Utility at a token cost, plus a person who must write policies. The trusted plan and the capability-on-values idea survive (D-322).
- **README code from wrapvm.** No licence file at the pinned SHA. Its arrangement is re-derived; its Containerfile and Smolfile are not copied (D-378, D-379).
- **The opencode `browse` CLI and extension.** Replaced by typed ops driving agent-browser in the guest (D-382). The target profile ships no extensions at all, because the published Claude in Chrome bypasses came through other installed extensions rather than a better injection (D-380).
- **A second headless browser for the bot.** One Chrome per bot, shared by the bot and the person, or there are two browsers and a synchronisation problem (D-309, D-380).
- **mxr's process topology, mail schema, credential storage and UDS framing.** Different ownership, workload and threat boundary (D-269).
- **A generic one-endpoint RPC tunnel or gateway catch-all.** It hides per-operation schema and authority, and a hosted gateway's silent funding fallback contradicts "never spend someone else's credits" (D-045, D-046).
- **A vector store, a memory graph or per-turn LLM fact extraction.** FTS5 over the durable log first, and a graph only if an eval asks (D-388).
- **A general workflow engine.** The run lease, fence and idempotency keys are enough at this scale.
- **A second memory chat per bot.** The Memory tab's drawer and one proposal record with quiet per-kind surfaces are enough (D-217).
- **A classifier as the decision-maker in the approval path.** It may rank or annotate; it cannot say yes (D-321).
- **Radix-flavoured shadcn packages that inject `<style>`.** The CSP forbids it; the Base UI flavour is what ships (D-063).
- **Capacitor as the iOS app.** A WebView wrapper runs from a non-https origin and breaks the cookie and CSP model; the native app is a separate plan ([25](25-ios-app.md)).
- **Browser stealth, CAPTCHA solving and proxy rotation.** They invert the trust model, and a persistent personal bot has no legitimate use for them.
- **A Mac VM or Network Extension in the early rungs.** `sandbox-exec` plus honest copy is the fallback, and a bot computer hosted on the Mac is the opt-in way to get a hard boundary there (D-384, D-383).

## Keeping the map true

The map decays in one specific way: a path moves, a size changes and a copy lands against a stale tree. Three habits prevent it.

- **Diff before copying.** `git fetch` the repo, `git diff <sha>..HEAD -- <path>`, and update this row in the same commit that copies the code. If a path moved, the row changes, not the plan.
- **One header, one licence, one NOTICE.** The header names the exact commit; the licence file sits beside the code; the NOTICE entry names the upstream project (D-122). A copied file without all three is a review failure.
- **Re-read the references when a decision cites them.** D-378, D-379, D-380 and D-381 were taken from a reading of wrapvm on 2026-11-10. If the credential spike or the microVM spike contradicts a row above, record the result in [32](32-open-questions.md) and amend the decision, not just this table.

## State-machine adoption reuses the existing domain protocols

D-767 through D-772 add XState v5 after S103 verifies its pin. D-813 makes the library a default for complex lifecycles, not a requirement; see [33](33-state-machines.md) for when to use it.
The [checked research](../research/state-machine-conventions-20261116.md) lists the primary documentation and candidate release.
This adoption vendors no third-party machine source.

Source baseline: origin/main at ec1f3bf9653443f8f919ee71b73edaaeadb9f3e6.
The research records exact paths and line counts for work items, receipts, dispatch claims, Doctor, user skills, worker receipts, and recording.
Adapt those owners in place.
Preserve their identity, conditional-write, uncertainty, and cleanup behavior while unifying transition decisions.

The two pilots establish the convention. They do not override this document's three-consumer rule.
Extract a shared runtime helper only when three real consumers need the same interface.
If the adapters remain different, share the library, metadata shape, and test vocabulary and keep the adapters local.
Native models follow the [native reuse map](../native-apps/blueprint/13-reuse-map.md) and its parity fixtures.
