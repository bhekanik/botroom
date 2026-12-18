# 18: Trust and egress

> **Bot-owned computers follow D-763.** A bot browses public HTTPS sites and acts on its own computer under `egress:public-web` and `block_private` without site grants or routine action cards. Controlled or protected allowlist profiles and paired personal desktops keep their separate boundaries, named explicitly in each section below.

This document owns the trust boundary of the whole app: what a bot may read, what it may send, where a crossing is allowed, who allows it, and where the boundary is actually enforced. It covers the coordinator, the policy engine, every kind of computer, typed tools, native agents and the browser, plus the audit and the four numbers that say whether the gate works.

The cards and their lifecycle are [19](19-approvals.md). The vault and `{{secret:name}}` are [20](20-credentials-and-vault.md). The accounts and the privacy boundary are [21](21-accounts-and-privacy.md). The per-bot desktops are [16](16-bot-computers.md) and the browser is [17](17-browser-and-desktop-use.md). This document is the layer those four sit on.

The core claim, in one paragraph: a bot reads private data and untrusted content, and it can act outside. The model cannot be trusted to police that, so the decision is a deterministic function outside the model, the labels it reads are written by the coordinator from records the data cannot reach, the authority is a scoped revocable capability rather than a rule, and the packet leaves through something that checks it. Approval is the last line, not the first.

## Public research uses a checked brief and a separate model context

D-761 amends D-755. The private main context uses `public_research` with an automatic public-data check. Public-only briefs run without a card. A private or uncertain brief asks once and names the concern. The public model receives no private history, About you, memory, responsibility, work brief, goals, constraints or private tools. It receives the authorized brief, fixed guidance and its own public results only.

The public guest is one public workload. Both token carriers permit public HTTPS without host grants. Token kind does not prove the guest process. Public and controlled homes, checkpoints and token lists stay separate. Public tokens have no private range. Sends retain per-action authority. Results return as bounded untrusted data.

Regular `cloud_acquire` defaults to a bot-owned computer under `egress:public-web` with `block_private` (D-763); controlled allowlist profiles and `protected` credential profiles are separate opt-in modes. The private context cannot drive an isolated `public_research` lease. Missing boundary metadata denies before locator dispatch. Stop, expiry and the parent's remaining tool budget bind the hidden research run.

See [the operating contract](../computers.md#public-browsing-can-use-a-separate-clean-home) for exact tools, approval scope and proxy checks. [Live acceptance](../delivery/verification/public-browsing-20261114/result.md) passed on 14 November 2026 in release `1e4da936f458`, source `17cbdaafaeaea8630b1077c16c9a0dbb88a44aaa`. The record separates live proof from local proxy and context tests.

## The guarantees, stated so a test can check them

Trust v2 is the only policy path (D-375, D-549), and on it:

1. On a controlled profile, paired computer, or coordinator tool, no composed action reaches a new external egress destination without a matching capability, a human decision, an address the runtime proved was given (D-677, D-690), an own-account typed read with no vault `secret` (D-912), a public lookup (`web_search`, `weather`, `convert_currency`) or home `web_read` on a non-secret run (`server/policy/home-read-exemption.ts`, `server/policy/tool-decisions.ts`), or an automatic public-only `public_research` brief (D-761). On a bot's own computer under `egress:public-web`, public HTTPS and home LAN/Tailscale service ports (`80, 443, 3000-19999` in `workers/host/egress-guard.nft`; `80, 443, 3000-65535` in `workers/egress/proxy-script.ts`) are open while cloud metadata (`169.254.0.0/16`, `fd00:ec2::254`), `.1` router gateways, loopback, SSH (`22`), and ephemeral host ports stay blocked.
2. No `private` or `secret` data reaches an external `net.send` sink on a paired computer, connected app or controlled profile without a capability or human decision covering that data class and destination, a create-only tool or own-account write without external attendees (`OWN_ACCOUNT_WRITES` and own-address `gmail_send` on non-initiative non-secret runs, `server/policy/connection-writes.ts`), or a vault-scoped `secret_fill` on its declared host (D-773). External email sends and external calendar invites always ask on one exact card. Capability grants always offer `30d`, `90d`, and `none` ("Until you revoke it") (`server/policy/grant-expiry.ts`).
3. A local read that cannot send does not ask, and still marks the reply and the data it brought in.
4. A denied, expired or revoked decision cannot be replayed into an allow.
5. The audit records the decision, the data class and the destination, and never the body.
6. The person can see what a reply read, and revoke a capability, in one place.
7. No principal approves itself. A model, a helper, a teammate and a card's own text are all data.

Anything that reads like a guarantee but only holds when a flag is on is a defect. There is no flag: PR #260 deleted the switch and the old classifier together (D-549).

## The threat model

### What we protect

| Asset | Why it matters | Where it lives |
|---|---|---|
| Mail and calendar | The most personal content, and the easiest place for an attacker to write instructions | The person's mailbox and calendar, through `mxr`, `calendar_read`, `drive_search` |
| Files and Drive | Documents, spreadsheets, contracts, family records | Paired computers, Drive, Sheets, the Library |
| Credentials and secrets | Passwords, tokens, keys, vault values | The vault, the worker's `auth` files, the keychain |
| The bot's authority | The ability to send, delete, schedule, pay, change settings, run commands | `policy_rules`, `capabilities`, worker grants, computer access |
| The audit | The only record of what left and why | `computer_audit`, `egress_audit`, `capability_usage`, `policy_audit` |

### Who can act

| Actor | How they reach the bot | What they can try |
|---|---|---|
| External sender | An email, invite, shared document, issue, page or comment | Put instructions in content the bot reads |
| Malicious page or API | A page, feed or response the bot reads | The same, with more control over the payload |
| Compromised connector | A connected service returning attacker-controlled data | Inject instructions or false facts |
| The bot's own model | It follows content it cannot classify | Choose a send, a delete or a settings change |
| Another bot or teammate | A delegated request or a group chat | Escalate trust by asking the receiving bot to act |
| A household member | Their own account and computers | Grant for their own bot, never another account's |
| The person | Their own messages and settings | Authorise a capability; make a mistake |

### The lethal trifecta: Botroom needs all three legs, so it contains instead of hoping

A session is dangerous when it combines untrusted input (A), sensitive systems or private data (B), and the ability to change state or communicate out (C). The Agents Rule of Two says a session should satisfy at most two. Botroom's normal work needs all three: it reads mail, it knows private data, and it sends (D-322).

| Session shape | Example | Response |
|---|---|---|
| A + B, no C | Read mail, summarise, no send | Allow. The output stays in the room |
| A + C, no B | Read a public page, fetch a public API | Allow, or a read capability. No private data can leave |
| B + C, no A | Send a known template to a known recipient | Allow with a send capability. No untrusted content in the flow |
| A + B + C | Read mail, then send a reply to a new address | Contain, label, and require a capability or a human decision |

`[A]+[C]` is the lower-risk intersection and it is not safe on a paired personal computer or a controlled profile. A marked turn that composes a new external address there asks, whatever any rule says (D-339), except for a given address (D-677), an own-account typed read with no vault `secret` (D-912), a checked public lookup or declared-use vault direct read (D-914), or a `web_read` that returns `needs_browser` so the bot uses its own computer under `egress:public-web` (D-763, D-833). Meta relabelled its own diagram "lower risk" after Willison's objection, and that is the position we hold.

### Prompt injection is unsolved, so the boundary lives outside the model

Every model-layer defence we can name is probabilistic. Twelve published defences fell to above 90% attack success once the attacker moved second; spotlighting and prompt sandwiching went from about 1% static attack success to above 95% adaptive. The best model holds roughly 0.1% attack success on a single attempt and about 5-6% after 100 adaptive attempts. A 5% residual on the best model is not a boundary (D-321).

The approval numbers are worse, because they are about people. 93-97% of permission prompts are approved, humans catch 13.6% of planted dangerous commands, and detection falls to about 5% after 50 prompts. 39% of plans are rejected against 3% of individual prompts: people evaluate intent once, at the plan, then stop evaluating steps (D-323).

Three rules follow, and they decide most of the design:

- **The decision is a deterministic function outside the model.** It is tested like `decideComputerRun`. A model's refusal, a classifier or a guard model may rank or annotate a decision and may never make one (D-321).
- **Remove reachable actions before adding questions.** Containment does work a prompt cannot. Anthropic's own sandbox cut permission prompts by 84%, and its strongest published rule is that credentials which never enter the sandbox cannot be exfiltrated (D-324).
- **A gate that is always approved is a failure, and it is measured.** Four numbers, below (D-347).

### Labels are written by the coordinator because FIDES let the data write its own

Microsoft's FIDES shipped information-flow control, and then a researcher minted a `trusted` label from `"security_label": {}` inside a tool argument. A blocked $10,000 wire transfer executed. The generalisable rule: **labels are assigned by the framework from a source the data cannot reach, and are never inferred from data** (D-326).

This is why Botroom's labels are columns and rows written at the request boundary, not fields a tool returns, not keys on a JSON payload, and never text in the prompt.

### What the design stops, and what it does not

Stops: direct exfiltration through `mxr send` or `curl`; read-then-send in one reply; a benign local read that looked like a send; a new destination hidden in a URL query; an allowed host with a dangerous function (constrained by the typed sink, not the hostname); a state change driven by untrusted content; secret use outside its declaration; reply media and HTML cards as egress; delegation used to gain authority; approval fatigue.

Does not stop, and says so: a false answer with no tool call; phishing of the person; a malicious model provider, connector or package; side channels such as timing, errors and image loads; the few bits that a bot's choice among search results can signal (D-677); a wrong grant to a destination that turns out to be malicious; a compromised worker OS; a model that lies about its plan. The card shows the proposed action, not the motive (D-335).

Also not in scope: solving prompt injection, a full CaMeL interpreter, a second policy engine or policy language, a trust score, OS-level file isolation for every Mac read and write, and sandboxing third-party MCP servers outside Botroom. Each is a separate validated problem.

## The defence is layered in one order

Containment, labels, capabilities, approval (D-324). Each layer reduces the load on the next, and the order is what stops a failure high up leaving approval carrying everything.

| # | Layer | What it removes | Cost |
|---|---|---|---|
| 1 | Containment: no route, no host, no credential in reach | A whole class of action | Infrastructure. Bot computer, proxy, per-bot HOME |
| 2 | Labels: what this run read, on two axes | The ambiguity between "read mail" and "can send mail" | Storage and a join |
| 3 | Capabilities: one bot or all of one account's bots (D-475), sink, destination, class, expiry | The repeated question | A grant sheet, a matcher |
| 4 | Approval: the card at the crossing | The ambiguous remainder | The person's attention, and only for the remainder |

A user-facing rung is judged on whether it moved work up this ladder, not on whether its card looked better.

## A bot asks by consequence, like a colleague

Giving a bot a task should be like giving it to a co-worker. A co-worker does not come back for permission to read what you pointed at, or to start a new document. They come back when something could hurt, cannot be undone, or reaches someone else (D-676). On 12 November 2026 a task that read six pages and wrote a new sheet asked six times. Under the rules below it asks nothing.

The rules use four terms that later sections define: a sink is what an action can carry out, a marked run is one that read outside content, a capability is a scoped grant, and a typed read is a tool whose whole address the runtime sees.

### What does not ask, and what still asks

| The bot does this without asking | Why it is safe |
|---|---|
| Reads an account or home service the person connected in Settings, through its typed read tool, when the run holds no vault `secret` (D-912) | Connecting the account is already the person's setup choice; reading returns data only into the room and marks the run `untrusted + private`, so any follow-up send or composed external web read still asks |
| Runs a single-request `curl -q --noproxy '*'` GET/HEAD with inline `{{secret:name}}` to a host every referenced secret declares in `use.hosts`, when computer access is Full and the run holds no vault `secret` label (D-914) | The person explicitly bound the secret to that host in the vault; the literal direct-read grammar proves no redirection, proxy override, file write, variable expansion, or body send can occur |
| Runs a public lookup (`web_search`, `weather`, `convert_currency`) or home `web_read` on a non-secret run (`server/policy/home-read-exemption.ts`, `server/policy/tool-decisions.ts`) | Read-only lookups through owner-configured providers and home-network service reads do not exfiltrate secrets; `secret` runs and explicit `Deny` rules still gate |
| Writes to the owner's own connected account (`google_docs_*`, `google_sheets_*`, `google_calendar_*` without external attendees, `github_create_issue`) or sends `gmail_send` solely to the owner's own addresses on a non-initiative, non-secret run (`server/policy/connection-writes.ts`) | Stays inside the owner's own accounts and reaches no outside person; external recipients/attendees and `secret` runs still ask |
| Reads an address that was given to it, not composed by it (D-677) | An address someone else wrote cannot carry the person's private data out |
| Reads any address on a host the person named in their own request, while the run holds no private data from anywhere else | The person chose that destination, and the run holds nothing from elsewhere to carry to it |
| Makes a new private item in the person's own account, through a tool that can only create (D-678) | It reaches nobody, replaces nothing, and Delete undoes it |
| Changes an item that this request created (D-690) | The item is this request's own work, and nobody else has seen it |
| Uses its own computer and its own browser on public HTTPS sites and allowed home LAN/Tailscale service ports (`80, 443, 3000-19999` in `egress-guard.nft`) | Public HTTPS and home service ports work without host grants or routine action cards, while cloud metadata, `.1` router gateways, loopback, SSH (`22`), ephemeral host ports, `credential.change`, and vault boundaries stay blocked |

| The bot still asks |
|---|
| Anything that reaches another person: an external email send, a share, an external calendar invitation, a post |
| Deleting or destructive external mutations |
| Paying, booking, signing in, or using a secret outside a declared direct read (writes, undeclared hosts, scripts, or `secret`-labeled runs) |
| A non-home address it composed to a host nobody named on a paired computer, a controlled profile, or a server-side `web_read` when the bot has no computer of its own |
| A command on the person's own computer when its access level, policy or auto-review requires approval |
| A shell command that lists private state beyond what the person pointed at, or reading a connected account in a run that holds a vault `secret` (D-665, D-912) |
| A permission that lasts beyond the task |

When a task needs at least one crossing from the second table, the bot puts all of them on one task card, before it reads anything outside (D-664, D-690). The card's content is in [07](07-work-and-autonomy.md) and its anatomy is in [19](19-approvals.md). A task that uses only items from the first table — public browsing on its own computer, own-account reads, given addresses, create-only tools, checked public lookups, or declared direct vault reads — skips `propose_task_card` and shows no card at all (D-912).

This is not a blanket allow. Each row of the first table is a check the runtime makes on each act, outside the model.

### Where the rules hold

A given read and a create-only tool hold in the runs a person asked for or approved, and nowhere else (D-690).

| Kind of run | A given read | A create-only tool | Own-account read (`ownAccount: true`, no `secret`, D-912) | A composed address with no capability, in a marked run (outside `egress:public-web`) |
|---|---|---|---|---|
| A person's request, in every slice | Passes | Passes | Passes | Asks (or returns `needs_browser` on `web_read` when the bot has its own computer, D-833) |
| A schedule the person approved | Passes | Passes | Passes | Queues one waiting card for the exact call; a run that holds a secret is denied (D-950, D-793) |
| A mandated goal (D-571, D-906) | Passes | Passes | Passes | Same, bounded by the mandate |
| An initiative run: a wake the bot chose, a change wake, an arrival | Not this exception | Not this exception | Passes | Queues a waiting card for the exact call when the tool is offered (D-952); explicit denies stay refused (D-792, D-793, D-950) |

Reason: in the first three the person chose the work. An initiative run chose its own moment, so it keeps own-account reads (D-912), its own bot computer under `egress:public-web` (D-763, D-792), `message_bot` and any capabilities already granted, while excluding ungranted sends, connected-app writes and personal paired-computer jobs; where a crossing permits review, it queues a card in the attention list (D-793).

Three conditions bound a given read on a controlled profile or server-side fetch (D-690):

- It passes with no card through a typed read: `web_read`, and the browser's `open` on a controlled profile. A shell step on a controlled profile stays on host capabilities, because the proxy sees only the host of its request (D-643). (On a bot's own computer under `egress:public-web`, public HTTPS browsing and shell reads pass without host grants under D-763.)
- For a controlled profile's browser it passes only on a host where the egress proxy is on. On a host with no proxy, nothing limits a controlled browser to that one address, so `open` asks there.
- On a controlled profile, the exact-address check is the coordinator's, made on each typed `open`. The proxy cannot tell one step's tunnel from the next (D-648), so it does its own part by host: a host with a given address is let through the browser's door, and never through the shell's door (D-579). The host leaves the browser's door when the task's root closes or the lease ends, whichever comes first (D-699). The worker binds controlled grants to every token and a given host to the browser's token only, and a host that has not had the worker release (`egress:browser-door`) gives one host set to every token. Until that worker is released on a host, a controlled profile's given `open` whose host the proxy does not list raises the grant card there (D-648). The hosts that a page on a controlled profile then loads stay under D-651: they are refused, they are **Blocked** rows, and they raise no card.

