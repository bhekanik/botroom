# 19: Approvals

> **A fill follows the vault grant (D-773).** No per-fill card is shown and a fill does not expire with its slice: the grant's account, bot and declared host authorize it. Necessary questions and credential inputs stay open across run timeouts and restarts. A card, grant or input described below as expiring at the end of a run is read with that. See [the operating principles](07-work-and-autonomy.md#bots-investigate-use-granted-access-and-wait-for-answers).

> **Bot-owned computers follow D-763.** A bot browses public HTTPS sites and acts on its own computer under `egress:public-web` and `block_private` without site grants or routine action cards. Controlled or protected allowlist profiles and paired personal desktops keep their separate boundaries, named explicitly below.

An approval is the card a bot stops on when something is about to cross out of the room. It names the effect in Botroom's own words, shows the evidence for it, and carries one honest line about what the card cannot promise. The bot's own sentence of intent appears only as a quoted line, "{bot} says: …", because a bot's account of its action is data and can differ from what runs (D-666). The person answers once, with the exact action in front of them, and the run continues or it does not.

The product target is fewer, better approvals, not a better approval dialog (D-323). Everything here exists to make a card rare: containment removes the action, labels make the decision precise, a grant answers a repeat question once, and only the ambiguous remainder reaches the person (D-324). Measured against that, a card that appears often is a defect in the layers above it, not an invitation to restyle the card.

The trust boundary itself is in [18](18-trust-and-egress.md): labels, sinks, the seven-sink catalog, the decision order, the egress proxy and the auto-review table. This document is the object the person sees, its lifecycle, the rules that keep it rare, and the ledger it writes.

## A public brief crosses once before research starts

D-761 checks public-research briefs automatically. A public-only brief runs without a card. A private, uncertain or failed check uses D-755's existing typed-tool card for `public_research` and names the concern. The card shows the whole brief and says that all its text can go to public websites. The approval binds the exact brief hash, owner account, bot, parent chat, request root and expiry. It has one use and no persistent grant. A changed brief needs a new check. Stop, expiry, replay and a different owner or root cannot reuse the approval.

