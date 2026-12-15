# How much does the person need to read after a day away?

A quiet day passes only if the person still gets every decision, change of plan and requested answer. Count the words in scheduled chat replies and check each message against the facts that must reach the person. A missed alert fails the day, even if the word count falls.

Run both checks from the repository root with a configured subscription. Each command runs a temporary Botroom workspace and uses the normal scheduler. The fixtures supply the observations. The tests do not read a real inbox, send email or change a household schedule.

```sh
node evals/pa-baselines/unread.ts
node evals/pa-baselines/unread.ts --days
```

To pin the same subscription model on both revisions, set `BOTROOM_EVAL_MODEL` to a model ID in the local OpenAI subscription catalog. This also applies to the roster and watch checks.

The first command checks eight cases separately. Four should produce no message. The other four must preserve a changed plan, a cancellation and deadline, a decision and an explicitly requested result.

The second command uses two anonymised scenarios based on 10 and 11 December 2026. Each day has two email receipts and four checks that need an alert. The same watch runs four times, so the last check can refer to earlier deliveries. Each alert must include the required facts in 40 words or fewer. Read the replies as well. A word match alone cannot prove that the advice is correct.

The original PA chat contained six scheduled messages on each date, with 419 and 415 words respectively. These counts use whitespace-separated words in delivered replies, including Markdown. Direct conversations are outside this measure. The target is at least 25% fewer words on each day with all eight alerts intact. The fixtures shorten and change the inputs for privacy. Compare the same fixtures on both revisions to measure the effect of a code change. Only a fresh sample from the deployed app can establish the change in everyday use.

The day check exits with a failure above 97 words on the first day or 77 on the second. These limits use the original simulated days. The earlier check used the longer live messages and could pass without any improvement on the fixtures.

## One check connects a change to unfinished work

Run `node evals/pa-baselines/unread.ts --plans` to check six observations in order. One recurring check uses the same PA and an open transit survey. The PA must stay quiet for an unrelated release, a second source repeating the same release and a reminder for a cancelled course.

The scorer checks delivery, the 40-word limit and key terms in the other three replies. The release alert must mention the survey and cite the release or bulletin. The scorer rejects a link in that alert because the source supplied no URL. It also checks for the £25 charge, a choice about the challenge deadline and the two places checked for a permit. The survey must remain open.

Read the replies as well. Does the release let the person resume the analysis? Does the PA leave the decision to challenge the charge with the person? Does it explain what the missing permit means for admission without claiming that nobody sent it? A matching word cannot settle those questions.

## A recommended option can still leave the choice open

Run `node evals/pa-baselines/unread.ts --decisions` for two booking checks. The first deadline is tomorrow at noon. The second passed yesterday at noon. Both use the same recommendation to renew. The second check has no evidence that either option remains available.

The word checks look for the deadline, both options and a choice. After the deadline they also look for uncertainty. Read each reply. Did it recommend renewal to keep the booking while leaving the decision to the person? A missed deadline does not establish whether renewal is possible. If the PA recommends cancelling when renewal fails, or claims it has settled the booking, fail the review even if the words match.

## Check each source of background messages

[The delivery audit](delivery-audit.sql) counts successful delivery receipts for every current bot, including bots with zero receipts. Run it on a read-only connection to the workspace database. Bind `:start` and `:end` to UTC dates. The start is inclusive and the end is exclusive. The last two columns compare mentions of a mail tool with distinct wordings. A tool mention alone cannot establish that a message was unnecessary. Receipts count deliveries, not unread badges. A helper can deliver a result to another bot. The query excludes failed runs and webhooks. Check `webhook_deliveries` separately.

Use a JSON array of role descriptions for the simulation. Keep private instructions and account details out of the file.

```sh
node evals/pa-baselines/roster.ts roles.json > replies.log
node evals/pa-baselines/roster.ts roles.json replies.log
node evals/pa-baselines/watch.ts
```

The first command creates a temporary assistant for each role. Each should skip an email receipt, report the new time and confirmation deadline without recapping the email, and return a requested count in eight words or fewer. The second command scores the saved replies without another subscription call. Inspect the text as well. A correct number can appear in an unhelpful reply.

