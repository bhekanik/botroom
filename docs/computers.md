# Integrate the cloud computer manager

Use `server/computers/manager.ts` with the coordinator's `DatabaseSync` connection and a provider adapter. Cloud execution is disabled unless configuration explicitly supplies `enabled: true`, a configured provider and positive `budgetMinutes`. A provider reports itself configured through `configured()`; without that method the manager applies the E2B rule, a nonempty `apiKey`. The worker-hosted provider described below needs no key. Nothing here installs a worker, broker, Tailscale identity, native agent login or guest credential.

The manager is wired in `server/runtime/wire/computers.ts` through `cloud.ts`, owner HTTP routes, the **Cloud computer** section of the bot panel's **Computer** tab, and the inline conversation computer bar (`web/src/chat/BotComputerBar.tsx`, `apple/Packages/BotroomKit/Sources/BotroomFeatures/Computer/ConversationComputerBar.swift`). The paid E2B provider and its restore path remain unverified live. Worker-hosted protected lease recovery passed the [live check](delivery/verification/public-browsing-20261114/result.md). This does not establish A7-A9 or protected-browser login.

## Worker-hosted bot computers (verified 14 November 2026)

New worker-hosted desktops include Node.js and `botroom`. Run `botroom guide` or `botroom commands` offline. The image contains no account login. Live commands need network access and a separately authorized identity. Updating the image leaves running desktops and saved snapshots alone.

Setup installs the CLI without enrolling the host. Choose **Use this Mac** or **Add a computer** in **Settings → Computers** to download the helper and pair a personal machine. To host isolated desktops on the server during a Linux install, choose that option in guided setup or pass `--with-bot-computers` to `install.sh`.

