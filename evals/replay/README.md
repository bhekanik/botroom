# Replayed agent runs

A replayed agent run drives a real Botroom runtime through an eval-sheet prompt, tool calls and all, with the model's answers read from a recording. It runs in `npm test` (`test/workers/agent-replay.test.ts`) and spends no tokens: no model and no network are reached. Tokens are spent only when someone records. No release step calls a model (D-995).

A case's check sees the tool calls and tool results of every model call in the request, in order, the calls of the bot's helpers included, because a bot hands most work to a helper (D-1150).

## Record and replay

- **Record:** `npm run evals:record -- TC-01 AU-18` records the cases you name; it refuses to run without one, because recording spends model usage (D-995). It uses your own Pi ChatGPT sign-in (`PI_AUTH_PATH`, or `~/.pi/agent/auth.json`) and the model in `BOTROOM_REPLAY_MODEL` (`provider/id`, default `openai/gpt-6.1-sol`). It writes `evals/cassettes/<case>.json` only after the case check and credential scan pass. Inspect the actual result before adopting it: a passing text check can still miss a wrong outcome.
- **Record through OpenRouter:** when the ChatGPT sign-in is out of usage, `BOTROOM_REPLAY_VIA=openrouter npm run evals:record -- <case>` sends the calls to the same model on OpenRouter, paid with your own OpenRouter key (`OPENROUTER_API_KEY`, or the `openrouter` entry in the Pi store). The runtime still builds every request for the sign-in model, so the cassette replays on the path bots use. The recorder accepts only the twin that OpenRouter's canonical slug and display name confirm (D-244, `model-identity.ts`), and the cassette names it in `via`. A run of all five cases cost about $0.26 on 2026-11-12.
- **Replay:** `node --test test/workers/agent-replay.test.ts`, or the full `npm test`. Check the skip count. A case without a recording is skipped, not passed. The skip names the record command.
- **Check who answered:** a cassette's `via` field names the model that answered when it was not the sign-in model. Recordings with `via: ollama/qwen3.8:27b-mlx` or `via: ollama/qwen3.6:35b-a3b-coding-mxfp8` came from a local stand-in on 18 and 19 November 2026. They prove that the runtime handles those answers. They do not prove how GPT-6.1 Sol answers. Replace them with `npm run evals:record -- <case>` when the sign-in has usage.
- **Run the release gate offline:** `npm run evals:replay` replays every case the way the release does and prints one line per case, then the result as JSON. It exits 1 when a case that is not quarantined has regressed or needs a re-record. It spends nothing.

## What a cassette holds

For each model call, in order: a digest of the request the runtime built, a digest of each part (model, system sections, tools, each message), and the assistant message the model returned. It holds no request text, so the system prompt, tool results and the person's message never land in the repository. The recorder refuses to write a cassette that contains any value from the sign-in store or the case's sentinel secret.

Before digesting, store ids (random UUIDs), message timestamps, tool durations, response ids, and the wall-clock `[sent …]` and `[Now: …]` stamps are normalised. Everything else counts, including the system prompt and every tool definition.

A background helper calls the model while its bot's turn is still running, so two chats can wait on the model at once. Each call therefore also records `answered`, the order in which the answers arrived. On replay, a request is matched to an unused recorded call with the same digest, and the answers are given back in the `answered` order. While two chats run, the player waits 50 ms between answers, so that each answer's tool calls finish before the next answer, as they did at recording. Ids and journal positions then come out in the recorded order. A cassette without `answered` replays in call order.

## The release gate

The release's `replay` step runs the same judge as `npm test` (`gate.ts`) over every case and gives each one a verdict:

| Verdict | Meaning | Blocks the release |
|---|---|---|
| `passed` | The requests match the recording and the case's check passes | no |
| `regressed` | The requests match, but the check now fails, so the conversation ends differently | yes |
| `needs-re-record` | A request to the model differs from the recording (prompt, tool, policy or tool-result change), or the run stopped before a recorded call | yes |
| `not-recorded` | The case has no cassette, so nothing was measured | no, and it is named |

A case in `quarantine.json` (`{"AU-17": {"reason": "…", "since": "2026-11-25"}}`) is still replayed and named with its true verdict but blocks nothing. The file must name real cases with a reason and a date. Never delete a case; quarantine it. The list is empty.