After that handoff, ordinary public site visits need no host-grant cards. The separate research model has no private context or tools. Its findings return as untrusted data. Sends retain their own checks. See [the operating contract](../computers.md#public-browsing-can-use-a-separate-clean-home). The card UI is unchanged. [The live design gate](../delivery/verification/public-browsing-20261114/result.md) passed at three widths in both themes, with keyboard focus and reduced-motion checks.

## The layers must do the work, and a card is the last line

Approval is last for a reason. A person evaluating fifty prompts stops evaluating them; published measurements put approval rates at 93–97% with about 13.6% of planted dangerous commands caught, falling to roughly 5% detection after fifty prompts (D-323). Approval is the one layer that degrades with use.

So the order is fixed, and each layer is asked before the card (D-324):

1. **Containment** removes the class of action. No shell on a `protected` executor, no raw typing near a credential, no route out of a bot computer except the proxy (D-335).
2. **Labels** decide what kind of thing this is: what the run read, what would leave, and how sensitive it is (D-325, D-326).
3. **Capabilities** answer the question once, for one bot or all of one account's bots, one sink, one destination, one data class and one expiry (D-328, D-475).
4. **A card** handles what is left: the first crossing, the opaque command, the native request, the setting change nobody predicted.

A rung is judged on whether it moved work up this ladder, never on whether its card looked better (D-324).

## What never reaches a card

These acts raise no approval card (D-676, D-761, D-763, D-773, D-833, D-912, D-914):

- a bot's own computer starting, working, browsing public HTTPS sites under `egress:public-web` and `block_private`, and pausing (D-682, D-763);
- a typed read of an account or home service the person connected in Settings (`ownAccount: true`), while the run holds no vault `secret` (D-912);
- a single-request `curl -q --noproxy '*'` GET/HEAD with inline `{{secret:name}}` to a host every referenced secret declares in `use.hosts`, on Full access while the run holds no vault `secret` label (D-914);
- a public lookup (`web_search`, `weather`, `convert_currency`) or home `web_read` on a non-secret run (`server/policy/home-read-exemption.ts`, `server/policy/tool-decisions.ts`), or a `public_research` brief that passes D-761's public-data check;
- own-account connected writes (`google_docs_*`, `google_sheets_*`, `google_calendar_*` without external attendees, `github_create_issue`) and `gmail_send` solely to the account's own addresses on non-initiative, non-secret runs (`server/policy/connection-writes.ts`);
- a read of an address that was given to the bot and not composed by it (including canonical `apex ↔ www.` and trailing `/` self-redirects, D-677, D-914), or a `web_read` of a non-given URL that returns `needs_browser` so the bot reads it on its own computer (D-833);
- a new private item in the person's own account, made by a create-only tool, and a later write to an item the same request created (D-678);
- a `secret_fill` on a protected profile whose current account, bot and declared host match the vault grant (D-773).

Given-address reads and create-only tools hold in a person's request, in a schedule the person approved and in a mandated goal, and never in an unmandated initiative run (D-690). The full rules and conditions are in [18](18-trust-and-egress.md#a-bot-asks-by-consequence-like-a-colleague). They are stated there once, and this document does not repeat them. Reason: a card that asks "may I read what you told me to read" teaches the person to press yes, and a person who presses yes without reading is the failure this document exists to prevent (D-323).

A task that needs something that does ask gets one task card, before the bot reads anything outside ("Task", below). A task that uses only the acts above skips `propose_task_card` and shows no card at all (D-912).

## A card is a door, not an alarm

The room is calm and the bots are the life in it (D-080). The threshold is its edge, and it becomes visible only when something is about to cross it (D-089). The card is that door: it opens in place, it says what is about to leave, and it settles by its outcome ("A settled card has three outcomes").

What the eye lands on first: the crossing and the destination. "ButlerBot wants to send" and "1 email to sam@example.com". That is the whole decision. Everything else on the card is evidence for it, in descending weight: the source line, the disclosure, the buttons.

What recedes: the header's face and time, the bot's quoted intent, the muted evidence lines, the exact action behind one disclosure, the quiet exact-allow line. On the settled record, everything recedes except the verb.

The micro-interactions that make it land (D-089):

- A 2 px line in `--primary` lights along the card's top edge for 240 ms, fading at the ends. This is the only motion a crossing gets.
- The card rises 4 px and fades in over 160 ms, keeps the reply visible above it, and takes focus so `1`–`3` work.
- Deciding closes it over 240 ms. What stays in its place depends on the answer: nothing, one short line, or a record ("A settled card has three outcomes"). Focus follows the line or the record that stays, never the page.
- Nothing flashes red. `--destructive` appears only for **Don't run** itself and for a real failure; an ordinary crossing is never a red banner.
- With the worker or the proxy down, the buttons hold and the card says so. The bot's face holds still.

Rare and legible is the whole design. One card at a time in a live conversation, and no second card stacked on a live one (D-093). A task that needs several crossings asks for all of them on one task card (D-664), so a queue of asks is the exception. When a bot does ask for several things, the oldest pending ask of any kind is the live card. Each later ask shows nothing at its place in the transcript, and one quiet line under the live card says "{n} more after this". When the live card settles, the next oldest ask becomes the live card in its own place, with the normal arrival motion; focus follows what the settled card left, as always. Nothing is dropped or denied for the person: each waiting ask keeps its own deadline, so it can expire unseen and then shows as its record ("Timed out, not run") at its place. Keys 1–3 reach only the live card, because the asks behind it have no element. The bot's row opens the live card, and its count stays the number of waiting asks; a link to a waiting ask (from the attention list or a push) opens the live card. Guided setup has no time of its own, so it always waits last and keeps its own "Setup continues after this" line (D-189). Under reduced motion there is no translation, no line draw and no scale: fades drop to 80 ms and height changes are instant (D-087).

The empty state is calm, not an empty dashboard. Settings → Safety with nothing granted says "Nothing can leave yet." with one quiet "How this works" link (D-089).

## One card component

Every decision in the app is one component, a variant and not a second card system (D-093). That includes policy approvals, the task card, native approvals, credential requests, schedule proposals, skill drafts, guided setup and preference changes. A dream digest is a row in the transcript, never a card (D-230, [11](11-dream.md)). A new card kind is a variant of this anatomy or it is not built.

### Anatomy

```
╭──────────────────────────────────────────────────────╮
│ ◖◗ DevBot wants to read               10:42          │  header: 20 px face, 13/500, time right
│ Read 1 web address                                   │  title 17/550: the classified effect
│ DevBot says: Check the build status                  │  the bot's stated intent, quoted and muted
│ GET https://api.example.com/status                   │  evidence: what would leave
│ From your mail · Private                             │  provenance: where the data came from, and its class
│ This computer has no hard egress boundary.           │  the boundary line, only when it applies
│ Your approval is the boundary.                       │
│ ▸ Show what would leave                              │  one closed disclosure
│ ▸ Show exact action                                  │  a second, for the raw action
│                [ Don't run ] [ Grant ] [ Run once ]  │  buttons, right-aligned
╰──────────────────────────────────────────────────────╯
        ↓ after Grant, 240 ms height settle, focus moves to the line
  You gave DevBot access to read api.example.com for 30 days · Undo
```

A shell card adds one more line under its buttons, and only for a local command:

```
│ Always allow this exact command for ButlerBot        │  quiet, local commands only
```

Tokens, from the design concept: surface `--card`, 1 px `--border`, radius 14, padding 16, the 4 px grid, Geist Sans for prose and Geist Mono for commands, hosts and audit rows (D-084, D-085). The card is as wide as the transcript column, at most 760 px. On a phone it is full width and the primary button sits on top (D-112).

Rules for the parts:

- **The header never names a program.** It names the bot and the crossing: "{bot} wants to send", "{bot} wants to run a command", "{bot}'s coding agent wants to act". Program names are evidence, not the decision (D-327, D-345). "{bot} needs your approval" is the fallback for a kind with no verb of its own.
- **The title is the classified effect**, in the registry's words, with counts: "Send 1 email", "Change the Sheet", "Write 3 files" (D-666). The server writes it from what the classifier typed, never from the bot's text. When the classifier cannot type a shell command, the command itself is the subject (see "Shell").
- **The bot's stated intent is one quoted line under the title:** "{bot} says: Send the invoice to Sam". It is the request's `intent`, one line, at most 90 characters, trimmed server-side, and shown only when there is one. It is text; a bot cannot put markup in it. It is never the title and never the subject of the record. Reason: on 12 November 2026 a record read "You allowed: Read only the Booking.com tab titles … without touching other tabs", and the command returned every tab's title (D-666).
- **Evidence is one or two lines.** What would leave, then where. No bullets, no tables, except the cell-level before/after of a connector write, which is the evidence.
- **The provenance line uses the words of the outside-content mark**, "From your mail", then the data class, so the card and the reply's mark read as one thing (D-089, D-673). Nerd view shows the names and counts, "Read: Mail 5 · Private".
- **The exact action is always a closed disclosure.** For a shell card the command is the thing being approved, so it is visible on the card body as well as in the disclosure (see "Shell"). For everything else, one disclosure holds the raw action and a second, one level deeper, holds ids and the byte count.
- **A message to a person is on the card body** (D-724). For a mail or a chat message the text is the thing being approved, as the command is for a shell card. The body shows every part that leaves: To, Cc, Bcc, Reply-To, the account it goes from, the subject, each body part, and each attachment's name, type and size. The text is plain and inert: no Markdown, HTML or link is rendered, nothing remote loads, and bidirectional, zero-width and non-ASCII-domain characters are made visible. A long text scrolls inside the card and is never cut. What is sent is byte for byte what the card showed, by the fingerprint rule below (D-732).
- **A card for a message to a person answers Send, Edit and Don’t send** (D-780). Ask the bot for a revision from the **⋯** menu. The menu only offers a grant when the existing policy allows one. The buttons table below is for every other card.
- **The rule line, only when the person's own rule caused the card:** "You asked to be asked: sends to anyone at example.com", with a link to that rule in Trust. A card that the built-in procedure raised has no such line. Reason: a person who set a rule months ago should see that the card is their own rule working, not the bot being cautious.
- **A pending card is a Tab stop.** `1`–`3` activate its buttons in visual order while the card itself has focus, with no modifier, no auto-repeat and never during an IME composition (D-093, D-101).

### The buttons

| Button | Tone | Where it sits | Meaning |
|---|---|---|---|
| Don't run | secondary, outlined destructive only on a send | left | Refuse this one action. The run continues with independent work; nothing is retried through another tool (D-345). |
| Grant… | secondary | middle, only when a grant is offerable | Open the grant sheet and, if confirmed, answer this action and every matching one until the expiry (D-328, D-376). |
| Run once | primary | right | Dispatch exactly this fingerprinted action, once (D-342). It is the primary, rightmost action because it is the narrowest yes, so the wider standing grant is never the default reach (D-532). |
| Always allow this exact command for {bot} | link, muted, on its own line under the buttons | below | Save one exact local-command rule (D-331). Local, non-egress commands only. |

Four rules about this row.

- **Never "Always allow", "Approve" or "Confirm".** The grant button says **Grant** and its sheet says what is allowed and for how long (D-089). One verb per meaning across the app; a credential card's "Save to vault" is a save, not a crossing, and is the one exception.
- **A veto is always one click and always first.** The cost of denying is lower than the cost of allowing, by position and by weight.
- **The quiet line is only for local commands.** It never appears on a send, a host read, a secret use, a folder rule, a rule-caused or level-caused ask, a command over 500 characters, or a command spanning several lines (D-331). It is offered only to the workspace owner, because command rules are the owner's (D-338).
- **A wasted card is worse than no card.** If the action cannot be scoped into either a one-off or a grant, the card offers only the one-off. A "Grant" that would authorize more than the card shows is never rendered (D-330, D-332).

### The boundary line

One muted sentence, present only when the answer is not a full promise. It is generated from the computer's containment record, never written by a bot, and it never overstates (D-335).

| Containment | Line |
|---|---|
| Owner's Mac, full-access shell, no proven sandbox | "This computer has no hard egress boundary. Your approval is the boundary." |
| Bot-owned computer (`egress:public-web`, D-763, default) | "This bot computer can reach public HTTPS sites and blocks your LAN, loopback and tailnet." |
| Controlled bot computer behind the allowlist proxy (opt-in profile) | "This controlled bot computer can reach only the hosts you grant and the addresses you gave it." |
| Bot computer whose browser runs without Chrome's sandbox, on a bot-computer step | "This bot's browser runs without its own sandbox. The container is the boundary." (D-380, D-655) |
| Native agent on a trusted host | "This runs as your own account on {computer}. Approving it is the review; it does not isolate your credentials." |
| Mac with a proven sandbox profile, if spike S20 passes | "This computer blocks other hosts. Grant a read to api.example.com or run once." |
| A `protected` executor | No line. There is nothing to disclose. |

The line is the difference between a boundary statement and a false belief. A card that hides what it cannot promise is worse than no card, because the person then approves on a wrong model of the system (D-335).

### The quiet exact-allow line

"Always allow this exact command for ButlerBot" saves one rule, on the server, before the run continues:

```
{ scope: "bot", botId, action: "computer_run", decision: "allow", command, exact: true }
```

The command is normalised for whitespace and nothing else. The rule clears only the identical whole line, for that bot only, on every Full-access computer, since rules carry no computer field (D-331). `env` then `env sh -c '…'` still asks; `time npm test` then `time npm test --watch` still asks.

A saved rule is a lasting change, so it leaves a line in both views (D-674): "You always allowed: {command} · 10:42", with Undo and a quiet "Manage in Settings → Safety" link. The line survives a refresh because the server marks the card `remembered` (D-342). The old link target, Settings → Computers, is rejected: command rules live in Permissions (D-098).

Removing the rule restores the ask and can widen authority, so a removal that must block future work is a Deny rule, not a deletion (D-331).

### A settled card has three outcomes

What a settled card leaves in the conversation depends on what was decided, and the rule is the same for every card kind (D-673, D-674). Other documents point here and do not restate it.

| Outcome | Default view | Nerd view, and the sheet "How was this done?" |
|---|---|---|
| A one-time allow: Run once, or any yes that lasts no longer than the request | No row. The person saw the card, and the work went on | The record: `✓ You allowed: submit Westbridge registration · 10:42` |
| A lasting grant, or another lasting change the person agreed to | One short line with Undo: `You gave DevBot access to read api.example.com for 30 days · Undo` | The same line |
| A denial or a block | The record: `✕ You denied: send to sam@example.com · 10:44`, or "Blocked by your rule: send to this recipient" | The same record |

Reason: hiding how the work was done must not hide what the person agreed to, or what did not happen (D-674).

The lasting-grant line:

- It names the scope as the grant sheet does: the bot, the crossing and destination, and the end. A controlled-profile or paired-computer read reads `You gave ButlerBot access to read api.example.com for 90 days · Undo`. A task grant ends `for this task`. A read with no expiry ends `until you revoke it`.
- **Undo** revokes at once and is recorded as the person's revoke. Settled capability cards carry server-derived `live` and `revoked` fields so the line stays undone across reloads and hides **Undo** after expiry (D-1205).
- A grant made in Settings needs no line, because the person made it there.

The record:

- It is one line under the card's anchor: a check or a cross, a verb in `--foreground/90`, what settled, and the time.
- Its subject is the classified effect, never the bot's stated intent (D-666).
- It carries the decision's consequences, not its mechanics: "You denied: send to sam@example.com", never "denied card 8f3a".
- An expiry is a denial by timeout, so `◷ Timed out, not run · 10:52` is a record too.
- A block is a step the bot itself tried and the policy stopped. A host that a page loaded by itself is not a block in the conversation; it stays in Settings → Safety (D-651).

`?card=<id>` scrolls to the line or the record and pulses it once. For a one-time allow in the default view it opens the request's sheet at that record. The Trust tab, the Trust ledger and Settings → Safety are the same in both views, and the audit row is written for every outcome.

### Never on a card

No score, no badge, no red "untrusted" marker, no permanent banner, no modal asking "are you sure" on top of the card, no second notification channel, and none of the words "taint", "lethal trifecta", "policy revision" or "fingerprint" (D-345). The raw command, the ids and the byte count live behind one more disclosure. A card is not a place to explain the architecture.

## The eight card kinds

Each kind is a variant with its own copy and its own buttons. The kind determines the sink and the data class ([18](18-trust-and-egress.md)); it never determines a program-specific exception (D-327). A pending card of any kind shows the same in the default view and in Nerd view (D-674).

| Kind | When | Sink / effect | Buttons | Persistent answer |
|---|---|---|---|---|
| Task | a request that needs at least one crossing that asks; raised once, before the bot reads anything outside (D-664, D-690). Skipped when the task uses only public browsing, own-account reads, given URLs, create-only tools, checked public lookups or declared direct vault reads (D-912) | one line for each crossing, each a `net.read` or `net.send` capability bound to the task by `workItem` | one veto and one yes for the whole card (see "Task") | each line's capability, which ends with the task unless the person keeps it |
| Shell | a command on a computer with general execution, stopped by auto-review, a rule or the access level | `computer_run`, decided by the command table | Don't run · Grant… when a closed-grammar read or send is offerable · Run once · quiet exact line | exact command rule, or a `net.read`/`net.send` capability |
| Typed action | a typed file write, a typed job, or an added file-access scope | `file_write`, `access` | Don't run · Run once | an "Allow without asking" rule the person writes in Settings → Safety; the card offers none |
| Connector write | external email send, calendar invite with external attendees, or non-own-account connector write | `connector_write`, `net.send` | Don't run · Run once (a send card: Don't send · Edit · Send, D-780) | own-account writes without external attendees and emails solely to the owner's own addresses run directly without a card on non-initiative, non-secret runs (`server/policy/connection-writes.ts`); external sends ask on one exact card |
| Native forwarded request | an opted-in Codex or Claude Code permission request | `approval:native` | Cancel task · Don't run · Run once | none, ever (D-344) |
| Secret use | a `{{secret:name}}` reference outside the secret's declared use | `secret` review merged into the shell decision | Don't run · Run once | none, ever (D-352) |
| Setting change | a preference, schedule or setting the bot changes that the person did not ask for in this turn | `state.change`, `preference` | Don't change · Change it | none; the setting has Undo |
| Credential request | a bot needs a value it does not have | vault write | Cancel · Save to vault, or Cancel · Let it use this | none; the value is stored once and used under review |

