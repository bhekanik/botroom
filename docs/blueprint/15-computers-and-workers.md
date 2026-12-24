# 15: Computers and workers

A computer is a machine Botroom may use. This document specifies the middle of the three kinds: a person's own Mac or Linux account, paired to the coordinator by a small program called the worker. It also specifies what runs through that worker: owner-configured commands, bounded file access, general execution, native Codex and Claude sessions, approval forwarding, and the journal that makes all of it survive a crash.

A bot's own computer is [16](16-bot-computers.md). What a bot may do inside either computer is [17](17-browser-and-desktop-use.md). Whether a crossing is allowed is [18](18-trust-and-egress.md); the cards are [19](19-approvals.md); secrets are [20](20-credentials-and-vault.md).

## The three levels stay three security roles

| Level | What it is | Who owns it | Specified in |
|---|---|---|---|
| The runner | the machine Botroom runs on. BK brings a VPS; every other person brings their own. | deployment | [28](28-delivery-and-operations.md) |
| A person's computer | a Mac or Linux account the person paired, where bots use that person's folders, tools, sign-ins, Claude Code or Codex | the account that added it | this document |
| A bot's computer | a sealed desktop that one bot owns, with its own browser and a screen the person can open | the bot's owner | [16](16-bot-computers.md) |

They may share hardware and they never share authority (D-280). A bot computer on the runner's kernel can reach the coordinator's store; a Mac that hosts bot computers still has a person typing into it. A rule written for one level never applies to another, so each section below names its level.

Two consequences a builder must keep:

- The coordinator never runs a person's commands and never hosts a bot computer. It has no root, no container runtime and no shell on the runner ([16](16-bot-computers.md)).

  The legacy Docker shell (`shared_shell`) was removed (D-855).
- The coordinator host and the vault host are never enrolled as an unrestricted worker (D-289). A worker is that person's account, and enrolling the server itself would hand the coordinator its own machine.

## The worker is a trusted host, not a sandbox

The worker runs under one profile name, `trusted-host`, and says so in every advertisement. What that means must survive into code, copy and docs:

- A configured command or a general-execution command runs as the host account. It can read that account's files and credentials and make external changes.
- Fixed executable names and argument size limits are not semantic action filtering. A shell, an interpreter or a powerful CLI can do what it likes.
- Workspace checks constrain the initial working directory, not every file a command touches.
- The coordinator redacts the requesting account's vault secrets from job events and results, and withholds the streamed output of a command that used one. Any other credential a command prints is not redacted.

So the honest controls are three, in this order: containment (a bot computer when the person wants a real boundary, D-384), the review table in front of each command (D-283, D-331, [18](18-trust-and-egress.md)), and the boundary line on the card. Approval forwarding adds a decision, never isolation (D-344).

## The configuration file is the whole authority model

A configuration a remote side can widen is not a boundary, so the file is worker-owned, lives outside any agent-editable workspace, and is validated strictly at every start (D-289). It may not exceed 128 KiB.

| Key | Required | Accepts |
|---|---|---|
| `coordinatorUrl` (or `coordinator`) | yes | an HTTPS origin. `http:` only for `localhost`, `127.0.0.1` or `[::1]`. No credentials, query, hash or path. |
| `name` | yes | 1 to 80 characters. |
| `stateDir` | yes | an absolute path, created at `0700`, refused if it is a symlink. One worker per state directory. |
| `workspaces` | yes | 1 to n entries. Each id matches `^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,99}$`; each value is an absolute path that resolves with `realpath` to a directory. |
| `commands` | no | named definitions: `binary` (absolute, `realpath`-resolved, a regular file, executable), `args` (small fixed prefix), `authProbe` (below). |
| `engines` | no | `codex` and `claude` only, each with an absolute `binary`. A command may not share an engine's name, because both use `auth:<name>`. |
| `fileAccess` | no | an explicit array containing only `read`, `write`, `list`, at most three. |
| `approvals` | no | boolean, default `false`. |
| `generalExecution` | no | boolean, default `false`. |
| `skillRoots` | no | up to eight absolute skill-root directories, or the explicit value `"conventional"`. Default `[]` reads no skill roots. Metadata grants no file or execution authority. |
| `computerHost` | no | the bot-computer block; only `enabled` is required. Keys and defaults in [16](16-bot-computers.md). |

Unknown keys inside `computerHost` are refused; unknown top-level keys are ignored and grant nothing. Windows is refused outright because the worker needs POSIX process groups.

The file also carries a size guard that is a security limit, not housekeeping: `4 + computerHost + workspaces + 2·commands + 2·engines + fileAccess ≤ 200`, the same 200-capability bound the coordinator enforces on inventory. The two limits are computed the same way so a valid worker can never advertise more than the coordinator will accept.

The coordinator may choose nothing physical here. It cannot pick the image, mounts, network or limits, and it can start only the configured image or a snapshot labelled for its own workspace (D-289, D-306). Adding a capability means enrolling a separate worker with its own `stateDir` and its own grant, not editing an enrolled one in place. There is no grant editor for an enrolled worker.

## Enrolment is a one-use code and an outbound socket

An outbound WebSocket needs no open port and works from a laptop behind a router, so the worker never listens (D-302). The sequence is fixed:

1. The owner creates the code in Settings → Computers. `POST /api/v1/computers/enrollments` (`computer.enroll`) with `{capabilities, botIds, access}`. Current code: the pairing, its access, tools, revoking, jobs and native sessions are `/api/v1` operations for a signed-in session (D-747); a computer's own `POST /api/worker/enroll` is its transport and stays. `capabilities` is at most 100 names and may be empty unless `access` is `off`, `botIds` is 1 to 32 ids or `*`, `access` defaults to `ask`. The response is `{id, code, expires, access, notice, server}`, where `server` is the address computers use, which may differ from the address the browser is on (D-111).
2. The code is 24 random bytes, base64url, and expires in 10 minutes. It is consumed by a conditional `DELETE`, so two machines cannot both redeem it and a reused code answers "Enrollment code is invalid, expired or already used."
3. The worker posts `{code, name}` to `POST /api/worker/enroll` with a 10-second timeout and redirects refused. The response must contain a valid `workerId` and a token of at most 4,096 characters.
4. The worker writes `stateDir/credentials.json` at `0600` in a `0700` directory: a temporary file created exclusively, `fsync`, rename, then `fsync` of the directory itself. A symlinked credential file is refused.
5. Stored credentials are bound to `coordinatorUrl`. A worker started against another coordinator refuses them; a worker with credentials refuses `--enroll` rather than consume another code.
6. The worker opens `wss://{coordinator}/api/worker/connect?workerId={id}` with `Authorization: Bearer {token}`, `maxPayload` 65,536 bytes, a 10-second handshake and no redirects. The upgrade rejects a browser `Origin`. A token in the URL is never accepted.

