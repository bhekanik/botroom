# 01: Architecture

Botroom is one Node 24 process on a private VPS, one data directory, and a set of computers that dial in to it. Every surface is a client of the same application contract. The shape is decided by four facts: one person writes all state, computers come and go, native engines keep their own credentials, and a trust boundary has to exist outside the model (D-321).

This document is the building, not the furniture. It says which processes exist, what each owns, how they talk, where state lives, and which module may import which. The behaviour of each subsystem is in its own document; links are inline.

## The shape

```
                    external providers (Botroom-owned calls only)
   OpenRouter · ChatGPT subscription · Ollama · Tavily · speech · weather · FX
   push services (FCM / Mozilla / Apple / Windows) · E2B (dormant, D-398)
          ▲                        ▲                             ▲
          │ coordinator only       │ the paired computer's own   │ the bot computer's
          │ (HTTPS, per account)   │ CLI: gog, gws, mxr, ms-todo │ egress proxy and
          │                        │ (its sign-in, never copied) │ CONNECT :443

  home network ──► Caddy ──► Tailscale Serve ──► 127.0.0.1:4310
  botroom.example.com      <host>.<tailnet>.ts.net:8443

┌────────────────────────────────────────────────────────────────────────────┐
│ VPS — coordinator only: no /dev/kvm, never hosts a bot computer (D-280)    │
│                                                                            │
│ ONE NODE 24 PROCESS · one per DATA_DIR · the coordinator lock is held      │
│                                                                            │
│ server.mjs + server/entry/   start, identity, lock, listener, shutdown.    │
│                                                                            │
│ server/http/   Hono /api/v1 · static SPA · SSE                             │
│                     │                                                      │
│ server/application/ principal · one operation per command · receipts       │
│                     │                                                      │
│ server/<domain>/ conversation · groups · work · bots · memory · skills     │
│   trust · vault · identity · computers · tools · connectors · pages …      │
│                     │                                                      │
│ server/models/ discovery · admission · invoke · provenance · usage         │
│                     │                                                      │
│ server/store/  app.sqlite handle · locks; tables stay with their domain    │
│                                                                            │
│ loops          dispatch 1s · schedules 2s · continuations 250ms · dream 2s │
│                wakes 60s · nightly doctor · sweeps                         │
│                                                                            │
│ app.sqlite (194 tables) · pi.sqlite · access.sqlite · knowledge/ ·         │
│ attachments/ · subscriptions/<hash>/ · coordinator.lock                    │
│                                                                            │
│ EventBus ring ──► SSE /api/events         WS /api/worker/connect           │
└────────────────────┬────────────────────────────────────────────────┬──────┘
                     │ one outbound WSS per worker, Bearer, no Origin │ SSE, one per tab
                     ▼                                                ▼
┌────────────────────────────────────────────────┐   ┌────────────────────────────────────┐
│ PAIRED COMPUTERS (a person's machines)         │   │ INTERFACE CLIENTS                  │
│                                                │   │                                    │
│ Workbox   `Workbox` worker (as bk, Full access)  │   │ React 19 SPA built from web/dist,  │
│          `Workbox bot computers` host, 6 slots  │   │ in a browser or installed as a PWA │
│ MacBook     MacBook worker (LaunchAgent)          │   │                                    │
│          `MacBook bot computers` host, 2 slots    │   │ network-only conformance script    │
│ (BuildHost left Botroom on 2026-11-12)           │   │ (D-062)                            │
│ LinuxBox     worker + host, 1 slot                 │   │                                    │
│                                                │   │ planned native iOS app, a client   │
│ each worker: stateDir/, worker.sqlite,         │   │ of the same contract               │
│ credentials.json, one job slot, its own        │   │ [25](25-ios-app.md)                │
│ journal and its own absolute deadline          │   │                                    │
│ native engines: codex, claude, as children     │   │                                    │
│ of the worker, on their own subscription       │   │                                    │
└────────────────────┬───────────────────────────┘   └────────────────────────────────────┘
                     │ created on demand, one per bot, placed by free slots then memory
                     ▼
┌─────────────────────────────────────────────────────────────────────────────────────────┐
│ BOT COMPUTERS — one bot, one desktop, one home that outlives the run (D-303)            │
│                                                                                         │
│ rootless Podman container, limits verified after start (D-306)          egress:         │
│ 1024x768 Xvfb, xfwm4, one Chrome, CDP on loopback (D-380, D-497)        internal net    │
│ typed actions only: screenshot click type press scroll shell browse     → forwarder     │
│ protected profile: no type, press or shell, secret_fill only (D-308)    → CONNECT       │
│ viewer + Take over: authenticated, pauses bot input (D-381)             proxy: public   │
│ host nft guard + block_private, no LAN, no tailnet (D-379, D-763)       HTTPS (D-763)   │
└─────────────────────────────────────────────────────────────────────────────────────────┘
```

## Six roles, and they never merge

Shared hardware does not merge authority (D-041, D-280). Each role answers one question, and a rule written for one never applies to another.