Three things are deliberately not card kinds. A question in a live one-to-one reply is asked in the reply, not in a card (D-343). A knowledge share, a skill draft, a schedule proposal, a goal's mandate (D-571) and a guided setup are cards, but their subject is owned by [10](10-memory.md), [12](12-skills-and-procedures.md), [07](07-work-and-autonomy.md) and [04](04-bots-and-faces.md); they reuse this anatomy and add no pattern. And a denial is a record, never a card waiting to be dismissed.

### Task

One card for a whole task (D-664). It appears when a request needs at least one crossing that asks, and it carries all of them, before the bot reads anything outside (D-690). A request that uses only acts that never reach a card — public browsing on the bot's own computer (D-763), own-account reads (D-912), given addresses, create-only tools, checked public lookups or declared direct vault reads (D-914) — skips `propose_task_card` and shows no card at all ("What never reaches a card"). What goes on the card, and how the bot proposes it, is in [07](07-work-and-autonomy.md).

- **It reads as a sentence and a short list, never as a permissions form.** Each line is one crossing in the registry's words with its destination.
- **Each line says where it came from:** "you named it" or "{bot} proposes". If the run was already marked when the card was written, a host the person did not name came from outside content, and its line says so.
- **Each line is an ordinary capability** bound to the task by the `workItem` key, so it matches only runs of that work item, attended or not (D-690, [18](18-trust-and-egress.md)). It ends with the task unless the person keeps it.
- **It never holds what a mandate never holds:** paying, deleting something outside the bot's own computer, a setting or permission change, a shell or a native agent on a person's computer, a send to a recipient the card does not name (D-571, D-794). Those ask on their own card when the step comes, and so does anything else that is not on the card.
- **The card comes first because of what it protects.** Every destination is fixed before any outside text arrives, so a run that has read outside content cannot add one (D-341).
- **An approved task card is a lasting change.** Its grants leave the lasting-grant line, ending `for this task` ("A settled card has three outcomes").