One connection per worker id. A new connection closes the previous one with code `4001`, and the old socket does not reconnect, so two processes cannot interleave one journal.

### Close codes are policy

| Signal | Meaning | Effect |
|---|---|---|
| HTTP `401` / `403` on upgrade | credential invalid | abort the active job, stop reconnecting |
| close `1008` | protocol violation | abort, stop reconnecting |
| close `4001` | replaced by a newer connection | abort, stop |
| close `4003` | revoked | abort, stop |
| close `4401`, `4403` | authentication or authorisation failure | abort, stop |
| anything else | ordinary network loss | reconnect with 500 ms doubling to 10 s, keep local deadlines |

A revoke can request a stop and cannot confirm what a CLI already did outside the worker, so revocation fences work rather than claiming it stopped (D-297). Unfinished jobs become `needs_review` with the reason "Worker revoked; inspect host processes and external effects before retrying."; waiting shell commands pinned to that computer are cancelled; the slot frees; native affinity is kept.

## Startup order is itself a security statement

1. Create `stateDir` at `0700`, refuse a symlink, `chmod 0700`.
2. Take `worker.lock`, with a `<lock>.recover` guard so two restarting workers cannot unlink each other's lock. An invalid or live lock requires owner inspection, never a blind removal.
3. Open `stateDir/worker.sqlite` in WAL with `synchronous=FULL`, refuse a symlink, `chmod 0600`, create the schema.
4. Mark every `running` job `needs_review`. Invalidate orphan approvals.
5. Build the retention table, compact, then construct the computer host last.

Step 4 is the core promise: an old worker process may have had external effects. Do not attach to its PID, which may be reused, do not restart it, and do not pretend it was cancelled.

The entry point is `node workers/agent.mjs --config <file> [--enroll <code>]`. `SIGINT` and `SIGTERM` cancel the active job and close the database before the process exits, so a stop is a cancel, not a hanging child.

## The wire protocol is version 1 and small

| Direction | Message | Notes |
|---|---|---|
| worker → coordinator | `{type:'hello'\|'heartbeat', version:1, inventory}` | hello on open, then every 10 s |
| coordinator → worker | `{type:'execute', jobId, generation, job}` | one job at a time |
| coordinator → worker | `{type:'computer', id, op, args, timeoutMs}` | desktop call, beside the job slot |
| coordinator → worker | `{type:'cancel', jobId, generation}` | |
| coordinator → worker | `{type:'ack', jobId, generation}` | after a terminal receipt is stored |
| coordinator → worker | `{type:'approval_decision', jobId, generation, approvalId, fingerprint, decision}` | |
| worker → coordinator | `{type:'receipt', jobId, generation, status, result?}` | durable, sent before the job runs |
| worker → coordinator | `{type:'event', jobId, generation, sequence, eventType, payload}` | bounded, journaled |
| worker → coordinator | `{type:'complete', jobId, generation, status, result, eventsTruncated}` | |
| worker → coordinator | `{type:'approval_request', jobId, generation, approvalId, fingerprint, request}` | |
| worker → coordinator | `{type:'approval_ack', …}` | mirror of the decision |
| worker → coordinator | `{type:'computer_result', id, ok, result\|error, definitive?, chunks?}` | |
| worker → coordinator | `{type:'computer_chunk', id, index, data}` | base64, 36 KiB each |

The heartbeat inventory is the only channel that changes what the coordinator believes about a worker, and it doubles as the reconnect fence: a failed inventory terminates the socket instead of advertising a stale one. When the socket buffer exceeds 512 KiB the worker drops the message and ends the connection (`send` in `workers/agent/journal-log.ts`); the durable journal is the retry buffer, not an unbounded send queue.

One job at a time (D-296). One slot is what makes the journal's ordering meaningful and keeps a native engine's stdin unambiguous. Desktop work runs while a job holds the slot, so `computer` and `computer_result` ride the same authenticated socket, bound to the exact socket that carried the request, with 60 KiB frames and 36 KiB base64 chunks. `timeoutMs` is relative, so clock skew between machines does not matter. `definitive: true` means the worker changed nothing, for example hosting is disabled or capacity is full. A disconnect makes the outcome unknown and reconciliation lists labelled resources instead of retrying.