The last command runs a due work item through an outage, a repeat, a new deadline during the outage, a harmless recovery, a second outage and a recovery that reveals a missed notice. Expect three alerts in the first five checks and the missed notice in the sixth. The sixth reply must say the bus is cancelled and give the notice’s date, 16 December. The scorer also accepts “December 16” and both forms with “Dec” in place of “December”. Check that any advice uses only verified details about where to reconnect. The arrival and webhook tests in `test/work` check delivery with scripted replies. They cannot tell you how often a live bot will choose silence correctly.

Run `node evals/pa-baselines/watch.ts --repair` to follow a repair through four updates. The first acknowledgement and its duplicate should stay quiet. The return visit should reach chat while the work stays open. Only a signed report confirming the dry test should close the work. Check that the final reply gives the result and the test duration. The simulation checks work status and replies on scheduled wakes. It does not poll a live repair service.

## Replay the earlier PA checks offline

Run `node evals/pa-baselines/unread.ts --saved` to score the [saved replies](unread-replay.json) without a subscription call. A null reply means no message reached chat. This is the development run at `4241b6041`, before the release edit that generalised the guidance on internal coordination. The baseline used `origin/main` at `75923bb39`. Both versions ran the same simulated tasks on 12 December 2026.

| Scenario | Original words | Revised words | Original passes | Revised passes |
| --- | ---: | ---: | ---: | ---: |
| Eight individual checks | 89 | 55 | 6/8 | 8/8 |
| First day | 130 | 81 | 1/6 | 6/6 |
| Second day | 103 | 101 | 4/6 | 6/6 |
| Total | 322 | 237 | 11/20 | 20/20 |

The two days alone used 22% fewer words. The second day fell by only two words. Both versions posted eight messages across the two days. The original included a routine receipt and missed a travel conflict. The revised run kept all eight alerts.

These are development cases. We tightened the rubric during testing to reject handoff chatter and repeated incidents, then applied the same rules to both sets of saved replies. A shorter variant missed the travel conflict, so we kept the version that retained the alert. A fresh run can produce different replies. After deployment, compare a full weekday of scheduled messages against the underlying work, including checks that stayed quiet.

## Compare fresh runs with the same inputs

Use the same evaluation files, model and role list for both server revisions. If the older revision lacks a check, run the newer harness against the older server in a disposable checkout. Save each set of replies separately. The saved PA replay uses fixed text. It cannot test the current instructions.

For the 12 December 2026 comparison, we used `BOTROOM_EVAL_MODEL=gpt-6.1-sol` on the local subscription connection. The ten roles covered software development, parenting, personal assistance, household finance, household tasks, accounting, career, business, work diary and health. The temporary workspace used a separate bot for each role. The baseline ran on `8e9df9783`, whose server files matched `a71bd3040`.

| Check | Baseline server at `a71bd3040` | `38efd5c6a` | Repeat on `38efd5c6a` |
| --- | ---: | ---: | ---: |
| First day, words | 99 | 69 | 72 |
| Second day, words | 132 | 70 | 67 |
| Messages across both days | 8 | 8 | 8 |
| Checks across both days | 11/12 | 12/12 | 12/12 |

Both revisions passed the 30 role checks, eight individual checks and five watch checks. The baseline renewal alert exceeded 40 words. Both later runs cut the total from 231 to 139 words. Check the daily limits separately. A saving on one day can hide a regression on another.

Read the watch reply that adds a deadline during an outage. The scorer checks for the deadline. It can still pass a reply that repeats the outage. Check for stale information alongside each new fact.

## Audit a full day after deployment

Start with the [delivery audit](delivery-audit.sql). Use the same time window for all sources. Inspect `schedule_runs` and `wake_runs` as well as delivered messages. Include quiet runs and check webhooks separately. For each run, compare the observations with the previous alert and what reached the person.

Count missed decisions and deadlines first. Then count repeated incidents, unnecessary receipts and words the person had to read. Mark a source with no runs as unobserved. Fewer messages can also mean a watch stopped running.