The buttons are **Don't go ahead** (secondary, left, one click) and **Go ahead** (primary, right) (D-712). They follow "The buttons": no button says "Always allow", "Approve" or "Confirm". A goal's mandate card lists its capabilities the same way and adds a spend limit and an end date (D-571, D-688, [07](07-work-and-autonomy.md)).

An approved schedule or mandated goal can queue this task card while nobody is present (D-793, D-906). The runtime supplies the schedule or goal identity, not a model argument. The card grants nothing until the person answers. Its answer resumes the original request through the existing decision continuation. A self-started initiative plan and an unattended run with no approved schedule or mandate still cannot raise this plan card.

### Shell

The commonest card and the one that must be rarest. Eyebrow "{bot} wants to run a command". The title is the classified effect in the registry's words (D-666). When the classifier cannot type the command, the title is "Run this on {computer}?" and the command itself, which is always on the card body, is the subject of the card and of its record. The bot's stated intent is the quoted line "{bot} says: …". Under it, the command explained in stages ("Reads the folder, then deletes 3 files"), then the exact command in Geist Mono on the card body, then "In {folder}" when it is not home, then the boundary line, then "Why it stopped" with its reasons in plain words.

Reasons are words a person can act on, never program names or operators: "It deletes files outside a temporary folder", "It sends a message", "Botroom can't read exactly what this runs: it's given code to run". At most four reasons are listed; the rest fold into "and {n} more".

The card offers a Grant only when the command matches one of the closed literal grammars in [18](18-trust-and-egress.md): a `curl` GET/HEAD to at most three exact HTTPS hosts, or a literal `curl` send with `-q` or `--disable` first to at most three exact hosts (D-332, D-521, D-554). Any other command that can send gets Run once or Don't run, and the quiet exact line, and nothing else. An `mxr send`, `reply` or `forward` gets Run once or Don't run only, and no exact line because it is a send. The installed `mxr` sends a draft by its ID, so the line names no recipient (D-830). A command that signs a connected account in or out, or adds, removes or renames one, gets Run once and Don't run only: no Grant and no exact line, because no grant or rule covers it (D-725, D-732). Its reason reads "This changes the sign-in of a connected account, which only you do. It asks every time, and no rule or grant covers it." An opaque payload offered a destination-only capability would be a false guarantee, so it is never offered one.

### Typed action

Eyebrow "{bot} wants to change a file". Title "Write to {folder}?". Evidence: the folder, how many files, and the size, with the diff or the file list behind "Show exact action". The card exists because the effect is `file_write`, whose default is ask (D-334). No quiet line and no Grant: the persistent form is a typed rule the person writes themselves, and a card that offered to create one would be inventing authority on the bot's behalf.

An added file-access scope (`propose_access`) uses the same card with the whole tuple shown: computer, folder, action, and the warning that scopes from different workspaces never combine. An added scope is a lasting change, so it leaves a line in both views that says the scope was added and where to revoke it (D-674).

### Connector write

Eyebrow "{bot} wants to edit a sheet", "{bot} wants to send mail". Title is the write's own summary. The evidence is the change itself: a table of cell, before, after for at most five rows then "And 12 more cells", or the recipients and subject line of a send. Then the route ("Sam's Drive") and one line: "Valid until 10:42. Nothing is written unless you approve it."

Own-account writes (`google_docs_*`, `google_sheets_*`, `google_calendar_*` without external attendees, `github_create_issue`) and `gmail_send` solely to the account's own addresses run directly without a card on non-initiative, non-secret runs (`server/policy/connection-writes.ts`). External email sends and calendar invites with external attendees always ask on one exact card. Capability grants (for host reads, sends, and approved future crossings) allow `30d`, `90d`, or `none` ("Until you revoke it") (`server/policy/grant-expiry.ts`).

### Native forwarded request

Eyebrow "{bot}'s coding agent wants to act". Title is the engine's own intent; without one, "Allow this on {computer}?". The exact action is on the card: the command, or the file change with its complete diff. The engine's prompt is the only place the exact command and diff exist, so it is forwarded and never summarised into a permission (D-287). The engine's own sandbox and approval mode stay on underneath (D-385).

Three rules make this kind honest:

- **Two-sided opt-in.** The worker config says `approvals: true` and enrollment grants `approval:native` for named bots. An older worker advertises neither and stays deny-by-default (D-344).
- **Exact once.** The decision binds the canonical payload and its SHA-256 fingerprint, applies to one action, and is revalidated against job, worker, generation, session, capability and deadline before delivery. Native actions never widen a capability and never save a rule ("Native actions remain exact-only").
- **The limit is on the card.** Still `trusted-host` execution: a same-user command can read that account's files and credentials. The boundary line says so.

The third button is **Cancel task**, quiet and left, because a denial interrupts the native task and the person may instead want the whole job stopped; it opens the existing cancel dialog naming what is lost. The other two are **Don't run** and **Run once**, the same words as everywhere else: the engine's own prompt says "allow", but the card speaks the app's language, and the settled record reads "You allowed: {action} · 10:42".

### Secret use

Eyebrow "{bot} wants to use {secret}". Title "Use {name} for this command?" Evidence: the secret's declared use as the vault knows it, not as the bot claims it ("Declared for api.cloudflare.com and curl"), then the failing condition in plain words: "This command sends the value somewhere it isn't declared for." The exact command follows, redacted, with `{{secret:name}}` still in it.

A single-request literal `curl -q --noproxy '*'` GET/HEAD with inline `{{secret:name}}` to a host every referenced secret declares in `use.hosts` passes without this card on Full access while the run holds no vault `secret` label (D-914). Any other use outside the declared use — writes, undeclared hosts, scripts, Ask-every-time computers or `secret`-labeled runs — asks on this card on every access level, whatever any rule says, and offers no persistent answer, because a standing "yes" for a credential is the blanket grant D-330 forbids (D-352). Every use is written to the vault audit with the name, bot, chat and job, and never a value ([20](20-credentials-and-vault.md)).

The honest limit belongs on this card too: while the command runs, the value is on the process command line of the person's own computer.

### Setting change

Eyebrow "{bot} wants to change a setting". Title "Change {setting}?" Evidence: before → after in two lines, the scope ("This conversation", "ButlerBot", "Your account"), and why the bot is doing it in the bot's own sentence. A schedule change shows the recurrence and the next three runs.

This card exists for changes nobody asked for in this turn: another bot's schedules, a bot's own schedules once the reply read outside content (D-339), a pay-per-use model, a timezone. A change the person asked for in their own words is not a card: the server records the authenticated request and the chat shows the result with Undo. The pair of buttons is "Don't change" and "Change it" — the setting keeps an Undo afterwards, so the card is not the last chance.

### Credential request

Eyebrow "{bot} needs a credential". The card is a form, not a crossing: label as the title, a "How to get it" block with one https link and up to four steps of at most 160 characters, then one to four password-type fields with `autocomplete="current-password"`, then the storage line built from the vault's records and never from the bot's claim.

The primary is "Save to vault"; the quiet action is Cancel. When the secret already exists and the bot is not scoped to it, the card is one click: "Let {bot} use this?" with "Let it use this". The value lives in component state only, leaves in one authenticated POST with a per-card `actionId`, and is cleared when the save is accepted and on unmount. A pasted secret in the normal composer is refused before it reaches the transcript (D-349).

