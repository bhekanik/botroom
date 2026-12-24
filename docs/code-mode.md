# Code mode and repeatable routine scripts

Run multi-step read, filter, diff, and compute pipelines in one tool call with `code_mode`. Attach a saved script to a schedule so that it runs without the bot. Inspect or manage a bot's saved routine scripts from the web app, CLI, or `/api/v1`.

## Inspect and manage saved routine scripts

List one bot's saved routine scripts through the CLI:

```sh
botroom routine-scripts list --bot-id <bot-id>
botroom routine-scripts read --bot-id <bot-id> --name inbox_digest
```

Clear a script's persisted `state` cursor or delete a script (signed-in session only):

```sh
curl -X POST https://botroom.justlivin.life/api/v1/bots/<bot-id>/routine-scripts/inbox_digest/reset-state \
  -H 'Content-Type: application/json' \
  --cookie <session-cookie> \
  -d '{}'

curl -X POST https://botroom.justlivin.life/api/v1/bots/<bot-id>/routine-scripts/inbox_digest/delete \
  -H 'Content-Type: application/json' \
  --cookie <session-cookie> \
  -d '{}'
```

In the web app, open a bot's **Details** tab and select **Routine scripts** to inspect source code, view run counts, errors, and the JSON `state` cursor, reset `state`, or delete a script. A script with an open scheduled run shows **Running** or **Waiting**, with the time or event it waits for.

## Tool actions

`code_mode` is registered in `CORE_TOOLS` (`server/runtime/core-tools.ts`, `server/tools/code-mode-tool.ts`) and uses the `local` sink (`server/policy/tool-sinks.ts`). It is allowed in interactive chats, scheduled runs, and unattended wakes (`initiativeAllows('code_mode')`).

| Action | Arguments | Behavior |
|---|---|---|
| `tools` | none | Lists the exact `tools.<name>` functions callable inside `code_mode` for this turn, with descriptions and JSON schemas. |
| `run` | `code` or `name`, optional `input`, optional `timeoutMs` (`1000`–`60000`, default `30000`) | Runs an ad-hoc async JavaScript body or a saved routine script by `name`. Returns `{ ok, result, logs, durationMs, ... }`. If a saved script returns an object with `nextState`, the coordinator persists it in `bot_routine_scripts.stateJson`, unless another run changed the state first. Waits are skipped, so a test returns at once. |
| `save` | `name`, `description`, `code`, optional `inputExample`, optional `resetState` | Syntax-checks and saves a parameterized routine script for this bot and acting account. Incrementing `version` keeps existing `state` unless `resetState: true`. Refused during untrusted unattended runs. |
| `list` | none | Lists this bot's saved scripts for the acting account with version, run counters, last status, and duration. |
| `get` | `name` | Reads one saved script's source code, `sha256`, `inputExample`, persisted `state`, and run history. |
| `delete` | `name` | Deletes one saved routine script. Refused during untrusted unattended runs. |
| `signal` | `name`, `event`, optional `data` | Sends an event to the open scheduled run of that script. `data` can be up to 16 KB. |

Prompt guidance for when to use `code_mode` and how to structure scripts lives in `server/runtime/bot-operating-principles.ts`, `server/runtime/prompt-sections.ts` (which appends a bounded index of up to 15 saved scripts), and the bundled `routine-scripts@1.1.0` skill (`server/skills/native-pack.ts`).

## Scripts that run on a schedule

Pass `script: {name, input}` to `propose_schedule` or to the `schedule` of a `manage_schedule` edit. It works with every time-based schedule. A `once` schedule makes one background job. An edit that does not mention `script` keeps it, and `script: null` removes it.

At each scheduled time Botroom runs the script before the bot, with no model call:

| The script | What happens |
|---|---|
| returns without `wake` | The occurrence ends quietly. The bot does not start. |
| returns a truthy `wake` | The bot starts with the schedule prompt and the result, up to 10,000 characters. |
| fails, no longer exists, or needs an approval | The bot starts with the reason, does the task with direct tools and can repair the script. |

A scheduled script can stop and continue later:

| Function | Behavior |
|---|---|
| `await sleep(ms)` | Waits for a duration. |
| `await sleepUntil(time)` | Waits until an ISO time, a `Date` or milliseconds. |
| `await waitForEvent(name, { timeoutMs })` | Returns the `data` of a matching `signal`, or `null` when the time is up. An event that arrives before the script waits for it is kept. |

A waiting run holds no process. `app.sqlite` keeps the result of every call and wait. When the time or the event comes, Botroom starts the script from the top and gives it the recorded results, so each finished call runs once. A read that was open when Botroom stopped runs again. The clock and `Math.random()` repeat exactly. If the replay asks for something different, the run fails.

Rules for a run (`server/work/scripts/script-runs.ts`):

- It keeps the script version that it started with. A later edit applies to the next run.
- A schedule has one open run at a time. A time that falls in an open run is skipped, and the activity log says so. Two schedules can share a script. Each has its own run, and a `signal` goes to every open run of that script.
- Stop in the chat does not end a waiting run. To pause, edit or delete the schedule, to delete the script, or to clear the conversation ends it.
- All parts of a run share one root request, so trust labels stay for the whole run, for the bot turn after it, and on saved `state`.
- It never creates an approval card. A read that would finish later, such as a To Do read on a sleeping computer, fails instead.
- When it ends, its code copy, recorded results and unread events are deleted.