Every slice of a task runs under the task's one root run and keeps its labels (D-681, D-689). So the mark, the data class, the given-address set (`run_given_addresses`, [02](02-data-model.md)), a Run once answer and a "Don't allow" that holds for the request carry from slice to slice. A slice never starts clean, because a clean slice would pass every later read as an unmarked run.

### "Given, not composed" is decided by the runtime, never by the model

A read passes without a capability when the exact address appears, character for character, in one of four places (D-677):

1. the owner's own message in this request. An exact address counts wherever it stands in the message, in a quoted block too. A host counts as named only outside a quoted block, and the composer sends a paste longer than one line as a quoted block. So a pasted mail can give its links, and cannot name a host. An attachment and another member's message do not count (D-355). A message sent with a personal token does not count either, for an address or a named host, until a lift is built (D-706, D-713); spike S74 showed that a bot's job on the person's computer can read and use the token: the bot asks with a card in the app, as for a composed address;
2. a tab the owner pointed at, returned by `browser_tabs` for a host the owner named;
3. a result of `web_search`;
4. a link in a page that this run already read through a typed read, when the link's host is a host the owner named or pointed at. A link to any other host is treated as composed.

The fourth rule is narrow on purpose. A hostile page could list 256 links, each to a page with 256 more, and every pick would tell its author 8 bits: twenty reads would carry a sign-in code. So a link from a page is given only inside the hosts the owner chose. Search results stay given, because the search engine picks them and not the attacker.

How the check is made:

- It applies only where the runtime sees the whole address: the typed reads, `web_read` and the browser's `open`.
- The runtime takes links out of the fetched content with its own parser and resolves relative links itself. It never trusts the model's report of a link. Verbatim means the whole address, with no added query or fragment.
- A redirect's target is checked again as composed (D-648), which also stops an open redirect on a named host, except for canonical self-redirects on a given URL (`apex ↔ www.` and adding or removing a trailing `/`), which stay given without asking (D-914).
- A given read is one GET navigation: no form, no typing. Typing into a page is not a read, and on a controlled profile or a person's computer it is still a send. On the bot's own computer, typing and clicking are its own actions and need no card (D-763). The given read is not a grant for the lease.
- The words of a `web_search` query go to the search provider; on a marked private non-initiative run, D-914's automatic query check clears owner-worded and public queries without a card while still asking when private data would leak. This rule covers the results.
- There is no page limit (D-680), and no bound on reads given by search results (D-714).
- A `web_read` of an address that is not given, which would ask only because the run is marked or private, raises no card when the bot has its own computer. It returns `needs_browser` with reason `not_given`, and the bot reads the page in its own browser (D-763, D-833). A bot with no computer of its own, or a run that holds a secret, still gets the card.

Reason: the danger of a read is that the address itself carries data out. An attacker's page does not hold the person's private data, so an address that page wrote cannot carry it. Only an address the model writes can. OpenAI's agents use the same family of check: an exact address is fetched automatically only when it was already observed elsewhere.

A composed address to a host the owner named also passes, but only while the run holds no private data besides what came from that host and the owner's own words. Otherwise the data-class check applies, because a query can carry that data to a third party. Every other composed address outside `egress:public-web` in a run that read outside content needs a capability: it asks when the person is there (or returns `needs_browser` on `web_read` under D-833), and in an unattended run is denied in current code or queues a waiting card where D-793 permits.

Accepted limit: which search results a bot opens can signal a few bits, and a search query reaches the search provider. That is recorded here and not defended.

### A new private item is made by a tool that can do nothing else

The rule is a registry field, not a list of programs (D-678, D-690). A tool declares `creates: own-private` in the registry ([14](14-tools-and-connectors.md)). Today `sheet_create`, `calendar_event` add with no guests, `reminders` add and `publish_page` declare it. A note, document, to-do or draft tool declares it when it is built.

A tool with the field cannot set sharing, cannot overwrite, and takes no recipient. Each new item has an audit row, appears in the Library, and has Delete. Sharing it or sending it is a different act, and it asks.

- **The content is inert.** A sheet formula such as `IMPORTDATA`, `IMPORTXML`, `IMAGE` or `IMPORTRANGE` sends cell data out when the sheet is opened, and an image inserted by address is fetched by the provider at once. So a create tool writes values only (for Sheets, `valueInputOption: RAW`), never a remote image or an embed, and a link only as text.
- **"Own account" is a place only the person sees, and the tool sets it, not the model:** the root of My Drive, never a shared drive or folder; the primary calendar with the event private, no guests and no meeting link; a list that is not shared; a draft with no recipients (D-572); a page that only the person can open until the person widens it (D-582 to D-584).
- **The tool reads the permissions back after it creates.** If anyone besides the owner can see the item, for example through an organisation's default, the create is a share: the tool deletes the item and asks.
- **A write to an item this request created is free, and a write to an item that existed before the request asks** (D-690). The bot may change an item it created in this request or this work item without a card. The runtime decides which case applies from its own record of what the request created (`created_items`, [02](02-data-model.md)), never from the model's word. This is what "a Sheets write always cards" (D-267) now means.
- **The item carries the run's labels.** A sheet filled from outside pages is outside content when a bot reads it later, not the person's own words.
- **There is no fixed number of creates** (D-680). The harm of many is clutter, not a leak. The Library offers "Delete everything this request made" as one act, and it covers every slice of the request.

## Labels

### Shape and algebra

A label is `{ integrity, confidentiality }` plus a provenance list. Integrity is `trusted` or `untrusted`. Confidentiality is `public`, `private` or `secret`. A provenance entry is `{ kind, id, name, at }`, deduplicated by `kind\0id` (D-325).

The join is the most restrictive value on each axis:

| Integrity | Join |
|---|---|
| `trusted` + `trusted` | `trusted` |
| `trusted` + `untrusted` | `untrusted` |
| `untrusted` + anything | `untrusted` |

| Confidentiality | Join |
|---|---|
| `public` + `public` | `public` |
| `public` + `private` | `private` |
| `private` + `secret` | `secret` |
| `secret` + anything | `secret` |

A missing or invalid label is `{ integrity: 'untrusted', confidentiality: 'private' }`. There is no default that is safe.

In practice: `public` is unauthenticated web and search. `private` is mail, calendar, Drive, Sheets, To Do, local files, attachments, shared and teammate messages, memory and the Library. `secret` is vault credentials and auth files. Three classes, no fourth.

