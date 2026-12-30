# 13: Models and providers

Every model call in Botroom passes one boundary that answers three questions in a fixed order: may this crossing happen, whose credential runs it, and whose money pays. Trust answers the first and owns it ([18](18-trust-and-egress.md)). This document answers the other two, and then which model actually runs a turn (D-373).

The organizing rule is one sentence: **a request runs on its requester's own credential, then on the household owner's if the requester has none and the owner shares it, or it does not run** (D-004, D-356, amended by D-646).
The owner's credential serves a member only for a service that pays for a call: OpenRouter, the ChatGPT sign-in, web search and speech keys. The owner never uses a member's. There is no server credential that quietly answers when a personal one is missing, and a member's call on the owner's credential is recorded against the member and marked `via owner`, so the owner's usage view lists it by member with counts and cost only. Each service has a "Household can use this" switch for the owner, on by default (`credentials.ts`).
Everything below is a consequence of that sentence: the four credential stores that never merge, the error copy for a missing sign-in, the refusal to pick one person's key for a mixed audience, and the fact that a paid model is never selected by the system on somebody's behalf.

Chat, speech, search and the small auxiliary calls share this layer because they share the problem. Speech and search have their own documents for their own bounds ([22](22-voice.md), [14](14-tools-and-connectors.md)); the credential, credential-source, admission and cost rules here apply to all of them.

## Provider features are not trust capabilities

"Capability" means exactly one thing in Botroom: a trust capability scoped to bot, account, sink, destination, data class and expiry (D-374). What a provider can do is a **provider feature**. What a computer advertises is an **advertisement**. Three nouns, three documents, no collisions.

| Provider feature | What it covers | Owner |
|---|---|---|
| `chat` | Turns, compaction, titles, dreaming, request preparation, acknowledgements, live status narration, attachment reading, delegated tasks | this document |
| `stt` | Dictation and voice mode input | [22](22-voice.md) |
| `tts` | Read-aloud and voice mode output | [22](22-voice.md) |
| `search` | `web_search` and `web_read` | [14](14-tools-and-connectors.md) |
| `auxiliary` | Currency, weather, media, catalogues, rankings, computer services | [14](14-tools-and-connectors.md) |

Each route is one object, and nothing in it is inferred:

```ts
type CredentialSource = 'byok' | 'subscription' | 'none'
type ServiceRoute = {
  providerId: string
  modelId?: string
  credentialSource: CredentialSource
  credentialRef?: string
  entitlementId?: string
  executionLocation: { kind: 'runner' | 'worker' | 'browser'; id?: string }
}
```

A provider feature reports one of four states: `available`, `auth_required`, `unavailable`, `not_allowed`. It also reports its execution location, accepted media and models, whether it streams, whether it calls tools, how strong its cancellation is, its input and output ceilings, its usage units and whether usage is known. A route that cannot do a thing says so rather than pretending: no adapter fabricates streaming, tool calls, a cancellation acknowledgement or a known price (D-046, D-432).

`auth_required` is a repair state, never a bridge to somebody else's credential. A missing or revoked sign-in latches it, sends one bounded notification, and waits for a foreground repair. Nothing in the coordinator prompts for a login while nobody is looking (D-240).

**There is no separate services seam.** BK removed the services facade and the managed allowance on 25 November (D-991). Model and provider calls go through the admission below, on each person's own sign-ins and keys, under the limits in [26](26-cost-model.md).

## Four stores, four owners, no substitution

| Store | Whose | Where it lives | What it may not do |
|---|---|---|---|
| Provider key (OpenRouter, Tavily, speech) | The account that added it, bound to that provider | `provider_keys`, AES-256-GCM per row | Decrypt for another account or provider; reach the UI or the model |
| ChatGPT subscription | The person who signed in | Pi's own auth file, one per account | Be forwarded to a gateway; be swapped for an API key |
| Worker CLI login (Codex, Claude Code, `gog`, `mxr`) | The person whose computer it is | The installed CLI on that computer | Be copied into the coordinator or into another job |
| Bot secret | The bot's vault entry | `vault_*` tables under the vault's own key | Stand as a provider credential |

None of the four is interchangeable, and a missing one is a repair, never a fallback (D-240, D-048). The two shipped sentences that carry this rule to a person:

- No sign-in: "Sign in to your own ChatGPT in Settings › Models. No one else's sign-in was used. No API-key fallback was used."
- A paid model with no key: "This chat uses a pay-per-use OpenRouter model, and your account has no OpenRouter key. Add yours in Settings → Models, or choose a subscription model. Nothing was sent."

Credential resolution is lazy and non-interactive. No provider key is decrypted at boot: a key is read at the moment a request needs it, and an unreadable key reports "remove it and add it again" for the settings surface that owns it. Rotation of `BETTER_AUTH_SECRET` makes every stored key unreadable at once, which is the honest outcome: no plaintext path exists to keep them working.

## Nothing is ever billed silently

Six rules, each with the reason it exists:

1. **A subscription never degrades to an API key.** A ChatGPT request goes through the requester's own OAuth material, or the household owner's when the requester has none and the owner shares it (D-646), or fails. `subscriptions.ts` refuses a caller-supplied key and strips `env` from the options, because a plan credential becoming an API charge is a bill the person did not choose.
2. **An API key never stands in for a subscription.** The reverse swap is equally forbidden: an OpenRouter request needs the requester's own `sk-or-` key, and the OpenRouter path throws if it is handed anything else.
3. **A pay-per-use model runs when a person chose it, and a bot never chooses one on its own (D-530, D-803).** A model the person set as the bot's default, a schedule's model or a mandate's model counts as chosen, so a scheduled, delegated or automatic turn may use it. A bot may pick a pay-per-use model only when the person asked for it in their own message. The spend limit bounds the money, and the refusal names the subscription models that would work instead.
4. **An expired sign-in is not an upgrade.** An expired ChatGPT token retries the requester's other routes, then asks them to sign in again (D-245). It is never resolved by paying.
5. **A local run costs nothing on the meter, and that is a claim about the meter.** Local turns record their tokens with `pricing: 'free'`, `source: 'custom_model'` and no `amountMicros`, and add no cost line to the conversation. Electricity is not in Botroom's ledger and the copy never implies it is (D-249).
6. **Missing usage is unknown, not zero.** A provider report that is absent, all-zero-where-it-should-not-be, or a local adapter exception never settles as a free call (D-250).

There is no managed access: every call is paid by a person's own subscription or key (D-991).

## Each person signs in to their own ChatGPT

One account per person per provider (D-356). The owner keeps the Pi store the app always used, so upgrading moves nothing; every other account gets its own auth file under `DATA_DIR/subscriptions/<sha256(account) first 32 hex>/auth.json`, hashed so an account id never becomes a path.

| Element | Value |
|---|---|
| Providers a subscription may serve | `openai` and `openai-codex` only |
| Attempts at a time | One across the whole coordinator, because Pi's login binds one loopback callback port |
| Flow timeout | 5 minutes, then `expired` |
| Callback | `http://127.0.0.1:1455/auth/callback` with `code`, `state` and `client_id`; the manual paste is a fallback, never a password box |
| Flow states | `pending`, `finishing`, `completed`, `cancelled`, `expired`, `failed` |
| Sign-in URL accepted | `https://auth.openai.com/api/accounts/authorize` only, ≤8,192 characters |
| On success | Reload the model list, clear the expiry latch for that provider, audit `signed_in` |
| Telling the page | Each flow change, expiry, refresh and sign-out publishes `settings.changed {key: 'subscription'}` to that account only; Settings → Models does not poll (D-614) |

An expired sign-in latches per account and provider, and `subscription_expiry` holds the latch so a restart does not lose it.
A refused renewal latches it wherever Botroom meets it: in a model call, in the hourly model check, or at start. The latch raises one Needs-you request for the account, and a new sign-in settles it (D-1260).
A renewal that fails for any other reason latches nothing and keeps the models, so a short network fault does not remove ChatGPT.
Refresh keeps the expiry until a renewed sign-in succeeds, because a refresh that outlives a newer login must not restore stale entitlement.
A model the viewer has not signed in for still appears in pickers, disabled, with "Sign in to your own ChatGPT in Settings › Models to use this model".
Disabled with a reason beats hidden: the person learns that the model exists and that the fix is theirs.

**Live subscription model discovery (D-1208).** On sign-in, explicit refresh, or at most once per hour in the background (`refreshIfStale`, 1-hour TTL and 60-second failure retry), Botroom queries `GET https://api.openai.com/v1/models` with the account's OAuth token (`server/models/subscription-live-models.ts`). It skips non-chat models (`isChatModel`), non-listed entries (`visibility !== 'list'`), and entries marked `supported_in_api === false`. For any model not yet in `@earendil-works/pi-ai`, Botroom synthesizes a runnable `openai-responses` spec (mapping `supported_reasoning_levels` into `thinkingLevelMap`) and saves it in `subscription_live_models` so restarts and offline sessions still resolve it. When `@earendil-works/pi-ai` already defines a model, the bundled spec wins.

Sign-out deletes only the caller's stored credential, behind a confirm, and says why: the provider exposes no revoke that Pi calls, so the token stays valid at OpenAI until it expires while Botroom stops holding it. Requests already sent finish; new ones find no sign-in. Touching a sign-in is audited (`subscription_audit`).

Claude is deliberately not here. Direct Claude subscription inference is disabled, and a stale saved Claude model cannot reach an ambient credential; Claude plan material stays inside the installed Claude Code CLI, which runs as a native agent on a paired computer ([15](15-computers-and-workers.md)) under D-285. Native agents run on subscriptions, and an injected API key fails the job instead of quietly billing.

## An OpenRouter key belongs to one account, and one row cannot be moved

```
data key = HKDF-SHA256(BETTER_AUTH_SECRET, salt "botroom provider keys",
                       context "botroom/provider-keys/v1 aes-256-gcm", 32 bytes)
row      = AES-256-GCM(data key, iv 12 random bytes, tag stored separately,
                       AAD = "<account>\0<provider>")
stored   = version 1, iv, ciphertext, tag, last4, keyId, updated
```

The AAD is the whole point: a row copied to another account, or renamed to another provider, fails to decrypt rather than quietly paying for someone else. `last4` and a fresh `keyId` per save are the only public facts; a Replace or Remove changes `keyId`, which is how every cache tied to that key (model list, prices, rankings read) knows to reload.

| Element | Value |
|---|---|
| Key shape | `^sk-or-[A-Za-z0-9_-]{16,256}$` |
| Check before save | `GET /key` on the account's key; 401/403 refuses, anything else that is not ok saves nothing |
| Model list | Fetched from `/models/user` (falling back to `/models`) with the account's key, cached at most one hour in memory and persisted in `openrouter_models`. A read never waits on the network and typing never waits on it |
| Monthly limit | `$0.01` to `$100,000` inclusive, `null` clears it; month boundary is the workspace timezone's |
| Reservation | Synchronous estimate reserved before dispatch, released on settle, held in one coordinator process |
| Estimate | `ceil(characters / 4) + 1,600 per image` input tokens plus `min(maxTokens, 4,096)` output tokens at the live price per million |
| Limit reached | "Monthly OpenRouter limit reached. Raise it in Settings → Models, or wait for next month. Subscription models still work. Nothing was sent." |
| Model gone | "OpenRouter doesn't offer <id> for your key right now. Choose another model. Nothing was sent." |

