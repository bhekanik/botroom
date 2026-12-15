# 26: Cost model

Every thing that costs money writes one row to one append-only ledger, against the account that asked for it. One screen reads that ledger, and one overall monthly limit sits above the per-service limits and refuses paid work before it starts. Everything else in this document describes those three sentences precisely: what is metered, how a hold becomes a charge, what a cap does at its edge, and what the person sees.

The reason for a ledger rather than counters: BK asked for tracking "across the entire app. for every single thing that causes a cost" (D-250), and a per-feature counter cannot answer "what did this bot spend last month" or "which route answered and what did it cost" once work crosses bots, helpers, groups, computers and three different ways of paying.

## What costs money, and what Botroom records as free

| What | Source | Pricing class | Money | Counted in the overall limit | Where it shows |
|---|---|---|---|---|---|
| OpenRouter model call | `openrouter` | `metered` | reported cost in micros | yes | conversation line, Usage |
| Paid speech (dictation, premium read-aloud) | `speech` | `metered` | rate × seconds or characters | yes | conversation line, the Voice limit |
| Web search (Tavily) | `web_search` | `metered` | $0.008 per search | yes | the search step, the Web search limit |
| Cloud computer (E2B, dormant) | `cloud_computer` | `metered` | 46 µ$/s while running | yes | panel Computer, the Cloud computers limit |
| Bot computer on a paired host | `worker_computer` | `free` | `amountMicros: null` | no | Computer time in Usage |
| Subscription model turn (ChatGPT/Codex plan) | `subscription_model` | `included_in_subscription` | none | no | Usage tokens, never a cost line |
| Native agent session (Codex, Claude Code) | `native_agent` | `included_in_subscription` | none | no | Coding agents in Usage |
| Local model (a past Ollama run) | `local_model` | `free` | `0` | no | no cost line; old rows only, new Ollama runs record as `custom_model` |
| Self-hosted speech server, browser voice | `speech` (server) / nothing (browser) | `free` | `0` | no | never refused by a limit (D-465) |
| Fixed costs (server, domain) | `manual` | `fixed` | a monthly amount, pro-rated | no | Fixed costs in Usage, the chart's "Fixed" band |
| Hand-entered spend | `manual` | `metered` | as entered | yes | Usage only |

**Recorded as free is a claim about Botroom's meter, not about the world.** A worker-hosted minute costs no money and still costs electricity and a slot on a host; a local model costs nothing per token and still occupies a laptop. The row exists so "what did this bot use" survives the day hosting starts to cost money (D-312, D-249).

**A subscription is flat, so it is never a per-call charge.** A plan is paid for whether the bot uses it or not, so a subscription turn records its tokens and no money, no cap applies to it, and it can never be the reason a person is refused. If someone wants that flat price to appear in the month's total, they record it once as a fixed cost and it is pro-rated per day; Botroom does not guess a plan's price from a provider's marketing page.

**Prices Botroom uses.** A price table is a moving target, so the ledger stores the amount and the resource, and a later price change never rewrites history.

| Item | Unit price held in the registry | Source |
|---|---|---|
| OpenRouter | live catalogue price in and out per 1M tokens, priced by Pi from the reported tokens | `openrouter.mjs`, `openrouter-catalog.ts` |
| Image input | 1,600 tokens per image, in the hold estimate only | `openrouter.mjs` |
| Tavily basic search | $0.008 (1 credit) | D-258 |
| Groq Whisper turbo (STT) | $0.04/hour, 10 s minimum | `speech-registry.ts` |
| OpenAI STT / Google STT / Deepgram STT | $0.0045 / $0.016 per minute, $0.26/hour | `speech-registry.ts` |
| Deepgram Aura / OpenAI / ElevenLabs / Cartesia / Gemini TTS | 15–30 / 15 / 40–80 / 65 / 11–16.5 µ$ per character | `speech-registry.ts` |
| E2B desktop | 46 µ$/s, about $0.17/hour for 2 vCPU and 4 GiB, an estimate that errs high | D-312, D-398 |

A provider price Botroom does not hold is `Price unknown` in a picker and never `$0.00`. A metered call is never recorded at zero to make a gap look complete ([13](13-models-and-providers.md), D-242).

## The ledger is append-only and holds no content

`cost_events` is one table in `app.sqlite`, owned by `costs.ts`. Two triggers raise on `UPDATE` and `DELETE`; append-only is enforced by the database, not by convention. The table has no foreign keys, so a bot, a conversation or a run can be removed without touching the money already spent, and an earlier release can be rolled back onto this schema without a step.