Jobs are queued by eight kinds: `command` (a configured name and bounded arguments), `agent` (a native engine and prompt), `file` (read, write or list), `shell` (general execution), `page` (bounded static site bundle from the bot's home), `connector` (a typed CLI pinned to one computer, used as fallback when an App connection does not cover the read, [14](14-tools-and-connectors.md), D-920), `browser_tabs` (read-only Mac browser tab listing), and `t3_code` (typed `t3 thread` actions over stdin). A job is refused at submit when its payload exceeds 56 KiB or its dependency list exceeds 8, and its deadline is clamped to the coordinator's 10-minute slice ceiling (native agent jobs renew their lease while making progress, D-798).

New Codex jobs can renew that execution window only under a finite, independently approved goal mandate captured at submission. The mandate must belong to the same root, work generation, conversation, bot and account. Its expiry remains immutable. Ordinary chat requests, old jobs, Claude jobs and workers without `native-lease:codex-v1` keep their fixed deadlines.

The adapter validates a started command, file change or MCP tool item against the active native session and turn. Only a matching successful completion supplies a progress cursor. Text, heartbeats, transport sequence numbers and duplicate cursors do not renew execution.

Execution persists the cursor and exact generation-bound grant before sending `lease_grant`. The worker persists the exact witness before sending `lease_ack`. Only that ACK extends the coordinator deadline. Both worker timers enforce the accepted runtime lease and hard authority expiry. Policy, account, worker grants, original scope, Stop and mandate spend remain current checks. Renewal never changes a permission, review deadline, root budget or mandate.

## An advertisement is a claim

The worker advertises from live probes, and the coordinator requires its own grant for every item (D-290). Neither list alone is enough.

| Advertisement | Produced by | What it does not mean |
|---|---|---|
| `profile:trusted-host` | always | that the machine is isolated |
| `os:<platform>` | always | |
| `workspace:<id>` | each root that still resolves | that the disk is browsable |
| `tool:<name>` | each configured command whose binary is executable | that it is authenticated |
| `auth:<name>` | each command whose auth probe passed | that every request will succeed |
| `file:read`, `file:write`, `file:list` | each configured file action | that any path is reachable |
| `engine:<codex\|claude>` | the binary is executable | that a subscription is signed in |
| `auth:<codex\|claude>` | the native probe reports a subscription login | that a model is available |
| `approval:native` | `approvals: true` | that every engine request is forwardable |
| `exec:general` | `generalExecution: true` | that the coordinator has allowed it |
| `tool:t3_code` | `t3` is on PATH and its local T3 Code service is ready | that the coordinator allows T3 Code in a shared or group chat |
| `computer:host` | rootless Podman works and the image exists | that this worker may host a bot's computer |

The inventory also carries `workspaces` (`{id,name}`), `resources {freeMemory, totalMemory, cpuLoad}` where `cpuLoad = loadavg[0] / max(1, cpus)`, `slots: 1`, `occupiedSlots`, `platform`, `profile`, `engines` (authenticated, models, version), `connectors` (CLI to signed-in accounts), `t3Code` (`ready`, `version`, plus read-only `projects` and `models` from `~/.t3/userdata/statev2.sqlite` scoped to private chats in `computer_inventory`), `codingHarnesses` (`clis` found on the login-shell `PATH`), `journal` counters, and `installed`.

Current code: the worker-skill discovery candidate adds optional `localSkills` version 1 metadata to the existing protocol. It records local-installation provenance, summary identity and canonical path scope, never bodies or executable configuration. `computer_inventory.skillDiscovery` returns it only in eligible private account/bot scope, with an existing authorized worker/native-agent route. Other-account, group, revoked, disabled, offline and file-only access cannot disclose it. A returned summary marks an untrusted/private read. Empty or unsupported probes do not. Old workers report `not_reported`, not an empty installation. See the [operating contract](../workers.md#local-skill-discovery-grants-no-execution-or-file-access) for bounds, staleness and explicit root configuration. Worker rollout and live task-selection proof remain pending.

Probes are cached for 30 seconds including failures and concurrent callers, so a new install or sign-in appears within about a minute without a restart. Connector binaries are found through the login shell's `command -v`, so a GUI-launched worker sees the user's real `PATH`.

The coordinator sanitises the inventory before storing it: `installed` is at most 50 names matching `^[a-zA-Z0-9_.-]{1,120}$`, capabilities at most 200 entries.

### Installed, enabled and signed in are three different states

A bot must be able to say which one it sees without claiming the software is missing (D-291, D-374).

- `installed` means the binary exists. It comes from a fixed probe set (`mxr`, `gh`, `gcloud`, `gog`, `gws`, `ms-todo`, `t3`, D-542) and means presence only. It grants nothing and does not produce `tool:` or `auth:`.
- `tool:<name>` means Botroom has typed operations for it and the owner allowed them. For a configured command it needs only the executable; for a connector CLI it needs the owner's switch for that computer.
- `auth:<name>` means a sign-in probe passed. A `--version` that exits zero is not authentication.

The sentence a bot uses is "installed, not enabled in Botroom", followed by the settings action. It never says the software is missing when the binary is there. Before it says a CLI is unavailable it checks `computer_inventory.installed` and, with general execution, runs `command -v <name>` once; it uses the exact name it was given and never invents a suffix such as `.sh` (D-535).

### Both halves, every time

For each required capability the coordinator checks the owner's enrollment grant list and the live inventory, and `granted()` adds two deliberate exceptions (D-283):

- For home-scoped work (a shell job, or a native job started in the home directory) on a computer at Full or Ask access, `exec:general` and any `engine:` or `auth:` capability are granted by the access level itself, because the level is the grant. The worker must still advertise them.
- A connector job's `tool:<cli>` is granted by the access level when it is above Off, and the worker must still advertise the tool, which needs the owner's switch for that computer's tool list. At dispatch the worker rechecks that the CLI is still signed in as the requesting account.

Dispatch also refuses a worker whose account differs from the job's requester, whose access went Off while a Full or Ask job was queued, whose id differs from the one a shell job is pinned to, or whose per-principal bot grants do not cover the job. Every job is written with its labels and its capability id at submit, so the proxy can attribute a crossing to the job that caused it (D-377). Current code: `submit` in `execution.ts` writes the labels on every job; `execution_jobs.capabilityId` is written only when a grant allows the job (`recordCapabilityUse` in `policy.ts`), not at submit. A paired computer's job has no proxy, so the coordinator attributes its crossing; the per-job token belongs to a bot computer's lease (D-578). A requirement that no non-revoked worker of the requester's can satisfy waits with a plain reason (`waiting_worker`) and never runs somewhere else.

## macOS permissions sit on a helper, never on the worker

A macOS privacy permission, such as Full Disk Access, applies to the responsible process and to every child it starts. The worker starts every bot command, so a permission on the worker is a permission for every bot command. The worker is therefore never given one. A source that needs one is read by Botroom Helper, a small app with its own identity that launchd starts as its own agent. It answers typed operations on a private socket and takes no shell command, path or query (D-594). The first source is Messages. Calendar, Reminders, Photos, Shortcuts, app scripts and app control follow, each with its own permission and its own switch (D-597, [14](14-tools-and-connectors.md)). The worker advertises `tool:messages` when the helper answers and its permission probe passes.

## Configured commands and auth probes

Only names under `commands` can run. Each has an absolute `binary`, resolved through `realpath` and checked for `X_OK` and `isFile`, plus an optional fixed `args` prefix. The coordinator supplies string arguments appended after that prefix, and the worker never uses an implicit shell.

Argument bounds, both sides: the worker accepts at most 128 arguments, each at most 8 KiB, 32 KiB in total. The coordinator is narrower at 100 arguments, 8,000 characters each and 24 KB of JSON, so a job it builds always passes the worker. These are size limits. They are not flag restrictions, and a builder must not present them as filtering.

An auth probe exists only to place `auth:<name>` work correctly:

```json
{
  "gh": {
    "binary": "/opt/homebrew/bin/gh",
    "authProbe": { "binary": "/opt/homebrew/bin/gh", "args": ["auth", "status"], "includes": "Logged in" }
  }
}
```

A probe succeeds only on exit code zero within 5 seconds without output truncation; `includes` is 1 to 1,024 characters and must appear in stdout. Probe output is never returned in inventory. The owner is responsible for choosing a probe that really means signed in and has no side effects. A signed-in CLI belongs to the person whose account it is: it is bound to the account whose email matches, rechecked at dispatch, and answers only in a conversation that person can read (D-291, [21](21-accounts-and-privacy.md)).

## File access is one action at a time, and boring on purpose

File jobs are off by default. Only configured actions advertise `file:read`, `file:write` or `file:list`, and a job cannot add a grant (D-293).

A job names one action, one workspace, one relative path and an absolute deadline:

```json
{ "type": "execute", "generation": 1,
  "job": { "id": "example-read", "kind": "file", "action": "read",
           "workspaceId": "scratch", "path": "report.txt", "deadline": 1793650000000 } }
```

| Rule | Bound |
|---|---|
| path shape | relative, no `..` segment, no backslash, no NUL |
| each component | walked with `lstat`, any symlink refused, including an inward one |
| state directory | never readable, writable or listable through file transfer, even inside a broad root |
| file type | reads and writes require a regular file, so a pipe or device cannot block a transfer |
| roots | `realpath` at start and rechecked at dispatch; a replaced root fails |
| `cwd` | a relative directory whose real path stays inside its root |
| read | at most 32 KiB, returned as base64 with `name`, `bytes`, `encoding` |
| write | canonical base64 at most 44 KiB in, 32 KiB raw out, mode `0600`, opened `O_NOFOLLOW`, path rechecked after opening and before truncating |
| list | `path: "."` allowed, at most 100 entries of `{name, type, bytes, modifiedAt}`; a symlink is listed as a symlink with zero file bytes and never followed |
| larger files | fail rather than return partial data |

A typed file grant is what authorises file work: one bot, one worker, one workspace id, one action, stored as that whole tuple, checked for every principal in a delegation chain and again at dispatch. Revoking it fences future work and requests cancellation of what is dispatched. No cross-workspace union exists, and no native access is created by it.

The limit that must be stated rather than implied: none of this isolates the worker from other processes running as the same host account.

## General execution: the person hands over their own account

Full access means what it says. A bot can run any command as the person, with their `PATH`, installed tools and signed-in CLIs, in any folder, and can reach the network. Its `HOME` is its own, so the person's SSH keys and agent, cloud credentials and keychain are not used by default (D-570); a command can still read their files by absolute path. There is no command allow-list. Anything that would claim otherwise was rejected: a shell-level guard that refused plain `curl` failed nine security and vault tests and was withdrawn, and a per-command allow-list was rejected as friction (D-284).

### Two sides must both agree

| Side | Setting | Default |
|---|---|---|
| The computer | `"generalExecution": true` in its config, which advertises `exec:general` | off |
| Botroom | the computer's **Access**: Full access, Ask every time or Off, set by its owner and audited | Ask for a new computer; Off for one enrolled before the feature |

Neither side alone runs anything, and the interface says which side is missing. A computer at Full whose config lacks `generalExecution` reads: "Its own setup hasn't turned this on yet, so nothing runs until it does."

| Level | Shell commands | Native agents |
|---|---|---|
| Full access | run through auto-review and the command rules; risky ones wait | Claude Code runs without a workspace-root restriction and Codex keeps its D-439 sandbox; every forwarded action is reviewed like a command (D-519) |
| Ask every time | every command waits | every forwarded action waits |
| Off | unavailable | the configured workspace, `workspace-write` and the configured approvals |

Lowering a level takes effect immediately. Off cancels waiting and running shell commands and fences full-access native work. Full to Ask stops commands that started without review. Revoking cancels commands still waiting for that computer.

Raising to Full asks for confirmation, in the person's own words about their own machine:

> **Give bots full access to Studio Mac?**
> Bots will be able to do anything your account can on this computer: read and change your files, use your installed apps and sign-ins, and reach the internet. Auto-review stops actions that delete files, send messages, spend money, change passwords or settings, use sudo or install software, and asks you first. It reduces the risk; it can't remove it.
> **Give full access** · Keep current access

This is the one place in the product where a confirmation is this heavy, and it is deliberate: it is the sentence that makes the risk legible before the switch, not after. The help line under the row stays quiet at every level ("Bots can run anything you could in a terminal here. Auto-review still stops risky actions for you first.").

### What the review table decides

Commands and forwarded native actions follow the [policy decision order](18-trust-and-egress.md). On Full access, single-request `curl -q --noproxy '*'` GET/HEAD commands carrying inline `{{secret:name}}` to the secret's declared `use.hosts` pass without a card even on marked or unattended runs (`ownAccount: true`, non-`secret` runs, D-914); `authorizeShell` runs `reviewJobSecrets` regardless of `job.workerId` and gates pre-dispatch holds on `!job.dispatchedAt` so mid-flight jobs are never cancelled by pre-dispatch checks. Folder Deny and Ask rules still apply to opaque host commands, whose working directory does not constrain them. In source, a host folder rule does not also block an isolated bot computer, which does not mount the person's paired workspace. Explicit bot-computer rules still apply (D-799).

A card offers **Run once** and **Don't run**, with **Always allow this exact command for {bot}** as a quiet line beneath. That saves one exact rule for that bot, matching only the identical whole line with normalised whitespace, on every Full-access computer, and it is never offered for a rule-caused, level-caused or secret-use ask, for a folder rule, for a command over 500 characters or on several lines, or for a send. Only the workspace owner may save one (D-331). The table itself, its blind spots and the words it uses are [18](18-trust-and-egress.md); the card's lifecycle is [19](19-approvals.md).

Every decision and run is recorded with computer, bot, conversation, command, decision and exit code, and listed in the Settings → Safety audit, under Commands. Access changes are recorded there too (D-896).

## Shell jobs

The bot's `computer_run` tool queues a `shell` job pinned to one named computer:

```json
{ "kind": "shell", "command": "git -C ~/code/app status", "cwd": "~/code",
  "timeoutMs": 120000, "workspaceId": "~" }
```

The worker runs it as `<login shell> -c <command>` with the whole string as one argument, never interpolated into another layer. The login shell is the account's shell from the user database, `/bin/sh` when there is none. The command runs in the bot's own home, where no profile is read, so the worker reads the person's login `PATH` once with their own `HOME` and gives it to the job, behind `bot-bin` (D-570). `cwd` is absolute or `~/` and defaults to the person's home directory; inside the command, `~` is the bot's home.

| Bound | Value |
|---|---|
| command | 1 to 16,000 characters, no NUL |
| timeout | `timeoutMs` 1,000 to 600,000 ms; the effective deadline is the earlier of the job deadline and now + `timeoutMs` |
| output | 128 KiB per stream locally, 3,000-character events, 60 KiB serialised result |
| job | one lease of up to 10 minutes; a native agent job renews its lease while it makes progress, as a bot computer does (D-798). Stop, cancel and the spend limit end it |
| environment | the bot's own `HOME` and XDG folders, `bot-bin` then the person's login `PATH`, and an allow list of locale, terminal, `TMPDIR` and user-name variables; nothing else (D-570). Signed-in CLI wrappers in `bot-bin` restore `HOME`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_CACHE_HOME`, `XDG_STATE_HOME`, `XDG_RUNTIME_DIR`, and `DBUS_SESSION_BUS_ADDRESS` from the worker process (`workers/bot-home.ts`) while plain bot shells never receive `XDG_RUNTIME_DIR` or `DBUS_SESSION_BUS_ADDRESS` |

A bot's shell and native jobs use the allow list above. Connector jobs, configured commands and probes run as the person, and their environment is scrubbed instead: exact and case-insensitive on these prefixes: `OPENAI_`, `ANTHROPIC_`, `CLAUDE_`, `CLAUDECODE`, `CODEX_`, `GEMINI_`, `GOOGLE_`, `GCLOUD_`, `AWS_`, `AZURE_`, `BEDROCK_`, `VERTEX_`, `BOTROOM_`, `E2B_`, `INFISICAL_`, `AGENT_VAULT_`, `TAILSCALE_`, `TS_AUTHKEY`, `OP_SERVICE_ACCOUNT_TOKEN`, `OP_SESSION_`, `NODE_OPTIONS`, `NODE_PATH`, `SSH_AUTH_SOCK`, `SSH_AGENT_PID`, and any name ending in `_TOKEN`, `_SECRET`, `_PASSWORD` or `_API_KEY`. A child that can see `OPENAI_` or `BOTROOM_` values can spend or impersonate without a job (D-288). The person's profile can still set its own.

Stop is a bounded escalation, never a promise (D-295). The worker tries the engine's own interrupt where the engine has one, then signals the process group with `SIGINT`, `SIGTERM` after 500 ms and `SIGKILL` after a second, and kills remaining group members when the tracked leader exits. A child that deliberately creates its own session escapes this boundary, and the card and docs say so. A job carries an absolute millisecond deadline the worker enforces with no socket, so a lost coordinator cannot extend work.

## Native engines run on the person's own subscription

Codex and Claude Code are the only two engines. Each is signed in interactively through the official CLI on the worker account, and the engine's own credential store stays the only copy. An API key is treated as a compromise, not a fallback: an injected key fails the job rather than quietly billing (D-285).

**Codex** uses `codex app-server` over stdio with the OpenAI provider and a forced ChatGPT login. The handshake is `initialize`, `initialized`, `account/read`, `model/list`, then `thread/start` or `thread/resume`, then `turn/start`, waiting for `turn/completed` or process exit. Only a ChatGPT account on a recognised paid plan advertises `auth:codex`; API-key and third-party logins fail closed, and a requested model that the login does not have fails the job.

**Claude** requires version 2.1.259 or newer and `auth status` reporting a `claude.ai` subscription on a recognised plan. It runs with `-p --output-format stream-json --verbose --include-partial-messages`, an explicit `--session-id <uuid>` or `--resume <exact-id>`, `--setting-sources ''` and `--strict-mcp-config`, plus `--input-format stream-json --permission-prompt-tool stdio` when approvals are on. The prompt goes through stdin and never argv, so a leading `-` is never read as a flag. `apiKeySource !== 'none'` is an error.

Both adapters fail closed on an unknown protocol shape.

### Current sandbox and approval modes

| Engine | Target mode | Notes |
|---|---|---|
| Codex | `workspace-write` for writing jobs or `read-only` otherwise, with `on-request` and network off (D-519). Renewal changes duration, not the sandbox (D-798). | the old `untrusted` approval policy is not relied on; a request is forwarded when approvals are on and denied when they are off |
| Claude, approvals off | `dontAsk`, permission prompts disabled | |
| Claude, approvals on | `manual` with host permission prompts forwarded over stdio | sandbox on where the installed version offers it |
| Claude, Full or Ask with general execution | prompts forwarded, no workspace-root restriction | |

This is D-385. The `untrusted` approval policy is reported retired as of August 2026, so it is not the spec; a spike confirms today's mode list before rung 14, which depends on it (spike S36).

### A session is pinned to engine, folder and model

An engine's value is continuity, and continuity with the wrong session is worse than none (D-286). The worker stores `{id, engine, cwd, model}` for each native session and refuses a session whose engine, real folder or requested model differs, with "Native session affinity mismatch". Unknown session ids are refused the same way.

The coordinator pins only successful outcomes and inherits the model on a follow-up that omits it. A model change opens a new native context. Native session files never move to the coordinator.

**Start a clean session…** in the bot panel's Computer tab, with the engine and workspace chosen and **Start clean** to confirm, is the explicit reset. It warns that carried native context is lost and says that Botroom and native history remain intact. It is the only way past a retained affinity after a revoke.

A readiness probe is not proof that every request will succeed. An expired login, a plan restriction, a rate limit, an unavailable model or an unsupported installed protocol version fails the job and never triggers API billing.

### An engine child gets the PATH and its own sign-in, not the credentials

The child inherits the account's `PATH`, the bot's own `HOME` (D-570) and none of the account's provider credentials; the scrub list above applies here too. Claude additionally disables user, project and local settings and inherited MCP configuration, so a file in the home cannot change how the engine behaves (D-288). Customised hooks and MCP integrations are outside this adapter.

Cheap hardening applies to native jobs regardless: a per-bot `HOME` where the layout allows it, and `~/.ssh`, `~/.aws` and the keychain never inherited (D-384).

## T3 Code threads and coding harness discovery

Paired computers do not force one coding harness. Workers advertise `tool:t3_code` and `t3Code` metadata (`workers/t3-code.ts`, `workers/protocol/coding-harnesses.ts`) when T3 Code is ready, report installed coding CLIs (`claude`, `codex`, `agy`, `opencode`, `cursor`, `pi`, `gemini`, `aider`) under `codingHarnesses.clis`, and surface configured `engines` (`codex`, `claude`) in sanitized inventory (`server/execution/worker-messages.ts`). In `computer_inventory`, `t3Code.projects` and `t3Code.models` are withheld outside private chats (`server/execution/worker-skill-discovery.ts`), and `t3_code` jobs reject vault secret references (`{{secret:...}}`).

Bots in private chats use `t3_thread` (`start`, `send`, `show`, `list`) on computers whose Access is above Off or that grant `tool:t3_code`. Prompts pass over stdin (`-`) instead of shell quoting, calls return the thread ID and link without holding the worker slot, and `server/tools/t3-code.ts` polls idle workers in the background via `t3_thread_watches` to report completion, input requests, or failure. When any paired computer reports a coding harness, the bundled `coding-delegation` skill (`server/skills/native-pack.ts`) becomes discoverable so bots check saved preferences, inspect `computer_inventory`, use a saved or sole ready harness, or ask once via `ask_user` and save the default with `remember_constraint`. See [workers](../workers.md#t3-code-threads-and-coding-harness-discovery).

## Approval forwarding

A native agent's own prompt is the only place where the exact command and diff exist, so it is forwarded as its own request, never summarised into a permission (D-287, D-344).

Two-sided opt-in: the worker config sets `approvals: true` and the owner's enrollment grants `approval:native` for named bots, plus the normal engine, workspace, auth and bot grants. An older worker does not advertise the capability, so a mixed-version fleet stays deny-by-default. Full-access native work forwards approvals through general execution itself and needs neither.

What the gate enforces, in order:

- Only two Codex methods are forwarded, `item/commandExecution/requestApproval` and `item/fileChange/requestApproval`. Claude forwards only `can_use_tool` requests with an exact tool name, id and input. Every other interactive method receives a decline or an RPC error and the turn is rejected.
- The owner sees a JSON copy. Mutating what is displayed cannot change what runs.
- Each request needs a valid `nativeRequestId` and `sessionId`, a non-reused id, and an exact serialised size of at most 16 KiB. Oversized requests are refused, never truncated.
- A Codex command approval must match the active thread id, turn id and a previously seen `item/started`, an exact command string and an absolute `cwd`, with no network approval context, no non-local environment, no additional permissions and no grant root. A file approval must carry complete per-file diffs; a session-wide write root is refused.
- A pending request carries a `current()` predicate. If the context changed while waiting, the gate rejects and cancels rather than answering a stale prompt.
- Any answer that is not a boolean counts as a rejection. A denial increments the denial count and cancels the whole turn with `approval_denied`, so the model cannot route around it.
- The fingerprint binds `{jobId, generation, workspaceId, deadline, engine, kind, nativeRequestId, sessionId, details}`. The journal row is written before the request is sent, and a decision is accepted only if id, job, generation and fingerprint all match and the deadline has not passed. Finishing a job invalidates its pending approvals.
- Bounds: at most 32 stored requests per job, 128 distinct request ids seen by the adapter as a backstop, 100 pending across the workspace, and a 10-minute lease window renewed while a native agent job makes progress (D-437, D-798).

A worker restart loses the in-memory callback, so the job becomes `needs_review` rather than a prompt that is answered twice.

None of this is vault isolation: a same-user command can still read that account's files and credentials, and the card says so.

## The journal is the record, and an unknown outcome is never a replay

`stateDir/worker.sqlite`, WAL, `synchronous=FULL`. Tables: `jobs(id, generation, status, result, sequence, acked, events_truncated)`, `events(job_id, sequence, message)`, `sessions(id, engine, cwd, model)`, `approvals(id, job_id, generation, fingerprint, request, deadline, decision)` and `retired_jobs(id, generation, originalStatus, resultHash, result)`.

Each guarantee is one transaction (D-294):

1. **Receipt before spawn.** The `running` row is inserted and its receipt sent before validation, probes or any spawn. A duplicate dispatch returns that receipt and never starts a second process.
2. **Generation fencing.** A different generation can never adopt an existing operation; stale cancel and ack messages are ignored.
3. **Cancel before execute.** A cancel arriving before its execute writes a durable `cancelled` tombstone, so the late execute cannot start.
4. **Events.** `BEGIN IMMEDIATE`, bump the sequence, insert, keep at most 128 events for that job, trim globally to 4,096 and set `events_truncated`. A payload over 4 KiB is stored as `{text: first 512 characters, truncated: true}`.
5. **Ack.** Deleting a job's events and setting `acked = 1` happen together, then compaction runs.
6. **Terminal result.** Capped at 60 KiB of serialised JSON, trimming `output` by binary search and dropping listing entries until it fits.
7. **Retention.** Compaction moves all but the newest 256 acknowledged terminal operations into `retired_jobs` with a sha256 of the result and `result = NULL`, in the same transaction that deletes the detail.

On reconnect the worker replays retained receipts and bounded events, then unacknowledged terminal outcomes, and records the coordinator's `ack` durably before discarding an event buffer.

`needs_review` is the honest answer to every unknown outcome. It is produced by a worker restart for every unsettled job, by a revoke, by an authentication or policy close, and by a request for a compacted result that this worker no longer holds. Never attach to a reused PID, never claim orphaned processes stopped, never invent output, and never delete journal rows to force a replay. A `needs_review` outcome means: inspect the native session, the files and the external service, then retry under a new job id.

### Every number in one table

| Data | Limit |
|---|---|
| captured stdout and stderr | 128 KiB each, per stream, locally |
| complete result | 60 KiB serialised JSON |
| file transfer | 32 KiB raw; 44 KiB base64 in; listing 100 entries |
| native JSON line | 256 KiB |
| native prompt | 1 to 65,536 bytes |
| event payload | 4 KiB stored bounded, 3,000-character stream events |
| retained events | 128 per job, 4,096 total |
| WebSocket frame | 65,536 bytes; 60 KiB computer frames, 36 KiB chunks |
| send buffer before a send is dropped and the socket closed | 512 KiB |
| journaled operations | 2,048 rows |
| acknowledged detail kept | newest 256, compacted to a receipt marker |
| job payload | 56 KiB, dependencies at most 8 |
| job deadline | 10 minutes per lease; a native agent job renews while it progresses (D-798) |
| approval payload | 16 KiB exact; 32 per job; 100 pending |
| heartbeat | every 10 seconds; online needs a valid inventory seen within 30 seconds (D-533) |
| worker socket liveness | the coordinator pings every worker socket every 15 seconds and terminates one with no pong or message since the previous ping, so a dead socket ends 15 to 30 seconds after its last answer (`watchWorkerLiveness` in `server/execution/worker-liveness.ts`) |
| coordinator silence, worker side | after the first ping, a worker that hears no ping and no message from the coordinator for 40 seconds terminates the socket and reconnects through the backoff below. 40 s is two missed pings plus 10 s for a stalled coordinator or a slow path. The check is armed by the first ping, so a coordinator from before pings existed never triggers it, and it runs after pending I/O, so a worker that was itself stalled reads waiting pings first (`COORDINATOR_SILENCE_MS` in `workers/agent/connection.ts`) |
| job placement | among eligible workers, a free slot first, then the most free memory, then the lowest CPU load, then the worker id; none qualifies: the job waits with a reason; all full: it queues (D-533) |
| reconnect backoff | 500 ms doubling to 10 s; deduplicated socket errors, unexpected HTTP responses, MagicDNS fallback, permanent close codes (`1008`, `4001`, `4003`, `4401`, `4403`), and reconnect recovery log through `workers/agent/connection.ts` |
| tailnet DNS recovery | for `*.ts.net` coordinators on hosts with a local Tailscale interface, `workers/agent/tailnet-lookup.ts` filters mixed OS DNS results to `100.64.0.0/10` (excluding `100.100.100.100`) or `fd7a:115c:a1e0::/48` (excluding `fd7a:115c:a1e0::53`) and falls back directly to MagicDNS (`100.100.100.100` / `fd7a:115c:a1e0::53`, 1.5 s timeout) while preserving TLS SNI |
| enrollment code | 10 minutes, single use |

The 2,048 guard now bounds the backlog of protected, unacknowledged or uncertain work, not ordinary history. If it is reached, new work fails without spawning ("Worker journal capacity reached; no process started. Inspect unacknowledged or needs-review operations.") and a person inspects. Receipt markers persist indefinitely, so the table bounds detailed payloads, not the file's size forever. SQLite reuses freed pages and nothing forces a live `VACUUM`.

## Ownership is per account, not per workspace

A paired computer is that person's machine with their files and sign-ins in reach, so the account that added it owns it and only that account's work runs there (D-281, D-282).

| Request | Requester |
|---|---|
| a message | the account that sent it |
| a delegated sub-conversation, automatic result or continuation | the account that started the root request |
| a schedule | the account that approved it, or whose message asked for it |
| a wake, watch or doctor pass | the bot's owner |

Enforcement is mechanical:

- A job carries its requester. `computer_inventory` answers with the requester's computers only, so a bot never learns about the others.
- Another account's computers are never candidates, whatever their access, capabilities or grants. They do not appear in waiting reasons, and the "no computer can do this" check counts only the requester's.
- A job pinned to someone else's computer is refused as if that computer did not exist, so an id from another account leaks nothing.
- Bot computers hosted on paired machines are available only to a requester who owns every host involved ([16](16-bot-computers.md)).
- Only the owner can change access, revoke, revoke file grants, edit the tool list, decide that computer's approval cards, or pay for its minutes. The workspace owner keeps auto-review and workspace-wide command rules.
- A card for a computer the person does not own renders with no buttons and the line "Waiting for the account that added this computer to decide."

Storage: `execution_jobs.requester` defaulting to the workspace owner, plus `run_requesters`, `schedule_requesters`, `computer_settings` and `computer_enrollment_settings`. Computers, requests and schedules recorded before ownership existed belong to the workspace owner on migration. The previous release reads the new schema, so a rollback needs no data step, but it ignores ownership: do not roll back while another account's computers are in use ([02](02-data-model.md)).

## The tool list is a grant of its own

Tools and shell access are different authorities, and most people want Google without full shell, so each advertised tool is granted or withheld on that computer's own list, at any access level (D-292).

- One switch per detected or paired tool (`gog`, `ms-todo`, and the rest), owner-only, audited, with Undo in the toast.
- A switch that loses a revision race reloads the list and says what changed, so a second press cannot repeat the conflict.
- Folders and engines stay as paired. Changing them opens instructions to run on that computer, because those choices live in its own config.
- Telling someone to set Access to Full so a connector works is forbidden, and so is removing and re-adding a computer to change its tools.

## Adding a computer: five minutes, one command, one real success

The promise is that someone who has never used Botroom connects a computer in about five minutes, watches each check succeed, and sees a bot use it before leaving the flow (D-298). Today the same result costs expert work: a code through the API, installing Node, hand-writing a config, a user service with lingering, a container runtime with sudo, a user session bus, building an image. None of that is the product.

### What the eye lands on: one question

```
┌ Add a computer ──────────────────────────────────────────────┐
│  What should this computer do?           (choose one or both)│
│                                                               │
│  [✓] Let bots work on my things here                          │
│      Folders you choose, the tools you've installed, and      │
│      your Claude Code or Codex. You approve what they do.     │
│                                                               │
│  [ ] Give bots their own computers here                       │
│      Each bot gets a sealed computer with its own browser.    │
│      It can't see your files. Best on a machine that's        │
│      usually on and idle.                                     │
│                                                    [Continue] │
└───────────────────────────────────────────────────────────────┘
```

The two purposes are the only decision on the first screen, and the illustrations are faces rather than diagrams: one bot's face visiting a laptop, and small faces each with their own little screen. That is how the difference between "my things" and "their own computers" is made visible without a word of jargon. Below the first choice, one quiet row sets Access with the three levels and their help lines, because access is the grant and folders become optional when it is set.

No main copy says "worker", "host", "Podman", "enrollment" or any capability name. **Show technical details** reveals them for the person who wants them.

### The steps

1. **Purpose**, above.
2. **Which bots.** "All bots" is the default; a face grid is the alternative. Work on my things defaults to asking on each bot's first use.
3. **One command.** Tabs for macOS and Linux; the browser guesses, but the computer being added may not be the one being browsed. The command carries a one-use code, a live 10-minute countdown and **Get a new code**:

   ```
   curl -fsSL https://<your Botroom>/install/computer.sh | sh -s -- K7Q4-9MZD
   ```

   A **Copy** button, **What does this do?** expanding four plain lines (installs the helper for your user, runs it in the background, checks this computer, connects), and **Read the script**, which opens it from your own Botroom.
4. **The terminal does the asking** (D-299). The browser is on one machine and the computer may be another, so the terminal is the only place that knows the facts: the computer's name, defaulted to the hostname and editable; for "my things", which folders bots may use (none by default, arrow-key picking) and which installed tools to offer (detected, unticked except safe ones such as `git`); for "their own computers", what a missing container runtime will install and the computer's password at the terminal's own sudo prompt. Botroom never sees that password.
5. **Live progress in the app.** The dialog becomes a checklist that updates as the installer reports in, with a 96 px face beside it going `waiting`, then `working`, then the `done` hop:

   ```
   ✓ Code accepted
   ✓ Botroom helper installed
   ✓ Runs in the background, and after restarts
   ● Checking this computer
       ✓ Container runtime
       ✓ Limits are enforced (each bot computer: 1 CPU, 2 GB)
       … Preparing the bot computer (about 2 minutes)
   ○ Connected
   ```

   A failed check names what is wrong and the exact fix with a Copy button and **Check again**: "Bot computers can't be limited yet. Run: `systemctl --user start dbus.socket`". The checks are real, not assumed: "Limits are enforced" starts a test container and reads its limits back, and a computer that cannot enforce limits never hosts bot computers, finishing as "work on my things" only (D-300). Re-running the same command resumes from the failed step, and a code reused after success says "This code was already used. Get a new one."
6. **Ready, then try it.** A summary card: "BuildHost is ready", its jobs, which bots, capacity ("Can run 3 bot computers at once", computed from CPU and memory), and **Try it**, which opens a conversation with a chosen bot and sends one starter request. For their own computers: "Open your computer and show me example.com", answered with a screenshot. For my things: "List what's in {first chosen folder}."

The flow ends only when the person has seen the computer work. A flow that ends when the installer exits has delivered a configuration, not a capability.

### Afterwards, Settings → Computers

One row per computer the signed-in account added, never another account's:

- a status dot with words (Online, Asleep, Offline, Revoked), the platform, active jobs, the ready capabilities in plain words, and the allowed bots as a face stack;
- for a host, "2 of 3 bot computers running";
- a ⋯ menu with Change which bots, Change folders and tools (instructions to run there), Pause, and Remove, which asks once, revokes immediately and shows the one-line uninstall command;
- Access and Tools as described above, with the owner check on every change.

The eye should land on the status dot and its word. Capability strings, tokens and the raw inventory recede behind one disclosure. A problem is a row status, not a banner: "Needs attention: limits not enforced" opens the same check-and-fix view as setup.

### What the backend needs

- `GET /install/computer.sh`, served by the runner, readable, downloading the helper release from the same runner and verifying its SHA-256 against the runner's release manifest. No third-party download path for Botroom code.
- An installer for macOS and Linux: a user-level service (LaunchAgent, or `systemctl --user` with lingering), a distro package step for the container runtime with a terminal sudo prompt, the user session bus started, the bot computer image built or pulled, idempotent, resumable, posting each step's result to the enrollment session.
- `GET /api/workers/enrollment/:id` returning the step list and results, so the dialog can show progress before the computer is fully connected, moving to the event stream with rung 2d ([23](23-application-contract.md)).
- Host readiness in the inventory (runtime, limits verified, image ready, capacity), so Settings shows the true state rather than the configured one.
- The existing revoke, plus the uninstall command the helper ships with.

Acceptance: on a fresh Linux VM and a fresh Mac user account, a person following only the dialog connects a computer, sees each check pass and gets a bot's screenshot back from **Try it**, opening no docs; killing the installer and re-running finishes it; a machine that cannot enforce limits finishes as "my things" only and shows the exact fix; no step asks for a password in the browser; no personal name or folder appears unless the person typed it.

### The empty and waiting states

A person with no computers sees an empty list that says what a computer adds and offers Add a computer, never a dead end with a docs link. The bot panel's Computer tab says "{bot} isn't using a computer" with a quiet link to Settings → Computers. While a code waits, the row says "Waiting for the computer · code expires in 4:12" with a live countdown; when it expires it says so and offers a new code rather than a broken command. A computer that is off shows the same row dimmed with the word Offline, and nothing in the conversation blames the bot for it.

## Portable setup: nothing seeded, every scope separate

Setup is owner-configurable and portable (D-301, D-110). No seeded personal hostnames, machine names, tailnet names, usernames, home directories or SSH aliases appear anywhere; examples use placeholders. BK's own machines are data, and existing enrolled machines are never renamed, revoked or re-enrolled during a migration.

| Scope owns | Never implies |
|---|---|
| deployment: the effective HTTPS origin, loopback listener, proxy, connection mode, bootstrap method | permission to publish a service from a browser toggle |
| workspace: bots, logical workspace ids, capabilities, grants, the connection preference | isolation between the current household accounts, except computers |
| account: its own computers, sign-in, passkeys, sessions, notifications, selected workspace | authority over another account's computers |
| worker: its name, roots, executables, native subscriptions, journal | that the coordinator may discover whole disks |

Logical workspace ids are labels, not discovered local paths. Roots, native credentials and executable paths stay on the worker, and placement never routes by a personal machine name (D-305).

The connection preference grants nothing: saving it changes no listener, proxy, DNS rule, firewall, certificate, SSH policy, passkey relying party or session. An origin change is a separate administrator migration because passkeys and cookies are bound to it; computers keep their own worker origin, so a travelling computer does not follow the browser's address (D-111). Settings shows Server origin, "Also opens at" per extra address, and "Computers connect to" when it differs.

Household accounts share one workspace and one set of bots. That is a two-account limit, not tenancy: unrelated users need separate deployments until per-workspace isolation exists ([21](21-accounts-and-privacy.md)).

## The Mac is the honest case: no OS-level egress sandbox on the owner's shell

A Mac that hosts bot computers still has a person typing into it, and the owner's own shell on their own machine cannot be wrapped by a claim Botroom cannot prove (D-384). So:

- Full-access shell on a Mac has no OS-level egress sandbox. The card says so honestly in the person's own words: "This computer has no hard egress boundary. Your approval is the boundary." Full access still runs plain local commands and declared-use vault direct reads under auto-review without asking on every command, and asks on risky or untrusted network commands (D-784, D-914).
- A per-job sandbox profile is a spike, not a feature. If `sandbox-exec` passes its test, each job runs under a per-job profile with a runtime self-test on every worker start, and only then does the copy change.

- The real boundary on a Mac is opt-in and different in kind: a bot computer hosted on the Mac, in a microVM on Apple silicon ([16](16-bot-computers.md)). It is not a wrapper around the owner's shell.
- Cheap hardening applies either way: a per-bot `HOME` for native jobs where the layout allows it, and `~/.ssh`, `~/.aws` and the keychain not inherited.
- Placement is not a trust claim. The preferred bot-computer host is Workbox since 2026-11-10 (D-305, D-438), and a Mac is used when it has room because of capacity, never because it is more contained ([16](16-bot-computers.md)).

The same honesty applies to the whole level: a boundary statement that overstates itself is worse than a stated limit, because the person then approves on a false belief (D-335, [18](18-trust-and-egress.md)).

## What a bot says when it cannot act

Every failed job, delivery and run carries a typed reason from the fixed list (D-392), and the person-facing sentence is built from it, never from a program name:

| Situation | What the person reads |
|---|---|
| no computer can satisfy the job | "Waiting for a computer" plus the missing prerequisite in plain words |
| the computer's config has not opted in | "Its own setup hasn't turned this on yet, so nothing runs until it does." |
| the computer's access is Off | "Bots only use the folders and tools you chose for this computer." |
| another account's computer holds the card | "Waiting for the account that added this computer to decide." |
| a binary exists but Botroom has not enabled it | "installed, not enabled in Botroom", then the settings action |
| a CLI is installed but not signed in | it names the sign-in and never says the software is missing |
| the run needs inspection | **Needs review**, the typed reason, and a link to what to check |
| the worker or proxy is unreachable | the buttons hold with "Reconnecting…" and a visible line |

The doctor reads these same reasons rather than guessing ([27](27-doctor-observability-and-evals.md)).

## What was rejected, and why

- An inbound listener on the worker, a token in a URL, or re-enrolling a machine that already holds credentials: an outbound socket needs no open port, and a stored credential is bound to one coordinator (D-302).
- Enrolling the coordinator or the vault host as an unrestricted worker: a configuration a remote side can widen is not a boundary (D-289).
- Treating an installed binary as a grant, or a successful `--version` as authentication (D-291).
- Calling full access a sandbox, or a shell-level guard that refuses individual programs: both overstate what a same-account command is (D-284).
- API billing as a fallback when a subscription is unavailable: it silently moves the bill (D-285).
- Blanket permission-bypass flags, or defaulting to allow when an answer is malformed: a denial must end the turn (D-287, D-330).
- Claude `--bare` or a directory-global `--continue`, or picking the newest session in a folder: continuity with the wrong session is worse than none (D-286).
- Deleting journal rows, or forgetting and recreating after an unresolved operation: the marker is the replay fence (D-294).
- Telling anyone to set Access to Full so a connector works, or removing a computer to change its tools (D-292).
- Sharing one computer between bots or accounts (D-281, D-303).

## Open

The product questions are decided (D-480). The spikes are still open, and both gate rung 14 in [30](30-roadmap.md).

- S36 (answered for Codex 0.167.0 on 2026-11-11, D-519): Botroom sends `on-request` with `workspace-write`/`read-only` and `networkAccess: false`; Claude's sandbox check stays for rung 14.
- (spike S20: whether the per-job profile survives its self-test) If it fails, the Mac keeps its honest no-hard-egress-boundary copy while Full access continues running plain local commands and declared-use vault direct reads under auto-review (D-384, D-784, D-914).
- Q110: a worker's token does not rotate. It lives until it is revoked, and the fix for a doubtful token is revoke and re-enrol.
- Q111: there is no product number for computers per account. The cap is counted in host slots, and the only guard today is the 200-capability inventory bound per worker.