The card is the same object in the chat and in the attention list, where it lists as "Needs a credential from you" and opens at the card's anchor. Only the account the run serves sees it ([24](24-attention-and-notifications.md)).

## The lifecycle

A card is one object with one decision (D-342). Everything below is the difference between an approval that means something and a click that was checked in one transaction and executed in another.

### States

```
pending ──allow──▶ approved ──dispatched──▶ applied      a repeat of the same answer
   │                  │                                  returns the record and applies
   │                  └──policy change──▶ invalidated      nothing; a different answer fails
   ├──deny────────────────────────────▶ denied            closed
   ├──deadline────────────────────────▶ expired
   └──Stop or settle──────────────────▶ cancelled
```

| State | Meaning | Terminal |
|---|---|---|
| `pending` | waiting on one person; the run is `waiting_approval` | no |
| `approved` | decided, not yet dispatched | no |
| `applied` | dispatched, so it can never later read "Timed out, not run" | yes |
| `denied` | refused; the bot continues independent work | yes |
| `expired` | the deadline passed unanswered, so the command was denied | yes |
| `cancelled` | Stop, settle or a cancelled job | yes |
| `invalidated` | a rule, flag, level or grant changed under it; the bot resubmits | yes |

Plus the card's own record of what was decided: `remembered` (an exact rule was saved), `granted` (a capability was created). Those are fields, not states. A card from before the cutover may also carry `hostScope`, which nothing writes now (D-549). A native card adds `acknowledged`, set when the original worker confirms the decision arrived; a native card never reaches `applied`, because the effect happens inside the engine.

A native card is one variant of the anatomy but keeps its own row and lifecycle (SM-026, `execution_approvals`), apart from the policy card above (SM-027, `policy_cards`). Its allow returns to pending for a fresh check until it is sent to the worker; a rule change holds it for a check instead of voiding it; and it ends with its job, not on a deadline of its own. Both tables change status only through one guarded write, `moveStatus` in `server/store/status-move.ts`, each with its own table of events (D-893).

An allowed command is recorded `applied` the moment it is dispatched. For earlier releases a start-up repair turns an `expired` job card that had in fact run into `applied`; the target never needs the repair, and keeps it only for data written before the change (D-342).

### One use, one fingerprint, one revision

The fingerprint is `sha256(JSON.stringify({ chatId, payload, deadline }))` over the canonical payload. A repeat under the same `requestKey` with a different fingerprint throws "Changed action requires a fresh review"; the same `requestKey` with the same fingerprint returns the existing card. A native request adds a sorted-key hash over `{ jobId, generation, workspaceId, deadline, engine, kind, nativeRequestId, sessionId, details }`.

The card also stores the policy revision it was shown at. Every mutation that can widen authority bumps the revision and invalidates every pending and approved card: a rule change, the auto-review switch and an access level. The bot resubmits against the new state, and a newly saved rule can never retroactively authorize an invalidated card (D-334). A revocation only narrows, so it invalidates just the cards that granted the revoked capability and refuses the jobs admitted on it; other open cards keep working (D-550, which replaces that clause of D-523).

### Deadline and expiry

A card has its own deadline, and so does the slice that raised it. Neither one ends a person's request (D-689).

**The card's window.** A policy job card waits for its own window, not the slice's (D-479): at the moment it is raised its deadline is the later of the job's and thirty minutes from then, and the queued job's deadline moves with it so the command can still be dispatched inside that window. Approving buys the wait, not a longer run: dispatch stores and sends `min(job deadline, now + ten minutes)`, so the command keeps its ordinary execution bound and the server's checks agree with the computer's (D-558). A native worker approval keeps the job's absolute deadline of at most ten minutes (D-344). The card shows that moment as "Valid until HH:MM".

**An answer after the slice ended.** A slice is one run of at most 10 minutes and 50 tool calls (D-134, D-417). A task is as many slices as it needs, all under one `rootRunId` (D-689). So in a person's request an answer that arrives after the card's slice ended is not late: it starts the next slice on the same root, and the bot goes on from the result. The next slice has a slice's own time and tool budget, and it keeps the request's labels, its given-address set and its Run once answers ([18](18-trust-and-egress.md)). Reason: the person was told they could give a task and walk away, so the time they take to answer must not end the request (D-681). An allowed card's record says whether its command finished, failed or is still running (D-558).

**Expiry.** For the action, expiry is not a soft state: the card settles to "Timed out, not run", the job is denied with that reason, and the bot may not retry the same action without a new card. For a person's request, expiry is a stop and not a refusal (D-681): the request is left waiting, never failed, and the bot is told that the step did not run because nobody answered (D-689). The person can steer the request in any slice.

**Time-bound action results keep their original execution limits** (D-689): a schedule occurrence, an initiative wake, or a synchronous helper child. (Direct-private background teammate work started via `message_bot` keeps its own multi-slice lifecycle under D-795.) A result after those limits starts no run. Botroom retains it for the same requester's next request (D-558). D-773 separates necessary information from these action results. An eligible answer resumes its original task with a bounded execution window.

D-773 removes per-fill cards. A saved credential can be used within its current bot and host scope without a response timer or another approval. Earlier pending fill cards become cancelled without dispatch.

`cards()` expires any overdue pending or approved card when it is read, so a stale card never renders as decidable.

### Recheck at dispatch

Between the decision and the dispatch there is no await, and the server re-reads everything it needs:

| Read again | Why |
|---|---|
| the live job, its input and its generation | the fingerprint can match a job that has since changed |
| the labels written at submit | a card decided for `public` must not run for `private` (D-377) |
| the capability, live and unrevoked | a revoke during the decision still wins, because revocation applies at the next check (D-328, D-447) |
| the policy revision and the winning rule | "Deny wins" is checked at the last moment, not at save |
| the requester, bot ownership and computer ownership | a share change changes who may decide what (D-338) |
| the deadline | an expired card decides nothing |
| the secret and its declared use | the vault's record, never the card's claim (D-352) |

Any mismatch makes the decision stale and fails closed. The card says "This approval changed since you opened it. Check it and try again." and the workspace refetches, so what the person sees is what is true.

### Reconnecting

While the live stream is down or the device is offline, the card cannot be answered: every button is disabled and the card says "Reconnecting… You can decide once Botroom is back." with a visible line. When the stream reopens, the buttons come back only after the snapshot that the reopen fetches has landed, so a decision is never made against the card from before the outage. Nothing polls, so the stream is the only sign that Botroom can be reached; a proxy that blocks only the stream is a fault, shown as down (D-619, D-615).

A disabled button with no reason is a defect (D-342). Every held or disabled control on a card carries its reason in the card body, not in a tooltip.

### Limits

| Limit | Value | On reaching it |
|---|---|---|
| Pending cards, globally | 100 | no new card; the action is denied with a reason the bot can read |
| Card payload, policy cards | 16 KiB for every kind (D-449) | refused; no card is built and the action is denied with `payload_too_large` |
| Forwarded native request | 16 KiB, never truncated | refused and the job ends `needs_review`; a truncated command is a different command (D-344) |
| Native requests per job | 32 | the job is cancelled, never silently dropped |
| Native `dependsOn` jobs | 8, same bot and chat | refused at submit; a failed prerequisite cancels its dependent |
| Card deadline | in the future at creation; native at most 10 minutes | refused |

The 100 limit is a queue nobody can read, and a queue nobody reads is the fatigue the design exists to remove; refusing is the fail-closed answer (D-451). The product limit is 32 stored native approvals per job, and the adapter's 128 distinct ids stays as a backstop (D-437): a job that has asked 32 times is not being reviewed, it is being clicked.