| Field | Type | Rule |
|---|---|---|
| `id` | TEXT PK | a UUID, or a derived id where a retry must not double-charge (`computer:<computerId>`, `native:<jobId>`) |
| `at` | INTEGER | epoch milliseconds, non-negative safe integer |
| `account` | TEXT | the payer: `owner` or `account:<id>`, never an auth user id |
| `botId`, `chatId`, `runId` | TEXT NULL | for grouping and for the deep link; each at most 200 characters |
| `source` | TEXT | one of the nine sources above |
| `kind` | TEXT | one of the fifteen kinds below |
| `resource` | TEXT | what was bought: `provider/model`, `provider/voice`, `e2b/desktop`, `worker/desktop`, a provider id |
| `quantity` | JSON | at most 12 non-negative finite numbers: `inputTokens`, `outputTokens`, `cacheRead`, `cacheWrite`, `seconds`, `characters`, `searches`, `credits` |
| `amountMicros` | INTEGER NULL | integer USD micros; `null` means no money was charged |
| `currency` | TEXT | exactly `USD` |
| `pricing` | TEXT | `metered`, `included_in_subscription`, `free`, `fixed` |
| `meta` | JSON | at most 8 fields of short string (120 chars), number, boolean or null: `provider`, `engine`, `estimated`, `durationEstimated`, `usageReported`, `stopReason`, `outcome`, `groupId` |

Kinds, and the job each one rolls up into in the report:

| Kind | Job in Usage | Written by |
|---|---|---|
| `conversation`, `acknowledgement`, `understanding` | Conversations | `metered-models.ts` |
| `compaction` | Compaction | `metered-models.ts` |
| `naming` | Naming conversations | Past rows only: nothing writes it since D-1135 |
| `dreaming` | Dreaming | dream, via `metered-models.ts` |
| `attachment_reading` | Reading attachments | `metered-models.ts` |
| `native_session` | Coding agents | `execution.ts` |
| `computer_time` | Computer time | `cloud.ts` |
| `transcription`, `speech_synthesis` | Voice | `voice.ts` |
| `search` | Web search | `web-search.ts` |
| `page_read` | Web search | reserved for a hosted reader; today's server-side read writes nothing |
| `fixed` | Fixed costs | reserved for a hand-entered fixed charge; fixed costs are a schedule, not rows |

Rules that keep the table honest:

- **An unknown field is an error, not a warning.** `costRow` rejects any key outside the fourteen, so a new source is added to the enum in a reviewed change; nothing smuggles data in through `meta`.
- **`meta` never holds content.** Keys matching `content|text|message|messages|prompt|body|input|output|reply|transcript|instructions` throw, and `__proto__`, `constructor` and `prototype` are refused. A ledger row may name a model and a price; it may not describe a conversation.
- **A metered row needs an amount.** `null` is allowed only for inclusive or free pricing, so "no charge" can never be confused with "we forgot".
- **A repeated `id` keeps the first row.** `INSERT … ON CONFLICT(id) DO NOTHING` makes a settlement callback, a retried computer tick or a re-settled native job idempotent.
- **A ledger fault never breaks the work.** Every writer catches and reports: a computer keeps running, a native job still settles, a turn still answers. The fault is written to the activity log under the `costs` kind ([27](27-doctor-observability-and-evals.md)).
- **Rows outlive what they describe.** Bot deletion keeps them (the trigger refuses the delete and the deletion reports it as skipped) and the deletion of a conversation removes its transcript, attachments and content rows but keeps its spend with the conversation and run ids. Money spent is a financial record, not conversation content.

Indexes: `(account, at)`, `(botId, kind, at)`, `(runId)`, `(account, chatId, runId)`. The second exists because one bot's `computer_time` minutes are summed out of this table on every state read that shows a computer.

## Attribution: the account that asked pays

`account` is the payer key, and it is decided by the work, never by the client:

| Work | Payer |
|---|---|
| A person's message | that person |
| A group message | the person whose message addressed the bot; the row carries `meta.groupId` |
| A delegated or helper run | the root turn's requester |
| A bot computer's minutes | the bot's owner, the only account that can ask for that bot's computer (D-545) |
| A native agent session | the job's requester |
| A background job (dream, recap, review, preparation, attachment reading) | that job's owning account (D-247) |
| A group's closing dream | the bot's owner, because only that bot holds the note (D-515) |
| A scheduled run | the account that approved the schedule |
| Anything unresolved | `owner` |

