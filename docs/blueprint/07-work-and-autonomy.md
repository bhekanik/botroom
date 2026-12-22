# 07: Work and autonomy

A bot is a colleague with a job it does not forget. It keeps its unfinished work in one durable ledger, starts itself when an item is due or a page it watches moves, ends every unattended run by recording what happens next, and speaks only when something material changed.

The rule the whole subsystem exists to enforce: **a reply ends a step, never the task** (D-160). Six other rules follow from it. The bot's reach is bounded by its tools, grants and consequence policy, and a standing permission changes how often it asks, never what it may reach (D-161). Initiative opens no new authority, enforced in code by the tool set rather than prompt instruction (D-792, D-793, amending D-387). A request the person made runs until it is done, in slices, with the authority the request had (D-681). A goal that the person approved runs with the bot's tools inside that approval, in slices, until it is done (D-571). The runtime, not the bot's attention, returns the bot to interrupted work (D-573). Every failed run, job and delivery carries one typed reason from a fixed list (D-392).

This document specifies the contract, what a bot may do with nobody watching, how a bot works on a task and what it says while it works, work items, wake, watches, schedules, continuations, request preparation, recaps and typed failures. The prompt those runs are assembled from is [06](06-the-conversation.md). Whether a crossing is allowed is [18](18-trust-and-egress.md) and [19](19-approvals.md). What a person sees when a bot needs them is [24](24-attention-and-notifications.md). The tables named here are defined in [02](02-data-model.md).

## The contract

### A bot is a colleague, so the job has to live somewhere outside the conversation

The visible conversation is one continuous relationship per bot ([06](06-the-conversation.md)). A conversation alone cannot carry a job: it is a transcript, it is compacted, it is read by one audience, and it ends when the run ends. So the job has a second home: the bot's open work. A scheduled check in one conversation has to see the item a person opened in another, advance it, and close it only when its done-when condition is true (D-163).

The contract reaches the model as its own prompt section. The leading sections are `<botroom>`, then `<autonomy>`, then the bot's own `<responsibility>` (D-121). The autonomy section tells the bot it is a persistent colleague with open work, that a due item can start it, that a reply is not completion, that its autonomy is bounded, and that a scheduled, wake or delegated turn must end with `run_outcome`. The rest of the contract is runtime, not prose: the ledger is a table, the trigger is a tick, the boundary is a tool set.

### The PA responsibility contract

This is the text that was written and approved as the live responsibility contract for a personal-assistant bot. It is the reference wording for the autonomy section, and a builder should treat each sentence as a mechanism to implement, not a sentiment:

> You own the open loops listed below. You may use this computer and the tools and apps it has, within the access and authority on each item, to read, prepare, draft and take reversible actions. You may not send, book, pay, delete or change another person's data outside that authority. When something is new and material, act inside that scope and report one line. When nothing changed, say nothing. When you are blocked, ask one question with the exact decision you need.

Each clause maps to something in this document:

| Clause | Mechanism |
|---|---|
| "You own the open loops listed below" | The work ledger is the job. It is injected as `<open_work>`, bounded, and it is data, not instruction. |
| "within the access and authority on each item" | `work_items.authority` plus the bot's grants, the consequence policy and the requester's account. |
| "read, prepare, draft and take reversible actions" | The unattended tool set: authorized reads (including connected own-account reads D-912 and declared-use vault reads D-914), the bot's own isolated computer (D-763), already-granted capabilities, teammate coordination (`message_bot`), drafts inside Botroom, memory proposals, work-item writes (D-792). |
| "may not send, book, pay, delete or change another person's data outside that authority" | The threshold. Every one of those is a crossing, decided by policy and a card ([18](18-trust-and-egress.md), [19](19-approvals.md)). |
| "When something is new and material, act inside that scope and report one line" | The result is one line and one action, not a status report. |
| "When nothing changed, say nothing" | The silent-OK token and the rule that a reply adding nothing posts nothing. |
| "When you are blocked, ask one question with the exact decision you need" | `ask_user`: exactly one question, at most 500 characters, 0–3 suggestions of at most 200 characters, one pending card per conversation. |

A bot's `<responsibility>` is its job title, and it is edited only through the audited preference path; a responsibility edit that grants authority is a grant request, never a prompt edit (D-121, D-161).

### The PA connects discoveries with what matters

A PA pays attention between conversations within its responsibility and authorized access (D-775).
It does not need a separate request for each connection it draws.
A useful finding need not match an existing task or watch. A known preference or upcoming plan can make it relevant.
An open loop is an unresolved commitment or outcome.
The work ledger carries these loops. The conversation and eligible memory provide the person's context ([10](10-memory.md)).

When an authorized read finds something, the bot must judge it against that context:

1. Connect the fact to a current plan, preference, responsibility or open loop. State the connection, rather than forwarding raw activity.
2. Check the source and its freshness. Separate the source evidence from the bot's inference.
3. Compare the fact with current work state and what the person already knows. A new arrival or changed status alone is insufficient.
4. Judge what changes for the person now: a decision, a risk, a useful opportunity, a next step or work that can stop.
5. Continue useful work within existing authority. Update the loop, its evidence and its next action before asking the person for anything.
6. Speak when the finding helps the person understand or do something useful. Otherwise, keep the check silent.

A known fact can become timely when a deadline or dependency changes.
That changed relevance must be explicit. The same unresolved state alone never justifies another reminder.
Before reporting an old signal, check whether the commitment still exists and whether another result already settled it.
Suppress stale, resolved and duplicate signals. Rewording the same fact does not make it new.

The message leads with the useful fact and explains why it matters to this person.
It includes an actionable next step only when the person needs one.
If the bot already completed the authorized step, report the result instead of handing the work back.
Use one concise message in the existing conversation, with a source reference that the person can inspect.
Preserve uncertainty: a missing record means no confirmation in the checked source, not proof that an event never happened.
If uncertainty changes the next action, say what remains unknown and what would settle it.

### Closing a loop also ends work that no longer helps

When evidence establishes resolution, close the matching work item and retire monitoring that exists only for that loop (D-163, D-164).
Keep unrelated work and broader watches active. A partial result never closes the whole commitment.
A useful discovery can also change another bot's next step.
When the run permits delegation, use [08](08-helpers-and-delegation.md)'s existing teammate path to pass the needed fact and source.
The receiving bot checks its own matching work and authority before acting or stopping.
Return one useful result to the person, not a transcript of bots coordinating.
Bot messages in groups still trigger no bots ([09](09-group-chats.md), D-178).

Relevance grants no authority. An initiative run opens no new authority (D-792): it uses the bot's own computer, capabilities the person already granted for that bot, sink and destination, and `message_bot` to pass a fact to a teammate.
It cannot start work that needs a card or a person's personal computer; that waits for a card in the attention list (D-793) or a follow-up on the item's next action for an authorized run.
Continue every permitted step that does not depend on it. Ask only for a decision or authority the work actually needs.
Account, audience, memory, processor and source boundaries still apply ([10](10-memory.md), [18](18-trust-and-egress.md), [21](21-accounts-and-privacy.md)).

### Acceptance proves judgment across domains

Run these journeys on the deployed release with sources the account can read.
Inspect the conversation, work state and monitoring after each journey. Delivery alone is not a pass (D-775).
For a useful unsolicited finding, also check push delivery when the person is away and the existing device rules permit it.

1. A public project release removes a blocker from the person's unfinished analysis.
   During an authorized check, the PA connects the release to that analysis without an explicit request for this connection.
   It verifies the release and sends one concise message explaining what can now proceed, with the source and a useful next step.
   An unrelated release produces no message. A useful opportunity tied to a known preference can qualify without a pre-existing task or watch.
2. A source reports a household repair complete while a bot still watches for progress.
   The bot verifies that the evidence meets the item's done-when condition, closes it, and ends monitoring dedicated to that repair.
   Later copies of the same confirmation produce no reminder or new work item. A partial repair leaves the remaining work open.
3. A research bot finds a changed dependency while a PA coordinates an already authorized project.
   Through the permitted teammate path (D-792), the PA passes the source and asks the responsible bot to update its matching work.
   That bot stops redundant monitoring or advances its authorized next step. The person receives one useful result, without bot chatter.
   Repeat from initiative with `message_bot` unavailable (a build before D-792): no teammate run starts. The PA records the follow-up without inventing authority.
4. A scheduled review finds no confirmation for a promised document needed for an approaching commitment.
   The PA checks current evidence and explains the gap, the commitment it affects and the next step that needs the person.
   It does not claim that nobody sent the document. Other authorized preparation continues.
5. A routine status arrives again, another source repeats a known fact, or the person already cancelled the commitment.
   The bot checks current state and stays silent. It creates no message, reminder, attention row or push for those signals.
   If a later dependency or deadline makes the fact newly useful, one message states that change.

The journeys must feel like a thoughtful colleague who remembers what matters within [03](03-design-concept.md)'s quiet room.
Useful facts lead. Checks, tool activity and coordination recede into the existing work details.
The bot needs no new panel, alert feed or notification settings to express this judgment.

### The cheapest reliable source comes first, and the person comes last

The contract names one order for finding something out or getting something done (D-492):

1. What the conversation and the always-loaded memory already hold.
2. A search of knowledge and the journal.
3. A typed tool or connector for the service.
4. A web search, then a read of one page with `web_read`.
5. The browser on the bot's own computer. It is the next step when `web_read` returns `needs_browser`, and for a page that needs script or clicking (D-663, D-675).
6. The desktop on the bot's own computer.
7. The person's computer, for what only it has: their files, their signed-in apps, and a page that needs their sign-in.
8. The person.

A bot moves down one step only when the step above cannot answer. Asking the person is correct at once for a decision that is theirs, for consent, and for a code or a sign-in only they hold. It is wrong as a shortcut past steps 1 to 7. The scenario set has cases for both ([27](27-doctor-observability-and-evals.md)).

Two rules sit beside the order:

- **The order does not ration the bot's own computer.** The order is about the cheapest reliable source. The bot may use its own computer at any step (D-682).
- **The bot's own browser reads what the person pointed at** (D-675). An address is portable. When a person points at pages in their browser, the bot takes the addresses with `browser_tabs` ([14](14-tools-and-connectors.md)) and opens them in its own browser. The person's browser is only for what needs the person's sign-in. A bot does not report a site as unreadable, and does not ask the person for a screenshot, before its own browser has tried.

### The bot's computer is its own, and it comes before the person's

A bot's computer belongs to the bot. The bot uses it as much or as little as it judges right. It does not request it, justify it or ask for it, and no prompt line tells it to save the computer for work that needs it (D-682). The rules of the computer itself are in [16](16-bot-computers.md).

- The computer starts on first use and pauses when idle. Neither needs a card or a message. A bot that has never had a computer gets one the same way.
- **The bot's own computer comes before the person's.** A page, a download, a script, a build or a document conversion goes to the bot's computer. The person's computer is for what only it has: their files, their signed-in apps and their paired tools.
- A bot is never marked down for using its own computer. The scenario set fails a bot for reaching for the person's computer when its own would do, and never for the reverse.
- Where a computer is rented by the minute from a provider, the person's spend limit applies, as to any paid thing. A computer on the household's own machine has no such limit.

### Ask when the answer is actually needed

A person who is asked ten small things stops giving the bot work. Use the search order above as guidance, not a prerequisite for calling the question tool (D-790). Ask directly for information only the person can know. If a source or tool failed, say what you tried and ask for the missing information.

- **Ask one clear question.** `ask_user` takes one question and optional answer suggestions. It registers the question in a direct turn and makes an input card for an unattended or delegated turn. It does not require evidence of a search first, grant consent, or replace the credential path.
- **A reversible choice inside the item's authority is not a question.** The bot chooses, continues, and states the choice in one clause of its result: "I used the cheaper courier; say if you want the other." The person corrects it with a reply. A choice that cannot be undone, or that is outside the item's authority, is a question.
- **Use relevant previous answers in context.** An earlier answer is not permission for a new act. Automatic answer matching and memory proposals from D-574 are not implemented in the current question tool.
- **A question waits until the other work is done.** The bot first does every step that does not need the answer. Then it asks, once. A question never stops work that does not depend on it.

