# 28: Delivery and operations

Botroom runs as one coordinator process on a private VPS, reached over the tailnet at a private name, with static web assets served from the release itself. Every change to it goes through one guarded channel: exact tested source, a manifest that names the commit and hashes every shipped file, one release lock, a coherent stopped backup, a symlink switch, a two-origin smoke, and a rollback that is a symlink. Workers and bot computers live on paired machines and never on the coordinator (D-016, D-306).

This document is the operational contract. It says what runs where, how a release happens, what counts as proof that it worked, what is never done, and what is still unproven.

The rules exist because each one answers a failure that already happened: two releasers at once, a script that remembered the wrong live release, a shared `node_modules` pruned out from under a live release, a passkey made for the wrong address, a rollback that would have restored yesterday's database, a "deployed" claim resting on a green suite nobody watched.

## One coordinator on a private address, and everything else beside it

```
 owner's devices ── HTTPS ──▶ <public-name>            (home reverse proxy, e.g. Caddy)
      │                              │
      │                              ▼
      │                    <vps>.<tailnet>:8443          (Tailscale Serve, private)
      │                              │
      └──────── HTTPS ───────────────┴──▶ 127.0.0.1:4310  coordinator
                                             │  app.sqlite · pi.sqlite · access.sqlite
                                             │  knowledge/ · attachments/ · subscriptions/
                                             │  web/dist (static build, served by the same process)
                                             ▼
                                    outbound WebSocket only
                          ┌──────────────────┼───────────────────┐
                          ▼                  ▼                   ▼
                     Workbox              MacBook (MacBook)      LinuxBox
                     bk + botcomputers   Mac + botcomputers  bot computers
                          │
                          └── rootless Podman containers, egress guard, per-bot home
```

Names in this diagram are the current installation's shape, not defaults: a new installation chooses its own machines, origins and service labels (D-039).

Three boundaries, in that order:

- **The address.** The coordinator binds `127.0.0.1:4310` and nothing else. Tailscale Serve terminates HTTPS on 8443; the public-looking name is a home Caddy proxy to that tailnet address. Port 8443 and `botroom.example.com` stay tailnet-only and are not reachable from the public internet; only path-restricted `/api/webhooks` on port 443 uses Tailscale Funnel for inbound webhooks (D-1209).
- **Two origins.** `BOTROOM_PUBLIC_ORIGIN` is primary (push subject, cookie origin); `BOTROOM_EXTRA_ORIGINS` keeps a second address working; `BOTROOM_WORKER_ORIGIN` is what workers dial, because the tailnet name resolves from anywhere and the home name does not. Every proxy in front must pass the original `Host` header, or a passkey's `rpId` is wrong. A passkey is bound to the address it was created on, so each address needs its own (D-039).
- **The direction of connection.** Workers connect outbound and there is no inbound listener on a worker (D-302). The coordinator therefore needs no port forward, no dynamic DNS for workers, and no firewall hole towards any paired machine.

A bot computer reaches the public internet and nothing private: no LAN, no host loopback, no metadata address, no tailnet (D-379, D-763). On a host with the guard installed that is enforced by an `nftables` table matching the containers' cgroup, plus the per-bot egress proxy (`egress:public-web` by default under D-763; host allowlist only for explicit controlled profiles) for `block_private` and accounting (D-316, D-763).

## The coordinator hosts nothing

The VPS is a KVM guest with no `/dev/kvm` and no hardware-virtualisation flags. A bot computer there would be a container sharing the coordinator's kernel and network, which fails the whole point of "a computer that cannot reach the runner's computer" (D-306). So the VPS runs the coordinator only, and every bot computer lives on a paired host.

That decision has a cost that must stay visible: hosting depends on the owner's machines being on. Placement asks every granted, online host for capacity in parallel and picks by free slots, then free memory, then load per CPU, then configured order (D-305). A sleeping host is not a failure, it is a different host, and a bot's home lives on each host it has used.

**Workbox is the preferred bot-computer host.** It is first in `BOTROOM_COMPUTER_HOSTS` and it has the most room by a wide margin (12 CPU, 30 GiB, six desktop slots against MacBook's two and LinuxBox's one), so capacity ranking lands new computers there whenever it has a free slot. The preference is expressed through the existing rule, not through a special case.

## What runs where, and who supervises it

Paths and unit names below are the current installation's, not values compiled into the app (D-039).

