# 07: What waits, and notifications

What waits is the threshold of the room: every place a bot waits on this person. In the concept's words it is the only thing allowed to interrupt, and it follows the person to the lock screen and the menu bar ([03](03-design-concept.md#the-concept)). This document covers what waits inside the apps, the one decision card, and push: priming, registration, the payload, the lock-screen actions, the badge, and what never happens.

Code facts are read at `origin/main` `3f4ff9cb` (2026-11-13). The web's list that this document first copied is gone (D-1137).

Rungs: every card kind in N4; the waiting words on the rows with D-NAT-179; push on the iPhone and the Mac in N5 (main rung 19b); the menu bar face and its count in N7; per-bot muting with push in N5, as the server operation, a trailing swipe on the iPhone's bot row and a context-menu item on the Mac's, moving into the bot profile as a switch in N8 ([08](08-the-mac-app.md), [09](09-the-iphone-app.md)); the Live Activity in N10.

Rests on: D-184 (one list), D-342 (single-use decisions), D-450 (card words), D-462 and D-693 (what pushes), D-612 (one notification per conversation), D-674 (outcomes), D-NAT-019, D-NAT-021, D-NAT-022, D-NAT-036, D-NAT-043 and D-NAT-044 (the server's payload and badge rules in [11](11-server-changes.md)), and the new D-NAT-053, D-NAT-054, D-NAT-055 and D-NAT-057. Later the same day: D-NAT-081 to D-NAT-084 and D-NAT-087 from Grok Bot's release history, and D-NAT-091 to D-NAT-103 for calls.

## What waits is on the row it belongs to, in the web's words

There is no screen, no row and no list of what waits (D-1137, D-NAT-179). Each bot's row and each group's row carries its own dot and its own words, and the words are the server's (`roster.waiting` of `state.read` and of `workspace.read`), so the iPhone, the Mac and the web say the same thing. [24](../../blueprint/24-attention-and-notifications.md#a-row-carries-what-waits-and-there-is-no-list-of-it) has the table of what shows where.

```
iPhone Home                                   Mac sidebar
│ • ◕◕  PA                       09:41  │    │ • ◕◕ PA            09:41 │
│       Needs your approval · 2 waiting │    │      Needs your approval…│
│ • ◕◕  Weekend at Mum’s                │    │ • ◕◕ Weekend at Mum’s    │
│       Chef asks you                   │    │      Chef asks you       │
```

- **The words** replace the preview, in the foreground colour at medium weight, and in `destructive` for a failure. What waits comes before what the bot does. When nothing waits, the work or the last words are back.
- **The accessible name** says the words once: "PA, Pinned, 09:41, Needs your approval · 2 waiting". A row with only a new reply says "New reply".
- **The number** is the server's `attention.count`, the sum of the numbers on the rows. It is on the app badge and beside the menu bar face, and nowhere else.
- **Opening a row** lands on what waits: the oldest open card or question (`RoomStore.openWaiting`). With only unread replies it opens at the latest message, and a pill counts the earlier ones (D-NAT-226). A saved reading place does not win over either. Landings on an unread reply do not overwrite `readingAnchor`, so exiting after reading reopens at the newest end instead of jumping back to an already-read message (D-NAT-202). A conversation that is already open does not move. A group opens at the message that asks the person, else at its end, where **Review** opens the card.
- **A card in another thread**, such as a hand-off between bots, opens in a sheet over the bot's conversation, because the apps do not open a bot's other threads. A failed hand-off opens the same sheet with its reason. A waiting request row in the Work tab or the Activity & logs sheet does the same.
- **A failure is seen when its conversation is in front of the person** (`attention.seen`), and a group's failures when the room is read.
- **A bot's conversation is its own.** The apps take the chat that the server names as the bot's (`kind: desk`), never an older group or hand-off thread.
- **Leaving.** An item leaves when it is answered, and also when its card expires or is withdrawn. Within one event round-trip the row's words, the badge, the menu bar count and the bot's needs-you pose all clear (D-NAT-081). When `ConversationAttention` confirms read receipt IDs, `RoomStore` removes those unread replies from `AttentionSnapshot` immediately (advancing `firstUnreadReply(chatId:)` and clearing `.reply` on the roster row when none remain) while still scheduling a server refresh (D-NAT-202).
- **Mark all as read** is in the title's menu on the iPhone and in the list's `⋯` menu on the Mac, and in Search. It never touches a decision or a failure. On failure: "Couldn't mark them as read." with **Try again**.
- **Nothing sits above the bots.** There is no "Since you were away" row (D-NAT-186, D-1164). The rows already say what waits.

**Looking is not deciding.** Opening a row clears nothing. The only acts that settle an item are a receipt on a reply ([05](05-the-conversation.md#where-the-reader-lands-and-how-they-get-back-to-the-newest)) and a decision on a card ([24](../../blueprint/24-attention-and-notifications.md#looking-is-not-deciding)).

**Staying current.** `attention.changed` reads the roster and the groups again, coalesced at 60 ms. While the app is active it also sets the app badge from the count, so the icon and the rows never disagree.

## One DecisionCard decides every kind

Every decision is one component, `DecisionCard`, in every place: the conversation, a deep link, and the outcome of a notification action (D-NAT-019, D-093). It is a door, not an alarm ([19](../../blueprint/19-approvals.md#a-card-is-a-door-not-an-alarm)).

### Anatomy

What the eye lands on first is the crossing and the destination: "ButlerBot wants to send" and "1 email to sam@example.com". Everything else is evidence for that, in descending weight.

```
iPhone, dark: a pending send card                      Mac: the same card in the 728 pt column
╭───────────────────────────────╮                      ╭───────────────────────────────────────────────╮
│ ◕◕ ButlerBot wants to send ⋯  │  header: 20 pt face, │ ◕◕ ButlerBot wants to send       10:42  ⋯     │
│                        10:42  │  meta type, ⋯ menu   │ Send 1 email                                  │
│ ═════════════════════════════ │  2 pt primary line,  │ ButlerBot says: Send the invoice to Sam       │
│ Send 1 email                  │  240 ms on arrival   │ ┌───────────────────────────────────────────┐ │
│ ButlerBot says: Send the      │  intent, muted       │ │ To       sam@example.com                  │ │
│ invoice to Sam                │                      │ │ From     alex@mail.example                │ │
│ ┌───────────────────────────┐ │  the message the     │ │ Subject  Invoice 1042 for November        │ │
│ │ To       sam@example.com  │ │  person is deciding  │ │ ───────────────────────────────────────── │ │
│ │ From     alex@mail.example│ │  on: the body scrolls│ │ Hi Sam, invoice 1042 is due on 12 December│ │
│ │ Subject  Invoice 1042 …   │ │  inside the card     │ └───────────────────────────────────────────┘ │
│ │ ───────────────────────── │ │  above 220 pt, never │ Read: Mail 1 · Private                        │
│ │ Hi Sam, invoice 1042 is   │ │  cut (D-732)         │ ▸ Show exact action                           │
│ │ due on 12 December. …     │ │                      │      [ Don't send ]  [ Edit ]  [ Send ]       │
│ └───────────────────────────┘ │                      ╰───────────────────────────────────────────────╯
│ Read: Mail 1 · Private        │  provenance
│ ▸ Show exact action           │  closed disclosure
│ ┌───────────────────────────┐ │
│ │           Send            │ │  primary, full width, on top (iPhone)
│ └───────────────────────────┘ │
│ ┌────────────┐ ┌────────────┐ │
│ │    Edit    │ │ Don't send │ │  secondary and destructive outline (D-780)
│ └────────────┘ └────────────┘ │
╰───────────────────────────────╯

A command card has the same frame with the command in mono and its folder, "Run once" on top and "Don't run" under it,
and, when the web card offers Grant…, "Grant…" beside "Don't run".
```

- **Surface:** `card`, 1 pt `border`, radius 14, padding 16, matte, never glass ([03](03-design-concept.md#visual-language)).
- **Header:** the 20 pt face and the eyebrow ("{bot} wants to send", "{bot} wants to run a command", "{bot} needs your approval" as the fallback, [19](../../blueprint/19-approvals.md#anatomy)), with the time on the right.
- **Title:** the classified effect in the registry's words, written by the server, never the bot's text (D-666).
- **Buttons.** On the iPhone, full width, stacked, the primary on top, each at least 44 pt tall ([05](../../blueprint/05-workspace.md#the-phone)). On the Mac, right-aligned with the primary last, as on the web. The words are exactly the web's: **Run once** and **Don't run** on a command or a tool call, **Send**, **Edit** and **Don't send** on a message to an outside person (D-780, D-1011; `web/src/trust/copy.ts:67-69`). Emails solely to the owner's own addresses run directly without a card on non-initiative, non-secret runs (`server/policy/connection-writes.ts`), and capability grants always offer `30d`, `90d`, and `Until you revoke it` (`none`). Never "Approve", "Deny", "Confirm" or "Always allow" (D-450).
- **Every disabled button has its reason in the card body**, never only in a tooltip (D-342).
- **Arrival:** the primary line lights along the top edge for 240 ms, the card rises 4 pt and fades in over 160 ms ([19](../../blueprint/19-approvals.md#a-card-is-a-door-not-an-alarm)). On the Mac it takes focus so 1, 2 and 3 press its buttons; while the person is typing in the composer, focus stays put and the status line announces the card instead (D-611). Under Reduce Motion: no rise and no line draw; fades are 80 ms.
- **One ask at a time.** A second card never lands on a live one. The asks behind it show nothing at their place, and one quiet line under the live card says "{n} more after this" (D-189).

### The kinds and their words

The card kinds are the rung 2d contract's. Spike S505 checks that the native catalogue covers every kind the contract names (D-NAT-019). The target:

| Kind (web `CardRef`, `web/src/transcript/transcript.ts:38-50`) | Buttons in the apps | In the app |
|---|---|---|
| Policy: Gmail send ([19](../../blueprint/19-approvals.md#the-eight-card-kinds)) | **Don't send** · **Edit** · **Send**, and the header's ⋯ menu with "Ask {bot} to change it…" (D-780, D-1011). Edit turns the message into a draft the person changes in place. No grant | Native (D-1012) |
| Policy: shell command, other tool call | **Don't run** · **Grant…** · **Run once**. **Grant…** shows when the server offers a grant the app can describe and the person owns the bot. A grant-only tool offers **Don't allow** · **Grant…** | Native (D-1012, D-NAT-169) |
| Policy: connector write ("{bot} wants to make a sheet") | **Don't run** · **Run once** | Native (D-NAT-166) |
| Policy: knowledge ("Share this note with the workspace?") | **Don't run** · **Share this exact note** | Native (D-NAT-166) |
| Policy: rule ("Save this permission rule?") | **Don't run** · **Save this rule** | Native (D-NAT-166) |
| Policy: task and goal plans | **Don't go ahead** · **Go ahead**. A goal also offers the server's ends and spend limits | Native (D-NAT-169) |
| Policy: access ("Change this access?") and secret fill | **Don't run** · **Run once** | Native (D-NAT-169) |
| Policy: narrowing ("{bot} needs a folder") | Computer folder and Folder; **Don't add rule** · **Save & continue** | Native (D-NAT-169) |
| Approval: a native forwarded request | **Don't run** · **Run once**. A held check, **Cancel task** and **Try again** stay on the web | Native, held check hands off (D-1012) |
| Timezone setting | **Cancel** · **Save timezone**, or **Save & continue** when a reminder waits on it | Native (D-NAT-160) |
| Preference change | **Don't change** · **Change it** (`copy.ts:76-77`) | Native (D-NAT-166) |
| Schedule proposal and change ("Add this schedule?") | **Don't change** · **Change it**. A watch offers **Not now** · **Start watching** | Native (D-NAT-160) |
| Task-intent question | Suggested answers as lettered options A–E in a bordered list, then a text field; **Cancel question** · **Back** (after the first step) · **Save answer** (`QuestionCards.tsx:66-70`). The lettered list is Grok Bot's question card (G2, `grokbot-ios/s-032.png`). Only the card's own controls answer it: a send from the composer never does, Return during input-method composition saves nothing, and ⌘Return in its field saves this card, never the composer behind it (D-NAT-087). ⌘Return is on the Mac | Native (D-NAT-160) |
| Reminder | The 2d contract's words (S505) | Hand-off until a later rung (D-1012) |
| Credential request | **Cancel** · **Save to vault**, or **Let {bot} use this** for a saved one | Native (D-NAT-169) |
| Skill draft | **Dismiss** · **Edit** · **Save skill** | Native (D-NAT-166) |
| Guided setup | **Open on the web** | Hand-off |
| Any kind this build does not know | Header and title if present, then **Open in Botroom on the web** | Fail closed: never a blank card (D-NAT-019) |

A hand-off card keeps the full card header and title, so the person knows what waits. **Open on the web** opens `{origin}/b/{botId}/c/{chatId}?card={target}` in the browser, which lands on the web card with its anchor (D-184).

**Grant… opens the grant sheet in the app (D-NAT-169).** The sheet shows the bot, the crossing, the destination, the data, each limit the server set (method, path, query, tool, size), the scope, the expiry and what would leave. Its buttons come after all of it. The scope is **This bot** unless the person chooses **All my bots**, and the expiries are the server's. The sheet belongs to one offer on one card. If the offer, the fingerprint or the revision changes, or the card times out, the sheet closes and sends nothing.

**“Always allow this exact command for {bot}” opens a sheet first (D-NAT-172).** It shows when the server offers the rule, the person is the workspace owner, the computer is theirs and the card offers no grant. The sheet names the bot, the exact command, every computer with Full access, and that it lasts until removed. Its button is **Run and save rule**. A settled one leaves “You always allowed: {command}” with **Manage in Settings → Safety**.

**A secret goes from its field to the server and nowhere else (D-NAT-169).** A secret field is a `SecureField`. The value is in no draft, cache, command ledger, log or notification. The app clears it when the person sends or cancels, when the app goes to the background, when the Mac app hides or the Mac sleeps or locks, and when the card leaves the screen, which includes sign-out. A save that did not land asks the person to type it again.

> Current code (D-NAT-169, `feat/native-grants`): `BotroomCore/Grants/` holds `GrantOffer`, `PlanAsk`, `AccessAsk`, `SecretFillAsk`, `NarrowAsk`, `CredentialAsk`, `SecretEntry` and `TrustAnswers`. `BotroomFeatures/Grants/` draws the grant sheet, plans, access, narrowing and credentials. The exact-command rule, **Allow a destination**, the list of grants and Keys and passwords are in D-NAT-172.

> Current code (D-NAT-166, `feat/native-cards-2`): `SkillCardParser`, `SkillAsk`, `SkillDiff`, `ReviewAsk` and `SheetAsk` add skill drafts, shared notes, rules, preferences and sheet writes, drawn by `SkillBodies.swift`, `SkillDiffView.swift` and `ReviewBodies.swift`. Not built: plans, and the transcript's preference and About you lines with their Undo.

> Current code (D-NAT-160, `feat/native-question-schedule-cards`): `AskCardParser`, `ScheduleSpec`, `AskCardAnswers` and `AskCardRecord` add questions, the timezone, schedule proposals and schedule changes, drawn by `AskBodies.swift` and `AskButtons.swift`. An answer being written lives in memory until it is saved. Not built: ⌘Return on an iPhone's hardware keyboard, and "Manage in Schedules" on a settled schedule, which needs the schedules screen.

> Current code (`feat/native-answer-cards-in-app`): `BotroomCore/Cards/` parses `workspace.read` into `DecisionCard` (send, command, tool and hand-off), `ApprovalAnswerer` answers worker approvals and policy cards with the outcomes of D-1013, and `DecisionCardStore` holds one conversation's cards. `BotroomFeatures/Cards/` draws them from the approved comps, and `TranscriptRow.card` places them by time in the iPhone and Mac transcripts. Built: Send, Edit, Don't send, "Ask {bot} to change it…", Run once, Don't run, the busy, held, changed and unknown states, settled lines, the grant line with Undo, hand-off cards, Mark all as read. Not built: scrolling to an older card (`docs/issues/native-needs-you-row-opens-the-newest-end.md`), the Mac keys 1, 2 and 3, the focus transfer on arrival, VoiceOver announcements of a new card, AX3 layouts, "Cancel task" and "Try again" on a held check, and every kind D-1012 hands off.

### Answering waits for the server

A decision is never optimistic (D-342, D-NAT-029). The sequence in the app:

1. The card's `fingerprint` and `revision` come from the card as `workspace.read` or `approval.read` returned it.
2. For a worker approval the app makes a new `operationId` and writes it, with the card id and the answer, to the command ledger in Application Support ([01](01-architecture.md#files-on-the-device-are-partitioned-by-server-and-account)) before posting, as for a send ([05](05-the-conversation.md#sending-is-fast-on-screen-and-honest-about-the-server)). A policy card has no operation ID: the server repeats the same decision on the same fingerprint safely, and the app still never repeats it for the person (D-1013).
3. A worker approval posts `approval.decide`: `POST /api/v1/approvals/{id}/decision {operationId, expectedRevision, fingerprint, decision:'allow'|'deny'}` (`contracts/schemas/decisions.ts:4-11`). A policy card posts `policy_card.decide`: `POST /api/v1/policy-cards/{id}/decision {fingerprint, decision, emailEdit?}`. The in-app answer sends no `dwellMs` yet.
4. **Busy.** The pressed button keeps its label and holds at 60% opacity; the other buttons disable; the face holds still. No spinner.
5. **Success** (`approved` or `denied` in the receipt): one `.success` haptic (iPhone) and the card closes over 240 ms to its outcome. The reply that follows waits for that close ([05](../../blueprint/05-workspace.md#decision-cards)).

What the card leaves is one of three outcomes, the same for every kind (D-674, [19](../../blueprint/19-approvals.md#a-settled-card-has-three-outcomes)):

| Outcome | Default view | Nerd view |
|---|---|---|
| A one-time allow (Run once) | Nothing. The work goes on | `✓ You allowed: submit Westbridge registration · 10:42` |
| A lasting change the person agreed to | "You gave ButlerBot access to send to sam@example.com for 30 days · Undo" | The same |
| A denial, block or expiry | "✕ You denied: send to sam@example.com · 10:44", "Blocked by your rule: …", "◷ Timed out, not run · 10:52" | The same |
| The safety check itself failed | "Not run. Botroom couldn't check this action." with **Try again**, which asks the server to run the check again (D-NAT-082) | The same, with the check's error code |

A failed check never runs the action and never hides it. Grok Bot's check failed on 29 to 31 Oct and blocked actions with no card, and its only workaround switched the check off for every bot. Botroom has no such switch (D-330), so a silent block would leave the person stuck. S505 confirms the 2d contract carries this outcome and its retry; if not, the server adds them before N4 ships ([11](11-server-changes.md#what-is-needed-when-and-by-whom)).

When the answer does not land:

| What came back | The card says | The app does |
|---|---|---|
| `409`, or a receipt with `invalidated` | "This approval changed since you opened it. Check it and try again." | Refetches the card; buttons come back on the fresh revision |
| The card expired | "Timed out, not run" as its record | Nothing more |
| `5xx`, `outcome_unknown`, the connection dropped | The pressed button stays busy | Reads the card again. If the card shows the answer, the card settles. If the read fails too, the buttons hold at 40% and the card says "Couldn't tell whether your answer went through." with **Check again**, which only reads. Nothing is sent again until a read shows the card still waiting (D-1013) |
| The person is not the decider | No buttons; "Waiting for the account that added this computer to decide." (`copy.ts:78`) | Nothing |
| Reconnecting, Offline, Unreachable | Every button disabled; "Reconnecting… You can decide once Botroom is back." ([19](../../blueprint/19-approvals.md#reconnecting)) | Buttons return only after the snapshot that the reconnect fetches lands (D-615) |

```
the same card, three moments later
╭─────────────────────────────╮   ╭─────────────────────────────╮
│ ◕◕ ButlerBot wants to send  │   │ ◕◕ ButlerBot wants to send  │   You gave ButlerBot access to
│ Send 1 email                │   │ Send 1 email                │   send to sam@example.com for
│ 1 email to sam@example.com  │   │ Reconnecting… You can decide│   30 days · Undo
│ ┌─────────────────────────┐ │   │ once Botroom is back.       │
│ │   Run once   (held 60%) │ │   │ [ Run once ]   (disabled)   │   a lasting change leaves one line;
│ └─────────────────────────┘ │   │ [ Don't run ]  (disabled)   │   Run once alone leaves nothing
│ [ Don't run ]  (disabled)   │   ╰─────────────────────────────╯
╰─────────────────────────────╯
 busy: waiting for the server       held: the connection is down     settled (after 240 ms)
```

## Push asks at the moment it matters, in N5

N5 is main rung 19b: "My iPhone and Mac tell me when a bot needs me, and I answer from the lock screen." The server side is [11](11-server-changes.md) (D-NAT-021); this section is the client and the rules both sides keep.

### The priming row appears after the first send, not at first launch

The apps never ask for notification permission at first launch (D-NAT-055). They ask after the person's first send on this device in an N5 build: the moment a bot might next need them. Grok Bot asks during onboarding, on a screen of its own ("Allow Push Notifications?" with Later and Enable Notifications, `grokbot-ios/s-023.png`). At that point the person has no bot and no reason to say yes, and a declined system prompt cannot be shown again; the person must find the switch in the system's Settings.

The row sits at the end of the transcript, under the status line, as a quiet matte card. It is not a `DecisionCard`, because it decides nothing about a bot:

```
│ ◕◕ Reading the six listings…  │
│ ╭───────────────────────────╮ │
│ │ Get told when a bot needs │ │  the words of [25]
│ │ you.                      │ │
│ │          [Later] [Turn on]│ │  Turn on is primary
│ ╰───────────────────────────╯ │
```

- The words are [25](../../blueprint/25-ios-app.md#screens)'s: "Get told when a bot needs you." with **Later** and **Turn on**.
- **Turn on** asks the system for `.alert` and `.badge`, and for `.sound` only when the person turned sound on in the app's notification settings (D-810). By default Botroom makes no sound ([24](../../blueprint/24-attention-and-notifications.md#the-room-taps-you-on-the-shoulder-only-when-it-must)). If the person allows, registration runs (below) and the row goes. If the person declines, the row goes, and Settings → Notifications says "Notifications are off for Botroom in the system's Settings." with **Open Settings**.
- **Later** hides the row. It comes back once, at the first send at least 7 days later. After a second Later, it lives only in Settings → Notifications. Asking more than twice is the engagement machinery Botroom does not build ([24](../../blueprint/24-attention-and-notifications.md#batching-and-no-engagement-shaped-proactivity)).
- If permission was already decided (granted or denied in the system), the row never shows.
- The row is the same on the Mac.

### Registration ties one device row to one account

1. After authorization, the app calls `registerForRemoteNotifications`. The token arrives as bytes and is sent as lowercase hex.
2. `devices.register {token, environment, platform, bundleId}` (v1, session-only, D-NAT-021). `environment` is `production` for TestFlight and App Store builds and `sandbox` for development-signed builds, read from the `BotroomAPNsEnvironment` Info.plist key that the build settings set ([01](01-architecture.md#build-settings-live-in-xcconfig-files)), never guessed (spike S506 confirms TestFlight is `production`). `platform` is `ios` or `macos`: the Mac and the iPhone register separately, one row each. The body has no label: the server builds it from the platform, never from the device's personal name or a user agent ([11](11-server-changes.md#4-device-registration-n5), [24](../../blueprint/24-attention-and-notifications.md#data)). The response's device `id` is kept in `accounts/<partition>/device.json` ([02](02-data-model.md#the-push-registration-remembers-what-the-server-holds)).
3. The registration is idempotent on `token` (D-NAT-042), so the app calls it on every launch. That is how a refreshed token reaches the server. If the token changed, the app registers the new one, then calls `devices.remove {id}` for the old row.
4. If the person turns notifications off in the system's Settings, the next launch sees `.denied` and calls `devices.remove`.
5. Sign-out calls `devices.remove` first ([04](04-sign-in-and-reach.md#sign-out-ends-the-sign-in-on-the-server-first-then-wipes-the-device)). A token APNs reports as `410 Unregistered` or `400 BadDeviceToken` is deleted by the server with nobody doing anything (B3).

Settings → Notifications holds one switch, "Notifications", and **Send a test**, which asks the server for a `test` push ("Botroom" / "Notifications are on for this device.", `web/pwa/sw.js:101`). One switch, as [24](../../blueprint/24-attention-and-notifications.md#questions-and-spikes) specifies (Q122).

### The payload carries the message itself

A push carries the bot's name and the message itself, so the person can tell from the notification whether it matters (D-1221). The system's own preview setting decides what a locked screen shows. `apnsNotification` in `server/notifications/apns-payloads.ts` builds the payload, and the web push rules it shares are in [24](../../blueprint/24-attention-and-notifications.md#push-carries-the-message-and-withdraws-it-once-the-item-is-past).

```json
{ "aps": {
    "alert": { "title": "ButlerBot", "body": "Book the 09:10 train to Leeds? (Yes / No)" },
    "badge": 2,
    "category": "question",
    "thread-id": "chat:<sha256(chatId), base64url, 22 chars>",
    "mutable-content": 1,
    "interruption-level": "active",
    "relevance-score": 1,
    "sound": "default",
    "filter-criteria": "bot:<botId>",
    "target-content-id": "chat:<chatId>" },
  "v": 1, "kind": "input", "botId": "<botId>", "botName": "ButlerBot",
  "tag": "<per-conversation tag, as web push>",
  "url": "/b/<botId>/c/<chatId>?card=intent-<id>",
  "chatId": "<chatId>", "cardId": "intent-<id>",
  "body": "Book the 09:10 train to Leeds? (Yes / No)",
  "expiresAt": 1765459440000,
  "options": ["Yes", "No"] }
```

Headers: `apns-push-type: alert`, `apns-priority: 10`, `apns-topic` the bundle id, and `apns-expiration` one hour ahead or the item's own expiry, whichever is sooner. The collapse id is per card for a waiting item and per chat and kind otherwise, so a newer push for the same card replaces the older banner.

| `kind` | Title | Subtitle | Body | Interruption | Category | Opens |
|---|---|---|---|---|---|---|
| `input`, `escalation` | The bot's name | The item's subtitle (the group's name for an escalation), with "· {n} asks" when more than one waits | The message, or "Needs you" when there is none | `active` by default, `passive` for a passive item and `time-sensitive` only for explicit urgency | See [the actions](#lock-screen-actions-answer-one-ask) | The live card |
| `result` | The bot's name | none | The start of the reply, or "A reply is waiting" | `active` | `reply` | The result |
| `test` | "Botroom" | none | "Notifications are on for this device." | `active` | `open` | Home |
| anything the app cannot read | "Botroom" | none | "Something needs you" | as sent | `open` | Home |

Why these words:

- **The message itself (D-1221).** BK: "Currently notifications just say PA needs you, they don't say the actual message, please fix that." A push that names only the bot makes the person open the app to learn whether it matters. `body` is at most 220 characters, with Markdown and control characters removed (`server/notifications/push-messages.ts`).
- **The server writes `aps.alert`**, unlike the web, where the service worker builds the text. iOS shows `aps.alert` as is when the Notification Service Extension does not run in time (D-NAT-043).
- **Time-sensitive for a waiting bot.** A bot blocked on a person is the one thing worth breaking through a Focus, and the person can still turn that off per app in the system's Focus settings. A finished reply is `active`. Every alert except a `passive` one plays the default sound.

The app validates `url` before following it: it must start with `/b/` and match `/b/{botId}/c/{chatId}` with an optional `?card=`, else the app opens Home, as the web's `safePath` does.

### The bot's face appears on the notification, from the device

The Notification Service Extension adds the bot's face as the sender's picture (D-NAT-036). It reads `botId`, loads the rest-pose still the app rendered into the app group (64 pt at 3×, `faces/<partition>/<sha256(botId)>-rest-<light|dark>.png`, D-NAT-067), and makes the notification a communication notification through `INSendMessageIntent` with an `INPerson` named for the bot. When the payload has an `https` `imageUrl`, it downloads that image (4 s timeout, at most 5 MiB) and attaches it. It also removes delivered notifications whose `expiresAt` has passed. It draws nothing, reads no sign-in and adds no text. If no still exists (a bot made on the web since the app last ran), the notification shows as sent, with the app icon.

On iOS, the notification content extension `BotroomNotificationContent` draws the expanded notification for every category: the title, subtitle, full body, up to three answer options, the expiry and the attached image (`apple/BotroomNotificationContent/NotificationViewController.swift`).

```
iPhone lock screen, dark
┌───────────────────────────────┐
│            9:41               │
│    Thursday 13 November       │
│                               │
│ ╭───────────────────────────╮ │
│ │ ◕◕  ButlerBot        now  │ │  the bot's face as the sender
│ │     Book the 09:10 train  │ │  the message itself
│ │     to Leeds? (Yes / No)  │ │
│ ╰───────────────────────────╯ │
│ ╭───────────────────────────╮ │
│ │ ◕◕  Job Finder      12m   │ │
│ │     Three roles match…    │ │  the start of the reply
│ ╰───────────────────────────╯ │
└───────────────────────────────┘
```

### Lock-screen actions answer one ask

The server picks a category only when the notification stands for exactly one waiting ask (`apnsCategory` in `server/notifications/apns-payloads.ts`). "Needs you · 3 asks" with a Run once button would answer one ask the person cannot see while two others wait, so more than one ask gets `open`. The app registers the categories in `NotificationCoordinator.install` (`apple/Packages/BotroomKit/Sources/BotroomFeatures/Notifications/NotificationCoordinator.swift`):

| Category | Used for | Actions |
|---|---|---|
| `approval` | one waiting approval (`approval-` card) | **Run once** `RUN_ONCE`, **Don't run** `DONT_RUN`, **Open** `OPEN` |
| `policy` | one waiting policy card (`policy-` card) | **Approve** `APPROVE_POLICY`, **Deny** `DENY_POLICY`, **Open** |
| `setting` | one waiting setting card (`setting-` card) | **Apply** `APPLY_SETTING`, **Not now** `DISMISS_SETTING`, **Open** |
| `question` | one waiting question (`intent-` card) | **Reply** `REPLY` (inline text), **Open** |
| `reply` | a finished request, a finding or an escalation | **Reply** (inline text), **Mark as read** `MARK_READ`, **Open** |
| `open` | more than one ask, a test, or any other card | **Open** |

Every action that answers a card or sends a reply carries `authenticationRequired`. **Don't run** and **Deny** are also `destructive`. **Open** is `foreground`. Tapping the notification body always opens. The handlers are in `apple/Packages/BotroomKit/Sources/BotroomCore/Notifications/NotificationActions.swift`:

- **Approve** and **Deny** read the chat's cards and answer the policy card only while it is still pending.
- **Apply** and **Not now** answer the setting card the same way.
- **Reply** on a question answers that question card while it is pending. Otherwise, and on a `reply` notification, it sends the text as a new message in that chat.
- **Mark as read** reads the chat's attention and posts a read-through receipt up to its newest reply.

The policy category puts **Approve** and **Deny** on the lock screen. That changes D-1013, which gave a policy card's notification `open`. No decision records the change yet. Whether a lock-screen Send is ever right is open question Q546 in [16](16-open-questions.md).

A shell card that also offers a grant is still an approval: Run once on the lock screen is the narrow yes, and the grant stays on the web (D-NAT-057).

```
long-press: the expanded notification
╭───────────────────────────────╮
│ ◕◕  ButlerBot           now   │
│     Run git push origin main  │
├───────────────────────────────┤
│ Run once                      │  Face ID first
│ Don't run                     │  Face ID first; red, the system's destructive style
│ Open                          │
╰───────────────────────────────╯
```

**Run once** and **Don't run** run in the app's own process, launched in the background after the device is unlocked:

1. Read the sign-in from the Keychain ([04](04-sign-in-and-reach.md)). With none, post a local notification "Sign in to Botroom to answer." and stop.
2. `GET /api/v1/approvals/{cardId}` with a 5 s timeout. If the card is no longer pending, compare: already decided the same way means nothing more to do; anything else is a failure (step 5).
3. Persist the `operationId` with the card id and the answer, then `approval.decide {operationId, expectedRevision, fingerprint, decision}` from the card just read. No `dwellMs`: the person never saw the card, and the server can tell a lock-screen answer by its absence.
4. On `approved` or `denied`, remove the delivered notification for that tag. Nothing else happens; the person is not told twice ([03](03-design-concept.md#the-journeys-end-to-end), journey 3).
5. On any failure, unknown outcome included after one `operation.read`, post a local notification with the same thread id: title the bot's name, body "Couldn't answer. Open {bot}.", category `open`. The card waits in the app with its true state. The app never reports a success it did not receive (B7).

The whole handler runs inside `beginBackgroundTask` and must finish within 25 s; at the limit it posts the failure notification. Spike S507 checks the sequence on a locked TestFlight iPhone. On the Mac the same categories and handler apply; the Mac shows a notification's actions under **Options** to the signed-in user, so `authenticationRequired` adds no prompt there.

Tapping **Open** or the notification opens the app at `url`: the conversation, at the live card, with the arrival pulse. An escalation's `url` opens its group at the message. A card in a group's thread opens the group with the card in a sheet. If Botroom cannot be reached, the card shows held with "Reconnecting… You can decide once Botroom is back.", and the connection line says what to check ([04](04-sign-in-and-reach.md#reach-is-tailscales-job-and-the-app-says-so-when-it-fails)). A push arrives off the tailnet; answering needs the tailnet.

When the push includes a non-empty body and the app can identify the chat, `RoomStore.prefetch(payload:)` supplies a preview while the conversation loads. In a bot chat, `ConversationTopInset` shows the title and up to three lines of text. The preview can appear before the live card is ready. [Time both steps on an iPhone](12-testing-and-release.md#check-a-real-notification-on-iphone).

### The badge is the count, and it falls when the rows do

The app badge is `counts.actionable`, the same number as the row, the menu bar and the web ([24](../../blueprint/24-attention-and-notifications.md#the-number)). It is cleared by clearing items, never by opening the app.

- Every alert push carries `aps.badge` with the account's count at send time.
- **When the count falls without a new alert** (a card answered on the web, a failure seen, a card that expired or was withdrawn, D-NAT-081), the server sends a badge-only push to each of the account's devices: `{aps:{badge:n}}` with `apns-push-type: alert` and `apns-priority: 5`, no alert, no sound, with collapse id `badge` and inside the cap of 6 pushes per device per minute (D-NAT-044, [11](11-server-changes.md#who-is-told-and-when)). A badge-only push shows nothing and interrupts nobody, and without it a phone keeps saying "2" after BK answered both on the Mac. Spike S520 checks delivery to a TestFlight build.
- When the room state changes and the attention count is available, `NotificationCoordinator.roomChanged` checks delivered alerts against active cards, waiting bots and unread chats. It removes stale alerts even if the background clear never arrived. Check Notification Centre separately from the badge.
- While the app is active, it sets the badge from every `attention.read` (`setBadgeCount` on the iPhone, the Dock tile on the Mac).
- A muted bot's items still count. The badge is the count, and muting changes what buzzes, not what waits.

### A notification goes away once its item is past

The server records each delivered alert in `push_active` and withdraws it once its item no longer waits, its `expiresAt` passes, or its chat has no unread reply (D-1221, [24](../../blueprint/24-attention-and-notifications.md#a-notification-goes-away-once-its-item-is-past)). For the apps it sends a background push, `kind: 'clear'`, with `apns-priority: 5`, collapse id `clear` and the current badge. The payload names `clearedTags`, `clearedCardIds` and `clearedChatIds`, at most 50 of each. The app removes every delivered notification that matches with `removeDeliveredNotifications` (`NotificationCoordinator.swift`). The Notification Service Extension also removes expired notifications each time a new push arrives.

### No banner for the conversation on screen

The server cannot know what is on screen, so the app suppresses (B3). In `willPresent`, while the app is active:

| The notification is for… | Presentation |
|---|---|
| The bot whose conversation is open and visible, with no sheet over it | `.badge` only. The card arrives in place with its own motion and one haptic |
| Anything else | `.banner`, `.list`, `.badge` |

A result for the conversation on screen is not sent at all, because the person is in that conversation (D-693). The rule is checked on a device, not only in a unit test: with the app open on ButlerBot, an ask from PA shows a banner. Grok Bot's iPhone 1.0 silenced every bot while its app was open. The app reports that presence the way the rung 2d attention slice defines it for the web; the local suppression is the backstop. A Mac stream held open in the background (D-NAT-046) is not presence: it carries `?presence=background`, and the server leaves it out of the away check ([11](11-server-changes.md#the-away-check-ignores-a-background-mac-stream-n5)).

### A finished task while away pushes once

From N5, the end of a person's request pushes once when that person is not in the conversation (D-693, D-NAT-071, [24](../../blueprint/24-attention-and-notifications.md#who-is-told)). It goes to the account that made the request: one notification with the start of the reply, opening the result (D-1221). A request that ends on a card sends that card's push and no second one. A progress note, a schedule's result, a wake's result and a dream digest never push.

In the app, the same moment is one happy beat on the face for 1.8 s, and the roster row's line becomes the start of the reply. A `.success` haptic fires only if the person is looking at that bot ([03](03-design-concept.md#motion)).

### The Mac tells the person the same way, plus the menu bar

The Mac app registers its own device row and gets the same pushes, categories and actions. Its notifications use the system's banner style.

**While the person is at the Mac, the Mac takes the notification and the iPhone stays quiet (D-NAT-084).** The Mac app's stream says where the person is: no flag while a Botroom window is key, `presence=nearby` while no Botroom window is key but the screen is unlocked and the last input was under 2 minutes ago, and `presence=background` otherwise (D-NAT-071). While any of the account's Mac streams is unflagged or `nearby`, the server sends an alert push to that Mac only, not to the account's iPhones. When the Mac locks, sleeps or sits idle for 2 minutes, the stream changes to `background` and the next push goes to the iPhone too. Badge-only pushes go to every device, so every badge stays right. One card, one buzz: two devices buzzing for the same card is two interruptions (D-612).

From N7 the menu bar face is always present while the app runs (D-NAT-023, [08](08-the-mac-app.md)). It shows the bot that most needs the person, else the one working longest, else the person's first bot at rest, in the system's monochrome template style ([03](03-design-concept.md#mac-menu-bar-panel)). Its count appears beside it only when something waits. A decision arriving turns that face to its needs-you pose; that turn is the Mac's one interruption. The menu bar panel does not list what waits (D-NAT-179).

### Muting a bot is one action on its row, and a switch on its profile from N8

From N5 a bot is muted from its roster row: a trailing swipe on the iPhone ([09](09-the-iphone-app.md)), and **Mute notifications** or **Unmute notifications** in the row's context menu on the Mac ([08](08-the-mac-app.md)). From N8 the bot's profile also has one switch, **Notifications**, on by default, with the caption "The bot list still shows what waits from a bot you mute." Muting adds a `push_muted_bots` row and the server sends that bot's pushes to nobody on this account (B3). It is optimistic (D-NAT-029): the row or the switch changes at once, the server call (`bot.notifications.update`, [11](11-server-changes.md)) runs behind it, and a failure changes it back with the reason. The bot's items still show on its row, still count in the badge and the menu bar, and still show their cards. There is no global "never notify" mode beyond the system's own switch, and no quiet hours ([24](../../blueprint/24-attention-and-notifications.md#batching-and-no-engagement-shaped-proactivity), D-480).

### The Live Activity is a pose, in N10

A Live Activity shows one working bot on the Lock Screen and in the Dynamic Island: its face as per-bot stills from the app's engine (D-NAT-067), its name, its status line and the elapsed time (B4). It starts when a run starts from the phone, or when the person taps **Follow** on a working bot; it ends on done, needs you or failed, keeps **Reply ready** for 15 seconds or another final state for 2 minutes (D-NAT-227), and goes stale after 15 minutes without an update. It is updated by `liveactivity` pushes on `bot.activity`, registered with `live-activities.register`. It carries the same words as the status line and never message text. The full design is [09](09-the-iphone-app.md) and [06](06-faces-and-the-room.md); spike S511 decides whether the poses read at Dynamic Island size. On the Mac it waits for macOS 27.3 ([14](14-roadmap.md), N10).

## A bot can ring the iPhone instead of pushing, in N12b

The account switch enables incoming calls. Each trigger has its own rule (D-NAT-215 amends D-NAT-091 and D-NAT-092).

| Trigger | Set by | Rings for |
|---|---|---|
| `request_done` | The person's own message, "call me when it's done", recorded by the bot's `call_me` tool | The end of that request, when the `result` push would go |
| `request_needs_you` | The person's own message, "call me if you need me" | An urgent need for the person’s input on that request |
| `schedule` (N12c) | A schedule with call delivery | After the reply reaches chat |
| `urgent` | The bot’s urgent-call switch | The person must act now and waiting has an imminent consequence |

In a direct chat, `call_me` with `done` or `needs_you` requires a request from the owner. With `urgent`, the bot must give the action and the consequence of waiting. It needs the switch or a matching one-off request. A pending card or its expiry never triggers a call. [One-off callbacks](../../live-calls.md) use `call_back_later` and leave recurring schedules unchanged.

**Who rings, and what falls back.** For an item that rings, the account's iPhones with a VoIP token get a VoIP push, and every other device, the Mac included, gets the ordinary push at the same moment (D-NAT-094, D-NAT-099). An iPhone that does not report ringing within 20 s, a call not answered in 40 s, or a dead VoIP token gets the ordinary [push](#the-payload-carries-the-message-itself) instead; that push is also the missed-call notice. A decline means "not now": nothing more is sent, and the item waits on its row with the badge. Nothing retries, because [24](../../blueprint/24-attention-and-notifications.md#batching-and-no-engagement-shaped-proactivity) forbids a repeated nudge.

**What the call shows and says.** The system call screen shows the bot's name only, and the call stays out of Phone Recents (D-NAT-095). Answering on a locked phone connects voice immediately unless Botroom App Lock is turned on, in which case the device voice says "It's {bot}. Unlock your iPhone to hear it." and connects as soon as the phone unlocks (D-NAT-096). Once connected, the bot gives its check-in or asks for the specific input and explains why it cannot wait. It leaves decisions on their cards (D-NAT-215). The voice is N12's voice mode inside the call ([10](10-voice.md#a-call-is-voice-mode-started-by-a-ring-n12b)).

In **Settings > Notifications**, enable **Phone calls on iPhone**. For each unmuted bot, **Call me for urgent needs** also allows that bot to ring without a direct request.

**No quiet hours.** Botroom keeps D-480 and D-517: the system's Focus and Sleep decide whether the phone rings, and Botroom never bypasses Focus. A call that Focus silences ends as missed, and the push fallback applies (D-NAT-102). The bounds are the device's, not a budget: one live call per account, one call per request and per item, and a fuse of 4 rings per account per hour (D-NAT-100).

## What never happens

Each of these is a defect if it ships:

- A decision that settles before the server answers. No optimistic approve, no local "approved" state (D-342, B7).
- A notification action the web card cannot perform. The apps are a second client of one policy (D-342).
- Message text, card text, a command, a file name, a tool argument or a secret in a Live Activity (B3, B7). A notification carries the message itself (D-1221).
- A push for anything but a waiting ask, an escalation, the end of a person's request while away, a material unsolicited finding (D-775), a schedule result the person turned on (D-810), or a test. A `failure` alone never pushes; a person's own request that ends on one pushes the start of the reply (D-462, D-1221).
- More than one notification per conversation at a time, a digest, a "we missed you", a streak, a repeated nudge for an item the person is leaving alone ([24](../../blueprint/24-attention-and-notifications.md#batching-and-no-engagement-shaped-proactivity)).
- A sound, a red dot on a face, or a count on a face (D-124).
- A blanket "always allow" or a never-ask mode in either app, or a grant wider than the server offered (D-330, D-NAT-169).
- A saved command rule wider than the one exact command the card shows (D-331, D-NAT-172).
- A grant or a secret answered from a notification or the lock screen (D-NAT-169).
- A permission prompt at first launch (D-NAT-055).
- A badge that disagrees with the rows, or a needs-you pose that outlives its card (D-NAT-081).
- A silent failure of a lock-screen action, or an action blocked by a failed check with nothing shown (D-NAT-082).
- The same card buzzing the Mac and the iPhone while the person is at the Mac (D-NAT-084).
- A call the person did not choose, a call that decides a card, a bot heard before unlock while App Lock is on, or a retried call (D-NAT-092, D-NAT-094, D-NAT-096, D-NAT-098).

## What this document adds to the decision log

- **D-NAT-053:** a `result` push reads "A reply is waiting" under the bot's name, and the web takes the same words.
- **D-NAT-054:** a notification offers Run once and Don't run only when it stands for exactly one waiting ask that is an approval; everything else offers Open.
- **D-NAT-055:** the apps ask for notification permission after the first send on the device, with a row that can be put off twice, never at first launch.
- **D-NAT-057:** replaced by D-NAT-169. The apps open the grant sheet and the credential form.
- Later the same day: **D-NAT-081** (what waits clears on expiry), **D-NAT-082** (a failed check says so with Try again), **D-NAT-083** (the grant link, replaced by D-NAT-169), **D-NAT-084** (an active Mac takes the notification), and **D-NAT-091** to **D-NAT-103** (calls).

Spike S520 (the badge-only pushes of D-NAT-044 to a TestFlight build) is a check inside N5 that reuses S506's setup. It is not a third unknown for N5.
