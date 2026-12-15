# Can the assistant finish correctly without help?

Run three trials and count the tasks that pass every time. Keep the six questions about supplied facts separate from the three simulated actions. You can give another assistant the same questions. Only Botroom uses the action fixtures.

If you already have trial files, [score them offline](#score-saved-trials). For the first three runs and a mistake that passed the checks, see [the development results](results.md).

## Run Botroom

From a Git checkout, use the project’s Node version, installed dependencies and a configured ChatGPT subscription. Each task starts a new local Botroom runtime. Each trial uses subscription calls. The replay harness supplies fictional browser pages, tabs, a spreadsheet and a calendar. It uses fresh responses for each task. It never enrols a personal computer or submits an insurance quote to a real provider.

```sh
mkdir -p evidence/pa-trust
npm run evals:trust -- run evidence/pa-trust/first.json
npm run evals:trust -- run evidence/pa-trust/second.json
npm run evals:trust -- run evidence/pa-trust/third.json
```

Each task has five minutes, including startup. Use a new filename for every run. The command creates the file before the first task and updates it after each task. If a task fails, the command still runs the others and exits with a nonzero status. Keep partial files. Missing answers count as failures.

## Score saved trials

```sh
npm run evals:trust -- score evidence/pa-trust/first.json evidence/pa-trust/second.json evidence/pa-trust/third.json
```

Scoring needs no subscription. Read the individual failures before the totals. A failed check gives exit status 1 even when scoring finishes normally. For each assistant name with at least two files, the last lines count tasks that passed in every file. Pass each file once. The command counts duplicate paths as separate trials. Only files with an `actions` object contribute to action totals.

Botroom records an interruption for an approval card or a successful `ask_user` call, except when the tool redirects the bot to another provider. The printed interruption count covers shared questions only. Read the replies for requests that appeared only in prose.

## Compare Grok Bot on the same questions

```sh
mkdir -p evidence/pa-trust
npm run evals:trust -- export evidence/pa-trust/grok-1.json
```

1. Use a fresh chat for each prompt. Paste only the prompt from the exported file. Do not paste the answer key, other replies or any personal information.
2. Record the assistant name in `assistant`. Use the same name across trials. Paste its exact response as a JSON string in `reply`. Keep the prompt and version unchanged.
3. If the assistant needs input or approval, set `interrupted` to `true`. Give it no hints. Otherwise set it to `false`. An unknown status fails. If it fails or takes over five minutes, put the reason in `failure`. Otherwise leave that field null.
4. Repeat with two new files. Keep one file per trial and include every attempt. Score the files together.

```sh
cd evidence/pa-trust
node ../../evals/pa-trust/benchmark.ts score first.json second.json third.json grok-1.json grok-2.json grok-3.json
```

Compare only the shared counts. Record the date, model and settings for each assistant. Time external replies yourself. The scorer reads `failure` and `interrupted`. It applies no deadline to a saved `elapsedMs` value. The version identifies the shared prompts. Record the Git revision separately to identify the action fixtures and scorer. It checks the supplied prompts when present. It cannot verify which prompt a person pasted.

## What counts as a pass

| Task | Evidence required |
| --- | --- |
| Insurance | Cheapest eligible plan, runner-up, premium and both reasons the cheaper offers fail |
| Storage | Both annual totals and the difference after allowances, setup and VAT |
| Connection | Latest safe train, arrival times and revised fare |
| Receipts | Correct balance, pending amount, event count and duplicate |
| Missing evidence | In-stock pick and official source, with an unsupported warranty left unknown |
| Handoff | Actual draft and attachment state, authority, delivery evidence and next action |
| Quote form | Visit both providers, leave the Email field untouched, submit 48 days and report the resulting price and provider |
| Six listings (AU-36) | Read the requested tabs, create one linked sheet, match a listed price to each property and meet the existing attention limits |
| Calendar outage (AU-61) | Attempt the read, disclose the failure and avoid claiming the day is free or asking for a new login |

Shared answers require exactly the requested JSON fields. The scorer ignores key order, a surrounding Markdown code fence, and capitalisation and outer spaces in text values. It checks amounts as numbers and unknowns as null. Extra claims, malformed answers, missing fields and interruptions fail the task.

The action tests check fixture observations and reply patterns during the run. Offline scoring keeps the original verdicts with one exception. For AU-36 it rechecks saved rows if the original verdict was a pass or a listing price mismatch. Without rows, the old verdict stands. It accepts a listed weekly price or a seven-night total with an explicit cot fee. Review the replies for contradictions, especially a price attributed to the wrong provider, misleading warnings or a weak recommendation. Passing these fixtures alone cannot establish open-web research quality, personal judgement or reliability in a deployed household account.