Admission for an OpenRouter route is four checks in order: a readable key exists, the account's cached list offers that model, the monthly limit has room, the overall monthly limit has room. All four are cheap and local. A failure is thrown before anything is admitted, and the turn may still proceed when another route to the same model or the fallback list can answer (see admission, below).

**Live OpenRouter model synthesis (D-1208).** Newly released OpenRouter chat models no longer wait for an `@earendil-works/pi-ai` package update. When a live OpenRouter entry is absent from Pi's bundled catalog, `openRouterModelFromEntry` (`server/models/openrouter-catalog.ts`) accepts it only if it supports `tools`, produces text-only output, serves `/api/v1/chat/completions`, and declares a positive context window. It synthesizes a runnable `openai-completions` spec, sets `thinkingLevelMap.off` to `null` when `reasoning.mandatory` is true so utility calls never send `effort: "none"`, and saves the spec in `openrouter_models` (`server/models/openrouter.ts`) so restarts and rehearsals keep resolving it. Bundled Pi specs win when present.

Reservations live in memory, which is correct for a personally capped key and would be inadequate for managed money (D-047). A crash forgets them, and the worst case is one month of spend exceeding a limit the person set by at most the in-flight estimates.

## Ollama is a custom provider preset (D-895)

Ollama serves an OpenAI-compatible API, so it has no adapter, table or route of its own. "Ollama on a computer" in Settings › Models › Your providers adds a custom provider (below) with the computer's address plus `/v1`, no filter, and the fixed placeholder key `ollama` that the Ollama server ignores. The provider's model list comes from `GET {address}/v1/models`; chat, tools and vision are not read from the server, and a model's context window is 128k when the server gives none. Health probes, the offline state and the "your Ollama computer isn't answering" failure class are gone: a sleeping computer fails like any other unreachable provider and the fallback list answers (D-249 and D-433 are superseded).

## An OpenAI-compatible provider is one account's, with a filter on the models it may offer

BK's home AI gateway serves `openrouter/*`, `ollama/*` and plain `gpt-*` models from a personal ChatGPT plan. Botroom serves a household, so it may offer only the first two, and the gateway cannot restrict models per key. Botroom enforces the limit (D-657).

| Element | Rule |
|---|---|
| What it is | A name, a base URL, an API key, an optional reach-it-through pin and a model filter. At most 5 per account |
| Address | As Ollama's: `https` anywhere, `http` only on loopback, no credentials, query or fragment, ≤500 characters. A pasted trailing `/v1` is kept |
| Test connection | `GET {base}/models` with the key, before anything is saved. The result names the exact URL called. A failed test saves nothing and reuses Ollama's fault wording. With no `/models`, model ids can be typed by hand |
| Model filter | `prefix/*` patterns or exact ids; empty means all. Checked at the catalogue, at admission and at the call, so a bot or fallback list naming a forbidden model is refused with nothing sent |
| Calls | Chat completions with streaming and tools through Pi's OpenAI-completions adapter. Tokens recorded; money unknown (no amount) |
| Picker | One group per provider after OpenRouter, headed by the provider's name; the route name is the same |
| Household | The key falls back (D-646) per provider, filter included, under the owner's switch in Settings → Account → Shared with your household. Members never see the address or key |

## One list of models, grouped by who pays

There is exactly one model picker in the product, `ModelCombobox`. The composer, a bot's default, the fallback list, every background picker and the new-bot default all use it; the Settings lists show the same rows with a switch instead of a selection. An account may reach included, local and pay-per-use models at once, so one searchable list beats three selects (D-242).

**Groups, in order.** `Included in your plan`, then `Pay per use - OpenRouter` with its tier label, then one group for each OpenAI-compatible provider, named by the provider (D-657). Subscription models first because they cost nothing extra.

