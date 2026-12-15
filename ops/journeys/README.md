# Browser journeys for the release pipeline

The release pipeline (`ops/release`) does not switch a commit live until its Playwright journeys
pass (D-563). They run on one or more dedicated runner hosts so production stays responsive.
When `journeys.targets` names more than one machine (D-649), the journeys are split into n
Playwright shards (`--shard=k/n`), one per machine.

| Example host | Target | Runs under | Workers |
| --- | --- | --- | --- |
| Linux runner | `runner@100.64.0.10` | systemd user units | project default (4) |
| macOS runner | `runner@100.64.0.11` | LaunchAgent `org.botroom.journeys` | project default (4) |

## A shard moves when its machine is away or busy

Laptops travel or sleep, so a shard does not wait for an unreachable or busy machine:

- A machine whose one-minute load per CPU is above `maxLoad` in its `config.json` (default 0.5)
  answers `busy` and queues nothing. Its shard moves at once to a machine that is not busy. With
  every machine busy, the shard waits and the next tick asks again. A unit already queued stays
  queued however busy the machine gets.
- A shard whose machine does not take it at the start moves at once to a machine that answers.
- A shard whose machine took it and then stopped answering moves after 10 minutes.
- A shard moves to the answering machine with the fewest unfinished shards.
- A shard that ran and failed fails the journeys. A failure is a finding, so it does not move.

The pipeline asks every machine on each tick. A machine with no unfinished shard gets `status`,
which answers without queueing anything. A gate from before D-649 refuses a shard, and its shard
moves too. The journeys fail only when a shard fails or no shard finishes within three hours.

## How a commit's journeys run

1. Right after its source step, the pipeline runs `ssh <target> start <sha> <k>/<n>` on each machine.
   With one machine it sends no shard. The key it uses may run only `gate.mjs`, only from the VPS's
   address, with no shell, pty or forwarding.
2. `gate.mjs` puts the commit, or the shard, in the queue and answers one JSON line. It never runs
   anything.
3. `botroom-journeys.path` (Linux) or the LaunchAgent (Mac) starts the runner when the queue is not
   empty. The runner takes the newest unit. It drops units of older commits, because a newer head of
   `main` replaced them. It keeps the other shards of the same commit, because the pipeline moved
   them there. On a Mac, `caffeinate` keeps the machine awake while the runner works.
4. The runner fetches `main` from GitHub with its own read-only deploy key and refuses a commit that
   `main` does not contain. Then it runs `npm ci` (root and `web/`) and
   `playwright install chromium`. On Linux it runs the takeover containment tests and fails the unit
   if one fails or is skipped (D-1099). Then it runs `npm run e2e -- --shard=<k>/<n>` with
   `E2E_CHANNEL=chromium`, `E2E_PORT_BASE=27400` and, if `config.json` sets `workers`, `E2E_WORKERS`.
