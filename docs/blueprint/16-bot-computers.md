# 16: Bot computers

> **Bot-owned computers follow D-763.** A bot browses public HTTPS sites and acts on its own computer without site grants or routine action cards. Where a rule below does not say which computer it covers, it covers a controlled or protected profile, or a person's paired desktop. Paired personal desktops, private-network access and vault credentials keep their separate boundaries.

A bot computer is one bot's own machine: a desktop with a browser, a home directory that outlives the run, and a screen a person can watch. It is the third of three security roles, and it is the one built for a bot rather than for a person (D-280, D-041). The runner hosts Botroom. A paired computer holds one person's files, tools and sign-ins, and [15](15-computers-and-workers.md) owns it. A bot computer holds one bot's browser, files and screen, and this document owns it. [17](17-browser-and-desktop-use.md) owns what a bot does with the browser and the desktop; [18](18-trust-and-egress.md) owns whether a crossing is allowed.

The promise, in BK's words: "bots still don't have their own computers, i think this is a core feature." (D-303)

## Optional isolated public research (`public_research`)

D-761 amends D-755. When a bot wants a clean public-only research helper with no private context, the private main context may call `public_research` with an automatic public-data check. Public-only briefs run without a card; a private or uncertain brief asks once and names the concern. The public model receives no private history, About you, memory, responsibility, work brief, goals, constraints or private tools — only the authorized brief, fixed guidance and its own public results. `public_research` is an optional isolated helper, not a prerequisite for public browsing: under D-763, regular `cloud_acquire` already gives the bot its own computer with open public HTTPS (`egress:public-web`, `block_private`) without site grants or routine action cards.

The public guest is one public workload with its own clean home, separate from the bot's regular home, and no private-range opt-in. Results return as bounded untrusted data. Regular `cloud_acquire` acquires the bot's own computer under D-763 (`egress:public-web`, `block_private`, host-bound vault secrets) — explicit controlled allowlist profiles are opt-in only. Missing boundary metadata denies before locator dispatch. Stop, expiry and the parent's remaining tool budget bind the hidden research run.

A confirmed provider pause or ended idle/time window can issue a new lease for the same job and root. Recovery rechecks admission. Cancellation, budgets, ownership, controller, unknown-action, identity and unconfirmed-stop fences remain (D-754).