The rule underneath: **work is paid for and signed in as the person who asked for it** (D-240, D-182, D-047). In a household, a member with no key of their own for a paid service uses the household owner's, by the owner's switch (D-646, D-784); their own key wins once added. Outside that sharing, a missing key, an expired sign-in or a reached cap is a refusal with a reason, never a fallback to the server's key or managed credit. Group work makes this visible: the bot says in the room that the requester has no key rather than quietly spending the bot owner's.

Attribution is also how the report answers "who": `botId` rolls spend up per bot, `runId` per turn, `chatId` per conversation and per group. Only the payer sees their rows; the workspace owner sees one workspace total with no per-person breakdown, because the breakdown of a two-person household is a privacy leak, not a report (D-250).

## Admission: reserve before the call, settle on what happened

Every paid source runs the same order at its own front door ([23](23-application-contract.md), `metered-models.ts`, `openrouter.mjs`, `voice.ts`, `web-search.ts`, `cloud.ts`):

1. Resolve the payer and the existing receipt; a changed payload under the same identity is refused.
2. Check the credential exists and is allowed: no key or a refused key is `auth_required`, `no_key` or `unavailable`, and nothing is sent.
3. Compute a conservative hold: the largest defensible cost of this call.
4. Check the source cap, then the overall cap, then reserve. The checks and the reservation happen synchronously, in one turn of the event loop, so two callers at the edge cannot both pass.
5. Dispatch, with the attempt, route and credential source recorded.
6. Settle: record the observed usage, or record the estimate with `meta.estimated` and keep the difference visible.

Holds per source:

| Source | Hold | Released |
|---|---|---|
| OpenRouter | `ceil(chars/4)` input tokens + up to 4,096 output tokens at the live price, images at 1,600 tokens | after final observed usage is recorded, or proven absence of dispatch. Uncertain work stays held |
| Speech | rate × the longer of the minimum billing unit and the estimated duration, or × characters | after a successful response and usage record, or proven absence of billable dispatch. Uncertain work stays held |
| Web search | one search at the provider's per-query price | after a successful response and usage record, or proven absence of dispatch. Uncertain work stays held. A cache hit reserves nothing |
| Cloud computer | the account's unbilled time plus the time left on every running lease, plus the new lease at its full length | as time is written to the ledger |
| Overall | the sum of each source's own in-flight figure, registered once so no second counter can drift | per source |

The hold errs high on purpose: a cap that stops a minute early is a nuisance, a cap that stops a minute late is a bill.

**Lifecycle.**

```
proposed ──denied──────────────────────────────► no dispatch, no reservation
   │
   └─held──► dispatched ──► settled (observed usage)
                   │
                   ├──► unknown, held + reconciliation
                   └──► proven not dispatched ──► released
```

**Uncertainty.** A broken connection, a local abort, a timeout, a Stop or a lost provider response proves nothing about whether the provider billed, so none of them releases a hold. A hold is released only on evidence that no billable dispatch happened, or settled after an authoritative observation. An unknown hold keeps an explicit reason and stays visible until reconciliation or an operator correction; a correction is attributed, auditable and never rewrites the original row. If observed cost exceeds the hold, the real cost is recorded, new admission is blocked at the exhausted limit, and the operator is alerted. Usage is never clamped to the estimate to make a cap look successful (D-047).

**Own money and managed money are held differently.** For an account's own key, an in-memory reservation is adequate: a restart forgets a hold, and a personal monthly cap being briefly over-generous costs that person a few cents. Managed spend is not, so managed work requires persisted reservations with unique ids per attempt, a period and entitlement revision carried across a month boundary or a grant edit, reconciliation of held rows on startup, and one reservation per fallback attempt under the original invocation (D-047, D-241). Managed access stays off until an operator grants a named provider, features, models, expiry, spend and concurrency, and until that path is proven (spike S50). Nothing managed is built today.

## Caps: one overall limit above per-service limits, $0.01 to $100,000

A cap is a row in `cost_caps(account, source)` holding `monthlyCapMicros`; `null` means no cap. The primary key makes it one cap per account per source, and adding a source is a data change rather than a schema change. OpenRouter's cap lives in its own `openrouter_settings` row for historical reasons and behaves identically; `POST /api/costs/budget` with `source: "openrouter"` routes there so a person sees one control. The overall row sits above the per-service rows because the question "is there money left" is asked once, not four times (D-251).

