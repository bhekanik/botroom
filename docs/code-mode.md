# Code mode and repeatable routine scripts

Run multi-step read, filter, diff, and compute pipelines in one tool call with `code_mode`, and inspect or manage a bot's saved routine scripts from the web app, CLI, or `/api/v1`.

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

In the web app, open a bot's **Details** tab and select **Routine scripts** to inspect source code, view run counts, errors, and the JSON `state` cursor, reset `state`, or delete a script.

## Tool actions

`code_mode` is registered in `CORE_TOOLS` (`server/runtime/core-tools.ts`, `server/tools/code-mode-tool.ts`) and uses the `local` sink (`server/policy/tool-sinks.ts`). It is allowed in interactive chats, scheduled runs, and unattended wakes (`initiativeAllows('code_mode')`).

| Action | Arguments | Behavior |
|---|---|---|
| `tools` | none | Lists the exact `tools.<name>` functions callable inside `code_mode` for this turn, with descriptions and JSON schemas. |
| `run` | `code` or `name`, optional `input`, optional `timeoutMs` (`1000`–`60000`, default `30000`) | Runs an ad-hoc async JavaScript body or a saved routine script by `name`. Returns `{ ok, result, logs, trail, durationMs, ... }`. If a saved script returns `{ result, nextState }`, the coordinator persists `nextState` in `bot_routine_scripts.stateJson`. |
| `save` | `name`, `description`, `code`, optional `inputExample`, optional `resetState` | Syntax-checks and saves a parameterized routine script for this bot and acting account. Incrementing `version` keeps existing `state` unless `resetState: true`. Refused during untrusted unattended runs. |
| `list` | none | Lists this bot's saved scripts for the acting account with version, run counters, last status, and duration. |
| `get` | `name` | Reads one saved script's source code, `sha256`, `inputExample`, persisted `state`, and run history. |
| `delete` | `name` | Deletes one saved routine script. Refused during untrusted unattended runs. |

Prompt guidance for when to use `code_mode` and how to structure scripts lives in `server/runtime/bot-operating-principles.ts`, `server/runtime/prompt-sections.ts` (which appends a bounded index of up to 15 saved scripts), and the bundled `routine-scripts@1.0.0` skill (`server/skills/native-pack.ts`).

## Sandbox isolation and limits

Every `code_mode` run executes in an isolated Node.js child process (`server/tools/code-mode-runner.ts`) launched with:

- `--permission` (no filesystem or worker grants)
- `--no-addons`
- `--disallow-code-generation-from-strings`
- `--max-old-space-size=128`
- empty environment (`env: {}`) and disabled network/process globals (`fetch`, `WebSocket`, `net`, `tls`, `dgram`, `dns`, `http`, `https`, `child_process`)
- `vm.createContext` with `codeGeneration: { strings: false, wasm: false }`

Scripts receive `input`, `state` (for saved scripts), `console.log`, and an async `tools` proxy that sends JSON-RPC calls over Node IPC back to the coordinator.

| Limit | Value | Owner |
|---|---|---|
| Default timeout | `30_000` ms (`1_000`–`60_000` ms) | `server/tools/code-mode-runner.ts` |
| Max inner tool calls per run | `25` | `server/tools/code-mode-runner.ts` |
| Max serialized output | `32_768` bytes | `server/tools/code-mode-runner.ts` |
| Max log lines / total log bytes | `50` lines / `8_192` bytes | `server/tools/code-mode-runner.ts` |
| Child V8 heap cap | `128` MiB | `server/tools/code-mode-runner.ts` |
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

All four routes live under `/api/v1` (`server/http/routine-script-routes.ts`, `server/application/routine-scripts.ts`, `contracts/schemas/routine-scripts.ts`). Reads accept a signed-in session or a `read` token scoped to the bot; writes require a signed-in session (`403` for tokens). Unknown bots or bots the account cannot see return `404`.

| Method and path | Operation | Purpose |
|---|---|---|
| `GET /api/v1/bots/:botId/routine-scripts` | `routine_scripts.list` | List one bot's saved routine scripts for the acting account. |
| `GET /api/v1/bots/:botId/routine-scripts/:name` | `routine_scripts.read` | Read one script's source, `sha256`, `inputExample`, `state`, and run history. |
| `POST /api/v1/bots/:botId/routine-scripts/:name/reset-state` | `routine_scripts.reset_state` | Clear one script's persisted `state` cursor. Session only. |
| `POST /api/v1/bots/:botId/routine-scripts/:name/delete` | `routine_scripts.delete` | Delete one saved routine script. Session only. |

## Verify

Run the code mode unit tests, HTTP route tests, web panel tests, and static governance checks:

```sh
node scripts/test.ts test/tools/code-mode.test.ts test/application/routine-scripts-http.test.ts
npm --prefix web test -- test/panel/routine-scripts.test.tsx
npm run check:tool-governance && npm run check:agent-reliability && npm run check:docs-truth
```

## See also

- [HTTP API reference](http-api.md)
- [Action policy](action-policy.md)
- [Native skills](native-skills.md)
- [Bot computers](computers.md)