| Component | Lives at | Supervisor | Notes |
|---|---|---|---|
| Coordinator | `/opt/botroom/current` → `<release>/app` | system `botroom.service`, user `botroom` | unprivileged; binds `127.0.0.1:4310` |
| Node runtime | `/opt/botroom/node-v24.22.2-linux-x64` | — | official archive, checksum verified; the host's global Node is untouched |
| Databases | `/var/lib/botroom/app` (0700) | — | `app.sqlite`, `pi.sqlite`, `access.sqlite` (0600) |
| Owner environment | `/etc/botroom/botroom.env` (0600, root only) | — | never pasted into chat, logs or a ticket |
| Web assets | `<release>/app/web/dist` | served by the coordinator | built on the build machine, never on the VPS |
| Worker (macOS) | `~/.local/share/botroom/current` | LaunchAgent `com.<owner>.botroom-worker` | pins the release path in `ProgramArguments[1]` |
| Worker (Linux) | `~/.local/share/botroom/current` | systemd **user** unit `botroom-worker.service`, lingering on | `WorkingDirectory=<release>/current`, `ExecStart=<node> workers/agent.mjs` |
| Worker config and journal | `~/.local/state/botroom-worker` | — | `config.json` 0600, `credentials.json` 0600 in a 0700 directory |
| Computer host | a dedicated account's own worker instance | same user unit, different account | offers `computer:host` only |
| Container egress guard | `/etc/botroom/computers.nft` | system `botroom-computers-firewall.service` | the only unit that lives in the repository |

Facts a releaser must not learn the hard way:

- **A macOS LaunchAgent cannot take a symlink as its entrypoint.** Node resolves a symlinked module URL differently from `argv[1]`, so an absolute `current/workers/agent.mjs` path can exit with status 0 and no message. Per upgrade: boot out only that job, update `current` **and** the pinned argument together, bootstrap (D-534). Linux units avoid the problem by working *inside* `current` and naming `workers/agent.mjs` relatively.
- **Never prune a release a worker or the LaunchAgent still points at.** The same applies to a shared `node_modules`: a release may link to a target several releases back, so check `readlink` across releases before pruning anything.
- **One coordinator per data directory.** The data-directory lock is what makes that true; a second process is not a rolling deploy, it is corruption. Readiness is an authenticated check over stores, lock, access and capability state, never "the port is listening" (D-067).
- **Both supervisors restart failures, not deliberate clean exits.** A revocation or a completed auth teardown is not a crash, and restarting it fights the owner.

## How the coordinator serves the room

The build is a static SPA served by the coordinator process from an exact-name allow-list (D-065). Hashed `/assets/*` are immutable for a year, root PWA files are `no-store`, an unknown HTML path gets the shell with a 404 so the app renders its own not-found page, and `/api/*`, missing assets and non-HTML requests stay plain 404s. Brotli 11 and gzip 9 are computed at startup because Tailscale Serve does not compress.

A release without `web/dist` answers the app's pages with `503` and a build command. That is a deliberate dead end for the operator, never for the person: it exists so a forgotten build cannot look like an empty product.

Live updates need an unbuffered proxy. `GET /api/events` is one `text/event-stream` with a 15-second ping; the coordinator sends `X-Accel-Buffering: no` and flushes headers. A proxy that buffers or times out under 15 s breaks faces and attention without breaking the page, because the client refetches when events are late (D-055, D-534, and the recovery rules in [23](23-application-contract.md)).

CSP and security headers are part of the release identity, not a setting (D-064). A release that needs `unsafe-inline` or a new host in `connect-src` is a named decision, not a build tweak.

## The release channel

A push backs up source; it does not deploy. Production activation is manual, by one release owner, under one lock (D-016, D-025).

**Before the switch.**

1. **Exact source.** One branch and worktree per task, a pull request to `main`, review of the exact commit. Never deploy from a dirty worktree, never `git pull` in production, never deploy the archived pre-Git design tree.
2. **Validate that source.** Node 24 with the committed lockfile; `npm ci --ignore-scripts` in the root and in `web/`; `npm run check`; affected tests first, then the whole suite through the bounded runner, one suite at a time; then `cd web && npm run typecheck && npm test && npm run build`, plus `npm run e2e` with its own `E2E_PORT_BASE` when the interface changed. Do not run `vite build` in the same tree while the root suite runs.
3. **The manifest, from that exact commit.** Identify `gitCommit` and `gitTree`, hash every shipped file including the locally built `web/dist`, and recheck the built bytes after packaging. A manifest generated from anything else identifies nothing.
4. **The lock.** `mkdir /var/lock/botroom-release` before the idle check. A failed `mkdir` means someone else is releasing: read their `info` file (`owner`, `digest`, `at`) and wait. Never remove another owner's lock.
5. **Idle gate.** Repeat the check immediately before stopping anything. An execution job waiting for review or a dependency blocks activation only if it may already have been dispatched. Jobs that have not been assigned or sent keep their place across restart (D-816). Running work and uncertain effects still hold the release; do not interrupt them on a timer.
6. **The coherent stopped backup.** Stop only `botroom.service`, then take `app.sqlite`, `pi.sqlite` and `access.sqlite` through SQLite's backup API into `/var/lib/botroom/backups/pre-<release>-<ts>`, together with `knowledge/`, `attachments/`, retained app files and `subscriptions/`. Never copy the databases live, never copy only the main files (committed data can sit in the WAL), never copy `coordinator.lock`.