A stale recording blocks because a changed request is the change to how bots decide that the release exists to measure. Re-recording costs a few cents and one person, before the commit. The release itself never records.

## When a replay fails

A replay fails when the runtime asks for something the recording does not have. It also fails when the request changed, or when the run stops before a recorded call. The message names the case, which part changed and the re-record command.

An observed request mismatch stays `needs-re-record` if a later journey step also fails, such as waiting for a card the stale call never created. A matching recording whose journey fails stays `regressed`. Both verdicts block the release.

Re-record when the failure is a change you meant to make, such as a prompt edit, a new or changed tool, a different tool result shape or a new model. Read the new run before you commit the cassette. A recording that passes its check can still be a worse answer.

Do not re-record to make an unexpected failure go away. The failure means the bot now sees something different, and that is the finding.

## Cases

`evals/replay/cases.ts` lists sheet cases (`evals/autonomy.ts`, `evals/bot-computers.ts`) and the durable lifecycle journeys below. All run in-process: no bot computer, no worker. External reads are fixtures, for example `web_read` of `https://example.com/`. The clock starts at 2026-11-10 09:00 UTC. Single-turn cases keep `Date` fixed. Lifecycle journeys advance that same clock explicitly through `run.ts`. Timers stay real, and store rows replay with the same dates on any day.

Ids are numbered in order during a run (`run.ts` replaces `randomUUID` for code the run started; other code in the same process keeps real ids, because a stray id would shift every later id and change signed message references), so a model that repeats a computer's job id in its next call gets the same id on replay. A case can give the bot its own computer with a browser and a shell (`browser`, a map of address to page), a paired Mac with open tabs (`tabs`) or a Mac with full access (`shellMac`), all from `browser-fixtures.ts`; a page with a `form` takes fills and clicks, and `aboutYou` seeds the person's About you; a case's check reads which addresses the bot's own browser opened, the fills and clicks it made (`formSteps`), the jobs the Mac was sent and the cards raised. A case can bring its own pages (`webRead`), a paired computer with a fake Google account (`google`, `reference-task-fixtures.ts`) and the three counts of one request (`referenceTask`). AU-36 is the reference task: six listings open in the person's tabs on sites the request does not name, read in the bot's own browser, a sheet made through the real connector code, and a result of 0 cards, at most 3 messages and no time asked of the person. The release pipeline replays it with every other case in the `replay` step and records the counts. Its live twin, with real pages and a real model, is `scripts/eval/reference-task-live.ts`.

The browser-driven live probe (`evals/live/`) and the hand-run sheets stay as acceptance checks against a real bot. Replay proves the runtime still behaves as it did for a recorded answer. It does not prove a new model or prompt answers well.

## Goal lifecycle recordings have separate proof limits

After the parent approves the shared test window, run the harness mechanics check first:

```sh
agent-work run -- /Users/alex/.local/share/mise/installs/node/24.22.1/bin/node --test --test-concurrency=1 --test-name-pattern='separate owner goal decision' test/workers/agent-replay.test.ts
```

The mechanics check passed with a scripted provider and an in-memory cassette. It tests recording across an owner decision and a clock jump. It is not real-model calibration.

After integrating prompt and tool changes, record only the named cases the parent authorized. Provider waits run outside the CPU queue. Offline checks use the queue:

```sh
node evals/replay/record.ts GOAL-02 RECOVERY-02
agent-work run -- /Users/alex/.local/share/mise/installs/node/24.22.1/bin/node --test --test-concurrency=1 --test-name-pattern='replayed agent run (GOAL|RECOVERY)-' test/workers/agent-replay.test.ts
```

GOAL-01, GOAL-02, RECOVERY-01 and RECOVERY-02 have real-model recordings. Strict replay decides whether they match the current contract. The [verification record](../../docs/delivery/verification/outcome-recovery-acceptance-20261207.md) records the new goal and original-page recovery runs.

