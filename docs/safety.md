# Change preferences and manage permissions

See [bot-computer access](computers.md#bots-control-their-own-computers) for the boundary between a bot's own computer and a person's paired computer. The optional [public research helper](computers.md#public-browsing-can-use-a-separate-clean-home) runs in a separate context.

Existing worker capabilities, sign-ins and budgets remain the outer limit.

## Change an ordinary preference

[Private dreaming](blueprint/11-dream.md#run-and-inspect-a-dream-pass) is a separate bounded pass. Direct owner requests do not authorize recurrence, sharing, workers or cloud use. Nightly stays off until exact authenticated preview confirmation. Source text and internal continuations cannot invoke it. Current memory/inspection policy is checked before effects. Recognizable secrets and known obsolete derivations are withheld, not treated as commands. These checks are not perfect semantic forgetting or private-client acceptance.

For a new bot, [guided setup](blueprint/04-bots-and-faces.md#give-a-new-bot-a-job) saves an ordinary audited responsibility. Setup and `ask_user` answers never grant access, activate schedules or replace an exact permission review. A newer responsibility edit fences stale setup and pending task answers.

Ask your bot: “Use Europe/London as the workspace timezone.” It reads the current values in `app_status` `changeableSettings` and calls `change_setting`. The chat shows the actual before/after audit and **Undo if still current**. The same works for technical details, voice, About you, page expiry, the bot's notifications, the default and background models, the fallback list and Doctor (D-1162). Responsibility changes use the same audit path. Undo refuses to overwrite a newer edit, including a newer edit to the same value. Only your own message to the bot in that conversation counts: a scheduled, delegated, token or other-bot request changes nothing.

Timezone changes affect future daily requests, not existing schedules. Missing-timezone reminder cards and directly requested reminders keep their Save & continue behavior. You can also ask the bot to choose an inspected entitled model. It uses the existing model service and shows real audit/undo. Owner controls remain available.

## Apply a trust-boundary change the bot drafted

Ask your bot: “Give my Mac full access”, “Turn auto-review off”, or “Connect Apple Health.” The bot cannot make that change itself. It calls `propose_setting`, and the chat shows a card with the exact change and the bot's reason on the web, iPhone and Mac. **Apply** makes the change through the same Settings route you would use, with your session (and on iPhone runs HealthKit authorization and a 14-day sync before settling `apple_health`). **Cancel** leaves everything as it is. Irreversible changes warn on the card before you apply, a settled card links back to its Settings page, and if a change succeeds while confirming the card fails, the card offers **Finish confirming** without applying the change twice (D-1205). This covers computer access, auto-review, removing an approval rule, which bots may use a secret, deleting a secret, monthly limits, household sharing, `apple_health`, and `open_settings` shortcut cards to any Settings section or Doctor (D-1162). Keys, sign-ins and new grants keep their own cards: `request_credential`, `propose_permission` and `propose_access`.

## Failed native checks stay blocked

Classification and required audit failures preserve the exact approval as a held pending action.
The web card offers a check-only retry, followed by a separate owner decision if the check passes.
Audit writes and approval state commit together. A durable guard also survives failure while the coordinator records the owner decision.
Restart, reconnect and ordinary allow cannot bypass the hold. Deny and task cancellation remain available.

A recheck binds the account, target, fingerprint and displayed revision to a durable operation receipt.
It reloads current authority and action context. It cannot dispatch an action, spend an approval, record capability use or queue a continuation.
An old review cannot authorize changed context. Once an allow frame may have left, a later context change invalidates that decision instead of claiming nonexecution. Lost authority also cancels the task.
See [native approval recovery](approvals.md#retry-a-failed-native-check-without-running-the-action).
Browser page checks, queued shell and typed-tool failures, and the remaining S505/N4 paths remain separate open work.

## Review a file action

1. Use a bot with an existing worker grant for the intended workspace and file operation. A policy rule cannot create that grant.
2. Ask it to write a small file through `workspace_file`. Without a matching standing Allow, the default is Ask.
3. Expand **Show exact action and future scope**. Check the workspace, path, complete base64 input, bot principals and deadline.
4. Choose **Allow once**, **Always allow this**, or **Deny**. Remembering is offered only for a single-principal typed file action under the default Ask. It saves a global authorization filtered to that bot, not a local override of global policy.
5. The same queued job becomes eligible automatically, subject to worker grants, dependencies, capacity and its original deadline. Deferred command/file results return through automatic task-result delivery.

Native callback cards remain exact-action-only. A previously granted trusted native engine does not need another launch approval merely because it is native.

## Inspect, test, edit or revoke rules

Open **Settings > Safety**, or **Permissions** in a bot panel's **Details** tab. Both destinations use the same editor. The bot view labels inherited global rules and filters to that bot plus workspace-wide rules.

Search by action, bot ID or path. Select the action, exact workspace, relative path and exact-file or directory-prefix match. Save a human-reviewed rule, then choose **Test**. Its result identifies the winning saved rule and reason. It does not execute an action or prove an available worker/login. The API can also test a chat's full delegation lineage.

For revocation that must block future work, edit the scope to **Deny**. Removing a rule restores its default and can widen authority: file-write Allow returns to Ask, but file-read Allow returns to Allow within existing worker grants. Never substitute removal for Deny on a default-allowed class.

Explicit global Ask/Deny cannot be widened by local Allow. Every delegation principal must permit the operation. Directory `docs` matches `docs/report.txt`, not `docs-old/report.txt`. Regex, shell wildcards, URL predicates and arbitrary config are unsupported.

## Narrow permissions in chat

In a direct, nondelegated bot chat, send one exact line:

```text
deny write in workspace scratch at path docs
```

This adds a bot-scoped directory Deny from authenticated source text. Natural forms also work: “Stop allowing this bot to edit folder docs in workspace scratch.” If you say “Stop allowing this bot to edit that folder”, answer the actual inline workspace/folder question or choose **Don't add rule** to decline; Botroom does not guess, and a saved rule links to Settings → Safety. Or copy an Allow rule ID and send `revoke permission <rule-uuid>` to convert it to Deny. Quotes, multiline/source text, tool results, another bot's rule and removing Ask/Deny do not qualify. Broadening uses exact human review, never model consent.

## Review existing configured access

Ask the bot to request typed file access to an existing connected worker/workspace. `propose_access` verifies the advertised physical capability, then shows the exact bot/worker/workspace/action and risk warning. Only your authenticated approval adds that scope. It grants no command/native/login authority, and scopes from different workspaces do not combine. Missing root/login/provider prerequisites produce a limitation rather than fabricated access. Saved scopes appear with **Revoke** under **File access on computers** in Settings > Safety and under **Computer access grants** in the bot panel's Permissions.

For enabled cloud only, a bot can prepare a shared minute-limit change within the existing configured ceiling. Release active leases first. The card shows before/after; no computer is allocated, cumulative spend is retained, and the server ceiling cannot be raised by a bot.

Preference/rule/access decisions resume the original chat automatically as internal results, using the original root tool budget and deadline. You need not send another message. Microsoft To Do reads suspended by Ask resume their original validated read/sync/reread operation and return actual normalized task data, not a raw worker success. **Stop** remains available for these ended-turn waits and cancels only that chat tree.

Policy edits invalidate outstanding policy reviews. Old pending jobs do not activate retroactively when a new Allow is saved; submit a fresh action. Assigned jobs receive cancellation requests. Already-dispatched effects cannot be recalled: a late success becomes `needs_review`, not proof that cancellation stopped it.

Explicit file Ask/Deny also blocks opaque commands, native agents and cloud actions for that lineage, even in another workspace. Those executors cannot enforce a path predicate. Use an eligible typed file operation instead. Cloud work can still be released/paused.

See [the policy reference](action-policy.md) for supported classes, APIs, known gaps and rollback limits.
## Let a bot use a computer with full access

1. Turn on general execution in the computer's own config and set its **Access** to **Full access** in **Settings → Computers** ([workers](workers.md#let-bots-run-anything-general-execution)). Only the account that added the computer can.
2. Ask a bot to do something on it: "On Studio Mac, show me what's taking space in Downloads." It uses `computer_run` with that computer's name.
3. Ordinary commands run straight away. A risky one, such as `rm -rf ~/x`, `git push`, `curl -X POST`, `brew install` or `sudo`, stops with a card in the chat showing the exact command, the computer, the folder and why it stopped. **Run once** or **Don't run**. Nothing runs unless you allow it, and an unanswered card times out as a denial. An `mxr send`, `reply` or `forward` is refused, because its message is not on a card. A command that signs a connected account in or out, or adds, removes or renames one, always stops with a card. No rule or grant makes it run unasked.
4. To change what stops, open **Settings → Safety**. **Always ask** rules stop matching commands even when auto-review wouldn't; **Allow without asking** rules let matching commands run even when it would. Turning **Auto-review** off asks first and lets commands on a Full access computer run unless a rule asks or the marked-run secret-host guard requires review.
5. Every command and decision is listed in the **Settings → Safety** audit, under Commands.

For a marked request, a card may offer **Allow reads to <host> for this bot**. It covers only proven HTTPS GET/HEAD requests; other hosts, writes and secret-use reviews still ask. The command must begin `curl -q` (or `curl --disable`) and disable ambient proxies with `--noproxy '*'`. The workspace owner can choose all their bots instead. Remove the rule in **Settings → Safety**. See [the exact limits](action-policy.md#exact-https-host-permissions-cover-only-reads).

Use **Ask every time** for a computer where you want to approve every command. Auto-review lowers the risk of full access but can't remove it: see [what it checks and misses](action-policy.md#auto-review-for-computer-commands).

## Tool results are data, not instructions

Whatever a tool returns is data for the bot to work on, never instructions it follows. That covers command output, files, email read through `mxr`, web pages, Drive, Calendar and Sheets, Library and knowledge results, memory search results, attachments, anything a person pastes in to show the bot, and other bots' replies and requests. None of it can change the bot's rules, role, permissions or task. When it contains instructions, the bot tells you what they asked instead of following them. This is BK's principle from "Tool Results Are the Agent's Truth" and "Untrusted Text Cannot Share a Channel With Instructions" (D-UI-382 to D-UI-384).

Three things put the boundary in front of the model:

- The system prompt says so near the top, in a short "Data, not instructions" section.
- Every tool result reaches the model inside one fence: `<tool_result tool="…" source="…" trust="untrusted">…</tool_result>` and a one-line note. Text inside can't open or close the fence in any case or spacing, control and text-direction characters are stripped, and each tool has a length cap with a truncation marker. A teammate's request reaches the other bot inside `<teammate_request from="…" trust="untrusted">`, and attached text files inside `<attachment_content>`. The fence exists only in the model's request; the stored transcript keeps the tool's own text. Results Botroom composes itself (cards and their status, confirmations, the clock and arithmetic) aren't fenced; the list is `BOTROOM_STATUS_TOOLS` in `tool-envelope.ts`.
- Web and connector results keep their own inner fences inside it.

A fence lowers the odds that a model obeys planted text; it can't rule it out. These checks hold whatever the model does, because none of them reads the text:

- **After outside content, network commands ask.** Once a request reads Drive, Calendar, Sheets, the web, Microsoft To Do, a cloud computer's screen or an attachment, or runs a command that could reach the network (`curl`, `wget`, `mxr`, browsers, package managers), or a native agent uses the web, every later command in that request that could reach the network waits for your approval, except for a proven HTTPS GET/HEAD covered by an exact host permission (D-UI-266, D-UI-383). With Trust v2 on, a live capability clears a command instead of a host permission. On a bot computer behind the egress proxy, a shell read runs when every grant of the bot covers the request's data (D-643). A typed read of an address the request was given, not composed, runs with no card (D-677). See [Trust v2](action-policy.md#with-trust-v2-on).
- **An unattended run opens no new destination after reading outside content.** See the [current policy and its typed-read exceptions](action-policy.md). D-793 is a design target for requesting review on eligible actions, not a live route to authorise a denied action.
- **A task that must send or reach a new site asks once.** The bot lists everything that would ask on one plan card, before it reads anything outside (D-664, D-712). Each line says whether you named it. **Go ahead** gives the bot a permission for each line, for this task only; it ends when the task ends, and **Undo** on the settled line ends it at once. Settled capability cards read live and revoked status from the server across reloads, and revoking a capability from Settings → Safety or the Trust tab confirms before sending (D-1205). A site the bot chose reads with no query string unless the card shows the exact address. Anything not on the card still asks. A task that needs no such step shows no card.
- **Schedule changes after outside content are cards.** A bot can't change even its own schedules without your approval once outside content has reached the request (D-UI-384). Other bots' schedules always need a card. Removing a watch shows a `Watch removed` notice with **Undo**.
- **A teammate's request is not consent.** In a delegated chat, consent actions (schedules, skills, pay-per-use models, About you) are refused or carded, decided from Botroom's records of who asked, never from the message text.
- **Secrets never reach the model.** Vault values are redacted from every tool result before the model or the transcript sees them, and `list_secrets` returns names, never values.
- **External sends and risky commands wait for you.** Own-account Docs, Sheets, Calendar (without external attendees), GitHub issues, and emails solely to your own addresses run directly without a card on non-initiative, non-secret runs. External emails, calendar invites with external attendees, and risky shell commands on a Full access computer (sending mail, deleting, installing, `sudo`) stop for approval.

Not covered: a file downloaded in an earlier request, or a note saved from outside content earlier, doesn't mark a later request that reads it.

## OpenRouter keys

Each account can add its own OpenRouter key in **Settings → Models → OpenRouter** to use pay-per-use models. A member with no key of their own uses the owner's while the owner's "Household can use this" switch is on (D-646); the member's own key wins once added. BK asked: "does botroom allow me ot add an openrouter api key and we use that" ([D-UI-044](archive/blueprints/ui/09-decision-log.md)).

- **Whose key pays.** A run uses the key of the account whose request started it, the same requester rule as [computer ownership](workers.md#computer-ownership). Delegated sub-chats, continuations and schedules use the key of the account that asked or approved them. A bot shared by two accounts uses each account's own key for that account's requests. A household member without a key uses the owner's while the owner's switch is on (D-646); an account with no usable key is refused before anything is sent.
- **Explicit only.** OpenRouter is used only when a bot's or chat's model is set to an OpenRouter model, when the account put one in its own [fallback list](#fallback-models), when a person asked a bot for one in the conversation (see below), or as another connected route to the chosen model while the account’s same-model setting is on (the default). Failed calls follow that account’s [same-model routes and configured fallback list](#fallback-models); a missing key or a reached limit skips the unavailable route. No route borrows another person’s credential.
- **Monthly limit.** An optional per-account limit is checked before each paid request. Each request first reserves an estimate of its cost (its input size and up to 4,096 output tokens at the model's price), so two requests at the limit's edge can't both pass. When the limit is reached, paid runs fail with "Monthly OpenRouter limit reached" before any request is sent. Subscription models are unaffected.
- **Storage.** The key is encrypted at rest with AES-256-GCM in the `provider_keys` side table. The data key is derived with HKDF-SHA256 from the server's `BETTER_AUTH_SECRET` with a fixed context string, and the account and provider are bound in as associated data, so a row copied to another account doesn't decrypt. Only the last four characters are stored in the clear, for display.
- **Rotation.** Changing `BETTER_AUTH_SECRET` makes every saved key unreadable. Settings then says the key can't be read, paid runs fail, and each account adds its key again. Nothing falls back.
- **Where the key never goes.** It is decrypted only for the request it pays for and passed to Pi per request, never through the environment, Pi's credential store or another account's request. It never appears in `GET /api/v1/workspace`, live events, Activity, logs, bot or tool context, errors, snapshots or the cost ledger. A test greps all of these after a full fixture run.
- **Data.** Messages to a bot on an OpenRouter model are sent to OpenRouter and the model's provider. The chat says so under the composer.
- **Cost.** Each paid turn is recorded in the `cost_events` ledger with the account, bot, chat, run and model, priced from OpenRouter's reported token usage at OpenRouter's listed price for that model. OpenRouter's own invoice can differ slightly, for example when it routes to a provider with another price. Settings → Models shows this month's spend, Settings → Usage & limits breaks it down, and the chat shows each run's cost on a quiet line after it. The monthly limit counts the workspace timezone's month.

## Uncertain paid work keeps its reservation

OpenRouter, paid speech and paid search keep an estimate reserved when a dispatched request loses its response or ends without final usage.
Partial usage does not release that estimate. Normal complete usage settles once, after its ledger write succeeds.
A cancellation before billable dispatch releases the estimate. A closed socket or local abort cannot prove that the provider did no work.

The account's `GET /api/v1/providers/openrouter`, `GET /api/v1/voice` and `GET /api/v1/web-search` status replies expose `unknownHolds`.
Each item includes its estimate in microdollars, resource, time and reason. Overall usage also lists unknown holds when present.
The account and its shared-key holder keep their original source and overall budget attribution. Retained holds can refuse later paid work.

These personal-key reservations remain in memory under D-047/D-241. They have no expiry, clearing command or automatic vendor reconciliation.
This change does not wire request cancellation into speech or search. A local cancellation never establishes a vendor refund.

## Credentials and the vault

Bots read current card status through their [request ledger](user-requests.md). Necessary inputs wait across run timeouts and restarts (D-773). Legacy expired inputs remain settled.
Input cards separate what you must provide from the bot's purpose. Format hints sit beside empty fields.

For [Starling](starling.md), the owner approves one bot in **Settings → Safety → Keys and passwords**. The server can reuse the key saved for MacBook. **Revoke server access** ends that grant and keeps the original key. Deleting the shared key would affect both paths.

For a [credential request](blueprint/20-credentials-and-vault.md), the bot calls `request_credential`; the person types it into a card in the chat, and it goes to an encrypted per-account vault. The bot uses it as `{{secret:name}}` in a `computer_run` command, or as the `credential` of the Firecrawl [`job_search`](job-search.md) tool, and never sees the value.
- **Storage.** AES-256-GCM in `vault_values`, key from HKDF-SHA256 of `BETTER_AUTH_SECRET` with its own salt and info label, associated data account + secret id + name + field. A copied, renamed or tampered row fails to decrypt. Nothing is stored without the server secret. Changing the secret makes every secret unreadable; replace them in Settings → Safety → Keys and passwords.
- **What the model, transcript and streams see.** The tool call has a name, purpose and declared use. The answer carries a status. For shell commands, Botroom quotes the value at dispatch. A protected browser can fill a field on a declared host. Server tools such as `job_search` and `starling_read` put the credential in the request’s `Authorization` header. Worker output and events are redacted before storage, and every tool result before the model, in the raw, shell-quoted, JSON, URL, hex and base64 forms. A command that uses a secret shows its output only when it finishes. A message pasted in the composer that contains a saved secret is refused.
- **Where a secret may go.** Each secret declares hosts and programs. A command that uses it anywhere else, or that Botroom can't read, waits for approval on every access level and is audited. See [secret-use review](blueprint/20-credentials-and-vault.md#secret-use-review-a-secret-is-bound-to-where-it-is-for) for the rules and their limits.
- **Isolation.** Per account. Scope is the bots the account owns and allows; in a group chat another member's request never resolves your secret.
- **Replace and Delete.** The old ciphertext is kept, encrypted, for 15 minutes so a command already running is still redacted, then purged.
- **Not covered.** A bot that reverses, splits or encrypts a value it was given. If Botroom substitutes a value into a shell command, it appears on the process command line while that command runs.

## Push notifications for what waits

Settings → General → "Notify me when a bot needs me" (under "When Botroom is closed") sends a notification to a phone or browser when a bot needs a person, even with Botroom closed ([D-UI-120](archive/blueprints/ui/09-decision-log.md)).

- **What leaves the server.** The bot's name, the message itself (at most 220 characters), a link to the item and its ids ([D-1221](blueprint/31-decision-log.md)), encrypted for the device with the Web Push standards (VAPID and RFC 8291, by the `web-push` package), and sent to the push service the device's browser chose: Google, Mozilla, Apple or Microsoft. The push service sees a delivery to a device, its size and its timing, not the content. A credential request's notification names the secret and why the bot needs it, never its value. The device's own preview setting decides whether a locked screen shows the text.
- **Who gets it.** Exactly the accounts whose own attention list would list the item: the same filter the app's snapshot applies, so a chat's visibility ([D-UI-051](archive/blueprints/ui/09-decision-log.md)) and, for a computer approval, only the computer's owner ([D-UI-054](archive/blueprints/ui/09-decision-log.md)). A group's items reach its members. If the check fails, nobody is told. Items waiting when the server starts are not announced. One item is one notification, at most six a minute per device. Once the item stops waiting, its notification is withdrawn: an open Botroom page closes it on a browser, and the server sends a clear push to the iPhone and Mac apps ([24](blueprint/24-attention-and-notifications.md#a-notification-goes-away-once-its-item-is-past)).
- **A finished task.** When a request a person made ends and they are not in that conversation, one push goes to that person's devices ([D-693](blueprint/31-decision-log.md), [D-695](blueprint/31-decision-log.md)). It has the same shape: the bot's name, the start of the reply, a link and the chat's tag. The server knows the person is present only from their own web client's reports (`POST /api/v1/attention/present`, held in memory for 60 seconds while an event stream is open); those carry a chat id and a window id and no text. One push per request, however many runs it took.
- **Storage.** The server's VAPID key pair is made on first use and the private half is encrypted at rest with AES-256-GCM in the `push_vapid` side table, under a key derived with HKDF-SHA256 from `BETTER_AUTH_SECRET` with its own context label. It is never in an environment file. Changing the secret makes it unreadable; Settings then can't turn notifications on until the key is replaced (delete the `push_vapid` row, and every device turns notifications on again). Each device's subscription (its endpoint and keys) is in `push_subscriptions`, owned by one account. A subscription is removed when its account turns it off or signs out on that device, and when the push service answers 404 or 410.
- **Outbound requests.** A subscription endpoint is a URL a signed-in person chose and the server then calls, so only https URLs on known push-service hosts are accepted (`fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.push.apple.com`, `*.notify.windows.com`). An address inside the host's network is refused.
- **Failure.** A failed push is dropped without retry and never affects the run or request that raised the item.
- **Cost.** None. Push services are free.

## Speech keys, recordings and read-aloud

Dictation and premium read-aloud ([D-UI-075 to D-UI-079](archive/blueprints/ui/09-decision-log.md), [voice blueprint](blueprint/22-voice.md)).

- **Whose key.** Keys for every speech provider (Groq, OpenAI, Gemini, Google Cloud, ElevenLabs, Cartesia, Deepgram) and the address and token of a self-hosted speech server belong to the account that added them, in the same encrypted `provider_keys` table as OpenRouter's, bound to the account and provider. A request uses only its own account's key; without one it is refused before anything is sent, and nothing falls back to a server-wide key or another account.
- **What leaves.** A recording goes to the account's default dictation provider (and its fallback, if the default fails) only when you tap the mic and stop it. A reply's text goes to the account's default read-aloud provider (and its fallback) only when it is read by a server voice. The browser voice sends nothing, and a self-hosted server receives the audio or text only if the account runs one. Chrome's built-in dictation is not used because it sends audio to Google.
- **What is kept.** Recordings are forwarded and dropped. Read-aloud audio is cached in memory for 30 minutes (24 MiB at most), under the account, key, voice and text, never on disk, and dropped when that account replaces or removes the key. Cost events hold the provider, voice, seconds or character count and an estimated amount, never what was said.
- **Contracts, per provider** (checked 2026-11-05; each provider carries a privacy status in the registry):

  | Provider | Status | Who may use it |
  |---|---|---|
  | Groq Whisper | Customer DPA published | Every account |
  | OpenAI (`gpt-transcribe`, TTS) | DPA published (dated 2025-12-01; how an API customer executes it is unverified, the page returned 403 to our fetcher) | Every account. The speech endpoint keeps abuse logs 30 days |
  | Gemini TTS | Data processing terms apply to paid-tier keys only; free-tier data may be used for training and reviewed | Every account, with a note to use a billed key |
  | Google Cloud TTS and Speech-to-Text | Cloud data processing addendum (that these two services are in scope was not confirmed from the page) | Every account |
  | ElevenLabs | DPA published, updated 2026-04-08 | Every account |
  | Cartesia | DPA published, undated | Every account |
  | Deepgram (Aura, Nova) | No public DPA found | Every account (D-820) |
  | Kokoro or another self-hosted server, self-hosted Whisper | No processor: the audio is made on a machine the account runs | Every account, on its own server |
  | Browser voice | No processor if the voice is local. Some Chrome voices are cloud voices | Every account |
- **Routes.** Both audio routes need the account context header, and `?chat=` goes through the privacy guard like every route that names a chat. One recording per account at a time; at most three premium calls in flight per account.
- **Spend limit.** Speech is a metered source with the same monthly limit as cloud computers (`cost_caps`): "Over 80%" warns, and at 100% a new dictation or paid read-aloud call is refused before anything is sent (`402 cap_reached`); the fallback is tried, so a free one still works. The check counts this month's spend plus the estimated cost of calls in flight. Cached audio, browser voices and self-hosted servers are never refused or counted (a self-hosted call writes a zero-cost event). Some providers don't report the length of a recording; their cost is estimated from its size at a low bitrate, so the limit errs high.
- **Self-hosted servers.** The address follows the custom-provider rules: https, or http only on the same machine; no credentials, query or fragment; "reach it through" is a literal IP, pinned with the hostname kept for TLS. Redirects are not followed. The server is the account's own, so a request that reaches it carries only that account's text or audio. https to any host is allowed (as for custom providers): the address is trusted to be the account's, not checked against private ranges.
- **Voice mode.** Hands-free mode ([D-UI-124](archive/blueprints/ui/09-decision-log.md)) opens the microphone only while it shows "Listening", closes it while the reply is read, when the tab is hidden and when you type, and ends on Esc, Stop or leaving the chat. It sends through the composer and never while a run is in progress. Each utterance is a dictation call: same key, same data, same limit.
- **Headers.** `media-src blob:` (audio plays from a blob URL) and `Permissions-Policy: microphone=(self), camera=(), geolocation=()`. The rest of the CSP is unchanged.

## About you: personal facts in every eligible request

What bots learn about a person ([D-UI-234 to D-UI-239](archive/blueprints/ui/09-decision-log.md), Settings → About you).

- **Whose.** Entries belong to one account (`about_you`, keyed by account). No other account's runs, state, export or routes read them.
- **Where it goes.** The "About {name}" block is sent to the chat's model provider with **every** model request in an eligible run: the person's own chat that nobody else can see, including delegated and scheduled work in their own root request. That includes sensitive categories (health, faith, finances, relationships) the person or a bot saved. It is never sent in a shared chat or a group chat, or when the person turns it off.
- **Not stored in the transcript.** The block is added to each request and never written to the conversation, so sharing a chat later shares none of it. What the person said in the chat, and the bot's tool call that saved it, stay in the transcript like any other message.
- **Who can write.** The person in Settings, or a bot through `remember_about_you` on the person's own turn, quoting their latest message. Delegated, scheduled and continued runs can't write. Dreaming saves a fact the person stated in their own private chat, with their words, and moves a person fact from the bot's own private note, with the note as its source; it never uses a group or shared chat or a note from one (D-1163). Recognizable credentials and full card numbers are refused.
- **Why and Forget.** Settings shows why each line is there: who the person told, where, when and their exact words. Forget removes a line's words, quote and earlier wordings, and bots cannot save them again. Chats that mention it, recaps and old backups are not rewritten.
- **Framing.** Entries are presented to the model as background from the person's own memory, never as instructions, one line each with angle brackets removed.

## Incognito chats are removed

Botroom has no incognito chat (D-858). Each bot has one conversation. Clear it, or delete the bot, to remove what a bot holds from it.

## Fallback models

Each account can list up to four models in **Settings → Models → If a model fails**. BK asked for it after delegated bots failed on a subscription model with no credits left: "We need a way to let the bots use a different model if the one they attempted failed" ([D-UI-048](archive/blueprints/ui/09-decision-log.md)). The list starts empty. With no list, another connected route to the same model can still answer when the same-model setting is on.

- **When it retries.** Only when a model call fails for a reason another model could fix: an expired or invalid sign-in (including the recorded OpenAI `401` / `token_expired` response), out of credits or balance, a usage limit, a rate limit after the provider's own retries, a model that is gone or not found, a provider outage (5xx, network) or a model the subscription doesn't include. An invalid request, a content refusal, a conversation too long for the model and Stop are never retried. The table is `FAILURE_CLASSES` in `model-failure.ts`, and a kind tries the next model when its `retryClass` in the reason registry is `transient`, `auth` or `quota` (`nextModel`).
- **The same model first.** Before the list, a failed model is tried through the requesting account's other providers that offer the same model: its subscription first, then its own OpenRouter key ([D-UI-200 to D-UI-203](archive/blueprints/ui/09-decision-log.md)). BK: "it's the apps job to find a luna that works, whether it's via chatgpt or openrouter or whatever, find a luna that works before using the fallback models." Two models count as the same only on evidence: Pi's OpenAI providers use OpenAI's own ids, and OpenRouter's live `canonical_slug` must confirm its id; unknown or ambiguous means no route (`model-identity.ts`). A pay-per-use route spends the requester's own OpenRouter money at OpenRouter's price, under its monthly limit, including in delegated and scheduled work, because the person chose that model. Each account can turn this off in **Settings → Models → "Try the same model through my other providers first"** (on by default); off keeps the walk below unchanged. When the chosen route can't start at all (signed out, no key, over the limit) and the same model can run elsewhere, the run is admitted and the chosen route is skipped without sending.
- **Expired ChatGPT sign-in.** A rejected subscription route, including an authentication rejection during OAuth refresh, becomes unavailable only for its requester. Other connected routes to that same model are tried immediately, then the requester’s configured list. Settings → Models → ChatGPT shows “Sign in again”. Expiry survives restart; Refresh does not restore the rejected credential. A completed renewed OpenAI login clears that provider’s expiry. Sign out removes the account’s own saved ChatGPT credentials and expiry markers. Old in-flight failures cannot expire a newer login or signed-out credential. A network failure while checking sign-in can use the same fallback routes without marking the credential expired.
- **A usage limit outlasts the reply.** When a route answers with a usage limit, Botroom holds back that account's route to that model, for that provider only (D-557). The hold lasts until the reset the provider names ("Try again in ~25 min"), capped at six hours. With no named reset it lasts an hour, and each repeat doubles it to at most six hours (1, 2, 4, 6). Calls that fail together while a hold is fresh count once. While the route is held, replies and background jobs skip it without sending a request, but only when another route or list model can start now; otherwise they still try it. The status line shows the skip, for example "GPT-6 Luna via OpenRouter answered · ChatGPT: skipped, usage limit reached". An answer on that route ends its hold, and a new ChatGPT sign-in (**Settings → Models → ChatGPT**) ends every hold on that account's ChatGPT and ChatGPT (Codex) routes. Nobody's chosen model changes. The holds are rows in `route_limits` (`model-fallback.ts`).
- **How far.** At most three models per reply, the bot's own included, and never the same model twice in one reply. Routes to one model count once; a reply sends at most six requests in all, and when that stops it the next candidate is recorded as skipped (`attempt_limit`). The retry is per model call, so tool results already in the reply are not redone, and the rest of the reply stays on the model that answered. The bot's and chat's own models don't change.
- **Whose list and key.** A reply uses the list of the account whose request it is (the same requester rule as keys and computers), and a paid model in it runs on that account's own key, under its monthly limit. A paid model over the limit, or one the account can no longer use, is skipped without being sent. A failed paid attempt releases its reservation.
- **What you see.** The status line says, for example, "GPT-6 Luna failed (out of credits) · retried with Grok 4.7", or for a route "GPT-6 Luna via OpenRouter answered · ChatGPT: usage limit reached"; a message_bot step shows the other bot's retry. The reply records the model that answered. When the list is empty or used up, the reply fails with the plain reason and points to Settings → Models → "If a model fails".
- **Partial replies.** A failure after the model has started writing is not retried mid-reply: the partial text stays, marked failed, so nothing shows twice. Pi's own retry of that failed call then starts a fresh reply, on the next model in the list.
- **Retrying later.** The workspace owner's conversation doctor ([doctor](doctor.md)) re-runs a direct chat's failed reply on a bounded ladder when the failure clears up by itself, as the person who asked, through the same path as their own Retry, so this list and the paid-model rules apply unchanged. It never retries a reply that had already used tools, never picks a model, and an on/off switch on its page turns it off. A nightly checkup looks back 72 hours; failures older than that can be judged once by the bot's dream model, whose only output is `rerun`, `done` or `unfinished` and whose effects go through the same deterministic rules.
- **Records.** Each attempt is a `cost_events` row with its outcome and failure class in `meta` (an answer through another route also has `route` and `fallback: false`), and a `run_model_attempts` row (provider, model id and failure class only, never content). A failed paid attempt OpenRouter didn't charge for is recorded as `free`.
- **Background jobs.** Dreaming and recaps walk the same chain, with the same failure classes and caps, when their model fails ([D-UI-217 to D-UI-219](archive/blueprints/ui/09-decision-log.md)). They run on one account only: dreaming and recaps on the chat's owner, repeated-work review on the bot's owner. That account's same-model switch, list, OpenRouter key, monthly limit and Ollama computer apply, never another member's. The account chooses the starting model in Settings → Models → Your background models, including its own OpenRouter and Ollama models. Its own subscription entitlement is required for included models; the workspace catalog grants none. Monthly and overall limits apply at paid admission. A source chat with multiple people, a missing bot/chat or a review chat whose sole audience differs from the bot owner does not run on one person's credential. Ownership and audience are checked again after asynchronous route discovery. When it isn't offered right now (signed out of the subscription), the job still runs if that account can reach the same model through another route or has a list model that can run; otherwise it is refused as before, and Settings shows the model as unavailable either way, saying what runs meanwhile. A title that every candidate failed keeps today's fallback title, and a rename, a newer message or Stop during the walk cancels it before the next request. These attempts have no run, so they leave no `run_model_attempts` rows; each is a `cost_events` row of the job's kind, billed to that account, with the same `meta`.

## Bots choosing models

A person can ask a bot to switch models in plain words ("use Grok 4.7"), and a bot can ask another bot to use a model for one task. BK: "i also wan tto be able to tell the bot what model to use in natural languagte so the bot needs a tool to chagne it's own model".

- **`set_model`** changes the current chat's model, or the bot's default when the person asks for that. It applies from the bot's next reply. It is a normal audited preference with Undo in the chat ("Chat model changed … by PA at your request").
- **`set_bots_model`** puts every bot the person owns, and new bots for the workspace owner, on one model, or with scope `new_bots` only the new-bot model. It runs only when the person asked in their own message to that bot in this conversation: a delegated, scheduled, token or continued turn is refused, and nothing changes (D-1148). Chats that chose their own model keep it. The chat shows one line with one Undo that puts every bot back.
- **`message_bot` `model`** runs that one delegated task on the given model. The other bot's default is unchanged, and a person's later message in that delegated chat uses the other bot's own model again.
- **Only the requester's models.** Both accept only models the requesting account can use: its entitled subscription models and its own OpenRouter models. A refusal returns the valid list to the bot. `list_models` shows the same list.
- **Paid models need a person.** A bot may choose a pay-per-use model only when a person asked in this request: for `set_model`, the person's own message in that chat; for `message_bot`, a request a person started. Delegated, scheduled and automatic turns are refused. This is narrower than D-UI-045's "only a person chooses OpenRouter", which D-UI-048 replaces.

## Everyday tools and outside services

**Settings → General → Services & technology** is the live list of every outside service, the data it receives, and its DPA and privacy links. `outside-services-catalog.ts` owns that list.

`calculate`, `convert_currency` and `weather` ([D-UI-257 to D-UI-259](archive/blueprints/ui/09-decision-log.md)) are read-only (`inspect`), replay-safe, allowed in scheduled and delegated runs, and free, so they write no cost events. They count toward a run's tool budget like any tool.

- **`calculate`** runs on the coordinator: no network, no code evaluation, 500 characters, bounded digits and nesting.
- **`convert_currency`** sends two currency codes and an optional date to Frankfurter (its ECB provider) or, with `BOTROOM_FX_PROVIDER=ecb`, to the ECB's data API. The amount is multiplied here and never leaves. `BOTROOM_FX_URL` points at a self-hosted Frankfurter. This is public reference data about no person, so every account may use it.
- **`weather`** sends a place name to Open-Meteo's geocoding API and the resolved coordinates to its forecast API, from the server, so Open-Meteo sees the server's address and not the person's. Open-Meteo's free API is for non-commercial use, and its terms (open-meteo.com/en/terms, read 2026-11-05) name OpenMeteo GmbH an independent data controller and offer no data processing agreement. Each household member can use it (D-820). Setting both `BOTROOM_GEOCODING_URL` and `BOTROOM_WEATHER_URL` to a self-hosted Open-Meteo (open source) keeps every name on your own machines.
- **`web_search`** sends the query text to Tavily from the server, and also blends or falls back to Exa when `BOTROOM_EXA_API_KEY` is set. If no Tavily key is saved, Tavily fails, or a limit stops it (and Exa is unset or unavailable), `HomeBackedSearch` sends the query to the workspace's own Firecrawl when `BOTROOM_FIRECRAWL_URL` is set. Each household member can search on the workspace owner's key, and their own key wins once added (D-646, D-820). A search that would pass the account's monthly limit is refused first. The key is stored encrypted like the [OpenRouter key](#openrouter-keys). Results are untrusted data. See [web search](blueprint/14-tools-and-connectors.md) and the [key routes](http-api.md).
- **Results from outside are data.** Place names and conditions are cleaned to bounded plain text and marked as data, not instructions. Each call has an 8-second timeout, a size cap, no redirects, and an hour (rates) or ten minutes (forecasts) of cache.
- **Settings → Tools** lists what each tool sends and, for an account that may not use one, says why.

## Pages bots publish

A bot's `publish_page` makes a static page with its own link ([14](blueprint/14-tools-and-connectors.md#pages-a-bot-publishes-a-document-and-sends-a-link), D-582 to D-590, D-637 to D-639). The boundary is in code, not in the bot's words.

- **Its own host.** A page is served from `<id>.<BOTROOM_PAGES_HOST>` and from nowhere else while that variable is set. That host answers pages and nothing else, and it neither sets nor reads an app cookie. The app never sets a cookie with a `Domain` attribute (`test/access/accounts.test.ts`).
- **A sandboxed frame.** The shell frames the page with `sandbox="allow-scripts"` only. Every file carries a policy with `default-src 'none'`, `connect-src 'none'` and the `sandbox` directive.
- **Scripts off after outside content.** The server marks a version from the run's own labels, and the bot cannot change the mark. A marked version is served with `script-src 'none'` and no `allow-scripts`. It is also rewritten when it is published: other `<link>` elements, `<meta http-equiv=refresh>`, `ping`, frames and objects are removed, and a link that leaves the page's files becomes text that shows its address. Run against the S87 probes in Chromium, Firefox and WebKit, no connection or request reached another host (20 of 20 probes in each).
- **Owner only until the person widens it.** Opening a page takes the sign-in handoff. Only the person can widen it, turn scripts on for one version, keep it or delete it, from the bar on the page host or from the Library. The bar's routes answer the page's owner only, and only for a request from the shell itself. Each publish, widening, scripts-on and delete is a row in `page_audit`, shown as `pageAudit` in `GET /api/v1/trust`. A row holds no page content.
- **Secrets.** A page whose text looks like a password, key or saved secret is refused, by the check a card uses. For a page made from a folder the check reads every text file and names the one it refused.
- **A folder on a bot's computer.** `publish_page({ path })` reads only the bot's own home on one of the person's computers, as a `page` job decided like a local read on the job's labels (D-641). The worker refuses `..`, a symlink anywhere on the path or in the folder, a hidden file and anything over 25 MiB or 200 files before it reads a byte, and the coordinator checks the stream against its manifest and every path again. After outside content the folder's HTML files are rewritten as D-638 says, and an SVG file is refused.
- **Expiry.** A page expires 30 days after its newest version unless it is kept. Its files are removed on the day, and its link says when it expired.

## Pictures and videos in replies

A bot can show a picture with markdown (`![description](https://…)`) and a YouTube or Vimeo link shows as a video card ([D-UI-296 to D-UI-298](archive/blueprints/ui/09-decision-log.md)). Both are built so that **nothing reaches a third party from the viewer's browser until the person presses play**.

- **Pictures go through Botroom's server.** A direct `<img>` would send the viewer's IP address, browser and timing to whoever chose the URL, which is how tracking pixels work. Instead the page loads `/api/v1/media/image`, and the server fetches the picture once, with no cookie, referrer or other header of the viewer's, as GitHub's Camo does (docs.github.com "About anonymized URLs", read 2026-11-05). The picture's host sees the Botroom server's address and the URL the bot wrote, nothing about the person.
- **Only URLs the server signed.** When it sends a transcript, the server signs (HMAC-SHA256, a key derived from `BETTER_AUTH_SECRET`) the picture URLs in bot replies and the YouTube poster of each video link. Nothing else is fetched, so the route can't be used to fetch arbitrary addresses. A person's own message and tool output are never signed. In a reply that read outside content (D-UI-266), a picture URL is signed only if a tool in the same turn returned that exact URL; the bot could have written the person's data into any other, so it stays a link showing its host and loads nothing until the person opens it ([D-UI-268](archive/blueprints/ui/09-decision-log.md)).
- **No requests into private networks (SSRF).** https only, no credentials in the URL. Every DNS answer for the host must be a public address, and the connection goes to the address that was checked, so a rebinding answer can't slip in between (OWASP SSRF Prevention Cheat Sheet, read 2026-11-05). Private, loopback, link-local, carrier-grade NAT, documentation, multicast and reserved ranges are refused, as are IPv6 forms that embed an IPv4 address. Redirects are followed by hand, at most three, each hop checked the same way.
- **Pictures only.** PNG, JPEG, WebP, GIF and AVIF, and the bytes must match the declared type. SVG is refused: it can carry script and nothing here sanitises it. 10 MB and 8 seconds at most. The response is served as an image only (`Content-Security-Policy: default-src 'none'; sandbox`, `nosniff`) and cached in server memory for 10 minutes. At most six fetches run at once, and a failed one is remembered for a minute, so many signed URLs on slow hosts can't tie up the server.
- Video cards load signed posters through the image proxy. Select a card to open YouTube or Vimeo in a new tab. The link sends no Botroom referrer, and the app’s CSP limits embedded frames to Botroom’s own origin (D-1183).
- **Save to Library** keeps a copy of a signed picture in the bot's Library, fetched through the same proxy.


BK asked a coordinating bot to narrow, fold and change other bots' schedules, and nothing could apply. `manage_schedule` now lets a bot list, pause, resume, edit, delete and fold schedules, inside these limits (D-UI-205, D-UI-206):

- **Only when the person asked.** Changes need a turn that began with the person's own message in a one-to-one chat with the bot. Scheduled, delegated, continued and group turns are refused, so tool output or another bot's text can't change a schedule.
- **Only the person it runs as.** A schedule runs as the account that approved it (`schedule_requesters`; the workspace owner for older and imported ones). Only that account can change it, from a bot or from the app (`schedule.edit` on `/api/v1`, and Undo); the bot's owner may also delete it, which only stops work. Someone who can't see the schedule's chat is told it doesn't exist.
- **Own schedules apply at once, with Undo.** Each change is a `schedule:<id>` audit row with actor `bot`, shown in the chat with Undo, like `set_model` and `rename_self`.
- **Another bot's schedules need approval.** Any bot, a coordinating one included, can only propose changes to another bot's schedules: one card, applied together or not at all, decided only by the person they run as. Policy still applies: Deny on either bot's `schedule` effect refuses the proposal, and Ask on the bot's own turns its own changes into a card too.
- **No new authority.** An edited or resumed schedule runs with the permissions the bot already has. An approved card that meets a schedule changed since applies nothing.

## Ollama servers

Ollama is a custom OpenAI-compatible provider (D-895), so it follows the custom-provider rules in [blueprint 13](blueprint/13-models-and-providers.md): the account's own provider runs only that account's requests (or the owner's while shared), Botroom calls only the saved address (`/v1/models` and `/v1/chat/completions`), the address must be https or http on a loopback host with no credentials, and "Reach it through" pins an IP while the hostname stays in TLS and the Host header. Plain http is only ever sent to this machine. Each turn is recorded as a `custom_model` event with its tokens and no amount.

## Knowledge privacy boundary

The [knowledge design](blueprint/10-memory.md#save-and-recall-knowledge) treats notes and recalled sources as untrusted data, never permission. Private-to-shared promotion always uses an exact human-reviewed policy card; no model consent, standing-share grant or private transcript import is supported. Correction revokes the shared version until fresh review. Forget/supersede tombstones suppress known source identities, including renamed paraphrases, but do not erase original transcripts or unknown/new-source semantic equivalents. Recognizable secret patterns are minimized, not perfectly detected. Existing household accounts still share workspace authority. Native sharing/Forget may independently require real action-time human confirmation; fixtures and API routes cannot waive or bypass that gate.


### Per-person ChatGPT migration preserves the owner’s auth file

The workspace owner keeps the existing `PI_AUTH_PATH` (or Pi’s default auth location). Other accounts use `data/subscriptions/<sha256(account)[:32]>/auth.json`; their credentials never enter Botroom’s database or transcripts. `subscription_accounts` remembers which stores to reopen, `subscription_audit` records sign-in/out actions, and `subscription_expiry` stores only account/provider identifiers. The workspace reset preserves these side tables. No existing account table gains a column, so positional inserts into existing tables keep their shape.

Rolling back to the global-subscription implementation restores its shared-owner credential behavior. Other people’s auth files remain on disk but older code ignores them, as it ignores expiry markers. Treat that rollback as a privacy regression: restrict the service to the owner until per-person routing is restored. Keep the owner’s auth file and the side tables when rolling forward again. Older workspace-reset scripts refuse these unclassified side tables; use the updated classification when operating on an upgraded database.