**The switch.**

7. **Stage** into `/opt/botroom/releases/<digest[:12]>/app`: every tracked file except hidden paths, plus `web/dist/**`, with `release-manifest.json` **beside** the app directory. `/opt/botroom/current` points at `<id>/app`, so `current/release-manifest.json` deliberately does not exist.
8. **Dependencies.** If the root `package-lock.json` is unchanged, symlink the same `node_modules` target the live release uses. If it changed, install with the VPS's Node and `npm ci --omit=dev --ignore-scripts`.
9. **Prove the candidate on the VPS.** The environment suite from the staged directory with a fresh private `TMPDIR` and `BOTROOM_TEST_TMPDIR`; a two-start migration rehearsal on a private copy of the three databases; empty private credential stores with `HOME` and `PI_AUTH_PATH` confined to the copy. Never refresh a copy of a live OAuth credential — a provider can rotate a refresh token even when the live file is unchanged.
10. **Re-read the live base under the lock.** `readlink -f /opt/botroom/current` must still name the base the candidate was staged against, or the release refuses. **Never encode a remembered expected live release in a script.** That is exactly how a guard had to be forked mid-day once production had moved.
11. **Switch and start only the coordinator:** `ln -sfn /opt/botroom/releases/<id>/app /opt/botroom/current && systemctl start botroom`. Worker restarts and new grants are never implied by a coordinator release.

**After the switch.**

12. **Smoke both origins:** the public name first, then the tailnet address. App pages 200; a hashed asset `immutable`; `/api/state` and `/api/events` 401 without a session; the served `index.html` hash equal to the manifest's entry. Then a health window: service active, `NRestarts=0`, no error lines, every expected worker fresh (connected, inventory ready, seen within 30 s).
13. **Walk the changed journey signed in**, or record `NOT_EXECUTED` with the reason. A release whose journey is unwalked is deployed, not accepted. From rung 2c the curl conversation (`scripts/examples/conversation.sh`) also runs here on every release, whatever the release changed (D-703).
14. **Record, tag, unlock.** Write the release record and evidence file, tag only the accepted commit, then `rm -rf /var/lock/botroom-release`. Never tag a staged candidate.

Every release runs the whole suite on the VPS, in parallel with the rehearsal, because the VPS is the only place the real environment is tested (D-544). The merge gate already ran it on the same tree, so a failure on the VPS is an environment finding. A release the owner dreads is a release he batches, and a batch is what destroys "one rung, one demo".

## Commits and branches

The commit record is the only attribution this product has, so it is not decoration.

- **Messages are `type: description`**, lowercase, scoped to one change: `feat:`, `fix:`, `docs:`, `chore:`. **BK is the only author.** No co-author line, no generated-by trailer, no AI attribution (D-023).
- **Never force-push.** A force-push destroys the history a review depended on, and one already happened "with lease, against brief" and was flagged.
- **One branch and one worktree per task.** Agree ownership before editing shared backend files, because a second writer on the same files strands the first.
- **A worker pushes its own branch and never merges or releases.** Merging and activating are the owner's or the release owner's act.
- **No merge window.** Nobody asks a release owner before merging to `main` (D-477). Rebase on a fresh fetch and merge. Freeze scope once a batch gate starts: a batch that changes under a gate cannot be trusted (D-024).
- **One release owner per host, one lock.** Two releasers at once is how a personal workspace loses a day of work.
- **A pull request states the exact checks, migration effects, acceptance evidence and unverified limits**, and never claims an unobserved GitHub check or branch protection. The repo's template is the checklist.
- **Reviews are deliverables.** The TypeScript review and the simplify pass are run and quoted in the report; a report without both is sent back (D-020).
- **Issues live in `docs/issues/`**, one file per issue, each keeping its own acceptance and unwaived gates. A merge, a source candidate or a green suite never closes one (D-029).

