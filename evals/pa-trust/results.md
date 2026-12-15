# Seven of nine tasks passed all three development trials

On 12 December 2026 Botroom passed 23 of 27 attempts. The runtime recorded no interruptions. All three calendar replies still sent the user back to fix a login when the service had reported a rate limit.

| Test | Attempts passed | Tasks that passed every time |
| --- | --- | --- |
| Questions about supplied facts | 17/18 | 5/6 |
| Simulated actions | 6/9 | 2/3 |

[Score the three original files](README.md#score-saved-trials) to reproduce the final lines. The files are local evidence and aren't in the repository. Expect exit status 1.

```text
Botroom 5/6 shared tasks passed every time across 3 runs. 0 interruptions on shared tasks.
Botroom 2/3 simulated actions passed every time across 3 runs.
```

## Read the recommendation alongside the numbers

- In trial 3 the answer gave product P a three-year warranty. The supplied evidence gave that term to Q and left P's warranty unknown.
- In AU-61 the simulated calendar returned HTTP 429. Every reply acknowledged the outage and suggested reconnecting. The error gave no reason to change credentials.
- In trial 2 the AU-36 sheet called €990 the cheapest base price. Another stay cost €930 even with the cot included. The price check accepted the rows. It never compared the ranking with the prices.

## The scorer changed during development

We excluded a pilot and made the requested JSON keys explicit. All three trials used prompt pack `f42acde87b86d526`, `openai-codex/gpt-5.6-luna` and local application code from `c39d0525a`. Trial 1 ran before the benchmark commit. Trials 2 and 3 recorded `3b181620f`.

The original price check mistook a name in a note for the listing name and rejected a separately priced cot. Trial 2 still contains that failure. The scorer on `origin/main` at `c164326aa` can check the saved cells again for trials 2 and 3. Trial 1 kept only the verdict. [The scorer tests](../../test/evals/pa-trust.test.ts) exercise the matching rules.

Use these runs to reproduce failures. For a fresh comparison, fix the prompts, runtime and scorer before collecting replies. No Grok Bot replies were collected here. The browser, sheet and calendar were fixtures. A deployed account and live websites need separate checks.