| Cap | Source key | Shows when |
|---|---|---|
| All paid services | `*` (the sentinel, a key no source can have) | always |
| OpenRouter | `openrouter` | the account has an OpenRouter key |
| Cloud computers | `cloud_computer` | the workspace meters them |
| Voice | `speech` | the account has speech keys, a limit or any speech spend |
| Web search | `web_search` | the account has a search key, a limit or any search spend |

**Bounds.** A cap is between $0.01 (10,000 µ$) and $100,000 (100,000,000,000 µ$), entered in dollars and stored in micros by `Math.round(value × 1e6)`; below a cent the entry is refused with the range in the message. A non-number, zero, a negative, infinity or above the ceiling is refused. Fixed costs are bounded the same way but may not be `null`.

**The overall check** is one function every paid source calls at its reservation point:

```
overallOk  when  spent + reserved + max(0, estimate) ≤ cap
```

`spent` is this month's metered money across every source (`pricing = 'metered'` only, so subscriptions, free rows and fixed costs never inflate it). `reserved` is the sum of the sources' own in-flight numbers, with `pending` allowed to substitute a fresher value for one source (a cloud admission leaves out the job being admitted, which it has already counted). No cap means no check, and every source still records.

If a source's own cap and the overall cap both apply, work goes ahead only when both have room. A source cap's refusal names that service; the overall refusal names the overall limit.

**At 100% new paid work is refused and running work is not cancelled.** The refusal is the plain number plus where to change it:

> Your overall monthly limit of $20.00 is used up. Raise it in Settings → Usage & costs.

Each source has its own sentence in the same shape (`voice.ts`, `web-search.ts`, `cloud.ts`, `openrouter.mjs`), and each says what still works: "The browser voice and your own servers still work.", "Subscription models still work. Nothing was sent.", "Answer from what you know and say it is unsourced."

**Removing a cap asks first and names what stops being capped**: "Remove the Voice monthly limit? Dictation and premium voices won't stop at $5.00 any more.", with *Keep limit* and *Remove limit*. Subscriptions are never limited. Fixed costs are never limited and never counted. A limit is per account, so a household member who sets $5 stops only their own spending.

## The 80% band

`WARN_AT = 0.8` and one pure function decide three states everywhere, so a warning cannot mean two things on two screens:

```
no cap            → ok
spent ≥ cap       → reached
spent ≥ 0.8 × cap → warning
otherwise         → ok
```

Warning is a word and an icon, never colour alone: "Over 80%". Reached is "Limit reached". Both appear beside the meter for that source, in the Settings section that owns the spend ("Over 80% of your $5.00 limit."), and in the voice strip while dictating. A warning never changes what a call does; only `reached` refuses.

## The month is the workspace's month

Every cap and the whole report use the workspace timezone from Settings, not UTC: `currentMonthStart(now, timezone)` is the first instant of the local date the month starts on, computed through the zone's offset so a month that begins during a clock change still begins at a real instant. Days are local days, each with `from`, `to` and `monthDays`, and a day that has no local midnight because the clocks skipped it starts at the first time that exists that day (Santiago, Havana, São Paulo). A day whose midnight happens twice uses the earlier one.

Reason: "this month" has to mean the same thing in Usage as it does on the person's calendar, and a cap that resets at 01:00 or 02:00 local is a bug report nobody can phrase.

Two consequences, both specified: a fixed cost is split evenly across the month's own day count with the remainder on the first days, so a full month sums exactly; and a report for a past month compares with the whole month before it, while the current month compares with the same stretch of last month ("vs 1–4 Oct"), so the delta is not a lie at 09:00 on the 4th.

## Computer minutes: a monthly limit for a rented computer, and no budget for a root

A rented computer costs money, so its minutes fall under the person's monthly limit. A computer on the household's own machine costs nothing and has no limit. Its minutes are still recorded, so the report shows everything a bot used ([16](16-bot-computers.md), D-312, D-682).

**Per owner per month, for a rented computer.** `cost_caps(account, 'cloud_computer')` caps metered minutes; `cloud_monthly_limit` holds the workspace's minute ceiling, and the effective budget is the smaller of the environment ceiling and that row. The pre-check counts this month's recorded `computer_time` for the payer, the unbilled and remaining time of its running computers, and the new lease at its full length, so a burst cannot all pass the edge. A refusal is a `waiting_resource` with a plain reason, never a silent stop.