## Sandbox isolation and limits

Every `code_mode` run executes in an isolated Node.js child process (`server/tools/code-mode-sandbox.ts`) launched with:

- `--permission` (no filesystem or worker grants)
- `--no-addons`
- `--disallow-code-generation-from-strings`
- `--max-old-space-size=128`
- empty environment (`env: {}`) and disabled network/process globals (`fetch`, `WebSocket`, `net`, `tls`, `dgram`, `dns`, `http`, `https`, `child_process`)
- `vm.createContext` with `codeGeneration: { strings: false, wasm: false }`

Scripts receive `input`, `state` (for saved scripts), `log`, the wait functions, and an async `tools` proxy that sends JSON-RPC calls over Node IPC back to the coordinator.

| Limit | Value | Owner |
|---|---|---|
| Default timeout | `30_000` ms (`1_000`–`60_000` ms) | `server/tools/code-mode-runner.ts` |
| Max inner tool calls per run | `25` | `server/tools/code-mode-runner.ts` |
| Max serialized output | `32_768` bytes | `server/tools/code-mode-runner.ts` |
| Max log lines / total log bytes | `50` lines / `8_192` bytes | `server/tools/code-mode-sandbox.ts` |
| Child V8 heap cap | `128` MiB | `server/tools/code-mode-sandbox.ts` |
| Scheduled run: time between two waits | `5` minutes | `server/tools/code-mode-durable.ts` |
| Scheduled run: compute time between two steps | `30` seconds | `server/tools/code-mode-durable.ts` |
| Scheduled run: calls and waits in one run | `400` | `server/tools/code-mode-durable.ts` |
| Scheduled run: one result / all results | `262_144` / `4_194_304` bytes | `server/tools/code-mode-durable.ts` |
| Scheduled run: longest wait / default event wait | `30` / `7` days | `server/tools/code-mode-durable.ts` |
| Scheduled runs that compute at the same time | `4` | `server/work/scripts/script-runs.ts` |
| Saved scripts per bot and account | `50` | `server/tools/code-mode-store.ts` |
| Max script code / description | `65_536` / `500` chars | `server/tools/code-mode-store.ts` |
| Max persisted `state` / `inputExample` | `65_536` / `16_384` bytes | `server/tools/code-mode-store.ts` |
| Prompt index cap | `15` scripts | `server/tools/code-mode-store.ts` |

Exceeding the wall-clock timeout sends `SIGKILL` to the child process.

## Inner-tool policy boundary

Every `tools.<name>(args)` call inside a script routes through Botroom's wrapped tool executor and argument validator (`server/policy/code-mode-callers.ts`, `server/tools/code-mode-tool.ts`). A tool is callable inside `code_mode` only when `codeModeCallable(name, args)` returns `true`:

- Its declared sink in `server/policy/tool-sinks.ts` is `local_read` or `net.read`.
- It is not in `CODE_MODE_DIRECT_ONLY` (`code_mode`, `ask_user`, `user_requests`, `request_credential`, `propose_task_card`, `propose_goal`, `show_html`, `helper_run`, `helper_report`, `helper_steer`, `skill_load`, `skill_file`, `todo`).
- It has no `interactiveApproval`, `ownComputer`, or `creates` flag, and its `via` is not `connection_write`, `standing_action`, `public_research`, or `outbound_phone`.
- For `home_assistant`, `action: 'call'` is blocked inside `code_mode` while read-only inspection remains callable.

If an inner tool returns `needs_owner_approval` or `blocked`, the runner aborts immediately and surfaces the structured policy response to the bot instead of continuing the script. External sends, writes, and interactive approvals stay direct-only: a script gathers and filters data, returns a structured plan, and the bot invokes the write or send tool directly in its turn.

## HTTP API

All four routes live under `/api/v1` (`server/http/routine-script-routes.ts`, `server/application/routine-scripts.ts`, `contracts/schemas/routine-scripts.ts`). All four need a signed-in session (`403` for tokens). Unknown bots or bots the account cannot see return `404`.

| Method and path | Operation | Purpose |
|---|---|---|
| `GET /api/v1/bots/:botId/routine-scripts` | `routine_scripts.list` | List one bot's saved routine scripts for the acting account. |
| `GET /api/v1/bots/:botId/routine-scripts/:name` | `routine_scripts.read` | Read one script's source, `sha256`, `inputExample`, `state`, and run history. |
| `POST /api/v1/bots/:botId/routine-scripts/:name/reset-state` | `routine_scripts.reset_state` | Clear one script's persisted `state` cursor. Session only. |
| `POST /api/v1/bots/:botId/routine-scripts/:name/delete` | `routine_scripts.delete` | Delete one saved routine script. Session only. |

## Verify

Run the code mode unit tests, HTTP route tests, web panel tests, and static governance checks:

```sh
node scripts/test.ts test/tools/code-mode.test.ts test/tools/code-mode-durable.test.ts test/work/script-schedule-runtime.test.ts test/application/routine-scripts-http.test.ts
npm --prefix web test -- test/panel/routine-scripts.test.tsx
npm run check:tool-governance && npm run check:agent-reliability && npm run check:docs-truth
```

## See also

- [HTTP API reference](http-api.md)
- [Action policy](action-policy.md)
- [Native skills](native-skills.md)
- [Bot computers](computers.md)
