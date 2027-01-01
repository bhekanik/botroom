# Release pipeline

A systemd timer on the VPS checks `main` every five minutes. It finishes an active run before
taking the latest head, so a single run can include several merges (D-551, D-631). If the only
changes since the live commit are under `docs/` or outside the release, the pipeline skips
activation. [Read the live manifest](../../docs/deployment.md#current-deployment) to see which
commit is serving traffic.

## What a release goes through

| Step | What it proves | On failure |
| --- | --- | --- |
| source | The exact commit, exported from a read-only deploy key's fetch | stop |
| e2e-start | Asks each machine in `journeys.targets` to run the commit's browser journeys (`ops/journeys`), one Playwright shard per machine when there are several (D-649), so they run beside the steps below | never fails; `e2e` asks again |
| checks | Root `npm ci`, `format:check`, `typecheck`, `check:runtime-catalog`, `check:tool-governance`, `check:agent-reliability`, `check:docs-truth`, `check:comments`, `check:layers`; web `npm ci`; full `lint:typed`, `doctor:web`; web typecheck and build, unit tests | stop, notify |
| stage | Payload = tracked files minus hidden paths and `evidence/`, plus the built `web/dist`; manifest hashed and re-verified in both directions | stop, notify |
| replay | Replays every recorded conversation (`evals/cassettes/`, all of `evals/replay/cases.ts`) on the staged bytes with `scripts/eval/replay-gate.ts`: no model and no network, so it spends no usage (D-995). Each case gets a verdict: `passed`; `regressed` (the recording still matches but the case's own check now fails, so it ends differently); `needs-re-record` (the request to the model no longer matches the recording, so a prompt, tool, policy or tool result changed); `not-recorded` (named, does not block on its own when other recorded cases pass). A case listed in `evals/replay/quarantine.json` is still replayed and named but blocks nothing. Every case's verdict goes in the run record as `steps.replay.replay` and in `release-evidence.json` as `replay`, with the reference task counts (AU-36) as `referenceTask`. The script's output is `replay.txt` in the run folder. A gate that exits non-zero (even with valid JSON on stdout), prints unreadable output, or finishes with zero `passed` cases (for example when every case is `not-recorded` or quarantined) fails the step (D-996, D-997, D-998) | stop, notify; the message names the exit failure, missing passes, or failing cases, for example `recorded conversations that now end differently: AU-17`, and the command to re-record a stale one |
| suite | The full root suite runs on the staged files in two shards: sequentially on hosts with two or fewer CPUs so the live server keeps headroom and avoids hypervisor CPU steal, or in parallel on larger hosts. Each shard runs in one process with `--test-isolation=none` and uses `--test-force-exit` to close leaked handles. The temp directories go in `/dev/shm` when it has 2 GiB free, or on the CI disk. Each shard must report at least one pass, zero failures and zero cancellations. Missing totals fail the step (D-019). | stop, notify |
| rehearsal | Two starts on a private copy of live state with no network; the rule in `rehearsal.ts` | hold, notify |
| e2e | The Playwright journeys passed: every journey in `desktop-dark`, the tagged ones in the phone project (D-627), for this exact commit, with every shard passed and at least one phone journey passed across the shards (D-1194). A verdict with no phone count comes from an older runner and proves no phone journey. A shard moves to another machine when its own is away or busy ([ops/journeys](../journeys/README.md)). Skipped when `"journeys": false` in `release.json`: the run records `e2e-start` and `e2e` as `off` | fail and notify on a failed journey; if no verdict, retry on a later tick and fail after the wait limit (three hours by default) |
| activate | Refuses below 3 GB free under `/var/lib/botroom`. Waits until the idle gate reports no active work. An approval or dependency wait does not block activation if the job has never been dispatched; an assigned native job waiting on approval still blocks. Stops, backs up, switches, starts | refuse: stop, notify; busy: wait for a later tick |
| smoke | Both origins: the released `index.html` byte for byte, an `immutable` script, `/sign-in` 200, legacy `/api/state` and `/api/events` 401 (`ops/release/smoke.ts`) | roll back, notify |
| health | Five minutes: still active, no restart, and no process fault in the journal (D-816). Workers that were checking in must check in again. A worker that checked in and then went quiet is reported as `quietAfterCheckIn`; every worker going quiet still fails (D-647) | roll back, notify |
| conversation | The curl conversation (`scripts/examples/conversation.sh`, D-703) against the first origin, as the household test account: a throwaway bot, a one-hour token for that bot alone, both removed at the end. Needs `curl`, `jq` and `bash` on the server, and the account in `/etc/botroom/release/conversation-journey.json` (`{"email": …, "password": …}`, mode 0600). Optionally set `botModel` in that file to `{"provider":"…","model":"…"}` to choose the throwaway bot’s model. Without it the journey uses the workspace default. Choose a cheap model: the test account’s use of the owner’s keys counts towards the owner’s monthly limit, and a run refused by that limit fails the step with that reason (D-1299). Its result, `passed`, `failed` with the reason or `NOT EXECUTED`, goes in the release record as `conversationJourney`; the script's output is in `conversation-journey.txt` in the run folder | never fails the run and never rolls back: it runs after the switch (D-NEW) |
| record | `release-evidence.json` beside the release, `history.jsonl`, the next run's tool, pruning of old releases, a low-disk warning. Every tick also sweeps what ended runs left and old backups ([Backups are kept for 14 days](#backups-are-kept-for-14-days)) | |

The [verification path](pipeline.ts) runs source, checks, stage, suite and record. A successful run ends `verified` (D-563). The next full release carries the updated docs. The [file rules](manifest.ts) include Markdown under `ops/`, including this README.

React Doctor runs in the local pre-commit hook on staged `web/` changes, in `npm run check` (pre-push), and in the release `checks` step as `npm run doctor:web` (D-1202). Every gate rejects warnings, errors, and incomplete scans.

When the only journeys machine is still running the unsharded commit at the first `e2e` check,
the VPS asks for status up to four times, 15 seconds apart. These requests cannot queue
or restart tests. If the runner is queued, busy, unavailable, or still running when the window
ends, the release yields to the five-minute timer. Multi-machine plans and later ticks keep the
normal retry cadence. A `cancel` request can end the wait without starting activation.

Installs, builds and the suite run as `botroom-ci`, which cannot read `/var/lib/botroom`. The
rehearsal runs the candidate as `botroom` on a copy, inside a network namespace with only loopback.

The build keeps a compression cache under `/var/lib/botroom-ci/npm-cache/botroom-compression`, outside each checkout's clean install. The cache keys use source bytes, encoder versions, and settings. Every hit must decode to the source. Each app or shell build tries to remove its stale entries.

A cache failure leaves the build output intact. The cache holds only encoded public build files. It cannot skip typechecks, tests, or manifest checks.

To see whether the journeys gate is on and where it runs, read its setting. `false` turns it off; a
list of machines such as `{"targets": ["runner@100.64.0.10"]}` turns it on (the older single
`{"target": …}` still works); no setting at all fails every release (D-563):

```sh
sudo grep '"journeys"' /etc/botroom/release/release.json
```

## The rehearsal rule

Additive changes pass on their own: new tables, columns, indexes and triggers, and new rows. A
start that removes a table, column, index or trigger, or changes or deletes an existing row, holds
the release until a person approves it ([approve a held release](#approve-a-held-release)). The
second start must change nothing. Rows that a start rewrites by design (`execution_jobs`,
`push_sent`, `run_given_addresses`, `run_door_hosts`, and sign-in bookkeeping in `access`) are named
in `EPHEMERAL` with the reason.
The rehearsal sets `BOTROOM_REHEARSAL=1`. With it, the server does not reconnect saved WhatsApp
sessions: the copy has no network, and each failed attempt would change `whatsapp_connections` and add
`activity` rows. It also starts no nightly dreams, and it leaves the dreams in the copy as they are: a copy
from the middle of the night can hold due and running dreams, and a normal start would change their rows.
No bot schedule starts during a rehearsal either (D-1284), so a schedule that is due at that moment does not
hold the release.
`botroom_computers_state` is compared by field (`computer-state.ts`, D-1133): the time accounting of a
computer that is running before and after passes, with the usage rows it bills. Any other change
holds, and the reason names the field.
A full-text (FTS5) index is judged by its virtual table and its `_content` table, not by
`_data`, `_idx`, `_docsize` or `_config`. Those four hold the index's layout, which changes on
every rebuild even when the indexed text is the same.

## Approve a held release

Read why the rehearsal held it before you approve it:

```sh
sudo botroom-release status
sudo grep 'rehearsal held' /var/lib/botroom-release/runs/<sha12>/log.txt
```

`status` prints the run's first 12 characters, its state and the reason, for example
`<sha12> held: rehearsal held: app.<table>: start 1 changed or deleted 3 existing rows`.
A reason belongs to the state that set it. When a waiting or approved run starts again, the reason
clears, so a running or live run shows none until it stops again. Release `3f18c34f89a8` installed
this behaviour, but its own run used the earlier tool, so its record still shows its held reason.

`approve` needs the full 40-character commit. Read it from the run, then approve:

```sh
sudo grep '"sha"' /var/lib/botroom-release/status.json
sudo botroom-release approve <40-character sha>
```

A shorter sha fails with "Give the full 40-character commit sha." A run that the rehearsal did not
hold fails with "Only a release the rehearsal held can be approved." The next tick continues the
approved run from the step after the rehearsal.

An approval covers the one rehearsal it was given for. `approve` records that rehearsal in the
approval file. If the live release changes before the run switches, the run rehearses again
against the new live release. If that rehearsal holds too, the run waits for a new
`botroom-release approve` of the same sha, because the new hold can have new reasons. Read them
with `status` first.

A run finishes before a newer commit starts (D-631). If a newer commit lands while a run is still
in its gates, waiting for the journeys or waiting for an idle moment, the timer finishes that run
first and then takes the head of `main`. The same holds for a held run once it is approved, so an
approval is not lost when `main` moves. A failed run gives way: the next tick starts the head of
`main`.

A held run that nobody approved gives way too, and the tick marks it `superseded` with the newer
commit (D-634). It never resumes. `status` shows the newer run with a line
`replaces <sha12>, superseded while held at rehearsal`. The newer commit is rehearsed against the
same live state, so it usually holds for the same reason. `approve` on the superseded sha refuses
and names the full sha to approve instead, when the newer run is held:

```text
<old sha12> was superseded by a newer commit before anyone approved it. Read the newer run's reason with botroom-release status, then approve it instead: botroom-release approve <new 40-character sha>
```

## Cancel a run

To end a run that has not started to switch, give its full sha:

```sh
sudo botroom-release cancel <40-character sha>
```

A run that is running, waiting or held becomes `cancelled`, and the next tick takes the head of
`main`. A cancelled commit is not started again on its own; `retry` starts it again while it is
still the head of `main`. If a tick is working on the run at that moment, `cancel` leaves a request
in `/var/lib/botroom-release/cancels/` and says so. That tick ends the run before its next step.

`cancel` refuses a run that has started to activate, because the live service may already be
stopped for the backup. It also refuses a run that is live, rolled back or unhealthy (fix forward
on `main`), and one that already ended (`verified`, `failed`, `superseded` or `cancelled`).

## Rollback

A release that fails smoke or health is rolled back automatically only when the rehearsal saw no
schema change. After a schema change, the pipeline leaves the new release serving, marks the run
`unhealthy` and notifies the owner for a forward fix ([release process](#release-by-hand-and-what-the-pipeline-does)).

A changed row in Pi's `durable_schema` counts as a schema change. It means that Pi rewrote its stored data, and an older Pi refuses to open the database even when every table and index is the same.

## Backups are kept for 14 days

Each activation writes a backup to `/var/lib/botroom/backups/pre-<release>-<time>`. The pipeline keeps the newest 10 of these and the newest of each UTC day in the last 14 days, and removes the others (D-650). It never removes a backup with another name: those were made by a person. To keep a pipeline backup for longer, rename it, for example to `keep-pre-<release>-<time>`. A backup is the only way back from a bad schema change. Old releases under `/opt/botroom/releases` are pruned too (the five newest, plus the live one, the previous one and any a worker still links to).

Every tick does this cleanup before anything else, under the release lock. It also removes what ended runs left behind. A run that fails, is cancelled or superseded, or dies keeps its CI work directory (`/var/lib/botroom-ci/work/<sha12>`, about 660 MB), its staged release and, for a failed rehearsal, its sandbox in `/var/tmp/botroom-rehearsal-<time>`. Before the sweep, only a release that went live cleaned up, so on 12 November 2026 removing these leftovers by hand freed 18 GB of a disk that was 84% full. The sweep keeps the work and stage directories of the run the tick works on, the newest two rehearsal sandboxes (each is a copy of live data, kept to diagnose the failure), and the releases that the prune keeps, plus the staged release of the run under way. A sweep that fails is logged in that run's `log.txt`, and the tick goes on.

The pipeline also watches free space (D-562):

- Below 3 GB free under `/var/lib/botroom`, it refuses to activate. It stops before it stops the coordinator, marks the run `failed` and notifies the owner's devices. Free space, then run `botroom-release retry <full-sha>`.
- Below 10 GB free, the release goes live as normal and the owner's devices get a "disk is low" notice. It comes once per release, after that release's backup exists.
- If the pipeline cannot read the free space, it refuses.

## An alert when the server cannot fetch

If the server cannot get `main` from GitHub, no release starts. After 15 minutes of failed fetches the
owner's devices get one notice (D-1263). If it reaches no device, the next tick tries again. The next
good fetch ends the outage. Read the reason:

```sh
sudo botroom-release status | head -1
```

```
Cannot fetch main since 2026-12-23T14:16:02.114Z, so no new release can start: git fetch failed: git@github.com: Permission denied (publickey).
```

`Permission denied (publickey)` means that the repository no longer has the server's deploy key. Add
the public key again on GitHub as a read-only deploy key ([install](#install-or-update-by-hand)). The
next tick starts the release.

Every notice goes to the browsers, iPhones and Macs where the owner is signed in and has notifications
on. The run's `log.txt` says how many devices it reached:

```sh
sudo sh -c 'grep -h "told the owner" /var/lib/botroom-release/runs/*/log.txt | sort | tail -5'
```

The timer cannot report that it is off, or that the server is down.

## Commands

Run on the VPS as root.

```sh
botroom-release status             # the newest run: its first 12 characters, state and steps
botroom-release approve <full-sha> # let a release the rehearsal held go ahead (40 characters)
botroom-release cancel <full-sha>  # end a run that has not started to switch
botroom-release retry <full-sha>   # forget a failed or cancelled run so the next tick tries it again
botroom-release pause              # stop automatic releases; resume restarts them
botroom-release run-now --stop-before activate   # every gate, nothing switched; the next tick continues
botroom-release history
```

A failed commit is not retried on every tick. The next commit on `main` gets its own run, which is
the usual way forward: fix forward and merge. `retry` starts the commit again only while it is
still the head of `main`.

`status` shows the run the timer works on, which can be a commit still in its gates, not the live
one, and any held run it superseded. To read
the live release and its full commit:

```sh
readlink -f /opt/botroom/current
grep -m1 '"gitCommit"' "$(dirname "$(readlink -f /opt/botroom/current)")/release-manifest.json"
```

Logs and state: `/var/lib/botroom-release/runs/<sha12>/` (`run.json`, `log.txt`, `suite-1.txt`, `suite-2.txt`). A fetch outage is in `/var/lib/botroom-release/fetch-outage.json`. Approvals and cancel requests are files named by the full sha in `approvals/` and `cancels/` beside `runs/`.

## Install or update by hand

The tool is TypeScript, which Node runs directly. Four files stay JavaScript because something starts them by
path: `botroom-release.mjs` (the systemd unit and `/usr/local/bin/botroom-release`), `notify.mjs` (the tool of an
older release, after it has put the new tool in place), and `idle-gate.mjs` and `snapshot.mjs` (`activate.sh`).
Each one only loads its TypeScript file.

The pipeline replaces its own tool (`/opt/botroom/release-tool`) with the `ops/release` a release
shipped, so changes here take effect from the release after they merge. To install from a checkout:

```sh
scp -r ops/release root@your-vps:/root/ops-release-src
ssh root@your-vps 'BOTROOM_NODE=/opt/botroom/node-v24.22.2-linux-x64/bin/node BOTROOM_REPO=git@github.com:your-org/botroom.git bash /root/ops-release-src/install.sh /root/ops-release-src https://botroom.example.com'
```

Set `BOTROOM_NODE` explicitly whenever the host also has an older system Node at `/usr/bin/node`, because `install.sh` otherwise picks `command -v node` and writes that path into `/etc/botroom/release/release.json` and `/usr/local/bin/botroom-release`.

A first install creates `botroom-ci`, the state directories, a deploy key and GitHub's pinned host
key, and leaves releases paused. Add the printed key to the repository as a read-only deploy key.

## Not covered

- Agent runs replay recorded model responses inside the root suite (`evals/`), so the pipeline
  spends no model tokens.
- The repository's delivery docs are not updated by the pipeline. Its record lives on the VPS.


## Release by hand, and what the pipeline does

A merge to `main` is released automatically by the pipeline above (D-551). The manual steps below remain the fallback, and the record of what the pipeline does. To release by hand, first run `botroom-release pause` on the VPS so the two never race, and take the release lock like any releaser.

### Work without overwriting another agent

```sh
git fetch origin
git worktree add ../botroom-ui -b feat/react-ui origin/main
```

Use a different path and branch for each task. Agree ownership before editing shared backend files. `archive/design-v1` preserves the pre-Git design tree and rejected vanilla experiment; never deploy that branch or use its server as the React base.

Do not commit data directories, credentials, `.env` files, private databases, worker journals, raw native captures or backups. The ignore file is a guard, not a secret scanner. Review every staged path and diff before committing:

```sh
git diff --check
git diff --cached --stat
git diff --cached
git commit -m 'feat: describe the scoped change'
git push -u origin HEAD
```

Open a pull request against `main`, with the exact checks, data migration effects, acceptance evidence and unverified limitations. Get the relevant source/design review before merging. Do not claim an unobserved GitHub check or branch-protection rule exists.

### Validate the exact source

Use Node 24 or newer and the committed lockfile. Install with `npm ci --ignore-scripts` in the root and in `web/`, and only when needed; local worktrees may reuse an existing approved dependency store without copying it. Run the affected tests first, then the whole suite with bounded fixture/log space. Do not run concurrent whole-suite fixture allocations. The existing coordinator's bounded runner executes each test file under `test/` (`*.test.mjs` or `*.test.ts`) separately and cleans only its newly owned synthetic children after each process exits; retained production copies are never its cleanup targets.

Run the web checks with `cd web && npm test && npm run build`. The build includes the web typecheck. If the interface changed, also run `npm run e2e`. Give each concurrent run its own `E2E_PORT_BASE` ([README](../../README.md#check-it)). Check the web results separately from the server results. A release needs `web/dist` to serve the interface.

Web tests reuse workers with a fresh VM context for each file (`ui-vm`, `pool: 'vmThreads'`). Tests that replace browser globals (`web/test/auth/**/*.test.{ts,tsx}` and `web/test/panel/cloud-computer.test.tsx`, which stub `location`, `URL`, and `MessageChannel`) run in isolated processes (`auth-forks`, `pool: 'forks'`). Vitest recycles VM workers at 512 MB. This threshold does not cap total process memory.

Root `test.maxWorkers` and `test.fileParallelism` in `web/vite.config.ts` cap worker pools across both projects to five workers on larger hosts, and to one worker (`fileParallelism: false`, `testTimeout: 15_000`, `VITEST_LOW_CPU=1` with `asyncUtilTimeout: 4_000` in `web/test/setup.ts`) on hosts with two or fewer CPUs so the live server keeps headroom. Override the worker budget with Vitest's `--maxWorkers` option.

Repeated typechecks reuse TypeScript's build information under each package's `node_modules/.cache/`. Vite keeps encoded assets under `web/node_modules/.vite/compression/`, keyed by source bytes, encoder versions, and compression settings. Cache hits must decode to the current source. Missing or damaged entries rebuild. Each build tries to remove cache entries for assets it no longer emits. A cache failure leaves the build output intact.

Both Vite builds run in one process, with separate app and page-shell outputs. The page-shell build compresses only its own output, so it does not compress the app twice. Brotli quality 11 and gzip level 9 stay unchanged.

`npm ci` clears the local caches. The release pipeline sets `BOTROOM_COMPRESSION_CACHE_DIR` to `/var/lib/botroom-ci/npm-cache/botroom-compression`, so encoded assets survive its clean installs. The app and shell keep separate cache folders. Typechecks still run from scratch on each fresh release checkout.

Generate the release manifest only from the clean tested commit. The manifest must identify the Git commit and hash every shipped file, including the locally built `web/dist` for a React release. Recheck the built bytes after packaging and staging; Git does not identify ignored build output by itself. Exclude all data, credentials and dependencies from source archives.

There is no hosted runner and no deploy secret in GitHub. The VPS pipeline is the only release automation (D-551). Do not infer a release from a push: read `sudo botroom-release status` on the VPS.

### Activate without losing state

Follow [deployment](../../docs/deployment.md), preserving the deployment-specific host configuration outside source.

1. Verify the actual current release and candidate commit/manifest. Rerun staged tests unprivileged and rehearse migration on a protected copy of current nonempty state. No second coordinator may touch production.
2. Repeat idle checks immediately before stopping anything: active chats/runs, jobs, approvals/native deliveries, Dream work and near-due schedules. Defer rather than interrupt owner work.
3. Stop only the coordinator. Back up `app.sqlite`, `pi.sqlite`, `access.sqlite`, canonical knowledge, private attachments and retained files coherently. Include `data/subscriptions/` when present: it contains each non-owner account’s private ChatGPT credentials. Protect the owner’s existing `PI_AUTH_PATH` (or Pi default store) and config separately. Keep credential backups private and outside source archives.
4. Switch to the exact reviewed release and start only the coordinator. Worker restarts or new grants are not implied.
5. Verify service, actual served assets, app sign-in, existing state, worker inventory and the changed journey in Dia. Verify phone/second-account/real-provider behavior separately where required.
6. Record the activated commit, manifest, checks and observed outcome. Create a release tag only for that accepted commit. Do not tag or call a staged candidate deployed.

### Stage and activate on the VPS

These steps are what the current releases do; host paths are this installation's, from [deployment](../../docs/deployment.md).

Take the shared release lock before the idle check. Every releaser uses it, so a failed `mkdir` means someone else is releasing: read their `info` file and wait. Never remove another owner's lock.

The release directory carries the scripts that release used: `vpstests-serial2.sh` runs the full suite as the `botroom` user with private `HOME`/`TMPDIR`/`BOTROOM_TEST_TMPDIR`; `rehearse2.sh` starts the candidate twice on a private copy; `activate2.sh` (or its successor) checks the idle gate, backs up the stopped databases and switches the symlink; `idle-gate.mjs` answers whether a run, job or dream is active. A release guard must re-read the live base under the lock and refuse when it changed. Never encode a remembered expected live release in the script: the 2026-11-06 quality release had to fork `activate2.sh` to `activate3.sh` because the older script still expected `33a0013da14f` while production had moved to `3436f08f33e7`.

```sh
ssh root@your-vps 'mkdir /var/lock/botroom-release'
ssh root@your-vps 'printf "owner=<you>\ndigest=<digest>\nat=%s\n" "$(date -u +%FT%TZ)" > /var/lock/botroom-release/info'
```

Stage the payload in `/opt/botroom/releases/<digest[:12]>/app`: every tracked file except hidden paths, plus the locally built `web/dist/**`, with `release-manifest.json` beside it. Write `gitCommit`, `gitTree`, `status.gitCommit` and `status.gitTree` from the commit you recorded at the start, never by copying the previous manifest, and check all four match before activation.

For `node_modules`, compare the root `package-lock.json` with the live release's. If it is unchanged, symlink to the same target the live release uses (`readlink /opt/botroom/current/node_modules`). If it changed, install into the staged release with the VPS's Node:

```sh
PATH=/usr/local/bin:$PATH npm ci --omit=dev --ignore-scripts
```

The symlink can point several releases back: on 2026-11-05 releases 71d5d138d6d9, aee39314baf3 and 9ef70736dbd1 all linked to `10494e5a9a11/app/node_modules`. Before pruning an old release, check that no live or rollback release links to its `node_modules` (`readlink /opt/botroom/releases/*/app/node_modules`).

Run the suite on the VPS from the staged directory with a fresh private `TMPDIR` and `BOTROOM_TEST_TMPDIR` (`/var/tmp/brt-<ts>`), and rehearse the migration on a backup copy of the three databases before switching.

Use empty private credential stores for the rehearsal, with `HOME` and `PI_AUTH_PATH` confined to its copy. Do not refresh a copy of a live OAuth credential: a provider can rotate its refresh token even though the live file remains unchanged. The rehearsal checks stored-state/schema preservation while signed out; the authenticated provider journey runs against the deployed service. Preserve live credential files and include per-account stores in the stopped backup.

Immediately before switching, check `readlink -f /opt/botroom/current` still names the base you staged against, then:

```sh
ssh root@your-vps 'ln -sfn /opt/botroom/releases/<id>/app /opt/botroom/current && systemctl start botroom'
```

Smoke every configured origin (for example `https://botroom.example.com`). App pages return 200, a hashed asset is `immutable`, and `/api/v1/workspace` and `/api/v1/events` return 401 without a session. Rolling back is the same `ln -sfn` to the previous release plus a restart. Remove the lock after the smoke passes or after a rollback:

```sh
ssh root@your-vps 'rm -rf /var/lock/botroom-release'
```

After state migrations, a failed switch means stop and forward-fix. Do not restore historical databases/OAuth or serve an incompatible older reader: it may ignore knowledge tombstones, native skill controls or input receipts. Never deploy directly from a dirty worktree, run `git pull` in production or merge the archived design tree wholesale.