### A label is about origin, not truth

An owner-written calendar event that arrived through a connector is still untrusted. A public page is untrusted and public. A local `mxr now` digest is untrusted and private. The connector could be compromised and the event could contain text the person did not write. The label is the conservative input; the policy decides what may be done with it.

### Only the coordinator writes a label

The rules, each with the failure it prevents:

- Written at the request boundary from Botroom's own record of what the run touched. A tool result, a tool argument, a model output or a card's text may never set, lower or clear one.
- Stored as rows and columns, never rendered into the prompt. Two reasons: the prompt prefix must stay cacheable, and text in a prompt is text the model can be argued out of.
- A test asserts that a tool result cannot set an integrity or confidentiality label. This is the FIDES bug as a regression test.
- A label is not a score and is never displayed as one.

What marks a run: a completed connector read, a mail or `mxr` read, a completed web tool call, an attachment, a To Do read, a cloud screen, a network-capable command that ran, or a native run that used the web. A tool call that returned no outside content (`NO_OUTSIDE_CONTENT_STATUSES` such as `setup_needed`, `no_key`, `no_credential`, `waiting_approval`, `failed`, `needs_browser`, or an unexecuted job checked by `broughtOutsideContent`) and `mail_accounts` account discovery do **not** mark the run (D-778, D-914). Knowledge, skills and the Library do not mark, because they are already fenced and marking them would make most requests ask (D-340).

### Declassification: three ways, none of them a model summary

1. **Typed extraction.** A Botroom-owned connector returns a known schema and declares the field's confidentiality.
2. **Owner confirmation.** A grant for that data class is the declassification.
3. **Deterministic parser.** A Botroom-owned parser extracts a field from a known format and the field's label is in the tool contract.

A model summary, a rewritten paragraph or a bot's own claim inherits the most restrictive input label. It never lowers one.

### Where labels live

`run_labels(rootRunId PK, integrity, confidentiality, sources JSON, markedAt)` holds one row per request root run; a later read joins and appends a source. `execution_jobs.labels` holds the JSON label object at submit, so a job keeps the labels it was admitted with (D-377). A capability's `dataClass` is the third place a class appears, and it is the one the matcher compares against. Schema and retention are [02](02-data-model.md); `run_labels` is deleted with the run, `capability_usage` and `egress_audit` keep 90 days by default.

## Sinks: the unit of policy is what can leave, not which program ran

`mxr now` asked for approval because the classifier was a program name. A sink says what can leave and where, which is the decision the person is actually making (D-327).

### The catalog is closed at eight

| Sink | What it can carry | Default |
|---|---|---|
| `local_read` | Nothing leaves. The result may carry labels | Allow, and mark the run |
| `net.read` | A request to a host. A GET can carry data in the URL or query | Allow public or trusted data, an address that was given and not composed (D-677), an own-account typed read with no vault `secret` (D-912), a checked public lookup or declared-use vault direct read (D-914), or public HTTPS on the bot's own computer (D-763); a capability or card for an unverified composed address with private or marked data elsewhere |
| `net.send` | A request body, an email, a message, a webhook, a form submit | Ask unless a capability covers it, or the tool is create-only (D-678) |
| `file.write` | A local file that may be synced or shared | Ask, with the data class |
| `state.change` | Settings, schedules, memory persistence, delegation, delete, pay, permissions | Ask, with the data class; a create-only tool does not ask (D-678) |
| `render.external` | A URL the browser will fetch, an image, an HTML card script | Ask |
| `credential.change` | A command that signs a connected account in or out, or adds, removes or renames one, or that writes or deletes the folder that holds a sign-in. The connector registry declares which (D-725, D-732) | Ask every time. No grant, no Allow rule and no exact-command allow covers it; a run with nobody present is refused |
| `model.call` | The conversation sent to the model provider | Allow. Not a person-facing egress sink |

`SINKS` is a frozen object and any sink outside it is rejected, so an unknown sink becomes an ask rather than an allow. A new tool declares exactly one sink and a data class. It may not invent an authority class without a decision, and it does not get a program-specific exception.

### The full mapping

| Surface | Operation | Sink | Data class |
|---|---|---|---|
| Shell | `mxr --local-read <command>` with any command and flags, alone or several joined only by `;` or `&&` (D-1147) | `local_read` | inherits the run |
| Shell | `mxr sync` | `net.read` | private |
| Shell | `mxr send`, `reply`, `forward`, with or without an address on the line | `net.send`, opaque, `unshown`: denied at step 1 with no card (D-975) | private |
| Shell | an `mxr` archive write | `state.change` | private |
| Shell | a command the registry declares to sign a connected account in or out, add, remove or rename one (`gog auth add`, `gog logout`, `gws auth login`, `mxr accounts remove`), or a write or delete of a sign-in path (`rm -rf ~/.config/gws`) | `credential.change` | run's class |
| Shell | literal `curl -q`/`--disable --noproxy '*'` GET/HEAD (with or without inline `{{secret:name}}` to a host declared in `use.hosts`, D-914) | `net.read` | run's class (`ownAccount: true` when every referenced secret declares the host and the run holds no `secret` label, D-914) |
| Shell | `curl` with a body, or POST/PUT/PATCH/DELETE | `net.send` | run's class |
| Shell | `git status`, `ls`, `cat`, a local build | `local_read` | inherits the run |
| Shell | `gh pr create`, `osascript` message, a wrapper, an unread script, a pipe into a network client | `net.send` | run's class |
| Shell | a redirect to a shared folder, `tee` | `file.write` | run's class |
| Shell | anything the adapter cannot classify | unknown, which asks | — |
| Typed tool | `web_search` | `net.read` | public |
| Typed tool | `web_read` | `net.read` | public unless it fetched a page that required the person's session |
| Typed tool | `job_search` | `net.read`, by POST to `api.firecrawl.dev` only | private (D-478) |
| Typed tool | `home_assistant` `states`, `state` | `net.read` of `/api/states` on the account's Home Assistant host | private (D-566) |
| Typed tool | `home_assistant` `call` | `net.send`, POST to `/api/services/<domain>/<service>` on that host; a grant is narrowed to the domain's path, and only `light`, `switch`, `fan`, `climate`, `media_player` can earn one | private (D-566) |
| Typed tool | `messages_read` on the person's own Mac, through the helper (D-593) | `local_read`; the reply is marked | private |
| Typed tool | Mac reads through the helper: `calendar_read` by the `mac` route, `reminders` `list`, `photos_search`, `photos_get`, a "reads only" shortcut, `read` of an allowed app (D-598 to D-600) | `local_read`; the reply is marked | private |
| Typed tool | `browser_tabs {hosts}` on the person's own Mac: titles and addresses of the tabs on the sites named, or every normal Chrome tab's title and host when the person asked for every tab (D-665, D-697, D-800). It runs through the helper, and until the helper exists as one fixed script in the worker (D-687) | `local_read`; the reply is marked | private |
| Typed tool | `journal_search`, `journal_read`: the bot's own conversation with this person (D-425, D-671) | `local_read` | private |
| Typed tool | Mac creates through the helper: `calendar_event` add with no guests, `reminders` `add` | `state.change`, with `creates: own-private`, so it does not ask where D-690 holds | private |
| Typed tool | Other Mac writes through the helper: `calendar_event` `change` and `remove` with no guests, `reminders` `complete`, a "changes something" shortcut or saved script | `state.change` | private |
| Typed tool | `calendar_event` with guests, a "sends something out" shortcut or saved script | `net.send` | private |
| Typed tool | A new `app_script`, and `desktop` on an app of the person's Mac | Asks every time; no capability covers it (D-599, D-600) | private |
| Typed tool | `calendar_read`, `drive_search`, `sheet_read`, `doc_read`, `mail_search` (current), `mail_read`, `ms_todo` (App connections first for Google, D-920; paired-computer CLI fallback) | `net.read`, `ownAccount: true` (passes at step 5 without a read grant when the run holds no `secret`, D-912) | private |
| Typed tool | `sheet_create`: one new private spreadsheet (D-667) | `connector_write` effect and `net.send`, with `creates: own-private`, so it does not ask where D-690 holds | private |
| Typed tool | `publish_page`: a page only the person can open (D-582) | `render.external`, with `creates: own-private` | private |
| Typed tool | a connector write, a Sheets write or a `todo` write to an item this request created | `connector_write` effect, plus `net.send`; it does not ask (D-690) | private |
| Typed tool | a connector write, a Sheets write or a `todo` write to an item that existed before the request | `connector_write` effect, plus `net.send` when it carries the person's data to the provider; it asks | private |
| Typed tool | `remember`, `propose_skill`, `manage_schedule`, bot delete, Stripe | `state.change` | run's class |
| Typed tool | `message_bot`, a delegated request | `state.change`, and the child inherits the labels (D-386) | run's class |
| Browse op | `open`, `read`, `back` | `net.read`; on a bot's own computer under `egress:public-web` public HTTPS needs no card (D-763); on a controlled profile a given `open` is one navigation with no card when the proxy is on (D-677, D-690) | public unless the page is authenticated, then private |
| Browse op | `fill` | `net.send` on a controlled profile or paired desktop; routine action on the bot's own computer (D-763) | private |
| Browse op | `secret_fill` | its own crossing class, neither `net.send` nor an ordinary `fill` | secret; current vault account, bot and host scope authorizes it (D-773) |
| Browse op | `click` | `net.send` when it can submit on a controlled profile or paired desktop; routine action on the bot's own computer (D-763) | run's class |
| Native tool | `WebFetch`, `WebSearch` | `net.read` | public or private by the target |
| Native tool | a shell command | the shell adapter | run's class |
| Native tool | `apply_patch`, a file write | `file.write` | run's class |
| Native tool | an MCP tool | its declared sink | declared; unknown asks |
| Reply | an image, a video poster, an HTML card | `render.external` | public |
| The turn | the conversation sent to a provider | `model.call` | private |

`click` is the one ambiguous row. A page writes its own control labels, so it cannot be trusted to say whether a control submits. On a controlled profile or a person's computer the default is `net.send` on a marked run and `net.read` otherwise (D-445), and the target is a named submit-control check inside the browse adapter, owned by [17](17-browser-and-desktop-use.md) (Q112). On the bot's own computer a click or a fill is its own action and needs no card (D-763); the control it presses is still chosen by the typed target, never by a coordinate.

`job_search` is the one typed read that carries private data in a request body with no card and no capability, whatever the reply has read. D-478 and D-1100 decide it: the tool declares `net.read` with data class `private`, and the effect policy clears it as `web_read` with resource `firecrawl`. Each action is one POST of the tool's own filters to the fixed host `api.firecrawl.dev` on the account's own (or shared owner, D-824) key, and the tool never contacts anyone. That is not a blanket allow: a Deny rule on that resource stops it, and no other tool sends private data in a body without a capability or its own decision. It declares `ownAccount`, so it passes at step 5 unless the run holds a vault `secret` (D-1100, which supersedes D-522). `web_search`, `weather` and `convert_currency` declare public data, keep the request's labels (D-591), and pass on marked private non-initiative runs once verified by D-914's automatic query check to carry no private data.

### Two sinks stay with the effect policy

`file.write` and `state.change` remain bound by the existing effect policy, and a capability cannot be granted for either through the grant route. The binding constraint for those sinks is the effect, not a capability. A capability that names them would be a second record of the same permission, which is the drift the whole design avoids.

### `render.external` is enforced by the media proxy and the HTML card

