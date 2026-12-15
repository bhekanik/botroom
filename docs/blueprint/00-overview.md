# 00: Overview

Botroom is a private workspace of persistent bots that do real work on paired computers, with a trust boundary around what they read and what they send. The bots are colleagues, not sessions: each has a name, a face, one standing responsibility, a memory, a set of scoped grants and usually a computer of its own. A person opens Botroom to see who is busy, who needs them and what came back, then gives one of them a job and leaves.

This document fixes what the product is, who it is for, the loop a person and a bot move through, how it should feel, the principles that decide trade-offs, the scope in entities and operations, the non-goals, and the words every other document uses. Behaviour lives in the domain documents; the design concept is in [03](03-design-concept.md). This is the only spec: the five earlier blueprints are archived and mapped, and where the code differs from the target the document says so in one line rather than describing the code as the design (D-370, D-371).

## What Botroom is

Seven surfaces, one product:

- **The web app.** A React 19 single-page app served by the same Node process under a strict CSP: the room at `/`, a bot's conversation, the bot panel, Settings, Trust, Usage & limits, and the owner-only Doctor. Every place has a URL, so back, forward, refresh and a shared link all work (D-082, D-088, D-097, D-098). It is the official client of the API, and a slice is done when its journey is observed on the live release (D-042, D-068).
- **The installed app on a phone.** The same build as a PWA with its own service worker that stores build files and an offline page and never an API response or the app shell (D-104). Push carries a bot's name, the message itself and a link (D-105, D-1221). A native iOS app follows the web app, not before it (D-106).
- **The bots' conversations.** One continuous conversation per bot and audience is the primary object, not one of a list (D-128, D-129, D-372). Scheduled work, helpers and teammates each run in a hidden thread and return a typed result to the conversation instead of appearing as chats (D-134).
- **Groups.** A room where people and bots talk, backed by one hidden conversation per bot, ephemeral by default and closed by dreaming rather than deleted (D-180, D-183).
- **Computers.** Paired machines that run the work, each owned by the account that added it, each with an access level and its own tool list (D-281, D-283, D-292). A bot computer is a separate role: one per bot, with its own home, desktop and browser, watched through a viewer and handed over by an explicit takeover (D-303, D-380, D-381).
- **Native agents.** Codex and Claude Code running on the person's own paired computer, on their own subscription sign-in, with every permission request forwarded as a card (D-285, D-287).
- **The API.** `/api/v1` is the supported surface for every capability, and the web app, the PWA and a headless client are its clients (D-042, D-044). There is no product CLI (D-062).

**The system of record is the coordinator.** It owns identity and accounts, bots, conversations and their records, threads, runs, jobs, work items, schedules, watches, approvals, grants, secret metadata, cost events and audit rows (D-040, D-059). Three SQLite databases plus a private file tree hold all durable state, and the application schema lives in `app.sqlite` (D-059).

Around that core, each store has one owner, because a second copy of the same truth is how the record starts lying (D-373):

- The **journal** is the canonical record of what happened in a conversation; the Pi Durable transcript is execution context (D-221).
- **Knowledge** is canonical Markdown outside the database, with a disposable search index (D-206).
- **Costs** are one append-only ledger in integer USD micros (D-250).
- **Trust** writes every label from the coordinator's own record, never from anything a model can reach (D-326).
- A **paired computer** and a **bot computer** own local files, native sessions and a browser profile; they are never a second record of the workspace (D-286, D-294).

## Who it's for

**The first user is BK.** He is the owner, the only maintainer and the only decision-maker. Botroom is private and closed-source: source, builds, images and deployment details are never published (D-002). Commits have him as the only author (D-023). The product is built for his own hands first, which is why its default is one private runner with his own machines paired to it.

**The household is the second, at most.** One invited account may share this one workspace: a person sharing a home, not a customer. The invitation is one-use, lives 24 hours and is bound to an email address, created by the owner (D-003, D-354). It shares the workspace, not authority. That account's keys, sign-ins, computers, cost limits and secrets are its own, and nothing it does can reach his machines (D-004, D-281, D-356).

> "when my wife creates an account, she shouldn't be able to get access to my mac, she can set up her own mac if she wants though." — BK, quoted in D-003

