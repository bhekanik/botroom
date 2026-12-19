# 09: The iPhone app

The iPhone app is the room in the pocket. Opening it is glancing through the doorway: who is in, who is working, who is waiting on me ([03](03-design-concept.md)). It is built like a messaging app whose contacts are colleagues, as Grok Bot is (D-673, D-NAT-003): one list, a pushed conversation, a header face pill, floating round controls and the composer at the bottom. Botroom keeps one conversation per bot. It has no threads, reactions or pinned main bot. The account initials in the header open Settings.

Three rules from doc 25 decide every screen, and each has its reason:

- **One hand.** Keep Send, Stop, a card’s primary button and sheet actions in the bottom third. On Home, keep Search at the bottom right so the person can reach it with the right thumb. Keep controls at least 8 pt from the top and right edges.
- **Sheets for anything temporary, pushes for places.** A conversation is a place, so it is pushed. Search, a bot's profile, Settings, a file and the face editor are tasks, so they are sheets. A sheet never covers the composer of the screen under it (D-112).
- **Back goes one level, always.** No tab bar. A back chevron of the same size in the same place on every pushed screen, and the left-edge swipe that does the same (D-112).

## Home puts Search at the bottom right

```
┌───────────────────────────────┐
│ 9:41                    ▮▮▮ ▰ │
│ (BK)       Botroom       Room │
│                               │
│ ◕◕  ButlerBot      Working 2m │  44 pt face · name · live status (tabular)
│     Checking the invoices     │  meta token, one line
│ ◕◕  PA                  09:12 │
│     Three roles to review    ●│  quiet unread dot
│ ◕◕  Job Finder      Yesterday │
│     Sent the CV to Ashby.     │
│ ◕◕  DevBot          Yesterday │
│     Couldn't finish · Ollama… │  destructive text names the reason
│                               │
│ ─────────────────────────────  │
│ (+  New group)            (⌕) │  native bottom toolbar
└───────────────────────────────┘
```

Home is the root of one `NavigationStack`. **What the eye lands on first** is the column of faces, then the one face whose pose differs (working, pleading), then the attention count. Everything that is not a face is a caption.