| Case | Actual trigger | Required observations |
| --- | --- | --- |
| GOAL-01 | The separate owner actor approves the exact pending goal card. The clock advances past the item's actual due time, then `wake.tick()` runs. | One scheduled run keeps the original root, conversation, owner and offered budget. That run publishes one stored page from the fixture source, records done with evidence, and completes before the final reply is checked. A second tick changes nothing. |
| GOAL-02 | The same owner approval precedes goal withdrawal and conversation Stop, both before the owed wake. The clock then crosses that deadline. | The mandate ends as stopped, no root capability remains, and pending root recovery does not remain. Neither tick makes another model call, artifact, wake result or completion. No runtime restart occurs. |
| RECOVERY-01 | The model publishes the requested arithmetic page. A temporary receipt-store fault keeps the initial outcome absent. The real durable runner reaches its admission hook, then resumes. | The original page and version remain unchanged. One same-root, same-conversation recovery records done with the actual artifact link. `prepareRequests: true` executes understanding and supplies the advisory brief. |
| RECOVERY-02 | A temporary initial outcome receipt-store fault prevents any attempted outcome insert. After initial settlement, the fixture removes its fault. The separate owner actor deletes the original page while the real durable recovery waits at admission, then releases it. | The recovery records blocked and reports the missing artifact. It neither replaces the page nor claims done. A later runner interval repeats nothing. |

`goal-fixtures.ts` records snapshots before approval, after approval, before the due wake, after the wake and after a repeated tick. It reads actual rows and published `index.html` bytes. It never sets an approved flag or installs permission grants. The journey hook exposes the runtime and clock for later Pause/Resume coverage, but calls no proposed Pause API.

Before advancing the clock, the goal journey waits for the exact card's actual decision continuation to settle. Final reply checks read the bot's visible journal message for the completed run, not the last response from an unrelated utility model call.

These goal and recovery journey cases replace synchronous 16-byte random values with scoped deterministic bytes. Page ids use this source, so the same artifact link survives replay. UUIDs keep their existing independent counter. Live model transport calls during recording wrap `streamSimple` in `outsideIdScope` (`evals/replay/run.ts`, `evals/replay/record.ts`) so transport-level `crypto.randomBytes(16)` calls (such as `openai-codex` WebSocket handshakes) do not shift deterministic page ids between recording and replay. Other cases retain their current randomness behavior. All data remains in the disposable local runtime. Their page origin is the synthetic `https://botroom.example`, so the actual returned link also passes the runtime's artifact-link check without starting a server.

The clock advances only through the journey hook. The harness disables that runtime's automatic wake interval and invokes the real wake tick itself. This prevents wall-clock timing during recording from starting a second wake.

RECOVERY-01 enables production-style preparation and selects the supplied model for understanding through the real owner background-model setting method. Its check requires the actual understanding call and the execution request's advisory brief. Other cases keep their existing preparation setting. No classification call is added to old recordings.

The recovery prompts explicitly request a first-turn outcome omission to isolate the nudge. These cases test the recovery response. They do not measure how often a primary model omits an outcome naturally. Both cases install a case-owned TEMP SQLite trigger before the initial owner submission. It aborts only inserts into that disposable connection's `run_outcomes`, before any outcome persists. A model that attempts an outcome receives the real storage error through the normal tool path. A model that omits the outcome still meets the original precondition. Both the initial turn and recovery use the same supplied model transport. No response is replaced or removed.

After the initial submission settles, the recovery fixture verifies and removes only its own trigger before observing admission or deleting the page. Final cleanup also attempts restoration and closes the runtime even if ownership verification fails. RECOVERY-02 uses the actual owner deletion method, never a fake approval or database flag. Inspect the actual initial tool results when recording: report a receipt-store failure only if an outcome insert actually failed. This controlled fault is not a measurement of spontaneous omission. Earlier tapes and failed measurements retain their original provenance. A new whole real-model recording and strict replay remain required for this changed fixture input.

The original scripted Stop baseline was red: crossing the deadline after withdrawal and conversation Stop created another task-chat model run and delivered a wake. The integrated product fix passes the strict no-later-call/effect check. The fixture now awaits actual stop reconciliation before it captures the stopped state. It does not change the clock or relax the no-effect assertion. The dated recording packets preserve later real-model measurements and their source limits.

These cases do not by themselves close S79, S80, hostile-page mandate spike S81 or all of S82. See the [implementation handoff](../../docs/build-log/durable-outcome-evaluations-20261125.md) and the dated verification packets for the actual measured scope.

The two recovery mechanics checks passed with the scripted provider. Run them without a model or saved cassette:

```sh
agent-work run -- /Users/alex/.local/share/mise/installs/node/24.22.1/bin/node --test --test-concurrency=1 --test-name-pattern='missing-outcome journey' test/workers/agent-replay.test.ts
```