5. Before the switch the pipeline asks `want <sha> <k>/<n>` on every tick until every shard is
   `done`. On the first check for an already running, unsharded commit, read-only `status`
   requests can pick up the verdict within the same tick. See [the release pipeline](../release/README.md#what-a-release-goes-through).
   Journeys run with one retry (D-705): one that passes on its retry is flaky, listed in the result's `flakyTests`, and does not fail the run. A pass needs every shard to exit 0 with no failed journey, at least one passed journey
   in all, and at least one passed phone journey in all (D-1194). No result within three hours fails the run.

The runner adds its own reporter, `phone-proof.ts`, to the Playwright run. It counts the tests of the
`phone-*` projects that ran and passed, and the result carries the count as `phonePassed`. A skipped
test does not count. One shard can have a count of zero when another shard has a passed phone journey.
The runner fails an unsharded run with a count of zero. `npm run e2e` by hand does not use the
reporter, so a filtered local run needs no phone journey.

`start` forgets an earlier failed result, so `botroom-release retry <sha>` runs the journeys again
too. A passed result is kept. A passed result with no `phonePassed` comes from an older runner, and
`start` runs it again.

Fixture servers restart for each project batch, but not for each test retry. Inspect the first attempt's trace before diagnosing a retry failure. A retry can encounter a question already answered or a provider already saved by its first attempt.

After each run the runner replaces every `.mjs` and `.ts` file of its own with the copies
from the commit it ran, as the release tool does.

## Files

`gate.mjs`, `runner.mjs` and `when-idle.mjs` keep their names because ssh, systemd, launchd and people start them by
path. Each only loads its TypeScript module (`gate.ts`, `runner.ts`, `when-idle.ts`) through `load-typescript.mjs`,
which tells Node the `.ts` files are ES modules. Without it, a `package.json` with no `"type"` above the install folder
(for example, a host with `~/package.json`) makes Node print a warning on stderr for each module (D-844).

- `~/.local/share/botroom-journeys/` holds the runner, its Node 24, `config.json`, the deploy key and GitHub's
  pinned host key. `config.json` must set `"repo"` (for example `{"workers": 1, "repo": "git@github.com:your-org/botroom.git"}`) unless `BOTROOM_REPO` is set in the environment, or `runner.ts` fails immediately with `set "repo" in config.json or BOTROOM_REPO`.
- `~/.local/state/botroom-journeys/` holds the state:
  - `queue/` has the requested units: `<sha>`, or `<sha>.<k>-<n>` for a shard.
  - `running.json` names the unit that is running now.
  - `results/<unit>.json` holds each verdict.
  - `logs/<sha12>.log`, or `logs/<sha12>-<k>-<n>.log` for a shard, holds each run's full output.
  - `compression/` holds derivative Brotli and gzip files across fresh checkouts. Each hit must
    decode to the current source bytes. A missing or bad entry is rebuilt; no build or test is skipped.
  - `traces/<sha12>/`, or `traces/<sha12>-<k>-<n>/` for a shard, holds Playwright traces and error context, one folder per
    project (`npx playwright show-trace <trace.zip>`).
  - `other-work/<pid>` marks another heavy job started through `when-idle.mjs`.
- `~/.cache/bj-tmp/<unit>` is a run's `TMPDIR`. The runner empties it before the run and deletes it
  after, so what a run leaves cannot fill a shared `/tmp`. The path is short on purpose: Chrome puts
  its `SingletonSocket` there, and a Unix socket path holds at most 107 bytes on Linux. A run's
  temp folder inside its work folder made that path 109 bytes on Workbox, and every Chrome in the
  shard aborted with "Socket path too long" (dea93ba0).

The runner keeps the newest 30 entries in each of `results/`, `logs/` and `traces/` by default.
Trace copying is best effort and does not change the verdict. Check `logs/` if no trace survived.

```sh
systemctl --user status botroom-journeys.service                   # Linux
journalctl --user -u botroom-journeys.service
launchctl print gui/$(id -u)/org.botroom.journeys                 # Mac; output in launchd.log
ls -t ~/.local/state/botroom-journeys/results | head
```

## Running other heavy work on a journeys machine

A build, a test suite or a Playwright repro that starts while a release's journeys run makes them fail. The gate looks at the load only when it takes a unit, so load that rises during a run reaches it (D-649). On 12 November two release runs failed this way on Workbox.

Start any heavy job on a journeys machine through `when-idle.mjs` (D-653):

```sh
~/.local/share/botroom-journeys/node/bin/node ~/.local/share/botroom-journeys/when-idle.mjs -- <command> [args...]
```

It waits until no unit runs and none is queued, then runs the command. In the command's first two minutes the gate answers `busy`, so no new unit starts here before the load average shows the job. While the gate answers `busy`, `sudo botroom-release status` reports `journeys are waiting: journeys busy on <target>`. After that the load check decides: a heavy job keeps the machine, a light one shares it. The exit code is the command's. `--wait <seconds>` (default 3600) sets how long it waits before it gives up with exit 75. A job whose process is gone no longer counts.

Keep to four Playwright workers, and one project at a time.

## Install or update by hand

Run this as the runner's user account. On Linux it needs user lingering (`loginctl enable-linger <user>`). On a Mac it needs Remote Login and the user signed in, because a LaunchAgent runs in the user's session.

```sh
[BOTROOM_REPO=git@github.com:your-org/botroom.git] [JOURNEYS_WORKERS=4] bash ops/journeys/install.sh ops/journeys "$(ssh root@your-vps cat /etc/botroom/release/journeys_key.pub)" <vps-ip>
```

A first install does three things:
- It downloads Node 24 and checks its checksum.
- It makes a deploy key and pins GitHub's host key.
- It authorizes the pipeline's key for the gate only.

Add the deploy key it prints to the repository as a read-only deploy key.

On the VPS, `JOURNEYS_TARGETS='runner@100.64.0.10' bash ops/release/install.sh …`
pins the machine's host key on first use and writes `"journeys": {"targets": [...], "target": "<first>"}`
to `release.json`. Compare each pinned fingerprint with the one the machine reports
(`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`). Prefer stable IP addresses over short hostnames so DNS renames do not break the gate. Setting
`"journeys": false` there turns the gate off on purpose. Leaving it unset fails every release.