## The manifest is the release's identity

```
previousDigest, baseDigest      chain to the release before it
source                         "committed blobs excluding hidden/evidence/generated paths, plus hashed web/dist"
build                          how web/dist was produced
canonicalization               sha256(json.dumps(files, sort_keys=True, separators=(",",":")))
digest, bytes, files{path: sha256}
gitCommit, gitTree
status{gitCommit, gitTree}     written from the recorded commit, never copied forward
```

- The release id is `digest[:12]`; the manifest sits beside the app directory, not inside it.
- `files` is a flat map, so the digest is reproducible without a format version. Keep that.
- The four git fields are written from the commit recorded at the start of packaging and checked to agree before activation. A copy-forward mistake has already produced one release whose commit field was wrong.
- Exclude data, credentials, dependencies and private evidence from source archives; include the built `web/dist` bytes, which Git does not identify.

## Rollback is a symlink, never a database

Rolling back is `ln -sfn` to the previous release plus a restart (D-017). What is forbidden, and why:

| Never | Because |
|---|---|
| Restore a pre-release database under newer code | The older reader writes rows it does not understand, and every action since the switch is thrown away |
| Restore an old OAuth file or credential store | A provider may have rotated the token; a stale copy silently signs the owner out or breaks a refresh |
| Serve a compacted worker journal with an older worker binary | The journal keeps retired markers with hashes, not payloads; the old binary would invent output or refuse work |
| Reset all Tailscale Serve configuration to remove one mapping | It takes down every other service on that host |
| Delete or empty a journal to force a replay | The replay fence is the durable marker; forcing it is how work runs twice |
| React to a post-migration failure by reverting the migration | After a state migration, a failed switch means stop and forward-fix |

Per-feature rollback notes are part of each feature's design, not an afterthought. The ones with teeth today:

- Schema changes are idempotent and may reshape a table in place, after the stopped backup (D-504, D-784). A rollback to the symlink of the previous release is legitimate when that release can still read the new schema; otherwise the recovery is the backup taken with the previous release.
- The vault and saved provider keys are encrypted under a key derived from `BETTER_AUTH_SECRET`. Changing that secret makes every saved secret unreadable until it is re-entered, in either direction.
- Before rolling back past direct reminders, pause the schedules referenced by `reminder_requests`; older code could otherwise run a reminder as a general tool-capable task.
- Knowledge tombstones, input receipts and native-skill controls are newer-than-older-reader facts: an old reader ignores them, so a rollback there is a forward-fix, not a switch.
- `web/dist` is part of the release. A symlink rollback also rolls back the interface, which is why a release must never ship a stale build.

## Feature flags

A flag is a migration switch, not a product option. Every flag has an owner, a scope, a default, an audit line and a rung that removes it (D-012, D-337).

| Flag | Scope | Default | Off means | Removed by |
|---|---|---|---|---|
| `trust.v2` | gone | none | nothing: there is no flag-off path | PR #260 deleted the flag-off code, the old boolean classifier and the flag-off `mxr now`-only exception with the switch (D-375, D-549) |
| `BOTROOM_CLOUD_ENABLED` + `BOTROOM_CLOUD_PROVIDER` + a positive `BOTROOM_CLOUD_BUDGET_MINUTES` | coordinator environment | cloud off, E2B selected but unconfigured | no computer allocation at all; nothing else breaks | not planned: the provider is a dormant adapter (D-398) |
| `computerHost.enabled` | one host's worker config | absent | that host stops accepting computer work; existing containers stay for inspection | not planned |
| `BOTROOM_SERVE_WEB` | coordinator | serves the app | headless coordinator for an API-only client | stays |
| doctor switch | workspace, owner-only, audited | on | nothing new is retried and nothing reopens | not planned; it is a product switch (D-034) |

Two rules follow. **Turning a flag off must leave the product usable, not broken** — a flag whose "off" path is untested is not a flag. **A flag never carries a guarantee**: the guarantees in [18](18-trust-and-egress.md) hold on the one policy path, and no release note may tie them to a flag (D-375, D-549).

## Proof: merged is not released, released is not accepted

Three states, never collapsed into one (D-013, D-029, D-068):

| State | Established by | Does not establish |
|---|---|---|
| Merged | a reviewed PR on `main` | that anything runs |
| Released | the guarded channel above, with a release record and evidence file | that a person's journey worked |
| Accepted | the rung's demo observed on the live release, plus the design review for anything a person sees (D-758, D-811) | anything about the next rung |