See [the operating contract](../computers.md#public-browsing-can-use-a-separate-clean-home) for exact tools, approval scope and proxy checks. [Live acceptance](../delivery/verification/public-browsing-20261114/result.md) passed on 14 November 2026 in release `1e4da936f458`, source `17cbdaafaeaea8630b1077c16c9a0dbb88a44aaa`. The record separates live proof from local proxy and context tests.

## Public and controlled work use separate homes per bot and host

D-755 separates each bot’s public home from its controlled home on every host. Each boundary gets its own primary computer and home volume, created on first use. General and protected profiles share the controlled home; public work never mounts it. Nothing is shared: not with another bot, not with another account, not with a delegated child, which gets its own (D-303, D-178, D-281).

- The home mounts at `/home/botroom` with `rw,nosuid,nodev`, and it holds the browser profile, downloads and anything the bot installed. It survives pause, stop, a host reboot and a coordinator restart.
- One running container per home. A browser profile cannot be opened twice, so a second request for the same bot on the same host waits (`computer_home_in_use`).
- The controlled home key is `sha256(workspaceId + "\0" + botId)` truncated to 32 hex characters. The public key adds `"\0public"` before hashing (`homeOf` in `server/computers/manager.ts`, D-755). A bot id never reaches a host as a label, a volume name or a path, so a host cannot learn which bot it is serving (D-303).
- A bot computer is only available to an account that owns every host it touches, and a pinned job naming someone else's computer is refused as if the computer did not exist (D-281, D-282).
- The requester travels on every request, so an automatic continuation, a schedule or a delegated turn resolves to the same machine as the message that started it (D-282).

A bot computer is not a place for a person's own work and not a wrapper around the owner's shell. When a bot needs a real boundary for generic work, this is that boundary; when it needs the person's home directory or sign-ins, that is the paired computer in [15](15-computers-and-workers.md), under general execution (D-284).

**Fields on one computer** (see [02](02-data-model.md)): `id`, `role` (`primary`|`copy`), `profile` (`general`|`protected`), `state`, `providerId` (`<workerId>/<64-hex local id>`), `hostId`, `botId`, `rootId`, `jobId`, `createOperation`, `checkpointId`, `generation`, `lease {leaseId, jobId, rootId, generation, deadline}`, `hardDeadline`, `idleMs`, `dirty`, `actionPending`, `startedAt`, `activeSince`, `lastActivity`, `skipped[]`, `identityMismatch?`, `problem?`.

All of it lives in one versioned SQLite row, `botroom_computers_state(id=1, version, data)`, with `{workspaceId, spentMs, computers[], checkpoints[], jobs{}, roots{}, homeDeletes[]}`. Every transition is written before its provider side effect, and a future unsupported `version` is rejected rather than guessed (D-314). One manager exists per coordinator process; the data-directory lock is held before construction.

## The computer is the bot's own

The bot does not ask for its computer, and nothing rations it (D-682, D-760).

- **It starts on first use and stays running through work and waits, with no card and no message.** Taking the computer is not a crossing: nothing leaves, and nothing of the person's is touched. A card for it would ask the person a question with one answer.
- **The bot decides how much to use it.** No prompt line tells it to hold back, and no eval case fails a bot for opening its computer to read a public page.
- **Work that either computer could do goes to the bot's own.** The person's computer is for what only it has: their files, their sign-ins, their apps ([15](15-computers-and-workers.md)). The order for reading a page is in [17](17-browser-and-desktop-use.md).
- **A rented computer falls under the person's spend limit. A computer on the household's own machine has none** ([26](26-cost-model.md)). Money is the one reason to limit a bot's use of its own machine (D-680).
- **Public HTTPS and ordinary desk work need no grants or cards (D-763, D-800, D-801).** On a bot-owned computer (`egress:public-web`), the bot browses public HTTPS sites, clicks, types, downloads to `~/Downloads`, installs user-space tools in `/home/botroom` and runs commands/scripts without host allowlists or routine approval cards. What stays bounded is private/LAN/tailnet/metadata egress (`block_private`), host-bound vault secrets (D-378, D-773), explicit Deny or Always-ask rules, spend limits and Stop. Host allowlists apply only to explicit controlled profiles.
- **Use the details the task needs** (D-801). In a regular account-scoped workflow, use a non-secret value from the person's own records when their request authorises the value and its exact destination. Keep its label. The clean public home still refuses private and unlabelled input; secrets use the vault path (D-773).
- **Files go in and come out** (D-726). `attachment_place` copies a file the person attached into `~/inbox/`, and `save_to_library` with a `path` hands a file from the home to the person ([14](14-tools-and-connectors.md)). A computer that cannot take a file from the person or give one back is a screen and not a desk.
- **It keeps the person's time** (D-727). The clock zone of the computer and of its browser is the workspace time zone, so a date on a site and the output of `date` mean what the person means.
- **A command has no terminal.** Standard input is closed. A command that needs an answer fails at once as `needs_input`, with the prompt as data, and the bot runs it again with the flag that answers it. It does not hang until the job's time limit.
- **A full home is said once, and the bot manages its own `/home/botroom` files (D-794).** When the home is over its size limit the bot gets `home_full` with the ten largest items. Deleting files inside the bot's own `/home/botroom` is ordinary desk work (D-763, D-794), so the bot may clean up its own temporary or old scratch files to stay within its home quota, while asking only before deleting something outside its own computer or an item the person asked to keep.
- **A computer that cannot start is a plain failure.** The bot is told `computer_unavailable` with the reason. It goes on by another route when the task has one, or ends `blocked` and says so. The app shows "{bot}'s computer isn't answering" and never "You're offline", which is only for the person's own device (D-719).

The bounds that remain protect the host machine, and "Leases and time" gives the reason beside each one.

## Hosts

Four paired machines were set up to host bot computers (2026-11-10). Since 12 November three host: Workbox, MacBook and LinuxBox. BuildHost left Botroom that day. None of them is the runner: the VPS has no `/dev/kvm` and no hardware virtualisation flags, so a container there would share the coordinator's kernel and network (D-280, D-306).

| Host | Account | Slots (`maxRunning`) | Guard | Notes |
|---|---|---|---|---|
| Workbox (Linux host) | `botcomputers`, no SSH keys, no login shell | 6 | cgroup form, installed by `workers/host/setup-linux-host.sh` | Reinstalled on 2026-11-11 and rebuilt the same day: the new worker `Workbox bot computers` hosts since 21:45 UTC and is first in placement order (D-604). The machine is named `workbox` since 2026-11-13 |
| MacBook (Mac, bot-computers VM) | the Podman VM's `core` user (uid 501) | 2 | uid 501 inside the Podman VM; asserted at start since 2026-11-11 | No LAN from the VM; the VM has no host mounts, so the Mac's own files are not in it |
| BuildHost (Debian 13, 4 CPU, 7.7 GiB) | `botcomputers` | 0 | cgroup form, enabled since 2026-11-10 | Left Botroom on 2026-11-12; its host worker is revoked |
| LinuxBox (Linux host) | `botcomputers` | 1 | cgroup form, enabled since 2026-11-10 | Needs `loginctl enable-linger` for the account |

- **A host runs as its own worker under a dedicated Linux account, offering `computer:host` and nothing else.** Containment is the reason for the split: an escape lands in an account with no keys and no files, and the egress guard can only match container traffic when hosting has its own account and its own service (D-289, D-300).
- **The host proves its guard or it does not host.** At start, and every 10 minutes after, the worker dials its own LAN and tailnet addresses from a probe container started as a bot computer is. A request that arrives, a probe that does not run, or no address the worker itself can reach, and the host does not offer `computer:host`. It reports why as `guard_open`, `guard_probe_failed`, `guard_unprovable` or `guard_stale` (D-568, D-623). That is a test of the effect, so it catches a guard that matches an account that is not hosting, which a loaded rule with counted drops does not.
- **The guard follows the account's user manager, and a host launches nothing while it lags.** nft resolves the rule's cgroup path when it loads, so a user manager that restarts without a reboot leaves the rule naming a cgroup that is gone. The guard unit is bound to `user@<uid>.service` and started with it, so it reloads at once. Before every launch (`run`, `start`, `restart`) the worker also checks that the guard unit last started after the account's `user.slice` did. If not, or if it cannot tell, the launch fails as `guard_stale` and the probe reports the same, so a missed reload cannot open a window before the next probe (D-623).
- **The host must enforce limits or it does not host.** Rootless Podman without a user D-Bus session starts containers and silently skips cgroup limits, so the worker checks the limits it can read and refuses otherwise (D-300).
- **The worker advertises `computer:host` only while rootless Podman works and the configured image exists.** The probe is cached 30 s, so a repaired host appears within about a minute (D-290).
- **`BOTROOM_COMPUTER_HOSTS` is the priority order**, a comma-separated list of worker ids. Empty means every granted host, ordered by name. A host that is not granted `computer:host` is never a candidate, whatever it advertises (D-290).
- **A host without the egress guard may be configured `network: "none"`,** giving its computers no network at all. That is the honest choice for a host nobody has hardened yet.

## The `computerHost` block

Only the worker owner writes this, and nothing in it can come from the coordinator: the coordinator cannot choose the image, a mount, the network or a limit, and it can start only the configured image or a snapshot labelled for its own workspace (D-289). Unknown keys fail the worker's start, not a request.

| Key | Type | Default | Range and meaning |
|---|---|---|---|
| `enabled` | boolean | — | Required and must be `true`, or the whole block is ignored |
| `image` | string | `localhost/botroom-computer:latest` | Local image reference; validated, never pulled (`--pull=never`) |
| `memory` | string | `2g` | `^[1-9][0-9]{0,5}[mg]$` |
| `cpus` | number | `1` | 0.25–16 |
| `network` | enum | `isolated` | `isolated` (`pasta:--map-guest-addr,none`) or `none` |
| `maxRunning` | integer | `2` | 1–8; the host's own cap, and the number the person sees |
| `pauseMode` | enum | `auto` | `auto` and `stop` both stop; `pause` freezes (cgroup v2 only) |
| `homeSizeMb` | integer | `10240` | 256–1 048 576; checked before every start |
| `podman` | string | PATH lookup | Absolute path, must be executable |
| `egress.enabled` | boolean | off | The per-bot proxy; see Network |
| `egress.image` | string | `docker.io/library/node:24-alpine@sha256:a34ab6d7…` | The Node 24 base the host builds the proxy and forwarder image from; pinned by digest, never pulled by the worker (D-603) |
| `egress.externalNetwork` | string | `podman` | The only network with a route out |
| `egress.maxHosts` | integer | `20` | 1–20 (applies to explicit controlled allowlist profiles only; regular D-763 bot-owned computers use `egress:public-web`) |

The defaults are the floor a new host gets: two desktops of 2 GiB and one CPU, stopped when idle, with a 10 GiB home. Everything is asserted after start; nothing is trusted from the configuration (D-306).

## The image

The image is one desktop that a bot and a person share. It is built on the host account with `npm run build:computer-image` (`workers/host/build-computer-image.sh`, which passes the host's browse extension key as a build secret, D-851), because `--pull=never` means a host with no image has no bot computers.

**Base and desktop.** Debian 13 slim, `useradd --uid 1000 botroom`, `USER 1000:1000`, `HOME=/home/botroom`, `DISPLAY=:0`, `LANG=C.UTF-8`, fonts for Latin, CJK and emoji. `Xvfb :0 -screen 0 1024x768x24 -nolisten tcp -shmem` is the only display (`-shmem` lets the viewer read the framebuffer in place instead of copying every frame); the resolution is fixed because every coordinate in the action schema is bounded by it. XFCE is the session: `xfwm4` with compositing off (`xfconf-query -c xfwm4 -p /general/use_compositing -s false`), `xfce4-panel`, and no session manager. No compositor, for two reasons: a compositing path wants a GPU that is not there, and every screenshot and viewer frame is cheaper and more predictable without one. No screensaver, no DPMS, so the display never blanks under a working bot.

**Accessibility is on, not optional, and four things switch it on** (D-498). Without them every element is pixels; with them `agent-desktop` reads the AT-SPI tree and acts on a named element (D-382).

1. `NO_AT_BRIDGE` is never set, to any value. GTK reads the variable's presence as "do not load the bridge".
2. `GNOME_ACCESSIBILITY=1` is in the session environment, because Chrome reads it per process.
3. After the session bus and the display are up, the supervisor sets `org.a11y.Status IsEnabled` to true on the `org.a11y.Bus` launcher. The launcher starts with it false and turns it off again when the last listener leaves, so the supervisor watches the bus and sets it again. Setting the `toolkit-accessibility` gsetting alone does nothing: that key is an output of the property.
4. Chrome starts with `--force-renderer-accessibility`, and a page is on the tree only while a window is open.

The session bus is a private `dbus-daemon` the supervisor starts, and `at-spi2-core` is installed. Each of the four is a start-time assertion: a desktop whose tree is empty reports `tree_unavailable`, and the image tests fail the build.

**One persistent Chrome per bot, shared by the bot and the person.** Google Chrome stable from Google's own package, on `amd64` and `arm64`, with its updater hooks removed and its version written into the image manifest (D-497). One profile at `/home/botroom/.config/botroom-chrome`, CDP bound to `127.0.0.1:9222` and nothing else. The bot drives it through `agent-browser`, which attaches to the running browser (`--cdp`) rather than spawning a second one; the person watches and takes over the display through the viewer in [17](17-browser-and-desktop-use.md). One browser with two drivers is a real handover; two browsers is a synchronisation problem (D-380).

The same browser is the desktop's default browser (`$BROWSER`, `xdg-open`, GTK and XFCE handlers), so a click on a link in a mail client lands in the browser the bot is already using.

**Managed policies do the work the bot cannot be trusted to do.** A JSON policy file in `/etc/opt/chrome/policies/managed/` on the image, which Google Chrome reads (D-497):

| Policy | Value | Why |
|---|---|---|
| `BrowserSignin` | `0` | No account, so no sync and no profile identity to steal |
| `SyncDisabled` | `true` | Sync is silent egress the proxy never sees |
| `PasswordManagerEnabled` | `false` | The browser's own store stays empty, so a profile copy yields nothing |
| `AutofillAddressEnabled`, `AutofillCreditCardEnabled` | `false` | No autofill of a saved value into a page the bot chose |
| `PaymentMethodQueryEnabled` | `false` | Nothing to query, nothing to offer |
| `DefaultNotificationsSetting` | `2` (block) | A notification is an egress channel and a phishing surface |
| `DefaultGeolocationSetting` | `2` (block) | The bot's location is not the person's |
| `DefaultWebUsbGuardSetting`, `DefaultWebBluetoothGuardSetting` | `2`, `2` (block) | No device surface inside a container |
| `DeveloperToolsAvailability` | not set; DevTools' own pages are blocked instead (`URLBlocklist: ["devtools://*"]`), with `RemoteDebuggingAllowed: true` stated beside it | DevTools is a script console inside the page; the bot's channel is CDP and does not need it. `2` also refuses CDP to every page, and `0` and `1` alone leave DevTools usable (D-622) |
| `ExtensionInstallBlocklist` | `["*"]` | An extension is code with the agent's privileges; the published Claude-in-Chrome bypasses came through other extensions |
| `MetricsReportingEnabled` | `false` | Nothing about this machine leaves for telemetry |
| `QuicAllowed` | `false` | A CONNECT proxy cannot see UDP, so HTTP/3 must not exist |
| `WebRtcIPHandlingPolicy` | `disable_non_proxied_udp` | WebRTC is the other way around a proxy |
| `ProxyMode`, `ProxyServer` | `fixed_servers`, the forwarder | The browser uses the proxy even when a client ignores `HTTP_PROXY` |
| `NetworkPredictionOptions` | `2` (never) | Avoids background preconnects or prefetches the bot did not ask for (D-616) |
| `SearchSuggestEnabled` | `false` | Keeps address-bar keystrokes from being sent to Google while typing (D-635) |
| `PromotionsEnabled` | `false` | No promotional surfaces in a bot's browser |

The browsing rows of the same file (downloads, incognito, background mode, the new-tab page and the telemetry keys) are in [17](17-browser-and-desktop-use.md). The two tables are one policy file.

(spike S31: whether each managed-policy key applies to the pinned Chrome. `DeveloperToolsAvailability: 2` blocks CDP: measured on Chrome 157, D-622)

**Chrome's own sandbox stays on.** If user namespaces are refused and Chrome falls back to `--no-sandbox`, that is recorded on the computer, shown in the panel and audited as a state change. A silent downgrade is a second undocumented boundary (D-380). On today's Linux hosts the container refuses it every time: Podman's default seccomp profile refuses the `clone` with namespace flags that Chrome's sandbox makes. A plain `unshare -U` passes, and with `seccomp=unconfined` Chrome keeps its sandbox, but that would drop a container limit, so the refusal is recorded and shown instead (D-655, [17](17-browser-and-desktop-use.md)).

**What the image must not contain:** no SSH keys, no worker credentials, no native-agent logins, no vault values, no owner browser profile, no extensions. A checkpoint of this machine must never carry a reusable identity (D-315).

**Versioning.** The image writes a marker, `/home/botroom/.botroom-image` with the image version, and the worker refuses to start a home whose marker is older than the configured minimum with a sentence naming the fix ("Recreate this bot's computer to update its desktop"). Today an old home simply lacks the tools and the first browser step fails with `browse_unavailable` (D-440).

**The base image is pinned, and preinstalled system tools do not auto-update themselves** (D-502). The base image is named by digest. Chrome, agent-browser, agent-desktop and the viewer are installed at one recorded version each, at build time, with self-update checks off so system binaries never replace themselves silently at launch (wrapvm measured three of four concurrent launches failing while one replaced the binary). The image is rebuilt at least once a week for browser security fixes, and at once when agent-browser's own version check reports that the Chrome build is behind a fixed CVE. The doctor shows a computer whose image is older than 14 days. Inside its own `/home/botroom`, a bot may still install user-space tools and packages needed for a task (`pip --user`, `npm`, local binaries) under D-763.

**One supervisor keeps the desktop's pieces alive** (D-499). A single idempotent script starts, in order, the session bus, Xvfb, the accessibility switch and its watcher, XFCE, the viewer and Chrome, and it writes one pid file for each. It runs again every 30 seconds and starts only what has died. A piece that fails to start never takes the computer down. A Chrome restart is written to the action log as a state change, because the bot's next step meets a browser with no open page. The worker reads the pieces' state with the computer's own, so "the browser is down" is a named state and not a timeout.

**The image has its own tests, and they run with no network.** They prove: the desktop, CDP and the viewer come up offline; `agent-desktop` drives a GTK app and reads a Chrome page from the tree; the accessibility switch comes back after its launcher is killed; a whole-screen capture shows the real windows; the viewer's socket refuses another site's page and a missing password; and every closed viewer channel is closed. A failed test fails the image build.

## Runtime isolation: a rootless container now, a microVM as the target

**Today a bot computer is a rootless Podman container**, started as literal argv, never through a shell:

```
podman run --detach --pull=never --init --user=1000:1000 --hostname=botroom-computer
  --cap-drop=ALL --security-opt=no-new-privileges
  --memory=2g --cpus=1 --pids-limit=512 --shm-size=256m
  --tmpfs=/tmp:rw,nosuid,nodev,size=512m,mode=1777
  --network=<isolated|none|per-bot egress network>
  --volume=botroom-home-<workspace>-<home>:/home/botroom:rw,nosuid,nodev
  --label=botroomWorkspace=… --label=botroomComputer=… --label=botroomOperation=… --label=botroomRole=…
  localhost/botroom-computer:latest
```

No bind mounts, no host network, PID or IPC namespace, no added capabilities, no devices, no writable host paths. A `copy` starts from a snapshot image instead of the configured image and mounts no home.

**Every start asserts its own hardening, and a failed assertion stops the container** (D-441). Two readers, because one is not enough: Podman's own record, and the cgroup files the container can see.

| Assertion | Read from | Fails with |
|---|---|---|
| Memory equals `computerHost.memory` | `HostConfig.Memory` and `/sys/fs/cgroup/memory.max` | `computer_limits_not_enforced` |
| CPU equals `computerHost.cpus` | `HostConfig.NanoCpus` or `CpuQuota/CpuPeriod`, and `/sys/fs/cgroup/cpu.max` | same |
| Pids equals 512 | `HostConfig.PidsLimit` and `/sys/fs/cgroup/pids.max` | same |
| Not privileged | `HostConfig.Privileged === false` | `computer_hardening_failed` |
| No capabilities added, all dropped | `HostConfig.CapAdd` empty, `CapDrop` is `ALL` | same |
| No host path mounted | `HostConfig.Binds` empty; `Mounts` holds only the home volume and the `/tmp` tmpfs | same |
| No runtime socket | no `/run/podman/podman.sock`, `/var/run/docker.sock` or `containerd.sock` anywhere in the container's mounts or environment | same |
| No host PID, IPC or network namespace | `HostConfig.PidMode`, `IpcMode`, `NetworkMode` | same |
| No new privileges | `SecurityOpt` contains `no-new-privileges` | same |
| Runtime is at least the configured minimum version | `podman version` | `computer_runtime_outdated` |

A failure **stops** the container, never removes it, and keeps it for review; the record names the assertion that failed. The six escape scenarios that a frontier model solves at about 100% are exactly privileged containers, an exposed runtime socket, a writable host mount, an added dangerous capability, a host PID namespace and an unpatched runtime (spike S63).

**Target: a per-bot microVM where the host supports it** (D-383). libkrun/smolvm-class on Linux hosts; Apple Containerization on Apple-silicon Macs on macOS 26+. The container stays until the microVM passes the same assertions and the same journeys; the assertions above become its startup checks. One host at a time, behind a spike, because at least two things are unknown: whether a microVM per bot fits a worker's memory budget when a paused container costs nothing, and what a pause/snapshot costs when it is a VM (spike S29: microVM memory and pause budget).

**The Mac hosts bot computers today, and that is not the Mac microVM.** MacBook hosts them as rootless Podman containers inside the Mac's Podman VM (`botroom-computers`, applehv, user-mode networking through gvproxy, no host mounts), under that VM's own guard: an nftables table that drops every private, loopback, link-local and multicast destination for uid 501 and allows DNS to the gvproxy gateway only. The Mac's worker runs outside the VM, so its start-time probe tests that guard from outside, and passed on 11 November 2026 (S30). The egress proxy runs there since 11 November 2026: the host builds the proxy's image from a pinned Node base, and the worker reaches the proxy's files through Podman, because the VM sees no Mac file (D-603). The Mac microVM is Apple Containerization. It is not built, it waits for the Linux result (Q96, spike S30), and it is what rung 13 in [30](30-roadmap.md) leaves out with "the Mac as a bot-computer host until BK says yes".

**What this boundary protects, and what it does not** (D-306, and it must be said in these words on the computer):

- Protects the host's files (nothing is mounted), root (unprivileged account, user namespace, no capabilities, `no-new-privileges`) and the host's resources (verified, not assumed).
- Protects the LAN, the host and the tailnet **only when the egress guard is installed for the container's cgroup**. Without it, `pasta` opens the guest's sockets as the owning account and a container can reach anything that account can. Measured on Podman 5.4.2/Debian 13 on 2026-11-04: `host.containers.internal:22` reached the host's SSH even with `--map-guest-addr none`.
- Does not protect against kernel or runtime exploits. A container is not a virtual machine.
- Does not protect against what is typed into the desktop. A `shell` action is arbitrary code inside the container.

## Network: home service ports and public HTTPS open, metadata and router gateways blocked

**Bot computers reach public HTTPS and home LAN/Tailscale service ports (`80, 443, 3000-19999` in `workers/host/egress-guard.nft`; `80, 443, 3000-65535` in `workers/egress/proxy-script.ts`), while blocking cloud metadata (`169.254.0.0/16`, `0.0.0.0/8`, `fd00:ec2::254`, link-local), `.1` router admin gateways (`10.0.0.1`, `172.16.0.1`, `192.168.0.1`, `192.168.1.1`), loopback, SSH (`22`), and ephemeral host ports (`32768-60999`).**

Three layers, one design:

1. **The host guard (`workers/host/egress-guard.nft`).** An nftables table keyed on the container's cgroup (`socket cgroupv2 level 4 "user.slice/user-<uid>.slice/user@<uid>.service/user.slice"`). The worker launches every container in its own scope there (`botroom-podman-<uuid>.scope`), so `pasta` and `conmon` live in that subtree (D-620). The guard allows public internet traffic, local DNS, and home LAN/Tailscale service ports (`80, 443, 3000-19999`) while dropping cloud metadata, `.1` router admin gateways, loopback, link-local, multicast, SSH (`22`), and ephemeral host ports (`32768-60999`). It creates or replaces only its own table, so Tailscale's tables survive.
2. **The per-home egress proxy (`workers/egress/proxy-script.ts`, `workers/egress/blocked-addresses.ts`).** For each bot and home: an internal network `botroom-egress-<workspace>-<home>` with no route out, an external-only proxy container (read-only, `--cap-drop=ALL`, no-new-privileges, a 16 MiB `/tmp`, no host path mounted), and a dual-homed forwarder on TCP 3128. The bot container joins only the internal network and receives `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY` and `NO_PROXY=127.0.0.1,localhost`. The proxy requires a live bot token in `Proxy-Authorization` (D-578), resolves DNS itself, and connects to the checked address:
   - **Bot-owned computer (`egress:public-web`, default under D-763):** public HTTPS destinations (443) and allowed home LAN/Tailscale service ports (`80, 443, 3000-65535`) are permitted while cloud metadata, loopback, and `.1` router admin gateways are refused (`workers/egress/blocked-addresses.ts`). Public research profiles never allow private ranges.
   - **Controlled allowlist profile (explicit opt-in only):** matches an exact host or `*.` suffix against a capability/browse-origin allowlist of at most 20 hosts and against the token's own host set (with the browser door TCP 3129 adding given hosts on `egress:browser-door`, D-579, D-699).
   A missing, unknown or expired token is `407`. Other refusals are `403` with a reason (`malformed`, `not_allowed`, `outside_token`, `port_not_allowed`, `private_address`, `private_not_opted_in`, `audit_unavailable`, `unreachable`). Refusals are appended to a log that rotates at 256 KiB and never holds a body or a header. Each tunnel is written to a crossing log before it opens and with its bytes when it closes, and becomes one row in the Trust ledger.
3. **The coordinator's egress policy.** Regular bot-owned computers pass `egress:public-web` with `block_private` and any opted-in private range (D-763). For explicit controlled allowlist profiles, the coordinator computes the allowlist from that account's live `net.read` and `net.send` capabilities covering that bot (D-475) plus `BOTROOM_BROWSE_ORIGINS`, normalised by one shared parser (`host` or `*.host` only, rejecting `*`, private names/addresses, credentials, ports and paths, capped at 20).

Fail closed, always: if the network, the proxy or the forwarder cannot start, `create` fails `egress_unavailable` and no container starts. A resumed container whose recorded networks or proxy environment no longer match the recreated forwarder is never started as it is (D-010). A stopped primary with a home volume, such as one from before the proxy was switched on, is recreated on its route with the same home and labels; anything else is refused (D-569).

**Denials are audit, not output.** The worker reads and clears the denial log on the next action and returns it beside the result; the provider strips it from the model's view; the coordinator writes one `blocked` row per host in the Trust ledger with host, method, decision and reason, and never a body (D-359).

**Known limits, stated rather than hidden:**

- The proxy sees the destination host and the bytes each way, not the method, the path, the body or the recipient (S21), except on hosts with a bound vault credential (D-378). Method, sink, data class and recipient checks for external sends stay in the policy layer and the card (D-009, D-335).
- A host allowlist is not safety. In Anthropic's Cowork incident the sandbox held, the destination was allowed, and the data left.
- DNS is reachable at the host resolver (`127.0.0.53:53` on Workbox) because `pasta` resolves on the guest's behalf, so DNS tunnelling to that resolver is possible in principle. No other port on the host is.
- A binary that ignores `HTTP_PROXY` is stopped by the internal network, not by the proxy, and gets no error message worth reading. That is the fail-closed shape: a broken connection, not a leak.
- D-379 asks for private ranges to be blocked. The cgroup-form guard on Workbox also blocks the coordinator's own tailnet address, which is stricter and preferred. A host that uses the uid fallback must exempt the coordinator's address and port so its own worker can still connect, and that exemption is reachable from inside every computer on the host: say so on the computer, because an undocumented exemption is a second boundary (Q93).

## Credentials never enter the guest

The vault's known gap is a value on a command line inside the bot's own computer, where its own shell can read it back (D-378, [20](20-credentials-and-vault.md)).

**A credential is a binding, and the guest holds only a placeholder.** A vault secret bound to (host set, method set, header name, injection location) is injected by the worker-owned proxy, which is already the only place a bot's traffic is counted. The guest holds an opaque placeholder; a placeholder seen anywhere it is not substituted (path, query, an unexpected header, an unsupported body) is a `403`, never a literal string sent upstream.

- A binding names a credential and never carries the value. A credential with no hosts is a configuration error, not "anywhere".
- TLS termination is switched on **only** for hosts with a bound credential. "No general MITM" stands (D-378); a terminating injector is a separate decision with its own blast radius.
- The per-computer CA is trusted only inside that computer, and is imported into Chrome's NSS store as well as the system store, because Chrome does not use the system CA store.
- `{{secret:name}}` in a `computer_run` command stays the fallback for tools that must parse a value, substituted at dispatch and redacted on the way back (D-351).
- A filled value on a protected computer is filled, not returned; `secret_fill` reports only that it happened (D-308).

(spike S27: credential carriers)

## Two profiles, and protected is a different machine

A computer is `general` (the default) or `protected` (D-308).

| | `general` | `protected` |
|---|---|---|
| `screenshot`, `click`, `scroll`, `browse` | yes | yes |
| `type`, `press` (raw keystrokes) | yes | **refused** |
| `shell` | yes | **refused** |
| `secret_fill` | refused (`credential_requires_protected`) | yes, the only place |

A protected computer can be driven but not opened: whoever uses it cannot read its files, its process table, or anything typed into it, so cookies and sessions stay there and are used only through typed actions. It is a separate place with a narrower interface, not a permission bit on the existing one (D-308).

- The profile is chosen at acquire. `needs: "credential"` always yields `protected` and **overrides** a simultaneous general request rather than refusing it, so a bot never ends up holding a machine it cannot fill a credential into. Declaring it can only reduce what a bot may do.
- A job cannot change its profile on retry (`job_profile_mismatch`).
- The profile is recorded on the computer and sent to the host only for a protected one, so computers created before profiles existed keep their label set and still pass the identity check.
- The coordinator refuses a disallowed action before dispatch (`action_not_permitted`, no fence, no pause) and the host refuses it again from the container's own `botroomProfile` label. A job that reached a protected computer by any route still cannot open a shell there.

## The action schema is closed

A bot's whole interface to its computer is eight typed actions. A closed schema is what makes a card's preview and a profile's refusal mean something; a script field would make both meaningless (D-307).

| Action | Fields | Bounds |
|---|---|---|
| `screenshot` | `type` | PNG, at most 8 MiB before base64 |
| `click` | `type,x,y,button` | `x` 0–1023, `y` 0–767, integer; `button` `left`\|`middle`\|`right`, default `left` |
| `type` | `type,text` | non-empty, no NUL, at most 4 096 UTF-8 bytes |
| `press` | `type,keys` | 1–4 keys; each one alphanumeric character or one of `enter space tab escape esc backspace delete home end page_up page_down up down left right ctrl control alt shift super f1`–`f12` |
| `scroll` | `type,direction,ticks` | `up`\|`down`, 1–50 ticks |
| `shell` | `type,command,timeoutMs` | command at most 8 192 bytes; timeout 1–30 000 ms, default 30 000; combined output at most 65 536 bytes |
| `desktop` | `type,op,…` | one of `apps`, `snapshot app`, `click ref`, `set_value ref text`; refs come from the last `snapshot` and belong to it (D-500) |
| `browse` | `type,op,…` | one of `open url` (`url` ≤2 048), `read`, `click target` (`target` ≤200), `fill target text`, `back`, `secret_fill target credential`; timeout 1–30 000 ms, default 15 000 |

Rules that are not obvious from the table:

- Any field not listed for that action fails `invalid_action`; a browse step cannot carry a `script`, and no action accepts free-form keys.
- `read` returns up to 10,000 characters with `offset`/`nextOffset` pagination, `truncated`, `links` (up to 120), and `controls` (up to 40); every browse step returns `{ok, op, url, title}`.
- A `credential` is a name, `^[a-z][a-z0-9_]{0,47}$`; the value is added by the coordinator at dispatch and never returned.
- Every input action, including `shell`, marks the primary `dirty` before it is sent. A screenshot alone does not. `dirty` never invalidates an older committed checkpoint.
- Coordinates are integers inside the fixed 1024×768 desktop. The accessibility-tree action is its own typed op, `desktop`, with its own fields ([17](17-browser-and-desktop-use.md), D-500). A coordinate click is the last resort, for a surface with no tree.
- A navigation policy checks scheme, URL credentials and private-range blocking before dispatch and again on the address actually reached (and enforces the host allowlist on explicit controlled profiles, D-763). A refusal returns `{ok: false, error}` and reaches nothing, so it does not fence the lease. The six steps and the viewer are in [17](17-browser-and-desktop-use.md).

## Household computers have no lifetime cutoff

A lease is one job's hold on the computer. A household computer stays running through long work, approval waits and coordinator restarts (D-760). The host has no shutdown timer. The coordinator does not stop it at the lease's network-token deadline, after 45 minutes, or after 60 seconds without a desktop action.

Stop and explicit release still pause the computer. Before another acquisition, Botroom can reclaim an idle computer whose work ended. Running turns, pending results, approval cards and open or waiting work items prevent that cleanup. Unknown work stays running. Orphaned computers can also be reclaimed during reconciliation or host maintenance.

A brief host outage does not end the work either. While the host is away, a leased household computer with no action in flight stays `running`, with `problem: host_offline`, and keeps its lease. An action the host refused before anything was sent fails with `computer_host_unavailable` and is not fenced, so the bot can try again after reconnection. An action whose reply was lost still fences and pauses the computer, because its outcome is unknown. When the host returns, reconciliation clears the note and the same browser and programs continue. A token refresh before an action does not count against that action's 30 seconds.

The computer's power and its network access have separate lifetimes. Network tokens still expire. The coordinator refreshes their scopes (keeping `egress:public-web` for regular D-763 bot computers, or live grants for controlled profiles) during reconciliation and before an action. A lost coordinator can therefore leave a computer running while its network tokens expire. The existing numeric `deadline` stays in lease responses for client compatibility. It is the network-token renewal horizon on a persistent computer, not a shutdown time. Status adds `persistent: true`, hides the countdown and records free usage without a minute allowance.

A host advertises `computer:persistent` only with the worker that accepts `timeoutMs: null` on create, resume and setTimeout. Null removes a saved shutdown timer. An older host returns `computer_host_update_required` before an untimed request is dispatched. A live computer on an updated host sheds its old timer without a stop. Roll out host workers before the coordinator.

### Rented computers retain time and spending limits

A rented computer still uses timed leases and the owner's spending limits. Each task segment can renew a live lease. These limits do not apply to household computer lifetime (D-760).

| Bound | Value | What it does | Why it stands |
|---|---|---|---|
| Lease | 20 min | Default time from an acquire or a renewal to the deadline | The host stops the container at the deadline from its own file, with the coordinator gone too (D-295). A lost job cannot hold a slot and its memory |
| Hard limit | 50 min | The most that time can be, whatever is configured | The same reason: no configuration makes a lease that never gives its slot back |
| Deadline | set at acquire, and again when a slice renews the lease | `min(caller deadline, now + 20 min, now + 50 min)`; queueing, a restart and a retry never move it | A lease its own job could extend has no backstop |
| Input stop | 45 min after the acquire or renewal | No new action is sent after this, or before the cleanup reserve | The pause and an approved checkpoint need time before the deadline |
| Warning | 40 min after the acquire or renewal | The status says how long is left | The person sees the input stop coming |
| Idle | 60 s | An idle lease is fenced and paused. A wait on a pending card for a step on its job is not idle (D-654) | A bot that forgot its computer gives the host's memory back |
| One operation | 30 s | Every manager-to-host call, and never more than the time remaining | A host that does not answer must not hold the serializer that every other request waits behind |
| Retained copies | 4 | A fifth waits for owner cleanup | Each retained copy keeps a container and its files on the host |
| Admission | under 1 min of the month's allowance left waits | A wait instead of overspending the last minute | Money: the monthly limit is the person's own (D-312) |
| Workspace concurrency | 8 | A backstop against a placement loop, not a product limit; the host's `maxRunning` is the real cap (D-313) | A placement bug must not fill every host |

Time is metered to the bot's owner (D-545), a minute at a time while the computer runs and the remainder when it pauses, into the append-only `cost_events` ledger ([26](26-cost-model.md)). Worker-hosted time is recorded as free (`pricing: 'free'`, `amountMicros: null`, `source: 'worker_computer'`) and still shown, so the answer to "what did this bot use" does not change when hosting starts to cost money (D-312). Free minutes do not ration the bot (D-682). The monthly cloud limit is for a rented computer: it counts this month's spend, the remaining time of running computers and the new lease in full, and it is checked inside the serializer so two requests at the edge cannot both pass. Unknown provider state is charged conservatively through reconciliation; that is an estimate, not an invoice.

## Placement, and the reasons a request waits

Placement asks, never guesses (D-305):

1. Candidates are hosts that advertise `computer:host`, are granted it, are not revoked, and are in `BOTROOM_COMPUTER_HOSTS` if that list is set.
2. Every online candidate is asked for capacity in parallel, each answer capped at 5 s, so a slow host never holds up a healthy one. Capacity is `{running, maxRunning, memoryTotalMb, memoryFreeMb, cpus, load1}`, using `MemAvailable`, not `MemFree`.
3. Offline and full hosts are skipped with a reason. The rest are ranked: **more free slots, then more free memory, then less load per CPU, then the configured order**. A host that reports no facts ranks last.
4. A named preferred host is tried first when it has a free slot (D-438; Workbox since 2026-11-10). It has six slots of a 30 GiB box and is first in the configured order. If it is off or full, the ranking decides.
5. The winner is recorded with every host it passed over and why, so Details can say "on this host because…". Provider ids are `<workerId>/<64-hex local id>`, so every follow-up call reaches the host that owns the resource.

If nobody can take it, `acquire` waits, records the wait and creates **nothing anywhere else** (D-314). The caller persists the wait and retries after a reconcile, a release or a policy change; the manager never dispatches queued jobs in the background.

| Wait reason | Meaning | The person sees |
|---|---|---|
| `computer_hosts_full` | Every online host is at `maxRunning` | "Every computer host that’s on is busy (Workbox: 6 of 6 running). It starts when one frees up." |
| `computer_host_unavailable` | No host is enrolled, granted or online | "No computer host is online (MacBook is offline)." or "No computer host is set up yet. Add one in Settings → Computers." |
| `concurrency_limit` | Eight computers are active workspace-wide | The wait, with the count |
| `cloud_budget_exhausted` | Under a minute of the month's allowance left on a rented computer | The limit, and where to change it |
| `no_committed_clone_safe_checkpoint` | The bot's primary is busy and there is no approved baseline | The wait, and why a copy is not possible |
| `retained_copy_limit_owner_cleanup_required` | Four copies already retained | A cleanup request, owner only |
| `checkpoint_outcome_unknown` | A capture is pending | The wait, never a copy |
| `provider_operation_needs_review` | This bot's computer is in `error` or orphaned | Needs review, with the problem |
| `primary_not_ready` | The bot's primary is creating or resuming | The wait |
| `cloud_disabled` | Cloud execution is off for this workspace | The switch, and who can change it |

A wait is never completion and is never re-narrated as progress (D-186).

## The state machine, and what happens when an answer is missing

States: `creating`, `running`, `resuming`, `checkpointing`, `pausing` and `error` are active; `paused` is the resting state. Role is `primary` (has the home) or `copy` (boots from a baseline, no home).

`acquire(jobId, policy)` is the whole allocation algorithm and runs inside one serializer, so no two operations interleave:

1. Validate ids; reconcile once if this manager has not reconciled yet; authorise the job; bill accrued time.
2. A job's `rootId`, `botId` and `profile` are immutable once created.
3. A terminal job returns its status; a live lease returns itself, or pauses and returns `needs_review` if it expired.
4. Refuse or wait on: cloud disabled, a cancelled root, a past deadline, a computer of this bot in `error`, the concurrency cap, under a minute of allowance, the account's monthly cap.
5. Pick the bot's `primary` for this profile. A pending checkpoint on it waits. A busy primary needs a committed clone-safe baseline and a retained-copy slot.
6. When creating, placement happens **before** the row is written, so the row can record the host and the hosts that were passed over.
7. `create` or `resume`, then `setTimeout` (the host's own backstop), then `validate` (the desktop is really up), then any configured template checkpoint, then the lease.

**Definitive and unknown are different, and the difference is the whole fail-closed spine** (D-314):

- A definitive failure with nothing created drops the intent and returns a wait.
- A definitive "not touched" on resume returns the computer to `paused` and waits.
- Anything else becomes `error/allocation_unconfirmed`, is paused for review, and is never recreated, retried under a new id, or reported as stopped.
- An unknown **action** result fences the lease, pauses best-effort and throws `action_outcome_unknown`. The action is never replayed (D-307).
- `release` invalidates the generation first, then optionally requests an approved checkpoint, then pauses. `paused: false` in the result means the stop is unconfirmed and says so.
- `cancel(rootId)` persists the cancellation, invalidates its leases, pauses its computers and blocks future child allocations.

**Reconciliation runs every 5 s and never creates.** It lists resources labelled for this workspace, checks their provider ids, labels and states, recovers an ambiguous create or snapshot by its operation label, fences idle and expired rented-computer leases, and pauses orphans. Household computers use the lifetime rules above (D-760). After a lost create response it finds the container by its labels and pauses it, then permits a retry with the **existing** id and the original deadline. If no matching resource is visible, the intent stays unresolved and new allocation stops: an absence in a list is not permission to create (D-314). Multiple matches are fenced and kept for review. The worker touches only containers whose `botroomWorkspace` label equals the coordinator's workspace.

**Pause is a stop by default.** `pauseMode: auto` resolves to `podman stop --time=5`: files and home are kept and memory is given back. What a stop loses is everything in memory: running programs, open pages, and any sign-in a site keeps only in a session cookie. The profile on the home volume keeps persistent cookies. `pause: "pause"` freezes with `podman pause` instead (cgroup v2 only) and holds the full memory limit, which is why it is not the default. Pausing a paused computer is a no-op. Each host keeps finite lifetimes in its deadline file (`stateDir/computer-deadlines.json`, mode 0600). It pauses those containers when their deadlines pass, even after restart or coordinator loss (D-295). Household computers have no entry in that file (D-760).

**The closed host op set**: `create`, `pause`, `resume`, `setTimeout`, `validate`, `act`, `snapshot`, `inspect`, `list`, `listSnapshots`, `capacity`, `removeHome`, `egress` (a policy change pushed to a running computer's proxy, D-578). An unknown op is `invalid_computer_request`. Every call carries a workspace token and is capped at `min(30 s, timeoutMs)`.

```js
// The coordinator's side of the same contract
acquire(jobId, { rootId?, deadline?, botId?, profile? }) → {status:'leased', computerId, providerId, checkpointId, leaseId, jobId, rootId, generation, deadline} | {status:'waiting_resource', reason, …} | terminal
act(lease, action)        // validates the whole lease, generation and action before anything is sent
release(lease, {status?, checkpointApprovalId?}) → {computerId, state, retained, paused, checkpoint, checkpointProblem}
cancel(rootId) | reconcile() | status() | close()
```

## Checkpoints and copies

A checkpoint is a **filesystem** capture: `podman commit` to `localhost/botroom-snapshot:<name>`, labelled with the workspace, the snapshot name and its source. RAM, running programs and `/tmp` are not in it, so a copy boots a fresh desktop on the committed files (D-315).

- **Clone-safety is the owner's word, never an inference.** No checkpoint is clone-safe because a run succeeded, a screen looks idle, a guest is paused or a release was orderly. The approval callback must return exactly `{cloneSafe: true, identityFree: true, quiescent: true, sensitive: false}`, be single-use, expiring and bound to that exact computer, job and source generation, and bot tools cannot create one. A model saying "safe" is not an approval.
- **A snapshot carrying a reusable identity must be denied:** a worker or Tailscale identity, a native login, a browser credential, a broker grant, or a pending external action.
- **A snapshot is journaled `pending` before capture and becomes `committed` only when its provider id is known.** An unknown capture stays pending, blocks reuse of the primary and leaves the previous baseline available. It is never retried blindly and never replaces the last committed checkpoint.
- **A copy only ever comes from the newest committed, owner-approved baseline** with its own sandbox id and its own egress home. A busy primary is never snapshotted to satisfy a copy request, and a copy is never promoted to primary or reused for unrelated work.
- **Ordinary release pauses copies instead of deleting them.** The artifact collector does not collect files from the computer, so deleting would risk losing the work. Four are retained by default; approved checkpoints are retained rather than pruned, and each new publication needs its own approval. There is no timed deletion and no "forget and recreate" button.
- In practice copies are rare: because each bot already has its own home, a second concurrent request for the same bot is the only reason to make one, and without an approved baseline it waits instead.

## Deletion forgets every host

Deleting a bot deletes its computers and homes on **every** host (D-399, D-127). The route is owner-only, `POST /api/bots/delete`, with the exact bot name typed and an export offered first.

- `forgetBot(botId)` pauses the bot's computers, queues one `homeDeletes` entry per host, drops the computers and their checkpoints, then drains the queue. Removing a home also removes that home's proxy, forwarder, network and files.
- An offline host keeps its removal queued. Its containers are never adopted as orphans and never counted for placement, and the queue survives a coordinator restart.
- The bot's `cost_events` rows are kept: the ledger is append-only and money already spent stays spent. Knowledge notes go before the bot row.
- One audit row per host says what was removed, so a person can tell a completed deletion from a queued one.

## E2B stays dormant

E2B is a kept adapter, not a plan (D-398). It was never allocated live, no paid call has been made, and worker-hosted computers are the production path. It is never a fallback when worker hosts are busy: a computer that cannot be placed waits (D-314).

If it is ever enabled, the existing rules apply unchanged: `BOTROOM_CLOUD_ENABLED=true`, `BOTROOM_CLOUD_PROVIDER=e2b`, a positive resource-minute budget, an account allowlist, the lease and checkpoint rules, and an independent spending limit set in the E2B account, because the adapter cannot verify that limit, the plan's pricing, snapshot storage charges or capacity. Metered at `46` micro-dollars a second (about $0.17/h for 2 vCPU and 4 GiB, an estimate that errs high), and pinned to `@e2b/desktop@2.5.0` and `e2b@2.56.0`. A revisit needs a budget decision, not an engineering one.

## The Computer tab: a machine you can look at, not a control panel

The bot panel's fifth tab holds one bot's computer; the other five are Details, Memory, Work, Library and Trust (D-091, D-395). The panel is the bot's context, and this tab is the only place in the quiet room where a person looks at a machine rather than at a colleague (D-080).

**What the eye lands on first is the screen.** A still of the desktop at 1024×768, at the top, in the panel's own width, framed like a photograph on a wall rather than a window on a desktop: no chrome, no toolbar, a hairline edge. It refreshes when the person asks for it and after an action they take. It never refreshes on a loop, because a screenshot loop is a bill and a liveness that is not real. Under the still, one line in the room's own voice says what the machine is doing. Nothing else competes with those two elements.

**What recedes.** Host name and slot ("Workbox · 2 of 6 running"), minutes used, the profile, the home's size and the computer's recent actions sit in one quiet list under the controls, the way a meter sits under an instrument. They are read when something is wrong and invisible when it is not. Checkpoints appear only when there is one, with the date they were approved and what they are for.

**The two controls do different things, and the difference is the design.** *Open screen* opens the viewer: looking and taking over are acts a person performs on a machine (D-381). *Stop* is the owner's pause, and it keeps the files (D-304). A card is never here; an approval belongs in the conversation, where it can be read, stored and reversed (D-317). The rule is one sentence on the tab: "Watching this screen does not approve anything." The screen's own controls (Take over, Hand back, Refresh and full screen) and the six recent-action rows are specified in [17](17-browser-and-desktop-use.md), and 17 wins where the two differ.

The home details also offer **Clear files and sign-ins**, a rare owner-only action (D-732).
Its confirmation names the computer files and website sign-ins that will be removed.
Chats and saved Library copies stay.
Clearing stops the computer and waits for every host that holds its home.
A pending clear blocks a new lease until removal is confirmed.
Only then can the home label fall.
Repeating a confirmation reads the original receipt and cannot remove later files.

> Local candidate `2f828104` implements this backend on `/api/v1/bots/{botId}/computer/clear`.
> It requires a signed-in owner session, an operation UUID and `confirmed: true`.
> Updated hosts advertise `computer:home-clear`; older hosts keep removal pending.
> The production control and its design approval remain pending. This candidate is not released.

**The moments, and their sentences:**

| Moment | What the person feels | What they see and how it moves |
|---|---|---|
| No computer yet | Nothing lost: it does not exist because the bot has not used one yet | A quiet empty state: "This bot gets its own computer the first time it uses one." Then its home size, host and what it may reach, and nothing to press |
| First creation | A machine waking up, not a spinner | The still resolves from a soft grey field to the desktop in one 240 ms settle, the room's own duration (D-087); the state line says "Starting on Workbox" |
| Waiting for a host | The honest wait, not a failure | "Every computer host that’s on is busy (Workbox: 6 of 6 running). It starts when one frees up." The line stays still; it does not pulse |
| Working | A colleague at a desk in the next room | The still is what the bot last saw; the state line names the action in plain words ("reading a page", "typing") |
| Idle and stopped | The room is quiet because the work is done | "Stopped after 12 minutes. Its files are kept." with a *Start* control |
| Needs review | Something is genuinely unknown, and the app is not pretending | The still stays, the state line says what is unknown and what to check, and the only controls are *Open screen* and *Stop* |
| Boundary | Trust is the threshold, and this is where it is | One line under the list: "Public web only. No LAN, no host, no tailnet." (D-763; a controlled profile lists its granted hosts and links each to the ledger) |
| Guard missing, or sandbox down | A weaker machine, said plainly | A single quiet flag on the computer row: "Not contained." and why, from the host's own check at start. It never looks like success (D-568) |

Motion is the room's: one settle of 240 ms, and nothing translates under reduced motion (D-087). The screen appearing is the only generous motion on the tab.

## What this document does not own

- **The browser and the desktop as a bot's tools**: the six browse steps, agent-browser and agent-desktop bindings, the viewer, takeover, WebMCP and page-tool annotations are in [17](17-browser-and-desktop-use.md) (D-382, D-310).
- **Whether a crossing is allowed**: labels, sinks, capabilities, the decision order, the ledger and metrics are in [18](18-trust-and-egress.md) (D-373).
- **Cards and approvals**, including a checkpoint approval, are in [19](19-approvals.md).
- **The vault, the four binding fields and secret-use review** are in [20](20-credentials-and-vault.md) (D-378).
- **The paired computer, general execution and the worker protocol** are in [15](15-computers-and-workers.md). A worker call carrying a computer request rides the same WebSocket, bound to the exact socket, with 60 KiB frames and 36 KiB chunks; that is 15's protocol, not a second one (D-296).
- **Money**: ledger kinds, currency, monthly limits and warnings are in [26](26-cost-model.md).
- **MicroVM, credential carriers, Chrome policy names and the guard on BuildHost and LinuxBox** are spikes in [32](32-open-questions.md), and each one updates this document when its result lands (D-030).

## Facts we state rather than hide

- A bot computer is a container on a shared kernel, not a virtual machine. The microVM is the target, not the state (D-383).
- Chrome's own sandbox is tried at every start. On today's Linux hosts the container refuses it, and then the computer says so: "Browser sandbox unavailable on this computer" on the Computer tab, the card's boundary line, and one audit row per start (D-380, D-655).
- Every host that hosts bot computers loads a guard, and a host on current code proves it at start or does not host. A uid-form rule can watch an account that is not hosting and report drops while protecting nothing; the probe sees through that, and a host that fails it is a host to fix, not a rule to relax (D-379, D-568, [changelog](../changelog/2026-11-10-egress-guard-buildhost-linuxbox.md)).
- Worker-hosted minutes cost nothing today and are still metered, because the answer to "what did this bot use" must not change when hosting starts to cost money (D-312). They do not ration the bot (D-682).
- The viewer is evidence and a takeover surface, never an approval surface (D-317, D-381).
- A wait is a state, not a failure and not a result. Nothing here may resend, rephrase or narrate it as progress (D-186).
