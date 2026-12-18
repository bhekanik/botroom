# Outbound calls keep their credential and execution owners

Run `npm run check:runtime-catalog` to reject unclassified direct call sites, then use [outbound-catalog.json](outbound-catalog.json) to select the next services slice. Its source is `origin/main` at `4cfaf2e96d411ab2a3b5e7a01eecff761aae736c`. Its families include direct requests, SDK invocation, OAuth control traffic, paired-worker tools and browser transports. No family has moved behind the proposed services facade yet.

| Family | Existing execution and credential owner | Admission and accounting to preserve | Roadmap |
|---|---|---|---|
| [Starling](../starling.md) | Server with an approved saved key or a dedicated token | Private reads for one approved bot. The vault records each use. | Starling read access |
| Pi chat and subscriptions | Requester's Pi runtime/auth, account keys or local route | Root requester, model fallback order, original deadline and per-attempt costs | 9 |
| OpenRouter | Account-encrypted key; key check/catalog and Pi streaming | Account model selection/caps, pre-dispatch reservation and actual usage | 8/9 |
| Rankings | Owner's Artificial Analysis and OpenRouter keys | Workspace ranking settings and bounded catalog refresh | 11b |
| Ollama | Account endpoint, runner-local resolution/reachVia/TLS | Endpoint and model validation; preserve unmetered/unknown distinction | 9b |
| OpenAI-compatible providers | Account-added base URL and API key (provider-key store); the household owner's while shared | Address rules as Ollama's; model filter at catalogue, admission and call; tokens recorded with no money amount | 9b |
| Speech | Account keys or structured Google service account; local endpoints | Registry eligibility, formats/limits, per-provider estimates/observations; STT/TTS differ | 10/10b |
| Search (Tavily and Exa) | Account Tavily key; optional server `BOTROOM_EXA_API_KEY` | Policy, cache/source IDs, concurrency/reservation/caps | 11 |
| FX | Frankfurter/ECB public reference rates | Input/date/size/time validation; existing cache and attribution | 11b successor |
| Weather | Open-Meteo or explicitly configured hosts | Processor gate, place validation, bounded fetch/cache | 11c |
| Media | Signed image/poster proxy with no viewer credentials upstream | Public-address pinning on every redirect, MIME/size/cache/concurrency | 11d |
| E2B | Existing deployment key, SDK lifecycle and envd actions | Computer lease/generation, operation identity, policy and cloud costs | 11e |
| Push | Deployment VAPID plus account device subscription | Validated endpoint, audience/attention filtering, delivery state | 11f |
| Google connectors | Worker-local gog/gws OAuth | Typed read-only operations or exact-change write approval; uncertain writes | Q7/11g |
| Microsoft To Do | Authenticated paired-worker command; explicit injected test alternative | Workspace/tool/auth grants, typed read-only command and execution receipts | Q7/11h |
| Worker/native commands | Worker enrollment and CLI credentials remain on worker | Generation, scoped approval, receipt/journal and uncertain external effects | Q7 |
| Browser voice/embeds | Browser session/device permissions; YouTube/Vimeo frame transport | CSP, local/cloud voice distinction and declared data path | Q7 |

The numbered dispatch references record actual call sites, not every upstream request inside a dependency. SDK calls are classified by their Botroom entry points. Arbitrary authorized native/shell programs can perform their own network requests; centralizing Botroom admission cannot silently claim to proxy those protocols. Q7 remains open for these execution-local exceptions. Missing usage is not recorded as zero, and these inventories authorize no new processor, provider login or paid call.

Paid model, speech and search requests share `personal-spend-holds.ts`. The wrapper checks cancellation before dispatch and retains uncertain reservations. Each caller keeps its credential, policy and usage ownership. Google OAuth uses the speech authorization path without marking a paid speech dispatch. Creating a wrapped fetch function sends no request. The catalog lists that factory separately from the call that sends the request.

## App connections go through one Composio adapter

The `app-connections` family (D-778) replaces the retired `managed-gmail` Nango family.
`server/connectors/managed/composio.ts` uses one fixed Composio v3.1 origin, no redirects, a timeout, a 1 MiB response cap and no automatic retries.
It runs only tool slugs listed in `server/connectors/managed/catalog.ts`, on the exact connected account Botroom stored.
Canonical policy labels each read as a private `net.read` to `backend.composio.dev`, and each write as a private `net.send` (D-779). On non-initiative, non-secret runs, own-account connected writes (`google_docs_*`, `google_sheets_*`, `google_calendar_*` without external attendees, `github_create_issue`) and `gmail_send` solely to the account's own addresses run directly without an approval card or grant (`server/policy/connection-writes.ts`), while external sends, external calendar invites, and secret-tainted runs still ask on one exact approval card. Owner, own-bot and private-conversation checks stay in `server/connectors/managed/app-connections.ts`. Monthly call limits are enforced in `server/connectors/managed/usage.ts` (D-782).