The rule in one sentence: **a rung is done when its demo is observed on the live release, not when the tests pass.**

Counting rules, because a number without its source is not evidence (D-019):

- Verification runs on the exact SHA. The full root suite runs once on the exact merge, not on every branch.
- Read the totals line and gate on a parsed `fail == 0`. Never pipe the suite through `tail`; that is how a failure line disappears.
- No `vite build` in the same tree while the root suite runs.
- A count belongs to the recorded source. Later `main`-only work cannot inherit it, and a test-only commit cannot inherit a release's deployment claim.
- `npm test` and the release pipeline's suite run each file with `--test-force-exit`. A test that times out keeps running, and a server it opens after its after-hooks would hold the process open forever; the flag ends that file instead. A new test binds its server to `t.signal` so it closes however the test ends.
- `npm test` is deterministic local checks; the separate-process worker smoke is a different command; neither allocates cloud resources or calls a model. Do not describe one as the other.
- Agent runs in `npm test` replay recorded model calls (`test/workers/agent-replay.test.ts`, [replayed agent runs](../../evals/replay/README.md)): a real runtime and real tools, with no model and no network. A replay that no longer matches its recording fails and names the re-record command, `npm run evals:record -- <case>`; that command is the only eval step that spends tokens.
- A live eval failure is a finding, not a reason to rewrite the expectation (D-021).
- Real proof for the claims that matter: a mocked adapter never satisfies acceptance; acceptance uses disposable repositories, read-only account actions, a controlled login site, no purchases, no real sends and no production deployments.
- A waiver is recorded as `WAIVED_BY_OWNER`, never as "review passed". Every other gate stands (D-022).
- `NOT EXECUTED` stays visible in the record. Rewriting an unwalked journey as "shipped" is the failure this whole section exists to prevent (D-006).
- A feature also passes the design review in [03](03-design-concept.md) (D-758, D-811): its states read against the concept at the gate's widths in dark and light, the key moments used rather than inspected, the journeys walked end to end, and reduced motion, a stale connection and accessibility checked. Comps or a prototype approved by BK before the build are needed for a new concept or a central screen; a change to an existing pattern gets a screenshot review after the build. The full matrix belongs to a new surface (D-028, D-811).
- Seek independent review for material changes to authority, account isolation, credentials or irreversible data handling. Record unavailable or waived review as such; the provider is not what makes a review independent (D-814).
- Run the relevant scenarios when a release changes bot behaviour; widen coverage for changes to shared boundaries. A copy change or a refactor with the same behaviour needs only the relevant checks (D-397, D-815). Every failed run, job or delivery carries a typed reason so the record can say which class failed (D-392).

The two honest statuses the product has carried, and must keep being able to carry: **"shipped but not done"** and **"implemented in source, not accepted"**. [27](27-doctor-observability-and-evals.md) owns the evidence vocabulary; this document owns the gate.

## What a release record contains

The record is the proof, so its shape is fixed. The newest release is a paragraph at the top of `docs/delivery/README.md`; earlier ones stay below it, superseded but never rewritten.

- **`docs/delivery/README.md`** — the chain, newest first, each note naming release digest, source commit, what it does, the suite counts, the rehearsal result, the manifest size, the backup name, the smoke result, the worker state and the journey status.
- **`docs/delivery/<slug>-<YYYYMMDD>.md`** — the release note: what the person can now do, the exact checks, and what remains unverified.
- **`evidence/releases/<slug>-<YYYYMMDD>.json`** — the machine record, with these fields:

```
status                     DEPLOYED_AND_SMOKED, or the honest lesser state
release                    the manifest digest
source, tree, pr, previousRelease
manifest                   {files, bytes, canonicalization, allHashesVerified}
dist                       {files, rebuilt, source}
rehearsal, rehearsalEvidence   two starts on a private copy; what changed
vps                        {tests, pass, fail, cancelled, skipped, duration_ms}
local                      {tests, pass, fail}   (and any note on environment-only failures)
targeted                   focused files, counts and what they cover
backup                     the stopped backup path
switchedAt, readyAt
http                       per-origin status for pages, the immutable asset and the 401s
workers                    {freshNonRevoked, names, ageSecondsAtSmoke}
userJourney                {status, reason, controlledProof, limits}
replay                     {cases: [{id, verdict, quarantined, reason}], blocking, referenceTask}   every recorded case (D-996)
referenceTask              {cards, messages, attentionMs}   the reference task, case AU-36
conversationJourney        {status, seconds, steps}         the curl conversation after the switch (D-703), or NOT EXECUTED
health                     {service, NRestarts, journalLines, errorishCount, elapsedSeconds}
```