**No budget for a root.** A task's computer time has no ceiling of its own. The lease follows the task and is renewed for each slice, and long work ends on done, Stop, the stall guard or the person's spend limit (D-681, D-689). A ceiling on the root would be a limit with no reason (D-680). Resource milliseconds are still accounted for every copy of one root, including provisioning, checkpointing and resume, and a cancelled root stays cancelled. Admissions round a lease down, and a job with under a minute of the month's allowance left waits (`cloud_budget_exhausted`) instead of overspending the last minute.

**Storage** is a third bound: a bot's home over its size cap cannot start (`computer_home_full`) until files are cleared.

**E2B is dormant and still metered when it runs.** `46` µ$/s, `$0.17`/h, an estimate that errs high because the template size is unpublished and E2B's invoice is the authority. It spends nothing while unconfigured and no plan depends on it (D-398); enabling it is a budget decision for BK, not an engineering one. Unknown provider state is charged conservatively as an estimate that says so, never presented as an invoice.

## Money is not the only budget

A cap on money without a cap on volume is a cap that a cheap call in a loop walks straight past, so five other budgets bound the same work. Two of them, tool calls and run life, bound one slice and not a task: reaching one starts the next slice, and the stall guard is what ends a loop (D-681, D-689, [07](07-work-and-autonomy.md)).

| Budget | Bound | Why |
|---|---|---|
| Tool calls | 50 for each slice, shared with inline teammate calls in that slice (D-417); background teammate tasks get their own slices (D-795). A task is as many slices as it needs | bounds one slice. A model that keeps trying is ended by the stall guard, which compares slices (D-575, D-681) |
| Web search | monthly `web_search` and `overall` spend caps per account (`cost_caps`); no per-reply or per-request search count limits (removed by D-913) and no page-read count limits (D-680) | monthly spend caps govern search cost without arbitrarily capping multi-step research |
| Model attempts | ≤4 models in the fallback list, ≤3 distinct models and ≤6 requests per turn | a retrying turn is not free (D-245) |
| Connector calls | 90% of the broker's free allowance, counted before the call, warned at 75% and at the cap | never silently leaves the free tier (D-268) |
| Run life | 10 minutes for each slice (D-134); household bot computers stay available without a 20/50-minute lease or 60-second idle cutoff (D-760), while rented computers keep a 20-minute lease with a 50-minute hard limit renewed per slice (D-689) | a per-call timeout without an output bound does not cap a loop; a rented host's deadline returns a lost metered slot ([16](16-bot-computers.md)) |

A helper or a teammate cannot widen any of these: delegation is attenuation, so the child carries the parent's remaining authority and a 50-child-runs-per-root backstop (D-386). A rescue retry and a doctor re-send reuse a route a person already allowed and never widen one (D-246).

## A stable prefix is the cheapest thing a turn can have

Prompt caching changes the *shape* of a turn's cost: the first request pays for the whole prefix, and each later request pays full price only for what changed. So the price of a conversation is set by how much of the prompt changes per turn, not by how much it holds.

The mechanism in the ledger: `quantity` carries `inputTokens`, `outputTokens`, `cacheRead` and `cacheWrite`, and `tokensOf` sums all four, so the report's token counts include cache traffic and a cache-read-heavy run looks different from a cache-write-heavy one. Botroom records the provider's own reported amount and never re-prices a cached token itself; a discount is whatever the provider charged. The hold estimate deliberately ignores any possible cache hit and prices the whole input at the full rate, because a hold must not assume a discount that may not exist.

The rules that make the prefix cacheable ([06](06-the-conversation.md)):

- **Fixed order, versioned.** Identity and stable rules, then tool names and schemas, then the app guide and model line, then the autonomy contract, then the per-bot and per-account blocks, then the evictable tail, with the current request last. Changing the order is a version bump, because it invalidates every warm cache at once.
- **Never add or remove a tool mid-turn.** A changed tool list changes the prefix in the middle of the thing that is trying to reuse it.
- **The memory core is frozen per session window.** About you, responsibility, constraints and pinned knowledge have a hard character budget and change only between turns, at stable boundaries (D-388). Recall of the long tail moves into its own block *after* the stable prefix, so a changed top search hit no longer re-prices the whole prompt.
- **Compact while the cache is warm.** The fourth compaction trigger is a conversation idle for ten minutes or more and above `warnAt`; compacting after the cache expires is a cost event disguised as a context event. Botroom never compacts merely because a cache expired, and no model call decides.
- **The cache-read share is a tracked number (D-494).** Usage shows, for each bot and model, the share of input tokens that were cache reads over the last 7 days. Investigate sustained drops against comparable work; a lower share alone is not a defect (D-815). No target is claimed until rung 4 records a baseline.
- **A subscription-only or local turn costs no money and still records its tokens,** which is the only way to see that caching is working at all.

