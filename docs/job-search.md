# Job search and hiring research

`job_search` is one typed Botroom tool that runs a job search end to end through [Firecrawl Alexandria](https://alexandria.firecrawl.dev/categories/jobs): search live postings, find the people who hire for a team, get one verified work email when the person means to write, and read public context so a note mentions real work. It never sends anything.

Like reading email, the credential can be saved under **Settings → Tools → Job search** or requested in chat when the capability is needed: the first time a bot uses `job_search` without a key, it opens a secure credential card in the chat, the person pastes the key once, and Botroom saves it to the encrypted vault for that bot. The person never types a secret name, and the bot never sees the value.

## What it does

| Action | Data and provider | Typical question |
| --- | --- | --- |
| `roles` | BlitzAPI `jobs/search`, or `jobs/company` when `company_url` is given | "Find product designer roles in Toronto or remote, posted this month." |
| `employers` | BlitzAPI `companies/tam-by-jobs` | "Which companies around Toronto are hiring data engineers?" |
| `contacts` | BlitzAPI `people/search` | "Who at Stripe has a data engineering title?" |
| `team` | BlitzAPI `people/waterfall` | "For this posting's company, who leads the team I'd join?" |
| `email` | BlitzAPI `people/email` | "Get one work email for this profile, I'm writing to her." |
| `public_context` | Firecrawl `/v2/search` on the public web | "What has she said publicly about moving support onto agents?" |

Every action is one provider call. Results carry the provider, capability, returned count, next `cursor` where the provider pages, and the credits Firecrawl reported. Each record is fenced as untrusted content with its source.

The model extracts the search words from a resume itself. The tool accepts titles, company, city, country, workplace, posting age and seniority; it does not take a resume, a message body or a key in a query.

## Household use

A household member with no Firecrawl key of their own searches on the owner's key (D-824). Their own key wins once they add one. The owner can turn this off under **Settings → Account → Shared with your household**. Only `job_search` can use the lent key: a member's bots cannot list it or use it anywhere else.

## Set it up

1. **Ask for the work.** "Here is my resume. Find roles posted this month that fit it, in Toronto or remote." The bot extracts the targets and calls `job_search`.
2. **Answer the key card.** With no Firecrawl key saved, the tool returns `no_credential` with a `credentialRequest`. The bot calls `request_credential` with it, which shows a secure card in the chat. Paste a key from [the Firecrawl API keys page](https://www.firecrawl.dev/app/api-keys). The card names the key, stores it encrypted, declares `api.firecrawl.dev` and allows that bot; you never type the name. Botroom tells the bot when it is saved, and the bot retries.
3. **Accept BlitzAPI's terms once.** Alexandria's BlitzAPI data needs an organisation admin to accept [BlitzAPI's data terms](https://www.firecrawl.dev/app/settings?tab=data-sources). Before that, a search returns `setup_needed` with the `requiresAction.url`; Botroom cannot accept terms for you.
4. **Use the account.** Alexandria needs a key on a Firecrawl team with Alexandria access; the keyless free tier does not include it. Searches use Firecrawl credits.

The key can also be added, replaced or removed under **Settings → Tools → Job search**. It is the same vault secret, `firecrawl_api_key`, scoped to `api.firecrawl.dev` and every bot of yours. Keys and passwords does not list it.

**Settings → Tools** lists Job search as a row that opens its page and shows whether a key is saved or the household's key is in use.

If the key is missing, scoped to another bot, cannot be decrypted, or Firecrawl rejects it, the tool returns `no_credential` with the request payload, so the bot offers the card again instead of guessing. A secret that exists but doesn't declare `api.firecrawl.dev` returns `setup_needed` with the one-line fix.

## Trust, egress and cost

- **Declared crossing.** `JOB_SEARCH_SINK` declares `net.read` (POST) to `api.firecrawl.dev` with data class `private` and its effect in words. The result repeats the sink and data class. Filters can carry the candidate's targets and answers can carry a work email, so the declaration is private, never public.
- **Policy.** The tool is the existing `web_read` effect with `resource: firecrawl`. A Deny rule for `web_read` / `firecrawl` stops it for that bot. There is no blanket allow and no per-call approval card: a card per search would be noise, as with `web_search`.
- **Household access (D-820, D-824).** Household members can use `job_search` with their own Firecrawl key or on the workspace owner's shared key when the owner shares it under **Settings → Account → Shared with your household**.
- **The key.** A vault secret named `firecrawl_api_key`, scoped to the bot that asked, with `api.firecrawl.dev` declared. Botroom decrypts it for one request, puts it only in the `Authorization` header, and never returns it. `list_secrets` shows the name and declared use, never the value.
- **Untrusted output.** Every result is fenced `untrusted` by the tool and again by the request envelope, and a call marks the turn as outside content, so a later command that could send data gets the usual review. A summary from the provider is the provider's text, not Botroom's.
- **Cost.** Firecrawl charges credits per returned record. The tool caps a page at 10 results (default 5) so a single call cannot run away. It does not meter a Botroom monthly budget; the account limit is on Firecrawl's side.
- **No outreach.** The tool has no send, message or email action. The person picks the contact and sends their own words.

## What it does not do

- It does not scrape job boards itself. If a provider has no tool for what is needed, the bot says so instead of falling back to ad-hoc scraping.
- It does not verify that a posting is still open; a result is a snapshot, and the bot should check the posting before the person invests time.
- It does not apply for a role, contact anyone, or manage a pipeline.
- It does not send the resume or a credential value to Firecrawl.

## Tests

`test/tools/job-search.test.ts` covers argument checking, the vault scope and declared host, the credential request the bot offers, a rejected key, provider terms, rate limits and offline answers, result bounds and fencing, the sink declaration, the owner-only gate, and the registered tool through the runtime, including the run's untrusted/private label and that the key is in no model context. Live Firecrawl and BlitzAPI calls are not run in the suite.