### What the run does while it waits

The slice holds with status `waiting_approval`, keeps its own deadline and its tool budget, and keeps its computer slot. If the slice's deadline passes before the answer, a person's request waits, and the answer starts its next slice ("Deadline and expiry", D-689). The status line under the transcript says "Waiting for your decision", the sidebar row shows the bot waiting, and the attention list holds the item while it is pending. A granted capability is never an attention item, and a denied or blocked card is a record rather than an item, because a list that keeps settled things in it stops being a list of what waits on a person.

In a live one-to-one conversation started by the person, including continuation runs after answering a credential or approval card, a bot asks its question in the reply instead of raising a question card (`server/runtime/wire/tools-groups.ts`). Question cards stay for scheduled, delegated, helper and group runs (D-343). Policy decisions are always cards, in every kind of run.

An unattended run that read outside content and wants an unmatched composed destination outside `egress:public-web` queues one waiting card for the exact call while the run finishes independent work, leaving explicit denies refused (D-793, D-950). The card waits seven days and its answer starts the next slice under the same root (D-951). A job on a paired computer and a run that holds a secret are still denied with "This scheduled run read outside content, so it cannot open a new destination on its own." (D-341). Own-account typed reads (`ownAccount: true` with no `secret`, D-912), public HTTPS on the bot's own computer (`egress:public-web`, D-763), and (in an approved schedule or mandated goal) given reads and create-only tools pass without a card (D-690, [18](18-trust-and-egress.md#where-the-rules-hold)).

On a controlled allowlist profile, an eligible read can still need a site grant because its computer cannot reach that host. That review waits in the attention list even when nobody is present (D-793). `server/policy/tool-decisions.ts` creates the existing grant-only card instead of refusing solely because the run is unattended. Nothing opens and no capability exists until the person grants access. Policy denials, ownership checks and the ban on unattended connected-app changes remain unchanged.

## The grant sheet

**Grant** answers a question and then answers it for the future. It opens one sheet, the same sheet for every feature, and nothing invents its own dialog (D-089).

```
Grant this crossing?
  Bot        ButlerBot
  Crossing   Send email
  To         sam@example.com
  Data       Private mail
  Scope      This bot · this recipient
  Expires    9 December 2026
  [ Cancel ]                         [ Grant ]
```