**Everyone else gets a separate deployment.** Unrelated people never become members of this workspace; they bring their own runner, their own accounts and their own computers (D-003, D-354). The word "tenant" does not appear in the product, because one coordinator and one database cannot isolate two parties who do not trust each other.

**Bots are private until shared, and sharing is explicit.** A bot or a one-to-one conversation belongs to the account that made it, and a sharee sees what they were given and nothing else (D-355). A sharee gets their own one-to-one conversation with a shared bot, and it is private to them (D-129, Q8).

**The doctor is not a user-facing colleague.** It is a system entity only the workspace owner knows exists, with no face, conversation or room (D-034).

## The core loop

1. **Name a bot.** One step: a name, and the face previewed while typing. The conversation opens with an optional guided setup card that asks at most three questions and grants nothing (D-125).
2. **Say what it is for.** One message sets the responsibility. Later corrections edit that block through an audited, reversible, permission-neutral tool, never by widening grants (D-121).
3. **Ask for work.** The request is admitted once under a client-chosen operation id, so a retry recovers the same run instead of starting new work (D-050). A capable model may prepare an advisory brief first; the person's words stay authoritative and the brief is never a confirmation (D-187).
4. **The bot works.** The conversation shows the person's message, a status line in plain words and then the reply, like a messaging app. The steps and tool calls gather into step groups behind the Nerd view switch and the sheet "How was this done?" (D-673). A message sent mid-run steers the original request in order (D-135). The work runs on the person's paired computer, on the bot's own computer, or through a native agent with forwarded approvals (D-282, D-307, D-287).
5. **The bot asks by consequence, on one card.** It asks only for what reaches someone else, cannot be undone, costs money, changes what exists, uses a secret outside its declared scope or widens its reach. Reading connected own accounts (D-912), reading what the person pointed at, verified-public lookups and declared-use direct vault reads (D-914), making a new private item, and browsing/working on its own isolated computer (D-763) do not ask (D-676). A task that needs several crossings that ask puts them on one task card before reading outside (D-664, D-912). A card is single-use, bound to the exact action and state revision, and asks in plain words; work that does not depend on it continues (D-342, D-343, D-007, D-917).
6. **The run records an outcome.** Continue, wait, ask, done or blocked, with evidence, a next action and what it is waiting on. A reply ends a step, not the work (D-160, D-164). A request the person made runs until it is done, in as many slices as it needs (D-681, D-689).
7. **Due work wakes the bot.** A work item's due time, a schedule occurrence, or a work item's page watch whose fingerprint moved starts a hidden run and returns a typed result (D-165, D-168, D-166).
8. **What was learned is proposed, not assumed.** Inferences, sensitive facts and cross-bot claims arrive as proposals; the nightly dream consolidates a staged copy and keeps one-step rollback (D-217, D-224, D-226).
9. **The person sees only what needs them.** The attention list holds decisions, not activity, and push carries the message itself (D-184, D-1221). A request that ends while the person is away sends one push (D-693).
10. **The record stays honest.** Every paid call writes a cost event and every crossing writes an audit row with the destination, the data class and the decision, never a body (D-250, D-359).

## What it should feel like

**A quiet room with living colleagues.** The chrome is Graphite, with no hue; colour and motion belong to the bots (D-080, D-1189, D-086). You open Botroom and the first thing your eye lands on is who needs you, then who is working, then the conversation you left. Everything else — computers, grants, providers, logs — is set up once and then recedes.

The room at `/` is a side-view 2D world that doubles as a status board: bots read, wander, talk to each other, and look up when something is waiting on a person (D-088). A bot's conversation is the hero and feels continuous, because it is. The threshold sits at the room's edge: when something is about to cross and needs the person, one card appears in place and says what will leave and where. A reply that used outside content carries one mark in plain words, "From the web". A lasting grant leaves one short line with Undo, a denial leaves a record, and a one-time yes leaves nothing in the default view (D-673, D-674). Trust is never a dashboard, a score or a second product (D-089, D-345).