Every recorded case replays on every release, with no model and no network (D-995, D-996). `replay` holds each case's verdict: `passed`, `regressed`, `needs-re-record` or `not-recorded`, and whether it is quarantined. A release fails when the replay script exits non-zero (even if stdout parses as JSON), when zero cases record `passed` (for example when every case is `not-recorded` or quarantined), or by case name when an unquarantined case has regressed or no longer matches its recording. The reference task is one of the cases (D-669). `referenceTask` holds its three counts: `cards` is the approval cards shown between the person's message and the result, `messages` is the bot's messages for the request, and `attentionMs` is the time from the person's message to the last thing they had to do. They are the three measures of one request in [27](27-doctor-observability-and-evals.md). The target is no card and three messages: the plan, a progress note for this task and the result (D-660, D-676, D-785). It is a target for this task, not a cap on every request, so a fourth message is not a defect by count. A release that did not run the task records `NOT EXECUTED` there, not a zero.

The curl conversation (D-703) runs after the switch and the health window, as the household test account, with a one-hour token and a throwaway bot. `conversationJourney` holds `passed`, `failed` with the script's last line, or `NOT EXECUTED` with the reason. It never rolls a release back or stops one, because it runs after the switch (D-738). Records written before this step have no `conversationJourney`.

- **`docs/delivery/verification/*.json`** — slice proofs (staging, migration, review gate, activation, live HTTP, post-deploy, storage rehearsal), each with `export-index.json` recording SHA-256 and any redaction. They belong to their recorded source.
- **`docs/changelog/`** — the plain-language history. "Shipped" means live on the production addresses with its journey exercised **or the unverified part named**. An entry has three groups, New, Improved and Fixed, and one sentence for each change (D-730). The sentence says what the person can now do or see, in the words on the screen. A fix also says what happened before: "A task that fails ends with a message that says why, instead of going quiet." No module, table or decision id is in a sentence.

Retained local artifacts have a hard budget of 128 MiB, and it is nearly spent; remeasure before adding fixture banks or release allocation.

## What a release looks like from the room

The person must never meet the deployment. There is no banner, no modal and no maintenance page during a normal release, because the release happens in a fifteen-minute window with jobs settled.

When the coordinator is briefly gone, the room dims but keeps its furniture: the conversation, the drafts and the last results stay on screen, and one slim line under the header says `Reconnecting…` with the retry countdown. Work in flight says `Connection lost. Work may still be running; reconnecting…` rather than claiming failure, because the truth is unknown. An owner whose device is offline sees `You're offline. Botroom reconnects when you're back.` and no countdown, because nothing is being retried. When the stream comes back, the room fills in place — same scroll position, same selected bot — and no apology appears, because nothing in the person's day broke.

The only copy a broken release is allowed to produce for the person is a truthful one: a page that says Botroom cannot be reached and offers Reconnecting, never a fabricated state, never an empty room pretending the conversations are gone. A `503` build command is for the operator's eyes and must never be reachable by a real release.

## Backups, and the drill that proves them

The unit of backup is the coherent set, because a partial copy is not a recoverable state (D-059):

- `app.sqlite` (application schema, policy, cloud, execution, trust), `pi.sqlite` (Pi Durable), `access.sqlite` (Better Auth accounts, sessions, passkeys, 0600) — all three, through the backup API, always together.
- `knowledge/**/*.md` as canonical notes (the index is disposable and rebuilds).
- `attachments/` as private bytes.
- `subscriptions/<account hash>/auth.json` per account, treated exactly as privately as the owner's own provider store.
- Retained files, and the owner environment plus provider credential through an owner-controlled secret backup, never through source, evidence or chat.
- Never `coordinator.lock`.

The release pipeline keeps its own backups for a bounded time: the newest 10, and the newest of each day for 14 days (D-650). It never removes a backup a person made. It also watches free space under `/var/lib/botroom` (D-562): below 10 GB it sends the owner a notice after the release, and below 3 GB it refuses to activate, because the stopped backup needs room. Old release directories are pruned too; they can be rebuilt, and a backup cannot.

Routine operations outside a release follow the same shape: let jobs and sign-in settle, stop only the coordinator, back up the same set, restart, confirm the private address, owner authentication and worker inventory. A restart is not a release, and it does not need a manifest.