The evidence for judging the prefix is the ledger's own `cacheRead` and `cacheWrite` figures per row, not a number the screen invents.

## The usage report

### The API

| Call | Body / query | Answers |
|---|---|---|
| `GET /api/v1/usage` (`usage.read`) | `?month=YYYY-MM`, optional, 2000–2200, nothing else | the report below |
| `POST /api/v1/budgets` (`budget.set`) | `{source, monthlyUsd}` where source is `openrouter`, `cloud_computer`, `speech`, `web_search` or `overall`, and `monthlyUsd` is a number or `null` to clear | the current month's report |
| `POST /api/v1/fixed-costs` (`fixed_cost.add`) | `{name, monthlyUsd}` | the current month's report |
| `POST /api/v1/fixed-costs/{id}/remove` (`fixed_cost.remove`) | `{}` | the current month's report |

A `read` token reads the report, for the whole account; the three writes are for a session only (D-748). Each POST answers with the same report the GET returns, so the screen never refetches to see its own change. Only the workspace owner may add or remove a fixed cost; anyone else gets a refusal naming the owner. An unknown field in a body is an error, not ignored. The month control goes back 24 months and cannot go forward past this month.

### The report

One account, one month, read-only:

| Part | Contents |
|---|---|
| `month`, `currentMonth`, `previousMonth`, `timezone`, `from`, `to`, `today` | the frame, and `today` as a local day key |
| `comparedTo` | `same_time_last_month` while viewing this month, else `last_month` |
| `totals`, `previous` | `moneyMicros`, `tokens`, `computerSeconds`, `events` |
| `plans` | ChatGPT, Codex, Claude Code: tokens, `previousTokens`, and `unreported` sessions |
| `daily` | one entry per local day: `money` by source, `tokens` by source, `seconds` by source |
| `bots` | per bot: `amountMicros`, `tokens`, `seconds`, `events`, and its `model` (the one with the highest money-plus-tokens weight) |
| `jobs` | fixed order and fixed labels: Conversations, Compaction, Naming chats (past months only), Dreaming, Reading attachments, Coding agents, Computer time, Voice (dictation and read-aloud), Web search, Fixed costs. The utility jobs (dreaming, and naming in past months) also name their `routes`, dearest first, excluding failed attempts |
| `topRuns` | the ten dearest runs with bot, time, `kind`, `model`, money, tokens, and whether anything was `metered` |
| `budgets` | per service: `source`, `capMicros`, `spentMicros`, `state`, in the order above |
| `overall` | `capMicros`, `spentMicros`, `state`: this month, whichever month is shown |
| `fixed` | the owner's running fixed costs |
| `workspace` | owner only: every account's totals for the month, one line, no breakdown by person |

Fixed costs are pro-rated per day (`monthlyMicros / monthDays`, remainder to the first days), counted only for days that have begun, and added to `totals.moneyMicros` and to a `fixed` job entry. A fixed cost needs a name of at most 60 printable characters and an amount above zero and at most $100,000; at most 50 may be running at once, so the list stays a list of things a person recognises. Stopping one ends it now and keeps the days it ran; one added and stopped the same day counts nothing. They are never ledger rows, so the chart's "Fixed" band comes from the schedule.

### The figures a screen must not recompute

- **Spent** is metered plus fixed. The meter compares it against the overall cap when one is set, otherwise against the sum of the service caps, because a person with four service caps and no overall cap still wants to know how much room is left.
- **Source colours are fixed per source** and never reused for bots, so a colour keeps its meaning across months and themes.
- **The owner's workspace line is a total only.** Never a ranked list of people.
- **Deleted bots share one "Removed bots" row** with no link, because the ledger kept the spend (D-127).
- **A session whose agent reported no usage is counted and named** ("2 Claude Code sessions not reported by Claude Code") rather than shown as zero tokens, which is the report's version of "missing usage is never zero".

## The Usage & costs screen is a place he visits, not a gauge he watches

The concept in [03](03-design-concept.md) puts spend with the infrastructure, not on the main path: a permanent meter would be a dashboard in a room. So the cost model has exactly one screen and three quiet sightings.