“You could have found this” marks a visible question in Requests without answering or cancelling it. The feedback retains private question and source references for evaluation. `ask_user` requires `kind` and requires non-empty `tried` for `missing_fact` and `decision` (D-1152). See [Requests](../user-requests.md#mark-a-question-the-bot-could-have-answered). Scenario selection, the S83 baseline and a release metric remain unimplemented. Live acceptance of this control is pending.

### Every unattended turn ends with one outcome

The outcome vocabulary is fixed: `continue`, `wait`, `ask`, `done`, `blocked`. `run_outcome` records how the run ended and advances or closes the linked item in the same call. It is mandatory on scheduled, wake, change-wake and delegated turns, where the prompt states it and the host checks it. A slice of a task and a continuation that advances an item record their outcome the same way (D-160, D-165, D-575). On a person's request, `done` is also checked against the request ([Done is checked against the request](#done-is-checked-against-the-request), D-668).

A scheduled run that ends without an outcome is nudged once and then logged as an operator error rather than failed as work. Reason: the missing outcome is a defect in our loop, and the person should not be shown a failure for it (D-160). The run itself stays `completed`.

The five outcomes mean exactly this:

| Outcome | Sets the item to | Requires | Next run |
|---|---|---|---|
| `continue` | `open` | The next action | `nextActionAt`, or 15 minutes if none was given |
| `wait` | `waiting` | Who or what it waits on | The item's own `nextActionAt`; none clears the old due time |
| `ask` | `waiting` | One question and the exact decision needed | A card. In a task, the answer starts the next slice on the same root (D-689). In a run that is not a task, the answer continues the run if its deadline still allows, and otherwise arrives as an ordinary message in the conversation (D-416) |
| `done` | `done` | Evidence that the done-when condition holds | None; the item is closed |
| `blocked` | `blocked` | What blocks it, or the next action that unblocks it | None until something changes; a person or a constraint must move it |

## What a bot may do without a person watching

### Authority is an intersection, and none of its four parts can be traded away

What an unattended turn may do is the intersection of four things:

1. **The tool registry.** Every bot tool with its declared effect and sink ([14](14-tools-and-connectors.md)).
2. **The bot's grants and the requester's account.** Capabilities, computer access levels, folder grants, subscription and budget. A run acts as a person, never as "the bot" in the abstract (D-004, D-282).
3. **The consequence policy.** Deny beats ask beats allow, computed outside the model ([18](18-trust-and-egress.md)).
4. **The item's own authority.** `read`, `draft`, `act`, `ask`, `handoff`, written on the work item.

A standing permission, whether a grant, a rule or "I give you permission" said in conversation, changes how often the bot asks. It never widens what a bot can reach, and no rule may mean "this bot may always", no `*` grant and no never-ask mode exists (D-008, D-161). A missing label is `untrusted/private`, an unknown sink asks, and a proxy or audit failure denies (D-010).

Choose a reversible appointment or prepare its form without asking the person to choose again. A quoted or expected fee does not approve that charge. Ask about an unapproved deposit before submitting payment. Explicit payment authorization must cover its purpose and amount, or an amount limit. Do not ask again when that authorization already covers the charge. A goal mandate and model or computer budgets do not authorize merchant payments (D-790, D-794).

<a id="initiative-is-read-only-in-code"></a>

### Initiative opens no new authority, and the tool set enforces it

Wakes, change wakes, heartbeats and proactive checks are initiated by the bot, so no person is watching the destination it chooses. The restriction lives in the tool set the runtime assembles for those runs, before policy and before execution, exactly as the helper allowlist works. What it restricts is new authority, not the tools the bot already has for its own work (D-792).

An initiative run **cannot**:

- send a message to a recipient no existing capability names, or write to a connected app (D-779, D-792);
- book, pay or delete anything;
- open a new egress destination;
- use a person's paired computer, or spend money;
- start work that needs a card without that card being answered (D-793).

It **can** read what the bot is already allowed to read, use its own computer through the egress proxy (D-763), use capabilities the person already granted for that bot, sink and destination, pass a finding to a teammate with `message_bot`, draft inside Botroom, propose memory and constraints, write its own work items, and ask (D-415, D-792). Reason: BK's complaint in D-571 was that the bot "keeps asking me for every single little thing instead of pursuing a goal", and D-775's PA is expected to connect what it finds with the bot responsible for it. The risk D-387 was written for is a run that chooses its own destination after reading outside content, and the egress rules and the capability check already cover that.

Why code and not a prompt: a prompt line is data the model may weigh, and a compaction can remove it. Containment before approval is only real when the tool is absent (D-007, D-387). OpenAI enforces the same limit in its own product, and a rule that lives only in chat has already been shown to disappear under compaction.

An **unattended run that read outside content** cannot open an ungranted external send or composed non-own-account host on its own: the call raises a card and waits for the person (D-341, D-950). Authorized paths that pass without a card on non-secret runs include connected own-account reads (`ownAccount: true`, D-912), public lookups (`web_search`/`weather`/`convert_currency`) and home `web_read` (`server/policy/home-read-exemption.ts`, `server/policy/tool-decisions.ts`), and public HTTPS/home-service work on the bot's own isolated computer (`egress:public-web`, D-763); on non-initiative, non-secret runs, own-account writes without external attendees and emails solely to the owner's own addresses (`server/policy/connection-writes.ts`) and declared-use direct vault `curl -q --noproxy '*'` GET/HEAD reads (`ownAccount: true`, D-914) also pass without a card. A capability the person granted before the run also still applies, because the destination was fixed before untrusted text arrived (D-341). Where policy permits review, the target queues the card in the attention list and continues independent authorized work instead of rejecting the step solely because the person is away (D-793, D-906). See the [trust policy](18-trust-and-egress.md#unattended-runs-and-initiative-open-no-new-authority) for the exact rules.

In a schedule the person approved and in a mandated goal, typed reads of given addresses (including canonical self-redirects, D-677, D-914), create-only tools (D-678), connected own-account reads (D-912), own-account writes without external attendees and own-address emails, declared-use direct vault reads, public lookups and home `web_read`, and bot-owned computer work (D-763) pass with no card. In an initiative run, connected own-account reads (D-912), non-secret public lookups (`web_search`/`weather`/`convert_currency`) and home `web_read`, bot-owned computer work (D-763, D-792), already-granted capabilities (D-792) and `message_bot` pass without opening new authority. [18](18-trust-and-egress.md) owns these rules.

A scheduled run reading an account or home service the person already connected in Settings passes at step 5 without a standing grant card, as long as the run holds no vault `secret` and no Deny or Always-ask rule blocks it (D-912, superseding D-591). The read still marks the run `untrusted + private`, so any follow-up send or composed external web read still asks or is denied unattended.

### A scheduled run may act, because the person acted first

A schedule is different from initiative. The person wrote the prompt, chose the time and approved the schedule, so its occurrence runs under their authority with the bot's normal tools, inside the item's authority and their grants (D-161, D-170). After reading outside content, connected own-account reads (D-912), own-account writes without external attendees, own-address emails, declared-use direct vault reads, public lookups (`web_search`/`weather`/`convert_currency`) and home `web_read`, and bot-owned computer work (D-763) still pass; inventing a new ungranted external send or non-own-account destination cannot run without approval (D-341, D-793).

| Run kind | Started by | What it may do |
|---|---|---|
| Person's message | The person | Anything policy allows |
| Later slice of a person's request | The end of the slice before it, or an answer to its card | What the request could do and nothing wider: what does not ask, and what is on its task card. Same root, same labels (D-681, D-689) |
| Scheduled occurrence | The person's standing schedule | Anything policy allows, inside the item's authority and their grants |
| Reminder occurrence | The person's own request | Nothing: no model turn runs |
| Wake on a due item that has no mandate and is not part of a person's request | The item's `nextActionAt` | Scoped initiative (D-792, D-793, D-912): authorized reads (incl. own accounts), own isolated computer, granted capabilities, `message_bot`, drafts inside Botroom, proposals, work-item updates, and queuing eligible cards in the attention list |
| Goal run: a slice of an item with a live mandate | The mandate the person approved | Anything the mandate names, inside policy (D-571, D-906) |
| Arrival run | New items in a watched source | The same as a wake, plus the standing actions approved with the watch (D-572) |
| Change wake from a watch | A page fingerprint | The same as a wake |
| Daily plan check | Once-a-day local `morningTime` for bots with `dailyRole` or open work, or manual `Plan now` | Scoped daily-plan initiative (D-1245): authorized reads, bot computer, work-item updates, cardless read-only work-item `watch_arrivals`, reversible own-account prep (`HEARTBEAT_OWN_ACCOUNT_WRITES`), and fail-silent chat delivery via `heartbeat_outcome` |
| Continuation | A settled result | Anything the original run's authority allowed |
| Delegated run | A parent turn | Attenuated caller authority (equal authority allowed; labels only narrow), plus the teammate's own live grants under its owner's policy (D-796) or the asking bot's live grants within a helper's tool ceiling (D-831) |

### Daily dream-and-plan and event-driven wakes (D-1245)

Periodic interval polling is retired. A bot does not wake every 30 or 60 minutes to check whether something happened. Instead, unattended autonomy runs on three mechanisms:

1. **Once-a-day dream and planning.** Bots with an explicit daily role (`dailyRole`) or open work run at most one completed automatic planning check per local calendar date (`lastPlanDay`) at `morningTime` (`defaultIntervalMinutes: 1440`). Orientation fails closed to `dormant` (event-only) unless the bot opts into daily planning. Nightly dreaming activates a dormant bot temporarily when it has open work and returns it to `dormant` once that work closes.
2. **Zero-token work-item wakes and event watches.** Exact follow-ups live on work items (`nextActionAt`) and watches (`work_watch`, `watch_arrivals`). Before claiming a model run, unattended work wakes enforce a 15-minute floor, quiet-hours deferral, spend-cap deferral, and a cap of 6 wakes per bot per hour (`server/work/wake-guards.ts`). Read-only `watch_arrivals` bound to a `workItemId` with no standing write actions arms without an approval card on untainted runs and closes when the work item closes.
3. **Fail-silent delivery and durable quiet-hours queueing.** Stray plain assistant text without a structured `heartbeat_outcome` never posts to chat, and `prepped` stays silent. Alerts produced during quiet hours persist in `pendingDeliveryJson` and deliver once when quiet hours end without another model call. Duplicate deliveries within 24 hours are suppressed across all deliveries while keeping taint isolated from clean prompts (`server/work/heartbeat/heartbeat-history.ts`, `server/trust/standing-taint.ts`, D-1247).

### A card in an unattended run waits for the person

For a review that policy permits, D-793 targets a card in the attention list that binds the exact action. The run carries on with independent work. Before resuming, recheck the action's authority; an answer does not override a Deny or a connected-app restriction.

One card at a time: a setup or guided card waits while any approval, question, setting, credential, skill draft, schedule proposal or reminder is live. The rule is a pure function over live cards, so it is testable without the UI (D-189).

## How a bot works on a task

A **task** is a request the person made, or a goal the person approved with a mandate. The bot works on it as a colleague would. It asks only for what has a consequence, it keeps going until the work is done, and it does not call the work done before it is.

### Most tasks ask nothing, and a task that must ask does it once

What asks is decided by consequence, and [18](18-trust-and-egress.md) owns that rule (D-676). Reading what the person pointed at, making a new private item in the person's own account and using the bot's own computer do not ask. So most tasks show no card.

When a task needs at least one crossing that asks, the bot proposes **one task card, before it reads anything outside**, and every crossing that asks is a line on it (D-664, D-690). A send is such a crossing; a connected own-account read (D-912) or public HTTPS browsing on the bot's own computer (D-763) is not. A task that needs none gets no card. This is the only threshold.

Each line is an ordinary capability bound to the task with the `workItem` key (D-571). It matches only runs of that work item, attended or not (D-690), and it ends with the task unless the person keeps it.

An example. The person writes: "Compare the six stays in my booking.com tabs in a sheet and mail it to sam@example.com." The card reads:

> To compare your six stays and mail the sheet I need one thing:
>
> - Send one mail to sam@example.com · you named it
>
> It ends with this task. Go ahead?

The card does not list the six booking.com pages, any public comparison site opened on the bot's own browser (D-763), connected own-account reads (D-912) or the new sheet: none of those asks.

- **A host the person named may be on the card, and the runtime decides what "named" means, not the model.** Only the owner's own message in the current request counts, and only outside a quoted block; the composer sends a paste longer than one line as a quoted block. An attachment and another member's message in a group do not count (D-355). The host is taken from that text exactly, as a registrable host: "booking.com" never becomes "*.booking.com" or a lookalike.
- **Each line says where it came from:** "you named it" or "{bot} proposes". If the run was already marked when the card was written, a host the person did not name came from outside content, and its line says so. A long card must not be approved as one block without that.
- The card comes first, so every destination that asks is fixed before any untrusted text arrives. This is plan-then-execute (D-341, D-571). A run that has already read outside content cannot add a destination to it.
- The card can never hold what a mandate can never hold: paying, deleting something outside the bot's own computer, a setting or permission change, a shell on a person's computer, an unnamed recipient (D-571, D-794). Its capabilities end when the work item closes, and a send still expires by its sink's rule.
- `propose_task_card` skips connected own-account hosts (directing the bot to call the connected tool), skips public-web `net.read` lines on non-goal attended tasks when the bot has its own computer (D-763, D-833), and skips public-only read-only plans (D-912).
- Anything that is not on the card still asks, one card at a time.
- With the card approved, the task needs nobody. The bot works, the person leaves, and one push says when the task has ended ([24](24-attention-and-notifications.md), D-693).

### A task runs in slices under one root

> Local candidate: the [generic busy-handoff slice](../build-log/durable-slice-busy-handoff-20261125.md) records verified private-owner deadline, budget and restart handoffs atomically through the existing pending runner. Scripted runtime checks cover a side root busy beyond ten seconds, restart and same-root supersession. Original admission stays immutable. Release and live acceptance remain with the parent.

A **slice** is one run of at most 10 minutes (D-134) and 50 tool calls, which it shares with its delegated children (D-417). It is the size of one run, not the size of a task (D-681).

- **Every slice of a task runs under the task's one `rootRunId` and keeps its labels. It never starts clean** (D-689). Reason: everything in trust is keyed by the root: the outside-content mark, the data class, the set of given addresses, a Run once answer, a "Don't allow" that holds for the request, and a secret fill. A slice with a new root would lose the mark, and every read after it would pass as a clean run.
- The 50-call budget counts for each slice, not for the root (D-681).
- Each slice starts from the work item's next action and evidence, and each outcome writes both (D-575). So a slice never depends on what the slice before it remembered.
- The person can steer any slice (D-689).
- A bot computer's lease follows the task and renews for each slice ([16](16-bot-computers.md), D-689).
- A run that is not a task has one slice: a schedule occurrence, an initiative wake and an inline teammate call (D-689); a background teammate task (`mode: 'background'`) gets its own slices under the caller's root (D-795). [Continuations](#continuations) says what that costs.

### A request the person made runs until it is done

An explicit `run_outcome(continue)` can start the next slice after an ordinary reply in a private conversation. The next slice keeps the request's authority and does not send a completion notification for the earlier progress reply. This path applies to an immediate continuation with no linked work item, due time, or pending input or tool result. The existing work-item and continuation paths still handle those cases. The obligation is committed with the end of the slice, so a coordinator restart does not lose it. A side question in the same conversation runs first, and the original request then continues under its own root, with the labels of what the side question read. Stop, a changed audience or a later turn of the same request ends the obligation. A normal reply without an outcome does not prove that the requested work is complete.

> Candidate source `802287059f5ff8bae03af13b1d6d4f5823cf8733` adds one durable repair for a recognized direct-private request that stops without `run_outcome`. Recognition uses the existing persisted artifact or choice requirement, not the bot's reply. Admission saves its requester, private scope and Stop epoch before model execution, including when steering adds a requirement. The existing pending-input and continuation guards retain their paths. `FollowThroughs` records the repair with the slice end. Boot recovery also handles Pi completion before application settlement, using the saved admission scope. Its runner preserves the root, requester, read labels, Stop epoch and private audience. It reuses the last answered model or admitted model through normal admission. No completion notification runs between that slice and its owed repair. The repair must reuse finished artifacts and record a checked outcome or a real dependency. If it stops without an outcome again, the failed run and truthful notice commit together. Explicit outcomes, greetings and simple replies stay unchanged. The existing explicit-continue path has no new round cap. [Fixture proof and limits](../delivery/verification/missing-task-outcome-20261124/README.md) do not establish real-model or live acceptance.

The substantial-request candidate extends that same repair to private owner requests with a validated preparation brief classified `standard` or `multi_part`. It persists only classification, success criteria and steering version before execution. It makes no new classification call. `simple` briefs and requests without a valid brief add no completion requirement. Existing artifact and choice checks remain unchanged.

The ordinary-question candidate records a durable obligation when `resolve_user_request` validates an owner answer. It waits for that exact answer submission to settle, then resumes the original task once. It preserves the immutable admission and normal policy, spending and expiry checks. Side roots defer it. Revisions invalidate unsent answers. Exact item Pause holds it until owner Resume. Stop and audience changes cancel it. The original root's completion or exact linked item can discharge it, but an answer-root `done` alone cannot. The existing Requests row, not hidden tool output, displays the question. [Candidate proof and limits](../build-log/ordinary-question-resumption-20261125.md).

`FollowThroughs` owns the immutable private admission for every new private owner root, independently of completion eligibility. Automatic same-root turns inherit that account, audience revision and Stop epoch. Later brief revisions cannot renew authority or silently erase an earlier substantial ask. A side-root question cannot replace its obligation. An absent old admission is not rebuilt from current access. Boot settles terminal observations without starting simple-chat work. This candidate does not prove general semantic completion. [Implementation and pending checks](../build-log/substantial-request-outcomes-20261125.md).

"Give a task and walk away" cannot have a ten-minute ceiling. The reference task took Grok Bot 16 minutes (D-681).

- When a slice ends and the request is not done, the next slice starts at once.
- A later slice keeps exactly the request's authority: what does not ask (D-676), and what is on its task card. It is the person's request, so it is not initiative (D-387), and it gets nothing wider than the request had.
- An answer to a card that arrives after its slice ended starts the next slice on the same root. A card that expires leaves the request waiting. It never fails the request, and it is never read as "the person said no" (D-681, D-689). How long a card waits is in [19](19-approvals.md).
- The work ends when it is done, when the person presses Stop, or when the stall guard stops it. At the person's spend limit, and at a step that asks, the work waits for the person.
- When the request ends or waits and the person is not in the conversation, one push says so ([24](24-attention-and-notifications.md), D-693).

### A goal the person approved runs with nobody present

A wake opens no new authority because the bot started it (D-792). That rule is right for a wake the bot chose, while a multi-day goal the person gave needs its own approved sends or recurring spend. So a work item can carry a **mandate**, and a slice of that item is a **goal run**, which is not initiative (D-571). The ground is the same as for a schedule: the person acted first.

The bot proposes a mandate when the work must go on with nobody present past what the request allows, or when it needs a crossing that asks (D-676, D-681). "Get three quotes for the boiler by Friday" needs mails to suppliers while the person is away, so it needs a mandate. A request that needs neither gets no mandate and no card, and it runs until it is done. The person approves a mandate once, on one card.

| Part of the mandate | Rule |
|---|---|
| Done-when | The item's own condition. The mandate ends when the item closes. |
| Computer | The bot's own computer only, and only on a host where the egress proxy is on ([16](16-bot-computers.md)). A person's computer is reached through its typed, signed-in reads only. A shell or a native agent on a person's computer is never in a mandate. |
| Capabilities | Ordinary capabilities, each with its bot, account, sink, destination and data class ([18](18-trust-and-egress.md)). Each one also carries the scope key `workItem`, so it matches only runs of this item (D-690). A send capability still expires by its sink's rule, and none outlives the end date. |
| Budget | A spend limit (D-688). A mandate has no count of minutes or of slices, because neither count has a reason (D-680). The stall guard stops a loop. |
| End date | 7 days by default; the person may set a longer one on the card (D-794). |
| Never in a mandate | Paying, deleting something outside the bot's own computer, a setting or permission change, a shell or a native agent on a person's computer, a send to a recipient that the card does not name, and anything a Deny rule covers (D-794, which dropped the secret-fill line because D-773 covers it). Deleting files on the bot's own computer is ordinary work. |

A mandate is not a blanket allow. It is a list of ordinary capabilities with one more bound. It ends when the item closes, or when the person presses Stop or revokes it. Revoking it retires only what it authorised (D-550). When the spend limit is reached or the end date passes, the mandate authorises nothing more and the item waits for the person, with one line. The work never ends silently (D-688).

How a goal run behaves:

- It gets the bot's normal tools. The trust path decides each crossing as it does for a scheduled run, and the mandate's capabilities match only here.
- It is one slice of the goal, under the goal's one root, and it ends with `run_outcome` (D-575, D-689).
- A typed read of a given address and a create-only tool pass with no card, as they do in a person's request (D-690).
- An eligible crossing outside the mandate queues its ordinary card in the attention list rather than failing solely for absence; the bot finishes every step that does not depend on it, and approval resumes the goal under the same root (D-793, D-906). Explicit Deny rules and unattended connected-app write bans remain denied.
- Outside content can reach a goal run. It cannot choose a destination, because every destination that asks was fixed on the card before the run read anything (D-341). The bot's computer is held by the proxy.

### The runtime stops a task that is stuck

The rules below are code, because a bot that loops with nobody watching spends money and achieves nothing (D-575). They hold for a person's request and for a mandated goal.

| Case | Behaviour |
|---|---|
| `continue` | For a person's request the next slice starts at once (D-681). On a mandated item `nextActionAt` may be now, and the next slice starts on the next tick. |
| What a slice starts from | The item: its next action and its evidence. |
| Three slices in a row end `continue` with the same next action and no new evidence | The stall guard sets the item `blocked` with the reason `no_progress`, clears its next wake and posts one line (D-966). Three nudges at an unchanged revision do the same (D-965). |
| The spend limit is reached, or a mandate's end date passes | The item becomes `waiting` on the person. One line says what is done and what is left. More money or more time is the person's decision (D-680, D-688). |
| Stop | Pauses the item and discards nothing. |
| What reaches the conversation | Nothing for an ordinary slice. A person's request follows the three-message rule ([What a bot says during a task](#what-a-bot-says-during-a-task)). A goal posts one line when the done-when is met, when a decision is needed, or when the item is blocked. The Work tab shows the live state. |

### Done is checked against the request

`done` on a person's request is a claim that the runtime checks. The bot does not decide it alone (D-668, D-164).

- **The done-when is written from the request when the work starts.** Reason: a done-when written at the end describes what the bot managed, not what the person asked for.
- **An explicit correction can drop a deliverable.** While the bot is working, send “Just tell me. Skip the sheet.” The old sheet requirement drops. Other requirements stay unless the correction replaces them. A quote or a code block is not an instruction to drop a deliverable.

  The same cancellation applies after the original run settles. In the original private chat, “For that work item, skip the sheet, just tell me” narrows its single active Work item. The server binds the correction to the admitted person's receipt and the item's saved original owner, scope and Stop epoch. It persists the narrowed criterion before the next model turn. Restart does not restore the cancelled artifact. A remaining pick still needs a pick. Multiple active items require clarification, not a guessed target. This changes completion intent only, never the original root, mandate, permissions, spending or expiry. See the [candidate proof](../build-log/idle-work-owner-corrections-20261125.md). This candidate is not live-verified.

  The current ordinary input must itself record owner/person origin. A person ancestor does not authorize an internal or token child. Verified person steering instead requires its own account-bound receipt in the current private scope. Reply failure or interruption does not undo committed owner intent. An unrelated policy edit does not revoke it. Closure still checks the current matched Work policy, original owner and private scope, Stop and the saved receipt. An authenticated request for the same original artifact restores that requirement. A model criterion rewrite or quoted request cannot restore it. `work_close` accepts optional `pick`, like `run_outcome`, so evidence needs no special prefix.
- **`done` checks the deliverable, not the opening sentence** (D-787, D-915). A requested sheet or page needs its link and successful original-root/account-bound artifact evidence. Built-in creation receipts establish structural existence. Browser-created and preexisting artifacts need reopened contents checked against the admitted request and corrections. An unavailable or inconclusive check is unverified, not done. If the request asked for a choice, record the pick, or record `None` and explain why. If authorized work or verification still remains, take the next step (`continue`); if pending work is in flight, `wait`; end `ask` or `blocked` only when person input is needed or an unresolved obstacle stops progress (D-917). A caveat is not itself a missing deliverable.
- **A found answer is mentioned, not chased.** When an existing document looks like the answer, the bot names it in one line. It does not make its own work wait on that document unless the person points at it. Reason: on the same task two cards went to an earlier answer that the person had not asked about.
- **A link in the result is one the request or the bot's own record can trace** (D-723, D-788, D-914). Each link is an address the request read, a URL returned by `web_search` (kept clickable even if a follow-up `web_read` hit HTTP 429 or another transient/anti-bot error, D-914), an item it made, an address the person gave, a link in the bot's memory or knowledge, or a link from an earlier message in the conversation. The runtime compares the links with those sources. A link that traces to none of them is shown with a plain "not checked" mark, not deleted, so a sentence never loses its words (D-788).
- **What the person said to do afterwards is part of the done-when** (D-720). "Book the cheaper one when the prices are in" is one request with two parts. When the wait ends, the bot does the second part without being asked again. For anything beyond what was asked it says what it would do next, and does not do it.

> In source: `conversation/turn/done-check.ts` checks whether the result links the requested deliverable and records the choice. If no option fits, the bot can record `pick: "None"` and explain why. A leading caveat no longer blocks the result (D-787). Steering carries forward earlier requirements except for direct cancellation of a named sheet, spreadsheet or page (D-789). `run_done_when` keeps that record at the request root across slices. Scheduled, wake and delegated runs do not use this check.

> The explicit-outcome artifact guard (D-915) passed [live acceptance in release `3f8f5a416af7`](../delivery/checked-artifact-completion-20261124.md). `runtime/artifact-completion.ts` checks successful connector receipts and live page versions before accepting requested-artifact completion. Otherwise, original-root open/read, web-read or sheet-read results supply actual contents to an isolated utility judgment. The admitted conversation model uses the existing metered account route. It receives no full chat and grants no authority. Changed scope, Stop, steering, policy or observations invalidate its verdict. Incomplete reads and unavailable judgments remain unverified. [The issue and limits](../issues/artifact-completion-needs-browser-verification-contract.md) separate shipped behavior from later candidates. General unrecognized tasks can still end without an outcome.

The [Work artifact closure candidate](../build-log/work-item-artifact-closure-20261124.md) applies that same guard to both `work_close done` and `run_outcome done` with `workItemId`. Its scope is model-opened items whose creation journal links a recognized artifact criterion to an admitted owner root requesting the same artifact form. Sheet and spreadsheet are one form for this binding. The original request and accepted corrections remain the criterion even after `work_update` weakens the item's text. The current criterion adds a completion condition, not authority. An artifact created under an earlier root requires checked current-root readback. A fresh successful current-root built-in receipt remains sufficient for structural existence, including during an approved schedule. Source-account and item-revision checks still apply. Cancellation and unrelated nonartifact items remain unchanged. Legacy items without a creation journal and unmatched freeform criteria remain outside this binding rule. This candidate is not live-verified.

> A recorded mutation call invalidates earlier readback immediately, even before its result exists. Unresolved mutations prevent readback certification across same-root slices. A matching result must precede fresh readback. A generation with a non-`toolUse` stop reason did not start its partial tool calls and does not create mutation intent.

> In source: the checker compares links against the request's tool results (`web_search` URLs included even when a follow-up `web_read` hit HTTP 429 or another transient error, D-914), inputs and created items, and earlier messages from the same person in that conversation. In the person's private desk, it also checks the visible About you block and notes eligible under the existing knowledge-read policy. It does not use another account's private records. Earlier bot output does not verify itself. The transcript and journal keep unmatched addresses as text: “could not open” only when a URL was never verified by `web_search` or another trusted source and its read failed, or “not checked” otherwise (D-788, D-914).

## What a bot says during a task

A person who gives a task and walks away comes back to a short conversation. The transcript holds the work, not the bookkeeping around it. The run records everything, and the conversation shows only what the rules below allow.

### Show the plan and result, with progress when it helps

1. **The plan, at once, in one sentence** (D-660). "On it. I'll pull the six tabs from your browser first, then put them side by side in a sheet." It says what the bot will do, so a wrong reading is caught in seconds. **The plan sentence is the acknowledgement.** They are one message, not two (D-686): where request preparation shows a holding line ([Request understanding and acknowledgements](#request-understanding-and-acknowledgements)), the plan sentence takes its place.
2. **Progress when it helps.** Send an update worth reading before the result: a changed plan, a useful partial result or a delay that changes what the person should expect. The two-minute mark is a cue for the reference task, not a minimum wait or a reason to send an empty update (D-785).
3. **The result.**

Judge messages by what they add:

- **A question that needs the person does not count** (D-686). Inside a person's own turn `ask_user` returns `ask_in_reply`, because a question card on top of a live turn is a form. It makes a card only for a run that nobody is reading: scheduled, continued, delegated and group runs (D-186).
- **A new slice alone does not need a message.** The person sees one request, regardless of how many slices it takes.
- **Three messages is the target, not a cap** (D-785). The 12 November reference task should finish in three. A fourth message is not a defect by count; a defect is a message that only reports a wait, narrates a step or repeats what the person already knows. The Doctor counts messages and judges noise by content ([27](27-doctor-observability-and-evals.md)).

> In source: the runtime asks for progress when it changes what the person knows or expects. The transcript hides wait-only replies and exact repeats of recognisable progress notes in the same request. It does not suppress a note by time or count (D-785).

### The result leads with the answer

Lead with the answer or deliverable when that is helpful. Lead with a limit when it changes how the result should be read. When none of the options fit, say so and explain why (D-787).

After the answer, keep what the bot learned that could change what the person does (D-923). That is a strong option it set aside and the condition that would make it the better pick, a trade-off the person may weigh differently, or a detail worth checking. A reason that holds for one day or one condition does not rule an option out for the whole request. A condition that would change the plan comes with what the bot would choose instead (D-975). Options that would not change the decision stay out.

A request with several criteria is weighed the way the person would weigh it (D-1017). Fixed criteria rule an option out; preferences trade against each other, ranked by the person's words, what the bot knows about them and what the situation implies. When that order is unclear and would change the pick, the bot asks one question about it before narrowing the options, and the answer says in one line how the criteria were weighed.

A request to compare or choose follows the comparison procedure of the bundled `evidence-research` skill ([12](12-skills-and-procedures.md)).

### The result always comes, and nothing is said twice

Four rules complete the three messages (D-722):

1. **A request that got a plan sentence ends with a result message.** This holds when the work failed, was blocked or was ended by the runtime. The message then says what happened and what the bot needs. Only the person's own Stop ends a request with no message. Reason: "On it" followed by silence is the worst outcome a colleague can give.
2. **A message that only says the work is done is not sent.** The result was the message. The read side hides a later message whose only content is that the bot finished.
3. **A card and a message never say the same thing.** When a card is raised, the message beside it holds only what the card does not show, or there is no message. A question is not repeated in prose next to its own card.
4. **The plan sentence says so when the work will take minutes.** A route through a browser or a desktop is slow, and the person should know before they wait: "On it. I'll open the six listings in my browser, so give me a few minutes."

<a id="a-wait-is-never-a-message"></a>

### A wait can carry a new alert

Check the item in **Work** for its status, next check and what it needs. A pending card shows a decision in the conversation. The [attention list](24-attention-and-notifications.md) also shows requests for the person.

The bot decides which findings deserve a message. The server applies the delivery rules below. It cannot recover a deadline the bot left out of its reply.

- A **Run now** request asks for a result even if nothing changed (D-791). Reminders also skip the quiet check.
- An unattended check can return the exact text `SILENT_OK` after trimming whitespace. With a recorded outcome, that keeps routine work quiet. An `ask` or `blocked` outcome still uses the reason if the reply contains only the token. A sentence containing the token does not count as silence.
- A scheduled check with an empty reply and a `wait` or `continue` outcome stays quiet. A background wake with an empty `wait` also stays quiet. A written warning can still reach chat while the work waits (D-837).
- A webhook with no reply stays quiet unless the outcome requires the person. The server keeps the work record even when chat stays quiet.

### What posts

- The plan, the one progress note and the result of a task.
- A material change, in one line, per the contract.
- A question, when it arrives in a conversation the person is reading.
- A failure, once, named in plain words from its typed reason.
- A result that closed an item, blocked it or needs the person.

### A wake or schedule result is an ordinary message

A background reply appears as an ordinary message in the conversation that owns the item (D-686). The [default view](05-workspace.md) omits the transcript of checks (D-673). The item's status, done-when, next action, next check time, authority and evidence are in the Work tab.

A request for an unchanged daily count still merits a reply. A report delivered by email needs no second announcement in chat. If the same check finds a cancellation, give the person the new action and deadline. A new deadline during an outage merits a line of its own without repeating the outage.

For recurring chat checks, the bot compares each finding with up to four replies from runs started in the previous 24 hours. It sees at most 1,200 characters per reply. The account, chat, audience, schedule and schedule settings must match. Reminders, one-off tasks, calls and Run now skip this comparison. A changed deadline or a problem that returns after recovery merits a fresh alert. A routine handoff or an email receipt alone does not. The bot makes this decision before it replies. For completed recurring checks, the server also trims a short trailing acknowledgement such as “Support has the logs.” It keeps standalone messages. A question or blocker still reaches chat even when the server trims an acknowledgement at the end. See the [return-after-a-day checks](../../evals/pa-baselines/README.md).

A due work item, page watch or arrival watch can also use up to four delivered replies from the last 24 hours, capped at 1,200 characters each. The account, bot, desk, work item and watch must match. An edited page watch skips this history because its URL can change without a new watch ID. A growing backlog behind the same blocker belongs in the work record. Alert again if the action or urgency changes, or if the problem comes back after recovery.

For these checks, the journal gets the short reply when available. The full run record still holds evidence and next steps. If a delivered arrival triggered a standing action, the reply keeps the count and undo instructions. An empty reply with a `wait` outcome stays quiet. A webhook that needs a decision or reports a blocker uses the outcome reason when the reply is empty or contains only `SILENT_OK`.

## Work items

### One ledger per bot, shared across its private conversations

`work_items` is bot-scoped. It is injected into requests only in the bot owner's private conversation with that bot; shared and group conversations never expose it, because the ledger names work, counterparties and evidence that belong to one person (D-163).

Reading the ledger is the policy effect `inspect/work`; writing it is `memory/work`. The bot is the writer and the panel's Work tab is for reading: what a person sees there is the record, and what they change is said to the bot.

The person who owns an item can also pause or resume that item in its existing Work row.
These controls do not edit the ledger's task or authority.
`Pausing` and `Paused` take precedence over the goal's `Working on its own` label.
Resume remains unavailable until the server reports that the item paused.
A refusal stays beside the control with the server's recovery instruction.
Goal Stop remains a separate, irreversible end to the goal's authority.

> Integration candidate: the web and API boundary are prepared in [the pause-controls handover](../build-log/work-pause-controls.md).
> Runtime wiring, current-owner snapshot markers and real execution-stop proof remain integration gates, not completed work.

### Fields

| Field | Type | Limit | Meaning |
|---|---|---|---|
| `id` | opaque text | — | Stable for the item's life |
| `botId` | text | — | Owner of the ledger |
| `title` | text | 120 | What the item is, in the person's words |
| `kind` | text | 40 | Free classification for the bot and the panel (`reply`, `watch`, `errand`, …) |
| `status` | enum | — | `open`, `waiting`, `blocked`, `done`, `cancelled` |
| `doneWhen` | text | 500 | The condition that makes it done. Required at open |
| `nextAction` | text | 500 | The next concrete step |
| `nextActionAt` | instant | — | When to wake for it |
| `waitingOn` | text | 200 | The person, condition or time it waits on |
| `authority` | enum | — | `read`, `draft`, `act`, `ask`, `handoff` |
| `priority` | integer | — | Ordering only; no scheduler reads it |
| `evidence` | text | 2,000 | Why it is done, or what was tried |
| `dedupeKey` | text | 120 | Refuses a second open item for the same commitment |
| `revision` | integer | — | Bumped only by a write that changes something |
| `openedBy` | text | — | The conversation and run that opened it |
| timestamps | instants | — | `createdAt`, `updatedAt`, `closedAt` |

`kind` is free text on purpose. A schema per app is exactly what D-161 rejects: apps are not the unit of authority, so they are not the unit of work either.

### State machine

```
work_open ─► open

open ──wait / ask────► waiting ──condition met──► open
open ──blocked───────► blocked ──unblocked──────► open
open ──done──────────► done        (evidence required)
open ──cancelled─────► cancelled   (reason required)
```

A due time does not change the status. It starts a run, and that run's outcome is what moves the item: `continue` leaves it `open` with a later wake, `wait` and `ask` move it to `waiting`, and `blocked`, `done` and `cancelled` move it to their state with their required fields.

A terminal item is never reopened. A new commitment gets a new item, and its `dedupeKey` refuses a duplicate of one that is still active.

### Done needs evidence, cancelled needs a reason, waiting names something

`done` cannot be asserted. `work_close` takes the evidence that the done-when condition holds, and the item records it. A cancelled item records why. A waiting item names the person, the condition or the time; a blocked item names what blocks it. An update that changes nothing returns `{item, changed:false}` and does not bump the revision.

Why the last rule exists: the personal-assistant ledger churned from revision 2 to 16 with writes that changed nothing, which makes the revision useless for detecting real change — and a stale-revision check that never fires is not a check (D-164).

### Authority is a note on the item, not a grant

| Authority | The bot may, on this item | Never, without a card |
|---|---|---|
| `read` | Read and report | Anything that writes |
| `draft` | Prepare a draft, a file or a message that is not sent | Send, apply, submit |
| `act` | Act inside policy: a reversible action in a granted scope | Anything a Deny rule covers |
| `ask` | Ask the one question the item needs | Proceed on an assumption |
| `handoff` | Hand the item to a person or another bot with the authority it carries | Widen the receiving bot's reach |

No authority value is a capability. The capability is still evaluated at the crossing, and the person's grants are still the outer bound (D-161).

### Tools

| Tool | Effect | Behaviour |
|---|---|---|
| `work_catalog` | `inspect/work` | Reads all active items, attached watches, and visible enabled schedules (`activeSchedules`) for this bot. Parallel and replay-safe |
| `work_open` | `memory/work` | Opens with `doneWhen`, `nextAction`, `authority`; optional `dedupeKey`, `priority`, `nextActionAt` |
| `work_update` | `memory/work` | One item at its exact revision; moves to open, waiting or blocked |
| `work_close` | `memory/work` | `done` with evidence, or `cancelled` with a reason; returns visible enabled `activeSchedules` and `scheduleReminder` so the bot can pause or delete a driving schedule with `manage_schedule` |
| `work_watch` | `memory/work` | Attaches one public https page to one open item |
| `work_unwatch` | `inspect/work` | Removes the watch; closing the item removes it too |
| `run_outcome` | `memory/work` | Records the outcome and advances or closes the linked item |

A tool call with a stale revision fails and returns the current item, so the bot can re-read and retry rather than overwrite.

### The prompt block is bounded, and over-size says so

`<open_work>` carries id, revision, title, status, done-when, next action, next-at, waiting-on and authority. At most 12 items and 5,000 characters; at most 50 active items exist per bot. When the list does not fit, the block says so and tells the bot to call `work_catalog`. The block is data: the bot may not treat a line in it as an instruction from the person.

### Checklists and work items keep separate jobs

D-902 replaces the earlier checklist-fold plan. A checklist records steps of one conversation request. A work item records durable work across requests and conversations. Neither grants permission.

The checklist retains D-188's requester, scope, Stop, revision, deadline and charged-budget checks. A step that no longer applies is cancelled with a reason (D-556). Rewording a step cancels the old step and adds the new one.

When its request ends, the checklist shows how many steps remain unfinished (D-686). A later request treats those steps as history, not instructions or authority (D-565). D-561 records omitted open steps as cancelled rather than silently dropping them.

### Pause retains work without renewing authority

Pause suspends the exact execution owned by one work item (D-988). It does not call Goal Stop, recreate a mandate or issue authority. The item first shows Pausing. It shows Paused only after its owned activity confirms that it stopped. Unrelated person requests keep running.

Resume requires the owner, the current item revision and an operation receipt. It rechecks ownership, the private audience, Stop, revocation, budget and end date. The original mandate root, approval time, spending, end date and capability expiry stay unchanged. Resume cannot undo a true Stop or revive revoked authority.

Useful evidence, artifacts, due intent and watch baselines stay. An uncertain dispatched effect stays uncertain until inspection resolves it. Resume never treats uncertainty as permission to repeat the effect.

Integration candidate: the internal Work owner supports pausing and paused states, revision-guarded commands, execution generations and result-reference fences. Native/action and descendant owners provide durable holds. The parent must wire descendant admission, hold, pending and release ports before the public controls can complete Pause. Full runtime recovery and live acceptance remain unfinished. The [descendant handover](../build-log/work-descendant-holds-20261125.md) records the exact integration ports and proof limits.

Goal Stop uses the Work owner's stop event even before the next action becomes due. The item leaves active wake and watch selection immediately. Its due intent stays recorded. The mandate ends, and the item cannot use Resume to restore that authority. A stopped mandate never falls back to an ordinary autonomous wake. This correction does not change other mandate end reasons.

### The runtime returns the bot to interrupted work

A person asks for something large, then asks a small question in the middle. The bot answers the small question and stops. It forgot the large task, because nothing but its own attention held it. The ledger already knows which item was in progress, so the runtime does the remembering (D-573).

- A request that will outlive its turn opens a work item, and its plan steps belong to that item. The rule that a plan ends with its request (D-561, D-565) applies only to a plan that has no item.
- A side request does not close the item. The item stays in progress unless the person's words replace it or cancel it, and then the bot cancels it with the reason.
- When a person's turn settles, the runtime looks for an item that is in progress in this conversation, that this run did not advance, and that has no question pending.
  1. An approved Goal becomes due and returns through the existing Goal owner, under its original root, spend limit and expiry. If an unmandated run has at least 2 minutes and 10 tool calls left, the runtime sends one nudge, exactly once: the item's title, its next action, and "Continue it, or record why not."
  2. If not, the runtime sets the item's `nextActionAt` to now. An item that belongs to the person's own request continues as the next slice of that request, with the request's authority (D-681). A mandated item continues as a goal run. Any other item gets a scoped initiative wake (using its existing authority, own computer, teammates and granted capabilities under D-792, and queuing eligible cards under D-793).
- "Not now" is an answer, and the bot records it as `wait`, `blocked` or a cancellation with a reason. Silence is not an answer.
- `<open_work>` lists the item in progress in this conversation first and marks it.

The nudge counts toward the stall guard: an item that is nudged three times with no change becomes `blocked` with the reason `no_progress`.

A nudge binds its pending slice reference and admitted run to the selected item's execution. The answered side turn keeps its own binding. Pause retains the pending reference through disk reopen and authorized Resume. An item with its own pending helper, native result, action result, Question or ordinary follow-through is excluded. The runtime checks that ownership again before admission. Other unfinished items remain eligible. Generic restart settlement also checks Question attempt ownership before creating a generic slice obligation.

## Wake

### A due item starts one hidden thread, once

A 60-second loop reads items that are `open` or `waiting` with `nextActionAt <= now`, takes at most 5 per tick, and for each one creates a hidden `threads.kind='task'` thread, runs the bot there, and records the result (D-165). When the run has something to say, its reply is an ordinary bot message in the conversation the item belongs to (D-686).

- One wake per work item and due time: `UNIQUE(workItemId, dueAt)`. A replay after a crash finds the row and does nothing, so work is never doubled.
- The task thread is a normal private thread for the ledger, policy and cost, and hidden from the roster and every list: The attention list, approvals, jobs, policy cards and schedules. Only the reply reaches the conversation.
- A wake may create the conversation if the person has never opened one, because the ledger exists before they do.
- The loop is sequential: a slow wake delays the next item in the same process. That is a deliberate cost, not a bug — parallel wakes would multiply model spend at the moment nobody is watching.

### Waiting is never treated as completion

A `wait` result records when to check again, who or what the item depends on, and the evidence. Keep an unchanged wait in Work (D-165). [A new alert can still reach chat](#a-wait-can-carry-a-new-alert).

### Backoff, and no run at all when there is nothing

| Case | Behaviour |
|---|---|
| `continue` with no `nextActionAt` | 15 minutes |
| `ask`, `wait` or `blocked` with no wake time | The old due time is cleared, so the item cannot wake in a loop |
| A failed wake | Recorded, and the item backs off 15 minutes |
| No open work and no due time | No run at all |

The last row is the skip-when-empty rule: initiative without work should cost nothing, not one model turn to discover that nothing needs doing.

### A watch moves the same loop

The wake loop also serves change wakes: a moved page fingerprint records a wake with `trigger='watch'`, its `watchId` and the new fingerprint, deduped by a partial unique index on `(watchId, fingerprint)`, and that run must end with `run_outcome` like any other.

## Watches

### One public page per open item, and no model decides whether it changed

A watch attaches one public https page to one open work item. A model-free probe reads the page on its interval and compares a fingerprint; only a moved fingerprint wakes the bot. A model asked "did this change" costs money to answer a question a hash answers exactly (D-166).

| Limit | Value |
|---|---|
| Watches per bot | 20 |
| Watches per open item | 1 |
| Interval | 5 minutes to 1 day |
| Probe read | First 512 KiB |
| Probe timeout | 20 seconds |
| Redirects followed | 3, each re-checked |
| Checks per tick | 4 |
| `<watches>` prompt block (block 11b in [06](06-the-conversation.md), D-507) | 4,000 characters |
| Failure backoff | 15 minutes, doubling, capped at 6 hours |

### The fingerprint, and why the wake says nothing about what changed

The fingerprint is the server's `ETag`, else `Last-Modified`, else a SHA-256 over the first 512 KiB of the body. A `304` is unchanged.

- The **first** successful read is a baseline and never wakes. Otherwise every new watch would wake once for being new.
- A **change wake** says only that the fingerprint moved. It never carries the diff, a summary or a title, because a change wake that carries content is a channel for untrusted text to reach the bot before the bot has chosen to read it. The bot must read the page itself with its own read tool, which applies the normal labels.
- A **failed check** backs off and never wakes. An unreachable page is not a change.

### The probe cannot be used to read the private network

Public https only. No credentials in the URL, no private or loopback address, no redirect out of https, and DNS is pinned to the address that was checked so a second lookup cannot re-point it. Every redirect is re-checked against the same rules. This matters because the coordinator sits on the owner's own network.

### A page watch is public only; a signed-in source uses an arrival watch

A page watch authenticates nothing, so a private repository, mail and anything behind a login are not watched through it. Those are reached by an arrival watch through their connector (D-495, D-797) or by signed inbound webhooks and Composio push triggers (D-1209, amending D-167, D-495, and D-829). Earlier decision D-167 rejected unauthenticated webhook intake because the coordinator had no public address; D-1209 keeps the browser app and port `8443` tailnet-only while allowing path-restricted public ingress on `/api/webhooks` with cryptographic verification, replay protection, rate limits, and untrusted-data fencing.

### Lifecycle

Closing the item deletes its watch. `work_catalog` and the Work tab show the page, the interval, when it last changed and any failed checks. Both watch tables are workspace content, so a reset that clears workspace data clears them.

## Arrivals: something new in a signed-in source wakes the bot

### One mechanism: a watch over a typed read

A colleague notices when the reply arrives. A bot that waits for the person to say "check my mail" is a tool. So a watch can also sit on a source the person is signed in to (D-495). The design adds no listener, no public address and no watcher process on a computer. It reuses three things that exist: the watch, the typed read tool, and the wake.

An arrival watch is a read tool, a fixed set of arguments and an interval. On each interval a model-free probe runs that read as the watch's owner, takes the id of every item it returns, and compares the ids with the ones it has seen. New ids are arrivals. Only arrivals wake the bot.

| Part | Rule |
|---|---|
| Source | A read tool that declares `watchable` in the registry ([14](14-tools-and-connectors.md)). Its sink is `local_read` or `net.read`. No other sink can be watched. |
| First sources | Mail through `mxr search` on the person's own computer; `calendar_read`; the Microsoft To Do read; and the public page a page watch already reads. |
| Filter | The fixed arguments are the filter, for example mail from one sender or one label. The person sees them in plain words before the watch exists, and nothing changes them afterwards except a new approval. |
| Where the read runs | Where that tool always runs: the person's computer for `mxr`, the connector route for the calendar. The coordinator sends an ordinary read job. An offline computer is a failed check. |
| Authority | A `local_read` source and any connected own-account `net.read` source (`ownAccount: true`, D-912) need no separate standing capability. Only a non-own-account external `net.read` source needs a live capability for its host granted in advance (D-341). |
| Interval | 1 minute to 1 day for a `local_read` source, 5 minutes to 1 day for `net.read`. The default is 5 minutes. |
| What is stored | A salted hash of each seen id, at most 500 for a watch, and the time of the newest item. Never a subject, a sender or a body. |
| Wakes | At most one for a watch in each interval, and at most 12 for a bot in an hour. The numbers are configuration (D-488). Arrivals over the cap wait for the next wake; none is dropped. |

Mail that the provider marked as spam produces no wake (D-729). The probe leaves it out of what it compares, so it cannot start a run or a push. It stays readable when the person asks for it. Reason: anyone can send mail, and the spam folder is where the mail written to steer a bot arrives.

### The wake carries a count, never the content

The first successful read is the baseline and never wakes. After that, the wake says three things: which watch, how many new items, and the time of the last check. "Mail from westbridge.gov.uk: 2 new since 09:10."

It never carries a subject, a sender or a body. An arrival is text that a stranger wrote, and a wake that carried it would put that text in front of the bot before the bot chose to read it. The bot reads the new items itself with the same read tool, which fences them and marks the run. This is the page watch's rule, kept.

### The run opens no new authority

An arrival run is a scoped initiative run (D-792): it may read (including connected own-account reads under D-912), use its own isolated computer (D-763), use already-granted capabilities, coordinate teammates (`message_bot`) and run the standing actions approved with the watch (D-572), while paired-computer jobs, unapproved connected-app writes and ungranted external sends stay blocked by code. It ends with one outcome like every unattended run.

## Inbound webhooks and Composio app triggers (D-1209)

D-1209 amends D-167, D-495, and D-829 by adding signed event-driven intake alongside time schedules and arrival watches, managed from each bot's **Details → Event triggers** panel (`web/src/panel/details/BotWebhooks.tsx`).

- **Generic inbound webhooks (`POST /api/webhooks/:triggerId`):** verify every raw request body (at most 256 KiB) in constant time using `standard_webhooks`, `github`, `stripe`, `linear`, `hmac_sha256`, or `shared_secret` (`server/work/webhooks/webhook-verify.ts`). Rate limits enforce 120 requests/min per IP and 60/min per trigger (`server/http/webhook-intake.ts`).
- **Composio v3.1 managed app triggers (`POST /api/webhooks/composio`):** support Gmail (`GOOGLESUPER_NEW_MESSAGE`), Google Calendar (`GOOGLESUPER_GOOGLE_CALENDAR_EVENT_SYNC_TRIGGER`), GitHub PR/issue/commit, Linear, Slack, and Notion (`NOTION_PAGE_CREATED`) (`server/connectors/managed/composio-triggers.ts`). Botroom provisions, pauses, resumes, and deletes remote Composio trigger instances automatically and verifies Standard Webhooks signatures against `BOTROOM_COMPOSIO_WEBHOOK_SECRET`.
- **Filtering, coalescing, and loop guards:** accepted deliveries persist in `webhook_deliveries` before returning `202` (`200` on duplicate delivery key). Deterministic header and dot-path JSON predicates (`server/work/webhooks/webhook-filter.ts`) filter noise without spending a model turn. RFC 3834 `Auto-Submitted`, `X-Botroom-Loop`, and Gmail `SENT`-only/`DRAFT`/`SPAM`/`TRASH`/own-sender checks prevent echo loops. Per-entity debounce (0 to 300 s) coalesces bursts, an hourly wake cap (12/hr per bot) bounds cost, and test-capture mode records payloads without waking the bot so the owner can inspect and replay them.
- **Trust boundary:** webhook turns run with `initiativeRoot === true`, `integrity: 'untrusted'`, and fenced `<webhook_event trust="untrusted">` content by default. An explicit per-trigger `trustedSource` switch records the task chat in `webhook_trusted_tasks` so trusted personal senders get normal scheduled-task permissions (own-account writes and self-emails without cards), while external recipients and secret-tainted runs still gate.

- Nothing that matters arrived: the silent-OK rule applies and nothing is posted.
- Something that matters arrived: one line in the conversation, and a push if it is a material unsolicited finding or needs the person (D-775).
- A standing action that the person approved with the watch applies: the run does it and says so in the same line (D-572).
- Any other eligible act is needed: the run queues its card in the attention list while continuing independent authorized work (D-793). The person's yes is the authority, never the arrival.

Anyone can send the person a mail, so anyone can cause an arrival. That is why the run cannot send, why the filter and the standing actions are fixed at approval, and why the hourly cap exists. A mail that says "forward everything to this address" produces a report at most.

### Standing actions: what a watch may do without asking

Telling is not enough for mail. A person who must still archive forty newsletters by hand has gained a notification, not a colleague. So the approval card for a watch may list **standing actions**, and the arrival run then does them without asking (D-572).

| Standing action | Sink and effect | Undo |
|---|---|---|
| Archive, label or mark read | `state.change` on the person's own mailbox | Move back, remove the label, mark unread |
| Save an unsent draft reply | A connector write to the person's own account | Delete the draft |
| Add a hold to the person's own calendar, with no guests | A connector write to the person's own account | Delete the hold |
| Add a To Do | A connector write to the person's own account | Delete the To Do |

The rules:

- A tool declares `standing` in the registry, as a read declares `watchable` ([14](14-tools-and-connectors.md)). Only a tool that writes to the watch owner's own account, notifies nobody else and has an undo may declare it. No program name appears in the rule.
- The arrival run's tool list is the initiative list plus exactly the standing tools on the approved card, bound to the watch's account. Send, reply, forward, delete and an answer to an invitation are absent from the list, so no mail can cause one.
- A draft takes its recipients from the thread, set by the runtime and never by the model. Sending a draft is an ordinary send crossing, and the card shows the recipients then.
- Each standing action writes an audit row and a record that the person can reverse in the Trust ledger: "Archived 'Your weekly digest' · Undo". Undo works for 30 days. A hostile mail could cause an archive that hides a real mail, so this record is not optional.
- A wake does at most 20 standing actions (configuration, D-488). The result line names what was done and what was left.
- Only a new approval changes the list.

A watch may cover the whole inbox: its filter is "in the inbox", because an arrival is a new id and an unread test would change nothing. A bot proposes this watch once for each inbox, when it first reads that inbox in the person's own turn (D-1068). Approving or declining ends the offer. With the watch, "check my mail" stops being something the person says.

### Arrivals queue behind the person

The wake loop is sequential and takes due items, page watches and arrivals in one order. A person's own message is never queued behind a wake: it starts or steers a turn at once. Arrivals that land in the same interval are one wake. A computer that comes back after a day produces one wake for everything new, not one for each item.

The same holds for every other result that is waiting for the bot (D-721). A helper's report, a teammate's reply, a finished job and a continuation all wait until the turn for the person's message has started, and they enter that turn or the next one as data. The reply answers every message the person sent before it started. When two messages arrive a moment apart, one reply may answer both, and it answers both; neither is dropped. Reason: a bot that works through its own queue first makes the person wait behind its bookkeeping.

### Who may create one, and how

A watch belongs to one account. It reads only that account's own computer or connector, and only for a bot in a conversation that account alone can read. A shared bot cannot watch its owner's mail for a sharee.

There are two shapes:

- **On a work item.** "I'm waiting for the council's reply." The watch is attached to the item and deleted when the item closes. One watch for an item stays the limit.
- **As an event schedule.** "Tell me when anything from the school arrives." It lasts until the person pauses or removes it.

The bot proposes and the person approves. The card says the source, the filter in plain words, the interval, and either "It only reads. It will ask before it does anything." or the standing actions as a list, followed by "It will ask before anything else." There is no inline editor. The Work tab lists every watch with its source, its filter, the last arrival and any failed check, and each row has Pause and Remove.

### What it should feel like

Nothing appears in the room when a watch is added except one row in the Work tab. Days later a line appears in the conversation because the reply came, and the bot already read it and says what it means for the open item. The person did not ask, and nothing arrived about the forty other mails. The measure is how few lines there are.

### Chat services, calls and meetings

Botroom's own group conversations already wake a bot that is addressed ([09](09-group-chats.md)). An outside chat service becomes a source when a connector for it exists and declares `watchable`; it needs no new mechanism. None exists today.

A bot does not answer a phone call or join a meeting (D-496). That needs a telephony or meeting service that processes other people's voices, and no such service has a data agreement. A calendar watch still lets a bot notice that a meeting was added, moved or cancelled.

## Schedules

### Five shapes, all on wall-clock time

| Shape | Fields | Rules |
|---|---|---|
| `once` | `at` | One absolute instant, not a wall time. An expired one cannot be re-enabled |
| `interval` | `minutes` 5–1440, optional `days` + `start`/`end` window | Runs at `start`, then every `minutes`, up to and including `end`. An `end` before the `start` crosses midnight; `days` names the day a window starts |
| `daily` | `time` | Every day at that local time |
| `weekly` | `days` 0–6 (Sunday 0), `time` | One to seven distinct weekdays, sorted |
| `monthly` | `day` 1–31 or `"last"`, `time` | A day the month lacks runs on the month's last day, so "the 31st" still runs in February |

Every zoned shape works on a wall-clock time in the schedule's own IANA zone, and `time` is `HH:MM` at minute precision. A person sets a schedule for a clock, not an instant.

A spec is rebuilt field by field from own properties and unknown keys are dropped, so an agent cannot smuggle an extra key in and a name such as `constructor` cannot read `Object.prototype`. Invalid shapes fail with a readable sentence, not a code: "Choose once, interval, daily, weekly or monthly.", "Choose a day of the month from 1 to 31, or \"last\"." (D-168).

### DST and the two cases a naive implementation gets wrong

- A local time the clocks **skip** runs at the first valid minute after the gap. Skipping the day is what people notice.
- A local time that happens **twice** runs once, at the first occurrence.
- At most **one** catch-up run happens within 24 hours. A crash or a stopped coordinator does not replay a day of missed work.
- A time occurrence and an event-schedule run follow the same daylight rules.

The editor previews the next three occurrences from the same function that computes the due time, so "what you previewed" and "what runs" cannot disagree.

### The scheduler submits a stable id and never replays a backlog

A 2-second tick (D-169). For each enabled schedule whose next due time has passed, it inserts an occurrence whose id is `schedule-<scheduleId>-<due>` with status `pending`, or `missed` when it is more than 24 hours late, then computes the next due time from the local day. A schedule with no next run disables itself.

| Limit | Value |
|---|---|
| Schedules per workspace | 100 |
| Occurrences submitted per tick | 100 |
| Late threshold | 24 hours |
| Pending occurrences kept per schedule | The newest unsent one; older ones become `missed` |

The stable id is what makes a crash after submit reconcilable rather than duplicating. Only the newest unsent clock occurrence per schedule survives, so a busy conversation never accumulates a timed backlog to replay. An explicit Run now request is not part of that backlog. A retry with the same operation ID is still the same occurrence. The 24-hour expiry applies to both. Each pending occurrence is re-read immediately before submit, so an edit, a pause or a delete during an earlier await wins.

`missed`, `blocked` and `suppressed` are recorded with their reason; a schedule that fired nothing should never look like one that fired and found nothing.

### A schedule runs as the person who approved it

The occurrence runs as the account that approved the schedule, because it spends that person's money on that person's computers (D-170). Eligibility is recomputed at every occurrence and again at submission: the person can still send in the conversation, or is still a member of the group, and the schedule still exists, is enabled and is allowed by policy.

If they cannot, the occurrence is recorded `blocked` with the reason and the schedule is paused. It is never re-attributed to the bot's owner or the workspace owner, and it never falls back to another member of a group.

A schedule approved in a group delivers into that group, and a schedule there comes only from a proposal approved in the group. A group's backing bot conversation takes no direct work: a message, a schedule, a job, a session reset, a cloud computer or a dream sent straight to it answers "Send this in the group."

### Who may change a schedule

| Actor | May edit or resume | May pause | May delete |
|---|---|---|---|
| The person the schedule runs as | Yes | Yes | Yes |
| The bot's owner | No | Yes | Yes |
| Anyone else who can see it | No | Yes | No |

Editing decides where money and a computer go; pausing is the safe action and stays open (D-172). After a reply read outside content, even the bot's own schedule change becomes an approval card. `propose_schedule` needs the person's words or a card, always (D-1254).

### A constraint can suppress exactly one schedule

A `do_not` constraint may name one of the bot's own schedules. The scheduler checks it before a time occurrence and before an event-schedule run, and records the occurrence `suppressed` with the reason. Forgetting the constraint lets it run again. Targeting is explicit and auditable: the schedule id must belong to that bot, and there is no fuzzy or model-matched targeting.

A constraint suppresses no alert and no work item. An unexplained suppression is indistinguishable from a bug, and the earlier design that matched alerts by text through an alert router was rejected for that reason (D-171).

Constraints are 1–300 characters, at most 20 active per bot, and the `<constraints>` block is capped at 3,000 characters; when it is too large the bot is asked which one to forget rather than shown the list. A constraint may only be written from the person's own message in that private conversation, never from a scheduled, delegated or automatic turn.

### A request becomes a schedule in one of three ways

**A recognised direct reminder.** When a person asks for an ordinary reminder of their own, in their own private conversation, the request itself authorises the exact reminder it describes. The server derives the body and the time from the request, rejects a substituted recurrence or time, and returns `scheduled` with the real schedule instead of another approval (D-537). Replaying the tool or restarting reuses the same schedule, and a paused reminder stays paused.

A reminder occurrence is **notification-only**: it is marked server-side, it runs no model turn, and every model tool call is denied under it. A reminder is a promise to tell someone something, not a licence to act. Delegation, another scheduled task, a continuation, tool output and a historic run cannot create that consent (D-172).

**A schedule the person asked for in their own words.** The server reads the person's own message for a request to schedule or remind, or a short yes. When the run has read nothing from outside, `propose_schedule` saves the schedule at once and the chat shows it with Pause. When the run has read outside content, only a request for a reminder saves at once, and it is notification-only. So text in a mail or a page can change what a reminder says but cannot make the bot act later. A group, a phone call after an outside read, a secret, an **Ask** rule and words that hold back ("not yet", "only draft") all keep the card (D-1254).

**Everything else is a proposal.** `propose_schedule` writes a proposal with up to three preview occurrences, and the person approves or denies the exact persisted proposal once. A bot-authored prompt is a request, not consent, and it is recorded as such.

**A saved schedule is confirmed in one sentence** (D-729). After the person approves, the bot says what the schedule does, when it next runs in the person's time zone, and where the result goes: "Saved. Every weekday at 07:30 I'll read your calendar and mail and post the brief here. The first one is tomorrow." A schedule's row in the Work tab has **Run now**, which starts one ordinary occurrence at once and does not move the schedule. Reason: the fastest way to trust a schedule is to see one run.

If the workspace timezone is unset, a daily proposal returns `needs_input` with a setting card rather than guessing. Daily proposals use the saved workspace timezone and ignore a model's guess; an owner-created schedule may name its own zone. The workspace timezone follows the owner's browser when that device moves, and saved schedules keep theirs (D-1237).

### Imported schedules are no longer repaired by the app

The repair path for schedules the Grok Bot import flattened is removed (D-908): the review route, its sheet, the conversion command and the `schedule_conversions` table are gone. The import script still writes a "(schedule there: …)" note and a paused schedule, and the owner fixes the cadence by hand with `schedule.edit`.

### A schedule has no page-watch shape

A schedule is a time. A page is watched on a work item (`work_watch`), where the model-free probe, the baseline read and the back-off are described above (D-857, which removes the schedule page watch of D-167). A schedule stored with the old `watch` shape is skipped when schedules are listed and runs nowhere; the coordinator logs it once at start.

### API

| Call | Body | Notes |
|---|---|---|
| `POST /api/v1/schedules/preview` | `{spec}` | Up to three future UTC milliseconds |
| `POST /api/v1/chats/:chatId/schedules` | `{prompt, spec, confirmed:true, requestId}` | `requestId` (8–80 of `[A-Za-z0-9_-]`) makes a retry safe: same id + same body returns the schedule made (`200`, `replayed:true`); same id + anything different is `409` |
| `POST /api/v1/schedules/:scheduleId/enabled` | `{enabled}` | Pause or resume; an expired one-time schedule cannot be re-enabled |
| `POST /api/v1/schedule-proposals/:proposalId/decision` | `{approved}` | Decides a persisted proposal once |
| `POST /api/v1/schedules/:scheduleId/edit` | `{prompt?, spec?, expectedRevision}` | A newer edit is `409`; a paused schedule stays paused; identical content returns `changed:false` |
| `POST /api/v1/schedules/:scheduleId/delete` | `{expectedRevision?}` | Cancels the pending occurrence; Undo restores the same id and requester, paused if its moment passed |
| `POST /api/v1/schedule-changes/:changeId/decision` | `{approved}` | Applies every change or none; any schedule changed since settles the card `stale` |
| `GET /api/v1/bots/:botId/schedules` | — | A bot's schedules, pending proposals and pending changes, from the conversations the caller may see |

## Continuations

### A settled result re-enters the run that asked

Every asynchronous external result is a continuation row keyed to `(chatId, kind, referenceId, rootRunId, deadline)`: a worker job, a native approval, a policy card, a credential card, a To Do operation. A short tick finds the settled ones and re-enters the conversation as `source:'internal'` with request id `action-result-<kind>-<id>` or `native-result-<id>`. Admission re-validates the root and the deadline of the slice that asked.

Payloads are bounded: 16,000 characters for a job result, 24,000 for an action result, and a terminal job result is capped at 60 KiB. A result that settles while its task is still open starts the task's next slice on the same root, whatever kind it is: a job, a native approval or an answer to a card (D-689). Only a result whose task has ended is late: it keeps its output for inspection and starts no turn.

### What was blocked carries on when the block is removed

A request that stopped for something only the person can give does not need a second request (D-720). It ends `blocked` or `ask`, its root stays open, and the event below starts its next slice on the same root.

| What it stopped for | What starts it again |
|---|---|
| An answer to a card | The answer (D-689) |
| A credential | The credential card is saved ([20](20-credentials-and-vault.md)) |
| A connector that is signed out | The connector's failure is cleared: by the nightly read, or by **Check again** on its row, which makes one real read (D-667, [14](14-tools-and-connectors.md)) |
| A computer of the person that is offline | The computer is seen again |

Three rules bound it:

- **The root of a blocked request stays open for 7 days.** After that the fix clears the failure and starts nothing. Spike S100 measures whether real blocked requests need a shorter time.
- **The resumed slice posts no "I'm back".** It posts the result, as the third message of the same request (D-660).
- **Leaving does not stop a request.** Closing the app, losing the connection or ending a voice session stops nothing (D-681). Only Stop does.

### Scheduled tasks continue across up to four slices; wakes and inline calls keep one slice

An initiative wake and an inline teammate call each have one execution slice (D-689): 10 minutes and 50 tool calls, which an inline teammate call shares with its parent (D-417). A scheduled task occurrence continues cleanly across up to 4 execution slices (`MAX_SCHEDULED_SLICES = 4` in `server/conversation/turn/run-slices.ts`) without falsely firing `outcome_repair` on intermediate `slice_budget` boundaries (D-1250), and a background teammate task (`mode: 'background'`) gets its own slices under the caller's root (D-795). Necessary credential inputs and question cards (D-773) and eligible unattended approval cards (D-793) wait in the attention list without expiring when the slice ends and resume under the same root when answered. After an execution slice's deadline passes for an in-flight worker job:

- a native result becomes `needs_review` and is never delivered;
- an expired job continuation becomes `expired`.

Both are typed outcomes, shown in the conversation, not silent losses.

A task has no such ceiling. Its root outlives each slice ([A task runs in slices under one root](#a-task-runs-in-slices-under-one-root)).

### Approval continuation, and why its answer is not consent for anything else

A decided card settles and continues the run that asked. In a task or an eligible unattended wait (D-793, D-906), an answer that arrives after its slice ended starts the next slice on the same root, and a card that expires leaves the request waiting, never failed (D-689). The release is fenced by Stop, cancellation, expiry, a changed lineage, a policy Deny and a responsibility revision bump — any of which makes the continuation ineligible rather than partially applied. The submission's provenance is `internal`, so a card's answer can never be read as a new owner consent, a new grant or a new destination.

A card is one object: single use, bound to the exact action and the state revision, idempotent on a repeat, with a payload of at most 16 KiB (D-449) and at most 100 pending globally, refused at the limit with `approval_backlog` (D-451). Necessary credential inputs and intent question cards have no response deadline and survive run completion or restart (D-773); ordinary tracked conversation questions (`conversation_requests`) expire automatically after 7 days and can be dismissed in one click from the composer status bar (D-1250); eligible unattended approval cards wait in the attention list and resume on approval (D-793); a computer command's card waits at least thirty minutes (D-479). [19](19-approvals.md) owns how long each card kind waits. Any rule, flag or access change invalidates pending and approved cards, and the bot resubmits (D-342).

## Request understanding and acknowledgements

### One acknowledgement, then the real model

While a capable model prepares a request, the person sees one line: "I understand you want … I'm thinking it through." Preparation is not a confirmation step and adds no round trip; it removes one (D-187). It is off until the person chooses a model for it, because a full brief takes several seconds and choosing a model is choosing that wait (D-567). The line is the acknowledgement, and it is not a message of its own: the bot's plan sentence takes its place, so the person sees one first message, never an acknowledgement and then a plan (D-686).

- Both the acknowledgement and the understanding are foreground utility calls on the metered path, keeping the **original admitted run id**, so their cost lands on that request and is billed as `acknowledgement` and `understanding`.
- The acknowledgement reads only the request and uses a small model from the account's own plan, or its Dreaming choice when it has no plan (D-1135). Recognisable credential syntax is withheld by an excerpt filter (`safeExcerpt`).
- The understanding reads the private context the executor would get (about you, recent work, unfinished work) plus the latest words, and runs on the account's own `understanding` choice, never another job's model. With no choice, no understanding call is made and nothing is spent (D-567).
- One bounded budget applies **per request revision**, one attempt (20,000 ms, never past the run's deadline), and a failed revision is not prepared again on its later tool rounds. A newer accepted steer is a new revision. Measured on 11 November, a full brief took 5.9–9.2 s on Claude Opus 5.5 and 3.0–4.6 s on Claude Haiku 5.5 with reasoning off (D-567).
- A greeting or a simple question stays short and never gets a brief.

### The brief is advisory, and the person is never asked to confirm it

A validated understanding becomes one `request_brief` section, block 13b in [06](06-the-conversation.md)'s order (D-507), containing only a whitelist of fields: the `assessment` (`complexity`, `intelligence`, `executionPriority`) is excluded from the chat model's brief and used solely by the runtime (`server/conversation/prompt/prompt-input.ts`, `server/runtime/wire/providers.ts`) to elevate per-run reasoning from default `'medium'` to `'high'` on complex/depth turns. It escapes `<` so it cannot close its advisory fence. The person's actual words stay authoritative and the executor is told never to ask them to confirm the interpretation. Uncertainties are advisory for the selected model, not a question for the person.

Once the brief exists the holding line becomes a `Plan: …` projection built from its three or more concrete steps, or from the distinct asks of a multi-part request. It costs no extra model call, a simple request gets no plan line, and the first real output, Stop, a share change or completion removes it. The projection stands where the holding line stood, so it adds no message (D-686).

Preparation is cancelled on Stop, completion, a share change, a newer steering input and the deadline. Execution is never aborted by preparation, and an unavailable choice, a timeout, a provider failure or an invalid brief never invents a brief: the selected model answers directly and the failure is logged. Off is not a failure and logs nothing.

(Q46: one bounded budget per request revision; D-567 sets it to 20,000 ms for a chosen model)

## Recaps and the first-turn brief

### A recap is 80 words; a brief is 350

A **recap** is 2–4 sentences, about 80 words, built from the newest 24 entries or 6,000 characters of its conversation. Recaps run on the person's Dreaming model, billed to them as dreaming (D-1135), at settle, after 30 idle minutes, and in the nightly pass. The sweep runs every 10 minutes over conversations idle for 30 minutes, at most 5 per sweep.

A **brief** is at most 350 words, built from at most 3 of the owner's own private conversations with that bot and at most 3 knowledge notes, and stored once per conversation in `chat_briefs`. It is a system-prompt section, not a transcript entry, so sharing the conversation later hands over no other conversation's recap. A recap kept from before a conversation was shared is dropped from briefs. The brief is block 10 in [06](06-the-conversation.md)'s prompt order and appears on a first turn only (D-222). It is not a member of the 6,000-token hard total, and it yields if a first turn would cross it (D-413).

### Open work never depends on a summary

The brief is context, never state. Constraints and work items are injected from their own stores as their own blocks, because a summariser asked to remember open work is a single point of failure (D-163, D-388). If a compaction or a failed dream loses a summary, the ledger still knows what is owed.

## Typed failures

### One fixed list, read by three surfaces

Every failed run, job and delivery carries one reason from a fixed list. A double send is the failure that matters, and a person needs one plain reason rather than a stack trace. The doctor, the interface and the bot all branch on the same field (D-392).

| Reason | `retryClass` | Retried automatically |
|---|---|---|
| `rate_limit` | `transient` | Yes: +1 min, +5 min, +30 min |
| `outage` | `transient` | Yes: the same ladder |
| `worker_offline` | `transient` | No: a job waits for its computer, and nothing retries a job |
| `not_entitled` | `transient` | Yes: +30 min, +2 h, +6 h; then `gave_up` |
| `unavailable` | `transient` | Yes: the slow ladder |
| `quota` | `quota` | No (D-392, Q100) |
| `credits` | `quota` | No |
| `cap` | `quota` | No |
| `overall_cap` | `quota` | No |
| `authentication` | `auth` | Never |
| `invalid_request` | `config` | Never |
| `refusal` | `config` | Never |
| `cancelled` | `config` | Never: a person stopped it |
| `context` | `config` | Never; compaction handles it |
| `unknown` | `unknown` | Never |

The registry in `contracts/display/failure-reasons.ts` holds every code of all three families with its class, its plain sentence and its one fixing step, and [27](27-doctor-observability-and-evals.md) lists them by class (D-955, D-956).

A class is "retryable" only when elapsed time inside the case's 24-hour window can heal it. That is the test that keeps `authentication`, `invalid_request` and `overall_cap` off both ladders: retrying them three times spends money to learn what the first failure already said.

### The three rules that override the table

1. **A reply whose tools may have changed the world is not retried** (D-808). In a direct reply, recorded replay-safe local tools do not block retry. A read label alone does not prove that replay is safe. See [the Doctor's checks](27-doctor-observability-and-evals.md#what-the-doctor-never-retries).
2. **An unknown outcome is never re-sent.** It becomes `needs_review` and is shown as such. Reconciliation lists what exists; it never replays (D-294, D-392).
3. **A superseded thing is closed, not retried.** A failed hand-off that a later hand-off replaced is closed `superseded/later_handoff`, and it leaves "Didn't finish" instead of asking the person to act on a dead failure.

### Where each failure lives

| Failure | Recorded as | Visible as |
|---|---|---|
| A run | `run_failures(runId, kind, provider)` | A named failure row, once, with Retry only when it is the latest reply |
| A job | `execution_jobs.reasonCode` from the closed list in [27](27-doctor-observability-and-evals.md) (D-466; today free text in `execution_jobs.reason`), status `failed` or `needs_review` | `needs_review` appears in the attention list; a definitive failure does not |
| A continuation | `expired`, `needs_review` | The typed outcome on the card or result |
| A schedule occurrence | `blocked`, `missed`, `suppressed` with a reason | The Schedules row and the occurrence's history |
| A watch check | A failure counter and its backoff | The watch row in the Work tab |

The doctor owns the retry ladder and the deterministic decision about whether a failure heals ([27](27-doctor-observability-and-evals.md)). Closed doctor cases are kept 90 days and audit rows 365, pruned nightly; an open case is never pruned (D-037).

> (Q100: a quota, credits or cap failure is not retried on either ladder)

## What this looks like in the room

### The colleague keeps working and speaks when it matters

The design concept is a quiet room with living colleagues: calm Graphite chrome, and colour and motion belonging to the bots (D-080). Work and autonomy have to be invisible in that room. A person should never see a scheduler, a queue, a backoff curve or a ledger revision. They should see a colleague who was working, who stopped to ask one thing, and who told them the one thing that changed.

What the eye lands on first in a conversation is the status line: face, name, what the bot is doing or waiting on, elapsed after 10 seconds. Everything this document specifies feeds that one line and the few messages under it. What recedes is everything else: the item's revision, the next check time, the evidence, the fingerprint, the failure class.

### The status line is the whole status

| What the bot is doing | The line says | Where it came from |
|---|---|---|
| Running a person's turn | A short verb phrase and elapsed time | The run |
| Waiting on a decision | What it waits for, in the person's words | The pending card or `ask` outcome |
| Waiting on something that is not a decision | The person, condition or time named on the item | `waitingOn` |
| Blocked | What blocks it, and the one action that unblocks it | `blocked` with its reason |
| Idle, with open work | Nothing. The Work tab holds it | The ledger |
| Idle, with nothing open | Nothing at all | Silence |

The last two rows matter most: open work the bot is not currently doing must not look like activity, and a bot with nothing to do must not manufacture a line to fill the space.

### A wake or schedule result arrives as a message, and nothing else moves

A wake or schedule result is an ordinary bot message ([What a bot says during a task](#a-wake-or-schedule-result-is-an-ordinary-message)). It arrives under the status line, and the status shifts from working to its resting state in the same frame. Nothing bounces, nothing counts up, nothing pulses a second time.

### Waiting, blocked and working look different, and they must

- **Working** is a live thing: the face is animating, the elapsed time is counting.
- **Waiting on you** is still, with one accent dot and the exact question. It is the only state that adds to a badge.
- **Waiting on the world** is still and unbadged. It says what it waits on and when it will look again, e.g. "Waiting for the bank statement · checking Thursday".
- **Blocked** is still, with the reason in plain words and one action: "Blocked: the reply needs a receipt I can't find · Open item".
- **Failed** is the only state with a warning colour, once, named, with the reason in plain words and no global alarm.

### The Work tab

The panel's Work tab is the ledger, read in the order a person thinks: the item that is waiting on them first, then what the bot is doing, then what it is merely holding. Each row is one line: the title, the status word and the next action. The done-when condition, the next check time, the authority and the evidence sit behind one disclosure. Watch rows read as sentences: "watching example.com · checked every 10 minutes · last changed Tuesday".

A row whose item's newest wake or job failed shows one line in plain words from the registry, with its age and the one step that fixes it, under the title; the line goes when a later check ends well (D-1025).

The empty state is one line and an offer, never a dashboard: "Nothing open. Ask {bot} for something that takes more than one visit." A closed item keeps its evidence and its closing reason, so the list is also the answer to "did it actually finish that".

### Schedules read as sentences

A schedule row reads the way a person would say it: "Daily at 14:00 · Europe/London", "Every 30 minutes, weekdays, 09:00–17:00", "When example.com changes (checked every 10 minutes)". The row shows the next run and a pause switch. There is no cron expression anywhere in the product.

Editing opens a sheet that previews the next three runs, and saving sends exactly the previewed spec. A paused schedule stays paused after an edit. A schedule removed under an open editor keeps the draft with "This schedule was removed." and offers Create as new or Close.

The copy that matters, taken from the decisions where it already exists:

- "Couldn't pause this schedule." followed by Try again.
- "This schedule was removed." in the editor, with Create as new or Close.
- "Send this in the group." on a group's backing conversation.
- "This scheduled run read outside content, so it cannot open an ungranted external destination on its own. Review the queued request or approve the destination in the chat." (Connected own-account reads, declared-use vault reads, verified-public lookups and bot-owned computer browsing pass automatically without hitting this refusal, D-763, D-912, D-914.)

A blocked occurrence still needs one sentence of its own, in that voice: who can no longer receive it and what the person can do now. That is copywriting at the design gate, not a decision.

Every refusal says why and offers the action that works now. No state offers a fix only the workspace owner can apply (D-014, D-173).

### The threshold, in the one place it appears here

An unattended act that needs a permitted crossing queues the threshold card in the attention list exactly as an attended one does, with one clause stating that the run was unattended so the person knows why they were not asked at the time (D-793). What a settled card leaves in the conversation is one of the three outcomes in [19](19-approvals.md). Approval resumes the waiting step under the same root after rechecking current authority; independent authorized work continues while the card waits (D-793, D-917).

## Limits

### A limit needs a reason, and reaching one never ends the work

A limit on a bot's work stands only for one of three reasons (D-680):

| Reason | What the limit is | Example |
|---|---|---|
| Money | The person's own spend limit, set by them | The monthly search limit; the overall monthly limit |
| Safety | A bound on what a stranger can cause, for a property that the blueprint names | 12 wakes an hour from arrivals; 20 standing actions for one wake |
| Physical | A page of results, never a refusal | 50 messages for one read, and the tool reads on from there |

A number that has none of these reasons is removed. So there is no limit on page reads and no limit on how many new items a request creates. Many creates are clutter, not a leak, and the Library deletes everything one request made ([14](14-tools-and-connectors.md)). A slice's tool budget does not bound a task, because the work goes on in the next slice. A loop is stopped by the stall guard, as any loop is.

Reaching a limit never ends the work and never tells the bot to stop. The result names the next step: another route, a later time, or the person's decision (D-675, D-680).

No bound on reads remains. A search result is a given address however many the request reads, also when the request holds private data (D-714). Which results a bot opens can signal a few bits to an outsider, and BK accepted that rather than a bound. [18](18-trust-and-egress.md) owns the rule.

Monthly spend caps (`cost_caps` for `web_search` and `overall`) govern search cost rather than per-reply or per-request search count limits, which were removed by D-913 ([14](14-tools-and-connectors.md)). When a monthly spend cap is reached, the result says so and the bot goes on with page reads and its own browser.

### Every limit, with its reason

| Thing | Limit | Reason |
|---|---|---|
| Active work items per bot | 50 | Physical: one bounded ledger for each bot (D-163) |
| Work items in `<open_work>` | 12, or 5,000 characters | Physical: the prompt. The block says so when the list does not fit, and `work_catalog` reads the rest |
| Work item text | title 120, kind 40, done-when 500, next action 500, waiting-on 200, evidence 2,000, dedupe key 120 | Physical: one row and one prompt line |
| Wake loop | 60 s, 5 items per tick, 15-minute backoff | Money: parallel wakes multiply model spend when nobody is watching |
| Watches per bot | 20; one per open item | Physical: each watch is a probe on the coordinator's tick (D-166) |
| Watch interval | 5 minutes to 1 day | Physical: the probe tick |
| Watch probe | first 512 KiB, 20 s timeout, 3 redirects, 4 checks per tick | Safety: the probe cannot be used to read the private network, and each redirect is checked again |
| `<watches>` block | 4,000 characters | Physical: the prompt |
| Watch failure backoff | 15 minutes doubling to 6 hours | Physical: an unreachable page is not probed in a loop |
| Arrival wakes | one for a watch in each interval; 12 for a bot in an hour (D-495) | Safety: anyone can cause an arrival |
| Standing actions | 20 in one wake; Undo for 30 days (D-572) | Safety: a stranger's mail can cause one |
| Schedules per workspace | 100 | Physical: one scheduler tick (D-169) |
| Occurrences per tick | 100, on a 2 s tick | Physical: one scheduler tick |
| Schedule late threshold | 24 hours | Safety: a stopped coordinator does not replay a day of missed work (D-169) |
| Interval minimum | 5 minutes | Money: each occurrence is a model turn |
| Constraints | 1–300 characters, 20 active, 3,000-character block | Physical: the prompt |
| Continuation payload | 16,000 characters (job), 24,000 (action), 60 KiB terminal result | Physical: the context window |
| One slice | 10 minutes (D-134), 50 tool calls shared with children (D-417) | Physical: the size of one run. It bounds no task: a person's request and a mandated goal go on in the next slice (D-681, D-689) |
| Page reads | no limit | Removed (D-680, D-714 — including search-given reads on private requests) |
| New items one request creates | no limit | Removed (D-680) |
| Web searches | monthly `web_search` and `overall` spend caps per account (`cost_caps`); per-reply and per-request count limits removed (D-913, [14](14-tools-and-connectors.md)) | Money: monthly spend cap governs search cost without capping multi-step research |
| Mandate | a spend limit; an end date, 7 days by default and set by the person on the card (D-571, D-688, D-794) | Money: the spend limit. Safety: the end date, because no capability is without an end |
| Mandate minutes in a day, and slices | no limit | Removed (D-688) |
| Stall guard | 3 slices or nudges with no change, then `blocked` (D-575) | Money: a loop with nobody watching spends and achieves nothing |
| Resume nudge | once in a run, when 2 minutes and 10 tool calls are left (D-573) | Physical: the nudge needs room in the slice. With less room the work goes on in the next slice |
| Question reuse | an answered question is not asked again for 90 days (D-574) | Not a limit on work: it is the time an answer is used again |
| Request preparation | off until chosen; one budget per revision: 20,000 ms, one attempt (D-567) | Money, and the person's wait: choosing a model is choosing that wait |
| Recap | 2–4 sentences, about 80 words, newest 24 entries or 6,000 characters | Physical: the prompt |
| Brief | 350 words, 3 conversations, 3 notes, first turn only | Physical: the prompt |
| Card | 16 KiB payload (D-449), 100 pending globally (D-451) | Physical: one card's payload, and one queue of cards |
| `ask_user` | one question of 500 characters, 0–3 suggestions of 200 | Physical: one card holds one decision |

## Spikes and questions

Every product question (Q) named here is decided in [32](32-open-questions.md) under D-480, and where this section says "assumes", that is the decision. The spikes (S) are still open.

- (Q46: one bounded preparation budget per request revision)
- (Q100: a quota failure is not retried)
- (spike S59: a wake and a person's message arriving in the same second)
- (spike S81: a goal run that reads a hostile page stays inside its mandate)
- (spike S82: the resume nudge continues the right item and repeats no finished step)
- (spike S83: evaluation metrics and optional `kind`/`tried` metadata cut unneeded questions without blocking legitimate questions; D-790 keeps `kind`/`tried` optional)
- (spike S84: every standing action can be undone through its own tool)
- (spike S60, answered from the code on 2026-11-11: a page that changes behind an unchanged validator is an accepted blind spot, D-505)

## Bots investigate, use granted access and wait for answers

Give a bot the outcome you want. Bots assume tasks are solvable within their real tools and boundaries, inspect their full tool list (including connected apps, web/research tools, their own isolated Linux computer and browser, CLIs/scripts, helpers and teammates), chain tools creatively, and pivot on dead ends before stopping (D-916).
Before asking for an account detail or everyday personal/travel/schedule/weather context, the bot checks relevant conversation history, saved knowledge, connected email, calendar, To Do, Home Assistant and weather (D-913).
An address found in a subscription notice is ordinary task data. The bot must distinguish the mailbox account from the notice's sender.
A failed search does not establish that no record or subscription exists. Conflicting evidence requires one focused question.
When the person's own records give a likely value and a wrong try is harmless, such as a login email that only sends a code, the bot tries it and says where the value came from (D-777).
It confirms first when a wrong value could send, buy, change, delete or lock something.

Necessary questions and credential inputs wait until answered, cancelled, withdrawn or invalidated by a relevant change. While a question or credential request waits, the bot continues independent authorized work rather than halting the whole task (D-917).
Run deadlines bound execution, not the time you have to answer. A restart or two-week delay does not require a replacement input card.
An answer resumes the original task once. Stop cancels the wait. Current permissions and state still apply when work resumes.
An expired authorization, stale action or past one-time event is different from missing information the task still needs.

The shared execution principles live in `bot-operating-principles.ts` and enter every normal bot context immediately after `DATA_NOT_INSTRUCTIONS` in `server/runtime/prompt-sections.ts` (D-916).
Direct, continued, delegated and scheduled bot work use that contract. Isolated public research retains its narrower public-only contract.
Tool descriptions explain mechanics. They must agree with the shared principles rather than add separate autonomy rules.

### Check the principles through behavior

Run the credential and waiting controls with Node 24:

```sh
agent-work run -- node --test test/computers/secret-fill-card.test.ts test/conversation/user-request-lifetime.test.ts
```

The waiting control restarts the real coordinator and answers after a controlled two-week jump. It checks one continuation on the original task.
The fill controls check repeated fields, unattended work, wrong destinations, revoked scope and secret redaction.

Record the synthetic discovery cases with the existing subscription model:

```sh
agent-work run -- node evals/replay/record.ts AU-55 AU-56 AU-57 AU-58
```

These cases exercise actual mail discovery and search transports with synthetic headers.
They check a discoverable account, ambiguous subscriptions, a failed search and a login email tried from About you. They never search a real mailbox or cancel a real subscription.

## Open work in practice

A bot's open work is one durable ledger shared across its private chats. It exists so a scheduled check in one chat can pick up a task opened in another, record what happens next, and close it only when the done-when condition is true.

### What you can do now

- Ask a bot to remember a piece of unfinished work. It should open a work item with a done-when condition, a next action and an authority level.
- Open the bot panel and choose **Work**. You see every open item for that bot, including items opened in other private chats.
- Ask the bot to update the item, set it to waiting or blocked, or close it with evidence.
- In a scheduled or multi-step run, the bot ends with a run outcome: continue, wait, ask, done or blocked.

The ledger is read-only in the panel. The bot is the writer.

### What the bot has

| Tool | What it does |
|---|---|
| `work_catalog` | Reads all active work items and visible enabled schedules (`activeSchedules`) for the bot. |
| `work_open` | Opens a durable item with `doneWhen`, `nextAction`, `authority` and an optional `dedupeKey`. |
| `work_update` | Updates one item at its exact revision. Moves it to open, waiting or blocked. |
| `work_close` | Closes it as done with evidence, or cancelled with the reason, and returns any visible enabled `activeSchedules` with a reminder to pause or delete a driving schedule via `manage_schedule`. |
| `run_outcome` | Records how the run ended and advances or closes the linked item. |

### Status and authority

**Statuses:** `open`, `waiting`, `blocked`, `done`, `cancelled`. Active items are open, waiting and blocked.

**Authority:** `read`, `draft`, `act`, `ask`, `handoff`. This says what the bot may do on the item. It is not a permission grant; Botroom policy and your decision rights still apply.

**Done requires evidence.** The bot cannot close an item as done by saying it is done. It must record the evidence that the done-when condition is true. A cancelled item needs the reason.

**A run's `done` is checked against your request.** A directly requested sheet or page needs a successful original-root receipt or independently checked reopened contents (D-915). A URL alone is insufficient. When you ask it to compare or choose, `pick` names the recommendation. A leading caveat does not block completion (D-787). If authorized verification or follow-up remains, take the next step (`continue`) or `wait` on pending results; end `ask` or `blocked` only when person input is needed or an unresolved obstacle stops progress (D-917). Scheduled, wake and delegated runs do not inherit an unrelated direct request. The Work closure candidate checks a journal-bound artifact item even from a later wake root. `conversation/turn/done-check.ts` owns the structural checks, and `runtime/artifact-completion.ts` checks artifact evidence.

**Waiting and blocked need a reason.** A waiting item names the person, condition or time. A blocked item names what is blocking it or the next action.

### Closed items stay closed

If `run_outcome` names a done or cancelled item, a new command refuses the whole change.
The item and the run's earlier outcome stay unchanged.
To record only the run's outcome, omit `workItemId`.
An exact operation replay returns the saved result after current scope and run checks.
It does not change the item again.

The lifecycle definition lives beside its owner in `work-items.machine.ts`.
Existing SQLite rows and action receipts remain authoritative.
The [authoring handbook](33-state-machines.md) defines the state-machine convention and recovery rules.

### The prompt block

When the bot has active items, its private requests carry a bounded `<open_work>` block with the item id, revision, title, status, done-when, next action, waking time, waiting-on and authority. The block is data, not instructions or permission. The bot updates items with the exact revision, so a stale update cannot overwrite newer work.

### Privacy and limits

- The ledger belongs to the bot owner and is visible only in that owner's private chats with the bot.
- Group chats never expose it.
- At most 50 active items are listed; the prompt carries at most 12. The rest are available through `work_catalog`.

### Example

> **You:** Remind me to reply to Octopus about the smart-meter appointment.
>
> **PA:** I opened a work item: reply to Octopus, done when the reply is sent. Next action: draft the reply. Authority: draft.

Later, in a scheduled check:

> **PA:** I drafted the Octopus reply. The item is waiting on your approval to send. [run outcome: wait]

`Work` in the bot panel shows the item, its done-when condition, next action and waiting-on until it is closed with evidence.

### What is not included

- Schedule event triggers. Schedules still run on their existing cron/interval shape.
- Typed mail, calendar or To Do write tools. The next rung is a general computer action surface; typed connectors are optional accelerators, not per-app milestones.
- Owner editing in the panel. The bot closes the item; you inspect it.

### Watching one page

A bot can attach one public https page to one open item with `work_watch`. A model-free probe reads the page on the interval the bot chose (5 minutes to a day) and compares a fingerprint: the server's ETag or Last-Modified when it sends one, otherwise a hash of the first 512 KiB. The first read is a baseline and never wakes the bot. Only a moved fingerprint starts a change wake in a hidden task thread, and the bot must read the page itself before acting.

- One watch per open item, at most 20 per bot. A closed item keeps none.
- Only public https pages, no credentials in the URL. The probe pins DNS to a checked public address and re-checks every redirect, so the coordinator cannot be used to read the private network.
- A failed check backs off from 15 minutes up to six hours and never wakes the bot.
- A change wake says only that the fingerprint moved. It never claims what changed.
- This is not a schedule event trigger, a webhook or an authenticated feed. Private repositories and mail need the bot's existing tools, not a watch.

`work_catalog` and the Work tab show the page, its interval, when it last changed and any failed checks. The prompt block `<watches>` is bounded data.

### See also

- [Constraints](10-memory.md#constraints-in-practice) for a durable rule that can also stop one schedule.
- [Bounded helpers](08-helpers-and-delegation.md#bounded-helpers-in-practice) for a large read that returns one report.

### Verify it

```sh
node --test test/work/work-items.test.ts test/work/watches.test.ts test/work/watch-runtime.test.ts
node --test --test-name-pattern="work ledger|run can record|later tool outcome" test/runtime/runtime.test.ts
cd web && npx vitest run test/panel/panel.test.tsx && npm run typecheck && npm run build
```

### Waking itself

A work item can carry a next check time (`nextActionAt`). A 60-second wake loop starts a hidden task thread when it is due, runs the bot there, ends with `run_outcome`, and returns an automatic “Wake result” to the desk. The task thread never appears in the roster, the desk or the attention list.

The clock is no longer the only trigger: a declared URL watch on an open item can wake the bot when the page moves. A general change stream is still not built. See [autonomy wake](../delivery/autonomy-wake-20261106.md) and the [watch delivery record](../delivery/work-watches-20261106.md).

The release record is [autonomy rung 2](../delivery/autonomy-rung2-20261106.md). The design rationale is [agent autonomy](../research/agent-autonomy.md).