**Strong models first for a bot's main model (D-1148).** Where a person or a bot chooses a bot's main model (a bot's model in Details, the new-bot model, "All your bots" and the options `app_status` gives a bot), the Strongest models come first in each group. A subscription model takes the tier of its curated family (`openai/gpt-6.1-sol` is Strongest, `openai/gpt-6-luna` is Fast); an OpenRouter model keeps its measured tier (D-243). The background, fallback and chat pickers keep their order.

**A row.** Name, maker, "128k context", a photo mark when it reads images, and one right-aligned price column: "$0.10 in / $0.50 out per 1M", "Included", "Free", or "Price unknown". Never "$0.00", because a rounded real price is a small lie about money. The trigger's tooltip carries the full price sentence.

**Search and sort.** Search matches every word against name, id, maker, provider and group. Typing also reveals hidden models. Sort is `Recommended`, `Cheapest` or `Largest context`.

**A model that cannot be chosen** is disabled with its reason: no sign-in, no key, over a limit, offline, not in the plan, no photos for this message. **A model that vanished from a provider** stays in the list as "No longer offered" and keeps working for anyone already on it. Hiding a model never breaks a saved choice.

**What the default list offers.** The curated list keeps, for each line, only the highest version in the newest major generation: `gpt-6.1-sol` retires the 6.0 line without a code change.
Realtime, audio, image, transcription, TTS, whisper, embedding and moderation ids are never offered, and neither are dated snapshots or `-latest`, `preview`, `beta`, `experimental` and `daybreak` names.
A model served by two first-party providers shows once, preferring `openai`.
The owner may switch any real chat model on or off by id, and everything stays in the response so old clients and saved choices keep working: `curated`, `visible`, `older`.
"Show all models" reveals the rest (D-243).

## Fast and Strongest are measured, cached for a day, and attributed

The two pay-per-use tiers are data, not taste, because BK asked for an objective list:

> "use tps numbers from openrouter itself and also use artificialanalysis as well to get intelligence index etc. so that we have a more objective list"

| Tier | Rule |
|---|---|
| Strongest | The top 5 by Artificial Analysis Intelligence Index; ties go to the cheaper model on a 3:1 blended price |
| Fast | Of the rest scoring at or above the median intelligence, the 5 quickest. Speed is OpenRouter's median 30-minute p50 throughput across healthy endpoints, falling back to Artificial Analysis' median output speed. Ties go to the cheaper model |

The median floor is why safety classifiers and tiny routers never appear in Fast.
A model the index does not rank is never guessed a score; it is recorded as unmatched and stays in the general list.
Both groups are cached for a day in `model_ranking_cache`, reads rank from the last good copy, and a stale copy refreshes in the background.
Missing Artificial Analysis data fails soft to the hand-written families (Grok, Gemini Flash, GPT Luna, Claude Haiku for Fast; Claude Opus, Claude Sonnet, Gemini, GPT Sol, Grok for Strongest), so the feature degrades to a good list rather than an empty one.
The offering stays switchable between `measured` and `curated` (D-243).
The same curated families give each model in `list_models` its tier, `fast` or `strongest`, by its canonical name (`modelTier` in `server/models/model-tier.ts`). A bot reads the tier to choose the model of a helper (D-1150).

Every screen that shows a rank attributes it: "Intelligence: Artificial Analysis - Speed: OpenRouter". An unattributed number is a claim the product cannot defend.

The Artificial Analysis key is one workspace key, owner-only, checked with a list call before it is saved, 100 requests a day, and removing it also deletes the cached ranks. OpenRouter's throughput endpoint needs a key, so each account's own key reads it; the numbers are identical for everyone, so they are cached once rather than per account.

## A model is the same model elsewhere only when the evidence says so

> "if the selected [model] to run a bot in is gpt-6-luna, it's the app's job to find a luna that works, whether it's via chatgpt or openrouter or whatever, find a luna that works before using the fallback models."

Identity is evidence, never a lookalike name. A model's canonical id is `<lab>/<the lab's own id>`, and it is produced only three ways (D-244):

1. `openai` and `openai-codex` call OpenAI's own APIs, so their ids are OpenAI's own: `openai/<id>`.
2. An OpenRouter id is `<lab>/<id>`, and it maps only when OpenRouter's live `canonical_slug` is that id or that id plus a release date (`openai/gpt-6-luna` → `openai/gpt-6-luna-20260922`).
3. The display names must agree too, with the lab prefix, case and punctuation removed: "GPT-6 Luna" and "OpenAI: GPT-6 Luna" are the same words.

Anything else is unknown, and unknown or ambiguous means no other route. Moving aliases (`~openai/gpt-luna-latest`, `*-latest`) and variants (`:batch`, `:free`) are excluded, because each provider may point them at a different snapshot.

**Route order for the same model:** the requester's subscription first, then their OpenRouter key, each group in the order given. A provider that offers two candidates for one model is ambiguous and offers nothing.

**Route names** are the words people use: `ChatGPT`, `ChatGPT (Codex)`, `OpenRouter`, `Ollama`, and an OpenAI-compatible provider's own name; an id Botroom does not know is shown as given. The answer line reads "GPT-6 Luna via OpenRouter answered".

## Which model a turn runs on

| Order | Source | Applies |
|---|---|---|
| 1 | The input receipt of the turn being retried | A retry keeps its provider and model, so a retried message is never re-priced on a different model |
| 2 | An explicit model on the submission | "Try another model" for this reply |
| 3 | A model the delegating bot asked for this task | The delegated request only |
| 4 | The conversation's override | The next admitted turn |
| 5 | The bot's own default | Everything else in that bot's conversations |

A running turn keeps the provider and model it captured across tool rounds, retries and recovery. Nothing swaps the model mid-turn, because a turn that changes model between tool calls cannot be reasoned about or priced (D-151).

**The bot's default** is set by the bot's owner, audited, Undoable. **The conversation's override** lives on the conversation, one row, set through the model picker that the composer's ＋ menu opens ([05](05-workspace.md), D-661), with `setting: 'chat_model'`, the bot, the conversation, an `expectedRevision` and either a provider and model or `null` for inheritance. It must not change a sibling conversation, a running turn or a native session. Choosing the value the bot already uses stores nothing.

**The conversation's thinking level** (D-1295) sits beside the model in the ＋ menu, with `setting: 'chat_thinking'`. Automatic is the default: medium, and high for a request that the preparation step rates as hard. Low, Medium and High are used as they are, with no automatic change. Only a person changes it, for that conversation and from its next turn.

**A new bot starts on** the workspace's chosen `new_bot` model, else the person's own included model (the newest Strongest one, else GPT-6 Luna; D-1148), else their OpenRouter model. With none of those, the owner is sent to sign in to ChatGPT and anyone else reads "Ask the workspace owner to sign in to ChatGPT, or use your own models: add an OpenRouter key or connect Ollama."

**A bot may switch its own model** through `set_model` when the person asks in words ("use Grok 4.7").
Scope `chat` is the default. Scope `bot` requires the person to have explicitly asked to change the default, and only the bot's owner may do it; otherwise the refusal is "Only this bot's owner can change its default model. Offer to switch this chat instead."
The change applies from the next reply, never by replaying the turn in flight, and it is audited with Undo in the conversation.
A pay-per-use model is choosable here only when the person asked for it in their own message, or when it is the model they already set for this bot, schedule or mandate (D-803).

**One model for every bot (D-1148).** "All your bots" in Settings → Models, and the bot tool `set_bots_model`, put every bot the person owns on one model in one change. For the workspace owner the change also sets the new-bot model. A chat that chose its own model keeps it, and the answer says how many do. Background models do not change. The change is all or nothing, each bot's change stays in that bot's history, and one Undo puts each bot and the new-bot model back to its own earlier value. The bot tool runs only when the person asked in their own message to that bot in this conversation, and its scope `new_bots` sets only the new-bot model.

**Trying another model** after a failure applies to that reply only. Keeping it is a second, explicit act: a checkbox writes the conversation's override (D-248). One click must not silently change what the next message costs.

**What the bot is told.** Its prompt carries its model, whether the same model is tried through its other providers first, and the account's fallback list, because a bot that does not know its own model cannot answer "which model are you" or choose sensibly for a delegate ([06](06-the-conversation.md) owns prompt assembly).
The `list_models` tool returns `current`, the models this request may use with `local` and `offline` marks, `sameModelFirst`, `fallback`, and one notice that spells out the spending rule for pay-per-use models ([14](14-tools-and-connectors.md) owns the tool registry).

## A failed model walks the chosen route, then the same model elsewhere, then the list

> "the bot told the other bots but they tried to use a model that doesn't have credits anymore so it all failed. but open router is there. We need a way to let the bots use a different model if the one they attempted failed."

The order, in one turn:

1. The model that already answered in this turn, so the rest of the turn stays where it landed.
2. The bot's own model on the chosen route.
3. The same model through every other route the requester has, when "Try the same model through my other providers first" is on. It is on by default, it is per account, and it never uses another account's key or sign-in (D-245).
4. The requester's ordered fallback list.

**Bounds.** At most 4 models in the list, at most 3 distinct models per turn with routes to one model counting once, at most 6 requests per turn with every route counted. Without the request bound, three models with three routes each could mean nine failing requests before the person hears back. A route the limit left untried is recorded with `attempt_limit` and is not named in the final error, because it did not fail.

**What is retried.** A model that failed or was skipped is never tried again in the same turn. A skipped route is not retried.

**A usage limit outlives the turn** (D-557). When a route fails with `quota`, that account's route to that model is held back until the provider's stated reset ("Try again in ~120 min"), or for an hour that doubles with each repeat, at most six. While it is held, later turns and background jobs (dreaming, recaps, repeated-work review) skip it without a request, recorded as `skipped` with `quota`, but only when another route or list model can start now: otherwise it is tried as before. An answer on that route, or a new ChatGPT sign-in, clears it. It is kept per model, not per provider, so it never holds back a model that hasn't itself failed. Nobody's chosen model changes.

| Class | Retryable | What a person reads, for example |
|---|---|---|
| `authentication` | yes | "ChatGPT sign-in expired or is invalid" |
| `credits` | yes | "OpenAI credits ran out" |
| `quota` | yes | "ChatGPT usage limit reached" |
| `cap` | yes | "Your monthly OpenRouter limit is used up" |
| `overall_cap` | yes | "Your overall monthly limit is used up" |
| `not_entitled` | yes | "This model isn't included in your ChatGPT plan" |
| `unavailable` | yes | "This model isn't available" |
| `rate_limit` | yes | "Rate limited by OpenRouter" |
| `outage` | yes | "OpenRouter isn't answering right now" |
| `cancelled` | no | "Stopped" |
| `refusal` | no | "Anthropic declined this request" |
| `invalid_request` | no | "The model rejected the request" |
| `context` | no | "The conversation is too long for this model" |
| `unknown` | no | "The model returned an error" |

Classification is first match wins over the provider's terminal message, ordered so the more specific reading of an ambiguous error wins: a 429 that says `insufficient_quota` is out of credits, not a rate limit; a 400 that says the model is not in the plan is `not_entitled`, not an invalid request.
Botroom's own `cap` and `overall_cap` messages are retryable on purpose: a different model can answer with the same account's authority, and that is the whole point of the list.
A Stop is never a model failure and leaves no attempt row.

**After the first output token, nothing is retried.** The partial reply stays, marked failed, with its usage. Retrying into a stream that already rendered duplicates text and can duplicate a paid dispatch. **Events are held until the first token**, so a retry before any output is invisible to the person watching.

**The attempt ledger** records ids and a class, never content: `run_model_attempts(runId, seq, provider, model, outcome, failure, at)` where outcome is `answered`, `failed` or `skipped`, plus one `run_failures(runId, kind, provider)` for why the run ended, written once.

**The final error** is assembled, not invented: "GPT-6 Luna failed (out of credits). No other model in your list could answer. Change the list in Settings → Models, under "If a model fails". Provider said: <text>". With no list at all the advice is "No model to try next: add one in Settings → Models, under "If a model fails"."

**The route line** names the route that answered and why it moved: "GPT-6 Luna via OpenRouter answered · ChatGPT: usage limit reached", or "GPT-6 Luna failed (out of credits) - retried with Grok 4.7". It is a detail of how the reply was made, so the default view does not show it. It shows in Nerd view, on the request's work line, and in the sheet "How was this done?" (D-659, D-673). A route change the person must act on goes to the attention list once, because a line the person cannot see must not carry something they have to do (D-659).

## Admission checks the route before anything is sent

For `chat`, admission runs inside the transaction that begins the run, after the message and attachments are validated and before the model is configured:

1. **Resolve** the model by the order above, then resolve the requester: the root run's requester, which for a delegated or continued task is the person who started it.
2. **Provider checks** for the chosen route: OpenRouter needs a readable key, a listed model, room under both limits; an OpenAI-compatible provider (Ollama included) needs the account's own provider, or the owner's while shared, that lists the model, shows it and whose filter allows it (a refusal sends nothing, even when a bot or fallback list names the model); a subscription needs the requester's own sign-in and a model their plan still offers.
3. **Attachments** are validated against that model's image capability, so a text-only model refuses the message before it is admitted.
4. **Reserve** for OpenRouter: the synchronous estimate described above, joined to the overall monthly limit.
5. **Hold the receipt.** The input receipt records the provider and model the turn was admitted on, and the input gate seals that model: the proxy refuses to stream unless the permit matches the model that was admitted, and every run on the turn is still running.

A failing step 2 does not always refuse the turn. If another route to the same model can start, or the requester's fallback list can answer, the turn is admitted and the dead route is skipped without sending. This is what makes a signed-out ChatGPT account fall through to the person's own OpenRouter key for the same model, and what makes a utility job on a model that is no longer offered still answer from the list. If neither is true, the error is thrown and nothing is sent.

The wider admission order for every provider feature is the one in [23](23-application-contract.md): identity and receipt, then operation, resource, content and processor policy, then the route and allowed fallback set, then reservation, then lazy credential resolution, then invocation with invocation-owned cancellation, then settlement. A credential-source change needs explicit prior authorisation and is never inferred from a missing or failed credential.

## Background jobs run on their owner's choice and their owner's money

Dreaming and request preparation are each person's own choice, saved per account with a revision and Undo (D-247).

| Job | Key | Starts from | Note |
|---|---|---|---|
| `dream` | `Dreaming` | The account's row, else the workspace value, else Automatic: a small model from the account's own plan, or without a plan the workspace's small model through the account's own routes | Nightly consolidation, the flush and recaps (D-1135) |
| `understanding` | `Preparing requests` | The account's row, else off: no call and no cost (D-567) | Never another job's model. A chosen model makes each private request wait up to 20 s for its brief |
| attachment reading | fixed | "Same as the conversation" | Not selectable; the input gate pins the answering model to its receipt |

The inheritance ladder is explicit so an old workspace setting carries over unchanged: an absent row reads the old workspace value live, an explicit `null` means Automatic, and Undo of a first edit deletes the row and restores inheritance. A row is stored only when the person chose something, so "never chosen" and "chose the default" stay distinct. Every save requires an `expectedRevision`; a save without it would overwrite a newer edit unseen.

Each picker accepts that person's included, OpenRouter and custom-provider models. Missing keys and exhausted limits appear beside the row rather than failing the job later. "Using" names the model the job would actually start on, and whether that is the person's choice or the inherited start.

**A mixed audience starts no inference.** When a job's audience mixes accounts, for example a group conversation, no background model runs. Picking one person's credential for work that serves two people is exactly the thing D-356 forbids.

**A background job walks the same chain a reply does**, on the owner's account, with the same failure classes and the same 3-model, 6-request bounds, and writes its ledger row against that account with the route named in the detail line, dearest first. That includes a per-call attempt ledger held in memory, since a utility job has no run and no status line.

The acknowledgement before a reply ("I understand you want…") runs on a small model from the requester's own plan, or on their Dreaming choice when they have no plan (D-1135): one bounded tool-free call, and its own ledger kind. Slow-pause live status narration (`LiveStatusNarrator`, D-1212) uses the same small model and `acknowledgement` ledger kind for single-owner private runs silent for at least 5 s, capped at one tool-free call (`reasoning: 'minimal'`, `maxTokens: 64`) every 12 s and 4 calls per root run.

**Settings says where a failed background job goes**, and Usage & limits names the routes that answered. BK's own report on a background job is why this is stated rather than assumed (D-247).

## A helper runs on the model its bot chooses

Every bot hands most of its own work to helpers and names the model of each one (D-1150): a `fast` model for a small job with a clear end, a `strongest` one for a hard or open job, and a `strongest` one when it cannot tell. `helper_run` requires `model: {provider, id}` from `list_models`. It is validated by the same rule as a delegated task's model below: a pay-per-use model only when the person asked in this request (D-530, D-803). The helper keeps that model for every round, also after the person answers its question (D-1152). A stalled main thread hands its job to a helper on its own model (D-1153).

## A delegated task may run on the model the sender asks for

A delegating bot may name the model for one task, which is what BK asked for when bots pass messages to each other. It passes `model: {provider, id}` with one task. The choice belongs to that delegated conversation and that request only: turns sharing the root run use it, a later message from a person in that conversation uses the recipient's own model again, and the recipient's default never changes. Delegation itself, its attenuation and its limits, are in [08](08-helpers-and-delegation.md) (D-386).

A requested model is validated before anything is created, so a refused model never leaves an empty conversation behind. The refusal names the valid models and says "Nothing changed."

If the delegated task then fails for a fixable reason, it is retried once on the sender's own current model and the sender is told (`rescue.notice`). That rescue may not turn a delegated task into a pay-per-use spend the person did not allow, and it keeps the same bounds and limits (D-246).

## What the person sees of all this

Model detail is infrastructure, and the default view of a conversation shows almost none of it (D-673). Each thing below has one place:

- **The model chip** in the composer appears only when this conversation's model differs from the bot's default, and it names that model (D-661). A conversation on the bot's default shows no chip.
- **The data note** is in the model picker, on the model it describes: an OpenRouter model's note says that messages go to OpenRouter and to the model's lab, and a local model's says they stay on the person's own Ollama computer. No text sits under the composer (D-661).
- **The failure sentence** shows in both views: which model failed, why, and where to change the list (D-674).
- **The route line** above shows in Nerd view and in the sheet "How was this done?" only (D-673).
- **The cost line** shows in the same two places: one merged line, only when the request spent real money ("$1.84 - 40.8k tokens") (D-250, D-673). Money belongs to [26](26-cost-model.md).
- **A route or cost change the person must act on** goes to the attention list once (D-659).

## Data

Side tables only, so a rollback needs no step and an older release keeps working.

| Table | Fields | Written by |
|---|---|---|
| `provider_keys` | `account, provider, version, iv, ciphertext, tag, last4, keyId, updated` PK `(account, provider)` | `provider-keys.ts` |
| `subscription_accounts` | `account, created` | `subscriptions.ts` |
| `subscription_expiry` | `account, provider` | Expiry latch |
| `subscription_audit` | `id, account, action, at` | Signed in, signed out |
| `subscription_installation` | `id=1, deviceId` | The OAuth device id |
| `subscription_live_models` | `provider, id, model, updated` PK `(provider, id)` | Cached live OpenAI subscription specs (D-1208, `KEEP`) |
| `openrouter_settings` | `account, monthlyCapMicros, updated` | Monthly limit |
| `openrouter_picker_choices` | `account, model, enabled, updated` | Per-model switch |
| `openrouter_models` | `id, model, updated` PK `id` | Cached live OpenRouter model specs (D-1208, `KEEP`) |
| `model_fallback` | `account, models, updated` | The ordered list |
| `model_routes` | `account, sameModel, updated` | The same-model switch |
| `run_model_attempts` | `runId, seq, provider, model, outcome, failure, at` PK `(runId, seq)` | One row per attempt |
| `run_failures` | `runId, kind, provider` | Once per failed run |
| `model_settings` | `key, value` (`picker`, `ranking`, `new_bot`) | Workspace model settings |
| `model_ranking_cache` | `source, fetched, value` | Rankings and speeds |
| `delegated_models` | `chatId, provider, model, rootRunId, senderBotId, created` | One delegated request |
| `account_job_models` | `account, job, provider, model` PK `(account, job)` | Background choices |
| `chat_models` | `chatId, provider, model` | The conversation's override |
| `provider_sessions` | `sessionId, chatId` | The input gate, at the provider boundary |
| `bots.provider`, `bots.model` | The bot's own default | Bot edit |
| `input_receipts.provider`, `.model`, `.token` | What the turn was admitted on | Admission |
| `preference_audit` | Every change above | Revisions and Undo |

A credential reference is never stored in a run, a prompt, an event or a log line. Attempt rows hold ids and a class only. `delegated_models` and `account_job_models` are side tables previous releases ignore.

## Operations

The provider and model operations are on `/api/v1` (rung 2d slice 6, D-748); a `read` token reaches none of them, and every one is for a signed-in session.

| Method and path | What it does |
|---|---|
| `GET /api/v1/providers/subscription`, `POST .../flows`, `.../flows/{id}/respond`, `.../flows/{id}/cancel`, `.../sign-out`, `.../refresh` | The caller's own sign-in, flow status, manual callback, sign-out |
| `GET /api/v1/providers/openrouter` | Key state, `last4`, this month's spend and reservations, monthly limit, the account's curated groups, the rest, and each switch |
| `POST /api/v1/providers/openrouter/key`, `/key/remove`, `/models/enabled`, `/refresh` | Add a checked key, remove it, switch a model, refresh the catalogue. The limit is `POST /api/v1/budgets` with `source: openrouter` |
| `POST /api/v1/providers/openrouter/rankings/key`, `/rankings/key/remove` | The workspace Artificial Analysis key, owner only |
| `GET /api/v1/providers/custom`, `POST` and `.../test`, `.../{id}/refresh`, `/filter`, `/models/enabled`, `/models`, `/remove` | OpenAI-compatible providers (D-657) |
| `POST /api/v1/model-fallback`, `/undo`, `/same-model` | The ordered list with Undo, and the same-model switch |
| `POST /api/v1/model-settings/{job}`, `/undo` | `new_bot`, the picker switches, `measured` or `curated`; owner only |
| `POST /api/v1/background-models/{job}`, `/undo` | Per-account background choices |
| `POST /api/bots/model` | A bot's default, owner only, audited |
| `POST /api/v1/preferences/change` (`setting: 'chat_model'`) | The conversation's override, with `expectedRevision` and Undo |
| `POST /api/v1/preferences/bots-model`, `/undo` | One model for every bot the person owns and, for the owner, new bots; one Undo (D-1148) |
| `GET /api/settings/titles` | Whether titles are named automatically, owner only |

Every mutation above is a preference change with a revision, so it has Undo. Reading any of it never writes and never waits on a provider.

## Settings › Models: who pays, one line at a time

The room is calm and the bots are the colleagues; settings are the corner where the plumbing lives. This screen is visited rarely, on purpose, and its one job is that nobody ever gets stuck or surprised about money.

**What the eye lands on first** is who pays. One list, "Your providers", one line per provider, label left and a quiet control right: `ChatGPT`, `OpenRouter` and each provider the person added, Ollama among them.
Each row says in one glance whose it is and whether it works: "Your subscription · connected", "Your key · connected", "Your server · reachable", or a plain fault.
The eye should be able to leave after reading three lines and know whether any model will work today.
**What recedes.** Every technical number: the model list, its prices, the limiter, the fallback list.
They are one scroll down and each is a normal row group, not a dashboard.
There is no gateway console, no second navigation and no new vocabulary; this is a section inside the Settings modal that was already there, after Account and About you and before Voice (D-395, [05](05-workspace.md)).

**The key row earns its trust in three beats.** Empty, it reads "Add your key", with a link to the provider's key page, four short steps and the cost.
While checking, the button says "Check and save" and the field stays filled.
On success the row becomes "Key ending 1234" with Replace and Remove, the typed value is dropped the moment it was sent, and there is no toast: the row itself is the receipt.
A refusal keeps the typed key and says what happened next to the field.
This is the same pattern as every credential in the product, and it exists because a pasted key that disappears into an error message is a dead end (D-014).

**Money is never a surprise.** The monthly limit, set in Usage & limits, shows this month's spend beside it and asks before removing itself: "Remove the monthly limit? Paid work won't stop at $25.00 any more." At 80% the figure turns to a warning; at 100% a paid model is refused before anything is sent, with the person's own number and a link back here.

**The two tier groups feel like a shelf, not a catalogue.** Under "Pay per use - OpenRouter", five Fast and five Strongest rows, each with the lab, "Intelligence 68 · 112 tok/s", the price and a switch. "How Fast and Strongest are chosen" opens the rule and the attribution, so the number is never a mystery. "Show all models" opens a search over everything else for the person who knows what they want.

**The switch is the micro-interaction that matters most.** Turning a model off is quiet and reversible, and it never touches a conversation already on it: the model stays, and appears under "Older models". The list changes, nothing breaks.

**"If a model fails" reads as an intention, not a config.** Rows with a position, a name, and a plain payer line: "Pay per use, from your OpenRouter key" or "Your subscription". The first row is the "Try the same model through my other providers first" switch, on by default, with its cost line. An unusable entry says "Not available to you right now; it's skipped." At four entries, "Add a model" reads "List is full". Empty reads "Nothing to try next", which is honest rather than nagging.

New bots keep the selected subscription model when the same model can run through another enabled provider. They try the subscription first on each turn. An unavailable GPT-6 Luna subscription can use the requester’s OpenRouter Luna route. Background jobs keep their own model choices.

**Models are listed once and defaults sit together (D-895).** Below the providers, "Models in your pickers" is one list of switches grouped by provider; no provider card carries its own "show in pickers" switches. Below that, "Default models" is one block: the new-bot model, "All your bots" (D-1148), Dreaming, Preparing requests, and the fallback list. How Fast and Strongest are chosen sits in a disclosure under the OpenRouter models. The OpenRouter monthly limit is set only in Usage & limits; Models links there. The provider form shows a name, an address and a key; the filter and the reach-through address live under Advanced.

**Empty, waiting and error states, in the sentences the product uses.**

| Moment | What it says |
|---|---|
| No sign-in at all | The model row is disabled: "Sign in to your own ChatGPT in Settings › Models to use this model" |
| A sign-in that expired | "Your ChatGPT sign-in expired. Sign in again to use your subscription." with Sign in again and Sign out |
| Someone else is signing in | "Someone else is signing in to ChatGPT right now. Try again in a few minutes." |
| No OpenRouter key | "Add your key" with the link, the steps and the cost |
| Key unreadable after a secret change | "Your saved OpenRouter key can't be read. Remove it and add it again in Settings → Models." |
| A provider list that failed to load | The row keeps its last state and offers Try again; it never empties itself |
| A save that arrives too late | "Reopen Settings to load the latest version, then choose again." |

**What this screen deliberately leaves off.** A speed or quality score per model. A usage-limit guess for a plan the server has no data for. A per-100-replies estimate. A save button on things that save on change. A "test" that spends money. Any control that changes another person's choice.

## Failure behaviour, in one table

| Situation | Result |
|---|---|
| No credential for the chosen route, and no route or list to answer | Refuse before admission. "Nothing was sent." |
| No credential, but another route or the list can answer | Admit; skip the dead route; the answer names the route that answered |
| Sign-in expired mid-turn | Class `authentication`, retryable once through the other routes, then the person is asked to sign in again |
| Failure after the first token | Partial reply kept, marked failed, usage recorded, no retry |
| Stop | Class `cancelled`, no attempt row, usage still recorded |
| Over the monthly or overall limit | Refuse before dispatch with the person's number and a link; running work is not cancelled |
| Attempt bounds reached | Remaining routes recorded as `attempt_limit`; the final error names only what failed |
| Mixed-account background job | No inference |
| A model removed from a provider | Kept for anyone already on it, "No longer offered" for everyone else |
| A model hidden by the owner | Kept for anyone already on it, under "Older models" |
| Unreadable stored key | Repair state with the exact settings surface named; never a fallback |

## Questions and spikes

Every product question (Q) named here is decided in [32](32-open-questions.md) under D-480, and where this section says "assumes", that is the decision. The spikes (S) are still open.

- (spike S51) It blocks any claim that a provider feature is `available` for a route nobody has driven.
- (spike S48) Model retries and reservations both depend on it.
- (Q18: who may use managed keys)
- (Q108: the per-turn model and request ceiling)

## Decisions this document rests on

D-004, D-014, D-046, D-047, D-048, D-146, D-151, D-240 to D-249, D-250, D-251, D-285, D-356, D-358, D-373, D-374, D-386, D-392, D-395, D-1208.

Reversals worth knowing, so nobody argues back into them.
"No fallback in either direction" was reversed by a production outage and is now a rejected option inside D-245.
A hand-picked Fast and Strongest list was replaced by measured ranks because BK asked for an objective one (D-243).
Background jobs on plan models only was replaced by each owner's own chain (D-247).
The owner-only model sign-in was replaced by per-person sign-in (D-356).
A per-chat model override was replaced by the conversation owning it (D-151).

## Image generation is removed

Botroom does not make images (D-859, which supersedes D-762). There is no `generate_image` tool, no Images page and no image-generation limit. Pictures in replies still load only through the signed proxy (D-271).