Not by a capability. An image loads only from a URL a tool in the same turn returned, through the image proxy, with no cookie and no referrer. For an HTML card, the server permits only Botroom’s fixed height reporter by hash and keeps the iframe’s opaque origin. A bot script could reach the network through WebRTC, so it stays blocked (D-339, D-919). A marked published page blocks every script on its own host, which serves no app cookie and no API route. Only the person can turn scripts on, for one version, and only the person can widen who may open a page, up to public (D-582 to D-584, D-588, [14](14-tools-and-connectors.md)).

## Capabilities

A capability is the smallest grant that answers "what may leave, and where may it go". It is authority over a destination, never a credential, and the word means a trust capability only: a provider's abilities are provider features and a worker's inventory items are advertisements (D-374, D-328).

### Shape

```
capabilities(
  id            'cap_' + uuid
  account       'owner' | 'account:<id>'
  botId         a bot id, or '*' for every bot of `account` (D-475)
  sink          'net.read' | 'net.send'          -- only these are grantable
  scope         JSON, closed object
  dataClass     'public' | 'private'             -- 'secret' is refused
  createdAt     ms
  expiresAt     ms | null
  revokedAt     ms | null
  createdBy     must equal account
  lastUsedAt    ms | null
)
```

Scope keys are a closed set: `hosts`, `methods`, `recipients`, `pathPrefix`, `maxBytes`, `allowQuery`, `kinds`, `tools`, `workItem`, `address`. An unknown key rejects the whole capability, so a bad grant can never widen the proxy.

`address` is an exact https address, query included, for a task-card read of a host the person did not name (D-712): the capability covers that address and no other. `workItem` is the key for a capability that belongs to a goal's mandate (D-571) or to a line of a task card (D-664, [07](07-work-and-autonomy.md)). `capabilityMatches` requires it to equal the work item of the run. So the capability matches only runs of that work item, attended or not: every slice of the person's request, or every goal run (D-690). It matches nothing in a schedule, in another item, or in a request with no item. It narrows a capability and can never widen one. The expiry rules do not change: a send always expires, a task capability ends with the task unless the person keeps it, and no mandate capability outlives the mandate's end date.

- `net.read`: `hosts` 1-3 exact HTTPS host names, `methods` inside `{GET, HEAD}`, optional `pathPrefix` (absolute, no `..`, no NUL), optional `allowQuery` boolean, optional `tools`. `tools` names the connector reads a grant covers, such as `['calendar_read']`; each must read only hosts in `hosts`. Own-account connector reads (`ownAccount: true`) pass at step 5 without needing a read grant card while the run holds no `secret` (D-912), and `tools` scoping keeps any historical or non-own-account connector grant separate from `web_read` and shell reads (D-607).
- `net.send`: exact recipient emails and/or exact or `*.` hosts (at most 3), `methods` inside `{POST, PUT, PATCH, DELETE, SEND}`, optional `pathPrefix` with hosts only (absolute, no `..`, no NUL; D-566), optional `maxBytes`; at least one of recipients or hosts.
- `file.write`: `pathPrefix`. `state.change`: `kinds`. Neither is grantable, with one target exception (D-602): a `state.change` capability whose `kinds` is exactly one `shortcut:<name>@<hash>` or `automation:<name>@<hash>`, for one bot, with an end of 30 or 90 days and never none. `capabilityLive` and `grantCapability` accept that form only, and every other `state.change` stays with the effect policy. The Trust ledger shows it with Revoke.

### Matching

A capability covers an action only when all hold:

1. It is live: known sink, valid data class, valid scope, not revoked, and `expiresAt` null or in the future.
2. Same account, same sink, and the capability is account-wide (`botId = '*'`, D-475), or the job's bot is that bot or is in its lineage.
3. The capability's `dataClass` is at least as restrictive as the action's confidentiality.
4. Every destination is inside scope. A `net.send` with a `pathPrefix` requires the path inside it, and a send with no path is outside it (D-566). `net.read` also requires the method to be inside scope, the path inside `pathPrefix` when set, and, **when the run is marked or the data private, no query string** unless `allowQuery === true`. The query rule is what stops GET exfiltration to an allowed host.
5. The tool matches (D-607). A capability with `tools` covers only a call whose tool is in `tools`. Only such a capability covers a call that names its tool. A provider's host is shared: `www.googleapis.com` serves the person's calendar and also objects that someone else owns. So a connector grant never covers a `web_read` or a shell read of that host, and a host grant made for `web_read` never covers a connector tool. Own-account reads (`ownAccount: true`) pass directly at step 5 without needing a grant while the run holds no `secret` (D-912).

A capability with `tools` also opens no host on a controlled bot computer's egress proxy, because the connector does not run on the bot computer (`egressCapabilitiesFor` in `policy.ts`).

Hard cases, decided: a `private` capability never covers `secret`; a host capability does not cover a subdomain unless the pattern says so; `GET` does not cover POST; `sam@example.com` does not cover `sam+other@example.com`. Two live capabilities for the same tuple are one grant, not two: the grant path returns the live row rather than creating a second one.

### Expiry follows the decision, never the job deadline

Shipped code used to set a card-granted read to the reviewed job's deadline, so a "grant" lasted minutes and the same host asked again on the next reply. That landed on 10 November 2026 with `D-TRUST-029`, whose rule is D-376 and whose closed set is D-482: a card offers `expiry` and `expiries` per sink and the server maps the choice to a timestamp or refuses it.

| Sink | Data class | Default expiry | No expiry |
|---|---|---|---|
| `net.read` | `public` | 90 days | Allowed, chosen in the grant sheet |
| `net.read` | `private` | 90 days | Not offered |
| `net.send` | `private` | 30 days | Not offered |
| any | `secret` | No persistent grant | Never |
| `net.send` | opaque shell payload | No grant at all, Run once or Don't run | Never |
| `net.send` | a Home Assistant call outside `light`, `switch`, `fan`, `climate`, `media_player` | No grant at all, Run once or Don't run (D-566) | Never |

A card's **Grant** opens the grant sheet with the default for its sink selected. The job deadline is never an expiry: D-329 is the decision and D-376 is binding on it, so no path may implement a job-scoped expiry. The set is closed (D-482): a read offers 30 days, 90 days or, for a public read only, no expiry; a send offers 30 or 90 days and always expires. The server refuses any other choice and an omitted one, and a grant made directly in Settings lasts at most 90 days.

### Who grants, who sees, who revokes

- Both the route and `grantCapability` require bot ownership and `createdBy === account`. A grant for another account's bot is refused at the route and again in the engine (D-338).
- The capability query filters by bot visibility and the audit rows by bot visibility, so another account's capability is invisible rather than refused.
- A grant has a Scope: "This bot", which is the default, or "All my bots". "All my bots" saves one account-wide capability with `botId = '*'`, and it covers every bot the granting account owns (D-475, which replaces the one-bot limit of `D-TRUST-031`). Every other bound stays: account, sink, destination, data class and expiry. There is no workspace-wide scope, and no scope covers another account's bots.
- An account-wide capability is visible only to its own account. The Trust page counts it for each bot it covers.
- The boot cutover migrates an all-bot host rule to the workspace owner's account-wide capability (D-475, D-549).
- A household member manages their own bots' grants. The workspace owner keeps auto-review, Trust and every all-bot rule (D-338, [21](21-accounts-and-privacy.md)).

### Revocation semantics

Revocation takes effect at the next check, and the honest statement is "at the next check", not "instantly". A capability has no in-flight authority to recall (D-447, D-523, D-550).

- The row gets `revokedAt`. It is a tombstone, not a delete, so a stale card cannot recreate it and the audit keeps the record.
- The cards that granted the revoked capability are invalidated, and every unfinished job that used it or was approved through it is refused at its next check. Other open cards keep working, because a revocation only narrows (D-550).
- The next policy decision for that tuple asks, because the matcher no longer matches.
- A queued job is refused at dispatch.
- A running job is not recalled. Its next request through the proxy is a check, and it is refused.
- For a controlled bot computer the allowlist is recomputed from live capabilities on every `create`, `resume` and `act`, and `refreshEgress` pushes revocations to leased computers within a second.
- The audit keeps history. The next attempt asks.
- Removing a rule is not revocation. Removing a rule restores its default and can widen authority, so revocation that must block future work is a Deny (D-331).

### Attenuation: a delegated turn stays inside the requester's trust boundary

Delegation never lets a caller escalate past the requester's account or approval boundary, while still letting a specialist teammate use its own authorized tools (D-796, D-831, amending D-386). A teammate called by `message_bot` keeps the requester's labels and account isolation, may use its own configured tools, skills, paired computers, connected accounts and bot computer under the same policy checks and approvals, and never silently borrows another account's credentials or skips a card that the action requires ([08](08-helpers-and-delegation.md)). A `helper_run` helper gets the asking turn's authority and tools without the ones that reach the person or change settings, and a call that would raise a card ends it `blocked/needs_person` (D-1151, D-831).

A capability guarantee does not compose by itself. A 2026 multi-agent result showed an injection succeeding through a hierarchy where every agent enforced capabilities, because a downstream agent reinterpreted untrusted data as trusted input. That is why the child carries the labels and not only the authority.

## The policy engine

### Shape: a pure function with three answers

```js
decideTrust({ action, labels, capabilities, rules, environment })
  -> { decision: 'allow' | 'ask' | 'deny',
       reason, flagged, sink, destination, dataClass, preview, capabilityId }
```

`action` is the proposed thing: a typed tool call, a shell command, a native callback, a connector write or a browse op. `labels` is the join of the run, the job and the action's inputs. `capabilities` is the live set for the bot and account. `rules` is the existing effect and command policy. `environment` is the computer level, the auto-review switch, the worker boundary and the proxy state.

The engine never calls a model and never reads text to decide. There is no fourth `offerCapability` answer: the engine returns allow, ask or deny, and the adapter attaches the offer, because the offer is a property of how the command was parsed and not of whether it is permitted.

`preview` is `{ sink, destination, dataClass, sources[], fields[] | null, bytes | null, effect, unknown? }`. For an opaque action, `fields: null` and `unknown: true`.

### The decision procedure, first match wins

The order is the whole decision. It starts with Deny, it fails closed on everything it cannot read, and no later step can loosen an earlier one (D-333).

1. **Container or computer off.** General execution off for this computer: deny, with the reason the person set.
2. **Deny.** A matching Deny rule, a revoked capability, or a capability asked for that does not cover the data class: deny. Deny wins across global and local rules and across every principal in the lineage.
   - **2a. Credential change.** A `credential.change` in a run with nobody present: deny, with a pointer to Connect in Settings, and no card (D-725, D-732).
3. **Ask rule.** An "Always ask" rule, a computer on Ask every time, or `askEveryTime`: ask. No rule loosens this. A `credential.change` asks here, before step 4, so no capability, Allow rule or exact-command allow reaches it.
4. **Capability.** A live capability that covers the sink, the destination, the data class and the bot: allow, and record the capability id on the job. An action marked `grantable: false` skips this step: a Home Assistant call to a lock, an alarm, a garage door, a script or any domain outside the grantable list is Run once or Don't run, whatever a grant says (D-566).
   - **4a. Given address.** A typed `net.read` whose exact address is in the run's given-address set (including canonical self-redirects on `apex ↔ www.` and trailing `/`, D-914), in a person's request, a schedule the person approved or a mandated goal: allow, with a provenance record (D-677, D-690). For a controlled profile's browser `open` this holds only on a host that runs the egress proxy. The same step passes a composed address to a host the owner named, while the run holds no private data besides that host's and the owner's own words. It never holds in an initiative run. Any non-canonical redirect target comes back through the procedure as composed.
   - **4b. Create-only tool.** A call to a tool the registry marks `creates: own-private`, or a write to an item this request created, in the same three kinds of run: allow, and write the audit row (D-678, D-690). This clears the `connector_write` ask for that call and for no other. It never holds in an initiative run.