Production runs worker-hosted bot computers, not E2B. Workbox (formerly Workbox), MacBook and LinuxBox are paired hosts (BuildHost left Botroom on 12 November 2026; see [deployment](deployment.md#buildhost-left-botroom)); the coordinator places a new computer by free slots, free memory (`MemAvailable`), load and then configured order, so Workbox — six slots, 30 GiB, first in the allowlist — takes most new computers. A bot computer is a rootless Podman container with the bot desktop image, not a VM. A protected profile keeps the shell and raw typing out of credential work; the typed `browse` action drives the browser already installed in the computer.

Bot deletion forgets the bot's computers and home volumes on every host (a host that is offline keeps the removal queued and gets it on reconnect, with one activity row per host), removes the bot's chats, Pi conversations, uploaded files and private data, retains the append-only `cost_events` history, and removes its knowledge note files before the bot row. The owner route is `POST /api/v1/bots/:botId/delete` with the exact bot name; a Markdown copy is offered first at `GET /api/v1/bots/:botId/export?bot=`. The E2B configuration below remains for the separate cloud provider and is still unverified live; nothing in it is required for the current worker-hosted setup.

## Adding a computer

In Settings → Computers, choose Add a computer, pick the purpose and the bots, and copy the line it shows. Run it in a terminal on the computer you are adding:

```sh
curl -fsSL https://your-botroom/install/computer.sh | sh -s -- <one-use code>
```

You need Node.js 24 or later there. The script comes from your own Botroom. It downloads the helper from the same place (`/install/helper.tgz`, a tar of `workers/`), checks the SHA-256 it carries, installs the helper and its one dependency under `~/.botroom`, and asks the computer's name and the path of each folder you named in the browser. It then enrols with the code and starts the helper as a user service: a systemd user unit with lingering on Linux, a LaunchAgent on macOS. Nothing is installed outside `~/.botroom` and your user's service folder. It never asks for a password.

The dialog shows each step as it reports in. A failed step shows the exact fix. Run the same line again and it carries on: a computer that already has credentials skips the questions and only installs the service again. When the computer is online, the dialog ends in Try it, which runs one command on it that tries a direct connection and reports what happened and when.

Check what the computer reported without the dialog:

```sh
sqlite3 <data>/app.sqlite "SELECT name, json_extract(inventory, '$.boundary') FROM execution_workers"
```

A computer that works on your things shows `{"directSocket":"open","checkedAt":<ms>}`. A native job's mode is on its first event: `SELECT jobId, payload FROM execution_events WHERE kind = 'session'`.

The installer does not set up a computer to host bot computers. That still needs a container runtime and a password at a terminal: `workers/host/setup-linux-host.sh` on an Arch-family host ([issue](issues/add-computer-installer-does-not-host.md)). To undo an install, revoke the computer in Settings, then run `systemctl --user disable --now botroom-helper.service` (Linux) or `launchctl bootout gui/$(id -u)/life.botroom.helper` (macOS) and delete `~/.botroom`.

## Bots control their own computers

A bot can browse public HTTPS sites, click, type and run commands on its own computer without site grants or routine action approvals (D-763). Ask it to do the task. If a site needs a sign-in or missing information, the bot asks for that input.

Public access covers the whole guest. Home LAN and Tailscale service ports (`80, 443, 3000-19999` in `workers/host/egress-guard.nft`; `80, 443, 3000-65535` in the egress proxy) are reachable while cloud metadata (`169.254.0.0/16`, `fd00:ec2::254`), `.1` router admin gateways, loopback, SSH (`22`), and ephemeral host ports stay blocked. Ownership, leases, Stop, token expiry and audit checks remain. This does not grant control of your paired desktop or access to its files.

Workers must advertise `egress:public-web`. Update them before the coordinator. The update keeps existing computers and homes, then refreshes their tokens. No new setting or account setup is needed.

## Public browsing can use a separate clean home

Use `public_research` with a complete brief of at most 4,000 characters. Public-only briefs run after an automatic check, without a card. Ask the bot to research public pages. For example: `Open https://example.com/ and report only its page heading.` A fixed read at the exact public root URL you supply skips the checker model too.

For broader research, a separate checker receives only your current request and the proposed brief. It uses your admitted model and account budget. It receives no private history or tools. If it finds private data or cannot decide, the existing Run once card names the concern and shows the whole brief. Review the text before choosing `Run once` or `Don’t run`. Every word in that brief can reach public websites.

Each automatic authorization binds the exact brief, owner, bot, parent chat, run, request root and expiry. It works once, for at most ten minutes and within the parent deadline. The human approval remains exact and single-use. Earlier pending, declined, cancelled, expired or spent cards cannot be replaced by automatic review. Task housekeeping cannot extend either authorization. A changed brief needs a new check.

The hidden research model receives fixed public guidance, the authorized brief and its own public results. It receives no private transcript, About you, responsibility, memory, knowledge, work brief, goals or constraints. Its only tools are `cloud_acquire`, `cloud_action`, `cloud_release` and `helper_report`. Execution enforces the same list. It cannot acquire a controlled profile, use credentials, delegate or accept follow-up input. Private prompt preparation, private context enrichment, compaction and memory capture do not run for it. Public messages still pass the input authorization and tool-envelope checks.

Regular `cloud_acquire` defaults to `general`. The private model cannot drive a public lease. Credential work still selects `protected`. The public profile has a separate home key and checkpoints. It never mounts controlled homes or their credentials. Results return as one bounded untrusted report. The report cannot clear the private parent's labels or grant authority.

The public guest is one public workload. Both token carriers permit public HTTPS connections, including unlisted hosts, redirects and subresources. The legacy wire field remains `publicBrowsing`. The guest-IP forwarder can insert the browser token for any guest process. Audit `kind` identifies the token carrier, not the process. The ports provide no browser-versus-shell isolation.

Public and controlled home boundaries receive separate token lists. Public tokens never carry a private range. Every DNS answer must be public, and the proxy connects to the checked address. Private and mixed answers fail. Missing or expired tokens, invalid state and failed audit writes deny. Controlled profiles retain authorized credentials, host grants and scoped private ranges. Sends and account changes retain their per-action checks.

The worker must advertise `egress:public-browser`. Older workers refuse public allocation. Plain HTTP and ports other than 443 remain unsupported. Research shares the parent's remaining tool budget and deadline. Stop cancels its hidden run and computer. The missing-metadata refusal and paused-lease recovery guards remain in place.

[Verification](delivery/verification/public-browsing-20261114/result.md) records the live two-site journey, private-network refusal, brief-card design checks and local isolation/proxy tests. Release `1e4da936f458` from main `17cbdaafaeaea8630b1077c16c9a0dbb88a44aaa` passed the guarded channel on 14 November 2026. Live browsing was checked on Workbox; installed-worker checks do not prove browsing on every host.

## Reacquire a lease after a confirmed pause

Retry `cloud_acquire` with the same request key. For a confirmed pause or an ended idle/time window, the manager issues a new lease for the same job and root. It rechecks ownership, controller, cancellation, grants and budgets. The cached binding receives the new lease. The old lease stays invalid.

Completed jobs, explicit cancellation, unknown actions, identity failures and unconfirmed stops do not recover this way. Acquisition never replays the failed action. After acquisition, retry the intended step through its normal policy and page checks.

The [handover](delivery/public-browsing-20261114.md#release-and-live-acceptance-are-complete) records the completed browser and recovery checks. The protected recovery check ran on preceding release `ff4fa2146a50`; the final release carries the same recovery code. D-754 defines recovery; D-755 adds the public-context boundary.

## Check locally without allocating compute

From `botroom`, run:

```sh
node --test test/application/computers.test.ts
```

The stateful fake preserves RAM/files on pause, freezes checkpoints, creates independent copies, and injects lost create/snapshot/action responses and pause/resume failures. The SDK-shape test injects fake classes; it makes no network calls. Existing application tables and the caller's database connection survive manager shutdown.

## Configure the coordinator

The project pins `@e2b/desktop@2.5.0` and `e2b@2.56.0`. Dynamic import occurs only on a provider operation. Installation does not enable compute or authorize spending.

Configure the coordinator through its owner-managed environment file, never through chat:

```dotenv
BOTROOM_CLOUD_ENABLED=false
E2B_API_KEY=
BOTROOM_CLOUD_BUDGET_MINUTES=0
BOTROOM_CLOUD_BOTS=
BOTROOM_E2B_TEMPLATE=desktop
```

Running time goes into the `cost_events` ledger a minute at a time while a computer runs, then the remainder once it pauses, billed to the account that asked for the computer. E2B time is metered at `E2B_MICROS_PER_SECOND` (46 micro-dollars a second, about $0.17 an hour: 2 vCPU and 4 GiB at E2B's published per-second rates, an estimate that errs high; `server/computers/e2b.ts`). Time on worker-hosted computers is recorded as free. An account's optional monthly cloud limit (Settings → Usage & costs) is checked when a lease starts, counting this month's spend, its running computers' remaining time and the new lease in full, so a lease that would cross it doesn't start. Keep cloud disabled until account spending limits and live integration gates are approved. To enable later, explicitly set `BOTROOM_CLOUD_ENABLED=true`, provide the coordinator-only API key, and choose a positive lifetime resource-minute budget. `BOTROOM_CLOUD_BOTS` is a comma-separated list of bot IDs. It admits a bot without an owner only when that bot and every bot in its lineage are listed; a bot with an owner is admitted by its ownership. `*` is not accepted: the server ignores it and logs one line at startup, so a value written before a bot existed never admits it (D-548). With an empty list only authenticated owner-created manual jobs can allocate. Changing the budget does not clear persisted usage.

In the bot panel's **Computer** tab, under **Cloud computer**, choose **Start a computer**, or **Take control** while the bot holds its computer. Takeover works in place (D-1091): the host kills every process the bot left running outside the baseline it recorded when the desktop was ready, reloads the open pages (the address stays; page code and typed content go), and only then moves control to you. The bot waits where it is, cannot release the computer while you hold control, and every step it tries is refused until you press **Hand back**. The screen you see is the screen the bot used, and the viewer becomes the control view. **Type**, **Keys**, and **Shell** run bounded actions, and **Expand** opens the spacious **Computer Stage** (`web/src/panel/computer/ComputerStage.tsx`) with a true `4:3` viewport, persistent fullscreen HUD, live Activity drawer, idle-timeout countdown (`ControlCountdown`), stream disconnect/busy recovery (`?take=1` owner view transfer in `server/computers/view-relay.ts`), and an optional handoff note. Static viewer assets are cached per worker (`server/application/computer-view-document.ts`), and computer screenshots (`GET /api/v1/bots/{botId}/computer/still`) are strictly owner-only. Takeover is refused, and nothing changes, when the host cannot confirm the containment: `takeover_update_required` (the host's worker or image predates it), `takeover_restart_required` (the computer started before the host kept a baseline, or the host first saw it more than ten minutes after it started; stop it and start it again) or `takeover_not_contained`. Your own session (**Start a computer**), on a host that advertises `computer:view`, shows the computer live: click, type and scroll on it, and choose **Full screen** to fill the screen. **Shell** runs a bounded command, and **Release & pause** ends the session. While the bot works, the tab shows its computer live too, watch only, with **Take control** beside it (D-852, D-853). The stream runs only while the tab or Stage is open. On a host without `computer:view`, and on E2B computers, the tab keeps the screenshot controls: screenshots refresh only on explicit input, not in a loop that keeps idle compute awake. While a bot works in its own browser, the tab also shows the last page it saw and one line for what it is doing; each browser step the bot takes brings a new picture, and nothing polls the computer for it. The picture lives in the coordinator's memory only, one per computer, and a restart clears it. Bot and manual input use separate controller ownership; the owner may pause a bot computer but cannot send concurrent manual input into its lease. The in-place takeover fence (D-840) refuses the bot's actions at the coordinator; the containment (D-1091) stops what the bot left running inside the computer. The routes are `POST /api/v1/chats/{chatId}/bot-computer/takeover` and `/handback` (which accepts an optional `note` and `resume` flag). A computer whose page asks for a sign-in or a human-verification challenge (CAPTCHA, Cloudflare check, or robot check) sets `needsHuman` automatically (`server/computers/needs-human.ts`: `NEEDS_HUMAN_LOGIN` and `NEEDS_HUMAN_VERIFY`), stays protected from idle reaping while waiting for the person (`NEEDS_HUMAN_WAIT_MS` in `server/computers/lease-state.ts`), surfaces in Attention (`computer-<jobId>`) and sidebar activity (`Needs you in its browser`), and shows "Needs you at the keyboard" in the Computer tab with `needsReason` as the subtitle (D-1092). The bot can also pause on any blocker without releasing the computer by calling `cloud_request_takeover` (`server/computers/cloud-takeover.ts`), which stores `needsReason` and emits `chat.updated` SSE (`server/runtime/wire/computers.ts`). While a bot holds its computer, an inline bar sits above the composer (`BotComputerBar` in `web/src/chat/BotComputerBar.tsx` on Web, `ConversationComputerBar` in `apple/Packages/BotroomKit/Sources/BotroomFeatures/Computer/ConversationComputerBar.swift` on iPhone and Mac, fed by `botComputers` on `GET /api/v1/state`). During normal work, the bar offers **Watch live** (opening the Computer Stage directly on Web) and **Take control**. When `needsYou` is set, the bar renders `needsReason` in full without truncation alongside **Take control**, **Watch**, and **Dismiss**. Tapping **Take control** takes over the active bot job directly and opens the live screen over the conversation without opening bot settings. While you hold control, the bar shows **Open screen** and **Hand back**. Pressing **Hand back** returns control to the bot (optionally forwarding your handoff note) and automatically submits a continuation turn so the bot inspects the current page and resumes (`onHandBack` in `server/runtime/wire/computers.ts`). Periodic `ComputerManager` reconciliation coalesces overlapping timer ticks (`reconcileScheduled` in `server/computers/manager.ts`) and backs off repeated periodic egress-refresh failures (`refreshPersistentWithBackoff` in `server/computers/lease-maintenance.ts`) so slow refreshes cannot queue up and starve interactive takeover or handback calls; explicit `reconcile()` calls still retry immediately unless a route mismatch (`egress_route_mismatch`) requires a restart. On the worker host, live refreshes pass `keepExisting` (`workers/computer-host/egress-route.ts`, `workers/computer-egress.ts`) so a transient refresh error never discards a running computer's proxy or forwarder container. Chrome that exits starts again on the same profile (D-1090), and each restart is a `browser.restart` row in the action log. Continuous streaming is live on hosts that advertise `computer:view` (D-852, D-853), as described above.

The first clone-safe baseline needs owner confirmation. On release, select the safety-attestation checkbox only after checking the primary is quiescent, identity-free and nonsensitive. `cloud.ts` stores an expiring single-use approval bound to that exact computer, job and source generation. Bot tools cannot create approvals. Without a committed approved baseline, another request waits instead of copying the busy primary.

Construct the modules from trusted coordinator code, not from guest-supplied options:

```js
import { ComputerManager } from './computers/manager.mjs';
import { E2BProvider } from './computers/e2b.mjs';

const config = {
  enabled: false, // Owner must approve spending and change this explicitly.
  apiKey: process.env.E2B_API_KEY,
  budgetMinutes: 60, // Lifetime resource-minute allowance for this manager's ledger.
  leaseMs: 20 * 60_000,
  idleMs: 60_000,
  maxRetainedCopies: 4,
  // templateApprovalId: '<owner approval bound to the reviewed empty template>',
};
const provider = new E2BProvider({ apiKey: config.apiKey, template: 'desktop' });
const computers = new ComputerManager({ db, provider, config });
console.log(computers.status().enabled); // false; no allocation
```

For the initial baseline, configure `templateApprovalId` only after the owner has reviewed the exact empty, identity-free template. Inject `approveCheckpoint(approvalId, context)` to consult the coordinator's owner-only approval store. The default denies every checkpoint. The callback must validate the approval's exact job/computer/generation (or exact template for bootstrap), policy, expiry and single-use scope. Its successful result must explicitly contain:

```js
{ cloneSafe: true, identityFree: true, quiescent: true, sensitive: false }
```

`context` contains `computerId`, `providerId`, `jobId`, `generation`, `template` and `dirty`. A model saying “safe” is not an approval. Never implement this callback as an unconditional success in production. Initial snapshot capture happens before the first interactive lease; subsequent captures require a new verified `checkpointApprovalId` on release. Without a confirmed baseline, the primary is usable, but a concurrent request waits with `no_committed_clone_safe_checkpoint`.

## Check live viewing on a worker host

1. Sign in as the account that added the worker host. Ask a disposable bot to start its own computer.
2. Click **Watch live** in the inline conversation bar (or open the bot's **Computer** tab) and check that it shows the live stream while the bot holds the lease.
3. Choose **Take control** and confirm. Check for **You have control** in the expanded Computer Stage (`4:3` viewport) and verify that input reaches the same computer.
4. Type an optional note and choose **Hand back**. Check that the viewer returns to watch mode on the same computer and the bot receives the note and resumes. Close the viewer and ask the bot to release its computer.

The sandboxed viewer uses the parent app's authenticated stream (D-1184). Reloading the frame replaces its connection and resets the trackpad setting. Desktop and phone fixtures passed for PR 1212. The deployed viewer still needs the worker-host walk above. See [the viewer issue record](issues/bot-computer-view-iframe-has-no-sandbox.md).

## Host computers on a paired worker

`BOTROOM_CLOUD_PROVIDER` defaults to `worker` (matching `.env.example` and `scripts/setup.ts`) so bot computers run as rootless Podman containers on a paired worker without paid E2B credentials. Set `BOTROOM_CLOUD_PROVIDER=e2b` (or pass an explicit programmatic `cloudConfig.apiKey`) to use E2B instead. Every other cloud rule still applies: `BOTROOM_CLOUD_ENABLED=true`, a positive `BOTROOM_CLOUD_BUDGET_MINUTES` (resource-minutes on your own machine), `BOTROOM_CLOUD_BOTS`, policy, leases, the two-computer cap and owner-approved checkpoints.

On Linux hosts without RFC1918 or Tailscale interfaces (such as standard public-IP VPS machines), `workers/computer-guard.ts` proves the container egress guard via the loopback and `pasta` gateway probe instead of failing with `guard_unprovable`, and `workers/host/setup-linux-host.sh` detects active nameservers from `/etc/resolv.conf` rather than requiring `systemd-resolved` (`127.0.0.53`). `install.sh` and `setup-linux-host.sh` support `apt-get`, `pacman`, and `dnf`, and `scripts/configure.ts` preflights cgroup v2 and `/etc/resolv.conf` before offering built-in bot computers.

```dotenv
BOTROOM_CLOUD_ENABLED=true
BOTROOM_CLOUD_PROVIDER=worker
BOTROOM_CLOUD_BUDGET_MINUTES=600
BOTROOM_CLOUD_BOTS=
# Optional: comma-separated worker IDs allowed to host computers.
BOTROOM_COMPUTER_HOSTS=
```

Each bot has its own computer (one per host it has used, each with its own home volume). When a bot's computer starts, the coordinator asks each worker that both advertises and was granted `computer:host` for its capacity, in the order of `BOTROOM_COMPUTER_HOSTS` (a comma-separated list of worker IDs that also limits which workers host; with it empty, every host, by name), and uses the first one that is online and has a free slot. When every host is off or full, `acquire` waits with a sentence naming them. Provider IDs have the form `<workerId>/<container or image ID>`, so later calls for a computer or checkpoint go only to the worker that holds it. With no eligible host connected, `acquire` returns `waiting_resource` with reason `computer_host_unavailable`, and no allocation is recorded. Nothing is ever created anywhere else. The coordinator itself runs no containers and needs no Docker or root access.

Calls travel over the worker's existing outbound WebSocket as `computer` requests and `computer_result` replies, beside the one-at-a-time job slot. Each call is bound to the exact socket that carried it and has the manager's 30-second limit. A late reply, a reply for another request, or one arriving on another worker session is ignored. A disconnect fails the call as an unknown outcome; reconciliation then lists the host's labelled containers instead of retrying. See [workers](workers.md#host-bot-computers) for the worker configuration.

### Build the desktop image

On the worker, from the release directory:

```sh
npm run build:computer-image
```

That runs `workers/host/build-computer-image.sh`, which builds `localhost/botroom-computer:latest` from `workers/image` (D-851). The image (`workers/image/Containerfile`) is Debian 13 slim with Xvfb at 1024×768×24, XFCE's xfwm4 window manager with compositing off, Google Chrome stable from Google's package (one version, pinned and held, D-497), xdotool, ImageMagick and fonts, plus the browse CLI, installed by root in `/usr/local/lib/botroom-browse` with a wrapper at `/usr/local/bin/browse` (D-849), and its extension, packed at build into `/usr/local/share/botroom-browse/browse.crx` and named for Chrome in `/usr/share/google-chrome/extensions/<id>.json` (D-851). The extension is signed with the host's own key, `~/.config/botroom/browse-extension.pem` of the account that builds (or the file `BOTROOM_BROWSE_EXTENSION_KEY` names). The script makes that key with `openssl` the first time, mode 0600, and never replaces it. It refuses a key anyone else can read, a link, or one inside `workers/image`, and passes the key to `podman build` only as the secret `browse-extension-key`, so it is in no layer. The key gives the extension's id, so the id stays the same across rebuilds on one host and differs between hosts. The build writes the id into the policy's allowlist, the external-extension file, `/usr/local/share/botroom-browse/extension-id` (which the browse wrapper and the desktop's start read) and the image label `org.botroom.browse-extension`. The script prints it at the end. Keep the key file: losing it changes the host's id, and every computer on the host then pairs again at its next start. A plain `podman build` of `workers/image` fails, because the secret is required. Nothing of Botroom's is put in the image's home any more, so a new bot's home volume starts empty apart from the account's own files. The build verifies Google's signature on the apt index kept in `workers/image/chrome/` and installs the package only if that index names its SHA-256 (D-629). The package comes from the release tree when it carries Botroom's copy, or else from Google's pool. Before you pack a release for a host, run `workers/image/chrome/chrome-deb.sh fetch <amd64|arm64>` in the tree (it needs `gh` signed in to the repository), so the build needs nothing from Google that day. To raise the Chrome version, run `workers/image/chrome/chrome-deb.sh pin <version>` while Google's index lists that version, build the image on both architectures, and open a PR. The image also carries the takeover containment (`botroom-contain`, D-1091), the restart tally (`botroom-restarts`, D-1090) and voxl, the live viewer of a person's own session, built in its own stage from one pinned commit of `tembo/voxl` with its lock file, without audio, and with one pinned Rust version; the build fetches voxl from GitHub and Rust from `static.rust-lang.org` and crates.io. voxl is at `/usr/local/bin/voxl`, and only `/usr/local/bin/botroom-viewer` starts it, on the container's loopback. The worker picks its port at random from 20000–29999 for each start and passes the port, the password and the mode (`watch` adds `--read-only`) only in the exec's environment. Before it forwards anything, it checks through the bridge that the right password gets 200 and a wrong one 401. If either check fails, or voxl does not answer in time, it stops voxl and tries another port, three times at most. The label `org.botroom.viewer` names the voxl build, and the worker advertises `computer:view` and `computer:view-watch` only while the configured image carries the value it knows. The bot's owner sees their own session in control mode and the bot's own lease in watch mode. The desktop runs as uid 1000, never root. The worker advertises `computer:host` only while rootless Podman works and this image exists.

### What a computer is on the worker

`create` runs, as argv and never through a shell:

```text
podman run --detach --pull=never --init --user=1000:1000 --hostname=botroom-computer
  --cap-drop=ALL --security-opt=no-new-privileges
  --memory=2g --cpus=1 --pids-limit=512 --shm-size=256m
  --tmpfs=/tmp:rw,nosuid,nodev,size=512m,mode=1777
  --network=pasta:--map-guest-addr,none
  --label=botroomWorkspace=… --label=botroomComputer=… --label=botroomOperation=… --label=botroomRole=…
  localhost/botroom-computer:latest
```

There are no volume or bind mounts, no host network, PID or IPC namespace, no added capabilities and no devices. After the container starts, the worker checks that the limits are in force in Podman's record (`HostConfig`) and in the cgroup files the container sees (`memory.max`, `cpu.max`, `pids.max`). Rootless Podman without a user D-Bus session can start a container and silently skip the limits. If the limits are missing, the worker stops that container, keeps it for review and fails the call with `computer_limits_not_enforced`. The same check refuses a container whose record shows it privileged, with an escape capability, in the host's PID, IPC or network namespace, with a host path mounted, or with a runtime socket in its mounts or environment. It stops and keeps that container too and fails the call with `computer_hardening_failed`; the failed assertion's name is the reason.

| Manager call | Worker effect |
| --- | --- |
| `create` | `podman run` as above. From a checkpoint, the same flags with that snapshot image, which must be labelled for this workspace. A repeat with the same operation label returns the existing container. |
| `pause` | `podman stop --time=5` by default (files and home kept, RAM freed), so idle bot computers don't hold their memory. `pauseMode: "pause"` freezes with `podman pause` instead (cgroup v2 only). Pausing a paused computer does nothing. |
| `resume` | `podman unpause`, or `podman start` in stop mode, then the limit check again. Resuming a running computer does nothing. |
| `setTimeout` | Records a deadline in `stateDir/computer-deadlines.json`. The worker pauses the computer when it passes, including after a worker restart, even if the coordinator is gone. |
| `validate` | Waits for `botroom-ready`: `xdpyinfo` on `:0`, a live `xfwm4`, and a browse session whose extension is connected. |
| `act` | `podman exec`: `botroom-screenshot` (PNG, at most 8 MiB), `xdotool` for click, type, press and scroll, and `timeout … sh -lc <command>` for the bot's shell and `env -u BASH_ENV -u ENV -u SSH_CLIENT -u SSH2_CLIENT -u SSH_CONNECTION -u SSH_TTY -u XDG_CONFIG_HOME -u XDG_DATA_HOME -u XDG_CACHE_HOME -u XDG_STATE_HOME -u CURL_HOME timeout … /bin/sh -c <script> botroom-person <command>` for a person's, where the script makes an empty folder under `/tmp` with an empty `.curlrc` in it, runs `/bin/sh -c <command> </dev/null` with it as HOME and working folder, and removes it (no start file or program config from the bot's home is read, D-843, D-845, D-847, D-851), with combined output capped at 65,536 bytes. A person has no browse step. A browse step's own output is capped at 256 KiB, which holds the page text, its links and one JPEG of the page for the Computer tab's still. Typed text and shell commands are single argv elements; only the shell command reaches a shell, inside the container. |
| `snapshot` | `podman commit` to `localhost/botroom-snapshot:<name>` with workspace, name and source labels. |
| `inspect`, `list`, `listSnapshots` | `podman container inspect`, `podman ps --all --filter label=botroomWorkspace=<id>` and `podman images --filter label=botroomSnapshotName=<name>`, then exact label matching. |

The worker only touches a container whose `botroomWorkspace` label equals the coordinator's workspace ID. Anything else, labelled or not, reads as missing and is never paused, resumed, committed or exec'd into. Nothing is removed or killed, except that `removeHome` deletes a deleted bot's own containers and home volume. Each worker also refuses to run more than `maxRunning` (default 2) labelled desktops at once, and reports `running` of `maxRunning` for placement. A bot's primary computer mounts its home volume at `/home/botroom`; a home larger than `homeSizeMb` (default 10240) is refused at start. The size is `du -sk` read as root of the account's user namespace, so every file counts whoever owns it. A local Podman (Linux) runs it through `podman unshare`. A remote client, such as the Mac's against its Podman VM, refuses `podman unshare`, so the worker runs the same `du` in a throwaway container of the configured image: the home mounted read-only without copy-up, a read-only root, no network, only `DAC_OVERRIDE`, removed on exit, stopped after 20 s, and no `botroomWorkspace` label. The ten largest files for a full home are read the same way. A size that cannot be read refuses the start with `home_size_unknown`. On MacBook's VM on 20 November 2026 both ways gave 146016 KB for the same home.

Checkpoints differ from E2B: `podman commit` captures the container filesystem only. RAM, running programs and the `/tmp` tmpfs are not in a checkpoint, so a copy boots a fresh desktop on the committed files. Paused containers keep their RAM on the worker.

### The egress proxy

`computerHost.egress` replaces the container's direct network with a per-bot boundary. It is opt-in and owned by the worker owner.

For each bot and home, the worker creates:

- an internal Podman network `botroom-egress-<workspace>-<home>` with no external route;
- an external-only proxy container on the configured external network, read-only, with no capabilities and no host path mounted. It runs from `localhost/botroom-egress:<hash>`, which the worker builds at start from the pinned Node 24 base in `egress.image` with the scripts inside (D-603). Pull that base on the host before you switch the proxy on: the worker never pulls an image, and without the base the host does not offer to host;
- a dual-homed forwarder on both networks that forwards TCP 3128 to the proxy, and TCP 3129, the browser door, which adds the computer's browser token to each request.

The bot container joins only the internal network and receives `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY` and `NO_PROXY=127.0.0.1,localhost`. The proxy keeps its allowlist, token hashes and logs in a named volume, `botroom-egress-state-<workspace>-<home>`, and the worker writes and reads them only through `podman exec`, so the same code works in the Mac's Podman VM, which sees no Mac file. Under `egress:public-web`, the proxy connects to public HTTPS hosts and allowed home LAN/Tailscale service ports (`80, 443, 3000-65535`) while blocking cloud metadata, loopback, and `.1` router admin gateways (`workers/egress/blocked-addresses.ts`).

The coordinator sends the allowlist on every `create`, `resume` and `act`: the hosts of that account's live `net.read` and `net.send` capabilities for that bot, plus the owner's configured browse origins. Revoking a capability narrows the proxy on the next call. The allowlist is capped at 20 hosts and rejects `*`, private names and addresses, credentials, ports and paths.

If the network, proxy, or forwarder cannot start, creation fails with `egress_unavailable` and no bot container starts. A resumed container whose network or proxy environment does not match the recreated forwarder never starts as it is. A stopped primary with a home volume, such as one from before the proxy was switched on, is recreated on its egress network with the same home and labels, and the coordinator follows the new container ID. Anything else is refused rather than run unbounded (D-569).

When an existing non-recreatable container already has an immutable `HTTPS_PROXY` IP on its egress network, `prepareEgress` (`workers/computer-host/egress-route.ts`) checks the container network and proxy environment before calling `ComputerEgress.ensure` and pins a recreated forwarder to that IP (`--network=<network>:ip=<ip>`). If the existing container does not match the egress network or proxy environment, `prepareEgress` returns `egress_route_mismatch` without creating or discarding egress containers, and `refreshPersistentWithBackoff` (`server/computers/lease-maintenance.ts`) stops periodic retries for that provider ID until the computer pauses or recreates. `removeHome` deletes that home's proxy, forwarder, network, and state volume. On a worker restart, `sweepWorkspaceEgress` (`workers/egress/sweep.ts`) removes only its own workspace's labelled egress resources that have no live guest container attached, so running bot computers keep their proxy and forwarder. If an old egress container is stuck in `Removing`, `startEgressContainer` (`workers/egress/containers.ts`) forces removal and applies a 30-second cooldown instead of looping on `podman_failed`.

Every CONNECT needs a token (D-578). Each lease gets a command token and a browser token, which expire with the lease. The worker writes their hashes to `tokens.json` beside the allowlist. A shell step's own `podman exec` carries the command token in its proxy variables. The container's own variables carry none, so a missing token gets 407. Chrome is started with `--proxy-server` at the browser door, port 3129, and the forwarder adds the browser token there (D-579). A host that advertises `egress:browser-door` also binds the hosts of the addresses a request was given to the browser token only, so the command token itself lacks those hosts (D-699). Any guest process can choose port 3129, so this does not isolate browser processes. **Rebuild the image (`npm run build:computer-image`) on a host before you switch its proxy on.** An image older than D-579 sends the browser to port 3128 with no token, and every page is refused. A policy change is pushed to running computers, and the proxy closes a tunnel the new list no longer covers within a second.

The proxy writes each tunnel to `crossings.jsonl` in its state volume before it opens and with its bytes each way when it closes. If it cannot write that line, it refuses the request. The worker returns the crossings with the next successful call, and the coordinator writes one Trust ledger row per tunnel. If the coordinator cannot write a row, it pauses the computer.

The host guard (`workers/host/egress-guard.nft`) already accepts home LAN and Tailscale service ports (`80, 443, 3000-19999`) while dropping cloud metadata (`169.254.0.0/16`), `.1` router gateways (`192.168.1.1`, `192.168.0.1`, `10.0.0.1`, `172.16.0.1`), loopback, SSH (`22`), and ephemeral host ports.

A refused CONNECT is written to a bounded denial log in the state volume. The worker reads and clears it on the next action, and the coordinator records one `blocked` entry per host in Settings → Safety. The log holds the host name and the reason, never a body or a header. If the refusal happens during a shell step that a person is watching, the chat also gets one "Reach {host}" card (D-642). The card has **Don't allow** and **Grant…** and no **Run once**. A host that a page loads by itself during a browse or screen step raises no card (D-651). See [Trust v2](action-policy.md#with-trust-v2-on).

The proxy enforces the destination host, not the data. The coordinator's sink, data class and recipient checks, and the approval card, remain the policy layer. The proxy opens only granted hosts. So a shell read that Botroom cannot type runs with no card in a marked request. The condition is that every live grant of the bot covers the request's data class (D-643). This holds only on a host with no owner browse origins. A send still asks. Shipped-code smoke on BuildHost (2026-11-09): direct egress failed, an allowlisted `example.com` returned 200 through the forwarder, and `example.org` returned 403.

### What the container isolation protects, and what it doesn't

A rootless container is not a virtual machine. It shares the worker's kernel.

It protects:

- Host files. Nothing from the host is mounted. A snapshot contains only the container's own filesystem, so it never holds worker credentials, Tailscale state or native agent logins.
- Root. Podman runs as the worker's unprivileged account. The desktop runs as uid 1000 inside a user namespace, which maps to a subordinate UID on the host, with no capabilities and `no-new-privileges`.
- The host, router admin interfaces, cloud metadata, and host SSH/ephemeral ports, **only with the egress guard installed**. pasta makes outbound connections from host sockets as the account that owns the containers. Without a host firewall, the desktop can reach anything that account can. On Podman 5.4.2 on Debian 13 (2026-11-04), `host.containers.internal:22` reached the host's SSH even with `--map-guest-addr none`. The guard ([`workers/host/egress-guard.nft`](../workers/host/egress-guard.nft), loaded by [`botroom-computers-firewall.service`](../workers/host/botroom-computers-firewall.service)) allows public internet traffic, local DNS, and home LAN/Tailscale service ports (`80, 443, 3000-19999`) while dropping loopback, link-local, cloud metadata (`169.254.0.0/16`, `fd00:ec2::254`), `.1` router admin gateways (`192.168.1.1`, `192.168.0.1`, `10.0.0.1`, `172.16.0.1`), multicast, SSH (`22`), and ephemeral host ports (`32768-60999`). It matches Podman's per-run cgroup on a host whose hosting runs in its own account and service, so the worker's own connection is never caught.
- Resources. Memory, CPU and process limits are verified, not assumed.

It does not protect against:

- Kernel or container-runtime exploits. A sandboxed runtime such as gVisor is future hardening.
- Other machines, if the egress guard is missing or the containers run under an account it doesn't match. A host worker on current code checks this at start: it dials its own LAN and tailnet addresses from a test container started as a bot computer is, and does not offer `computer:host` if a request arrives (D-568). Use `network: "none"` in the worker config for no network at all. Every Linux host has the guard now, in its cgroup form, so this is the state when a new host is added without one ([C3](issues/C3-workbox-container-egress.md)).
- Chrome's own sandbox, on today's Linux hosts. Chrome starts with it at every start. Podman's default seccomp profile refuses the namespaces it needs, so Chrome exits at once with the namespace error, and `botroom-desktop` starts it again with `--no-sandbox`. Any other early exit keeps Chrome down and the computer is not ready. The managed policy `CommandLineFlagSecurityWarningsEnabled: false` hides Chrome's own `--no-sandbox` bar. `botroom-ready` reads the state from the arguments of the browser that runs, so a step cannot change it by rewriting a file. The Computer tab then shows "Browser sandbox unavailable on this computer". The approval card for a bot-computer step says "This bot’s browser runs without its own sandbox. The container is the boundary." Settings → Advanced → Commands on your computers has one `computer_sandbox_refused` row per container start. A resume of a container that kept running writes no row (`recordSandbox` in `server/computers/manager.ts`, `auditSandboxRefused` in `cloud.ts`, D-655).
- Anything typed into the desktop. Shell access is arbitrary code inside the container.

Run the computer host as its own worker under a dedicated Linux account. The egress guard then matches only the containers, and a container escape lands in an account without your files or native agent logins. Workbox does this: `botcomputers` (uid 1001, subuid `165536-231071`, lingering, no SSH keys) runs the worker that offers `computer:host`, while `bk`'s worker keeps general execution and offers no hosting at all. BuildHost's earlier proof used the system account `botcomputers`, with subordinate IDs, lingering, and its user `dbus.socket` started. That last one matters: without a user session bus, rootless Podman starts containers but silently skips their CPU and memory limits, and the handler refuses to run them. See [deployment](deployment.md#worker-hosted-bot-computers).

### Check a host release for the time zone and `computer_unavailable`

Run this after a host has the new worker source and a rebuilt image (D-727). Each Linux host needs BK's `sudo` password; MacBook needs the LaunchAgent restart from [deployment](deployment.md). Use a throwaway bot and set the workspace time zone to one that is not the host's own, such as `Pacific/Auckland`, in Settings, General.

1. The image has the time zone data. On the host, as the computers' account (both Workbox and LinuxBox use `/run/user/1001`):

   ```sh
   ssh workbox 'sudo runuser -u botcomputers -- env XDG_RUNTIME_DIR=/run/user/1001 podman run --rm --entrypoint sh localhost/botroom-computer:latest -c "test -f /usr/share/zoneinfo/Pacific/Auckland && echo tzdata-ok"'
   ```

   Expected: `tzdata-ok`. Anything else means the image was not rebuilt (`npm run build:computer-image`).

2. Ask the throwaway bot to run `date +%Z` on its computer, and to open `about:blank` in its browser and report `new Date().toString()`. Expected: `NZDT` or `NZST` from the shell, and a `GMT+13` or `GMT+12` string from Chrome. Then read the container:

   ```sh
   ssh workbox 'sudo runuser -u botcomputers -- env XDG_RUNTIME_DIR=/run/user/1003 podman ps --format "{{.ID}} {{index .Labels \"botroomTimezone\"}}"'
   ```

   Expected: the container's line ends in `Pacific/Auckland`. A running computer keeps its zone until it next starts, so pause the bot's computer first and let the next task start it.

3. A start that cannot happen says why. Remove the image's name, then ask the bot for a task that needs its computer:

   ```sh
   ssh workbox 'sudo runuser -u botcomputers -- env XDG_RUNTIME_DIR=/run/user/1003 sh -c "podman tag localhost/botroom-computer:latest localhost/botroom-computer:keep && podman untag localhost/botroom-computer:latest"'
   ```

   Expected: the bot says its computer could not start because the image is missing (`computer_unavailable`, reason `image_missing`), once, and goes on another way or ends `blocked`; the app says "{bot}'s computer isn't answering". Put the name back afterwards, and the check is over only when this prints the image again:

   ```sh
   ssh workbox 'sudo runuser -u botcomputers -- env XDG_RUNTIME_DIR=/run/user/1003 sh -c "podman tag localhost/botroom-computer:keep localhost/botroom-computer:latest && podman image exists localhost/botroom-computer:latest && echo restored"'
   ```

Repeat on LinuxBox. On MacBook, run the same `podman` commands against its rootless Podman in the VM, with no `runuser`. Record the host, the release and the three results in the [ledger](delivery/user-test-ledger.md).

## Call the manager

All mutating methods return promises. `status()` is synchronous and reports the last persisted accounting sample; the default reconciliation timer runs every five seconds. Use one manager in one coordinator process. Hold the application's data-directory/process lock before construction. The injected database must not be closed while the manager is active.

| Method | Contract |
| --- | --- |
| `acquire(jobId, { rootId?, deadline? })` | Returns an opaque `{ status: 'leased', computerId, providerId, checkpointId, leaseId, jobId, rootId, generation, deadline }`, an explicit `waiting_resource` result, or the job's terminal status. `deadline` is absolute milliseconds. Repeating the same active job returns its existing lease; a terminal job is never replayed. |
| `act(lease, action)` | Validates the complete stored lease/generation and action before sending input. Calls are serialized. An unknown result fences the lease, pauses best-effort, throws `ComputerError('action_outcome_unknown')` and never replays the action. |
| `release(lease, { status?, checkpointApprovalId? })` | Invalidates the generation first, optionally requests an approved primary checkpoint, then pauses. Approval context uses the released lease's source generation. Status defaults to `completed`; other values are `failed`, `cancelled`, `needs_review`. Returns `{ computerId, state, retained, paused, checkpoint, checkpointProblem }`. `paused: false` means stop is unconfirmed. |
| `cancel(rootId)` | Persists root cancellation, invalidates all its interactive leases, pauses its computers and blocks future child allocations. Returns status; inspect computer states for unconfirmed pauses. |
| `reconcile()` | Lists workspace-labelled resources, checks provider IDs/labels/state, recovers ambiguous create/snapshot outcomes, fences idle/expired/ambiguous work and pauses orphans. Never creates replacement resources. |
| `status()` | Returns enablement, limits, budget usage/reservations, cumulative roots, computers, checkpoints and jobs. It omits opaque lease tokens and the API key. |
| `close()` | Immediately refuses new requests, drains queued work, fences/pauses active resources and clears its timer/SDK handles. Does not close the injected database or delete remote state. |

Only the coordinator may supply job/root IDs and owner approvals. `cloud.ts` binds jobs to conversations and verified root-run IDs, enforces bot/ancestor grants at allocation/actions/release, and keeps lease tokens out of public state. Returned screenshots/shell output are intentionally sensitive task results and must not enter ordinary operational logs.

When `acquire` returns `waiting_resource`, persist that state in the integrating job system and retry after reconciliation, release or an owner policy change. The manager persists the wait but does not dispatch queued jobs or mint a new lease in the background. At two active desktops, the third request returns `concurrency_limit`. Admission conservatively reserves the full remaining lease; allocations requiring less than one minute of remaining allowance wait rather than overspend.

## Send bounded desktop actions

```js
{ type: 'screenshot' }
{ type: 'click', x: 0, y: 0, button: 'left' }
{ type: 'type', text: 'Hello' }
{ type: 'press', keys: ['ctrl', 'a'] }
{ type: 'scroll', direction: 'down', ticks: 3 }
{ type: 'shell', command: 'printf hello', timeoutMs: 5000 }
{ type: 'browse', op: 'open', url: 'https://example.com/report' }
```

Unknown fields/actions fail. Coordinates are integers within the fixed 1024×768 desktop. Click buttons are `left`, `middle`, `right`. Text is nonempty, NUL-free and at most 4096 UTF-8 bytes; commands are at most 8192 bytes. Key arrays contain 1–4 single alphanumeric keys or allowlisted modifiers/navigation/function keys. Scroll accepts `up`/`down`, 1–50 ticks. Shell timeouts are 1–30,000 milliseconds; shell output is capped at 65,536 bytes. Screenshots return `{ mimeType: 'image/png', data: '<base64>' }`, capped at 8 MiB before encoding.

Every input action, including shell, marks the primary dirty before dispatch. A screenshot alone does not. Dirty state never invalidates the older immutable baseline: copies still use that committed checkpoint, not current primary RAM. Arbitrary shell access can launch background programs or change security settings. The foreground timeout/output bounds are not a command policy, process-tree isolation or proof that future checkpoints are safe. Owner confirmation must account for background network/browser activity and credentials.

No VNC URL is exposed. Even a “view-only” VNC client flag is not a server-enforced input fence. Worker-hosted computers have the fenced viewing and takeover path of D-852 and D-853: voxl inside the computer, reached only through `podman exec`, behind Botroom's own sign-in, with watch mode enforced by voxl's `--read-only` on the computer. E2B computers have no viewer; do not hand the SDK's stream control directly to a browser.

### Every step is logged for 90 days

`act` and `transferFile` write one `computer_action_log` row for each step: the operation, the page (a URL without its sign-in or fragment), the control or file it named, who acted (`bot` or `person:<accountId>`), the decision (`allowed`, `denied` or `waited` for a refusal before the step ran) and how it ended (`ok`, `failed`, `unavailable`, or `unknown` when the result was lost). It never holds typed text, a command, a page body, a screenshot or a secret. The hourly trust sweep deletes rows older than 90 days. If a write fails, the step still runs and the failure goes to the server log. The bot's owner reads the rows in the Computer tab (`GET /api/v1/bots/{botId}/computer/actions`), and Settings → Safety → Audit lists the steps that were refused.

### Controlled profiles keep credentials separate

A controlled computer is `general` or `protected`. New public work uses the separate profile above. A general computer is a full machine: shell, raw typing, clicks, screenshots and browse. A protected computer has the same browser and the same typed actions but **no `shell` and no `type`**, so whoever is using it cannot read its files, its process table, or anything typed into it. Cookies and sessions stay in the protected computer and are used only through its typed actions.

The profile is chosen when the computer is acquired. Declaring `needs: "credential"` always gets a protected computer, and a general profile requested at the same time is overridden rather than refused, so a bot cannot end up holding a machine it is then unable to fill a credential into; a `secret_fill` on a general computer returns `credential_requires_protected`, so the bot can release and re-acquire. The profile is recorded on the computer and sent to the host only for a protected one, so computers created before profiles existed keep their earlier label set and still pass the identity check. A job cannot change its profile on retry.

D-773 uses the existing vault grant instead of asking for each `secret_fill`. The coordinator checks the current account, bot and declared host before resolving the value. An unknown page returns `secret_fill_page_unknown`; a host outside the secret scope returns `secret_fill_host_not_declared`. The computer checks the bound host again before filling. Authorized unattended work uses the same scope. Values remain outside model context, results and audit rows. Earlier pending fill cards are cancelled without dispatch.

The coordinator refuses a disallowed action before anything is dispatched, returning `action_not_permitted` without fencing or pausing the lease; the host refuses it again from the container's own label, so a job that reached a protected computer by any route still cannot open a shell there. Asking for a protected computer can only reduce what a bot may do, never increase it.

### Browse the page instead of the pixels

The desktop image also runs a paired browser, so a bot can work with a page rather than clicking coordinates:

```js
{ type: 'browse', op: 'open', url: 'https://example.com/' }
{ type: 'browse', op: 'read' }
{ type: 'browse', op: 'click', target: 'Sign in' }
{ type: 'browse', op: 'click', target: 'css=#submit' }
{ type: 'browse', op: 'fill', target: 'label=Search', text: 'quarterly' }
{ type: 'browse', op: 'back' }
```

Each step returns `{ ok, op, url, title }`, plus `text` and `truncated` for `read` (at most 4000 characters). The operation set is closed and each operation owns its fields: `open` takes only `url`, `click` only `target`, `fill` only `target` and `text`. There is no script field, and no operation accepts one.

Every step except `secret_fill` is decided by the trust policy before it reaches the computer (`decideToolCall` in `policy.ts`, [18](blueprint/18-trust-and-egress.md)). Reading the page, a screenshot and a scroll are local reads. Opening a page is a read of that host, and a click or fill in a run that has read outside content is a send to the host of the current page. An unmarked run may open a public page without asking. In a marked run a step asks with a card that names the host, and offers a grant for that host. An unattended marked run is refused. On a computer behind the egress proxy, an `open` of an address the request was given runs with no card, also in a marked run (D-677). On a controlled profile, an `open` of a site that the computer's proxy does not list asks only for a grant, before the step, with no **Run once** (D-648). Before a click or fill is decided, the coordinator asks the computer where the browser is, which control the target resolves to and which fields its form has (`locate`). "Run once" is bound to that state, and the computer checks it again just before it acts: if the page changed, the step asks again. `secret_fill` uses current vault scope without a per-fill card (D-773) ([20](blueprint/20-credentials-and-vault.md)).

The coordinator enforces navigation policy before anything is sent, and again on the address actually reached, so a redirect cannot leave the allowlist. A URL must be HTTP(S), carry no credentials, and resolve to a public host; `localhost`, single-label names, `.local`/`.internal`, and private, loopback, link-local or carrier-grade-NAT addresses are always refused. `BOTROOM_BROWSE_ORIGINS` (comma-separated host suffixes; `example.com` covers subdomains, empty allows any public host) adds the owner's allowlist. A refusal returns `{ ok: false, error }` and never reaches the computer, so it does not fence the lease.

The image carries the browse CLI and its extension, so the container pairs itself at boot and creates the `botroom` session before `botroom-ready` passes. Chrome installs the extension itself at each start from the image's packed copy, named in `/usr/share/google-chrome/extensions`; the managed policy allows that one id and blocks every other extension, and under that blocklist Chrome refuses any unpacked one (D-851). Once the extension's service worker runs, the launcher opens its `welcome.html#code=<code>` in the background over Chrome's DevTools pipe (no debugging port), with the code `browse pair` minted for this start, and closes that tab once the relay has the extension. Before Chrome starts, the launcher removes from the profile every extension registration, installed copy, service worker, extension script and compiled script, so code the bot left there does not run; sign-ins and site data stay. Each start makes the `botroom` session again for the browser that just connected: one kept in the home belongs to the last start's browser, and every step sent to it would fail. The bot's tab is the one in front on the desktop: the launcher turns the extension's tab group off, brings each new tab forward over the same pipe, and closes the extension's setup page (D-626). The browse CLI is one pinned build with its update check off, so it never asks for or installs a newer version (D-625). The first start on a home from the Chromium image copies its profile (`~/.config/botroom-browser`) once into Chrome's (`~/.config/botroom-chrome`), without caches and lock files, so sign-ins carry over; the old profile is kept. The program and the extension are the image's, not the home's (D-849). The desktop's start runs `/usr/local/bin/browse`, which runs the pinned program, keeps it from looking in the home for a copy of itself, and tells its relay the extension's id (`OPENCODE_BROWSER_STORE_ID`). browse's own state stays in the home (`~/.config/browse`, `~/.local/share/browse`, `~/.local/state/browse`). A home made before D-849 still holds `~/.local/bin/browse` and `~/.cache/browse/extension`; nothing of Botroom's runs them, and the bot's own browse step uses the image's program whenever the image has one.

Credential fills use `cloud_action` with `type: browse`, `op: secret_fill`, a credential field name and a target. The computer must use the protected profile. The coordinator checks the secret's bot and account scope and its declared host; the existing vault grant covers the fill, with no card for each one (D-773, above). The model receives no secret value.

For interactive sign-ins and two-factor prompts, `request_credential` also accepts `autoFill` (`{jobId, host, steps}` with `fill` and `click` steps, validated in `server/vault/credential-autofill-plan.ts`) and `retention: 'one_time'` (`server/vault/one-time-secrets.ts`, memory-only with a 5-minute TTL, consumed on first fill, never persisted to `vault_secrets`). When the owner submits the card, the server injects and submits the form directly on the active protected browser lease (`server/computers/credential-autofill.ts`), records `autoFillResult`, and returns the resulting URL, title, text, and controls to the resumed turn in one step. Raising a credential or one-time code card clears any active `needsHuman` prompt on that chat (`clearNeedsHumanForChat`), and the Take control bar exposes `Dismiss` (`POST /api/v1/chats/:chatId/bot-computer/dismiss-takeover`, `dismissTakeover` in `server/computers/cloud-takeover.ts`). Clients pass `X-Botroom-Surface` (`iphone`, `ipad`, `mac`, `mobile-web`, `desktop-web` in `server/conversation/client-surface.ts`) so sign-in guidance (`server/computers/sign-in-help.ts`) steers bots toward credential and one-time code cards on mobile surfaces instead of live desktop takeover.

See [the protected credential path](blueprint/17-browser-and-desktop-use.md#the-protected-computer-holds-the-credential) for the page binding.

## Preserve state and recover failures

The manager creates only `botroom_computers_state`, a versioned SQLite row containing the workspace label, computers, leases, job waits, cumulative usage, root cancellations and snapshot publication intents. Each transition is durably written before its provider side effect. A future unsupported schema version is rejected. Back up this row with the application's databases; do not restore it independently while allowing newer cloud leases to keep running.

One allocation queue prevents parallel creation of two primaries. A paused, unleased primary keeps its logical computer ID. The worker can replace its container when the egress route or configured image changes. The coordinator then saves the new provider ID, while the named home volume stays attached. A replacement discards the old container's writable layer and its temporary `/tmp` filesystem.

A replacement that changes both the egress route and the image writes one `computer_image_recreated` row too. That fix is in code and needs a host worker release. See [the image-restart issue](issues/bot-computer-keeps-its-first-image.md) for the observed case and the live check still to run.

A full home and a computer that cannot start each tell the bot what happened, once. A home over its size limit returns `computer_home_full` with the ten largest files, by path and size. A command that fills the disk returns `home_full` with the same list. The bot tells the person once and deletes nothing unless they say yes. A start that fails returns `computer_unavailable` with the host's reason (for example `podman_failed`, `image_missing` or `guard_stale`). Host capacity, a missing host and the other limits keep their own messages. A host from before this release sends neither the list nor the reason, so the bot gets the messages it had before.

A busy primary is never snapshotted to satisfy a copy request: each copy uses the newest committed, explicitly approved checkpoint and receives a distinct sandbox ID. Paused copies are retained for inspection, not silently reused for unrelated jobs or promoted into the primary.

Creation carries stable workspace/computer/operation/role metadata plus the same provider idempotency key. After a lost create response, reconciliation finds the resource by those labels, pauses it, and permits a retry using its existing ID and original job deadline. If no matching resource is visible, the intent remains unresolved and new allocation stops. An absence in a list is not permission to try another create. Multiple matches are fenced/retained for review. Metadata/ID mismatch blocks use; unrelated resources are never killed.

Snapshots are journaled `pending` before capture and become `committed` only after a provider ID is known. A unique operation name allows reconciliation of a lost response with `listSnapshots`. Unknown capture remains pending, blocks primary reuse, and leaves the previous baseline available. A definitive provider refusal may be `failed`; it never replaces the last committed checkpoint. E2B errors are treated conservatively as ambiguous unless the provider explicitly marks them definitive. Snapshot operations are not retried blindly.

No new clone-safe checkpoint is inferred from “success”, an idle screen, a paused guest or a managed release. A snapshot approval does not authorize credential copying, broker provisioning, owner-secret injection or tailnet enrollment. A snapshot containing a reusable worker/Tailscale identity, native login, browser credential, broker grant or pending external action must be denied by the approval policy.

After an unresolved operation, call `reconcile()` and inspect `computers[].problem` and `checkpoints[].state`. If it stays unresolved, stop dispatch and inspect the labelled resource in the owner's E2B account. There is deliberately no automatic “forget and recreate” button or deletion API in this module.

During periodic 5-second reconciliation (`reconcile({ periodic: true })` in `server/computers/reconcile.ts` and `server/computers/reconcile-orphans.ts`), `WorkerHostProvider.list()` queries hosts in parallel (`server/computers/host-lifecycle.ts`), reuses that bulk inventory instead of issuing sequential per-container `inspect()` RPCs over Tailscale behind `manager.serial`, and skips paused computers already marked `problem: host_offline`. Explicit non-periodic `reconcile()` calls still inspect every computer and parallelize fallback `inspect()` calls.

A host can stop hosting for good, for example when its probe fails (D-568) and the owner decides not to host there again. Its computers stay as `paused` with `problem: host_offline`. To forget one of them while its bot stays, run `node scripts/admin/forget-stranded-computers.mjs --data-dir DIR --computer ID --dry-run`, then again with `--yes`, while the coordinator runs. The script queues a request in `botroom_computers_forget`, and the coordinator applies it on its next reconcile: it drops the computer and its checkpoints only if the computer is still paused, unleased and on an offline host (D-624). Nothing is queued for the host. Back up and remove the container and the bot's `botroom-home-<workspace>-<home>` volume on that host by hand, as the host account. The computer's old `cloud_bindings` rows stay as the job record; their saved lease then fails as `stale_lease`, and the bot's next request starts a new job. Deleting the whole bot uses `forgetBot` instead.

## Household computers keep running through work and waits

Household bot computers have no lifetime cutoff (D-760). Long work, approval waits and coordinator restarts keep the same running computer. Stop and explicit release still pause it. A later acquisition can reclaim an idle computer once its work ends. Pending turns, results, cards and open or waiting work items prevent that cleanup.

Network tokens still expire and refresh from current grants. Their numeric deadline is not a shutdown time on a computer marked `persistent`. A coordinator outage can leave the computer running while network access expires. Free computer time is recorded without consuming the rented-computer minute allowance.

Update host workers before deploying the coordinator. Supporting workers advertise `computer:persistent` and accept `timeoutMs: null` to remove a shutdown timer. An older worker refuses the request as `computer_host_update_required`. The coordinator removes an existing timer on a supporting host without restarting the computer. Keep the coordinator and worker source compatible when recovering a release. Old coordinators can still stop persistent computers at the old lease deadline, so use a forward fix to preserve running work.

A host worker that runs a person's shell step with no start file and in an empty home advertises `computer:person-shell-4` (D-851; the earlier `computer:person-shell`, `-2` and `-3` are not enough: on `-3` a person's curl still read the bot's `~/.curlrc`). Until a host's worker is updated, the coordinator refuses the person's **Shell** on that host's computers with "This computer's host needs an update before you can run a command on it."; clicking, typing and the screen still work. The bot's own steps are unaffected, so the order of the coordinator and host rollouts does not matter for this change.

A person's own session (the Computer tab's Start a computer; before D-1091 Take over also started one, D-842) starts the bot's computer again, and its desktop's start runs the image's programs. Before D-849 that start ran `~/.local/bin/browse`, which the bot can replace, so the person's session ran the bot's code. Two things must be true before the coordinator starts a person's session on a host, and both fail closed:

- The host's worker advertises `computer:person-desktop`. Such a worker is told which start is a person's and checks the image first. The coordinator sends a person's session to no other host, and to no provider without the check (E2B included).
- The image the container will run carries the label `org.botroom.person-desktop=2` (D-851). The first D-849 image, labelled `1`, never reached ready and allowed an extension registered in the profile under browse's old id, so it is refused too. A stopped computer starts again from the host's current image when that image changed (D-716), so the image the worker checks is the rebuilt one. A container still running from an older image, or one the worker cannot inspect, is refused. Nothing starts and nothing runs in the guest.

Either refusal leaves the person's session waiting with "This computer's host needs an update before you can open the bot's computer yourself. The bot can still use it." The bot's own sessions are not affected. To roll out, update the worker (`workers/host/update-host-worker.sh`) and rebuild the image (`npm run build:computer-image`) on each host that runs bot computers: Workbox, MacBook and LinuxBox. On each host, as the account that runs the worker (`botcomputers` on a Linux host):

1. Update the worker.
2. Tag the current image as a rollback point, for example `podman tag localhost/botroom-computer:latest localhost/botroom-computer:pre-d851-<date>`.
3. Run `npm run build:computer-image` in the release directory, or `bash workers/host/build-computer-image.sh` where npm is not installed. The first run makes the host's key and prints the extension id.
4. Start one bot's computer, and check that `botroom-ready` passes and that `browse status` shows `chrome-extension://<that id>` connected.

Do MacBook first: its key and id are already in place (`nncoahacnodjpebmnipdbliehbhejfok`), and that check passed there on a separately tagged image (D-851). Then do the others. The first start of each existing computer on the new image pairs the extension again under its host's id, by itself. The coordinator can deploy before or after; until both steps are done on a host, its person's sessions stay refused. Whenever `workers/image` or `workers/protocol/computer-browse.ts` changes (for example, compact browser snapshots or form fill controls), rebuild `localhost/botroom-computer:latest` on each bot-computer host with the same four steps; deploying only the coordinator leaves hosts running the previous image's `browse` CLI.

The same two steps roll out Chrome's restart and the takeover containment (D-1090, D-1091). The image adds `botroom-contain`, `botroom-restarts` and the label `org.botroom.contain=1`; the worker adds `computer:contain` and the baseline file `computer-baselines.json` in its state folder. Until a host has both, takeover on it is refused with `takeover_update_required`. A computer that was running before the worker update has no baseline, so takeover on it is refused with `takeover_restart_required` until it is stopped and started again. After the rollout, check on each host: kill Chrome in a running computer (`podman exec <id> pkill -x chrome`) and read `botroom-ready` and `/tmp/botroom-chrome-restarts` inside it within 30 seconds, then take the computer over from the tab after a bot step that left a loop running (`scripts/spikes/s31-takeover.ts`, which records the S31 result).

## Rented computers retain time and spending limits

For rented computers, the first acquire persists a job deadline: the earlier of its caller deadline, the configured lease duration (20 minutes by default), and 50 minutes. Queuing, restart and retry do not move it. Input stops at 45 minutes or before the remaining cleanup reserve, whichever is earlier; status warns at 40 minutes. Idle leases are fenced and paused after 60 seconds or a shorter configured idle limit. Time spent while a person's card for a step on the lease's job is pending is not idle: a `cloud_action`, `secret_fill` or site-grant card that names the job keeps the lease and the computer running, and the idle limit starts again when the card is answered or expires. The lease deadline still ends it (D-654). A bot cannot end it either: its own `cloud_release` while such a card waits answers `status: 'kept'`, and the page stays for the answer; the owner's Stop still pauses it (D-685). Operations are bounded to at most 30 seconds and the time remaining. Pause reconciliation is best-effort and reports failures rather than claiming a confirmed stop.

Creation sets `lifecycle: { onTimeout: 'pause', autoResume: false }`. Resume uses memory restore and then `setTimeout` because `connect` only extends a timeout. Provider timeout is requested early (up to two minutes before the persisted hard boundary), reserving time for E2B's documented auto-pause retry window. E2B documents an exceptional filesystem-only fallback after repeated pause refusals: do not promise memory survived that event. Provider outages/behavior mean a hard physical shutdown cannot be guaranteed by this coordinator; the provider backstop is independent, and unconfirmed stops remain visible.

Botroom accounts resource milliseconds cumulatively across every active computer, including provisioning/checkpoint/pause work. Root accounting is shared by all copies and is capped at 50 minutes or a smaller configured root budget. Pausing/resuming, changing job IDs and restarting do not replenish it. Lifetime global budget usage is stored in the same ledger. Outstanding allocation reservations prevent concurrent oversubscription. A cancellation or exhausted allowance stops new inputs and triggers pause. Unknown provider state is charged conservatively through reconciliation, which can overestimate usage across downtime; this is not an invoice.

Set an independent spending limit in the E2B account before enabling compute. The adapter cannot verify that limit, current plan pricing, snapshot storage charges or account capacity.

## Retention and remaining integration gates

Copies pause on ordinary release, including successful work. This intentionally differs from the spec's delete-after-success path: the worker artifact collector does not yet collect cloud files, so deleting would risk losing them. No automatic cloud artifact upload or filesystem/browser merge is claimed. Four retained copies is the default bound; a fifth copy waits for owner cleanup. There is no timed deletion or promised 24-hour retention expiry. Delete retained state only after explicit owner confirmation through a separate owner-controlled operation.

Approved checkpoints are also retained rather than automatically deleting older snapshots. Each new publication needs owner approval; storage costs and cleanup still need an owner workflow. The spec's automatic latest-plus-previous pruning is not implemented. Do not silently delete snapshots from the provider console while their committed records can still be used for copies; disable dispatch and reconcile the ledger first.

Before enabling live work, the integration owner must demonstrate:

- Full-memory preservation of an inert process, file and uncredentialed browser across pause/resume on the actual account, including the provider's pause-refusal behavior.
- Two independent restored desktops from the same committed snapshot, unchanged primary activity during copy creation, and no reusable guest identities.
- Installed/pinned SDK compatibility, template envd ≥0.5.0, timeout lifecycle fields and snapshot name/ID listing after a deliberately lost response.
- Screenshot/control through the entitled bot integration, desktop/browser process readiness, private network behavior, actual account limits and storage charges.
- Artifact collection/retention UI, owner approvals, independent protected-browser execution and authenticated fenced stream/takeover support. None is supplied by this adapter alone.

SDK details checked against [computer use](https://docs.e2b.dev/use-cases/computer-use.md), [persistence](https://docs.e2b.dev/sandbox/persistence.md), [snapshots](https://docs.e2b.dev/sandbox/snapshots.md), [listing](https://docs.e2b.dev/sandbox/list.md), and the published [desktop 2.5.0](https://unpkg.com/@e2b/desktop@2.5.0/dist/index.mjs) / [base 2.56.0](https://unpkg.com/e2b@2.56.0/dist/index.mjs) implementations. The base-class `create.call(Desktop, snapshotId, options)` workaround avoids Desktop's unconditional Xvfb/XFCE startup; it is source-verified and fake-tested, not live-proven. Snapshot capture drops connections. The current adapter validates X/desktop processes but does not reconnect VNC or certify browser/auth readiness. Failures never trigger a blank replacement desktop.