**The screen.** Settings → Usage & costs, one modal, month control in its top left and the word *This month* to return to it. The eye lands on three tiles and only the first carries a fill: **Spent**, with a 4 px meter under the number and a status word beside it only when there is one; **Subscription usage** in tokens with the three plans beneath; **Bot computer time**, which includes the free minutes, so the tile shows everything the bots used (D-312). A delta sits at the foot of each tile ("vs 1–4 Oct"), small and muted. Everything below recedes: the day chart, then By bot (the top ten, one cost column and one tokens column, "Show all" for the rest), By job, Most expensive runs (the top five, "Show all" for the rest), each one row deep until opened. Limits and fixed costs come straight after the three tiles (D-899). Nothing here animates on arrival; the meter fills once, 120 ms, when the month changes and not otherwise.

**Micro-interactions that make it feel like a record and not a report.** Stepping the month keeps the frame and dims the old figures for 120 ms rather than blanking the page. A limit is a number on a row; clicking it turns it into a field in place with *Save* and *Cancel*, and the answer is the same page with the new number, not a toast that leaves the person wondering what it now reads. Removing one costs a dialog that names the number and what stops being capped. Hovering a column gives that day's exact figures; the same values are in a table behind one button, and on a phone the chart *is* the list. Clicking a run opens its conversation and that request's sheet, "How was this done?", with the cost line pulsed once, which is the only motion in the product that points at money.

**Where the limits live.** Two groups, in this order. "All paid services" is one row above the per-service rows and shows this month's metered spend across every source in its meter; empty means no overall limit. "Limits per service" holds OpenRouter, Cloud computers, Voice and Web search, each with spent against limit, its meter, its state word and its removal. A row appears only when the account could actually spend there, so nobody sees a Voice limit for a key they do not have. Typing turns the row into a field labelled "{service} monthly limit in US dollars" with the placeholder `20.00`; the bound in the refusal is the same bound the field enforces. OpenRouter's limit is the same number as in Models, because two controls for one cap is one control too many. The section is reachable from Settings and from the command palette by "usage", "spend", "billing", "cost", "tokens", "budget" or "limit".

**The empty and broken states say something true.** An empty month is "No costs yet this month" or "No costs in September 2026", with one sentence naming what will appear there (conversations, dreaming, coding agents and computer time) and no button, because there is nothing to press. A failed load is one row: "Couldn't load usage" with the reason and *Try again*. A failed reload keeps the last month on screen, dimmed, and says "Couldn't load November 2026." above it rather than replacing what the person was reading.

**Three quiet sightings.** The first is the cost line of a request: one 12 px line, only when money was spent, `"$1.84 · 40.8k tokens"`. The default view of a conversation shows no cost. The line shows in Nerd view, on the request's work line, and in the sheet "How was this done?" (D-659, D-673). A subscription-only request has `"1.2k tokens · subscription"` in the sheet only; a local run shows nothing at all. Runs with no message between them merge into one line. A cost change the person must act on goes to the attention list once and is not left on the line (D-659). The bot panel's Details gets one row, "This month", reading "`$0.42 · 18k tokens · 12m computer time`", or "Nothing yet", and opening Usage. Settings → Models, Voice and Web search each carry this month's spend for their own service beside their limit, because a key is where a price belongs.

The line is the only place a token count appears beside a reply outside Technical details. It is there as the quantity of the money and not as a meter, so it keeps its token count (Q126).

## Alerts

There are four, and none of them is a notification.

| Alert | Where | When |
|---|---|---|
| "Over 80%" with an icon | that limit's row, and the owning Settings section | a service or the overall cap passes `WARN_AT` |
| "Limit reached" with an icon | the same places | at 100%, and the refusal follows |
| The refusal itself | the conversation, the voice strip, the computer row | when a paid call is blocked, with the person's number and where to change it |
| An operator alert on an overrun | the operator's view | observed cost exceeded a hold on managed spend, and new admission is blocked (D-047) |

A reached limit is refused in the place the person is working, not in a page they have to find: the dictation button, the send, the computer start. There is no push notification for a budget, because a lock screen is the least private surface in the product and a number there tells a stranger what this household spends ([24](24-attention-and-notifications.md)). A ledger fault is written to the activity log rather than shown as a spend error ([27](27-doctor-observability-and-evals.md)), and the doctor's own decisions spend no model tokens (D-034).

## Currency: everything is USD micros, and conversion is a bot tool