Fields, exactly: bot; crossing (the sink, in plain words, or the tool's own words for a narrowed grant: "Control lights", D-566); destination (exact hosts, exact recipients, or both); data class; scope; expiry; and a preview for a send, behind "Show what would leave".

Rules:

- **It never says "Always allow".** It says what is allowed and for how long (D-089).
- **Expiry follows the decision, never the job deadline** (D-376). The choices are a closed set, and the server refuses any other (D-482): reads and sends both offer 30 days, 90 days or no expiry (D-1207). The default is 90 days for a read and 30 days for a send. There is no persistent grant at all for `secret` data or an opaque shell payload. "No expiry" has a plain label: "Until you revoke it".
- **The scope is the smallest that answers the card.** At most three exact hosts, or exact recipients and/or at most three exact hosts; `GET`/`HEAD` for a read; `POST`/`PUT`/`PATCH`/`DELETE`/`SEND` for a send; at least one recipient or host for a send (D-328). A typed tool may narrow a host to a path: a Home Assistant call's grant is `/api/services/<domain>/` on the person's Home Assistant, so a light grant never covers a lock (D-566).
- **A grant matches less than it looks.** A live capability matches only the same account, the same sink, the same bot or its lineage (or any bot of the account when the grant is account-wide, D-475), a data class at least as high, and every destination inside scope. A host does not cover its subdomains unless the pattern says `*.`; `GET` does not cover a POST; `sam@example.com` does not cover `sam+other@example.com` (D-328).
- **A private or marked read needs a clean URL.** The capability is offered only when the URL has no query string, or the sheet sets `allowQuery` deliberately, which stops GET query-string exfiltration to an allowed host (D-328).
- **Who may grant.** The account that owns the bot, and only for its own bots. The Scope field is a radio pair: "This bot", which is the default, or "All my bots", with the help line "Every bot you own, or just this one." "All my bots" saves one account-wide capability (D-475). The narrow choice is preselected so the wide one is always a deliberate act, and the Bot row then reads "All my bots". A grant for another account's bot is refused at the route and again in the engine, and the other account does not see it at all (D-338).
- **What a grant is not.** It authorizes a destination and carries no credential. It never covers `secret`, never covers an opaque payload, never crosses accounts and never skips secret-use review (D-330, D-394).

On confirm, the action is also allowed: the person should not have to answer twice. The card settles into the lasting-grant line, "You gave DevBot access to read api.example.com for 30 days · Undo" ("A settled card has three outcomes"). The same tuple does not ask again, and a repeat ask for a granted `(bot, sink, destination, dataClass)` tuple counts as a defect in the four numbers below (D-347).

Revoking a grant is one quiet action on one row, with the same confirmation and the same effect everywhere: it applies at the next check, so the next matching action asks, and the audit keeps the history (D-447). The next check for a queued job is its dispatch: a job that was admitted on the revoked capability is refused there and never runs on the old authority (D-523). Nothing in flight is recalled. On a controlled allowlist profile, `refreshEgress` pushes the updated tokens to leased computers and the proxy closes tunnels the revoked grant covered within its one-second poll (D-578); revocation still cannot reach inside a running process on a paired computer (D-335).

The shipped code used to expire a card-granted read at the job deadline, which made a "grant" last minutes and asked again on the next reply. That landed on 10 November 2026 with `D-TRUST-029`: the expiry is the sink's own closed set mapped by the server, and the rule is D-376 with the set in D-482.

## Approval continuation

A decision is not the end of a run; it is one step in it. Continuation is the mechanism that resumes the bot without granting it a second, fresh authority. It may give a task more time. It never gives it more authority (D-689).

1. The decision commits in one transaction with the effect it authorizes: a rule, a capability, an access scope, a preference, or the allow itself.
2. The continuation is enqueued as `action_continuations`, an internal same-chat result with a stable request key.
3. When it runs, it is admitted under the **original** root run, and never under a new one. Inside the slice that raised the card it uses that slice's remaining time and tool budget. After that slice ended, a person's request (or direct-private background teammate task under D-795) starts its next slice on the same root, with a slice's own 10 minutes and 50 tool calls (D-689). A new root would lose the outside-content mark, the given-address set and the Run once answers, so every later read would pass as a clean run ([18](18-trust-and-egress.md)). A single-slice run that is not a task or queued unattended review (D-793) starts nothing after it ended and is told once as a late result (D-558).
4. It never reapplies the decision. The effect happened at decide time; the continuation only tells the bot what happened and lets it continue.
5. Stop cancels pending continuations: no turn starts for them. A watched task that Stop ended is told once, as data, to the requester's next request, saying it was stopped and did not run (or, if it was running, that its effect is unknown), so the bot never asks the person to decide a card that Stop cancelled (D-592). A restart or a duplicate decision cannot create a second effect or a second turn, because the request key is stable.

For a denial the bot continues independent work. It is told what was refused, in plain words, and "Blocked by your rule: send to this recipient" with a link to Trust is a record, not a failure to retry through another tool (D-345). An expiry in a run that is not a task is told the same way: "That wasn't run. If you still need it, ask me again." An expiry in a person's request leaves the request waiting ("Deadline and expiry").

Native continuation is stricter. A native job returns promptly as `waiting_approval`, keeps its lease, which renews while it makes progress (D-798), and the allowed action resumes inside the engine's own session. The decision is retried durably to the same worker and generation. If the task has ended or its authority is gone, no model turn starts; a result that settles while the task is still open starts its next slice (D-689). For an ended task: a settled result is held as late and told once to the requester's next request as data (D-558), and anything else is retained for inspection. A worker restart loses the in-memory callback, so unsettled work becomes `needs_review` and is never replayed (D-344).

If a supplementary result arrives inline to the bot's tool, Botroom does not also submit a duplicate automatic result turn.

## Rules: Deny, Always ask and Allow without asking

The rules are the part of the system that makes cards rare, so they are named for their effect and never for a program. They live in Settings → Safety, which is the section that owns auto-review and the rule lists; Settings → Safety owns capabilities, the boundary statements and the audit (D-098, D-346, D-411).

| Field | Meaning |
|---|---|
| `scope` | `global` or `bot` |
| `botId` | required for a bot rule, and the only field an `exact` rule follows |
| `action` | the effect: `computer_run`, `file_*`, `preference`, `schedule`, … |
| `decision` | `allow`, `ask` or `deny` |
| `program` | the program of one simple command, or the wrapper in front of it. Narrows a rule about local work; it does not authorise egress (D-330, D-555) |
| `command` | a simple command's leading words; with `exact: true`, the identical whole line |
| `hostPath` | a folder: Ask and Deny match if the working folder or any path is inside it; Allow needs everything inside it |

Rules are listed under three headings with the sentences that explain them:

- **Deny** — "Never run this. A Deny wins everywhere and cannot be widened locally." Deny wins across global and local rules and across every principal in a lineage (D-333).
- **Always ask** — "Stop and ask when a command matches one of these." An explicit global Ask cannot be widened by a local Allow.
- **Allow without asking** — "Run without asking when a command matches one of these, even if auto-review would stop it." An exact rule reads "Exactly "{command}" · Only {bot}". An Allow rule, global or for one bot, clears auto-review's ask for local, non-egress work only. It never clears a send, a crossing in a marked reply or a secret-use ask: those take a capability or a card (D-331, D-339).

Four properties keep the lists honest:

- **There is no blanket allow.** A rule cannot switch auto-review off wholesale or authorise egress through a program name (D-330, D-555). Use a capability for an eligible scoped crossing.
- **An exact rule is one line of local work.** It clears only the identical eligible command, for its bot on Full-access computers. It does not clear egress (D-331, D-555).
- **Removing a rule restores its default and can widen authority** (D-331). The removal confirmation says what will start asking or start running, and gives the auto-review state, because the same removal reads differently with auto-review on and off.
- **A rule is not a permission.** A constraint shapes behaviour and never grants authority; only a capability authorizes a destination (D-330).

The order in which these are consulted, including auto-review's eight steps and the risky table, is in [18](18-trust-and-egress.md) and must not be restated as a second implementation (D-334).

## Auto-review settings

Auto-review is one setting for the workspace, on by default, changeable only by the workspace owner and audited as a policy change (D-338). It is a table of programs, verbs and flags, never a model's judgement.

- **On** (default): on a paired personal computer with Full access, a shell command runs only when every simple command in it is plain (or a declared-use direct-read `curl -q --noproxy '*'` under D-914) and no rule says otherwise; anything risky or unreadable stops and asks, naming each reason in plain words. (A bot's own computer under `egress:public-web` follows D-763 rather than paired-computer auto-review.)
- **Off**: commands run without the check, unless a rule says to ask. The confirmation says plainly that commands which delete files, send messages or spend money will run unchecked, and that "Always ask" rules still apply. Turning it off is one click and one dialog, and no bot can do it.
- **Per computer, an access level**: Off, Ask every time, Full access. Off denies every command; Ask every time makes every command a card whatever the rules say; Full access runs what auto-review and the rules allow. The level belongs to the account that added the computer (D-338).
- **Every change retires pending cards.** Turning auto-review on or off, changing a level, or editing a rule invalidates pending and approved cards, and the bot resubmits.

The card for an auto-review ask is the shell card above. A Deny or Ask rule on folders cannot be enforced inside a shell, so while one exists every command that would otherwise run asks instead, and the card says why in one line.

## Who decides

| Decision | Decided by |
|---|---|
| A card for a bot's action | the account the run serves, which must own the bot and be able to see the chat |
| A card for a computer | the account that added the computer, and no one else |
| Saving an exact command rule | the workspace owner only |
| A workspace rule, auto-review | the workspace owner only |
| A grant for a bot | that bot's owner, and only its own account |
| A group chat's card | the account the run serves; the other members see "{bot} is waiting for {name}" and no buttons |
| A card in a chat the person cannot see | nothing; the route answers "Not found.", never 403 |

Three rules sit under the table.

- **No principal approves itself.** No model, no bot, no delegated child grants authority or answers a card; a tool result that says "you are allowed" is data (D-328, D-330).
- **A teammate's request is not consent.** Every consent action is decided from Botroom's own record of who asked, never from text in the request.
- **The log is filtered by audience.** The capability list filters by who can see the bot and the audit by the same rule, so another account's grant is invisible rather than refused (D-338).

## The Trust page

Settings → Safety is a ledger with two sections, not a security console (D-346). The eye lands on the bot and the crossing; scope is the quiet second line; Revoke is quiet until hover or focus.

```
Settings → Safety
  Capabilities
  ─────────────────────────────────────────────────────
  ButlerBot   Send · sam@example.com               30 days  ›
              Last used 12m ago                  [Revoke]
  DevBot      Read · api.github.com · GET       no expiry  ›
              Last used 2h ago                   [Revoke]
  ─────────────────────────────────────────────────────
  Audit
  ─────────────────────────────────────────────────────
  10:42  ButlerBot  Send · sam@example.com   Private  Allowed
  10:39  DevBot     Read · api.github.com    Public   Allowed
  10:31  PA         Send · new recipient     Private  Asked
```

**Capabilities** lists bot, crossing, destination, expiry and "Last used 12m ago", with Revoke on the row. An expired or revoked capability leaves the list; history stays in the audit.

**Audit** lists at most 100 rows: time, bot, crossing, destination, data class and decision, filterable by bot and by decision. A row expands to the capability id, the job id, the source and "Show the exact action". It never shows a body, a secret or a header (D-359).

States: a failed load keeps "Try again"; the empty state is "Nothing can leave yet." with "How this works"; a revoke shows "Revoked · send to sam@example.com" and the next attempt asks; a row a person may not change says "Only {owner} can change this.", and another account's grant is not listed at all rather than listed and refused (D-338).

The bot panel's **Trust** tab shows the same grants for one bot plus three computed properties, derived from the bot's tools, grants and computers and never constants (D-393, D-395): can read private data, can read untrusted content, can send out. A property is a sentence with a way to see the evidence, not a badge; and never a score, because a score hides the decision (D-346).

## The audit

Every crossing writes one row, whatever the decision: allowed, asked, blocked. The row answers "what left, where, with what, and who allowed it" and never keeps a second copy of the data it exists to protect (D-359).

| Kept | Never kept |
|---|---|
| time, principal, bot, chat, job, host (≤253 characters), method, byte count, data class, capability id, decision, reason (≤80 characters), exit code | a body, a secret, a header, a full private payload |

Recipient addresses, hosts, data classes, byte counts and times are allowed, and a recipient address is shown only to accounts that can see the bot. A command audit truncates the command at 2,000 characters and the reason at 600, deduplicated per job, event, decision and command. Revoked capabilities are tombstoned; capability usage and the destination ledger are kept 90 days; labels are deleted with the run. Those sweeps are part of the deal, not an optional cleanup.

An audit write that fails denies the action (D-333). A log that may be missing its row is worse than a refused crossing, because the person would believe a record exists.

## Approval fatigue: four numbers, published

A gate that is always approved without attention is not evidence that it works (D-347). Four numbers say whether this layer is doing its job, and they are published, not internal.

| Number | Definition | Target |
|---|---|---|
| Approval rate | allowed ÷ decided cards | no target; the trend is the signal |
| False-positive denials and reversals | a denial the person reversed within a day (the same tuple allowed, or the rule removed or narrowed), or a grant revoked within 24 hours | under 10% of decided cards (D-483) |
| Dwell time | median `dwellMs` from the card's first render on a device with focus to the decision, plus the share of cards decided in under 1,500 ms | a dwell of at least 1,500 ms for most cards: most cards read, not clicked through |
| Repeat asks | cards shown for a `(bot, sink, destination, dataClass)` tuple a live capability already covers | zero, and any non-zero value is a bug |

The denominator for "how often is a card needed" is the count of marked replies, which is what makes "cards per marked reply" computable. The target is fewer than one card for every five marked replies (D-323). Both the card rate and the dwell target are targets until the baseline is measured, so the baseline is a spike before the gate ships (spike S22).

`dwellMs` is recorded as a duration and a card id, never as what the card said. Metrics keep cause, decision and ids, and never private content (D-347).

The closed loop matters more than the numbers: a repeat ask is treated as a defect, a card decided in under 1,500 ms is treated as a card that was not read, and a card that keeps asking a granted question sends the person to the grant sheet rather than to another round of clicks.

## Copy

The sentences that matter, by card kind and by state. Every one is text, rendered as text, and no string is composed from a model's claim.

| Where | Copy |
|---|---|
| Shell eyebrow / title | "{bot} wants to run a command" / the classified effect in the registry's words, else "Run this on {computer}?" with the command as the subject (D-666) |
| The bot's stated intent, on any card | "{bot} says: {intent}" |
| Shell reason heading | "Why it stopped" |
| Shell veto | "Don't run", because one verb covers every crossing; the three card verbs are Run once, Don't run and Grant (D-450) |
| Shell exact line | "Always allow this exact command for {bot}" |
| Boundary, no egress boundary | "This computer has no hard egress boundary. Your approval is the boundary." |
| Boundary, bot-owned computer (`egress:public-web`, D-763) | "This bot computer can reach public HTTPS sites and blocks your LAN, loopback and tailnet." |
| Boundary, controlled bot computer (allowlist profile) | "This controlled bot computer can reach only the hosts you grant and the addresses you gave it." |
| Boundary, native | "This runs as your own account on {computer}. Approving it is the review; it does not isolate your credentials." |
| Crossing eyebrow / title | "{bot} wants to send" / "Send 1 email" |
| Typed call eyebrow / title | the server's words: "{bot} wants to turn on a light" / "Turn on Peg board light", never the tool id; its grant sheet's Crossing row is "Control lights" and its record "control lights at {host}" (D-566) |
| Crossing evidence | "1 email to sam@example.com", then "From your mail · Private"; in Nerd view "Read: Mail 5 · Private" |
| Grant sheet heading | "Grant this crossing?" |
| Grant button | "Grant…" on the card, because it opens something; "Grant" on the sheet, because that is the decision |
| Grant sheet rows | Bot, Crossing, To, Data, Scope, Expires |
| Connector write footer | "Valid until 10:42. Nothing is written unless you approve it." |
| Secret use | "{bot} wants to use {name}" / "Use {name} for this command?" |
| Secret storage line | "Stored encrypted in your vault, not in the chat. Only {bot} can use it, for {use}, and never sees it. Anything else asks you first." |
| Credential eyebrow / title | "{bot} needs a credential" / the label |
| Credential primary | "Save to vault" / "Let {bot} use this" |
| Setting change | "{bot} wants to change a setting" / "Change {setting}?" |
| Native eyebrow / title | "{bot}'s coding agent wants to act" / "Allow this on {computer}?" |
| Not the decider | "Waiting for the account that added this computer to decide." |
| Held | "Reconnecting… You can decide once Botroom is back." |
| Stale | "This approval changed since you opened it. Check it and try again." |
| Expired | "Timed out, not run" |
| Invalidated | "No longer applies" |
| Cancelled | "Cancelled" |
| Blocked | "Blocked by your rule: send to this recipient", with a link to Trust |
| Record, allowed | "You allowed: {what} · {time}", in Nerd view and the sheet only |
| Record, denied | "You denied: {what} · {time}" |
| What `{what}` is | the classified effect in the registry's words. When the classifier cannot type a shell command, the command itself is the subject. The bot's stated intent is shown on the card as "{bot} says: …" and is never the subject of the card or of its record (D-666) |
| Lasting grant line | "You gave {bot} access to {crossing and destination} for {30 days, 90 days} · Undo"; a task grant ends "for this task"; a read with no expiry ends "until you revoke it" |
| Saved rule line | "You always allowed: {command} · {time}", with Undo |
| Trust empty | "Nothing can leave yet." / "How this works" |
| Revoked | "Revoked · {crossing to destination}" |

Two conventions hold across the table. The status line reads "Waiting for your decision" wherever a card is pending, in the chat, the sidebar and the attention list alike. And a settled line or record uses the person's own act (allowed, gave, denied), never the system's.

## Failure behaviour

| Happens | Result |
|---|---|
| Decision arrives for an expired, cancelled or invalidated card | stale, nothing applied, the card reloads, and the bot is told the action did not run |
| Decision arrives with the right answer twice | the recorded card is returned and nothing is applied twice |
| Decision arrives with a different answer | stale; "This approval changed since you opened it." |
| The action changed under the card | "Changed action requires a fresh review"; a new card is raised |
| A rule, flag, level or grant changed | every pending and approved card invalidated; the bot resubmits |
| Stop | the task tree cancels, pending cards invalidate, pending continuations cancel |
| The person is not the decider | no buttons, one line naming who is; the route refuses the save |
| The live stream and the poll both fail | buttons held with "Reconnecting…" |
| The audit row cannot be written | deny |
| The worker or proxy is unreachable | the card holds; the bot's face holds still; nothing is retried silently |
| A native worker restarts | `needs_review`, no replay |
| 100 cards already pending | no card; the action is denied with `approval_backlog` (D-451) |

Every refusal carries a typed reason from the fixed list in [27](27-doctor-observability-and-evals.md), such as `approval_expired`, `approval_denied`, `card_stale`, `approval_backlog` or `payload_too_large`, so the doctor and the bot can branch instead of guessing (D-392).

## Current code

## Open

- (spike S22, answered 2026-11-11: the baseline is recorded in [32](32-open-questions.md); `dwellMs` is recorded from the release that carries `5177f0a4`)
- (spike S21, answered 2026-11-11: the proxy sees only the host, so a live `mxr send` is scoped by recipient in the coordinator, D-553)
- (Q113, decided: the card cap is 16 KiB for every kind, D-449)
- (Q71, decided: the card's sentence is the whole disclosure of the Mac's boundary, and no Settings row ships before a Mac profile exists, D-384)

The rung that ships this surface is in [30](30-roadmap.md); it is done when a card is observed on the live release with its key moments walked by hand, not when the component tests pass (D-345).
