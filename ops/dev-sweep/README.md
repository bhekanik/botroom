# Stop leftover development processes on a Mac

Install the sweep once. It then runs every 15 minutes and stops development processes that nothing owns any more.

```sh
bash ops/dev-sweep/install.sh
```

The installer copies `sweep.ts` to `~/.local/share/botroom-dev-sweep/` and loads the LaunchAgent `org.botroom.dev-sweep` (override with `BOTROOM_DEV_SWEEP_LABEL`). It uses `node` on `PATH` (or `BOTROOM_NODE`, falling back to `~/.local/share/botroom-journeys/node/bin/node`). To use another Node, pass its path:

```sh
bash ops/dev-sweep/install.sh <path-to-node>
```

Run the installer again after you change `sweep.ts`. The LaunchAgent runs the installed copy, not the file in your checkout.

## Check that it runs

```sh
launchctl print "gui/$(id -u)/org.botroom.dev-sweep" | grep -E 'runs =|last exit code|run interval'
```

Expect `last exit code = 0` and `run interval = 900 seconds`. The `runs` count rises by one every 15 minutes.

## Preview what it would stop

The sweep has no dry-run flag. This command lists the orphans that the next run would stop, and it changes nothing:

```sh
ps -Ao pid=,ppid=,command= | awk '$2 == 1' \
  | grep -E 'e2e/(start-fixtures|fixture-server)\.mjs|swiftpm-testing-helper|playwright_chromiumdev_profile.*--remote-debugging-pipe' \
  | grep -v -- '--type='
```

No output means there are no orphans. The command does not list Vite servers, because the sweep decides those from two hours of connection history.

## See what it stopped

```sh
tail ~/.local/state/botroom-dev-sweep/sweep.log
```

Each stop is one line:

```text
2026-11-18T09:31:44.391Z stopped 84073: orphaned test fixture
```

## What it stops

The sweep sends SIGTERM, so each process can run its own cleanup.

| Process | Command contains | Stopped when |
|---|---|---|
| Test fixture launcher | `e2e/start-fixtures.mjs` | Its parent is process 1 |
| Test fixture | `e2e/fixture-server.mjs` | Its parent is process 1 |
| Test browser | `playwright_chromiumdev_profile` and `--remote-debugging-pipe`, without `--type=` | Its parent is process 1 |
| Swift test helper | `swiftpm-testing-helper` | Its parent is process 1 |
| Vite server | `node_modules/.bin/vite` | It has had no established TCP connection for two hours |

If `lsof` fails while the sweep counts a Vite server's connections, the sweep counts that as a client and keeps the server.

The sweep does not stop simulators, Docker or Colima containers, or dev servers other than Vite.

The sweep is the backstop. Fixture servers also stop themselves when their launcher dies, as [the journeys guide](../../web/e2e/README.md#speed) describes. An agent still stops what it started before it finishes.

## Files

| Path | Holds |
|---|---|
| `~/Library/LaunchAgents/org.botroom.dev-sweep.plist` | The LaunchAgent |
| `~/.local/share/botroom-dev-sweep/sweep.ts` | The installed sweep (`sweep.mjs` in an install from before the sweep became TypeScript) |
| `~/.local/state/botroom-dev-sweep/sweep.log` | One line for each stop |
| `~/.local/state/botroom-dev-sweep/state.json` | When each Vite server last had a client |
| `~/.local/state/botroom-dev-sweep/launchd.log` | Output and errors from the LaunchAgent |

## Test a change

```sh
node --test test/ops/dev-sweep.test.ts
```

## Remove it

```sh
launchctl bootout "gui/$(id -u)/org.botroom.dev-sweep"
rm ~/Library/LaunchAgents/org.botroom.dev-sweep.plist
```