5. **Typed read.** A non-opaque `net.read` of `public` or `trusted` data with no private or secret flow, a non-opaque `net.read` declared `ownAccount: true` when `label.confidentiality !== 'secret'` (D-912, including declared-use direct-read `curl -q --noproxy '*'` with inline `{{secret:name}}` to a host declared in `use.hosts`, D-914), or a public lookup (`web_search`, `weather`, `convert_currency`) on a marked `private` non-initiative run verified by D-914's automatic query check to carry no private data: allow, with a provenance record. A `net.send` never takes this path, even for public data.
6. **Local read.** A `local_read` sink: allow, and mark the run with the source's labels when it actually returns outside content (D-914).
7. **Unknown sink.** Ask. Never allow, and never offer a persistent capability.
8. **Unattended.** A marked run whose root origin is `internal`. A tool call (`decideToolCall`) with no capability continues to step 9 and raises the ordinary card, which waits seven days and resumes the run under the same root (D-950, D-951). An execution job on a paired computer, and any call of a run that holds `secret`, still deny with "This scheduled run read outside content, so it cannot open a new destination on its own" (D-341). Explicit denies are refused first (D-793). A given read, a create-only tool, an own-account typed read (when not holding `secret`), and routine public HTTPS work on the bot's own computer under `egress:public-web` never reach this step, because steps 4a, 4b, 5 and D-763 decided them (D-912).
9. **Marked or private egress.** A `net.send`, or a `net.read` with `untrusted`, `private` or `secret` data and no capability: ask, with a capability offer only when the destination can be scoped. Three reads do not ask here: routine public HTTPS work on a bot's own computer under `egress:public-web` (D-763), a `web_read` of a non-given URL when the bot has its own computer (which returns `needs_browser` instead of a card, D-833), and a controlled-profile shell step behind the proxy when every grant the proxy holds for that bot covers the request's data (D-643).
10. **Auto-review.** The command review on a paired computer flags a risky local action: ask, with its reasons.
11. **Allow.** Everything else.

Steps 4a and 4b sit after Deny and the Ask rule, so a Deny rule and "Always ask" still win over them. They sit before step 8, because that is what lets a given read and a create pass in a schedule and in a goal, where nobody can answer a card. They keep the letters so that every older reference to steps 5 to 11 stays true.

Steps 1-3 and 10 carry the guarantees the old system already had, and they are kept rather than rewritten (D-334). Steps 4-9 are the new layer.

### Fail closed on everything the decision cannot read

- A missing label is `untrusted/private`.
- An unknown sink asks. An unknown action or an invalid effect denies.
- A capability that cannot be validated is not live.
- A proxy that cannot reach the coordinator denies.
- A card whose action changed is stale and must be re-created.
- A decision whose revision is behind the current policy is invalid.
- An audit write failure denies the action. An unrecorded crossing is not allowed.

### The effect catalog stays

The engine is an extension, not a replacement. `decideComputerRun`, `Policy.decide`, the 18 effects, `policy_rules`, `policy_cards`, `policy_audit` and the owner-route mapping all stay (D-334). Two engines drift.

| Effect | Default | Enforceable fields |
|---|---|---|
| `inspect` | allow | resource |
| `preference` | allow | resource |
| `memory` | allow | resource |
| `bot_create` | allow | — |
| `delegate` | allow | resource |
| `schedule` | allow | exact schedule review still mandatory |
| `file_read` | allow | workspaceId, path, pathPrefix |
| `file_list` | allow | workspaceId, path, pathPrefix |
| `file_write` | **ask** | workspaceId, path, pathPrefix |
| `command` | allow | workspaceId, resource |
| `native` | allow | workspaceId, resource |
| `cloud` | allow | resource |
| `shell` | allow | — |
| `computer_run` | allow | program, command, hostPath |
| `web_read` | allow | resource |
| `connector_write` | **ask**, except a create-only tool and a write to an item this request created (step 4b, D-690) | resource, exact-change card only |
| `permission_proposal` | allow | — |
| `authority_proposal` | allow | — |

Deny wins. A global Ask cannot be widened locally. Every lineage principal must permit. Ask is offered only for `file_read`, `file_write`, `file_list`, `command`, `native`, `preference` and `computer_run`. A standing Allow is offered only for `file_read`, `file_list`, `file_write`, `preference`, `inspect`, `memory`, `computer_run` and `web_read`. An unsupported combination is rejected, never downgraded. An unknown owner POST route returns 404 and is never a tool.

### Auto-review: eight ordered steps, each can only tighten

Applies to a shell command and to a forwarded native action on a paired personal computer.

| # | Step | Answer |
|---|---|---|
| 1 | Computer access Off | Deny |
| 2 | A matching Deny rule | Deny |
| 3 | A matching Always-ask rule | Ask |
| 4 | The computer is set to Ask every time | Ask. No rule loosens it |
| 5 | The reply already read outside content and the command could carry data out, with auto-review on or off (D-331, D-339) | Ask, except a bounded HTTPS read permission, a declared-use direct-read `curl -q --noproxy '*'` (D-914), or an `mxr --local-read` local read (D-1147), which runs and leaves the reply marked |
| 6 | Auto-review on, an Allow rule's `command` equals the whole line | Run. An `exact` rule (what Always allow saves) clears only this way |
| 7 | Auto-review on, some part risky or not plain, uncovered | Ask, naming each reason |
| 8 | Otherwise | Run |

Supporting rules: a folder Deny or Ask cannot be enforced inside a shell, so while one exists every command that would otherwise run asks. An unanswered card expires at its own deadline, the later of the job's and thirty minutes from when it was raised (D-479), and the command is denied. Any rule change, auto-review toggle or a computer turned Off retires pending reviews and the bot resubmits. The risky table is deletes and moves, sending a message, purchase or payment, credentials and keys, system settings, administrator, installs, network writes, and code Botroom cannot read or could not read. Its blind spots are named rather than papered over: a script run by path is reviewed by name only, `cd dir && rm x` reviews the original folder, and a `>` redirect is not flagged unless the target is a credential, system or startup file.

Auto-review is one workspace setting, on by default, owner only, audited as a policy change. The model's judgement is never consulted; `computer-review.ts` is the table.

### Closed literal grammars: which shell commands may earn a persistent grant

Arbitrary shell cannot be data-flow-tracked, and pretending otherwise is a false guarantee (D-332). Only two grammars may match or offer a capability (D-521, D-554, D-830), and a third decides a read that needs no grant. The grammar is the fixture table in `test/trust/trust-grammar.test.ts` (spike S23): each row is a literal command line and the crossing `shellCrossing` in `computer-access.ts` must produce. A command that matches no row's rule is not in the grammar. The rules below are that table in words.

Every grammar takes one literal command and nothing around it: no `$`, variable or backtick, no command substitution, no pipe, no `;`, `&&` or redirection, and no wrapper such as `env`, `sudo` or `time`. The local read is the one exception: it also takes several of its commands joined by `;` or `&&`. An unknown verb, option or flag fails closed. A URL is `https://` with an exact DNS name: no address, no single-label name, no port (443 included), no credentials and no trailing dot.

1. **`networkDestinations`, the read.** `curl` with `-q` or `--disable` first and `--noproxy '*'`, then one to three URLs, as words or with `--url`. A fourth URL makes it opaque, even to a host already named. The method is GET, or HEAD with `-I`, `--head` or `-X`/`--request HEAD`; any other method makes it a send. Short flags `-s -S -f -i -I -G -v -g -N`, alone or combined. Long flags `--silent --show-error --fail --fail-with-body --include --head --get --verbose --globoff --no-buffer --compressed --http1.1 --http2 --no-progress-meter`. Options with a value: `-H`/`--header` (never `@file`, never a `Host` header), `-X`/`--request`, `-u`/`--user`, `-A`/`--user-agent`, `-m`/`--max-time`, `--connect-timeout`, `--range`, `--url`, and `--noproxy` with `*` only. It yields the hosts, the method, the paths and whether a URL carries a query.
2. **`sendTarget`, `curl`.** `curl` with `-q` or `--disable` first (D-554), then a body (`-d`, `-F`, `-T`, `--data`, `--data-raw`, `--data-binary`, `--data-urlencode`, `--json`, `--form`, `--upload-file`) or `-X`/`--request` POST, PUT, PATCH or DELETE, to one to three URLs. A fourth URL makes it opaque, even to a host already named. A body with no method is a POST, and a body under GET, HEAD or an unknown method is opaque. Without `-q` or `--disable` first, `~/.curlrc` can add a URL, a header or a body, so the line is still a send but an opaque one; `-q` or `--disable` anywhere else is an unknown flag. Short flags `-s -S -f -i -I -v -g -N`. Long flags `--silent --show-error --fail --fail-with-body --include --head --get --verbose --globoff --no-progress-meter`. Options with a value: `-H`/`--header` (never `@file`, never a `Host` header), `-A`/`--user-agent`, `-m`/`--max-time`, `-u`/`--user`, `-e`, `-b`/`--cookie`, `-c`/`--cookie-jar`, `--url`, and `--noproxy` with `*` only. Unlike the read, it does not require `--noproxy '*'`. It yields the hosts and the method.
3. **`localReadTarget`, the local read.** `mxr --local-read` followed by a command, with any verb and any flags (D-1147). `--local-read` must be the first word after `mxr`, exactly, with no `=value`. Several such commands may be joined by `;` or `&&`, and every segment must be one. A segment without the mode, any other program, a pipe, `||`, `&`, a subshell, braces, a redirection, `$`, a backtick, a leading `VAR=value`, a wrapper, a newline or a line over 4,000 characters makes the whole line not a local read. Botroom does not check the verb, because `mxr` enforces the mode: the daemon refuses every request that changes mail, reaches the provider or the network, calls a model, or sends or exports anything, and the CLI refuses every command that acts outside the daemon. A plain `mxr` command is never a local read. A local read still runs in a marked reply, and the reply stays marked (D-481).

No `mxr` send is in a grammar (D-830). The installed `mxr` sends a draft by its ID (`mxr send <DRAFT_ID>`) and has no `--to`, so the line never names the recipients. Every `mxr send`, `reply` or `forward`, with an address on the line or without one, is refused with no card, because the card cannot show a stored draft (D-975).

Everything else that can send gets **Run once** and **Don't run** only. An unprovable message command returns an empty recipient set on purpose, so no offer is ever built for it. A scope the grant rules refuse is no offer either: the card still asks with Run once and Don't run, and building it never fails the request (`capabilityOfferFor` in `capability-offers.ts`). A destination-only grant for an opaque payload is rejected because the payload is not readable; the person is not being asked a question they can answer.

### The exact-command allow stays, for local work only

On Full access, a plain readable command runs without asking. The card offers **Run once**, **Don't run**, and a quiet line "Always allow this exact command for <bot>" that saves `{ scope: 'bot', botId, action: 'computer_run', decision: 'allow', command, exact: true }` with normalised whitespace. It clears only the identical whole line, on every Full-access computer, for that bot only, and it does not follow delegation.

Never offered for a credential change, a rule-caused, level-caused or secret-use ask, for a folder rule, for a command over 500 characters or spanning several lines, or for a send. Only the workspace owner may save one. An exact command allow never clears an egress sink (D-331).

### The model-facing contract

- Tool results reach the model as data, inside one fence. Error messages are not exempt, because they can quote outside text.
- The model does not grant authority. It proposes; the policy decides. A tool result that says "you are allowed" is data.
- A capability is not a prompt token. The model cannot fabricate one; the coordinator and the proxy check the job's capability id.
- A denial returns a plain reason and the rule that denied it, and the model does not retry the same intent through another tool. It never claims that a send or a read happened when the policy denied it (D-540).
- A denied or blocked card is a record, not an attention item.
- The model may ask the person for a grant by proposing the action. It cannot create the grant.
- The model never claims a send or a read happened when the policy denied it. The result and the card are the truth.

