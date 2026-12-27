# Connect a trusted-host worker

This guide is for paired workers. For the public access mode on an isolated bot computer and the optional public research helper, see [bot-computer access](computers.md#bots-control-their-own-computers).

Run installed commands and native agent CLIs on an explicitly enrolled Mac or Linux account. You need Node.js 24+, the project's installed `ws` dependency, an available coordinator, and owner-approved directories. Do not enroll the coordinator or vault host as an unrestricted worker.

This worker uses the `trusted-host` profile. A configured CLI receives real authority under its host account. Fixed executable names and argument limits are not semantic action filtering: a shell, interpreter, or powerful CLI can read same-user files and credentials or make external changes. Workspace checks constrain the initial working directory, not every file a command can access. The coordinator redacts the requesting account's [vault secrets](safety.md#credentials-and-the-vault) from job events and results, and holds back the output of a command that uses one until it finishes. Any other credential a command prints is not redacted.

## Codex progress can renew execution within an existing mandate

Protocol version 1 adds an optional `native-lease:codex-v1` inventory capability. Only new Codex jobs with a finite approved goal mandate receive `nativeLease`. The witness carries `jobId`, `generation`, `cursor`, `revision`, `authorityExpiresAt` and `runtimeLeaseExpiresAt`. The model cannot supply these fields.

The native adapter emits `native_progress` only after a matching started item completes successfully in the active session and turn. Command, file-change and MCP tool completions qualify. The worker journal retains the engine cursor separately from display events. A duplicate completion, text delta or heartbeat does not renew the job.

The coordinator rechecks the original mandate, scope, Stop, spend, account, worker grants and policy. It persists a new cursor and `lease_grant` before sending the grant. The worker accepts only the next exact revision for its active generation and a locally recorded cursor. It persists the witness and updates its process and worker timers before sending `lease_ack`. The coordinator extends its runtime deadline only after that exact ACK. Every extension stops at the original authority expiry.

The authority proof includes the canonical private-context token and its append-only sharing audit revision. A share/unshare cycle invalidates the captured proof even when the current owner and audience return to their original values.

The lease owner uses the server-captured request root in `job.workItem`, never a latest-chat timestamp lookup. It requires an existing approved work origin whose root, canonical context and Stop epoch still match. A missing root or origin keeps the fixed deadline. A job submitted after an old goal's context changes cannot capture a fresh renewable ceiling from that goal.

A duplicate grant adds no time. A replayed progress cursor can resend only its existing pending grant. Cancellation, expired leases and late ACKs cannot restart work. A worker restart retains the witness but marks an unsettled process `needs_review`. It never reruns the effect. Native approvals retain their original authority deadline and review terms.

Claude, old workers, old jobs and requests without a provable independent mandate keep the fixed deadline. A missing expiry never means unlimited authority. This change adds no credential, network, proxy or policy exception.

## Configure and enroll

[Coordinator policy checks](action-policy.md) apply without changing worker protocol version 1 or physical configuration. Saved policy cannot create capabilities/logins. Explicit file Ask/Deny blocks opaque commands/native operations for the affected lineage, even in another workspace, because trusted-host executors cannot enforce those predicates. Existing native grants do not create redundant launch approvals. Old coordinator source ignores these new restrictions; settle work before rollback and do not rely on U2 rules under old source.

An exact owner-reviewed additional typed file grant can authorize a bot for one advertised worker/workspace/read-write-list operation without changing the worker's legacy host grants. It is stored as a complete tuple, checked for every delegation principal and rechecked at dispatch; no cross-workspace capability union or native access is created. Revoke it from Safety/Permissions to fence future work and request cancellation of dispatched effects. Configure only intended nonsensitive roots: typed file access is not a vault or secret-classification boundary. Older coordinator source also ignores these additional grants and cloud limits; preserve all tables and settle work before rollback.

Create a JSON file outside your agent-editable workspace. Replace the example absolute paths with your own installed binaries and approved directory:

```json
{
  "coordinatorUrl": "http://127.0.0.1:4310",
  "name": "Local worker",
  "stateDir": "/Users/you/.local/state/botroom-worker",
  "workspaces": {
    "scratch": "/Users/you/code/botroom-scratch"
  },
  "commands": {
    "node-version": {
      "binary": "/opt/homebrew/bin/node",
      "args": ["--version"]
    }
  },
  "fileAccess": [],
  "engines": {},
  "approvals": false,
  "generalExecution": false
}
```

Create an enrollment code as the coordinator owner. Review its bot grants and capability allowlist before using it. Then run, from the `botroom` directory:

```sh
node workers/agent.mjs --config /absolute/path/worker.json --enroll <one-use-code>
```

The worker sends `POST /api/worker/enroll` and stores its separate worker credential in `stateDir/credentials.json` with mode `0600`; the state directory has mode `0700`. It connects outbound to `/api/worker/connect?workerId=<id>` with a Bearer header, never a token in the URL. It does not open a shell listener. Non-loopback coordinators require HTTPS and normal certificate validation. Use a private tailnet address with a valid certificate, not a public remote shell.

For `*.ts.net` coordinators on a host with a local Tailscale interface, `workers/agent/tailnet-lookup.ts` keeps TLS SNI on the `.ts.net` hostname, strips public addresses from mixed OS DNS results, and falls back directly to Tailscale MagicDNS (`100.100.100.100` and `fd7a:115c:a1e0::53`, 1.5 s timeout) when OS DNS fails or returns only non-tailnet addresses (such as public Tailscale Funnel ingress IPs). Hosts without a local Tailscale interface keep ordinary OS DNS resolution.

After the first enrollment, restart without the one-use code:

```sh
node workers/agent.mjs --config /absolute/path/worker.json
```

Check the coordinator's Computers view for `workspace:scratch`, `tool:node-version`, and `profile:trusted-host`. Submit the configured command name `node-version`, arguments `[]`, and workspace ID `scratch` for a no-account smoke test. Stop the worker with Ctrl-C; active work is cancelled before it exits.

## Add commands and auth probes

Only names under `commands` can run. Each has an absolute `binary` path and optional fixed `args` prefix. The coordinator supplies string arguments appended after that prefix; the worker never uses an implicit shell. Combined arguments are limited to 128 strings, 8 KiB each, and 32 KiB total. These are size limits, not flag restrictions.

Add an owner-tested, non-interactive auth-status command only when you need `auth:<name>` placement. For example, an installed GitHub CLI can use:

```json
{
  "gh": {
    "binary": "/opt/homebrew/bin/gh",
    "authProbe": {
      "binary": "/opt/homebrew/bin/gh",
      "args": ["auth", "status"]
    }
  }
}
```

Put that entry inside `commands`. An auth probe succeeds only on exit code zero, within five seconds, without output truncation. Optional `includes` requires a matching substring in stdout. Probe output is never returned in inventory. You must verify that the chosen probe really means authenticated and has no login or mutation side effects; exit zero from `--version` is not authentication.

Probes share a 30-second cache, including concurrent requests and failed results. Inventory advertises `tool:<name>` when its binary is executable, and `auth:<name>` only after a configured successful probe. Heartbeats run every ten seconds; inventory also includes workspace IDs, platform, memory, normalized CPU load, and the occupied execution slot. A deleted or replaced workspace becomes ineligible.

The worker resolves configured workspace roots with `realpath` and rechecks them at dispatch. An optional protocol `job.cwd` must be a relative directory whose real path remains inside its root; traversal and outward symlinks are rejected. This is not a filesystem sandbox. Prepare separate workspaces for concurrent edits on different workers.

## Connector CLIs

`workers/protocol/connector-clis.ts` defines the CLI catalogs. `connector-registry.ts` keeps their public exports and the command builders.

The worker looks for registered connector CLIs (`gog`, `gws`, and `mxr`) on the PATH its login shell sees, with no config entry. When it finds one it advertises `tool:gog` and the Google accounts the CLI is signed in to (`gog auth list --json`; emails only, never scopes or tokens). Bots can use it once its owner switches `gog` on under **Tools on this computer** on that computer's card in Settings › Computers, or when its Access is above Off. Settings › Tools › **On your computers** shows each computer's tools and how many are on. Only fixed commands run, and the worker builds their argv from `workers/protocol/connector-registry.ts`: reads (`drive_search`, `calendar_read`, `sheet_read`) under `--readonly`, and one create-only write, `sheet_create`, that drops `--readonly` but stays pinned to `--enable-commands-exact=sheets.create`. Every other Google change goes through App connections (D-861). `sheet_create` runs a short fixed sequence in one job with no card (D-678): `sheets create`, `drive permissions` (read back; anything but the owner, or an unreadable answer, ends in `drive delete --permanent`), then `sheets update` (the rows, RAW), `sheets freeze --rows=1` and one `sheets format` for each highlighted row, each pinned to its own command. The Library's "Delete everything this request made" runs `drive delete` (to the trash) for each item through the same lane. Each night the doctor's sweep also runs one read for each Google service of each signed-in account (`server/connectors/connector-checks.ts`), as jobs in a reserved system lane that no chat lists. Sheets go through `gog` only. Probes are cached for 30 seconds, so a new install or sign-in shows up within a minute without a restart.

For mail, `mxr accounts --format json` reports enabled account addresses for indexed search. The worker advertises `tool:mxr` when it finds the binary. A bot still needs the computer owner's tool or access grant. `mail_search` passes the exact address to a fixed lexical search and reports unknown freshness. It never substitutes a hosted search. Workers installed before this registry change need an update before they can report these accounts. See [mail source selection](managed-connectors/ADAPTERS.md#keep-source-choice-inside-botroom).

A worker on a Mac also advertises `tool:browser_tabs` (`/usr/bin/osascript` must exist). The tool reads the open tabs of Chrome and Safari for the sites a bot names, so a bot can work from "the pages I have open" without a shell command (D-665, D-687, D-697). The worker runs one fixed script per browser, built from a constant table in `workers/protocol/browser-tabs.ts`, so nothing the model wrote is in a script. It applies the host filter on the Mac, and only matching tabs (at most 50, 36 KB) go back to the coordinator. It never reads a page and never runs script in a tab. A browser that is closed gives no tabs. The first read makes macOS ask whether the worker may control that browser; until the person allows it (System Settings › Privacy & Security › Automation) the result says so. The owner switches `browser_tabs` on under **Tools on this computer**, or the computer's Access is above Off. Other Chromium browsers are not read yet.

Updated workers also advertise `protocol:browser_tabs:chrome_metadata_v1`. This marker proves protocol support, not permission. The coordinator still checks existing computer access, account and bot grants. For a [recognized direct owner request](blueprint/14-tools-and-connectors.md#browser-tabs), `hosts: []` selects this mode and returns only normal Chrome tab titles and hosts. Safari is excluded because its private-window state is not verified. On macOS, the Chrome AppleScript checks window mode before reading tabs. On Linux and Windows, set `BOTROOM_BROWSER_CDP_URL` to a loopback Chrome DevTools endpoint (for example `http://127.0.0.1:9222`) to read tabs over CDP. Missing or unreadable modes are excluded. Metadata never becomes given page addresses. Without a supported eligible worker, the coordinator reports `unsupported_mode` and sends no job. Existing workers retain filtered reads until upgraded.

## T3 Code threads and coding harness discovery

When `t3` is on the login-shell PATH and its local T3 Code service is ready on that computer, the worker advertises `tool:t3_code` and reports `t3Code` readiness in its inventory (`workers/t3-code.ts`, `workers/protocol/t3-code.ts`, `workers/protocol/coding-harnesses.ts`). In private chats, `t3Code` also includes read-only project titles, workspace paths, and recently used provider/model pairs from `~/.t3/userdata/statev2.sqlite` without reading secrets or runtime tokens.

Workers also report installed coding CLIs (`claude`, `codex`, `opencode`, `cursor`, `pi`, `gemini`, `aider`, plus any extra names listed in `BOTROOM_CODING_CLIS`) under `codingHarnesses.clis` and configured subscription engine readiness under `engines`. When any paired computer reports a coding harness, Botroom exposes the bundled `coding-delegation` skill (`server/skills/native-pack.ts`) so bots discover available harnesses from `computer_inventory`, reuse a saved preference or sole ready harness, or ask once with `ask_user` and save the chosen default with `remember_constraint`.

Bots use the typed `t3_thread` tool (`start`, `send`, `show`, `list`) in private chats on computers whose Access is above Off (or that explicitly grant `tool:t3_code`).

`start` and `send` pass the prompt to `t3 thread` over stdin (`-`) with `--json`, so multi-line prompts never depend on shell quoting. `start` accepts `project` (a repository path or T3 project ID), optional `provider` (for example `codex` or `claude`), `model`, `options` (`id=value`), `worktree` (for example `origin/main`), `branch`, and `title`. The call returns the thread ID and clickable T3 Code link right away instead of holding the worker slot. By default, `server/tools/t3-code.ts` watches the thread in the background through read-only `show` checks when the computer is idle and posts an automatic update back into the chat when the thread finishes, asks for input, or fails. Stopping a chat cancels its active watches.

## Installed is not enabled

Every heartbeat also probes a fixed set of CLIs (`mxr`, `gh`, `gcloud`, `gog`, `gws`, `ms-todo`, `t3`, plus any extra names in `BOTROOM_INSTALLED_CLIS`) with `command -v` on the login-shell PATH. When one is found, the inventory includes its name in `installed`, for example `installed: ["gh"]`. That probe reports presence only and grants no authority. Optional mail and tool adapters (such as `mxr`, `gog`, `gws`, `ms-todo`, and `t3`) activate only when installed and allowed; `BOTROOM_AUTH_COMMANDS` lets an operator register additional auth-required CLI names. Neither probe adds `auth:<name>`.

Keep the three states separate:

- `installed` means the binary exists.
- `tool:<name>` means Botroom has typed operations for it and the owner has allowed them.
- `auth:<name>` means a sign-in probe succeeded.

A bot can then say "installed, not enabled in Botroom" and name the settings action without claiming the software is missing. The probe is cached for 30 seconds and never carries a job, account, secret or output.

## Local skill discovery grants no execution or file access

The worker can report installed skill names and descriptions through `computer_inventory.skillDiscovery`. This is metadata discovery, not skill installation or approval.

In the worker-owned configuration, `skillRoots` accepts up to eight absolute directories. Each directory contains skill folders with a `SKILL.md` file. The default is `[]`, which reads no skill roots. The explicit value `"conventional"` selects `~/.agents/skills`, `~/.claude/skills`, and `~/.codex/skills` in the worker account. This code change does not update or restart existing workers.

Choose roots that contain guidance you intend to disclose. Names, descriptions and canonical paths are private metadata. A configured root can resolve through a symlink, but the scan excludes symlinked skill folders and files. For a directory of linked skills, configure their intended common source root instead. The worker does not crawl subdirectories.

Each scan examines at most 256 directory entries per root and 80 skills in total. It reads at most 8,192 bytes per candidate file. Returned skill metadata fits within 24,576 bytes, leaving space for the ordinary heartbeat. These limits bound disk reads and protocol payloads. An incomplete scan reports `partial: true`. It must not support a claim that no other skills exist.

The scan reuses the existing lenient name/description projection from the server's skill importer. It accepts plain or quoted values and indented descriptions. It does not interpret YAML aliases, tags or arbitrary metadata. Unsupported or malformed summaries are omitted. The coordinator retains its YAML library for imports. The installed worker still needs only `ws`, not coordinator dependencies.

Each entry records `source: worker-local`, `ownership: local-installation`, a canonical root and path, and a digest of the projected summary. Its identity binds that root, path and digest. This digest is not a hash or approval of the skill body. Bodies, support files, hooks, plugins and MCP configuration are not advertised. Recognizable credential patterns in summaries are excluded, but this is not a complete secret detector.

The existing 30-second inventory cache applies. The bot receives metadata only for an online computer in the requesting account. The canonical chat audience must contain exactly that account, which must also own the chat. Groups remain excluded even with one participant. Every delegation principal must hold host access. A requester can use their own eligible worker in their private chat with a shared bot. Bot ownership is not required. Access must be Full or Ask. File-only grants do not expose local skill metadata. The computer must also offer an existing general-execution or approved authenticated native-agent route. Discovery itself creates no job or approval card. Returned metadata marks the run `untrusted/private`, without promoting URLs to given addresses. An absent private-audience callback withholds metadata without marking a read.

`not_reported` means the worker did not report supported metadata. `unconfigured` means no roots are configured. `stale` means the scan is over two minutes old or its clock is too far ahead. `not_available` withholds metadata when the audience or route is ineligible. None of these results proves that no skills are installed. Empty or unsupported probes do not mark a private read.

For relevant guidance, use the returned existing `computer_run` or `native_agent` route under ordinary policy. The metadata does not authorize reading its path. Raw text remains untrusted/private task data. It never enters the bundled or owner-approved registry, replaces another skill, or enters the primary system prompt. D-807 still permits an inspected script only as an ordinary authorized job on the bot's own computer. Skill text cannot authorize execution on the coordinator or a person's computer. Hooks, plugins and MCP servers remain unloaded.

## Grant bounded file transfer

File jobs are disabled by default. Opt in to the specific operations you need:

```json
{
  "fileAccess": ["read", "write", "list"]
}
```

Only those configured actions advertise `file:read`, `file:write`, or `file:list`. A job cannot add grants. File jobs use the same durable receipt, operation ID, single slot, and absolute deadline as commands. For example, the coordinator can send:

```json
{
  "type": "execute",
  "generation": 1,
  "job": {
    "id": "example-read",
    "kind": "file",
    "action": "read",
    "workspaceId": "scratch",
    "path": "report.txt",
    "deadline": 1793650000000
  }
}
```

Replace the deadline with a future absolute millisecond timestamp. `read` returns `{data,encoding:"base64",name,bytes}` in the terminal result. To write, use `action:"write"` and supply canonical base64 in `job.data`; the destination file may be new, but its parent directory must already exist. A write replaces existing file contents and returns the name, encoding, and byte count. There is no automatic approval: grant `write` only if replacement within the configured workspaces is intended.

Raw reads/writes are limited to 256 KiB, and input base64 strings to 350 KiB. Larger files fail rather than returning partial data. `list` accepts `path:"."` for the workspace root and returns at most 100 `entries` containing `name`, `type`, `bytes`, and `modifiedAt`. A symlink is listed as a symlink with zero file bytes; its target is never listed or read. Large escaped filenames may reduce the count further to keep the result frame bounded.

All file paths must be relative and contain no `..` segments or backslashes. Every path component is checked without following symlinks; even an inward symlink is rejected. Absolute paths, replaced workspace roots, and writes through an escaping parent fail. The worker's own state directory cannot be read, written, or listed through file transfer, even if a broad workspace contains it. Reads/writes require regular files, so pipes and devices cannot become blocking transfer inputs. These checks do not isolate the worker from other processes running under the same trusted host account.

## Enable subscription-native engines

Sign in interactively through the official installed CLIs under the worker's actual account. Do not copy tokens into the configuration or coordinator database. Add either engine to `engines`, using its actual absolute path:

```json
{
  "codex": { "binary": "/opt/homebrew/bin/codex" },
  "claude": { "binary": "/Users/you/.local/bin/claude" }
}
```

Command names cannot collide with enabled engine names because they share `auth:<name>` capability IDs. An executable engine advertises `engine:<name>`; subscription readiness additionally requires a successful native probe:

- Codex runs `app-server` over stdio with OpenAI provider and ChatGPT login overrides, performs `initialize`/`initialized`, reads and refreshes account readiness, and discovers models. Only ChatGPT subscription accounts with a recognized paid plan advertise `auth:codex`; API-key and third-party account modes fail closed. Each execution revalidates auth and requested model availability before starting or resuming its thread.
- Claude checks `--version` (minimum `2.1.259`) and `auth status`; only logged-in `claude.ai` subscription accounts with recognized plans advertise `auth:claude`. Execution uses `-p --output-format stream-json --verbose --include-partial-messages`, with a fresh explicit UUID or `--resume <exact-id>`. It never uses `--bare` or directory-global `--continue`.

The worker removes inherited model API credentials, provider/billing overrides, coordinator variables, and Node injection variables from child environments. This includes the `OPENAI_`, `ANTHROPIC_`, `CLAUDE_`, `CODEX_`, `GOOGLE_`, `AWS_`, `AZURE_`, and related provider prefixes, the SSH agent (`SSH_AUTH_SOCK`, `SSH_AGENT_PID`) and token-shaped names (`*_TOKEN`, `*_SECRET`, `*_PASSWORD`, `*_API_KEY`, `OP_SESSION_*`).

With **Full access**, shell and native jobs use your home, login path and configuration folders. Any installed CLI can use your saved sign-in, including SSH identities on disk. The worker still filters token variables and the SSH agent. Existing bot profiles stay in `$BOTROOM_BOT_HOME`. To use a dedicated account, select its profile explicitly. Update both the coordinator and the worker to enable this behaviour. Workers with general execution report `protocol:personal_profile_v1` so the coordinator can explain which home to use.

Without Full access, shell and native jobs run in the bot's own home, `<stateDir>/bot-homes/<botId>`, with an allow-listed environment, the person's login `PATH` and `<stateDir>/bot-bin` first on it. That folder holds an `ssh` that reads only the bot's `~/.ssh`, and a wrapper per signed-in CLI (`mxr`, `gh`, `gcloud`, `gog`, `gws`, `ms-todo`, `t3`) that runs it with your own `HOME` and restores `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_CACHE_HOME`, `XDG_STATE_HOME`, `XDG_RUNTIME_DIR`, and `DBUS_SESSION_BUS_ADDRESS` from the worker environment (`workers/bot-home.ts`) so Linux daemons and systemd user units remain reachable while plain bot shells stay isolated without `XDG_RUNTIME_DIR` or `DBUS_SESSION_BUS_ADDRESS`. Claude Code jobs use `<stateDir>/bot-homes-claude/<botId>`, which links in only `~/.claude`, `~/.claude.json` and the login keychain. Connector jobs and configured commands keep your `HOME`. See D-570. Stored host credentials remain accessible to the host account. Outside general execution, Claude disables user/project/local settings sources and inherited MCP configuration to avoid settings-based API-key helpers and provider overrides. Native credential stores remain in use; customized hooks/MCP integrations are not supported by this initial adapter.

With `approvals` unset or `false`, Claude uses `dontAsk` and disables permission prompts. Codex uses the `on-request` approval policy with the network off, in `workspace-write` when the job writes and `read-only` otherwise; supported approval requests deny, and unknown interactive requests receive an RPC error. No blanket permission-bypass flags or API fallback are used.

To opt into owner approval forwarding, set `approvals` to `true` in this worker config and include `approval:native` in the owner's worker enrollment capability allowlist. Both are required, along with normal engine, workspace, auth and bot grants. The worker advertises the capability only when configured. Local command approval with Codex 0.166.0 and exact Write approval with Claude Code 2.1.314 passed installed-agent acceptance. See [native approvals](approvals.md) for supported request types, decisions, expiry, recovery and workspace constraints. Preauthorized native read operations may still run; a denied or unavailable request can prevent a task from finishing.

Native text and item progress stream as normalized events. Terminal results include engine, session ID, bounded output, and exit code. A local session mapping enforces the same engine, real working directory, and explicit model on resume; unknown sessions are rejected. The coordinator pins only successful session outcomes and inherits the explicit model on follow-ups that omit it. A model change requires a new native context. Native session files do not move to the coordinator.

Revoking a worker requests a stop but cannot confirm external effects. Its unfinished jobs become `needs_review`, not permanently occupied cancellation slots. Native affinity is retained rather than silently migrating. To start fresh after inspecting interrupted processes, choose **Start a clean session…** in the bot panel's **Computer** tab, select the native engine and workspace, then choose **Start clean** to confirm the loss of carried native context. Existing Botroom and native history remain intact. Start a new chat instead if you want to keep the old mapping untouched.

Readiness probes are not proof that every model request will succeed. Expired login, plan restrictions, rate limits, unavailable models, or unsupported installed protocol versions fail the job; they do not trigger API billing. Real subscription streaming/resume acceptance remains an opt-in integration gate, not a fixture-test claim.

## Computer ownership

Every computer belongs to the account that added it. In a workspace with more than one signed-in account, each account adds and manages its own computers, and work runs only on the computers of the account whose request started it:

- **Messages:** the account that sent the message. Delegated sub-chats, automatic results and continuations share that request, so they use the same account's computers.
- **Schedules:** the account that approved the schedule, or whose message asked for the reminder.
- **Placement:** another account's computers are never candidates, whatever their access level, capabilities or bot grants. They don't appear in waiting reasons, and the "no computer can do this" check counts only the requester's computers. A job pinned to another account's computer is refused as if the computer didn't exist.
- **Bot computers hosted on paired computers** are available only to the account that owns every host.

**Settings → Computers** lists only your own computers and their audit. Any signed-in account can add a computer there and becomes its owner. Only the owner of a computer can change its access level, revoke it, revoke its file grants, or decide approval cards for actions on it; another account sees those cards without buttons. Auto-review and command rules are workspace-wide and stay with the workspace owner. `computer_inventory` lists only the requester's computers, so a bot never learns about the others.

Computers added before ownership existed belong to the workspace owner, as do requests and schedules recorded before it. Ownership lives in side tables (`computer_settings`, `computer_enrollment_settings`, `run_requesters`, `schedule_requesters`) plus a `requester` column on jobs that defaults to the owner. The previous release still runs against the new schema, so rolling back needs no step. It ignores ownership, though, so don't roll back while another account's computers are in use.

## Let bots run anything: general execution

A computer can give bots the same reach you have in a terminal: any command, as your account, with your home, `PATH`, installed tools and sign-ins, in any folder. No command allow-list is involved. This is what a Grok-style "Execution on this computer: Always allow" means here.

Be clear about what that is. **Full access means a bot can do anything you can do on that computer.** It can read and change your files, use every CLI you are signed in to, and reach the network. Botroom's [auto-review](action-policy.md#auto-review-for-computer-commands) stops the risky kinds of action for your approval, but it reads commands with a conservative table, not a sandbox. It reduces the risk; it cannot remove it. A script run by path, a build step or an installed CLI can do things the table never sees. Only turn it on for a computer and account you would let the bot use unsupervised.

### Two sides must both opt in

| Side | Setting | Default |
| --- | --- | --- |
| The computer | `"generalExecution": true` in its worker config; it then advertises `exec:general` | off |
| Botroom | the computer's **Access** in **Settings → Computers**: Full access, Ask every time or Off (the computer's owner only, audited) | Ask every time for new computers; Off for computers enrolled before this feature |

Neither side alone runs anything. A computer at Full access whose config lacks `generalExecution` shows "Its own setup hasn't turned this on yet" and runs nothing; a computer with `generalExecution` at Off behaves exactly as before. Raising a computer to Full asks for confirmation. Only the account that added a computer can change its level or approve commands on it ([Computer ownership](#computer-ownership)); only the workspace owner can turn auto-review off or change command rules.

| Level | Shell commands (`computer_run`) | Native agents |
| --- | --- | --- |
| Full access | Run through auto-review and your command rules; risky ones wait for you | Claude Code runs without a workspace-root restriction; Codex keeps its own sandbox. Every forwarded action goes through the same review |
| Ask every time | Every command waits for you | Every forwarded action waits for you |
| Off | Not available | Today's behaviour: configured workspace, workspace-write, configured approvals |

Lowering a level takes effect immediately. Turning a computer Off cancels its waiting and running shell commands and fences full-access native work. Moving from Full to Ask every time stops commands that started without review. Revoking a computer cancels shell commands still waiting for it.

### Shell jobs

Bots use the `computer_run` tool with a computer's name. The coordinator queues a `shell` job pinned to that computer:

```json
{ "kind": "shell", "command": "git -C ~/code/app status", "cwd": "~/code", "timeoutMs": 120000, "workspaceId": "~" }
```

The worker runs it as `<login shell> -lc <command>`: the whole command string is one argument, never interpolated into another shell layer. The login shell is the account's shell from the user database (`/bin/sh` if none), so your profile sets `PATH`. `cwd` is an absolute or `~/` folder and defaults to your home. The same environment scrubbing as configured commands removes provider and coordinator variables (`OPENAI_*`, `ANTHROPIC_*`, `BOTROOM_*` and the rest listed above); your profile can still set its own. Output, events, deadline and cancellation match configured commands: 128 KiB per stream, a 60 KiB result, at most ten minutes, and Stop signals the whole process group (SIGINT, then SIGTERM and SIGKILL). A process that deliberately detaches into another session escapes that signal, as with any command.

### Page jobs

`publish_page({ path })` queues a `page` job pinned to one computer. It needs the same two-sided opt-in as a shell job, and the computer's level must be Full: on Ask every time the read is refused, because the review card shows a command and a page read has none.

```json
{ "kind": "page", "path": "site", "workerId": "<computer id>" }
```

The worker resolves `path` in the bot's own home (`${BOTROOM_BOT_HOME:-$HOME}` in shell commands) and refuses `..`, a path outside the home, a symlink, a hidden file, more than 200 page files, more than 25 MiB, and a folder with no top-level `index.html`. It then streams the files to the coordinator as `{ "type": "page_chunk", "jobId", "generation", "index", "data" }` frames of 36 KiB, each awaited, and completes with a manifest of paths, sizes, count and SHA-256. The coordinator completes the job only when the stream matches the manifest. A dropped connection fails the job with a plain reason, and nothing is published.

### Native agents with full access

On a computer at Full or Ask whose config has `generalExecution`, native jobs run in full-access mode. A bot can also omit the folder (`workspaceId: "~"`) to start in your home.

- **Codex** keeps its own sandbox at every level: `workspace-write` for writing jobs or `read-only` otherwise, with `on-request` and the network off (D-439, D-519). A command Codex wants to run outside its sandbox is forwarded to Botroom before it runs. D-798 targets longer jobs without changing this boundary.
- **Claude Code** runs with host permission prompts forwarded (the same stdio protocol as [native approvals](approvals.md)) and no workspace-root restriction.

General execution forwards approvals by itself: `approvals: true` and `approval:native` aren't needed for these jobs. Each forwarded action is mapped to the command it amounts to (a Codex file deletion reads as `rm`, a Claude `Write` as a write to that path) and reviewed like a shell command. Tools the table doesn't know, such as MCP tools, always wait for you.

### Audit

Every decision and run is recorded with the computer, bot, chat, command, decision and exit code, and listed in the **Settings → Safety** audit, under Commands. Access changes are recorded there too.

### Turn it on

1. Add `"generalExecution": true` to the computer's worker config and restart the worker.
2. In **Settings → Computers**, set the computer's **Access** to **Full access** and confirm.
3. Review **Settings → Safety → Auto-review** and add any **Always ask** or **Allow without asking** rules.

## Host bot computers

A worker can host the coordinator's [cloud computers](computers.md#host-computers-on-a-paired-worker) as rootless Podman containers. It is off unless this worker's config opts in:

```json
{
  "computerHost": {
    "enabled": true,
    "image": "localhost/botroom-computer:latest",
    "memory": "2g",
    "cpus": 1,
    "network": "isolated",
    "maxRunning": 2,
    "pauseMode": "auto",
    "homeSizeMb": 10240,
    "egress": { "enabled": false }
  }
}
```

Only `enabled` is required; the others show their defaults. `podman` may name an absolute binary; otherwise the worker looks it up on `PATH`. `network` is `isolated` (pasta with no host loopback access) or `none`. `pauseMode` is `auto` (stop, so idle bot computers free their memory), `pause` (freeze; cgroup v2 only) or `stop`. `homeSizeMb` caps each bot's home volume, checked before every start. Nothing in this block can come from the coordinator: it cannot choose the image, mounts, network or limits, and it can start only the configured image or a snapshot labelled for its own workspace.

`egress` is the per-bot proxy boundary (D-TRUST-013). When `{ "enabled": true }`, each bot computer runs on its own internal Podman network whose only reachable address is a forwarder to an allowlist proxy, so the container has no direct route to the internet. On controlled profiles, the allowlist is the live set of `net.read`/`net.send` capability hosts for that bot, recomputed by the coordinator on every create, resume and action, so revoking a capability narrows the proxy on the next call. If the network or proxy cannot start, the computer does not start: it fails with `egress_unavailable` rather than running unbounded. The optional keys are `image` (the Node 24 base the worker builds the proxy and forwarder image from, pinned by digest, default `docker.io/library/node:24-alpine@sha256:a34ab6d7…`; pull it on the host first, D-603), `externalNetwork` (default `podman`) and `maxHosts` (default and maximum 20). The proxy enforces host and port 443 only; method, recipient and data class stay in the coordinator policy. See [computers](computers.md#the-egress-proxy).

The worker advertises `computer:host` only after both checks pass:

1. The host probe checks rootless Podman, the launch scope, the configured image and, when configured, the egress image (`workers/computer-host/podman.ts`).
2. The containment probe checks the network boundary. Inventory refreshes request a new probe after ten minutes on success or one minute on failure. The worker keeps the previous result while it waits. It logs the first result and changes in status or reason (`workers/agent/inventory.ts`).

A connected worker can therefore stop offering computers. Check its current inventory before relying on an old `guard proven` line. If the probe fails, read the reason in the worker log and check again after the retry.

A host that passes both checks offers `computer:persistent`, `computer:files`, `computer:home-clear`, `computer:person-shell-4`, `computer:person-desktop` and `computer:browse-labels` (D-1285). The configured image's viewer label enables `computer:view` and `computer:view-watch`. In-place takeover needs `computer:contain`, which depends on the containment image label. With `egress.enabled`, the worker also offers `egress:proxy`, `egress:browser-door`, `egress:public-browser` and `egress:public-web`. Any guest process can use the forwarder. The ports do not isolate browser processes.

These capabilities grant no access. Settings → Computers, Settings → Safety and `GET /api/v1/trust/computers` use the inventory to say whether the host’s bot computers can open any public website through the proxy, or reach the internet directly without it. Neither says that hosts must be granted: a bot computer on a proxy host needs no grants (D-763). The coordinator uses a worker for computers only when it both advertises `computer:host` and the owner's enrollment granted it. Bot grants on the enrollment don't apply here; bot access comes from `BOTROOM_CLOUD_BOTS` and policy.

Computer calls use their own message pair, separate from jobs, so a 30-second desktop action never queues behind a ten-minute job:

| Direction | Message |
| --- | --- |
| Coordinator → worker | `{type:"computer", id, op, args, timeoutMs}` |
| Worker → coordinator | `{type:"computer_result", id, ok:true, result}` or `{type:"computer_result", id, ok:false, error, definitive?}` |
| Worker → coordinator | `{type:"computer_chunk", id, index, data}` frames, then `{type:"computer_result", id, ok:true, chunks}` |

A browser step's output is capped at 256 KiB on the host (`BROWSE_OUTPUT_LIMIT` in `workers/computer-host/actions.ts`). It holds the page's text and links and one JPEG of up to 150,000 characters (`MAX_FRAME_CHARS` in `workers/protocol/computer-browse.ts`). The guest drops a larger frame.

`timeoutMs` is relative, so clock skew between machines doesn't matter. Results larger than one 60 KiB frame, such as screenshots and long shell output, are sent as base64 chunks of the result JSON, each awaited before the next so the 64 KiB frame limit and the 512 KiB send buffer are never exceeded. `definitive: true` means the worker made no change, for example because hosting is disabled or capacity is full. The worker replies only on the connection that carried the request.

There is no grant editor for an enrolled worker. To add `computer:host`, enroll a separate worker for computer hosting with its own `stateDir` and an enrollment whose capability allowlist is `computer:host`. The config still needs one workspace; point it at an empty directory and leave `commands`, `engines` and `fileAccess` empty.

## Reconcile interrupted work

The SQLite journal (`stateDir/worker.sqlite`, WAL, synchronous FULL) commits a receipt before spawning a job process and commits its terminal outcome before sending completion. Job IDs identify operations across generations and reconnects. A duplicate returns the existing receipt/outcome, never another process. A cancel arriving before its execute message records a durable cancelled tombstone, so the delayed execute cannot start later. Before the deadline, the coordinator retries cancellation on a ready connection at two-second intervals, including after reconnect. Expired jobs also keep requesting cancellation until settled. A different generation cannot adopt an existing operation, and stale cancellation/ack messages are ignored. Only one job executes at once.

Every job carries an absolute millisecond deadline. The worker enforces it locally even without a socket. Cancellation uses native Codex turn interruption when available, otherwise process-group SIGINT; SIGTERM follows after 500 ms and SIGKILL after one second. Remaining members are killed when their tracked group leader exits. Same-user processes that deliberately detach into a different session are outside this boundary, and already-submitted external effects cannot be undone.

On reconnect, the worker sends retained receipts and bounded events, then unacknowledged terminal outcomes. It records coordinator `ack` durably before discarding a job's event buffer. A worker restart changes all unsettled receipts to `needs_review`; it does not replay them, attach to reused PIDs, or assert that orphaned processes stopped. A worker-process crash also loses its local watchdog: inspect orphaned host processes and external effects before authorizing another operation.

Inspect the coordinator activity/result first. Preserve the worker state directory when investigating ambiguity. A `needs_review` outcome means you must inspect the native session, affected files, and relevant external service before retrying under a new job ID. Do not delete journal rows to force replay.

Retention limits are fixed in this initial implementation:

| Data | Limit |
| --- | --- |
| Captured process stdout and stderr | 128 KiB each locally |
| Complete result, including escaped output | 60 KiB serialized JSON; output truncates to fit |
| File transfer | 256 KiB raw; input base64 at most 350 KiB |
| Native JSON line | 256 KiB |
| Event payload | 4 KiB (oversized payloads become bounded text) |
| Retained events | 128 per job, 4,096 total |
| WebSocket buffered output | 512 KiB before reconnect |
| Journaled operations | 2,048, including acknowledged deduplication records |

Truncated output/results carry a flag; dropped event history sets `eventsTruncated` in completion. The worker automatically compacts detailed results and permission reviews beyond the newest **256 acknowledged** completed/failed/cancelled operations. Compaction runs on startup, acknowledgement and before admitting new work. It never removes running jobs, unacknowledged outcomes, pending permission callbacks or `needs_review` records. Native session references and installed CLI histories are not pruned.

Each compacted operation keeps a small durable ID/generation receipt marker, original terminal status and result hash. Writing that marker and deleting details is one SQLite transaction. Delayed execute messages cannot run the operation again, including after restart or a coordinator restore. If an old coordinator asks for a compacted result, the worker returns `needs_review` with an explanation instead of inventing successful output. The current coordinator already acknowledged and stored the full original result. Pre-execution capacity rejections and cancels are also durable, even when the protected journal is full.

The **2,048 detailed-record guard** now applies to an actual backlog of protected unacknowledged/uncertain work, not ordinary completed history. If that guard is reached, new work fails without spawning; inspect and reconcile the unresolved operations. Do not delete rows, discard worker credentials or empty a journal to force replay. Compact receipt markers intentionally remain indefinitely, so this bounds detailed payload retention, not total database bytes forever. SQLite reuses freed pages; the worker does not force a live `VACUUM`. Only one worker may open a state directory; an invalid or live lock requires owner inspection rather than blind removal.

Authentication/revocation close codes (`1008`, `4001`, `4003`, `4401`, `4403`) and HTTP 401/403 fence active work and stop reconnect attempts. Ordinary network disconnects reconnect with bounded backoff and leave local work subject to its original deadline. `workers/agent/connection.ts` logs deduplicated MagicDNS fallbacks, socket errors, unexpected HTTP responses, permanent close codes, and reconnect recovery so stalled reconnect loops stay visible in service journals without flooding logs. Restart after the owner repairs or replaces the worker authorization.

## Verify without model cost

```sh
node --test test/workers/worker-agent.test.ts test/workers/bot-home.test.ts test/workers/worker-coordinator-liveness.test.ts test/workers/tailnet-lookup.test.ts
```

These four files run from an installed worker release with nothing beyond its own `ws` package. The first launches disposable subprocess CLIs and a loopback coordinator. It checks receipt-before-spawn, duplicate/reordered dispatch, generation fencing, process-tree deadline enforcement, crash ambiguity, file grants/transfer limits/path guards, workspace symlinks, environment sanitation, capped output/events, cached auth probes, Claude structured streaming/resume, Codex handshake/model checks/approval denial/interrupt, and socket-loss replay/ack persistence. The fourth verifies `*.ts.net` tailnet-IP filtering, MagicDNS fallback, and deduplicated reconnect error and recovery logging. None contacts a model, real account, or remote service.

This worker slice does not own an artifact registry, skill discovery or protected credentials. Cloud desktops run here only with `computerHost` opted in. Approval forwarding is opt-in and coordinated with the owner UI; it does not provide host isolation. The coordinator can collect bounded file reads as artifacts. Configured commands can provide other selected local operations, but do not substitute that authority for missing isolation features.