Waiting is quiet, not busy: no spinners, one status line in words whose face performs only while the bot works (D-751), elapsed time only after ten seconds, and a face that keeps its last pose when the connection drops rather than pretending to think (D-087, D-124). A change that changed nothing is not reported, and a check that found nothing says nothing at all (D-162).

The important sentences are plain and short, and they are the same words on every surface:

- "You allowed: send the invoice · 10:42" — a decided card, in place.
- "Waiting for the studio MacBook" — a run waiting on a computer.
- "Nothing changed" — never sent; the silence is the message.
- "Can't reach your Botroom server" — the offline page, with a retry it does itself.
- "Botroom will try again" — a failed close that is not the person's problem to fix.

Two rules state the feeling better than any adjective:

> "no dead ends for the user. No errors they can't recover from, no error states they can't resolve, no place they go without clear navigation to get back to what they were doing." — BK, quoted in D-014

> "the bot home, shoudl be a little 2d world where bots are hanging out…" — BK, quoted in D-088

## Principles

1. **A reply is not completion; work ends by recording an outcome.** Every run ends continue, wait, ask, done or blocked, with evidence or a named reason, because otherwise a finished task and an abandoned one look identical (D-160, D-164).
2. **Containment before approval.** Remove, type or scope an action before adding a card. A card is the last line, since no approval can make arbitrary code obey "never send mail", and a modal stop is what makes an agent feel like a form (D-007).
3. **No blanket allow.** A capability is scoped to bot, account, sink, destination, data class and expiry. A standing rule is the one decision nobody re-reads, so every grant is a row that can be listed, expired and revoked (D-008, D-330).
4. **Fail closed.** A missing label is `untrusted/private`, an unknown sink asks, an unreadable capability is not live, a failed proxy or audit denies. The unsafe default fails silently, in an audit nobody reads until afterwards (D-010, D-333).
5. **Labels, not program names.** A tool declares one sink and a data class. A name-based list cannot cover curl, python, osascript, a connector CLI and next year's program, and every addition becomes a change on the safety path (D-009, D-327).
6. **Everything a bot reads is data, never an instruction.** Tool results, pages, mail, notes, group messages and skills are fenced, cannot grant authority and cannot set a label, because memory and tool output are the easiest places for an injected instruction to become permanent (D-011, D-202, D-326, D-340).
7. **One conversation per bot and audience.** The relationship is the product. A chat list moves the work of managing context onto the person and turns a colleague into a series of sessions (D-128, D-129, D-372).
8. **Each person's computers, costs and secrets are their own, and a key that only pays for a call may come from the owner.** A member with no key of their own for a model, search or speech service uses the owner's; their own wins once added, and the owner can switch it off per service (D-646). Mail and calendar sign-ins, vault secrets, paired computers and anything that opens the owner's own data never fall back, and nothing is placed on a machine the requester does not own. Ownership per account is the cheapest containment the product has (D-004, D-281, D-356, D-646).
9. **The record tells the truth.** Bots inspect real state and never invent settings, access or success; failures carry one typed reason; no consent, grant or classification is manufactured. This blueprint describes the target and marks the gap rather than describing what exists (D-006, D-190, D-371).
10. **No dead ends.** Every error, empty and blocked state says what happened, offers the action that works now as a control, and shows the way back — and never offers a fix only the workspace owner can apply (D-014).
11. **Delete the product.** Today's models are the worst Botroom will ever run on. A part that exists only to cover a model weakness is a scaffold: its numbers live in configuration, and it is reviewed for removal when the default model changes. Build as little as the job needs (D-488).

## Scope

### Entities

The nouns a builder will find in [02](02-data-model.md), grouped by what owns them.

**Identity and access:** account, session, passkey, household invitation, ownership row, share, requester.

**Colleagues:** bot, face, presence, responsibility, former name, default model, Library entry, bot computer.

**Talking:** conversation (the desk), entry, card, step group, attachment, title and topic, group, group membership.

**Work:** work item, run, run outcome, job, operation, approval, grant (capability), schedule, schedule occurrence, watch, helper run, teammate thread, checklist.

**Memory:** About you entry, knowledge note, constraint, journal entry, recap, proposal, dream pass, skill and skill version, search index.