| Role | Answers | Holds | Never |
|---|---|---|---|
| Runner (coordinator) | where the workspace lives | every database, every secret the app owns, the lock | reach into a person's files, hold an engine's token |
| Computer host worker | which machine can host a bot's desktop | Podman, the image, home volumes, the egress proxy | run a bot's shell job (it advertises `computer:host` only) |
| Paired computer worker | what a person's machine can do | the person's home, PATH, CLIs, sign-ins, its journal | lend itself to another account's work (D-281) |
| Bot computer | what a bot's own desktop can reach | one bot's browser profile and home, no host files | read its own credential, reach LAN or tailnet (D-379) |
| Interface client | who is looking | a session cookie, a tab's cache | stand in for a worker token, read a store |
| Personal device | where a person reads and decides | a push subscription | become an execution venue |

A bot computer is a different machine role even when it runs on the same box as a paired computer: the Workbox host runs in its own `botcomputers` account, its own service, its own cgroup, so the host firewall can match the containers' cgroup instead of the whole account.

## Machines

The numbers describe BK's install as of 2026-11-10, not product defaults. The product seeds no machine, hostname or tailnet name (D-039, D-301).

| Machine | Runs | Slots | Notes |
|---|---|---|---|
| VPS | `botroom.service`, user `botroom`, bound to `127.0.0.1:4310` | none | coordinator only; no `/dev/kvm`, so no bot VM here (D-280) |
| Workbox | `Workbox` worker (as `bk`, Full access, `exec:general`) and `Workbox bot computers` (as `botcomputers`, `computer:host` only) | 6 | 12 CPU, 30 GiB; the preferred host, so placement tries it first when it has a free slot (D-305, D-438); the first Linux host with the nft guard loaded, because hosting runs in its own account and cgroup. The machine is named `workbox` since 2026-11-13 (`ssh workbox`); its workers keep the name Workbox |
| MacBook MacBook | `MacBook MacBook` worker (LaunchAgent) and `MacBook bot computers` host (rootless Podman inside a Podman VM, with that VM's own guard) | 2 | the Mac has no hard egress boundary for full-access shell until a sandbox is proven (D-384; plain commands and declared direct vault reads under D-914 still run under auto-review) |
| BuildHost | nothing since 2026-11-12 | 0 | Left Botroom on 2026-11-12, and its workers are revoked ([deployment](../deployment.md#buildhost-left-botroom)). The machine is now `BuildHost` |
| LinuxBox | worker and host | 1 | Podman 6.1; ranked last unless the others are full |

A new person brings their own runner and their own computers. Deployment owns origin, listener, proxy and connection mode; the workspace owns bots, grants and the connection preference; the account owns its computers; the worker owns its name, roots, executables and journal (D-301).

Three parts of this picture are unproven. The Mac's shell boundary (spike S20), streaming through the proxy (spike S11), and the microVM path (spike S29). Until each passes, the Mac keeps its honest "no hard egress boundary" card statement, the event stream is assumed to flush, and rootless Podman stays the production path (D-383, D-384).

## Why this shape

1. **One process per data directory, one writer.** Two coordinators would double-run schedules, dream and dispatch, so the filesystem enforces it with `coordinator.lock` holding `pid hostname`, taken over only when that pid is gone on the same host (D-040). Rejected: a mandatory gateway process, a Unix socket, a repository split, a second listener. Identity, origins and the canonical `DATA_DIR` resolve before any database, lock or credential handle opens, because a wrong origin silently changes who may act.
2. **Three SQLite files and a private file tree hold everything.** `app.sqlite` owns the application schema, `pi.sqlite` belongs to Pi Durable, `access.sqlite` to Better Auth, and knowledge, attachments and subscription material are files (D-059). Rejected: a database per feature, knowledge only in an index, letting Pi or Better Auth share `app.sqlite`. The unit of backup and rollback is the coherent set of all three plus private files and worker state.
3. **HTTP is an adapter, not the application.** Hono on Node 24 handles protocol mechanics behind a transport-independent facade, and `/api/v1` is schema-first and major-versioned (D-043, D-044). Rejected: Bun or a new runtime, a no-framework server, Hono RPC as the only specification, a framework rewrite. Hono is never an authorisation layer.
4. **The legacy router and `/api/v1` delegate to one application operation.** Both surfaces stay alive while a capability moves, one at a time, with the same principal, receipts and refusals (D-061). Rejected: a dual-write store, claiming parity because a file moved, removing a replaced path before its replacement is proved.
5. **The worker channel is one outbound WebSocket, and computer calls ride beside the job slot.** A worker runs one job at a time, so the journal's order and a native engine's stdin stay unambiguous; desktop work needs its own channel and gets `computer` messages on the same authenticated socket (D-296). Rejected: a second socket for computers, several jobs on one worker, retrying a computer call whose socket dropped.
6. **Computers dial out; nothing listens on them.** A one-use code that expires in ten minutes, then a Bearer upgrade the worker initiated (D-302). Rejected: a shell listener on the worker, a token in a URL, enrolling a machine that already has credentials. This is what makes a laptop behind a router workable.
7. **Bot computers run on paired hosts, not on the VPS and not on E2B.** One per bot, a rootless container with fixed limits verified after start, a home volume that outlives the run, placed on the preferred host first when it has a free slot, then by free slots, memory, load and configured order (D-303, D-305, D-306, D-438). Rejected: a container on the coordinator, host networking or bind mounts, E2B as the production path (kept as a dormant adapter, D-398), sharing one computer between bots (D-303). The move to a per-bot microVM on hosts that support it is D-383, gated by a spike, one host at a time.
8. **Native engines run where their subscription lives.** Codex and Claude Code run as children of the worker's own account, their tokens stay in their own stores, and the child gets the home and PATH but none of the provider variables (D-285, D-288, D-289). Rejected: an API key as fallback, copying a token into config or `app.sqlite`, an owner or server credential standing in for a person's sign-in.
9. **Events are invalidations with an epoch and a cursor; snapshots carry the truth.** A body never travels on the event stream, and a restart changes the epoch so an old cursor resets rather than lies (D-055). Rejected: a durable event log or event sourcing, a browser WebSocket, the quiet poll as the primary mechanism, putting transcript bodies or grants in events.
10. **Trust is decided outside the model, at named boundaries.** Containment first, labels second, capabilities third, a card last (D-324, D-333). Rejected: a classifier as the boundary (D-321), a second policy engine or a policy language (D-334), an approval standing in for containment (D-007).
11. **The build is served by the same process, from an exact-name allow-list.** No second static host and no SPA fallback for `/api` (D-063, D-065). Rejected: Next.js or a separate static server, path joins on request input, a permissive CORS answer.
12. **There is no queue service, scheduler service or cache service.** The process is the scheduler over SQLite, and every loop that does work has a durable row behind it (D-033, D-040). Rejected: Redis, a hosted queue, Kubernetes, a worker pool. A loop that dies delays work; it never loses it, because the row is still there on the next tick.

## What each process owns, and how it lives

### Coordinator

Owns every durable record, every application secret, the lock and the clocks. One per `DATA_DIR`.

Start, in this order, because each step is a real dependency:

1. Log build and ref, deployment and environment identity, and a sanitised state location. This happens before handles open (D-067).
2. Resolve `HOST`, `PORT`, the exact origins, `DATA_DIR`, the setup mode and the owner login. A non-loopback bind is refused.
3. Take `coordinator.lock` (D-040).
4. Resolve `BETTER_AUTH_SECRET`, or generate `DATA_DIR/access-secret` (32 bytes hex, `0600`). This one value derives the vault key and the provider-key key, so changing it makes every saved secret unreadable until it is re-entered.
5. Construct the runtime: store, application operations, domain modules, providers, loops, then the harness. The composition is one tree, and the order inside it is load-bearing.
6. Open Better Auth over `access.sqlite`, then the HTTP listener.
7. Start the loops. The first tick may run before any client connects, which is why a fresh process can act on a due schedule immediately.
8. Run startup repair before admitting work: broken subscription providers, run rows interrupted by the last process, uncertain dispatch rows, unknown cost holds (D-050).

Stop (SIGINT/SIGTERM) closes the listener first, so no new command is admitted, then the loops, the harness, the stores and finally the lock. A second process that finds a live or unreadable lock waits; it never forces its way in.

Crash: nothing replays. Accepted work is recovered by identity, the run is classified from Pi submissions, interrupted jobs are fenced, and an unknown outcome is reported as unknown (D-050, D-392).

### Worker (paired computer)

Owns its config, its state directory, its journal, its own deadlines and its own view of what it can do. It is started by systemd (user unit, lingering) or a macOS LaunchAgent.

Start, in this order, because it is the authority statement: create `stateDir` `0700`, refuse a symlinked directory, acquire `worker.lock`, open `worker.sqlite` in WAL with `synchronous=FULL`, refuse a symlinked database, create the schema, **mark every `running` job `needs_review`**, invalidate orphaned approvals, compact the journal, then construct the computer host last.

That transition is the promise: an old process may have had external effects, so the worker does not attach to its pid, restart it, or claim its work was cancelled (D-294).

Connection: outbound `wss` with `Authorization: Bearer <token>`, no browser `Origin`, 65,536-byte frames, one socket per worker. Reconnect backoff is 500 ms doubling to 10 s. `401`, `403` or close `1008`, `4001`, `4003`, `4401`, `4403` fence the active job and stop reconnecting (D-297). Ordinary drops leave local deadlines running (D-295).

A native job is a child of the worker, not of the coordinator: its own process group, a scrubbed environment with no provider variables, its session pinned to engine, real folder and model, and the engine's own approval requests forwarded one at a time as cards. A denial ends that turn (D-285, D-286, D-287, D-288).

Stop: cancel the active job, close the journal, release the lock. Revocation requests a stop and never claims what a CLI already did outside the worker.

### Bot computer

Owns one bot's desktop, browser profile and home. Its lifecycle is a lease, not a process the coordinator keeps alive:

| Step | What happens | Failure |
|---|---|---|
| acquire | validate, reconcile once, authorise, bill accrued time, check the monthly cap inside the serializer, pick the bot's primary for this profile, place on a host | a definitive provider answer releases the request; an unknown one becomes `error/allocation_unconfirmed`, pauses and waits (D-314) |
| lease | household worker-hosted bot computers stay available without a 20/50-minute lease or 60-second idle cutoff (D-760). For rented/metered computers, the lease follows the task and each slice renews it (D-689): one lease's deadline = the earliest of the caller's, the 20-minute lease and the 50-minute hard limit; input stops at 45 minutes; an idle lease is fenced and paused after 60 s (D-311), and a wait on a pending card for its own step is not idle (D-654). No budget covers a whole root | a queue, a restart and a retry never move a rented lease's deadline; only the next slice of the task renews it |
| act | validate the typed action, re-check the profile, check state, expiry and idle, mark the generation dirty, call the host | a definite refusal is not a fence; any exception fences with `action_outcome_unknown` and pauses |
| release | invalidate the generation first, optionally request an approved checkpoint, then pause (stop, not freeze) | `paused:false` in the result means stop was unconfirmed |
| forget | pause, queue a home deletion per host, drop computers and checkpoints, drain | an offline host keeps the removal queued and never has its containers adopted as orphans (D-399) |
| forget stranded | an owner request in `botroom_computers_forget`, applied at the start of a reconcile: drop one paused, unleased computer whose host is offline, and its checkpoints | refuses any other computer; queues nothing for the host, whose container and home the owner removes by hand (D-624) |

The host enforces its own copy of the deadline from a file, so a container stops when its lease passes even if the coordinator is gone.

Two host-side processes sit beside every home and are not optional. An internal network with no external route holds the container; a dual-homed forwarder on 3128 feeds an external-only CONNECT proxy. For regular bot-owned computers (`egress:public-web`, D-763), the proxy allows public HTTPS on port 443 without a host allowlist while resolving once and refusing every private, loopback, link-local, metadata or tailnet address (`block_private`); explicit controlled profiles enforce an allowlist of at most 20 hosts. They are rebuilt whenever the policy or the network changes, and their absence fails the create with `egress_unavailable` rather than starting an unproxied container (D-316, D-379, D-763).

The viewer is a third host-side process and a target surface: authenticated in Botroom, publishing on loopback, showing the bot's desktop. Take over pauses bot input until the person hands back and is recorded as a state change. It is evidence and a takeover surface, never an approval surface (D-381, D-402).

### Interface client

Owns presentation, drafts, cache and navigation. It never holds a store, a provider secret or a worker token, and it is optional: `BOTROOM_SERVE_WEB=0` runs the app with no build and the runtime keeps working, which is what makes "official interfaces are clients" a tested claim rather than a slogan (D-042, D-062).

## Background loops

Every loop is an in-process interval, `unref`'d, idempotent, and safe to run twice for the same tick. None of them writes inside a state read (D-058).

| Loop | Period | Job | Owner |
|---|---|---|---|
| dispatch | 1 s | dispatch queued jobs, expire leases, reconcile worker state | execution |
| schedules | 2 s | fire due schedules as a stable occurrence id, keep the newest unsent one | automation ([07](07-work-and-autonomy.md)) |
| continuations | 250 ms | deliver settled job, card, credential and connector results back into the conversation | continuations |
| dream | 2 s | queued and nightly consolidation jobs | dream ([11](11-dream.md)) |
| wakes | 60 s | due work items and moved watches into hidden task threads | wake ([07](07-work-and-autonomy.md)) |
| doctor | 5 s tick, 5-minute scan | failed-turn triage ladder, bounded to three attempts | doctor ([27](27-doctor-observability-and-evals.md)) |
| nightly doctor | 30 s tick, fires at 02:30 workspace time | one 72-hour sweep per night | doctor-nightly |
| recaps | 10 min | recap for an idle private conversation | conversation |
| group closer | hourly (+60 s after boot) | dream each member, then archive a quiet group | groups ([09](09-group-chats.md)) |
| attachment cleanup | 3,600 s | unlink bytes no receipt references | attachments |
| live reconcile | 1 s, only while a stream is open or a reply is unindexed | diff, then publish invalidations | live ([23](23-application-contract.md)) |
| SSE ping | 15 s | keep-alive and session revalidation | events |
| cost reconciliation | 60 s | settle held and unknown charges, never silently reset one | cost ([26](26-cost-model.md)); new in the target |
| knowledge index | on write, plus a nightly verify | keep the disposable FTS index consistent with the canonical notes | memory ([10](10-memory.md)); new in the target (D-388) |
| push cleanup | daily | drop dead subscriptions and `push_sent` rows older than 30 days | push; new in the target |

Target changes, each with its reason: one loop registry that starts, names and stops every loop, so shutdown is a mirror of start-up; jitter on the multi-second ticks so they do not align on the second; every loop reports a typed failure reason and its last success, so the doctor can tell "slow" from "dead" (D-392, D-401); and no loop opens new authority the person did not grant, enforced in code by the scoped initiative tool set (D-792, D-793, amending D-387).

## Modules and dependency rules

The shape is a thin entry, an HTTP adapter, an application layer, domain modules, a model boundary, and a store. The launcher `server.mjs` calls the public `server/index.ts` entry. All other backend modules live in `server/<module>/` (D-832, D-918). The domain modules hold runtime behavior. `server/runtime/compose.ts` and its stages in `server/runtime/wire/` keep only construction and wiring.

| Module | Job |
|---|---|
| `server.mjs` | the launcher the release scripts start and find by name: it calls `main` from `server/index.ts` and holds nothing else |
| `server/index.ts` | the public startup entry: exports `main` from `server/entry/main.ts` |
| `server/entry/` | the entry's TypeScript: start, identity, lock, listener, shutdown, and the application objects built from the runtime for the HTTP server |
| `server/http/` | Hono composition, the Node request listener, SSE and byte adaptation, CSP and origin checks, listen modes, serving the SPA |
| `contracts/` | the API shapes, in four folders by job. `schemas/`: zod inputs and outputs, envelopes and `CONTRACT_VERSION`, one file per API area; the OpenAPI document is built from them. `client/`: the tolerant parsers of what a client reads, which the generated client is built from. `display/`: what a conversation shows and in which words, the rules the server and the web both run. `generated/`: the TypeScript types of the OpenAPI document and the client, written by `npm run contract:export`. `index.ts` is the server’s entry |
| `server/application/` | one complete authorised operation per command, receipts, idempotency, outcome recovery, what each account may see of a snapshot (`privacy-routes.ts`). `X.ts` holds the operations of an area (`createXApplication`: parse and scope); `X-adapter.ts` adapts the runtime to them (`createXApplications`) |
| `server/runtime/` | composition root, prompt sections, the tool registry and its wrapper |
| `server/conversation/` | `turn/`: admit, run, settle, stop, retry, recover. `prompt/`: the turn's input and context budget. `compaction/`. `record/`: journal, transcripts, citations, search, titles. At the top: chats, clear, attachments, Library files, request cards |
| `server/groups/` | group chats: the hidden chat per bot, mentions, closing |
| `server/work/` | work items, done-when, wakes, watches, continuations, helpers, delegation; `schedules/` |
| `server/bots/` | the roster, names, faces, activity, desks, export and deletion |
| `server/memory/` | knowledge, about you, constraints, dream, recall, recaps |
| `server/skills/` | bundled and user skills, imports, proposals |
| `server/identity/` | devices, preferences, view settings |
| `server/trust/` | the vocabulary every sink uses: labels, sinks, capability algebra, tool envelopes, secret redaction, destination names, given addresses, approval payloads, trust-record retention |
| `server/policy/` | the decision engine: effects and rules, the decision order, cards and their lifecycle, grants, the sink of every tool, task-card lines, the tools an initiative run keeps, delegated authority, access reviews, the outside-services catalog, the trust views and metrics |
| `server/vault/` | secrets, substitution, provider keys, the speech credential names, credential requests |
| `server/execution/` | worker registry, inventory, jobs, dispatch, artifacts |
| `server/computers/` | lease manager, providers, profiles, actions, placement, browse policy, command review, secret-use review, the curl read grammar |
| `server/models/` | model provider discovery, admission, route, fallback, invoke, provenance, and the model provider adapters |
| `server/spend/` | costs, budgets, spend holds, exchange rates, the usage report |
| `server/tools/` | everyday tools: web search and read, weather, calculator, browser tabs, media, Home Assistant, public research |
| `server/connectors/` | the connector registry, checks and creates, managed connectors |
| `server/pages/` | published pages: files, fonts, host, shell, rewrite |
| `server/voice/` | dictation and read-aloud, the speech provider adapters |
| `server/notifications/` | the live event stream and presence, push, APNs, attention |
| `server/doctor/` | health checks, the nightly judge, retention |
| `server/store/` | the `app.sqlite` handle, the coordinator and keyed locks, the guarded status write the two approval tables share (`status-move.ts`), which tables a content reset keeps or deletes and a conversation clear keeps, which chats belong to one conversation |
| `server/access/` | who is acting and what they may see: the account keys, the `Principal` type, accounts and sign-in, personal tokens and what a token reaches, who sees which bot or chat (`privacy.ts`), and the errors that carry a reason to the person (`ApplicationFailure`, `UserRefusal`, `NotFound`, `required`) |
| `web/src/` | the SPA, one folder per job: routes, data layer, transcript, decision cards, trust, panel, settings, world, voice |
| `workers/` | the paired-computer agent, native adapters, the Podman host (`workers/host/`), the bot computer image (`workers/image/`), the egress proxy |
| `scripts/`, `evals/`, `ops/` | admin repair, live checks, catalog checks, scenario evals, the release pipeline |

Dependency rules, each with the reason it exists:

1. **`contracts/` imports nothing of ours.** A schema that imports a store or an adapter cannot be generated for an independent client (D-042, D-044).
2. **`application/` imports no `http/`, no `node:http` and no vendor SDK.** The same operation serves `/api/v1` and the conformance script (D-061).
3. **`http/` imports no store, worker, computer or provider module.** Hono handles protocol mechanics only and is never an authorisation layer (D-043).
4. **A domain module never imports another domain's tables.** It calls the other module's published function or records an event. Shared tables are how the same question gets answered in three places (D-373).
5. **A domain module creates and changes only its own tables.** It runs its own `CREATE TABLE`, additive `ALTER TABLE` and one-off repairs, idempotently (D-060), in its own folder, so a domain is never split across two folders (D-832).
6. **Only `models/` calls a model provider.** A domain module asks for a capability; it never chooses a credential or a route (D-046, D-374). A non-model vendor adapter stays with the domain that uses it, and the outbound catalog names every call that leaves the server (D-832).
7. **`workers/` and `workers/host/` import no coordinator module except the protocol and the closed egress grammar.** They run on other machines and on other people's accounts, so a shared import would make the boundary a convention (D-289, D-290).
8. **`web/` imports generated contract types and its own data layer, never runtime, store, worker or route types, and never `zod` directly.** The client must stay buildable against the contract alone, and one schema module must stay the only copy of a shape (D-027, D-062).
9. **`server/runtime/compose.ts` and the stages it calls in `server/runtime/wire/` are the only files that construct concrete objects.** Every other module receives what it needs. `compose.ts` calls the stages in one order, so construction order is written in one file and is not an implicit contract (D-400).

[The module boundary check](../../scripts/check-module-boundaries.ts) owns the import restrictions and the local-schema exceptions. [The runtime catalog check](../../scripts/check-runtime-catalog.ts) covers the route and outbound dispatch sites it recognises. Update the check when a new expression escapes it.

### Layers and entry points (D-844)

[The backend layer check](../../scripts/check-layers.ts) owns the layer order, entry points and file limits. A lower layer receives a dependency on a higher layer through runtime wiring. The coordinator shares the protocol with workers and passes the workers no coordinator modules.

[The Oxlint configuration](../../.oxlintrc.json) also enforces `import/no-cycle` as an error across the full repository (including `web/src` `@/` aliases, `contracts/`, `scripts/`, `evals/`, and `test/`) in `npm run lint`, `npm run lint:typed`, CI, and `lint-staged`. It uses Oxlint's default `ignoreTypes: true` so intra-folder `import type` references remain valid while cross-folder upward imports (including `import type`) stay blocked by the layer checks, and `fileLoops` in `scripts/check-layers.ts` and `scripts/check-web-layers.ts` continues to catch dynamic `import()` loops. Verify the rule with `npm run lint` and `npm test -- test/scripts/no-cycle-lint.test.ts`.

#### Web layers

[The web layer check](../../scripts/check-web-layers.ts) owns the layer order and entry points under `web/src/`. The app shell mounts the features. Give each feature ownership of its lazy loading. Keep shared access to the API and shared derived state in `data/`. Keep state that only one feature reads with that feature.

## Transport and protocols

### `/api/v1`, the supported contract

The [application contract](23-application-contract.md) owns client behaviour. The [runtime operation catalog](../runtime-services/operation-catalog.json) records the live and retired routes. The coordinator sends files and events in their native representations. Keep request identity, command identity, revisions and payload fingerprints distinct (D-050, D-053).

### Events (SSE)

- One stream per tab, `GET /api/v1/events`, opened at the router root for every signed-in route (D-753).
- An event is a type, an opaque cursor, the runtime epoch, the minimal authorised resource ids, and an optional `data` object of derived values that are not content, such as a bot's `activity`. Never a body, a revision or a grant (D-509); `chat.updated` may carry the chat's run status, which holds no text (D-1179). There are 13 types (`bot.activity`, `group.updated`, `chat.updated`, `transcript.appended`, `transcript.live`, `progress`, `cards.changed`, `attention.changed`, `jobs.changed`, `workers.changed`, `dream.changed`, `settings.changed`, `reset`).
- Handshake, in this order: read the epoch and cursor, then await the snapshot, buffer invalidations that arrive during it, replay them, refetch. Reading the position after the snapshot loses an event that lands in between, invisibly (D-055).
- The buffer holds 1,000 events. A ping every 15 s revalidates the session, so revocation closes observation within 15 s (D-049). 256 KiB of unsent backlog disconnects a slow client instead of queueing it.
- A restart changes the epoch; a malformed, ahead or too-old cursor yields `reset`. The client then refetches every open query and renders the same work rather than replaying an arrival (D-057).
- In a snapshot, transcript ids are cursors and positions are not: older entries come by id, and a streamed reply is fetched as entries after the last one held, one fetch per conversation, at least 250 ms apart.
- Events never carry the decision to notify. Push is a second channel, and it carries the message text (D-056, D-1221).

### Worker WebSocket, version 1

`GET /api/worker/connect?workerId=<id>` upgraded with `Authorization: Bearer <token>`, no browser `Origin`, `maxPayload: 65536`. One socket per worker; a new one closes the old with `4001`.

| Direction | Message | Rule |
|---|---|---|
| worker → coordinator | `hello`, `heartbeat` | carries the inventory: capabilities ≤200, platform, installed CLI names ≤50, connectors, resources, `slots: 1`, `occupiedSlots`. The only message that changes what the coordinator believes about a worker; a failed advertise closes the socket |
| coordinator → worker | `execute {jobId, generation, job}` | one job at a time |
| coordinator → worker | `computer {id, op, args, timeoutMs}` | runs beside the job slot, capped at 30 s |
| worker → coordinator | `receipt` | committed durably before anything spawns |
| worker → coordinator | `event {sequence, eventType, payload}` | monotonic per job, bounded, journaled, redacted; a secret-using command withholds its output until it completes |
| worker → coordinator | `complete {status, result, eventsTruncated}` | terminal; result capped at 60 KiB |
| worker → coordinator | `approval_request`, `approval_ack` | one request per forwarded native action, bound to a fingerprint over job, generation, workspace, deadline and engine |
| coordinator → worker | `approval_decision` | a non-boolean answer counts as a rejection; a denial ends the turn |
| coordinator → worker | `cancel`, `ack` | cancel is idempotent; ack commits the delete of the journaled detail |
| worker → coordinator | `computer_result`, `computer_chunk` | 60 KiB frames, 36 KiB base64 chunks, ≤12 MiB reassembled, ordered |

Every message is checked against the job's worker and its generation, so a stale worker cannot settle someone else's job. A send is dropped when the socket buffer passes 512 KiB, because the journal is the retry buffer and a WebSocket is not.

The coordinator caps what it will believe: inventory capabilities at 200, installed names at 50 matching `^[a-zA-Z0-9_.-]{1,120}$`, and a worker is `online` only when it is not revoked, connected, inventory-ready and seen within 30 s. Every capability needs both halves, the owner's enrolment grant and the live inventory (D-290).

Full job kinds and limits are in [15](15-computers-and-workers.md).

### Computer messages and the bot-computer interface

A computer call is a request on the same socket, accepted only from the worker and the exact socket that had the pending call. The interface on the other side is a closed set of typed actions, and an extra field fails `invalid_action`:

```js
{ type: 'screenshot' }
{ type: 'click', x, y, button: 'left'|'middle'|'right' }   // 0..1023, 0..767
{ type: 'type', text }                                      // ≤4,096 UTF-8 bytes
{ type: 'press', keys: [...] }                              // 1..4 keys
{ type: 'scroll', direction: 'up'|'down', ticks }           // 1..50
{ type: 'shell', command, timeoutMs }                       // ≤8,192 bytes, ≤30 s
{ type: 'browse', op: 'open'|'read'|'click'|'fill'|'back'|'secret_fill', ... }
```

A protected computer accepts `screenshot`, `click`, `scroll` and `browse` only; `type`, `press` and `shell` are refused at the coordinator and again at the host from the container's own label (D-308). `secret_fill` runs within its vault host scope without per-fill cards (D-773). On regular bot-owned computers (D-763), `browse` reaches public HTTPS under `block_private` without an origin allowlist; on controlled or protected profiles, `browse` checks the requested destination before dispatch and the reached address after the step, so a redirect cannot leave the allowlist (D-309).

Full action semantics are in [16](16-bot-computers.md) and [17](17-browser-and-desktop-use.md).

### Push

A push carries `{v:1, kind, botName ≤60, tag, url}` plus the message as `body` (at most 220 characters), `subtitle`, `chatId`, `cardId`, `priority`, `timestamp`, `badge` and, when the item has them, `expiresAt` and `options` (D-511, D-693, D-1221). `url` is a path inside the app. `server/notifications/push-payloads.ts` builds the Web Push payload and `server/notifications/apns-payloads.ts` the APNs one. `push_active` records each delivered alert, and the server withdraws it once its item is past ([24](24-attention-and-notifications.md#a-notification-goes-away-once-its-item-is-past)). TTL 3,600 s, at most 6 per device per 60 s, one subscription per device per account, and `404`/`410` removes a dead one (D-056).

### Forward compatibility

- Clients tolerate unknown response fields and unknown event types, but validate every required field. Servers reject unknown enums, unknown fields, unknown query parameters and unsupported operations before any effect.
- A new event type is addable inside the contract version; a new required field is not.
- Schema changes are idempotent, and the schema may change in place: a release may reshape a table or drop one, after the stopped backup, because only one release runs at a time (D-504, D-784). There is no `down`; the recovery is the backup or a forward repair ([02](02-data-model.md) owns the rules).
- A capability the client does not know about is disabled with a sentence and an upgrade path, never attempted (D-044).

## Configuration, files and flags

### Environment

Environment carries deployment identity and paths. Everything a person changes in the app is a database row, so a settings change never needs a restart (D-301). No account's provider key or sign-in ever comes from the environment: the only keys in it are the operator's own deployment material, the app secret, and the dormant E2B key (D-048).

| Variable | Meaning |
|---|---|
| `DATA_DIR` | every durable byte; created `0700` (production `/var/lib/botroom/app`) |
| `HOST`, `PORT` | bind address, which must be loopback, and port (default 4310) |
| `BOTROOM_PUBLIC_ORIGIN` | the primary browser origin; also the push subject and the cookie origin |
| `BOTROOM_EXTRA_ORIGINS` | up to 8 further exact origins |
| `BOTROOM_WORKER_ORIGIN` | the origin computers dial |
| `BOTROOM_PAGES_HOST` | the host under which each published page gets its own name, `<id>.<host>`; a request for such a name reaches only the pages handler, never the app or its sign-in. Unset means pages are paths on the app origin (D-582). Built: a Host under it reaches `pages-host.mjs` before any app route, and `/p/<id>/` on the app origin answers only while it is unset |
| `BOTROOM_PUBLIC_PAGES_ORIGIN` | the one public origin that serves public pages at `/p/<id>/`, and nothing else. Unset means no page can be made public (D-588) |
| `BOTROOM_CONNECTION_MODE` | `local`, `https` or `tailscale` |
| `BOTROOM_SETUP_MODE`, `BOTROOM_SETUP_TOKEN`, `BOTROOM_OWNER_LOGIN` | the first-account path only; there is no public sign-up |
| `BETTER_AUTH_SECRET` | ≥32 characters; derives the vault and provider-key keys |
| `BOTROOM_SERVE_WEB` | `0` runs API-only; any other value than unset/`0`/`1` fails start-up |
| `PI_AUTH_PATH` | the owner's own subscription credential file |
| `BOTROOM_CLOUD_PROVIDER`, `BOTROOM_CLOUD_ENABLED`, `BOTROOM_CLOUD_BUDGET_MINUTES`, `BOTROOM_CLOUD_BOTS` | which computer provider, whether it allocates, its budget and its bot allow-list |
| `BOTROOM_COMPUTER_HOSTS` | the host allow-list and tie-break order |
| `BOTROOM_BROWSE_ORIGINS` | owner browse origins folded into the controlled-profile allowlist grammar (unused on regular D-763 bot-owned computers) |
| `E2B_API_KEY`, `BOTROOM_E2B_TEMPLATE` | the dormant E2B adapter only (D-398) |
| `BOTROOM_WEATHER_URL`, `BOTROOM_GEOCODING_URL`, `BOTROOM_FX_PROVIDER`, `BOTROOM_FX_URL` | self-hosted weather and FX, which is also what removes the owner-only restriction |
| `BOTROOM_FIRECRAWL_URL` | the workspace's own Firecrawl origin (`https`, or `http` on loopback, LAN, or Tailscale hosts): backup page and PDF reader (`/v2/scrape`) and backup search (`/v2/search`). Unset means off (D-1097, D-1249) |
| `BOTROOM_EXA_API_KEY` | optional server-level Exa API key (`api.exa.ai/search`) for parallel search blending with Tavily and fallback when Tavily returns no key, errors, caps out, or returns no results (D-1249) |
| an OpenTelemetry exporter endpoint | the one variable the target adds, for spans (D-396) |

### Paths

```
DATA_DIR/                             0700
  app.sqlite                          application schema, WAL, 194 tables ([02](02-data-model.md))
  pi.sqlite                           Pi Durable: conversations, entries, tasks, submissions
  access.sqlite                       Better Auth: user, session, passkey, verification, rate limits
                                      plus passkey_origin and household_invite
  access-secret                       generated Better Auth secret, 0600, only without an env secret
  coordinator.lock (+ .held)          single-writer guard; never copied into a restored runtime
  knowledge/**/*.md                   canonical notes; knowledge_index is disposable
  attachments/<id>                    raw bytes, one file per id
  subscriptions/<sha256(account)>/auth.json

web/dist/                             built SPA, built before release, never on the VPS
/opt/botroom/releases/<digest[:12]>/app   one release; release-manifest.json beside it
/opt/botroom/current                  symlink to the live release; rollback is this symlink plus a restart

worker stateDir/                      0700, refused if it is a symlink
  config.json                         worker-owned, passed with --config; the coordinator cannot choose image, mounts or limits
  credentials.json                    0600, fsynced with its directory, bound to one coordinator origin
  worker.sqlite                       WAL, synchronous=FULL: jobs, events, sessions, approvals
  worker.lock                         one worker per state directory
  computer-deadlines.json             host-side deadline backstop

host: localhost/botroom-computer:<tag>  desktop image
      botroom-home-<workspace>-<homeKey> volume, mounted at /home/botroom
      egress/policy.json (egress:public-web by default under D-763, or controlled allowlist) + the bounded denial log
```

Release, backup and restore mechanics are in [28](28-delivery-and-operations.md).

### Flags

A flag is a migration switch that lives only as long as the release that adds it, never a product option (D-012, D-504). No flag may widen authority: a flag gates whether a path is used, never who may act (D-330).

| Switch | Stored in | Default | Fate in the target |
|---|---|---|---|
| `trust.v2` | `trust_settings`, now only a mark that boot cut the database over | none: the switch is gone | PR #260 deleted the switch, the boolean classifier and the flag-off `mxr now`-only exception together. The mark makes an older release rolled back onto the database run trust v2 (D-375, D-549) |
| auto-review | `policy_settings` | on | stays: it is the review table in front of full-access commands, not a migration switch (D-283) |
| model routes and fallback list | `model_routes`, `model_fallback` | same model off, list empty | stays; it is a per-account choice (D-244, D-245) |
| dream schedule | `dream_settings` per bot | off until a preview is confirmed | stays (D-229) |
| doctor enabled and nightly time | `doctor_settings`, `doctor_nightly` | on, 02:30 | stays (D-034, D-036) |
| cloud enabled, provider, budget | environment only | off | stays an operator setting; worker-hosted is production, E2B dormant (D-398) |

## When it fails

One rule covers most of the system: **uncertainty is a state, never a retry and never a success** (D-050, D-294, D-314). A failed run, job or delivery carries a typed reason from a fixed list; a transient failure may be rescued once inside its run and is otherwise retried only on the doctor's three-step ladder, a permanent one never, and an unknown outcome is never re-sent (D-392, D-508).

| Failure | Who owns the next step |
|---|---|
| client disconnects, event gap | client resets and refetches; the runtime keeps accepted work (D-051) |
| lost command response | the application looks up the receipt by identity; no new blind action |
| provider credential missing or expired | capability becomes `auth_required`; one notification, then a foreground repair (D-048) |
| provider stream fails after output began | the adapter records a partial result and usage; no fallback into the same stream |
| worker offline or generation replaced | receipts reconcile; an old approval never applies to newer work (D-287) |
| coordinator restart | persisted work is classified; interrupted or unknown work needs evidence before replay |
| unknown charge or unknown allocation | held and visible; reconciliation settles or fences it, nothing is recreated |
| a loop dies | the durable row is still due, so the next tick catches up; the doctor reports the loop, not the work |

There is one live release, so the old path is replaced rather than kept beside the new one; a migration flag lives only as long as the release that adds it, and we never run two writers for one thing (D-504, D-061).

## A domain owner applies every lifecycle event

D-767 through D-772 add the convention in [33](33-state-machines.md), and D-813 sets its scope.
Prefer XState v5 when it makes the interactions among asynchronous states, cancellation and recovery clearer. Use plain code when it makes the transitions clearer.
The machine computes a transition. The existing owner authorizes and commits it.
Current storage, receipt owners, workers, and Pi Durable retain their jobs.
Local resource models use the same event discipline without adopting backend persistence.
The convention extends the module rules here. It adds no process, database, hosted queue, or generic public event dispatcher.
