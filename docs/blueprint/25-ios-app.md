# 25: iOS app

> Replaced in part by D-718 (2026-11-13). The phone and Mac clients are native Swift/SwiftUI apps planned in the [native-apps blueprint](../native-apps/blueprint/README.md), which owns the clients, their design and their ladder (N1–N13). The Expo stack, the shared TypeScript core, the "no native Mac app" non-goal and the i1–i5 ladder below are history. The server-side rules here still hold and the native blueprint cites them: the push payload and its words, `devices.register` and `devices.remove`, the Live Activity operations, the connection profile, and "what the app never does".

The phone is one client of Botroom, not a second product. Until the native app exists the installed web app is that client, and it already delivers install and closed-app notifications (D-104, D-105). The native apps are built alongside the web ladder (D-718, D-715, which replaced D-106's ordering). It shares one schema, one event mapping and one face design with the web (D-107), speaks the same `/api/v1` contract and the same event stream ([23](23-application-contract.md)), and draws its own clock and renderer. What it adds is what a browser cannot do: a lock-screen decision behind Face ID, a working bot's face on the Lock Screen and in the Dynamic Island, haptics, and faces at native frame rates.

## The PWA is the phone client until the native app

Installing works (D-104). The app serves a manifest, four icons generated from the real face engine and `apple-touch-icon.png`; the worker stores only hashed assets, a fixed precache and an offline page, never an API response and never the app shell. Settings → General → Install on your phone gives the steps and shows Share → Add to Home Screen on iPhone, which has no install prompt. Installing needs an https address.

Attention push works (D-105): with Botroom on the Home Screen a locked phone gets a notification when a bot needs a person, and tapping it opens that item. Only new items send one, only to an account whose own attention list lists the item, and the payload carries the bot's name, a kind and a link. No message, card text or secret.

Four gaps remain, and they are the whole reason for a native app (D-106):

1. **A decision from the lock screen.** A web notification opens the app; it cannot approve behind Face ID.
2. **Live presence outside the app.** A Live Activity on the Lock Screen and in the Dynamic Island needs `ActivityKit`.
3. **Native reach.** Haptics, faces at native frame rates and a share-sheet "Send to a bot". A Home Screen widget was on this list (D-106) and is not built (Q124).
4. **A client that feels like a client.** Safari's chrome, its scroll and its text selection stay Safari's.

Nothing else is on the list. A feature that works in the installed web app is not a reason to build it twice.

## When it starts: alongside the web ladder (D-715, D-718)

On 13 November 2026 BK kept this order for the ladder and chose to build the app alongside it in his own work (D-715). The first build needs the operations of rung 2c on the live release, and a later build needs the slices of rung 2d that it uses. When the ladder reaches rung 19, the rung accepts the app that exists and builds only what is missing. The paragraph below is the rule for the ladder's own build.

D-715 and D-106 are replaced: native work runs alongside the web ladder, in the native roadmap, and rung 19 only accepts what exists and builds what is missing ([30](30-roadmap.md), [native 14](../native-apps/blueprint/14-roadmap.md)). Rejected: starting earlier, which would have built against a moving conversation model, and shipping a native client before the design gate, which would have shipped a second opinion about the design.

Two facts changed since the plan was written, and both shape i1:

- **The PWA closed the cheap gap.** Install and closed-app notifications now ship, so the native case rests on the four gaps above rather than on "the phone has nothing" (D-106). The answer is still native, after the web app passes its design gate, and Rung 19 looks at how the PWA was used before it starts (Q29).
- **The product's object changed.** The plan assumed per-bot chat lists; there is now one continuous conversation per bot and audience (D-128, D-372). Nothing on the phone may reintroduce chats, a "New chat" affordance, a chat menu or Settle (D-131, D-132).

One Phase 0 item blocks the first build, and only BK can do it: the Apple Developer Program membership and the bundle id (Q26, action A6 in [30](30-roadmap.md)). The second household account gets the app and its own TestFlight invitation, with internal testing for both accounts in the i1 ceremony (Q27).

## What the phone must feel like

The phone is the room in a pocket. Opening the app is not opening a dashboard; it is glancing through the doorway to see who is in and what they are doing. The eye lands on one face that is doing something — turned toward the person, or at a desk, or asleep — and only then reads the name, the line under it and the time. Everything that is not a face is a caption: `--muted-foreground` at 13/18, one line, truncated.

The room is at the top of Home, taking 40% of the height above the bot list, exactly as the phone web layout has it (D-088, D-112). It is the same simulation, the same four rooms and the same daylight as the web, so a bot standing at a desk on the Mac is standing at a desk in the hand. The list below is the room's roster, not a mailbox.

Three rules decide every screen:

- **One hand.** Everything that decides is in the bottom third: Send and Stop in the composer, a card's primary button on top of a full-width stacked row, sheet actions at the bottom. Nothing that matters sits in the top 20% except a title, and there is no control within 8 pt of the top edge or the right edge where a thumb cannot reach.
- **Sheets, not pages, for anything temporary.** The bot panel, Search, the face editor, Settings and file preview are sheets: a 90% bottom sheet for the panel, a full-screen sheet for Settings, a drag-down or a Close for everything. A sheet never covers the composer (D-112). Every sheet has one dismissal gesture and one dismissal button, and both do the same thing.
- **Back goes one level, always.** No tab bar. One list, pushed screens, a back chevron that is the same size in the same place on every pushed screen, and a swipe from the left edge that does the same (D-112).

The whole surface is one column at arm's length. The seven-step type scale is kept, with reading text one step larger than on the desk — body 15/24 becomes 17/24 — because a phone is held further from the eye than a monitor; nothing else about type changes (D-085). Dark is first-class and follows the system, with the Appearance row offering Follow system, Light and Dark (Q25). Geist Sans and Geist Mono are bundled, and numerals in times, counts and the elapsed timer are tabular so a changing number does not shift the row.

```
┌─────────────────────────────┐
│  Botroom          ⌕      +  │  Search and New bot
├─────────────────────────────┤
│      the room, 40%          │  faces at work; one turns to you
│   (needs-you stops, faces)  │
├─────────────────────────────┤
│ ● ButlerBot      Working 2m │  face 40, name, one live line
│   checking the invoices     │
│ ○ Job Finder        09:12   │
│   three roles to review   ● │  unread dot, quiet
├─────────────────────────────┤
│ BK  Alex      ●        ⚙ │  account row at the bottom; ⚙ opens Settings
└─────────────────────────────┘
```

The account row sits at the bottom, where the thumb is, and it is the only way into Settings; the earlier Grok-shaped plan put initials in the top bar, which a thumb cannot reach (D-464).

**Key moments, and what makes each land:**

| Moment | What it should feel like | The interaction |
|---|---|---|
| First open after sign-in | The room is already alive; nothing is asked | Faces blink on the first frame, the list is present, no onboarding carousel and no permission prompt yet |
| Sending | The colleague heard me | The message rises 8 px in 160 ms, a light impact fires once, and the face under the last message turns to its thinking pose within 300 ms |
| A decision arriving | Something is waiting on me, quietly | The bot's row says what waits, the badge follows, the face is `needs-you`, and there is one haptic, never a repeating buzz (D-124) |
| Approving | The gate was real and the server agreed | The button shows its own busy state; the haptic tick and the 240 ms settle happen only after the server answers (D-342). What the card leaves is one of the three outcomes in [19](19-approvals.md): nothing for a one-time allow, one line for a lasting grant, a denial or a block (D-674) |
| Done | It finished while I was away | One push with the bot's name and the start of the reply when the person is not in that conversation (D-693, D-1221). In the app: one happy beat on the face for 1.8 s, the row's line changes to the start of the bot's last message, and a success haptic only if the person is looking at that bot |
| Waiting | Nobody is stuck | The face is its waiting pose and the line says what it waits for; no spinner anywhere (D-087) |
| Offline | Nothing is lost and nothing is pretended | A slim pill under the status bar, the words from the shared copy set, faces frozen in their last pose, the composer still holding the draft |
| Empty list | I can start | One sentence and one button: "A bot is a colleague with a job." / **New bot** |

Reduced motion follows the system setting and the Settings switch: nothing translates, rotates or scales, the card's row height changes at once, fades shorten to 80 ms, and each face keeps its per-state eye shape while the body stops (D-087). Haptics stay, because they are not motion.

## The map

```
Home ─────────────┬── Search (sheet) ── bot / conversation / action
  the roster      ├── Settings (full-screen sheet from the account row)
  account row     │      Account · Notifications · Appearance · About
                  │      "Manage in the web app" → Safari
                  └── + ── New bot

Conversation (pushed from a row)
  back · face pill ── Bot profile (pushed)
  the timeline                  └── Face editor (sheet)
  what the bot made, the card   └── rows: Details · Memory · Work ·
  the composer                        Library · Computer · Trust
```

The face pill at the top of a conversation opens the bot's profile, and it is the same pill on the web (D-081): the face and the name, with no title (D-661). There is no other way into a bot's settings, and no second place a bot's name appears as a button.

## Screens

| Screen | Behaviour and content | Rung |
|---|---|---|
| Welcome | The household's bot faces drift on the room colour, with **Sign in**. Password signs in without leaving the screen; **Sign in with a passkey** opens the system web sheet, whose handoff page asks "The Botroom app is asking to sign in as {name}" with Cancel or Sign in | i1 |
| Home | The room band at 40%, then the roster in the web sidebar's order (D-090): live face at 40 pt, name, one line, time, unread dot, needs-you dot in the bot's accent. The waiting words are on the row (D-1137); the account row sits below the list. Top bar: Search and + | room band, roster i1; waiting words and badge i2 |
| Conversation | Pushed. It is the default view of [05](05-workspace.md), a chat with a friend (D-673): back, the face pill, the timeline with day separators, the person's and the bot's messages, what the bot made, the live reply, the status line in plain words, a failure in one sentence, a grant line with Undo, the outside-content mark under a reply that used outside content ("From the web"), the face under the last message while working, and the one pending card at full width (D-095, D-674). No step, tool call, cost or model shows. A reply's long-press menu holds "How was this done?", which opens that request's sheet. When the account has Nerd view on, the work line shows as it does on the web | i1 |
| Decision cards | One component for approvals, questions, policy, schedule, setup and memory proposals (D-093): what will happen in plain words, "Show exact action" behind it, buttons stacked with the primary on top, a 44 pt target each. Long history in the transcript, never a dialog on top of a card | i1 |
| Composer | Text, Send or Stop, dictation, + for camera, library and the model for this conversation, a model chip only when this conversation's model was changed (D-661), and the four-file attachment subset with the shipped privacy and retention controls (D-149). Draft kept per bot, account and server | i1 |
| New bot | One step (D-125): the seeded 160 px face, a name, Create. Typing reseeds the face; the editor is i3 | i1 |
| Search | A sheet over Home with the same FTS search the palette uses (D-147, [06](06-the-conversation.md)): messages, decisions, approvals, work items, artifacts and knowledge, grouped by bot and kind, each result opening its entry's anchor; bots and actions first. The same words and the same order as ⌘K | i2 |
| Notification priming | Before the system prompt: "Get told when a bot needs you." **Later** / **Turn on** | i2 |
| Bot profile | Pushed from the face pill: large face, name, job, then rows pushing Details, Memory, Work, Library, Computer and Trust (D-091, D-395), plus a per-bot Notifications switch. Reads, plus the main actions: Dream now, pause a schedule (D-173) | i3; switch i2 |
| Face editor | A sheet: 12 bodies, 11 colours, 3 eye styles, a live preview cycling idle → thinking → happy every 2 s, Shuffle and Reset (D-123) | i3 |
| Library file | Quick Look with Share | i3 |
| Computer | A run's progress and its recent screenshots, read only. Remote control of a bot's computer from the phone is not planned ([15](15-computers-and-workers.md)) | i3 |
| Settings | A full-screen sheet from the account row: Account (sessions, sign out), Notifications, Appearance, About. Appearance holds the Nerd view switch. It is the account's own setting, the one in the web's Settings → General, off by default, so turning it on in either place turns it on in both (D-673). Computers, Trust, Models and Skills are one row, "Manage in the web app", opening Safari (D-098) | Account and About i1; Notifications and Appearance by i5 |
| Live Activity | Face, name, status line, elapsed time; ends on done, needs you or failed | i4 |

Two statements in the original plan are now wrong and are dropped: the chat menu with "other chats" and "New chat" (D-372), and dropping groups from the phone because the product had none. Groups exist (D-180), so a group is a row in the same list, with its members' faces clustered where a bot's face would be, and opening it opens that group's conversation. Creating a group stays on the web, because hidden per-bot threads, room rules and a roster make it a multi-step surface (D-181).

## The shared core: one schema, one event mapping, two renderers

```
shared/                  platform-free TypeScript: no DOM, no React Native
  api/                   zod schemas of the contract, a fetch-injected client, query keys, error taxonomy
  live/                  event parser, epoch and cursor handling, event → invalidation map, reconnect policy
  faces/                 eyes, bodies, motion tables, Face schema, presence priority
  room/                  the / simulation: positions, pastimes, daylight, activity → place
  copy/                  the sentences both clients say ("Can't reach Botroom", "Reconnecting…")
web/                     imports shared/
apple/                  the native iPhone and Mac apps (Swift and SwiftUI, D-718)
  Botroom/               the app; faces, notifications and the Live Activity
  BotroomUITests/        the journeys; XCUITest
  Packages/              shared client code

```

Why this shape (D-107): a server change that is true on one client and false on the other is the failure mode of a second app, and one schema and one event mapping make that impossible. The boundary is enforced, not documented: a test fails if anything under `shared/` imports `react-dom`, `react-native`, or touches `window`, `document`, `navigator` or `requestAnimationFrame`. The clock and the renderer are the only things written twice, because a renderer is the one part that cannot be shared.

Today the reusable modules already exist inside the web app and are labelled as such — the face spec (`web/src/faces/face-spec.ts`), the API schema (`web/src/data/schema.ts`), activity priority (`web/src/faces/activity.ts`), the motion and eye tables, and `web/src/voice/voice-session.ts`. Moving them into `shared/` at i1 is a move, not a rewrite. Metro resolving `shared/` without a custom resolver is checked in i1.

Resolved on 2026-11-04 under the repo's `min-release-age=7` policy, not installed, and rechecked at i1: `expo` 58.0.23, `expo-router` 58.0.30, `@expo/ui` 58.0.27, `expo-widgets` 58.0.27, `expo-notifications` 58.1.8, `expo-secure-store` 58.0.2, `react-native-reanimated` 4.7.1, `react-native-svg` 15.16.0, `@shopify/react-native-skia` 2.14.0, `@better-auth/expo` 1.7.16, against server `better-auth` 1.7.14.

Rejected: **SwiftUI**, which rewrites the faces, every card, the types and the event mapping in a second language and lets the two drift; **a Capacitor or WebView wrapper**, which runs from a non-https origin, breaking the same-origin cookie and CSP model, still needs Swift for every native extra and feels like a web page.

**Check:** which native renderer keeps every face on the roster — and the room band's ten bots — at 60 fps with the shared eye morph, `react-native-svg` plus Reanimated, or Skia? (S54). It is a check inside i1, not a gate before it: the measurement on the device is the i1 done-when, and if `react-native-svg` with Reanimated misses 60 fps the renderer changes to Skia behind the shared engine (D-505).

**Spike:** does `expo/fetch` streaming read the event route through the profile's origin on the iPhone and resume with the cursor after backgrounding? (spike S55). It gates i1, which is rung 19.

## It speaks `/api/v1` and the same events

The app is an ordinary client of the contract in [23](23-application-contract.md) and the transport rules in [01](01-architecture.md). It invents no route and no envelope. The API is whole before the app starts: rung 2c builds the conversation operations in the table below, and rung 2d builds every other capability and the generated types the app shares with the web (D-710). From the first build on a phone, the API changes by addition only (D-711).

| What the phone does | Contract |
|---|---|
| Snapshot on open, and after any `reset` | `state.read` (`GET /api/v1/state?chat=`) — the caller's bots and desks, the selected desk's tail, `meta.epoch` and `meta.cursor` |
| Open a bot the caller has never opened | `desk.open`, idempotent per bot and audience, returning `201` with the desk's `chatId` |
| Older history | `transcript.read`, one page with `before`, `after`, `around` a run or `entry`, limit 1 to 200, addressed by entry id and never by position |
| Send, steer, stop | `chat.submit` with one `operationId` reused on retry, `run.stop` |
| Decide | `approval.read`, `approval.decide` with the card's expected revision and fingerprint (D-342) |
| Watch | `events.observe` — `Last-Event-ID: EPOCH:CURSOR`, at most 16 digits per part |
| Attach | `attachment.upload` mapped to a resource receipt, then `chat.submit` with the four ids (D-149) |
| Recover an unknown send | `operation.read` by `operationId`, which is how an unknown outcome is resolved instead of resent (D-050) |

Rules the app must keep:

- **Reads carry no bodies in events.** An event is a type, an epoch, a cursor and ids; the body comes from the snapshot or a fetch, so authorisation stays where it is (D-055).
- **One stream at a time, only in the foreground.** One `expo/fetch` reader on `GET /api/v1/events`, parsed by `shared/live`. iOS installs `expo/fetch` as the global fetch and `resp.body.getReader()` works. On background the reader is cancelled; on foreground the app reconnects with the last cursor and either replays or takes a `reset` and refetches.
- **Throttle like the web.** One transcript fetch per conversation at a time, starts at least 250 ms apart, one more pass if an event arrives during a request, and one coalesced fetch for workspace-wide events.
- **Never invent a retry.** Stop is idempotent and returns `cancellation_requested`, `already_terminal` or `unknown`; a failed send is retried only by resubmitting the person's own words with the same `operationId`, and only for transient classes (D-136, D-392).
- **Native requests carry no `Origin`.** The server rejects only a mismatched `Origin`, so the app passes the check unchanged and must never add one.
- **The app tolerates unknown fields and event types** and validates the ones it needs, so a server that adds a field does not break a TestFlight build.

Push registration is the one thing the contract does not yet carry. `devices.register` and `devices.remove` are added to the catalog as v1 operations before i2, with the shapes below, because every route must be classified (D-045, D-464).

## Sign-in: password natively, passkey through the system sheet

The relying party is the configured origin, never a fixed `ts.net` host (D-357, D-111). Sessions last at most 30 days, cookies are host-only, `Secure`, `SameSite=Strict` with the `botroom` prefix.

- **Password** posts to `/api/auth/sign-in/email` from inside the app. The session token lives in `expo-secure-store` (the keychain) and is sent as a `Cookie` header through `@better-auth/expo`'s own mechanism. The token never goes in a URL, a log or the app's cache, and signing out deletes it.
- **Passkey** opens the existing web sign-in page in `ASWebAuthenticationSession`, where Safari's passkey works as it does today. After sign-in the page redirects to `botroom://signed-in?code=…` with a 60-second, single-use code stored hashed; the app posts it to `/api/auth/app-exchange` and receives its own session. The handoff page names both sides: "The Botroom app is asking to sign in as {name}" with Cancel or Sign in. `@better-auth/expo`'s server plugin is used if it can do this behind the `access.mjs` allow-list; otherwise `GET /api/auth/app-handoff` and `POST /api/auth/app-exchange` are added. A code that is expired, reused or presented by another device is refused with a plain sentence and no session.
- **A native passkey is impossible here** and is not attempted: it needs an Associated Domains `webcredentials:` entry whose `apple-app-site-association` Apple's CDN fetches, and that CDN cannot reach a Tailscale-only host; `?mode=developer` does not work for TestFlight. A public association file on a Funnel port or a second domain is rejected, because it publishes the host and adds an internet-facing surface for one convenience (D-108).
- **Passkeys cannot be added from the app.** Settings → Account links to the web page, which lists each passkey with the address it works on.

Each native session is an ordinary session, so it appears in Settings → Account on the web and can be revoked there. Revocation takes effect on the phone within one request; the app shows Welcome with "Your session ended. Sign in to continue." and keeps the draft.

**Spike:** does password sign-in work natively with the token in SecureStore, and does the passkey handoff work through `ASWebAuthenticationSession` behind the `access.mjs` allow-list? (spike S53). It gates i1, which is rung 19.

## Push goes from the VPS to Apple with the message

Direct APNs with token auth, not Expo's push service, because Expo's service would route the household's notifications — including the second account's — through another processor (D-109). The payload carries the bot's name and the message itself, and the system's preview setting decides what a locked screen shows (D-1221).

**Tables** (owned by [02](02-data-model.md)):

```
push_devices(id PK, account, token UNIQUE per account, environment 'sandbox'|'production',
             platform 'ios', bundleId, createdAt, lastSeenAt)
push_muted_bots(account, botId, createdAt, PRIMARY KEY(account, botId))
```

**Routes:** `devices.register {token, environment, platform, bundleId}` returns the device id and is idempotent on `(account, token)`; `devices.remove {id}` on sign-out, and any token APNs reports as `410 Unregistered` or `400 BadDeviceToken` is deleted without a person doing anything.

**Transport:** HTTP/2 to `api.push.apple.com` for TestFlight and App Store builds, `api.sandbox.push.apple.com` for development-signed builds the simulator talks to; ES256 provider tokens from a `.p8` key id and team id in the VPS environment, refreshed at most every 50 minutes because APNs refuses tokens older than an hour. A maintained client that passes the repo's npm age and maintenance check is used; if none does, one file on `node:http2`, since the provider API is one authenticated POST. One connection is kept and reused.

**Payload:** `apnsNotification` in `server/notifications/apns-payloads.ts` builds it. The alert's title is the bot's name. Its subtitle is the item's subtitle, the group's name for an escalation, with "· 3 asks" after it when more asks wait. Its body is the message itself, at most 220 characters, or "Needs you" or "A reply is waiting" when there is none (D-1221). The custom keys are `{v:1, kind:'input'|'escalation'|'result'|'test', botId, botName, tag, url}` plus `chatId`, `groupId`, `cardId`, `entryId`, `body`, `expiresAt`, `options` and `imageUrl` when they apply (D-511, D-693). A background push with `kind: 'clear'` names the tags, card ids and chat ids of alerts the app must withdraw ([24](24-attention-and-notifications.md#a-notification-goes-away-once-its-item-is-past)).

**What sends:** the two kinds that block a bot or name a person, which are a new `input` item (approval, question, policy card, credential request, schedule confirmation) and an `escalation` from a group, and the `result` that ends a person's request when that person is not in the conversation (D-693). A `failure` never pushes, and no other `result` does (D-462). There is no "tell me when a bot finishes" switch, because that push is the default (Q123, [24](24-attention-and-notifications.md)). Sends hang off the same server hooks that publish `attention.changed` and `bot.activity`, scoped to the account the item concerns, so a computer approval reaches only that computer's owner. `apns-priority` is 10 for an alert and 5 for a badge or clear push. `apns-collapse-id` is per card for a waiting item and per chat and kind otherwise, and the thread id is per chat, or per group for an escalation. A waiting item is `time-sensitive` unless its priority is `passive`. A per-bot mute in `push_muted_bots` suppresses that bot's sends server-side, because the server decides what to send.

**Categories and actions:** the server picks a category only when the notification stands for one ask (`apnsCategory` in `server/notifications/apns-payloads.ts`), and the app registers them in `NotificationCoordinator.install`:

| Category | Used for | Actions |
|---|---|---|
| `approval` | one waiting approval | **Run once**, **Don't run**, **Open** |
| `policy` | one waiting policy card | **Approve**, **Deny**, **Open** |
| `setting` | one waiting setting card | **Apply**, **Not now**, **Open** |
| `question` | one waiting question | **Reply** (inline text), **Open** |
| `reply` | a finished request or an escalation | **Reply** (inline text), **Mark as read**, **Open** |
| `open` | more than one ask, or any other card | **Open** |

Every action that answers a card or sends a reply carries `authenticationRequired`, so Face ID or the passcode is required before it runs. The actions call the same endpoints the web card and composer use, with the card's current revision (`apple/Packages/BotroomKit/Sources/BotroomCore/Notifications/NotificationActions.swift`). A reply to a question answers that question card. A reply to a finished request or an escalation sends a new message in that chat. If Botroom cannot be reached the app opens on the card and says the decision is waiting; it never reports success it did not receive. The app badge is the attention count, and it is cleared by clearing items, not by opening the app.

**Failure behaviour:** a send that APNs rejects with a permanent token error deletes the device; a transient failure is retried twice with backoff and then dropped, because a missed notification is repaired by the badge and the attention list, not by a queue. The app suppresses a banner for the bot whose conversation is on screen, since the server cannot know what is foreground.

**Spike:** do APNs sends from the VPS reach TestFlight builds in the production environment with token auth? (spike S56). It gates i2, which is rung 19b.

## The Live Activity is a pose, not the face engine

A Live Activity starts when a run starts from the phone, or when the person taps **Follow** on a working bot. Content is the face, the name, the one-line status and the elapsed time, and the state changes with `bot.activity` (D-124).

The widget runtime cannot run the face engine, so faces there are pre-rendered poses — every body in every state — bundled as template images and tinted with the bot's colour. Updates come from APNs `liveactivity` pushes on `bot.activity` changes, using the activity's push token. Starting one by push needs iOS 17.2. The server needs that token, so the app registers it: `live-activities.register {botId, runId, activityPushToken}` and `live-activities.end {activityId}` are added to the catalog, sent while the activity is live and never persisted beyond the run.

It ends on done, needs you or failed, showing the final state for 15 seconds, or 2 minutes when the bot needs the person or did not finish, and then dismissing itself (D-NAT-227); it is marked stale after 15 minutes without an update, and it never outlives the system's 8-hour limit. A push to an ended activity is dropped, and the app removes the registration when the activity ends.

**Spike:** do pre-rendered tinted poses read at Dynamic Island size, and do the pushes update them? (spike S57). It gates i4, which is outside the roadmap's ladder ("After the car" in [30](30-roadmap.md)).

## The connection profile keeps two servers apart

The deployment's origin is entered by its owner; nothing is compiled in, and there is no seeded hostname, tailnet name or machine name (D-110). A profile is `{origin, kind:'https'|'tailscale', accountId, label}`.

- Local and plain-HTTPS profiles need nothing installed. A Tailscale profile needs the Tailscale app, and only that profile is told so.
- Credentials and caches are partitioned by origin and account. Selecting another server never sends the old session, and the old server's cache is not readable inside the new server's window.
- Passkeys and cookies are origin-bound, so a profile points at an origin that already exists; the app does not create one and offers no discovery.
- A refused or unreachable origin says "Can't reach Botroom" with **Retry**, or the Tailscale sentence for that profile, and never a network diagnosis (D-057).

## Offline, reconnecting and unreachable are three different states

| State | What the person sees | What works |
|---|---|---|
| Live | Nothing. There is no "connected" badge | Everything |
| Reconnecting (the stream dropped, the network is up) | A slim pill under the status bar: "Reconnecting…" with a countdown and **Retry now**; faces hold their last pose | Cached conversation reads; sends are refused until the stream or a snapshot read succeeds |
| Offline (the device reports no network) | "You're offline. Botroom reconnects when you're back." No button | The cached snapshot is readable under its own server and account; the composer is disabled and keeps the draft (D-464) |
| Unreachable (network up, server not answering) | "Can't reach Botroom" with **Retry** | Same as offline |
| Signed out (401) | Welcome: "Your session ended. Sign in to continue." | Nothing; the draft is kept |
| Reset (epoch or cursor changed, or a missing cursor) | Nothing visible; the app refetches and the timeline updates in place | Everything |

The composer is disabled rather than queued because a send that cannot be acknowledged has an unknown outcome, and a phone that shows "queued" would be promising admission it never got (D-050). A draft is the exception: it is the person's own words, so it is written to local storage per bot, account and origin and restored exactly, including after a relaunch.

The app never caches a snapshot across accounts, and sign-out deletes the cache with the token. That is the same reason the PWA worker never stores an API response: a cache is how one signed-in person's data reaches the next signed-out device (D-104).

## Voice, dictation and read-aloud use the same server

Speech is the same subsystem as the web ([22](22-voice.md)): server-side dictation on the account's own key (D-252), read-aloud with a free voice by default and premium voices billed and cached in memory (D-254), and the hands-free loop (D-255), with the end of a turn and barge-in as D-458 and D-459 replaced them.

- **Dictation** records through the native recorder, which produces MP4/AAC (`audio/mp4`), within the same 1,000 B to 8 MiB bound, one at a time per account, 60 s request timeout and 120 s utterance cap. The words land in the draft the recording began in, even if the person moved to another bot. A silent recording returns an empty transcript and the composer says it did not catch anything.
- **Read-aloud** defaults to the system voice, which is free, on the device and never touches the server. Premium voices stream from the server and are cached in memory only. Reading continues with the screen locked (audio session `playback`); it never writes audio to disk (D-254).
- **Voice mode** keeps the web's numbers: speech at level 0.12 for 250 ms, quiet below 0.07, the end of a turn is decided as on the web, from silence, prosody and the words, and no longer by a fixed 1.4 s pause (D-458); 30 s of silence ends the mode, with a 120 s cap; while the reply is read the app listens for a barge-in and transcribes nothing (D-459). Leaving the app ends it, because a backgrounded app has no microphone; read-aloud is what continues.

## The composer sends what it can prove

- **Attachments** are PNG, JPEG, UTF-8 text, and PDF, DOCX and other files up to 25 MiB on the metadata-only path (D-726), four distinct files per message, uploaded one at a time with a 30-second read deadline (D-149). A photo over 16 megapixels or 4 MiB is resized on the device until it fits and the composer says "Resized to fit" (D-806). The picker is the native one, the camera uses the native capture, and Send is explicit; a shot taken in the moment is never sent by itself. A format that is still unsupported says so with the reason.
- **The share extension** (`apple/BotroomShare`, iOS and macOS) takes text, a link, a web page and up to five images or files. The person picks a bot, adds a note and taps **Send**. The extension hands the item to the app through the app group, and the app sends it to that bot and opens the conversation.
- **Steering** works as on the web: a message typed during a run goes into that run, and what cannot steer is refused with the reason instead of starting a second turn (D-135).

## What the app never does

- Never approves, denies or sends without the server's answer. No optimistic tick, no local "approved" state.
- Never shows a secret, a grant, a permission sheet or an infrastructure settings screen. Those open the web app in Safari (D-098).
- Never carries message text, tool arguments, file names or a secret in a Live Activity. A notification carries the message itself (D-1221).
- Never adds an action a notification performs that the web card cannot: the phone is a second client of one policy, not a second policy (D-342).
- Never offers a blanket "always allow", a per-program allow or a never-ask mode (D-330).
- Never revives chats, "New chat", a chat menu or Settle (D-372, D-131).
- Never runs a bot's computer. It reads progress and screenshots and nothing else.

## The ladder

Each rung is a TestFlight build that BK installs and uses, sized to one working session. They are numbered i1–i5 so they never collide with web rungs. i1 is rung 19 and i2 is rung 19b in [30](30-roadmap.md) (D-505); i3 to i5 are left out of it.

| Rung | Promise | Build | Demo | Done when |
|---|---|---|---|---|
| **i1 Skateboard** | "I talk to my bots from the Botroom app on my iPhone" | `shared/` moved and the boundary test; the Expo app and the native face and room renderers; password sign-in and the passkey handoff; Home with the room band and the roster; the conversation, all card kinds, the composer with Stop and attachments; foreground stream, the three connection states, the system theme; New bot in one step; the Apple ceremony: membership, bundle id, App Store Connect record, an EAS build from a Mac, internal TestFlight for both accounts | On the phone: sign in with a passkey; see the faces; ask a bot something that needs an approval; watch thinking → working → needs you; approve in the card; go to the Home Screen and back and see the stream recover without a relaunch; turn the network off and see "You're offline" without losing the draft | Installed and walked on BK's device; every face on the roster and the room band hold 60 fps (measured, not judged); the design gate passes after comps are approved |
| **i2 Scooter** | "My phone tells me when a bot needs me, and I approve from the lock screen" | `push_devices`, `push_muted_bots`, registration and APNs sends; categories with authenticated Run once and Don't run; deep links to the card; the waiting words and the badge; Search; the priming screen; the per-bot Notifications switch | Lock the phone, trigger an approval on a bot's run from the Mac, approve with Face ID from the lock screen, watch the bot continue on the Mac | The banner names the bot and the kind only; the approval runs with the same revision the card had; a second account's item never reaches the first account's device; a dead token removes itself |
| **i3 Bicycle** | "Each bot has its profile and face on my phone" | The bot profile with its six rows and the main actions; the face editor in New bot and in the profile; Library files in Quick Look | Change a bot's body and colour on the phone, see the same face on the Mac immediately; read a file the bot made and share it | A face change on the phone and the web can never disagree; the editor's preview cycles and costs no server call |
| **i4 Motorbike** | "I watch a bot work from the Dynamic Island" | Live Activities through `expo-widgets`, the pose assets, server `liveactivity` pushes, **Follow** on a working bot | Start a run from the phone and leave the app; watch the activity progress in the Dynamic Island and end on done | The activity starts and ends with the run, the pose reads at Dynamic Island size, and a stale push never resurrects an ended activity |
| **i5 Car** | "Botroom feels native" | Haptics on needs you and done; the share extension; VoiceOver and Dynamic Type pass; Settings for notifications, appearance, account and sign-out; a distribution decision | VoiceOver through Home, a conversation and a card; largest Dynamic Type; share a link to a bot from Safari | Nothing clips at the largest text size, every control has a label, and the decision on TestFlight every 90 days versus an unlisted App Store app is recorded |

TestFlight builds expire after 90 days, so i5's distribution decision is a real one: keep re-shipping, or move to an unlisted App Store app. No public listing is authorised.

i1 carries two design spikes: the sign-in handoff (spike S53) and the stream (spike S55). Both run before the build, and two is the most a rung may start with (D-505). The renderer (S54) is a check inside i1: the frame rate is measured on the device, and Skia behind the shared engine is the chosen fallback if `react-native-svg` with Reanimated misses 60 fps ([30](30-roadmap.md)).

Four native design spikes gate a build: the sign-in handoff (S53) and the stream (S55) gate i1 in rung 19, APNs (S56) gates i2 in rung 19b, and Live Activity poses (S57) gate i4, which is outside the roadmap's ladder ("After the car"). The renderer (S54) is a check recorded before rung 19 closes. Two more checks test the installed web app on the household's iPhone, not the native one: passkey sign-in and `EventSource` in iPhone Safari (S52), and web push with the app closed (S66). They are owed now and tied to no rung (D-505). A spike that fails changes the rung, not the product.

## Verification

Each rung is checked twice: on the iPhone simulator first, driven with Computer Use, then on BK's device from TestFlight. The agent prepares the build and the exact steps; BK's attention is needed for the Apple account, Face ID, the lock screen and installing the build.

The simulator cannot prove four things, and they are checked on the device only: APNs delivery, Face ID on a notification action, a Live Activity in the Dynamic Island, and a passkey through the system web sheet. A rung that depends on any of the four is not done until its demo was walked on the phone.

The rung's done-when includes the design review from [03](03-design-concept.md) (D-758, D-811): every state read against the concept in both themes and at the largest text size, and the journeys walked end to end. Comps or a prototype approved before the build are needed for a new concept or a central screen; a change to an existing pattern gets a screenshot review after the build. A decision from the lock screen into the conversation and back, and a message from the phone continuing on the Mac.

## Left out

- **Home Screen widgets.** No rung builds one, and there is no widget beyond the Live Activity, because the widget runtime cannot run the face engine (Q124).
- **Remote control of a bot's computer from the phone.** The desktop viewer and Take over are a desktop surface (D-381); a thumb on a remote desktop is a bad control surface.
- **iPad and Mac native apps.** The web app is the iPad and Mac client. Only iOS was unbanned; a native desktop app stays a non-goal. Replaced for the Mac by D-NAT-002 and for Linux by D-1294 ([34](34-linux-app.md)).
- **Creating groups, editing grants, managing computers, models and skills.** These open the web app, because a phone is the wrong place to read a capability's scope.
- **A second client's own E2E suite beyond Maestro flows.** The shared core's tests are the web's tests, and the native flows cover the screens, not the contract.