The ledger has one currency, `USD`, and one unit, the integer micro-dollar. `currency` is validated to `USD` and a row with any other value throws. Nothing converts on the way in or out: a person types dollars, the API multiplies by 1e6 and rounds, and the report divides by 1e6 only to display.

- **Display.** Two decimals normally; below one cent, four ("$0.004"); never `$0.00` for an unknown price, which reads "Price unknown" in a picker and `null` in the ledger. The web's `formatMicros` rounds in whole micros before formatting so `0.00035` cannot come out as `0.0003` through binary floating point.
- **Estimates round up** (`Math.ceil`) for a hold; observations round to the nearest micro from what the provider reported; a computer's seconds round to milliseconds before the price is applied.
- **`convert_currency` is a bot tool, not part of the ledger** (D-264): ECB reference rates through Frankfurter v2 or the ECB's own API, 8 s timeout, one-hour cache of 500 entries, and only the currency codes and a date leave the server. It exists so a bot can answer "what is £40 in rand", and it must never be used to convert a cost. Its rates are mid-market reference rates published once a working day, which is not what a bank charges, and the tool says so.
- **A non-USD provider is a change to this model, not a configuration.** It would need a second currency, a rate with a date and a source, and a rule for which rate a cap counts; none of that exists and nothing should quietly add it (Q125).

## Failure behaviour

| Situation | Behaviour |
|---|---|
| The provider reports no usage | the call is not recorded as zero: a metered call records the estimate with `meta.estimated`; an inclusive call records `usageReported: false` and is named in the report |
| The provider fails after output began | the partial result and its usage are recorded; no retry that could duplicate the spend (D-245) |
| A cap is reached between the check and the dispatch | the check and the reservation are synchronous, so the second caller is refused; nothing is reserved twice |
| The coordinator restarts with work in flight | own-key holds are forgotten (acceptable, and the money is still recorded when it settles); managed holds would be reconciled before new admission because they are persisted (D-047) |
| The ledger write throws | the work continues and the fault is written to the activity log; a spend figure may be missing, never wrong in the other direction |
| The computer provider's state is unknown | time is charged conservatively and marked as an estimate, then reconciled |
| A month boundary passes mid-run | each row counts in the month of its own `at`, so a long run splits across two months; its outstanding hold keeps its room until it settles. Managed spend retains the admission period, so a cap is not reset by the clock (D-047) |
| A fixed cost is added mid-month | it counts from that day, pro-rated, so the month does not bill retroactively |
| A bot is deleted | its cost rows stay, its spend joins the one "Removed bots" row in Usage, its computers are forgotten on every host (D-127, D-399) |
| A conversation is deleted | transcript, attachments and content rows go; the spend rows stay with the conversation and run ids |

## What the code does today

The ledger, the caps, the warning band, the usage report and the whole Usage & costs screen are shipped: `costs.ts` (append-only `cost_events` with both triggers), `cost-budgets.ts` (`cost_caps`, `cost_fixed`, `WARN_AT`, the overall sentinel and check), `usage-report.ts`, `web/src/settings/usage/`, and the four `/api/costs/*` routes. What differs from the target above:

- Own-key reservations are in memory only (`openrouter.mjs` `reservations` Map, `voice.ts` `reserved` Map, `web-search.ts`); persisted, reconcilable reservations exist only as a requirement for managed spend that is not built (D-047, D-241).
- A self-hosted speech server's call is recorded `pricing: 'metered'` with `amountMicros: 0` and `meta.free: true` (`voice.ts`), where this document says `free`. It changes no total; it is a labelling debt.
- Fixed costs never enter `cost_events`; `manual`/`fixed` are reserved enum values with no writer, and the report pro-rates `cost_fixed` instead.
- `costs.ts` `monthStart` is UTC and `openrouter.mjs` falls back to it, but the runtime always injects the workspace-timezone `periodStart`, so the fallback is unexercised.
- The cost line renders under every paid turn in the conversation, in the one view that exists (the `cost` row built in `web/src/transcript/transcript-rows.ts`).
- The tool budget counts 50 calls for one root run, and reaching it ends the request with "Submit a new request." (`store.ts`).

## Open questions

Every product question (Q) named here is decided in [32](32-open-questions.md) under D-480, and where this section says "assumes", that is the decision. The spikes (S) are still open.

- (Q126: the quiet cost line keeps its token count)
- (Q92: worker-hosted minutes stay free)
- (spike S50: managed reservations under concurrency)
- (Q98: no boat, and E2B stays dormant)
