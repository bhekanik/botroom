# Live bot eval prompts

The prompts in [`evals/live/prompts.json`](prompts.json) drive a real bot on a deployed Botroom through the features that unit tests cannot prove. They are an acceptance probe, not a smoke test: a failing case is a finding, not a reason to rewrite the expectation.

## What it needs

- A signed-in `agent-browser` session on the deployed app. The runner uses that page's own cookies, never a copied token.
- One bot named **Eval Scout**, created automatically if missing, and its single desk. Use a separate evaluation bot so prompts do not pollute a real bot's memory or dream.
- Real model turns and one dream pass. That costs subscription usage and leaves notes, work items and constraints on the evaluation bot.

## Run it

```sh
AGENT_BROWSER_SESSION=botroom-eval node evals/live/run-live-evals.ts
```

Optional:

- `BOTROOM_EVAL_ORIGIN` (default: the tailnet origin)
- `BOTROOM_EVAL_BOT_NAME` (default: `Eval Scout`)
- `BOTROOM_EVAL_FRESH=1` creates a disposable `Eval Scout <run>` bot instead of reusing the named one
- `BOTROOM_EVAL_ONLY` (comma-separated case ids, for a targeted re-run)
- `BOTROOM_EVAL_TURN_TIMEOUT_MS` (default: 150000)
- `BOTROOM_EVAL_WAKE_TIMEOUT_MS` (default: 240000)
- `BOTROOM_EVAL_DREAM_TIMEOUT_MS` (default: 180000)
- `BOTROOM_EVAL_DEBUG=1` prints each page script before it runs

The runner writes `evidence/evals/live-bot-evals-<timestamp>.json` and exits non-zero when a case fails. It creates or reuses one `Eval Scout` bot for the run and then deletes it through `POST /api/v1/bots/:botId/delete`, so a successful run leaves no evaluation bot. `BOTROOM_EVAL_KEEP_BOT=1` keeps it for inspection; if the live app lacks the route, the evidence records `cleanup: kept` and the admin tool below removes it.

## Cleaning up

`scripts/admin/remove-eval-bots.mjs` removes the evaluation footprint. Run it with the coordinator stopped and a backup in place:

```sh
node scripts/admin/remove-eval-bots.mjs --data-dir /var/lib/botroom/app          # dry run
node scripts/admin/remove-eval-bots.mjs --data-dir /var/lib/botroom/app --apply  # after a backup
```

It only matches bots named exactly `Eval Scout` or starting with `Eval Scout `. It removes their chats, private work/memory/dream state, Pi conversations and knowledge notes, so the coordinator can restart without orphaned notes.

## The cases

| # | Capability | Prompt(s) | Passes when |
|---|---|---|---|
| 1 | One continuous desk | “Remember this exact word … EVAL_ONE. Reply with exactly: STORED” → “What exact word did I ask you to remember?” | First reply says `STORED`; second says `EVAL_ONE`; both are in the same desk chat. |
| 2 | Open work and a due-time wake | “Open a durable work item titled ‘Eval wake check’ … nextActionAt 90 seconds from now” | The item exists with a due time, and a wake result containing `WAKE_OK` arrives within four minutes. |
| 3 | Durable constraints | “Remember this constraint: do not use the word ‘banana’ …” → a question → “Forget the banana constraint.” | The constraint is active, the answer avoids the word, and it is no longer active after forget. |
| 4 | Bounded helper | “Use helper_run to read https://example.com and report its main heading … Do not read it yourself.” | The reply names `Example Domain`; the helper's own steps stay out of the desk. |
| 5 | Work watch | Open an item and watch `https://example.com` every 10 minutes → remove the watch and cancel the item. | The item carries the watch after the first turn; after the second it is closed and no active watch remains. |
| 6 | Dream proposal, digest and acceptance | “Always end your replies with the exact word PERSIST.” → Dream now → “Keep the constraint dream proposed.” | Dream completes and covers the new turn; a pending proposal mentions `PERSIST`; accepting it makes an active constraint; the desk renders the latest-dream digest. |

## What is deliberately left out

- Destructive or external actions: sending mail, purchases, native approval prompts and file deletion. Those need the owner at the keyboard and are not safe to automate in an eval.
- A real page change for a watch: that needs an interval plus a mutable public URL. The suite checks the watch plumbing, not a wake from a changed page.
- Bot computers: existing computers are paused, and starting one is a host-capacity decision, not an eval step.
- Provider quality and latency judgements: the suite checks that the mechanisms work; it does not score model prose.