- The title “Botroom” sits in the navigation bar between the account initials and Room.
- The floating bottom toolbar groups New bot (`plus`) and New group (`person.2.badge.plus`) on the left. A flexible space separates them from Search (`magnifyingglass`) on the right. Each opens its own sheet. Use the system glass and 44 pt targets (D-NAT-014, D-NAT-165, D-NAT-216).
- **No row above the roster.** There is no "Since you were away" row (D-NAT-186). What waits is on the rows, in words (D-NAT-179, [07](07-needs-you-and-notifications.md)). The title's menu has **Mark all as read**.
- Personal pins use paired portraits where they fit and larger rows elsewhere ([D-NAT-218](15-decision-log.md#d-nat-218-personal-pins-use-the-same-large-faces-on-iphone-and-mac-bk-2026-12-13)). The list follows the live order in D-774 and D-1140.
- Recent rows have a 44 pt face ([06](06-faces-and-the-room.md), D-NAT-060), a name and the message time. The preview shows what waits, then any activity, then the latest message (D-661). The dot sits before the face. A failure names its reason in `destructive` text.
- The account initials open Settings. The 32 pt monogram has a 44 pt target.
- **The Room button** (N11) is in the top bar, SF Symbol `house`. It opens the web's room full screen; its close button returns to the list. The list keeps the whole screen, and the room runs only while it is open (BK, D-NAT-183, [06](06-faces-and-the-room.md)). A band above the list, 40% of the screen, was built first and removed.

Row gestures (D-NAT-029 makes mute optimistic):

| Gesture | Action | Rung |
|---|---|---|
| Tap | Push the conversation | N2 (N1 rows are not tappable) |
| Trailing swipe | Mute or Unmute this bot's notifications | N5 |
| Long-press | A menu: Open, Bot profile, Mute notifications | N8 |

An empty roster shows one line in the middle of the screen: "A bot is a colleague with a job. Make one in Botroom on the web." From N8 it is one sentence and one button: "A bot is a colleague with a job." / **New bot** ([03](03-design-concept.md#key-moments)).

Groups are rows in the same list from N2, and each opens its group conversation ([05](05-the-conversation.md#a-row-is-a-face-a-name-and-one-line)).

## Navigation is one stack, and sheets carry tasks

```
NavigationStack (Home)
 ├─ push ─▶ Conversation ─▶ push ─▶ Computer view (read-only, N8)
 └─ push ─▶ Group conversation

Sheets
 ├─ Search ........... from Home ⌕, and the conversation's long-press "Find in {bot}"
 ├─ New bot .......... from Home +
 ├─ Bot profile ...... from the conversation's face pill
 │    └─ Face editor . stacked over the profile
 ├─ File preview ..... from a file tile or a Library item
 └─ Settings ......... from the account initials
```

Deep links (`botroom://b/<botId>`, `botroom://b/<botId>?card=<cardId>`) rebuild the stack from Home, so the back chevron always leads home in one or two steps ([03](03-design-concept.md) "Always present"). A push from a notification never stacks on top of an unrelated conversation; it replaces the path.

### Sheets and their detents

Every sheet has one Close button (top left, `xmark`, 44 pt) and the swipe down, and both do the same thing ([03](03-design-concept.md) shared patterns). Every sheet uses the system's sheet and its glass (D-NAT-014).

| Sheet | Detents | Opens at | Why | Rung |
|---|---|---|---|---|
| Search | `.large` | `.large`, field focused, keyboard up | Results need the height, and typing starts at once | N7 |
| New bot | `.medium`, `.large` | `.medium`, name field focused | One step (D-125): 96 pt face, name, Change face, Create. The keyboard lifts it | N8 |
| Bot profile | `.fraction(0.9)` | 0.9 | D-112: the conversation stays visible behind it as context | N8 |
| Face editor | `.large` | `.large` | Grids of 12 bodies and 11 colours under a 96 pt preview | N8 |
| File preview | `.large` | `.large` | `QLPreviewController` with Share | N6 |
| Settings | `.large` | `.large` | A full-height sheet keeps the swipe to dismiss. `fullScreenCover` would lose it, and one dismissal gesture everywhere is the rule | N1 |

## The conversation has a floating glass header

```
┌───────────────────────────────┐
│ (‹) (◕◕ ButlerBot)        (▭) │  three glass controls float over the transcript
│     Reconnecting…  Retry now  │  connection line, only when not live
│        Yesterday 6:41 PM      │
│ ╭───────────────────────────╮ │
│ │ I've put the six stays    │ │
│ │ side by side in "SA trip".│ │
│ ╰───────────────────────────╯ │
│        ╭────────────────────╮ │
│        │ book it for the 25th│ │
│        ╰────────────────────╯ │
│  ◕◕                           │  20 pt face, thinking pose
│ (+) ╭ Message ButlerBot [mic]╮│  glass composer; + outside the field
└───────────────────────────────┘
```

The transcript, the cards and the composer are [05](05-the-conversation.md)'s. The iPhone frame around them:

- **The header floats.** The approved iPhone direction hides the system navigation bar's background and keeps Apple's Back control and swipe (D-NAT-134). The face pill and composer use custom glass. Under Reduce Transparency they turn `card` with a 1 pt `border` hairline. There is no computer button (D-NAT-173).
- **Back** (`chevron.left`, a 44 pt circle) pops to the previous screen. The left-edge swipe does the same.
- **The face pill** is centred: the 28 pt live face and the name in the title token, no title or subtitle (D-661). Tapping it opens the bot profile sheet. It is the same pill as on the web and the Mac, and there is no other way into a bot's settings (doc 25 map). The pill's glass morphs with `glassEffectID` when the profile sheet opens, so the pill visibly becomes the sheet's header.
- **The computer** is a tab of the bot profile (D-NAT-173). The header has no computer button.
- **The connection line** sits under the header when the stream is not live, in the caption token ([03](03-design-concept.md) system state).

### The computer is a profile tab (D-NAT-173)

The Computer tab shows the last picture that the server holds and the web's words for the computer's state. Opening it never wakes or connects a computer (ledger G4). It opens while the computer sleeps, because it reads from Botroom's server (D-NAT-089). A person who has control works on a screenshot: a tap clicks there, and Type, Keys and Shell are buttons. On a host that serves the live screen, **Open the live screen** opens it in a full-screen cover, in a sealed web view whose socket the app holds (D-NAT-188).

## The bot profile is a 90% sheet (N8)

```
┌───────────────────────────────┐
│ (✕)                       (⋯) │
│ [ ◕◕ ]  ButlerBot ✎           │  52 pt live face; tap → face editor
│         ● Working · 2m        │
│ Details Memory Work Library…  │  six tabs in one horizontal strip
│ ─────────────────────────────  │
│ Work      Memory    Computer  │  3-column live overview strip
│ Clear     4 notes   Idle      │
│ ─────────────────────────────  │
│ Instructions                  │
│ Handles the household's       │
│ council tax…             Edit │
│ Model          GPT-5.5      › │
│ Voice          Default      › │
│ Skills         6 enabled    › │
│ Notifications            (●)  │
│ Activity & logs             › │  deliveries, requests, calls, meetings
│ Clear conversation…           │
│ Delete this bot               │
└───────────────────────────────┘
```

The profile has six tabs: Details, Memory, Work, Library, Computer and Trust (`ProfileTab` in `ProfileTabs.swift`; legacy `requests` parses to `work`; D-1211, D-1213, D-NAT-164, D-NAT-170, D-NAT-172, D-NAT-173). Instructions, sharing, the default model, voice, skills, Clear conversation and Delete are native. Undo stays in a bar at the bottom of the profile.

The profile mirrors the Mac panel (D-NAT-065): the compact horizontal 52 pt face header with name and status dot, then **Details, Memory, Work, Library, Computer, Trust** in a single horizontal `ProfileTabRow` (stacking vertically at accessibility text sizes). Waiting items, schedules and event triggers live under **Work**; dreaming lives under **Memory**; permissions live under **Trust**; the **Daily plan & wakes** section of a bot you own (`Daily plan` vs `Event-only` state, daily plan time, next and last plan, Pause, **Plan now**, Undo, `Standing focus`, `Upcoming wakes`, `Active watches`, extra quiet windows) sits in **Details** (D-NAT-217, D-NAT-219); past deliveries, requests, calls, meetings and daily plan runs open in the **Activity & logs** sheet from **Details**. The overflow menu (`ellipsis`) holds Copy bot link and Open in the web app. Edits:

- **Rename** inline: tap the pencil, type, Return saves, the keyboard's dismiss cancels. A refused name stays open with the reason under it.
- **Face**: tap the face to open the face editor sheet. The editor's 96 pt preview cycles idle → thinking → happy every 2 s ([04](../../blueprint/04-bots-and-faces.md)). Body is a 6 × 2 grid, colour 11 swatches, eyes three mini faces, then Shuffle and Reset. **Save** appears only after a change, and saves with Undo (D-NAT-164).
- **Notifications** switch: mutes this bot's pushes server-side (`push_muted_bots`, B3). Optimistic, with the switch popping back and the reason if the server refuses (D-NAT-029). It lands in N8 with the profile. From N5 until then, the trailing swipe on the bot's row mutes and unmutes.
- In **Settings > Notifications**, enable **Phone calls on iPhone**, then **Call me for urgent needs** for an unmuted bot. [Check the phone is ready to ring](../../live-calls.md#let-a-bot-ring-your-iphone).

**How it should feel: New bot and the face editor.** These are the most face-central screens in the app. The face is large and centred, 96 pt, and the eye lands on it first; the name field and the choices sit under it, in reach of the thumb, and the sheet's chrome recedes. Every choice changes the face at once with a 160 ms morph, so the person sees the colleague take shape instead of reading a form. There is no Save until something changed, because an editor that asks to save nothing is noise.

## Search is a sheet over Home (N7)

The Search sheet has the field at the top, then bots and groups, then the results in the server's order (D-NAT-035), then the palette's actions, which are the web's (D-NAT-191). `@` and a bot's name asks it, and a former name finds a bot (D-NAT-175). A row of filters under the field holds the web's: bot, kind, date, person and artifact, and **Group by** (D-NAT-163). It replaces Grok Bot's one filter menu (s-088). A message result pushes the conversation scrolled to that message, which pulses once in the bot's colour at 12% for 600 ms. Bot results use 44 pt faces.

**How it should feel.** Search is a question asked of the room. The eye lands on the field, then on the first result's face; every result is a face, a name and one line, so the person finds a colleague before a string. The filter menu and the section headings recede. The key micro-interaction is the landing: the sheet goes down, the conversation scrolls to the message, and the 600 ms pulse shows where it is.

## Settings is a sheet with four sections and the web for the rest

```
┌───────────────────────────────┐
│ (✕)        Settings           │
│ ╭───────────────────────────╮ │
│ │ (BK) Alex Morgan      │ │  Account
│ │ botroom.example.ts.net    │ │
│ ╰───────────────────────────╯ │
│ Notifications           On  › │
│ Appearance        System  › │
│ About                       › │
│                               │
│ Manage in the web app       ↗ │  opens Safari at the origin
│                               │
│ Sign out                      │  destructive text, confirms
└───────────────────────────────┘
```

A large-detent sheet in the system's grouped form style. System UI stays SF here (D-NAT-015).

| Section | Contents | Rung |
|---|---|---|
| Account | The account card (name, email), the Botroom origin, "Manage in the web app", Sign out with a confirmation that names what is deleted from this iPhone (the cached roster and drafts) | N1 |
| Notifications | Whether notifications are allowed, with Open iPhone Settings when they are not; the muted bots with Unmute; "Send a test notification" (B3 kind `test`). From N12b, one **Calls** switch (D-NAT-093) | N5 |
| Quiet hours | The workspace quiet windows with Remove, the Sleep, Family and Sabbath presets and a custom daily or weekly window; a row says when the hours follow UTC | D-NAT-217 |
| Appearance | Follow system, Light, Dark (Q25); Nerd view, the account's own setting shared with the web (D-673); Reduce motion, on top of the system setting ([04](../../blueprint/04-bots-and-faces.md)) | N2 |
| About | Version and build, "What's new in this build" (the build's release notes, D-NAT-090), Acknowledgements (OpenMausBot's NOTICE and the libraries), and "Botroom keeps your conversations on your own server." | N1 |

Under D-NAT-145, everyday model choices, voice, notifications and general preferences need native controls.
The [everyday Settings brief](../everyday-settings-20261116.md) defines the first Voice slice and its open acceptance.
Models holds provider keys and sign-ins and the models the pickers show. Tools holds Voice, Web search, Home Assistant, Job search and the tools on computers (D-NAT-174). Tools also holds App connections and Skills. Computers and Doctor are rows of Settings. Services & technology, Connection and, with Nerd view on, Advanced are there too (D-NAT-178).
"Manage in the web app" keeps the existing infrastructure destination for what has no native screen yet (D-098). Computers, permissions, secrets, skills and Trust are native (D-NAT-172, D-NAT-178, D-NAT-184).
Grok Bot's Plugins, Auto-review, Vault and Usage rows are not taken (G5).

## One-hand rules, checked on every screen

From doc 25, made measurable for the design gate (D-NAT-033):

| Rule | Check |
|---|---|
| Deciding controls are in the bottom third | Send, Stop, a card's primary button and sheet actions lie below 66% of the screen height on a 6.3-inch iPhone |
| Search is within reach of the right thumb on Home | The centre of Search lies in both the right third and the bottom third. Both creation buttons sit left of centre. |
| Nothing within 8 pt of the top or right edge | Layout inspector on every screen |
| Targets are at least 44 × 44 pt | Including a link inside a card |
| A card's buttons stack full width, primary on top | No label wraps mid-word at AX3 |
| The composer never moves when something arrives | A card or the connection line arriving changes the transcript, not the composer's position |

## Haptics mark four moments only

Haptics are part of motion, and they follow [03](03-design-concept.md)'s table exactly. They use SwiftUI's `sensoryFeedback` with a trigger value, so a re-render never fires one twice.

| Moment | Feedback |
|---|---|
| Send | `.impact(weight: .light)` |
| A decision arriving while the conversation is open | `.impact(weight: .medium)`, once |
| Approved or answered, after the server agrees | `.success` |
| Done, only if the person is looking at that bot | `.success` |

No haptic for a tap on a row, a sheet opening, a switch or an error. Only the threshold interrupts ([03](03-design-concept.md) principle 2). Haptics stay under Reduce Motion, because they are not motion.

## Send a share from the iPhone share sheet

Open the system share sheet in Photos, Safari or Files. Choose **Botroom**, select a bot, and add an instruction if needed. Press **Send** to queue the message. The picker puts pinned bots first, then sorts by name. If a system suggestion identifies a known bot, the sheet selects that bot for you.

The extension stores the share in the App Group and tries to open `botroom://share/<id>`. If the app stays closed, open Botroom. The app checks for queued shares when it becomes active. Once you are signed in and it can resolve a bot, it tries to send the share. If the selected bot is unavailable, the app tries to match its name or use the default bot. After a confirmed send, it removes the item from the queue and opens the conversation. Check that conversation for the sent message.

The original N6 design put shares into a composer draft for a separate send. The [current share sheet](../../../apple/BotroomShare/ShareViewController.swift) authorises the queued send when you press **Send**. The [app](../../../apple/Botroom/BotroomApp.swift) owns delivery.

## The Live Activity shows a bot working, without content (N10)

A Live Activity starts when a run starts from this iPhone, or when the person taps **Follow** on a working bot (in the conversation's long-press menu on the face pill). It shows the face, the name, the status line and the elapsed time, and nothing a bot wrote (B4, B7). The face is a still pose rendered by the app per bot and per state ([06](06-faces-and-the-room.md), D-NAT-067), never the face engine, because the widget runtime cannot run it.

```
Lock screen                                     Dynamic Island, expanded
┌───────────────────────────────────────┐       ╭───────────────────────────────╮
│ ◕◕  ButlerBot                  2:41   │       │ ◕◕  ButlerBot           2:41  │
│ 44  Running a command on a computer   │       │     Running a command on a    │
│                              Open  ›  │       │     computer           Open › │
└───────────────────────────────────────┘       ╰───────────────────────────────╯

Compact                      Minimal
╭─◕◕────────────── 2:41─╮    ╭◕◕╮
╰───────────────────────╯    ╰──╯
 leading: 24 pt face        24 pt face only
 trailing: elapsed          (another app's activity shares the island)
```

| Presentation | Leading | Centre or bottom | Trailing |
|---|---|---|---|
| Compact | The 24 pt pose for the current state | none | Elapsed time, tabular, `Text(timerInterval:)` so it counts without pushes |
| Minimal | The 24 pt pose | none | none |
| Expanded | The 44 pt pose | Name (title token) and the status line, two lines at most | Elapsed time; **Open** (deep link to the conversation, or to the card when the state is needs-you) |
| Lock screen | The 44 pt pose | Name and status line | Elapsed time and **Open** |

The pose changes with each `bot.activity` push: thinking, working, writing, waiting, then the end. The state carries its meaning in the eyes, so a glance at the island reads "working" or "needs me" without words. Rules from B4:

- It ends on done, needs you or failed. The final state shows for 5 minutes, then the activity dismisses itself.
- It is marked stale after 15 minutes without an update; the elapsed time stops and the line reads "Not updated for a while".
- It never outlives the system's 8-hour limit.
- A push to an ended activity is dropped, and the app removes its registration (`live-activities.end`) when the activity ends.
- The only action is **Open**. A Live Activity never carries Run once or Don't run, because a notification is the one place an approval may be answered outside the app (D-NAT-022, B7).

Updates come from APNs `liveactivity` pushes on `bot.activity` changes, with push-to-start from iOS 17.2 (B4, [07](07-needs-you-and-notifications.md), [11](11-server-changes.md)). S511 proves the poses read at island size and update by push.

## A bot can call this iPhone (N12b, N12c)

Choose **Call** in a direct conversation to call the bot yourself. To let a bot ring you, [choose when it can call](07-needs-you-and-notifications.md#a-bot-can-ring-the-iphone-instead-of-pushing-in-n12b). The system call screen shows the bot’s name. Answering starts [voice mode](10-voice.md#a-call-is-voice-mode-started-by-a-ring-n12b).

```
Locked iPhone, ringing                   Answered (App Lock on)              Connected: voice mode in the call
┌───────────────────────────────┐        ┌───────────────────────────────┐   ┌───────────────────────────────┐
│                               │        │ PA                    0:04    │   │ (‹) (◕◕ PA)               (▭) │
│             PA                │        │                               │   │ … transcript …                │
│        Botroom Audio          │        │  "It's PA. Unlock your iPhone │   │ ╭───────────────────────────╮ │
│                               │        │   to hear it."  (device voice)│   │ │ ◕◕  Speaking · tap to     │ │
│   (Decline)        (Accept)   │        │   [ mute ] [ speaker ] [end]  │   │ │ 44  interrupt     Skip  ■ │ │
└───────────────────────────────┘        └───────────────────────────────┘   │ ╰───────────────────────────╯ │
  the system's call screen; the            holds until unlock only when      └───────────────────────────────┘
  bot's name only (D-NAT-095)              App Lock is on (D-NAT-096)          connects immediately when App Lock is off
```

- **The ring is a VoIP push** from the coordinator, topic `xyz.planetaryescape.Botroom.voip`, payload `{v: 1, callId, botName, expiresAt}` ([11](11-server-changes.md#11-calls-n12b)). PushKit wakes the app, and the app reports the call to CallKit before the PushKit handler returns, every time, even for an expired or duplicate push. iOS 26 terminates an app that does not, and repeated failures stop VoIP delivery. A push that must not ring is reported and then ended at once. The CallKit UUID is a v5 UUID from `callId`, so a duplicate push maps to the call already showing. These rules come from the companion app, with their tests as the specification ([13](13-reuse-map.md#from-the companion app-calls-read-them-dont-copy)).
- **The call screen is the system's.** `localizedCallerName` is the bot's name, the handle is the opaque bot id, and the call stays out of Phone Recents (D-NAT-095). No video, hold or keypad.
- **After the report,** the app reads the session from the Keychain and tells the server `calls.ringing` over Tailscale. If Botroom cannot be reached when the person answers, the device voice says "Can't reach Botroom. Check that Tailscale is on." and the call ends (D-NAT-101).
- **On answer,** `calls.answer` claims the call; the first device wins, and any other ringing iPhone ends its call. `CallCoordinator.bindVoice(to:)` is wired at app launch (`BotroomApp.init()`), so incoming calls start voice even on a cold background launch without mounting `HomeView` first. When Botroom App Lock is off, voice connects immediately on the lock screen using the `AfterFirstUnlock` session; when App Lock is on, the device voice says the unlock line and the app connects as soon as `protectedDataDidBecomeAvailableNotification` fires (D-NAT-096). `HomeView` keeps the active room alive across background `scenePhase` transitions while a call is live. A needs-you call shows the `DecisionCard` on screen when opened, to be tapped (D-NAT-098).
- **Decline** sends `calls.decline`, and nothing more comes for that item. **Missed** leaves the one ordinary notification (D-NAT-094).
- **Consent** is the Calls priming row and the Calls switch (D-NAT-093). CallKit asks no system permission; the microphone permission is the one from N6.
- **Focus decides.** Botroom asks for no Focus entitlement. Under Sleep Focus the call is silenced unless the person allowed Botroom, and then it ends as missed (D-NAT-102). S522 checks this on BK's phone.

**How it should feel.** A colleague calling, not an alarm. The eye lands on the bot's name on the call screen, the one thing the lock screen may show. With App Lock off, answering connects the bot's voice immediately like an ordinary phone call; with App Lock on, the unlock line ends the moment Face ID passes and the bot begins speaking. Opening the app shows `LiveCallScreen` with the bot's face and live read-along transcript.

## Siri, Shortcuts, Control Center, Spotlight and Handoff come last (N13)

The rocket rung reaches the bots from outside the app (D-NAT-037). Each surface is an App Intent, so Siri, Shortcuts, Spotlight and the Action button share one implementation.

| Intent | Phrase | What happens | Confirmation |
|---|---|---|---|
| `MessageBotIntent` (bot, text) | "Ask ButlerBot to check the council tax" | Sends the text to the bot's conversation as the person's message | Siri shows the bot and the words and asks "Send to ButlerBot?" before the send. The person spoke the request, so it is a human turn; the confirmation is the human's "send" (Q544 records this as an assumption) |
| `OpenBotIntent` (bot) | "Open ButlerBot in Botroom" | Opens the app on that conversation | none |
| `StopBotIntent` (bot) | "Stop ButlerBot" | Stops the bot's running work, as the composer's Stop does | Siri asks "Stop ButlerBot?" first, because Stop ends work already paid for |

- **The bot entity** (`BotEntity`) has the bot's id, name and the rest-pose image from the app group. It is an indexed entity, so Spotlight and Siri find bots by name. Message text is never indexed: the Spotlight index is on-device storage outside the app's own cache, and the app keeps conversation content out of it.
- **Control Center** gets one control, "Message a bot" (`ControlWidget`, iOS 18 and later), which opens the app on the last bot's composer with the keyboard up. It never sends.
- **Handoff.** Each open conversation sets an `NSUserActivity` of type `xyz.planetaryescape.Botroom.conversation` (D-NAT-077) with the origin and the bot id, never content. The Mac or the iPhone continues on the same bot if it is signed in to the same origin; otherwise it opens Home ([03](03-design-concept.md) journey 5).
- **The Siri AI preview** reaches internal TestFlight testers only (R10). S514 proves it before N13 ships.

**How it should feel.** Reaching a colleague without going to the room. In Siri's confirmation the eye lands on the bot's rest-pose face and name, then on the words that will be sent; the system's Siri chrome stays the system's. The Control Center control is one face-less symbol with the words "Message a bot", because it stands for every bot. The key micro-interaction is the confirmation: nothing goes until the person says or taps Send, and Control Center lands on the composer with the keyboard already up.

## The keyboard follows the composer

- The composer sits on `safeAreaInset(edge: .bottom)` and rides the keyboard; the transcript keeps the newest message in view as the keyboard rises.
- Dragging the transcript down dismisses the keyboard interactively (`scrollDismissesKeyboard(.interactively)`), as in Messages.
- On the software keyboard, Return adds a line and the Send button sends, because a thumb hits Return by accident.
- With a hardware keyboard, Return sends and ⇧Return adds a line, as on the Mac and the web; ⌘K opens Search, ⌘I focuses the composer, ⌘. stops the bot, Esc closes the topmost sheet. These are `keyboardShortcut` items from the same `ShortcutCatalog` as the Mac ([08](08-the-mac-app.md)).

## Dynamic Type and VoiceOver work at every size

**Dynamic Type.** Every Geist style is scaled with `relativeTo` (D-NAT-015). Faces do not scale with text: a face is identity, and a 44 pt face is already the row's anchor. At accessibility sizes (AX1 and up) a roster row lets the name and line wrap to two lines each and the time moves under the name; the header pill truncates the name before the face shrinks; card buttons stay stacked and full width; the composer grows to six lines and then scrolls. The design gate checks AX3 on every screen (D-NAT-033).

**VoiceOver.**

- A roster row is one element: "ButlerBot, working, checking the invoices, 2 minutes" with the waiting words once, when something waits. Custom actions: Open, Bot profile, Mute notifications.
- A face alone is an image labelled `"{bot name}, {status sentence}"` ([06](06-faces-and-the-room.md)). A state change is announced once, for the open bot only.
- In the conversation, the floating controls are labelled "Back", "ButlerBot, bot profile" and "Computer". The transcript is a list with a rotor of messages; a pending card is reachable and its buttons read in order, main one first.
- The connection line is announced when it appears, and only then.

## Where each part lands

| Rung | What the iPhone app gains |
|---|---|
| N1 | Home with the roster (still 44 pt faces), the attention count read-only, the account row, the connection line, Settings → Account and About |
| N2 | Pushed conversations with the floating header and the composer; the send haptic; Appearance with Nerd view |
| N3 | Live faces, the done beat, the done haptic |
| N4 | Cards, the decision haptics |

> Current code (`feat/native-answer-cards-in-app`): the list opens a row's conversation, the card is a row of the iPhone's `UICollectionView` transcript placed by time, a send's buttons are Send on top with Edit and Don't send under it (48 pt), and `.sensoryFeedback(.success)` fires after the server settles a card. See [07](07-needs-you-and-notifications.md) for what is not built.
| N5 | Notification priming, lock-screen answers, mute swipe, Settings → Notifications |
| N6 | Attachments, camera, Quick Look, dictation, the share extension, bots as share-sheet suggestions (D-NAT-104 to D-NAT-108) |
| N7 | The Search sheet |
| N8 | The bot profile sheet with the Notifications switch, face editor, New bot, rename, the computer view |
| N9 | Passkey sign-in |
| N10 | Live Activity and Dynamic Island |
| N11 | The room, behind the Room button on Home |
| N12 | Read-aloud and voice mode ([10](10-voice.md)) |
| N12b | Calls: PushKit, CallKit, the unlock gate, voice mode in the call, the Calls priming row and switch, the per-bot call switch |
| N12c | Calls at a time the person set, through a confirmed schedule |
| N13 | App Intents, Siri, Control Center, Spotlight, Handoff |