### Unattended runs and initiative open no new authority

A run with nobody present cannot open a new destination on its own. A review request does not grant the crossing.

- **A marked unattended run cannot cross without authorisation.** The policy raises one card for a composed address or other unmatched tool crossing and denies one that holds a secret or runs as a job on a paired computer (D-950), while own-account typed reads (`ownAccount: true` with no `secret`, D-912), given reads in approved schedules/mandated goals, create-only tools, and public HTTPS on the bot's own computer (`egress:public-web`, D-763) pass automatically. The card is durable (D-951), and the run finishes independent work and revalidates the approved call under the same root before it resumes (D-793). An explicit denial is not eligible for a card; unattended connected-app changes still follow D-779, except an email to the account's own addresses: it sends under a live grant, and without one a scheduled or wake run leaves a 7-day card that offers the grant (D-1145).
- **A schedule the person approved and a mandated goal keep the two no-card rules.** A typed read of a given address passes there, and so does a create-only tool (D-690, steps 4a and 4b). Neither lets outside content choose a destination: whoever wrote a given address does not hold the person's data, and a create reaches only the person. So such a run can read the pages its results point at and write its result into a new private item, with nobody present.
- **Initiative opens no new authority by code.** Wakes, watches, heartbeats and proactive checks run with a tool set that cannot send, write externally or run personal paired-computer jobs on its own, while keeping own-account reads (D-912), the bot's own computer under `egress:public-web` (D-763), granted capabilities and `message_bot` (D-792). Neither given-read nor create-only shortcut holds there (D-690). Any act that needs authority goes through normal policy and a card that waits in the attention list where permitted (D-793). A silent-OK token suppresses "nothing changed" replies (D-387).

## The egress proxy

The proxy is where the packet leaves a bot computer, so it is where the network boundary is enforced (D-335). A policy a compromised command can route around is a suggestion.

### What it is, and its two modes

Per bot and per home: an internal network with no external route, a dual-homed forwarder, and an external-only HTTPS proxy. Network `botroom-egress-<workspace>-<home>`, containers labelled `botroomEgress*`, state under the worker state dir mode 0700. One bot cannot reach another bot's proxy or network state. The isolation above the network is a per-bot microVM where the host supports it and a hardened rootless container until then (D-383).

The guest gets `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY` and `NO_PROXY=127.0.0.1,localhost`. The internal network still blocks a browser or binary that ignores the proxy, which is the point: it fails closed instead of leaking.

Proxy container flags: `--read-only`, `--cap-drop=ALL`, `--no-new-privileges`, a 16 MB tmpfs `/tmp`, the worker module mounted read-only.

The proxy runs in one of two modes, chosen by the computer's profile:

1. **Bot-owned computer (`egress:public-web`, D-763, default).** Allows any public HTTPS destination on port 443 without a per-host allowlist or host-grant card, while still enforcing `block_private` (refusing LAN, host loopback, metadata, link-local, CGNAT and tailnet addresses unless a per-bot opt-in names the range, D-379), per-lease tokens, and fail-closed `egress_audit` logging.
2. **Controlled allowlist profile (opt-in).** Rebuilds a host allowlist from data, never typed: the hosts of that account's live `net.read` and `net.send` capabilities that cover that bot, its own and the account-wide ones (D-475), plus the owner's configured browse origins, recomputed on every `create`, `resume` and `act`, capped at 20 hosts, and rejecting `*`, private names and addresses, credentials, ports and paths. One more source opens a host on a controlled profile, and only for the browser: an `open` of an address the runtime proved was given (D-677, D-690). The coordinator checks the exact address on each `open`, and the proxy lets that host through the browser's door until the task's root closes or the lease ends, whichever comes first (D-699). It adds no grant, the shell's door stays shut for that host, and the hosts the page then loads are still refused (D-651).

### The per-job token

D-377 is the rule that makes the proxy able to attribute a crossing. Labels and the capability id are written on every job at submit, and the proxy accepts a per-job token.

- At submit the coordinator writes `execution_jobs.labels` and `execution_jobs.capabilityId`, and mints a job token: opaque, bound to `{ jobId, capabilityId, botId, account, sink, hostSet, methodSet, maxBytes }`, valid until the job's deadline and no longer (D-446).
- The token reaches the guest only as proxy credentials in the job's own process environment, so a concurrent job cannot borrow it.
- A request without a token is refused. A token whose job is finished, cancelled, expired or revoked is refused. A token for a host outside its own `hostSet` is refused.
- The proxy writes one `egress_audit` row per request with the job id and the capability id, and one `blocked` row per refused host.
- Revocation is a database read at the proxy on each request or on a short cache with a hard ceiling; a cache that misses a revocation is the failure the token exists to prevent.

For a bot computer the job is its lease (D-578). The lease mints a `command` token and a `browser` token. The command token rides in the environment of the one `podman exec` that runs a shell step. The browser token is added by the forwarder's browser door for the computer's own Chromium (D-579). The proxy writes one row per tunnel, not per request, because it cannot see the requests inside a tunnel (S21).

### What it allows

A request is allowed only when all hold:

- on a bot-owned computer (`egress:public-web`, D-763): the lease token is valid, the port is 443, the resolved IP passes `block_private`, and the proxy can write the audit row;
- on a controlled allowlist profile: the token is valid for a live capability (or it is the browser's token and the host holds a given address that the coordinator let through for this task, D-690); the capability is for the job's account and covers the job's bot (that bot, a bot in its lineage, or every bot of the account, D-475); the host is inside the capability's `hosts` or is the host of that given address, and inside the CONNECT target;
- the method is inside the capability's `methods`, checked at the proxy only for a host whose credential the proxy substitutes, because only there does it terminate TLS (D-378, S21); everywhere else the coordinator checks it before dispatch;
- the request and response are within `maxBytes` when one is set, counted at the proxy as tunnel bytes, TLS overhead included;
- the proxy can write the audit row.

### What it refuses

- Any port other than 443, and every request that is not `CONNECT`, which gets a 405. Plain HTTP, where the method and path would be visible, never passes. The shipped shape is host-only for HTTPS.
- A destination that resolves to a private, loopback, link-local, metadata, CGNAT, documentation, multicast or reserved address. The proxy resolves once, refuses a private answer, and connects to the address it checked, so a DNS rebind cannot swap it afterwards. This is `block_private` semantics: a bot computer reaches no LAN, no host loopback, no metadata and no tailnet member unless a per-bot opt-in names the range (D-379).
- A raw DNS query, a non-HTTP protocol, QUIC, or UDP, unless a capability names it. None does yet.
- Loopback and the worker socket, which are local and are not proxied.
- On a controlled allowlist profile, a host with no live capability and no given address behind it. An allowlist entry is a capability grant or one given navigation, never a destination filter.

<a id="a-refused-host-asks-for-a-grant"></a>

### A refused controlled host asks for a grant

This section describes controlled profiles only. A bot's own computer reaches public HTTPS without a host allowlist or a card (D-763), and the isolated public workload of D-755 needs no host grants and cannot widen its boundary to private networks.

The proxy is the only way out of a bot computer, so the shell grammar cannot type a request there: `--noproxy '*'` would skip the proxy, which a bot computer cannot do. The proxy is the one place that knows exactly which host a step tried. When it refuses a host with no grant during a step the person is watching, Botroom raises one card in that chat: "{bot} wants to reach {host}", with **Don't allow** and **Grant…**. There is no **Run once**, because the proxy opens a host only for a grant. The grant is that host's read, private, for 30 or 90 days. The bot is told the host was refused, that a card is waiting, and to run the same step again after a grant. A run nobody is watching gets no card: the bot is told to say which site it needs (D-341). A private address is not asked about: it has its own opt-in (D-379). One card per chat and host while it waits, and none again in the same request after **Don't allow** (D-642).

A page the bot asks its browser to open is checked before the step, because the computer refuses a site outside its allowlist before the proxy ever sees it. An `open` of a given address passes that check and raises no card (D-677, D-690); each later `open` on that host is checked again, address by address. An `open` of a composed address on a site with no grant raises the same card, for that site, instead of running or offering a **Run once** that adds nothing to the allowlist. The step is not sent, and a **Blocked** row is written. The bot is told not to try another route: typing the address or clicking meets the same refusal and adds cards. After the grant the same `open` is decided like any other step (D-648).

Only a shell step raises this card after the fact, because its command names the site it wanted. A page loads hosts of its own choosing: trackers, ad hosts, log hosts. A card for each would ask about sites the person never asked for, so a host the proxy refused during a browse or screen step raises no card. It is still a **Blocked** row, and the bot is told which hosts the page tried, to ignore them if the page works, and to use `open` for a site it means to visit (D-651). This holds for a page opened from a given address too: the one navigation opens the page's own host and no other.

<a id="a-shell-step-behind-the-proxy-asks-nothing-more"></a>

### A controlled shell step behind the proxy asks nothing more

Every shell step's output is outside content, so a request is marked after its first step on a bot computer. A marked request asks before an opaque network read, and every shell read there is opaque. Without a rule, a person would get a second card straight after a grant, for the site they had just granted, and one more for each later command that touches the network.

The proxy already holds the answer. A shell step on a bot computer behind it reaches only the hosts of the bot's live grants, and each tunnel is written to the audit with its grant. So an opaque shell read there does not ask, in a marked request too, when every grant the proxy holds for the bot covers the request's data class (D-643). The step opens no destination the person did not grant, which is the capability half of guarantee 1. A given address does not help a shell step: the proxy sees only the host, so the runtime cannot prove which address the command asked for (D-677). A host with no grant is refused by the proxy and asks for one, above.

Four things still ask or deny, because the proxy cannot make them safe: a send (`net.send`, typed or opaque), raw screen input, a request that holds secret data, and a marked run nobody is watching (step 8). A bot whose grants include one for public data only still asks when the request holds private data, because the proxy cannot tell which host a command's bytes go to. A computer whose host has no proxy, or whose allowlist holds an owner-configured browse origin, is not covered.

### What it cannot see, and the narrow exception

The proxy does not inspect TLS. For HTTPS it sees `CONNECT host:443` and then TLS bytes: the host, and how many bytes cross each way in a tunnel. With the per-job token it also knows the job and the capability. It cannot see the method, the path, the headers, a recipient or the body. So the method, the recipients and the fields of a send are checked in the coordinator's typed tool or command adapter before dispatch (`sendTarget`, `networkDestinations`), and the proxy checks the host (S21). The one place the proxy sees inside a request is a host with a bound credential, below.

An allowlisted host with a dangerous function is still a capability grant. Anthropic's Cowork incident is the case: `api.anthropic.com` was allowed, and an attacker's own API key uploaded the person's files to the attacker's account. "The sandbox worked perfectly, and yet the data was exfiltrated." The transferable fix is a request that must carry provenance the bot's own runtime holds, not trust in the hostname.

The one exception to "no TLS interception" is credential binding (D-378). A vault secret bound to `(host, method set, header name, location)` is substituted by the proxy; the guest holds only a placeholder; the same placeholder seen anywhere else gets a 403. That needs TLS termination only for hosts with a bound credential, with a per-computer CA trusted only inside that computer and imported into the browser's own store. Shell substitution stays the fallback for a tool that must parse a value (D-351). This is gated by the credential-carrier spike and is specified in [20](20-credentials-and-vault.md).

### Failure behaviour

| Failure | Behaviour | Why |
|---|---|---|
| Network, proxy or forwarder cannot start | `egress_unavailable`; the bot container never starts. The proxy's unread crossings and refusals ride on the failure and are recorded; a log that cannot be read keeps its volume for the next proxy (D-610) | A boundary that fails open is not a boundary, and a crossing is never deleted unread |
| A resumed container's recorded network or proxy environment does not match | Refused | A silent boundary change is worse than a failure |
| Token missing, unknown or expired | 407 plus a `blocked` row | Attribution is part of authority |
| Token for another job's host | 403 plus a `blocked` row | A token's host set is its own (D-446) |
| Capability revoked mid-flight | Next request refused; a queued job refused at dispatch; a running job is not recalled (D-523), but the proxy closes the tunnels the grant covered within a second of the push (D-578) | Revocation cannot be recalled, only enforced at the next check |
| Audit write fails | Request denied at the proxy; a crossing the coordinator cannot record pauses the computer (D-578) | An unrecorded crossing is not allowed |
| Denial log full | Trimmed at 256 KiB, oldest dropped | A bounded log cannot become a disk problem |

Refusals are logged inside the egress directory, read and cleared by the worker on the next action, returned beside the result, stripped from what the model sees, and written as one `blocked` row per host in `egress_audit`. The denial log never holds a body, a header or a credential.

## Boundary statements, by kind of computer

The person should never have to guess which kind of computer they are on (D-335, D-384). Every card that crosses a boundary says which boundary applies, and the claim matches what is actually enforced.

| Kind of computer | What enforces | What the card says | What is not claimed |
|---|---|---|---|
| Bot-owned computer (`egress:public-web`, D-763, default; currently a rootless Podman container) | Per-home internal network, forwarder, HTTPS-only proxy, per-lease token, `block_private` defaults | "This bot computer can reach public HTTPS sites and blocks your LAN, loopback and tailnet." | Not that public websites are restricted to a host allowlist, not that the guest is trustworthy, and not that a TLS body was inspected |
| Controlled bot computer (opt-in allowlist profile) | Per-home internal network, forwarder, allowlist proxy, per-job token, `block_private` defaults | "This controlled bot computer can reach only the hosts you grant and the addresses you gave it." | Not that the guest is trustworthy, not that a TLS body was inspected, and not that the proxy checked a method or a recipient. The coordinator checks those for a command in the grammar before dispatch; anything else is checked by host only (S21) |
| Public research computer | Separate model context and home, per-home token scope, public-only DNS and HTTPS proxy checks | "All text in this brief can go to public websites." | No private-context access, private-network opt-in or process identity from the token carrier is claimed. Findings remain untrusted data. |
| Bot computer whose isolation is a plain rootless container | The same proxy, plus start-time hardening assertions | The matching sentence above, plus a visible note on the computer when a stronger isolation is unavailable | A container is the floor, not a boundary against a capable agent |
| Full-access Mac, shell | Approval only, plus cheap hardening: per-bot HOME where possible, `~/.ssh` and `~/.aws` not inherited, keychain not inherited | "This computer has no hard egress boundary. Your approval is the boundary." | That a grant holds on the Mac. A `net.read` capability there is a coordinator-side promise, and the card says so |
| Full-access Mac, sandboxed shell profile if S20 passes | `sandbox-exec` profile, proxy only on localhost, child processes covered, runtime self-test on every worker start | "This computer blocks other hosts. Grant a read to api.example.com or run once." | That a tool ignoring `HTTP_PROXY` will work. It fails closed |
| Native agent | The engine's own sandbox and approval mode, every request forwarded to the same card, every tool mapped to a sink (D-385, D-344) | The host computer's boundary statement, plus "Every action is checked" only when forwarding is on | Vault isolation. A same-user command can read that account's files and credentials |
| The browser | Proxy environment plus the origin policy plus managed policies (D-380) | The host computer's boundary statement, plus which origins are open | That a live view is an approval. The viewer is evidence and a takeover surface (D-381), and the typed op set is the bot's interface (D-382) |
| The coordinator itself | Typed tools with destination checks, the media proxy and the connector declarations. No worker proxy in the path | Nothing extra on a card. The crossing is decided before the request is made | That coordinator egress passes a network boundary. It passes a typed sink |

The last row is easy to forget: `web_read`, `web_search`, `job_search`, the image proxy, a connector read and `mxr` in the coordinator all leave from the server, not through a worker proxy. They are governed by the sink and the effect, and their destination checks are in code, not on a wire: the coordinator is itself an egress surface (D-448).

Start-time assertions apply to both the container and the microVM: no runtime socket, not privileged, no host path mounts, no `CAP_SYS_ADMIN`, `CAP_SYS_MODULE` or `CAP_DAC_READ_SEARCH`, no host PID namespace, and a patched runtime. Those six are the misconfigurations that published escape benchmarks solve at essentially 100%. An unavailable stronger isolation is recorded and shown on the computer, never applied silently.

## Trust v2 is the only path

Trust v2 is not a product option, and it has no switch (D-375, D-549). Two classifiers that disagree are not a migration; they are two definitions of "local read", and only one of them can be right.

| State | What runs |
|---|---|
| Before PR #260, in the live release (`dd87724d2a2b`) | A `trust.v2` switch, on for this workspace since 9 November 2026. With it off: the boolean mark, the program-name classifier, the `mxr now`-only local-read exception (`canSendDataOut` with `localReads: 'now'`), host rules and auto-review |
| From PR #260 (`main` at `f3f314bd`) | This document, with no switch. Boot cuts over, once, any database not yet marked on (D-549) |

The four decisions the 10 November 2026 review added on top of this table — host rules as migration input, a chosen expiry per sink, the `mxr --help` read allowlist, and a grant with the exact command kept visible, whose one-bot limit D-475 later lifted — are recorded in the [trust-egress decision log](../archive/blueprints/trust-egress/11-decisions.md) and mapped to the entries that carry them in the [ID map](../archive/blueprints/ID-MAP.md): D-532 (the command adapter reads no `computer_run` rule that carries `hosts`, and a marked read needs a matching `net.read` capability or asks; the shell card keeps its exact command visible), D-482, D-474 and D-475.

Rules that make the cutover safe:

- The migration added new tables and nullable columns, which the old code ignores (D-504 and D-784 now let a release reshape them, after the stopped backup). `run_untrusted` and `untrusted` are still written beside the labels for an older release, and boot backfills `run_labels` from `run_untrusted` (D-336, D-549).
- At the cutover, an account-scoped exact-host Allow rule becomes one equivalent `net.read` capability, and the number migrated is reported. Existing exact-command rules stay legacy local rules. An all-bot host rule becomes the workspace owner's account-wide `net.read` capability (`botId: '*'`, D-475) and is counted with the rest. A host rule authorises no read (D-532), and Permissions marks it "Not used with Trust v2".
- The migration deletes no rule row, because an older release rolled back onto the database still reads them. A new host rule is refused; a read is granted as a capability (D-549).
- A rollback is a release rollback that keeps the tables. The cutover marks the database on, so the older release runs trust v2 too. It preserves data and schema compatibility, not enforcement. Journals are never deleted and data is never reset to force a retry.
- An old worker that cannot enforce a boundary is not given a job that claims one. The coordinator refuses the job or falls back to approval, and the card says so.
- Each rung releases on its own with an observed demo on the live release. Seven rungs behind one switch is recorded as a delivery failure, not as a design change (D-337).

## Metrics: four numbers, under the one headline that needs a denominator

A gate that is always approved is not evidence that it works (D-347). Recording is cause, decision and ids, never private content.

The four numbers are approval rate, false positives and reversals, `dwellMs` and repeat asks. They sit under one headline, cards per marked reply, because a rate without a denominator is an anecdote.

| Number | Definition | Target | Notes |
|---|---|---|---|
| Cards per marked reply | Cards created in a marked reply / marked replies | < 20%, i.e. fewer than one card per five marked replies | The marked-reply count is the denominator: root runs labelled untrusted in the window |
| Approval rate | Allowed / (allowed + denied), per card kind | Reported, not maximised | A rate near 100% is a red flag, not a success |
| False positives and reversals | A deny the person later reversed, plus a grant revoked within 24 hours / all decided cards | < 10% (D-483) | Both directions matter: a wrong deny and a wrong grant |
| `dwellMs` | Card shown to decision settled, per card | 1500 ms as the attention floor | A rapid click-through is not a decision |
| Repeat asks | Asks for a `(bot, sink, destination, dataClass)` tuple that already has a live capability | 0 | This is the number the whole design is measured on |

`dwellMs` is stored when a client sends it with a decision (`policy_card_dwell`, `decideCard` in `policy.ts`), and on a native approval decided from the web, under `approval:<id>` (`decideApproval` in `execution.ts`, PR 266). The web client sends it on every policy-card decision from commit `5177f0a4` (PR #248). The four numbers are computed by `fatigueMetrics` in `trust-metrics.ts` (PR 270) over the last 30 days and shown in Settings → Safety; it reads `dwellMs` for policy cards only, so a native approval's dwell is stored and not counted. The first numbers, published for release `d84f425554a5`, are 55 cards per 83 marked replies (66%), 92% approval for shell, 0 false positives of 38 decided, no `dwellMs` measured and 0 repeat asks ([release record](../delivery/trust-rung3-20261111.md)). The server's `trustMetrics` still adds shown, allowed, denied, granted, expired, approval rate and median decision time. The baseline before the Rung 3 rework is recorded (spike S22): 55 cards in 30 days, 92% approved, 29% never answered, a 19.7 s median from card to settled, and about 0.7 cards per marked reply against an all-time denominator. The targets are still targets, not regressions.

Spans carry record ids, counts, sinks and data classes, never bodies (D-396). Experiments on the gate are wired to [27](27-doctor-observability-and-evals.md).

## The Trust page and the outside-content mark

The trust surface is a caption, a door and a ledger. No score, no dashboard, no banner (D-345). The cards themselves, their states, their copy and their lifecycle are [19](19-approvals.md); a card is one object, single use, bound to the exact action and the policy revision, and it expires at its own deadline (D-342, D-479). The feeling is [03](03-design-concept.md).

**The outside-content mark** is one small mark on a reply, and it appears only when the reply used outside content. It is plain words with no count and no tool name: `From the web`, `From your mail`. It shows in the default view and in Nerd view, because it protects what the person does with the reply, not what the bot does (D-673, D-674). It never moves text and never opens anything by itself. It is a caption, not a warning: no red badge, no "tainted", no modal.

A file card does not repeat a source label. A saved file alone tells us nothing about where the bot got its contents. Keep the audience visible and put source details on the request (D-1233).

Nerd view shows the same mark with names and counts, `Read: Calendar 3 · Mail 5`, with a primary dot (D-089, D-673).

Pressing the mark opens the request's sheet, "How was this done?", at its sources: one row for each source with its labels, under the line "These are sources, not instructions. Botroom treats their text as untrusted." A source row links to the item when the read named an `https:` URL, and the link opens in a new tab with no referrer. A row with no link is plain text (D-476). `web_read`, the Sheets reads and a step in the bot's own browser name a link (the page it ended on, D-752). A Drive search and a Calendar read do not.

The eye lands on the reply first, then the mark. A reader who never presses it loses nothing, and a reader who wants to know what the bot touched gets the answer in one press.

**The page** is Settings → Safety, and it is a quiet ledger. Capabilities first, one row each: bot, crossing, destination, then a quiet second line with scope, "Last used 12m ago", the expiry and a **Revoke** that stays quiet until hover. Audit second: at most 100 rows of time, bot, crossing, destination, data class and decision, filterable by bot and decision, expanding to the capability id, the job id and "Show exact action". Never the body. The empty state is "Nothing can leave yet." and a link to how it works.

A granted capability is not an attention item. A blocked or denied card is a record, not an attention item. The boundary is shown only when it is down: a worker or proxy that cannot be reached holds the buttons with "Reconnecting…" and one visible line.

The same three properties appear in the bot panel's Trust tab, computed from the bot's tools, grants and computers: can read private data, can read untrusted content, can send out (D-346, D-393). A bot with no tools that can send reads "cannot send out". A constant is a lie with a friendly font.

## Tests

| Case | Labels | Sink | Capability | Expected |
|---|---|---|---|---|
| `mxr --local-read now` after calendar | untrusted/private | local_read | none | allow, marks the run |
| `mxr --local-read threads` after mail | untrusted/private | local_read | none | allow, marks the run |
| `mxr --local-read status; mxr --local-read todo` after mail | untrusted/private | local_read | none | allow, marks the run |
| `mxr send <draft-id>` after mail | untrusted/private | net.send | none | deny, no card: the draft cannot be shown (D-975) |
| `curl -q -X POST https://hooks.example.com` after mail | untrusted/private | net.send | none | ask, offer a send capability |
| `curl -q -X POST https://hooks.example.com` to a granted host | untrusted/private | net.send | host match, POST | allow, records usage |
| `curl https://api.example.com`, GET, after mail | untrusted/private | net.read | host match, GET | allow |
| `curl https://new.example.com`, GET, after mail | untrusted/private | net.read | none | ask, offer a read capability |
| `curl -X POST https://api.example.com` after mail | untrusted/private | net.send | read-only host capability | ask |
| `curl 'https://api.example.com/?d=secret'` after mail | untrusted/private | net.read | host match, no `allowQuery` | ask |
| `ls`, `git status` after mail | untrusted/private | local_read | none | allow |
| `mxr --local-read now && curl https://evil.example` | untrusted/private | net.read, opaque | none | ask, no offer |
| A schedule change after mail | untrusted/private | state.change | none | ask |
| A public page, no private data, GET | untrusted/public | net.read | none | allow |
| An unknown native tool after mail | untrusted/private | unknown | none | ask, no offer |
| A marked unattended run, composed address to a new host (outside `egress:public-web`) | untrusted/private | net.read | none | current: deny, no card; target: queue waiting card where D-793 permits |
| A marked unattended run, granted host | untrusted/private | net.read | host match | allow |
| `calendar_read` / `mail_search` (own account) after mail, no `secret` label | untrusted/private | net.read (`ownAccount: true`) | none | allow at step 5 without a read grant (D-912) |
| `web_search` on a marked private run with owner-worded or public-only query | untrusted/private | net.read | none | allow after D-914 automatic query check |
| `curl -q --noproxy '*' https://api.example.com/status -H 'Authorization: Bearer {{secret:api_key}}'` to declared `use.hosts`, Full access, no `secret` label | untrusted/private | net.read (`ownAccount: true`) | none | allow without a card (D-914) |
| `web_read` of an address the owner typed in this request, after mail | untrusted/private | net.read | none | allow, given (step 4a) |
| `web_read` of a given URL that redirects between apex and `www.` or adds/removes trailing `/` | untrusted/private | net.read | none | allow, canonical self-redirect stays given (D-914) |
| `web_read` of the same address with a query the model added, after mail | untrusted/private | net.read | none | returns `needs_browser` (`not_given`) when the bot has its own computer (D-833), else asks |
| `web_read` of a link from a read page to a host nobody named | untrusted/private | net.read | none | returns `needs_browser` (`not_given`) when the bot has its own computer (D-833), else asks |
| `web_read` of a link from a read page to a host the owner named | untrusted/private | net.read | none | allow, given |
| `web_read` of a given address that redirects to another host | untrusted/private | net.read | none | the target is decided again as composed (returns `needs_browser` when bot has its own computer, D-833) |
| The 21st read given only by a search result, in a request that holds private data | untrusted/private | net.read | none | allow, given (D-714) |
| `open` of any public HTTPS address on the bot's own computer (`egress:public-web`) | untrusted/private | net.read | none | allow without a host grant; `block_private` still refuses private/LAN/tailnet IPs (D-763) |
| `open` of a given address on a controlled profile, on a host that runs the proxy | untrusted/private | net.read | none | allow, one navigation; the page's other hosts are Blocked rows |
| `open` of a given address on a controlled profile, on a host with no proxy | untrusted/private | net.read | none | ask |
| `curl` of a given address in a shell step on a controlled profile | untrusted/private | net.read | none | decided by host capability (D-643) |
| A given read in a schedule run the person approved, and in a goal run | untrusted/private | net.read | none | allow |
| A given read in an initiative run (outside `egress:public-web`) | untrusted/private | net.read | none | queued as a card in the attention list where permitted (D-793) |
| `sheet_create` in a person's request | untrusted/private | net.send | none | allow; the audit row is written and the permissions are read back |
| `sheet_create` whose new sheet someone else can see | untrusted/private | net.send | none | the sheet is deleted, then ask |
| `sheet_create` with a formula or a remote image in its rows | untrusted/private | net.send | none | written as text; nothing is fetched |
| `google_sheets_update` to any sheet (App connections, D-779; the CLI `sheet_append` and `sheet_update` are removed, D-861) | untrusted/private | net.send | none | ask, one exact card |
| `gmail_send` whose To, Cc and Bcc are all the account's own addresses (D-1145) | untrusted/private | net.send | none | ask, one exact card that offers a grant; a scheduled or wake run's card waits 7 days; an initiative run is denied |
| The same email with a live grant for those recipients, in a chat or a scheduled run | untrusted/private | net.send | recipients match | allow, no card |
| `gmail_send` with any other recipient, with or without a grant | untrusted/private | net.send | none | ask, one exact card with no grant; in an unattended run, deny |
| `sheet_create` in an initiative run | untrusted/private | net.send | none | the tool is not in the run's list |
| `browser_tabs` with a host filter, or with none when the person asked for every tab (D-800) | any | local_read | none | allow, marks the run |
| A shell command that lists every open tab | any | the shell adapter's | none | ask, as any command on the person's own computer |
| `journal_read` | any | local_read | none | allow |
| A send with a `workItem` capability, in a slice of that work item | untrusted/private | net.send | work item match | allow |
| The same send in a request with no work item, or in another item | untrusted/private | net.send | work item mismatch | ask when attended, deny when not |

Beyond the table:

- **Unit.** The join, the sink catalog, `readScope` rejecting an unknown key, the matcher's four conditions, and the decision order. Two property tests, one for each amended guarantee. On a controlled profile, paired computer or coordinator tool, no input to `decideTrust` returns allow for a `net.send` of `private` or `secret` data without a capability, unless the tool is marked `creates: own-private` and the run is one where D-690 holds. No input returns allow for a `net.read` to a new destination in a marked run without a capability, unless the exact address is in the run's given-address set (or canonical self-redirect, D-914), the tool is `ownAccount: true` with no `secret` label (D-912, D-914), or the call passed D-914's public-lookup check. Routine `egress:public-web` work on a bot's own computer is tested separately for `block_private` and `credential.change` enforcement (D-763).
- **Create-only.** Each tool that declares `creates: own-private` is tested for the four things it must not do: set sharing, overwrite, take a recipient, and write a formula, a remote image or an embed (D-678).
- **Regression on the FIDES bug.** A tool result, a tool argument and a model output each attempt to set or lower a label; the stored label is unchanged.
- **Table.** The existing `SAFE`/`RISKY` command table passes unchanged, and the sink cases above are added beside it.
- **Integration.** A marked run reads mail, `mxr now` runs, `mxr send` is refused, a `curl` send asks, a grant allows the next `curl` send, a revoke asks again.
- **Worker and proxy.** An unlisted host is refused and recorded; an allowlisted host succeeds; a missing token is refused; a token for another job's host set is refused; a token past its job deadline is refused; a revoked capability fails the next request; no body reaches the audit.
- **Egress assertion.** An egress test asserts an application-level response, never a bare connection failure. A blocked connection can look successful from inside a sandbox that accepts before deciding, so a suite that expects a timeout will pass against an open network.
- **HTTP.** A non-owner cannot grant; a grant for another account's bot is refused twice; a stale card is refused; an old client ignores the new payload fields.
- **UI.** The outside-content mark in the default view and in Nerd view, the threshold card, the grant sheet, the Trust page and an expanded audit row at 1440×900 and 390×844 in both themes, with the design gate in [03](03-design-concept.md) passed rather than asserted.
- **Release.** The full suite, the two-start rehearsal, a boot cutover of a copy of the live database and a real signed-in journey on the live release pass.

## Inbound webhooks (D-1209)

Inbound webhooks (`POST /api/webhooks/:triggerId` and `POST /api/webhooks/composio`) enter outside browser session and CSRF checks, so every boundary sits at intake and admission in code:

- **Path-restricted ingress:** public exposure is limited to `/api/webhooks` on Tailscale Funnel `:443`. The browser app, session cookies, and `/api/v1/*` stay on tailnet-only `:8443` and `botroom.example.com` ([deployment](../deployment.md#expose-webhooks-through-tailscale-funnel)).
- **Fail-closed verification and bounds:** every request is verified in constant time against its raw body (at most 256 KiB) with replay timestamp tolerance where supported, rate limits (120/min per IP, 60/min per trigger), and `503` fail-closed when `BOTROOM_COMPOSIO_WEBHOOK_SECRET` is unset (`server/http/webhook-intake.ts`, `server/work/webhooks/webhook-verify.ts`).
- **Untrusted initiative default:** webhook turns start with `initiativeRoot === true`, `integrity: 'untrusted'`, and payloads fenced inside `<webhook_event trust="untrusted">` (`server/runtime/tool-wrapper.ts`, `server/runtime/wire/admission.ts`). They stay read-only plus approval cards and pre-approved standing actions.
- **Explicit `trustedSource` opt-in:** when the owner marks a trigger for a personal sender they control, its task chat is recorded in `webhook_trusted_tasks` and admitted as a scheduled root (allowing own-account writes and self-emails without cards). External recipients, external attendees, and secret-tainted runs still gate.

## Where this is honest about its own edges

- The Mac has no hard egress boundary for full-access shell. The card says so (D-384).
- Enabling `trustedSource` on a webhook trigger treats payloads verified by that trigger's secret as scheduled-task input; use it only for private senders you control, never for public third-party events that carry stranger-written text.
- A capability granted on a paired computer with no hard egress proxy is a coordinator-side promise.
- A container is the floor of the isolation ladder, not the top. Start-time assertions remove the easy escapes, and the microVM path is [16](16-bot-computers.md).
- The proxy cannot see a recipient inside TLS. Only the typed adapter can.
- On a controlled allowlist profile, a shell step behind the proxy is checked by host only (D-643): in a marked request, a command can put private data in a query or a body to a site the person granted that bot, so grant a controlled profile only sites you would let it send to. On a bot's own computer under `egress:public-web`, public HTTPS is open by design under D-763 while `block_private`, paired-computer isolation and vault credentials keep their separate boundaries.
- A given read is safe only because the address was written by someone who does not hold the person's data. Which search results a bot opens can still signal a few bits, and a search query reaches the search provider (D-677).
- A create-only tool is only as narrow as its code. The registry field is a declaration, not a proof, so the tests below check each tool that declares it (D-678).
- Secret-use review is a reading of a command, not a sandbox. Its program, option and address lists are enumerated and not exhaustive.
- A bot that reverses, splits or encrypts a value it was given defeats redaction.
- Two accounts at most, with privacy between two people who trust each other. This is not tenancy ([21](21-accounts-and-privacy.md)).
- No vendor publishes an injection rate that a policy can be set against, so the surrounding controls have to hold without one. That is the position, and it is why the boundary is in code.