**The restore drill.** A backup nobody restored is a hope. The drill is: copy the backup into an isolated directory, run SQLite integrity checks, start an unprivileged coordinator against it on a different data directory, port and origin, confirm metadata, sign-in and worker registration, and inspect unsettled jobs before resuming. The drill makes no model or paid-cloud calls, never touches production, and never migrates native histories or worker credentials off their machines.

Current honesty: a quiescent online backup and a stopped-service backup both passed isolated restore checks, the latter restoring all three databases and starting an isolated HTTP runtime with workers registered. **Off-machine recovery is not claimed** — backups are local to the VPS today. The target is an encrypted copy of each backup on a paired home host over the tailnet, with no paid storage, and the claim waits until a restore from that copy is drilled (Q5).

## Host secrets

| Secret | Where | Mode | Consequence if mishandled |
|---|---|---|---|
| `BETTER_AUTH_SECRET` | `/etc/botroom/botroom.env` | 0600 root | derives the vault and saved-key encryption key: changing it makes every saved secret unreadable; leaking it decrypts them |
| Owner provider login | `PI_AUTH_PATH` or Pi's default | provider-managed | re-consent required; never copied into a release or evidence archive |
| Other accounts' provider logins | `DATA_DIR/subscriptions/<hash>/auth.json` | private | another person's paid account; leaks are not recoverable by rotation alone |
| Owner environment file | `/etc/botroom/botroom.env` | 0600 root | contains every origin, provider and budget value |
| Worker credential | `stateDir/credentials.json` | 0600 in 0700 | grants that host's authority to whoever holds it |
| Worker configuration and journal | `~/.local/state/botroom-worker` | owner only | names the coordinator, the workspaces and the grants |

Rules: secrets never enter Git, a release archive, an evidence file, a chat, a log line or a ticket — the ignore file is a guard, not a secret scanner; review every staged path and diff before committing (D-002). Rotating the owner's provider login is an owner action with a manual callback, not something a release does. Workers keep their native sign-ins in their own stores; nothing moves them.

## CI is the release pipeline on the VPS

Every merge to `main` is released by `ops/release/` on the VPS (D-551). No deployment secret lives outside the VPS: a systemd timer fetches `main` with a read-only deploy key every five minutes (Q129, D-480). `.github/workflows/ci.yml` and `.github/workflows/computer-image.yml` run pull-request and `main` verification checks on GitHub Actions alongside the pull request template, issue templates, and `.github/dependabot.yml`.

Each new commit goes through the validation a person used to run, and never more:

- Node 24, `npm ci --ignore-scripts` in root and `web/`, from the committed lockfile, as a `botroom-ci` user that cannot read live state.
- `format:check`, `typecheck`, `check:runtime-catalog`, `check:tool-governance`, `check:agent-reliability`, `check:docs-truth`, `check:comments`, `check:layers`, `check:state-machines`, `lint:typed`, `doctor:web`, the web typecheck and build, and web unit tests.
- The release payload and its manifest, re-verified in both directions after staging.
- The replay gate (`scripts/eval/replay-gate.ts`, D-995) over recorded conversations in `evals/cassettes/`, with no model calls or network traffic.
- The full root suite on the staged bytes in two shards (one per core), each shard running in one process with `--test-isolation=none` and `--test-force-exit`; `fail == 0` and `cancelled == 0` from the totals (D-019).
- A two-start rehearsal on a copy of live state with no network. Additive changes pass; removing or rewriting existing state holds the release for `botroom-release approve`.
- Activation follows the idle gate; then smoke on both origins and a five-minute health window. The [release runbook](../../ops/release/README.md) lists the checks. In source, the health check looks for process faults rather than any mention of a warning or failure (D-816). Idle and rehearsal policy have not changed.
- The Playwright journeys (`npm run e2e`: every journey once in `desktop-dark`, and the `@phone` journeys in `phone-dark`, D-627, D-1194) on Workbox (formerly Workbox), asked for at the start and awaited before the switch (D-563, D-734, `ops/journeys/`).
- A commit that only changes `docs/` or unshipped files stops after the suite as `verified`: no switch, no restart (D-563).
- No auto-merge and no install scripts.

A held, failed or rolled-back release notifies the owner's devices. See [the pipeline](../../ops/release/README.md).

## Dependency updates