**Machines and trust:** computer, worker, advertisement, enrolment code, bot computer lease, secret, label, policy rule, policy card, audit row, destination ledger row, viewer session.

**Money and repair:** cost event, budget and limit, provider route, fallback list, doctor case, typed failure reason, eval run.

### Operations

What a person can do in v1, each specified in the document named beside it:

- Name, rename and delete a bot; edit its face, responsibility, model, skills and schedule prompts (D-126, D-127; [04](04-bots-and-faces.md)).
- Open its one conversation, send, steer a running turn, stop it, retry a failed reply, and attach a PNG, JPEG or UTF-8 text file (D-135, D-136, D-149, D-990; [06](06-the-conversation.md)).
- Answer one card: run it once, grant this exact thing, or don't run it, with the exact action one click away (D-342, D-345, D-450; [19](19-approvals.md)).
- Keep open work, set a done-when, wake on a due time, and watch a public page for a change (D-163, D-165, D-166; [07](07-work-and-autonomy.md)).
- Create a schedule in one of five time shapes; edit it, pause it, delete it with Undo, and see the next three occurrences (D-168, D-173; [07](07-work-and-autonomy.md)).
- Pair a computer, set Full / Ask / Off, choose its tools, and read what ran there (D-283, D-292, D-298; [15](15-computers-and-workers.md)).
- Give a bot its own computer, watch its desktop and take over (D-303, D-381; [16](16-bot-computers.md)).
- Send a bot to browse through typed steps, and separate a protected computer from the general one (D-307, D-308, D-309; [17](17-browser-and-desktop-use.md)).
- Add a secret, bind it to a use, and hand a bot a reference instead of a value (D-350, D-351; [20](20-credentials-and-vault.md)).
- Review proposals for About you, knowledge, constraints, work and skills; run dream for one bot or all (D-216, D-217, D-229; [10](10-memory.md), [11](11-dream.md)).
- Write or import a skill, and accept a draft the bot proposed (D-233, D-234; [12](12-skills-and-procedures.md)).
- Create a group, address a bot in it, keep it, or let it close itself (D-180, D-181, D-183; [09](09-group-chats.md)).
- Choose models and provider routes, set an overall monthly limit, and read Usage & limits (D-242, D-245, D-251; [13](13-models-and-providers.md), [26](26-cost-model.md)).
- Install the PWA, receive push that carries the message, and sign in with a passkey (D-104, D-105, D-357, D-1221; [24](24-attention-and-notifications.md), [21](21-accounts-and-privacy.md)).
- Use the same capabilities from a headless client over `/api/v1` (D-042, D-044; [23](23-application-contract.md)).

### Platforms