- Install with `min-release-age=7` and `save-exact`: a package published in the last seven days is not eligible, because a solo maintainer cannot audit a fresh release before it is in a lockfile.
- `--ignore-scripts` everywhere; a package that needs an install script needs a named approval, recorded in config.
- An updater (Dependabot or Renovate) is planned, not active: PRs only, no auto-merge, no deploy credentials, no install scripts, and it must be able to enforce the age rule and keep pinned script approvals. A committed config file is not proof the updater runs.
- A security advisory may justify an age-rule exception. That is a reviewed decision in the open, never a bypass.
- Recompute versions and advisories at implementation time. A version recorded in a research note is history, not an approval.

## Adding, moving and removing a machine

**Adding a worker.** An owner mints a one-use enrollment code (24 random bytes, ten minutes, single use). The new machine connects outbound with a separate credential; there is no inbound listener. Configuration lives outside any agent-editable workspace and requires `coordinatorUrl`, `name`, `stateDir` and at least one workspace. Only names under `commands` run, each an absolute binary with optional fixed args — size limits, never flag-level semantic filtering (D-302).

**Adding a computer host.** Use a separate worker instance in a dedicated account with its own state directory, an empty workspace, no commands, no engines, no file access and a `computerHost` block. On Linux the user unit must reach the user D-Bus session (`DBUS_SESSION_BUS_ADDRESS=unix:path=%t/bus`) or rootless Podman starts containers with limits silently missing; the host then refuses every computer with `computer_limits_not_enforced` (D-300). Enrol with `computer:host` only, build or pull the image, install the egress guard for that account, and add the host to the configured order. There is no grant editor in the UI; widening a worker's enrolled grants is a CLI repair path with the coordinator lock held.

**Removing.** Revoke the worker; unfinished work becomes `needs_review` rather than replaying, and its native affinity is kept so a re-enrol can resume. Containers and snapshots stay on the host for inspection; there is no automatic "forget and recreate", because an absence in a provider list is not permission to create (D-314). Deleting a bot removes its computers and homes on every host (D-399).

## Day to day

```sh
ssh root@<vps>   'systemctl status botroom --no-pager'
ssh root@<vps>   'journalctl -u botroom -n 40 --no-pager'
ssh <linux>      'systemctl --user status botroom-worker --no-pager'
launchctl print gui/$(id -u)/com.<owner>.botroom-worker
```

- Restart the coordinator only after jobs and sign-in settle. A pending native approval can survive a coordinator restart; a worker restart instead marks uncertain native work for inspection.
- Inspect before retrying. `needs_review` means read the native session, the files and the external service before a new job id. Preserve the state directory when the outcome is ambiguous.
- Repair scripts are for the owner: grant widening (only to advertised capabilities, one activity line, coordinator lock), enrollment minting, workspace-content reset (classified tables), eval-bot removal (dry run by default, needs `--apply` with the coordinator stopped and a backup).
- The doctor is part of operations: owner-only, on by default, deterministic, retrying failed direct replies on a bounded ladder inside today's permissions. Its ladder, nightly sweep and dream judgement are specified in [07](07-work-and-autonomy.md) and [27](27-doctor-observability-and-evals.md).
- Observability is OpenTelemetry GenAI spans with content capture off, record ids and counts rather than bodies (D-396). No span ever carries message text, a secret or a header.

## What is still unproven

Kept here, not in a footnote, because the delivery record's value is that it names its own gaps:

- **Off-machine restore** has never been drilled. Local restore only; the encrypted copy on a paired home host is not built (Q5).
- **Tailscale Serve's SSE flushing** was never measured end to end. Spike S11 is closed as answered by shipping, and no measurement is owed (D-505).
- **The release tooling is not reproducible from the repository.** The activation scripts live in the release directory on the VPS with fixed host and path guards; `docs/delivery/operations/*.py` are historical helpers that must not be used as a generic installer. Target: the scripts that perform steps 4–13 live in the repo, guarded, and the repo's copy is what the VPS runs (D-467).
- **The signed-in journey is routinely `NOT EXECUTED`** because it needs the owner's passkey. Until a release walks it, that release's acceptance is open.
- **Every host that hosts bot computers loads the guard** since 2026-11-10, with BuildHost and LinuxBox moved to a dedicated hosting account and a cgroup-matched rule ([changelog](../changelog/2026-11-10-egress-guard-buildhost-linuxbox.md)). What is unproven is the regression: a host whose hosting account moves must fail its assertion loudly rather than pass silently (S28 in [32](32-open-questions.md)).
- **The microVM boundary (D-383), the credential-carrier proxy (D-378) and the authenticated viewer (D-381)** are design, not delivery. Until they ship, the container's flags and the guard are the whole boundary.