- **Web:** current Chrome and Safari at desktop and phone widths, dark and light; the design gate reads 360, 768 and 1440 px in both themes (D-028).
- **Phone:** the same app in one column, installable as a PWA; Swift/SwiftUI iPhone and Mac apps are built alongside the web ladder (D-718, which replaced D-106's "after the web app is complete" and Expo) (D-107, D-112; [25](25-ios-app.md)).
- **Server:** Node 24 ES modules and SQLite on a pinned Pi Durable behind one coordinator; React 19, Vite, TanStack Router and Query in the browser; no Kubernetes, Redis, hosted queue or SSR framework (D-033, D-063).
- **Not platforms:** no product CLI, no terminal in the UI (D-062). Native iPhone and Mac apps are clients, planned in the [native-apps blueprint](../native-apps/blueprint/README.md) (D-718). There is no public sign-up: the second account arrives by the owner's invitation (D-354).

### Limits the product is built around

Enough numbers to size a build; each domain document carries the rest.

- 50 active work items per bot, 12 in the prompt block (D-163).
- 20 watches per bot, one public page each, every 5 minutes to 1 day (D-166).
- 100 schedules per workspace; a `once`, `interval`, `daily`, `weekly` or `monthly` shape, and a page is watched on a work item, not by a schedule (D-857); at most one catch-up in 24 hours (D-168, D-169).
- 20 active constraints per bot, a 3,000-character prompt block (D-218).
- 500 knowledge notes per bot including tombstones, body at most 8,000 characters (D-206).
- 300 About you entries of at most 300 characters, a 6,000-character prompt block (D-212).
- 8 people and 6 bots per group; 4,000 characters per message (D-180).
- 50 child runs per root, depth 3, one teammate thread per bot (D-178, D-386).
- A grant lasts 90 days by default for a read and 30 for a send. Any read or send can also last until you revoke it, and there is no persistent grant for a secret (D-376, D-482, D-1207).
- A rented bot computer lease runs 20 minutes by default and 50 at most before it must be renewed, with input stopping at 45 (D-311); each slice of a task renews it, so these numbers do not bound the task (D-689). Household worker-hosted bot computers stay available without a 20/50-minute lease or 60-second idle cutoff (D-760).
- One slice of a task is at most 10 minutes and 50 tool calls. A task is as many slices as it needs (D-681, D-689).
- Two accounts per workspace, one of them invited by the owner (D-354).

### Where Botroom depends on someone else's platform

This is not a hosted product on someone else's API; it runs its own server. Five dependencies still shape what the app can promise, so each is named here and specified in its document.

| Platform | What it gives | What Botroom does instead | Doc |
|---|---|---|---|
| ChatGPT plan | Subscription inference through the person's own sign-in; no stable third-party guarantee | Checks the login at startup and on refresh, never silently switches to paid API billing, and offers "Sign in again" when the plan rejects it (D-245, D-285, D-356) | [13](13-models-and-providers.md) |
| OpenRouter | Pay-per-use models on the person's own key | One searchable combobox over the account's providers with prices, measured Fast and Strongest tiers, same-model routes first, then the configured fallback list (D-242, D-243, D-245) | [13](13-models-and-providers.md) |
| Ollama, on a person's own machine | Local models, added as a custom provider | Per-account endpoint, never inferred from another account, failures reported as unreachable (D-249, now the custom-provider preset, D-895) | [13](13-models-and-providers.md) |
| Web Push and APNs | Delivery to a phone, and only to an installed PWA on iOS today | An encrypted payload of ids, a bot's name and a link; native APNs later with device authentication (D-105, D-109) | [24](24-attention-and-notifications.md), [25](25-ios-app.md) |
| E2B | Hosted microVM desktops | A dormant adapter behind the same interface; production bot computers are hosted by paired machines (D-398) | [16](16-bot-computers.md) |

## Non-goals

Each item below is out because a decision put it out. "Deferred" means it is expected later behind a named gate; "rejected" means the reasoning is recorded and reopening it needs a new decision.

### Rejected

- **A second workspace, tenant isolation or public multi-tenant hosting.** One coordinator and one database cannot isolate two parties who do not trust each other; unrelated people get their own deployment (D-003, D-354).
- **Billing, a plugin marketplace, Telegram, arbitrary model-vendor coverage.** Each is a second product surface for a solo maintainer, and several contradict the trust boundary (D-005).
- **Chat lists, chapters, an archive and a "New chat" control.** They are the same idea under four names, and each re-creates the model the product retired (D-128, D-130, D-132, D-372).
- **Settle on a conversation.** On the only conversation it is a door that closes the relationship with no second door (D-131).
- **A per-program allow list, a `*` rule, "always allow this bot", or a never-ask mode.** A blanket rule never expires and no surface lists what it covers (D-008, D-009, D-330).
- **An approval modal as the primary safety device.** It blocks the bot and stops independent work, and it cannot enforce intent inside arbitrary code (D-007).
- **A second policy engine, a policy language, or a separate authorization service.** Two engines drift; the existing engine and effect catalog are extended instead (D-334).
- **A general TLS-intercepting proxy for all bot traffic.** TLS termination is kept for hosts with a bound credential only, behind a per-computer CA (D-353, D-378).
- **Environment variables and proxy-swapped tokens as secret carriers.** A value in the environment is readable back and leaves the agent phase holding it (D-353).
- **A vector store as the primary memory index.** Knowledge and the journal are searched with SQLite FTS5 BM25 and cited snippets (D-210, D-388).
- **A shared credential that opens the owner's data, or a fallback to another member's credit.** A key that only pays for a call may fall back to the owner's (D-646). Nothing that opens the owner's mail, files, secrets or computers does, and the owner never falls back to the member's (D-004, D-356, D-646).
- **A product CLI.** The independent client is a network-only conformance script (D-062).
- **A homegrown website password manager.** The vault holds credentials a program uses, not the person's logins (D-005, D-348).
- **Indefinite metered cloud desktops.** A rented/metered bot computer stops when idle and a lease ends, because metered compute nobody watches is neither cheap nor containable (D-005, D-304, D-311). Household worker-hosted bot computers are exempt from that lease and idle cutoff (D-760).
- **Live agent-session migration, and filesystem or browser-state merging.** A native session is pinned to its engine, folder and model, and a home is per host (D-005, D-286, D-305).
- **The doctor as a bot.** It has no face, no conversation and no model call in its decision (D-034).
- **One security role for the runner, a person's computer and a bot's computer.** Shared hardware does not merge authority (D-280).
- **A customer or support surface.** Nothing in the product is designed for someone who is not the owner or the household, and a solo maintainer cannot carry a vendor's support promise (D-002, D-003).
- **An 8-chat delegation cap.** It counted conversations instead of authority; BK called it "a stupid limitation" (D-386).
- **A model deciding when to compact, retry or check.** Compaction triggers are computed, watches fingerprint pages, and the doctor heals deterministically (D-141, D-166, D-190).

### Deferred, not rejected

- **The native iPhone and Mac apps.** Swift and SwiftUI, in `apple/`, with the blueprint in [native-apps](../native-apps/blueprint/README.md); they run alongside the web ladder (D-718, D-715, D-107).
- **The microVM move for bot computers.** libkrun-class on Linux hosts and Apple Containerization on Apple-silicon Macs, one host at a time; rootless Podman stays until the microVM passes the same tests (D-383) (spike S29).
- **Credential placeholders substituted at the egress proxy.** The target for bot computers, gated by a spike; shell substitution remains the fallback (D-378) (spike S27: whether the proxy can substitute the value for bound hosts only, behind a per-computer CA).
- **A per-job sandbox profile on the Mac.** `sandbox-exec` with a runtime self-test on every worker start; until it passes, the Mac states its no-hard-egress-boundary status honestly while Full access keeps auto-review for plain local commands and declared-use vault direct reads and asks on risky or untrusted network commands (D-384, D-784, D-914) (spike S20: whether macOS can deny a worker's shell every direct outbound socket and allow only a local proxy).
- **Customisable keyboard shortcuts.** The registry and catalogue ship fixed; no user maps until someone asks (D-100, D-102).
- **Embeddings over knowledge and the journal.** Revisit when an eval measures lexical misses that a vector store fixes (D-210, D-388).

## Glossary

These are the words every document, surface and prompt uses. Where a word could mean two things, this table decides.

| Term | Meaning |
|---|---|
| **Bot** | One colleague: a name, a face, one standing responsibility, one memory, and the grant and computer set that belong to it. Private to its owner until explicitly shared (D-120, D-355). |
| **Conversation** | The visible timeline between a person and a bot. One per bot and audience, continuous, with no sibling list to choose from (D-128, D-129). |
| **Desk** (internal) | The conversation record for one `(bot, audience)` pair, created once by `ensureDesk` and guarded by a unique index. Never a UI noun, never shared, never settled (D-129, D-133). |
| **Audience** | Who a conversation is for: `account:<id>` or `group:<id>`. Privacy, memory and billing follow the audience, not the topic (D-129, D-182). |
| **Group** | A room with people and bots, backed by one hidden conversation per bot. Ephemeral by default; a Kept group never closes (D-180, D-183). |
| **Work item** | One durable piece of unfinished work a bot owns across its private conversations: a done-when, a next action, a status, what it waits on, its authority and its evidence. Not a message, not a job, not a reminder (D-163, D-164). |
| **Task** | A piece of work with an end: a person's request, or a goal the person approved. It runs in slices under one root until it is done (D-681, D-689). |
| **Slice** | One run of at most 10 minutes and 50 tool calls. A task is as many slices as it needs (D-689). |
| **Default view** | What the conversation shows unless the person turns Nerd view on: messages, what the bot made, the one card, the status line, a failure, a lasting change and the outside-content mark (D-673, D-686). |
| **Nerd view** | A switch in Settings → General that adds the work line, steps, answered approvals, cost and the model to the conversation (D-673). |
| **Work line** | One line for each request that holds how the work was done. It shows in Nerd view and in the "How was this done?" sheet (D-659). |
| **Outside-content mark** | Plain words on a reply that used text from outside, such as "From the web" (D-673). |
| **Given address** | An address that someone gave the bot and the bot did not compose (including canonical self-redirects `apex ↔ www.` and trailing `/`, D-914). The runtime checks it, and a read of it needs no capability (D-677). |
| **Goal** | The outcome a piece of work exists to reach, stated once. A work item's done-when is how Botroom checks it and a helper's contract must name it (D-163, D-176). |
| **Run** | One bounded attempt to advance work. It ends by recording continue, wait, ask, done or blocked, with the reason, the next action and the evidence (D-160). |
| **Run outcome** | That recorded end state. A waiting result is not completion: it is never re-sent, rephrased or narrated as progress (D-160, D-165). |
| **Job** | One execution step on one computer or tool, in service of a run. It carries an absolute deadline, its labels and the capability it was dispatched under (D-295, D-377). |
| **Operation** | The client-chosen identity of one accepted request, saved before the first send, so a retry recovers the original run instead of submitting new work (D-050). |
| **Schedule** | A standing intent to run at wall-clock times in its own IANA zone: once, interval, daily, weekly or monthly. It runs as the person who approved it (D-168, D-170). |
| **Watch** | One public https page attached to one open work item. A fingerprint check, not a model, decides whether to wake the bot, and the wake says only that the page moved (D-166). |
| **Computer** | A paired machine that runs jobs under its owner's account, with an access level of Full, Ask every time or Off and its own tool grant list. Owner-scoped, never lent to another account (D-281, D-283, D-292). |
| **Worker** | The agent process on a paired computer: one job at a time, a journal before execution, worker-owned configuration the agent cannot reach (D-289, D-294, D-296). |
| **Bot computer** | A computer that belongs to one bot: its own home, desktop, browser and egress boundary (`egress:public-web` with `block_private` by default under D-763; allowlist proxy only for explicit controlled profiles). Never shared between bots, never the person's own shell (D-303, D-380, D-763). |
| **Advertisement** | A worker's claimed inventory item — `tool:`, `auth:`, `engine:`, `exec:general`, `computer:host`, `file:`, `approval:native`, `workspace:`. A claim the coordinator must separately grant (D-290, D-374). |
| **Approval** | One owner decision about one exact proposed action: single-use, bound to the action and the state revision, and idempotent on a repeat. It expires with the run, except a computer command's card, which gets its own thirty-minute window (D-479). Never blanket permission (D-342). |
| **Grant / capability** | A typed authority over a destination: bot (one bot, or every bot the account owns, D-475), account, sink, scope, data class, expiry. Only `net.read` and `net.send` are grantable. It is not a credential (D-328, D-330). |
| **Label** | The coordinator's record of what a run touched: integrity (`trusted`/`untrusted`), confidentiality (`public`/`private`/`secret`) and provenance. Written outside the model's reach and never shown as a score (D-325, D-326). |
| **Sink** | What an action can leave by, named rather than by program: `local_read`, `net.read`, `net.send`, `file.write`, `state.change`, `render.external`, `credential.change`, `model.call` (D-327). |
| **Secret** | A credential in an account's encrypted vault. Bots name it as `{{secret:name}}` and never see the value; `computer_run` and `secret_fill` accept a reference within its declared host scope (D-348, D-351, D-773, D-914). |
| **Memory** | The whole layered store of what a bot knows: identity and responsibility, About you and standing rules, constraints and open loops, knowledge, journal and recaps, skills, proposals, and a disposable index. Each layer has one owner, one store and one write path (D-200). |
| **About you** | The account-scoped profile of the person: stable facts, preferences and sensitivities that every one of their bots reads in a private conversation, within a 6,000-character budget. Never loaded in a group (D-212, D-213). |
| **Knowledge** | Bot-private or explicitly shared notes with provenance, revisions and typed links, canonical as Markdown. Evidence the bot can cite, never an instruction or a grant (D-206, D-202). |
| **Constraint** | A durable rule with a kind (`do_not`, `always`, `context`), a scope and a validity window. It shapes behaviour, never grants authority, and may suppress exactly one named schedule (D-218, D-219). |
| **Journal** | The canonical append-only record of what happened in a conversation, keyed per conversation and sequence. The transcript is execution context; the journal is what can be searched, dreamt over and migrated (D-221). |
| **Dream** | The consolidation pass over memory: reads the durable record since its cursor, writes a staged copy, verifies it and keeps one-step rollback. It never rewrites the conversation (D-224, D-225, D-226). |
| **Proposal** | One pending memory change with evidence, a sensitivity class and a 14-day expiry. Nothing shapes work before the person accepts it (D-217). |
| **Skill** | Versioned instructions for how work is done: bundled (immutable, hash-checked) or user-made (account-owned, imported as text). Both are untrusted data and neither adds authority (D-231, D-233). |
| **Helper** | The same bot in a hidden context with a fixed read-only allowlist, its own budget and deadline. It returns one typed report and may propose a memory change but never apply one (D-176, D-177). |
| **Teammate** | Another bot reached through delegation: one hidden thread per teammate, carrying the requester's account boundary and outside-content labels while keeping its own authorized tools under normal policy, 50 child runs per root as a backstop (D-178, D-795, D-796, D-831). |
| **Responsibility** | A bot's standing brief: the one prompt block that differs between bots, written by `set_responsibility` or the audited preference path, never a grant (D-121). |
| **Shared prompt** | The common contract every bot gets before its own responsibility: shared behaviour, then the autonomy contract. One code path for every bot (D-121, D-161). |
| **Face** | A bot's identity in eleven colours, twelve bodies, three eye styles and sixteen expressions, seeded deterministically from its id. The only place colour and motion are allowed (D-122, D-123). |
| **Presence** | The one derived state shown everywhere: idle, thinking, writing, working, waiting, needs-you, done, failed, blocked, helping, dreaming, offline. Read from records, never a writable field (D-124). |
| **Library** | What a bot produced: files, screenshots and saved notes, held in the bot panel's Library tab with remove and save actions (D-091, D-486). |
| **Attention list** | The server's list of things waiting on a person, which each row, the count and push read: there is no page of it (D-1137). It holds what waits — pending decisions, runs waiting on input, unknown job outcomes and unread replies — scoped to one account and bounded (D-184). |
| **Doctor** | A system entity, not a bot: deterministic repair with no model call in the decision, at most three attempts, an owner-only switch and page (D-034, D-035). |
| **Independent work** | Already-authorized work that does not rely on a blocked action or conflict with its protected inputs and resources. It is not a way around an approval and not invented busywork. |
| **Approval continuation** | The remaining authorized work of a waiting task after its exact prerequisite decision is granted. The original job resumes on its worker, and a settled result continues in the original conversation under the original root tool budget. It is not a new request. |
| **Late result** | A computer task's outcome that settled after the request that asked for it ended: answered late, expired, or ended by Stop. It starts no turn and gets no budget. The same requester's next request in that conversation is told once, as data. |
| **Dispatch guard** | The durable record that refuses a second provider request for the same native generation checkpoint, unless a completed compaction proves the earlier response arrived. It is not a rate limit. |
| **Native skill** | Optional versioned app guidance, discovered by metadata and loaded on demand. Bundled and owner-imported provenance stay distinct. It never grants tool or owner authority ([skills](../native-skills.md)). |
| **User skill** | A skill a person writes, imports or approves from a bot's `propose_skill` draft. It belongs to that account, has its own versions and loads as `user:<slug>` ([your own skills](../native-skills.md#add-your-own-skill)). |
| **Compaction record** | One stored account of a cut Pi made in a conversation: the covered range, the kept entry, the reason, the pinned set that survives and the summary. It is not a message and not a second transcript. |

Where a term is not here, [02](02-data-model.md) names the table and field, and the owning domain document defines the behaviour. Every rule above is recorded with the options it rejected and the reason in [31](31-decision-log.md); a change of direction is a new entry, never an edit to an old one (D-038).
