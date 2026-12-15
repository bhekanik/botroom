# 14: Roadmap

Everyday native Settings is required under D-NAT-145. The historical web-only configuration scope no longer satisfies BK's request.
Voice preferences form the first separate delivery slice. Model choices, general preferences and N5 Notifications remain open.
See the [Settings brief](../everyday-settings-20261116.md) for scope and acceptance. This note claims no completed publication.

## Build philosophy

- Skateboard → scooter → bicycle → motorbike → car → rocket. BK: "i prefer an app to grow infunctionality in the skateboard to rocket way where we stack the functionality slowly but at each stage it's a usable and functional app" (D-NAT-027).
- Each rung is a working release of both apps, unless it says one, and it lets BK do something new from start to finish. It is sized to one working session.
- One foundation turn, F1, comes first (D-NAT-072). It is ceremony, not progress: two apps that install, sign in and sign out. N1 is the first usable rung.
- Every rung ships through the real channel: a TestFlight build installed on BK's iPhone and Mac (D-NAT-026). The release chain is built in F1, so every rung after it is a release BK can install.
- At most two new unknowns per rung. A rung that needs a third is split. Checks (S518–S521) confirm a decision inside a rung and do not count as unknowns.
- Server and web work a rung needs ships in the same rung, through Botroom's release channel, before the app build that uses it (D-715, [11](11-server-changes.md)).
- "Tests pass" is required, but it never counts as done on its own. "It behaves as specified" isn't done either. A rung is done when its demo is observed on the TestFlight build on BK's devices and it passes the design gate in [03](03-design-concept.md#the-design-gate) (D-NAT-033). Device-only checks go in `docs/delivery/user-test-ledger.md`.
- Close every rung by stating the ladder: "previously X; now X + Y; next Z".
- A fix does not wait for the next rung. It ships as a new build of the current `1.<rung>`, with notes that say what changed, never only "bug fixes and improvements" (D-NAT-090). A fix build is not a rung: it needs no new unknown, and its design gate covers only the screens it changes.
- The first native build starts when main rung 2d is live (D-NAT-004). After that, native rungs run beside the web rungs. Main rung 19 is accepted when N1 to N4 are, and main rung 19b when N5 is.

## Phase 0: BK-only actions and the spikes that gate F1 and N1

Only BK can do these (D-480). Ask which are done; never create accounts, keys or billing yourself. Every ask includes the link and short steps (memory `link-key-instructions`).

| # | Action | Needed by |
|---|---|---|
| A6 | BK's team `TEAMID1234` already signs apps, so the Developer Program membership exists; if it lapsed, renew it at https://developer.apple.com/programs/enroll/. Register the bundle id `xyz.planetaryescape.Botroom`, its extension ids and the app group `group.xyz.planetaryescape.Botroom` under Certificates, Identifiers & Profiles (https://developer.apple.com/account/resources/identifiers/list, D-NAT-077). Create one App Store Connect app record for iOS and macOS (https://appstoreconnect.apple.com/apps). Add both household accounts to an internal testing group (Q539) | F1 |
| A6a | Create an App Store Connect API key with the App Manager role (App Store Connect → Users and Access → Integrations → App Store Connect API, https://appstoreconnect.apple.com/access/integrations/api). Store the .p8, key id and issuer id in 1Password; never in the repo | F1 |
| A6b | Install Tailscale on BK's iPhone and Mac and on the second household member's devices, with VPN On Demand on the iPhone (https://tailscale.com/download/ios). The second member also needs Tailscale for the web since 2026-11-12 | F1 |
| A6c | Create an APNs auth key (Certificates, Identifiers & Profiles → Keys → +, enable Apple Push Notifications service, https://developer.apple.com/account/resources/authkeys/list). Store the .p8, key id and team id in the Botroom vault | N5 |

Spikes:

- **Before F1:** none. F1 calls no generated operation (D-NAT-079).
- **Before N1:** S500, the event stream, and S502, face geometry. S515, Swift generation from the real OpenAPI document, runs before N1 too, with `contract:export`. It is ceremony, not one of N1's unknowns.
- **Checks:** S518 ran on 2026-11-13 and changed sign-in (D-NAT-076, [16](16-open-questions.md#s518-result-2026-11-13)). S521 is a check inside F1. S519 is a check inside N1.

Record each in `docs/research/spikes/` and in [16](16-open-questions.md).

## The ladder

## Foundation F1: both apps install from TestFlight, and I can sign in and out

**Status (2026-11-13): on TestFlight, BK's walk pending.** Botroom (App Store Connect App Store Connect app record) has build `202611130403` for iOS and macOS in the internal group Household, and BK is invited. The sign-in journey passes on the iPhone simulator against the live server. Open: install on BK's iPhone and Mac, and the device checks in the [user test ledger](../../delivery/user-test-ledger.md) (rows 59 to 61). The second household account is not invited yet; it needs that person's Apple Account email (row 62).

**Previously:** nothing native. **Now:** Botroom for iPhone and Botroom for Mac install from TestFlight on BK's devices. He adds the address, signs in with his password, sees his name in Settings → Account, and signs out. This is not a product rung (D-NAT-072).

**Build:**
- `apple/` with `apple/project.yml`, from which XcodeGen generates the project (D-NAT-075), the multiplatform target, `BotroomKit` and its module rules (D-NAT-008, D-NAT-010, [01](01-architecture.md)). The ids of D-NAT-077. Minimum OS 26 (D-NAT-009). The Asset Catalog colours, Geist and the String Catalog with its banned-word test (D-NAT-015, D-NAT-028).
- `apple/scripts/release.sh`, the internal testing group, and the "What to test" notes, which the script refuses when they say only "bug fixes" or "improvements" (D-NAT-026, D-NAT-090, [12](12-testing-and-release.md)).
- The minimum-build gate: after sign-in and on each foreground, read `data.clients.apple.minimumBuild` from `GET /api/v1/capabilities`, and when this build is older, show only "Update Botroom in TestFlight." with **Open TestFlight** (D-NAT-078, [04](04-sign-in-and-reach.md)). The server field lands later, with the first build that must be forced ([11](11-server-changes.md)).
- The fixture server's real-access mode for XCUITest ([12](12-testing-and-release.md)).
- The app icon, layered in Icon Composer with the face rendered from the real engine ([06](06-faces-and-the-room.md)).
- The Welcome screen with a still face at 96 pt, the address step and password sign-in with `Origin`, with the name taken from the sign-in response ([04](04-sign-in-and-reach.md), D-NAT-011, D-NAT-076). The Keychain item (D-NAT-050).
- Settings → Account (name, address, **Sign out**) and About with the Acknowledgements and "What's new in this build" (D-NAT-090), on both platforms. Sign-out and its wipe (D-NAT-047).
- The Mac's menu bar menus with the standard items, and the sidebar column holding the face rail (S521).

**Design:** comps of Welcome and Settings → Account on both platforms, dark and light. They are approved on BK's behalf against [03](03-design-concept.md) and recorded as delegated (D-NAT-074), and they go in the build's "What to test" notes so BK sees them.

**New unknowns:** none. S518 ran on 2026-11-13 (D-NAT-076). S521 is a check.

**Demo:** install both apps from TestFlight. Add the address and sign in. Open Settings → Account and see the name. Sign out, and the app is back at the sign-in screen with the address kept.

**Done when:**
- Both apps install from TestFlight on BK's devices and on the second account's iPhone.
- Sign-out wipes the Keychain item and the partition, checked on the device.
- `release.sh` refuses a notes section that says only "bug fixes" or "improvements", and About shows the build's notes as "What's new in this build" (D-NAT-090).
- The minimum-build gate works on both platforms: against a fixture server that reports a `minimumBuild` above the installed build, the app shows only the update screen, and **Open TestFlight** opens TestFlight. With the field absent, the app runs as normal.
- The design gate passes for Welcome.

## Rung N1: Skateboard: I can see my bots and what each one is doing, on my iPhone and my Mac

**Status (2026-11-13): built; build 2 (`202611131009`, from `82d3b074`) on TestFlight, BK's walk pending.** Server work is live (v1 `state` with faces, activity and the attention count; `bot.activity` with its data; the minimum-build field). The roster, faces at rest (S502 fixtures within 1.4e-14 pt), `LiveConnection` with the 2 s grace and "Reconnecting…" (D-NAT-085), ⌘1–9 and ⌥↑/⌥↓ on the Mac, and the generated contract client (S515, D-NAT-109) are built and tested. The first TestFlight build, `202611130403`, has the roster but not the grace, the keys or the generated client. Not measured yet: the 20 status changes against the web, and S500 and S519 on real devices (rows 60 and 61).

**Previously:** the apps sign in. **Now:** BK opens Botroom on the iPhone or the Mac and sees every bot's face and what it is doing, live.

**Promise:** "I can glance at my phone or my Mac and see who is working, what they're doing, and how many things need me."

**Build:**
- `npm run contract:export`, the staleness test and the generator plugin, after S515 (D-NAT-005, D-NAT-079, [11](11-server-changes.md)). The generated `capabilities` type replaces F1's hand-written decoder.
- `LiveConnection`, `EventRouter`, `RoomStore` and the snapshot cache ([01](01-architecture.md), D-NAT-006, D-NAT-007). The roster read on `bot.activity` until rung 2d carries `data.activity` (D-NAT-049).
- Web: the DOM-free `face-frame.ts` split, then `npm run faces:export` and `faces:fixtures` (D-NAT-062, [06](06-faces-and-the-room.md)). Swift: the face geometry at rest pose, at 44 and 32 pt (D-NAT-060).
- The roster on both platforms: face, name, status line and time; groups as rows ([05](05-the-conversation.md)). The attention count is read-only. The empty roster says "A bot is a colleague with a job. Make one in Botroom on the web." until New bot arrives in N8.
- The connection line and its states ([04](04-sign-in-and-reach.md), D-NAT-041, D-NAT-052). On the Mac, the stream stays open in the background (D-NAT-046).
- Mac: ⌘1–9 and ⌥↑/⌥↓ to move between bots ([08](08-the-mac-app.md)).

**Design:** iPhone Home and the Mac window from [03](03-design-concept.md#screens), dark and light. The conversation column on the Mac says "Conversations arrive in the next build." in the empty-state style. Joins journey 1 (glance).

**New unknowns:** S500, S502. S515 runs before N1 as ceremony. S519 is a check.

**Demo:** see every bot at rest with its status. Start a task on the web; within one event round-trip the bot's status line changes on the phone and the Mac. Turn Tailscale off; the line says "Can't reach Botroom. Check that Tailscale is on." Turn it on; it is live again without a relaunch.

**Done when:**
- The status line matches the web's within one event round-trip, across 20 changes.
- Faces match the web's rest pose for every bot (S502 fixtures pass).
- A 401 deletes the cached roster and keeps drafts (D-NAT-051).
- A drop shorter than 2 s shows no connection line; a longer one shows "Reconnecting…". Offline and Unreachable show at once (D-NAT-085).
- The design gate passes for Home and the Mac window.

**Left out:** opening a conversation; animated faces; cards; push; Search; New bot.

## Rung N2: Scooter: I can talk to my bots from my iPhone and my Mac

N2a reading and N7a ownership are on main. N2b adds the text composer, durable sending, recovery, Stop, steering, drafts and request details.
Its implementation and remaining device checks are in [the N2b handover](../../archive/native-apps/n2b-handover.md).
N2 remains open until the TestFlight journey and design gate pass on both devices.

**Previously:** BK sees his bots. **Now:** he opens one, or a group, reads its conversation and talks to it.

**Promise:** "I tap a bot, tell it what I need, and watch the reply arrive."

**Build:**
- Open a bot with `desk.open`, or a group through rung 2d's group operations. The transcript window: the snapshot tail, older pages above, the jump to latest ([05](05-the-conversation.md)).
- The transcript list (D-NAT-016) and the message renderer (D-NAT-017). Bubbles (D-NAT-070).
- Send with an operation id, the sending state and recovery, in the web's words (D-NAT-029). The live reply (D-NAT-018). Stop. Steering while the bot works.
- On send the face swaps to its thinking pose as a still, and the iPhone gives one light impact. The motion comes in N3.
- The Composer, text only. Drafts per bot (D-NAT-030). The model chip only when changed (D-661).
- Message actions: Copy, Listen, Reply and React, with a matching native context menu (D-NAT-138). Request details stay in More. Full voice mode stays in N12.
- Images inline. File and page tiles that open in the browser until N6.
- Settings → Appearance: Follow system, Light or Dark, Nerd view, and text size on the Mac.

**Design:** the conversation screens from [03](03-design-concept.md#screens), and the sending and reply-arriving moments. Comps for iPhone and Mac, dark and light, empty and long, approved before building and recorded as delegated (D-NAT-074).

**New unknowns:** S501, S503.

**Demo:** on the iPhone, open ButlerBot, scroll back two pages, send "what's on my calendar tomorrow?", and watch the reply grow. Send a second request and Stop it. On the Mac, the same conversation shows all of it.

**Done when:**
- Paging back 500 messages keeps the reading position on both platforms.
- Switching to another bot and back shows the same message at the same place, with no jump and no empty flash. Resizing the Mac window mid-transcript keeps the top visible message in place. A reconnect keeps the older pages already loaded (D-NAT-086).
- Two sends a second apart each land once and are both answered. A run that ends with no new message returns the face to rest; a failed run shows the failure row. No face stays in its thinking pose after its run ends (D-NAT-080).
- A dropped connection mid-send ends with exactly one message on the server, observed in the web app. "Sending…" appears only when the send takes over 2 s (D-NAT-085).
- Stop ends the run, and the web shows the same stopped state. After Stop, no card and no reply from that run arrives later, and its waiting cards settle as stopped. Once main rung 16 ships D-728, the same holds for work the run handed off (D-NAT-088).
- The reply on the phone matches the web's text when it finishes.
- The design gate passes for the conversation on both platforms.

**Left out:** attachments, dictation, cards (they show "Open in Botroom on the web" until N4), animated faces.

## Rung N3: Bicycle: their faces are alive

**Previously:** faces as stills. **Now:** every face breathes, blinks, looks at its work and changes pose with its state, at native frame rates.

**Promise:** "I can tell who is thinking, working or waiting just by looking at their faces."

**Build:** the motion engine, the shared clock and frame tiers, and the device-condition rules ([06](06-faces-and-the-room.md), D-NAT-061, D-NAT-063). Every state the server derives (ten today; twelve in main [04](../../blueprint/04-bots-and-faces.md)) and the `done` overlay. The animated turn to thinking on send. The header face and the face under the newest message. The Welcome face comes alive. Haptics for done and for a decision arriving on the iPhone ([03](03-design-concept.md#motion)).

**Design:** the key moments for first open, sending, done and waiting from [03](03-design-concept.md#key-moments), used on device.

**New unknowns:** S504.

**Demo:** with eight bots on Home, start two tasks from the web. Their faces change pose on the phone and the Mac within one event round-trip. Send from the phone; the face turns to thinking within 300 ms.

**Done when:**
- 30 faces stay within the main-thread budget measured in S504 on both reference devices.
- Every state reads from the eyes alone, judged beside the web's faces (memory `botroom-ui-taste`).
- Reduced motion keeps the eye shapes and drops body motion.
- The design gate passes, with the key moments used on device.

**Left out:** the room; the face editor.

> Current candidate: the roster, header, status line and Welcome use live faces. `RoomStore` confirms completed runs before one shared 1.8-second done overlay. Schedule enumeration leaves display state unchanged. Stream loss freezes faces during the caption grace. The open conversation owns state announcements and iPhone arrival haptics. Settings → Appearance adds Reduce Motion, combined with the system setting. Focused checks and offscreen source comps are recorded in [the N3 handover](../../archive/native-apps/n3-face-motion-handover.md). N3 remains incomplete: S504 reference-device timing and energy, installed send latency, the TestFlight demo and the on-device design gate still need evidence.

## Rung N4: Motorbike: when a bot needs me, I answer it in the app

**Previously:** cards showed a link to the web. **Now:** every card the apps answer is answered in place. The rest hand off to the web card (D-NAT-057).

**Promise:** "When a bot asks me something or needs my OK, I answer it right there in the conversation."

**Build:** `DecisionCard` for every kind, with the web hand-off (D-NAT-019, D-NAT-057). Answering with the busy state, the haptic after the server and the outcome line (D-674). Deep links to a card.

**Design:** the decision-card screen and the "a decision arriving" and "approving" moments from [03](03-design-concept.md#key-moments).

**New unknowns:** S505.

**Demo:** ask ButlerBot to send an email. Answer **Run once** on the phone, and the web card settles in the same instant. Answer a question card on the Mac.

**Done when:**
- Every card kind in the 2d contract renders or hands off (S505).
- An answer on any device settles the card on the other two within one event round-trip.
- A card that expires or is withdrawn leaves the row, the count and the bot's needs-you pose within one event round-trip (D-NAT-081).
- A safety check that fails shows "Not run. Botroom couldn't check this action." with **Try again** in the conversation, and the action does not run (D-NAT-082).
- "Grant for longer on the web" opened the web's grant sheet for that exact card (D-NAT-083). **Grant…** in the app replaced it (D-NAT-169).
- A send from the composer while a question card is open leaves the card unanswered. Return during input-method composition sends nothing (D-NAT-087).
- No card ever settles before the server answers.
- The design gate passes for the card states.
- Main rung 19 is accepted: N1 to N4 are released and their gates pass.

> Current code (merged to `main` in `3683cf0c7`; on TestFlight in build `202611302212`): a row in the attention list opens its conversation, and a send, a command, a tool call and a worker approval are answered in the card (D-1011 to D-1016). Questions, the timezone, schedule proposals and schedule changes are answered in the card too, on a branch and not yet on TestFlight (D-NAT-160). The other kinds D-1012 hands off keep an **Open on the web** button. Built to the approved comps, with the differences listed in [the N4 delivery record](../../delivery/native-answer-cards-20261125.md). N4 remains incomplete: the TestFlight demo, the on-device design gate, the Mac keys 1, 2 and 3, scrolling to an older card, the held-check retry and the other kinds' native cards are not done. Row 86 of the user test ledger is BK's device walk.

**Left out:** push; the lock screen.

## Rung N5: Car: my iPhone and my Mac tell me when a bot needs me, and I answer from the lock screen

**Previously:** the apps showed the attention list when open. **Now:** a push arrives with the app closed, and BK answers from the notification. A task that finishes while he is away tells him once.

**Promise:** "When a bot needs me, my phone says which one, and I can answer without opening anything." This is main rung 19b's promise.

**Build:**
- Server: `devices.register`, `devices.remove` and `devices.test`, `push_devices`, `push_muted_bots` and its operation, the APNs sender with the fixed mapping, badge-only pushes, and the `result` push with the background-stream rule ([11](11-server-changes.md), D-NAT-021, D-NAT-042 to D-NAT-044, D-NAT-053, D-NAT-071).
- App: the priming row after the first send (D-NAT-055). Registration. The `approval` category, offered only for one waiting approval (D-NAT-054). The background answer and its failure notification (D-NAT-022). The face still in the notification (D-NAT-067). The badge. Banner suppression for the open conversation. Settings → Notifications.
- The per-bot mute: a trailing swipe on the iPhone row and the Mac row's context menu ([07](07-needs-you-and-notifications.md)).
- Mac notifications with the same actions.

**Design:** the lock-screen notification, its expanded actions, the priming row and Settings → Notifications, from [07](07-needs-you-and-notifications.md).

**New unknowns:** S506, S507. S520 is a check.

**Demo:** close the app and lock the phone. Ask ButlerBot from the Mac to run something that needs approval. The phone shows a notification titled "ButlerBot" with "Needs you" and the face, and no text. Long-press, Run once, Face ID; the web card settles. Then give PA a long task from the Mac, close the Mac's window, and walk away. One push says "A reply is waiting".

**Done when:**
- The push arrives with the app closed, carries no text, and needs Face ID for Run once.
- The badge matches the web's attention count, including after an item is cleared on another device.
- The second account's phone gets nothing for BK's bots.
- A dead device token removes itself after the first 410.
- A finished task pushes once when BK is away, even with the Mac app running (D-NAT-071).
- While BK uses the Mac, a notification of an ask shows on the Mac and the iPhone stays quiet. Two minutes after he leaves the Mac, or when it locks or sleeps, the iPhone gets the next one (D-NAT-084).
- A card that expires lowers the lock-screen badge through the badge-only push (D-NAT-081).
- With the app open on ButlerBot, an attention push for PA still shows a banner. Grok Bot's iPhone 1.0 silenced every bot while its app was open ([grokbot-release-history](../../research/grokbot-release-history.md), L8).
- The design gate passes for the notification and the priming row.
- Main rung 19b is accepted.

**Left out:** the Live Activity.

## Rung N6: I can show my bot things

**Previously:** text only. **Now:** photos, camera on the iPhone, files, paste, drag and drop on the Mac, dictation, Share "Send to a bot" from any app, the bots BK talks to most as suggestions in the iPhone's share sheet, Quick Look of files, and pages in a web view.

**Promise:** "I can show my bot a photo, a file or a page from anywhere, straight to the bot I mean, or just say what I mean."

**Original plan:** attachments within the limits of D-149, with HEIC converted to JPEG ([05](05-the-conversation.md)). Dictation ([10](10-voice.md)). The share extension on both platforms, which lands in the composer and never sends, with the bot list from the faces index (D-NAT-024, D-NAT-067). On the iPhone: one outgoing `INSendMessageIntent` donation per confirmed send, the 120 pt share still, `IntentsSupported` and a real activation rule, the suggestion path that skips the list, the staged hand-off through the responder chain with its fallback line, and donation deletion on sign-out and when a bot leaves (D-NAT-104 to D-NAT-108, [09](09-the-iphone-app.md#send-a-share-from-the-iphone-share-sheet)). The notification extension donates the same bot as the sender (D-NAT-105). Quick Look for Library files. `WKWebView` pages (D-NAT-020). The app group arrives here if N5 has not brought it.

**Design:** the composer with attachments, the attach menu, the dictation strip, the share sheet with its suggestion row, and the fallback line, from [05](05-the-conversation.md) and [09](09-the-iphone-app.md). Comps approved before building.

**New unknowns:** S508 (the shared Keychain) and S524 (suggestions and the hand-off).

**Demo:** in Photos, Share → Botroom → PA. The app opens on PA with the photo in the composer, converted from HEIC. Add "what is this plant?" and send. Share a second photo: PA's face is now in the share sheet's suggestion row, and tapping it opens PA's composer with no bot list. On the Mac, drag a PNG screenshot and a text file onto Job Finder's row, and dictate a line with ⌘D held.

**Done when:**
- Every attachment type in D-149 uploads from both apps.
- No extension path ever sends on its own.
- After a few sends, a bot appears in the iPhone's share-sheet suggestions, and choosing it skips the bot list. After Sign out, no bot is suggested (S524).
- When the open fails, the sheet says "Added to {bot}'s message. Open Botroom to send it.", and the item is in that bot's composer at the next launch.
- A file tile opens with the bot's computer asleep, and nothing wakes the computer (D-NAT-089).
- The design gate passes for the composer and the share sheet.

**Left out:** voice mode; read-aloud; Services (N7).

## Rung N7: Botroom is one keystroke away on my Mac

**Previously:** the Mac app was a window. **Now:** a face lives in the menu bar, ⌃⌥Space opens the quick panel, Services sends a selection to a bot, a bot can have its own window, every action has a key, and search works on both platforms.

**Promise:** "Without leaving what I'm doing, I can see who needs me and hand a bot a task."

**Build:** the menu bar extra and its face (D-NAT-067), the quick panel and the global shortcut (D-NAT-023, D-NAT-068), Services, bot windows, the full menu bar and the shortcut sheet (D-NAT-066), launch at login ([08](08-the-mac-app.md)). Search on both platforms: the ⌘K palette and the iPhone sheet (D-NAT-035).

**Design:** the menu bar panel, the quick panel and the Search sheet from [03](03-design-concept.md#screens), [08](08-the-mac-app.md) and [09](09-the-iphone-app.md). The quick panel moment is used on device.

**New unknowns:** S509.

**Demo:** in another app, press ⌃⌥Space, type a task for Job Finder, and press Return. When the receipt arrives, the panel shrinks into the menu bar face, which turns to thinking. ⌘K finds last week's message about the CV and opens it in place. On the iPhone, the Search sheet finds the same message.

**Done when:**
- The panel opens in under 100 ms on every Space and in full-screen apps.
- Every menu item has the shortcut the sheet shows.
- Esc closes only the top layer, and ⌘Return in a sheet never sends the composer behind it (D-NAT-087).
- A search result opens on its message, on both platforms (D-NAT-086).
- The design gate passes for the menu bar panel, the quick panel and Search.

**Left out:** Live Activities in the menu bar (N10).

## Rung N8: each bot has its profile and face on my devices

**Previously:** bots were managed on the web. **Now:** BK opens a bot's profile on either device, with four tabs: Details, Work, Library and a read-only Computer view (D-NAT-065). He edits its face and renames it. He makes a new bot in one step.

**Promise:** "I can look after my bots from my phone: see what they made, give one a new face, or start a new one."

**Build:** the bot profile, a 90% sheet on the iPhone and the panel on the Mac ([09](09-the-iphone-app.md), [08](08-the-mac-app.md)). The face editor (12 bodies, 11 colours, 3 eyes), with a preview that makes no server call (D-123). New bot (D-125), and the Home + and the empty roster's **New bot**. Rename. The Notifications switch moves into the profile.

**Design:** the bot profile and the face editor, the most face-central screens in the apps. Comps are approved before building and recorded as delegated (D-NAT-074). They go in the build's "What to test" notes, so BK can change them.

**New unknowns:** none beyond S502's fixtures.

**Demo:** on the phone, open PA's profile, change its colour, and see the new face on the Mac and the web within one event round-trip. Make a new bot "Garden" and send it a first message.

**Done when:**
- A face set on any device is identical on all three.
- The Library tab and the Computer view open while the bot's computer sleeps, show "Asleep" in words, and never wake it (D-NAT-089).
- The design gate passes for the profile, the face editor and New bot.

## Rung N9: I sign in with my passkey, and I can see and sign out my devices

**Previously:** password only. **Now:** passkey sign-in through the system sheet, and a Devices list on the web that can sign out a phone or a Mac.

**Status (2026-12-02): built, not on TestFlight yet; BK's walk pending** (D-NAT-181, [user test ledger](../../delivery/user-test-ledger.md) row 106). The server, the web page, the web's and the apps' Devices lists and **Use a passkey** for a new token are built and tested on the server's own code. The passkey prompt itself needs a real device (S510).

**Promise:** "I sign in the way I sign in everywhere else, and I can sign out a lost phone from the web."

**Build:** server: `/api/auth/app-exchange` and the PKCE-bound single-use codes (D-NAT-045), the hand-off page, and `sessions.read` and `sessions.revoke`. App: `ASWebAuthenticationSession` ([04](04-sign-in-and-reach.md), D-NAT-011). Web: Settings → Devices with sign-out ([11](11-server-changes.md)).

**Design:** the passkey route on the Welcome screen, and the web's Devices list in the web's own design language ([11](11-server-changes.md)).

**New unknowns:** S510.

**Demo:** sign out on the phone, then sign in with Face ID through the passkey sheet. On the web, sign out the Mac. Within 15 s the Mac shows the sign-in screen with "You were signed out. Sign in to continue."

**Done when:**
- A code works once within 60 s, and never after or with the wrong verifier.
- A revoke from the web ends the device's stream within 15 s, deletes its push row, and wipes its cache (D-NAT-051).
- The design gate passes for the passkey route and the Devices list.

## Rung N10: I watch a bot work from the Dynamic Island (iPhone; the Mac menu bar when macOS 27.3 ships)

**Previously:** a working bot was visible only in the app. **Now:** a run started from the phone, or a bot he follows, shows on the Lock Screen and in the Dynamic Island until it ends.

**Promise:** "I can see my bot working without opening anything, and it disappears when it's done."

**Build:** the Live Activity extension with per-bot stills from the app's engine (D-NAT-067). Push-to-start, update and end. **Follow** on a working bot. Server: `live-activities.register` and `end`, and `liveactivity` pushes ([11](11-server-changes.md)).

**Design:** the compact, minimal and expanded layouts from [09](09-the-iphone-app.md), seen on a real Dynamic Island in both themes.

**New unknowns:** S511, plus S506's server path reused.

**Demo:** send a long task from the phone and lock it. The Dynamic Island shows the working pose and the elapsed time. The run ends; the final state stays for 5 minutes, then goes.

**Done when:**
- It never outlives the run by more than 5 minutes, never shows text, and never comes back after it ends.
- The design gate passes for all three layouts.

## Rung N11: I see the room

**Previously:** the roster. **Now:** the room from the web opens from a button on the iPhone and in its own window on the Mac, with the same simulation, daylight and four rooms (D-NAT-013, D-NAT-064).

**Status (2026-12-02): built, not on TestFlight (D-NAT-183).** The port passes S512 on the fixtures. The cost on a real iPhone and Mac, the design gate on TestFlight and the demo are row 107 of the user test ledger.

**Promise:** "The room I know from the web is in my pocket and on my Mac."

**Build:** the room port and its parity fixtures, `npm run room:fixtures` ([06](06-faces-and-the-room.md)). The Room button on iPhone Home, which opens the room full screen (BK, D-NAT-183). Window → Room on the Mac.

**Design:** the iPhone room and the Room window, beside the web's room at the same moment.

**New unknowns:** S512.

**Demo:** at the same moment, the web, the phone and the Mac show ButlerBot at the same desk.

**Done when:**
- Positions match the web within 1 pt for the same seed and time (S512).
- The open iPhone room stays within S504's budget.
- The design gate passes for the iPhone room and the Mac window.

## Rung N12: I can talk to my bot hands-free

**Previously:** dictation. **Now:** Listen on any reply, and voice mode with barge-in, on both platforms. This rung comes after main rung 18 (streaming speech).

**Promise:** "I can talk with my bot while I cook, and interrupt it like a person."

**Build:** the voice state machine port in `BotroomCore`, `AVAudioEngine` with voice processing, the server pipeline, and the listening and speaking poses ([10](10-voice.md), D-NAT-034, D-NAT-069). Listen in the long-press menu.

**Design:** the voice strip and the header face as the voice UI, from [10](10-voice.md).

**New unknowns:** S513.

**Demo:** start voice mode with PA on the iPhone, ask for a recipe, and interrupt it mid-sentence; it stops within the main blueprint's barge-in threshold and listens. Do the same on the Mac.

**Done when:**
- Barge-in works within D-459's thresholds on both platforms, and the app never hears itself.
- Leaving the app ends voice mode, and no audio is kept.
- The design gate passes for the voice strip.

## Rung N12b: My bot can call me

**Previously:** a bot reaches BK with a notification, and voice mode works with the app open. **Now:** BK tells a bot "call me when it's done", or turns on "Call me for urgent needs", and his iPhone rings like a phone call. He answers, unlocks with Face ID, and talks to the bot in voice mode. The Mac keeps its ordinary notification. It comes after N12, because the call's audio is voice mode, and needs N5 (the APNs sender and the push fallback) and N8 (the bot profile, for the switch).

**Promise:** "I can tell PA to call me when it's done, or let it call me when it needs my input urgently, and my iPhone rings like a phone call."

**Build:**
- Server ([11](11-server-changes.md#11-calls-n12b), D-NAT-103): `push_devices.voipToken`, `sendVoip`, the `calls`, `call_accounts` and `call_bots` tables, the six `calls.*` operations, `account.calls.update` and `bot.calls.update`, the `call_me` tool with its root-turn check (D-NAT-092), the "does this item ring?" rule in the announce path, the 20 s and 45 s timers, and the bounds (D-NAT-100). The main-log entry for the ring sound (D-NAT-091) lands first.
- App ([09](09-the-iphone-app.md#a-bot-can-call-this-iphone-n12b-n12c), [10](10-voice.md#a-call-is-voice-mode-started-by-a-ring-n12b)): PushKit registration, the report-first handler with its rules and their tests, CallKit with the bot's name and no Recents (D-NAT-095), the unlock gate (D-NAT-096), voice mode inside the call (D-NAT-097), the card on screen after a needs-you call (D-NAT-098), the Calls priming row and switch (D-NAT-093), the per-bot switch in the profile, and the Tailscale line in the call (D-NAT-101).

**Design:** the call moment (the lock screen ringing with the bot's name, the unlock line, then the bot's voice and the face in the voice strip), the Calls priming row, and the per-bot switch, from [09](09-the-iphone-app.md) and [10](10-voice.md). The call screen is the system's; the design is what happens after the answer.

**New unknowns:** S522 (the VoIP push and CallKit on a locked TestFlight iPhone) and S523 (voice mode inside a CallKit call).

**Demo:** lock the iPhone. Tell PA from the Mac, "find me a plumber for Saturday and call me when it's done." The iPhone rings with "PA". Answer; the device voice says to unlock; Face ID; PA reads its reply; ask a follow-up by voice; hang up. Then decline a second call: the item waits in the attention list, and no notification follows.

**Done when:**
- No VoIP push ever goes unreported to CallKit (a unit test, and S522's 50-push log with no diagnostic dialog).
- Nothing the bot says is heard before unlock.
- A missed call leaves exactly one ordinary notification. A declined call leaves none.
- The Mac shows its ordinary notification and never rings.
- No call appears in Phone Recents. Sign out removes the VoIP token from the server.
- A call's spoken turns appear in PA's conversation on the web as ordinary messages.
- The design gate passes for the call moment and the priming row.

**Left out:** schedules that call (N12c); answering a card by voice (D-NAT-098); a Mac call panel (D-NAT-099); quiet hours inside Botroom (D-NAT-102).

## Rung N12c: My bot calls me at a time I set

**Previously:** a bot calls when BK asked on a request or turned on its switch. **Now:** BK asks PA "call me at 8:30 on weekdays with the day's plan", confirms the schedule card, and at 8:30 his iPhone rings with PA already ready to speak.

The original N12c target was a ring at the chosen time. [Current behaviour](../../live-calls.md#schedule-a-briefing) differs. The scheduled run starts then and the ring follows delivery. The timing targets below are design goals.

**Build:** a "Call me" delivery on schedules and the proposal card's words for it ("Add this schedule?", [19](../../blueprint/19-approvals.md)). The run starts before the slot, and the phone rings at the slot when the first reply exists (D-NAT-092). The `schedule` trigger on `calls` ([11](11-server-changes.md#11-calls-n12b)). The main-log entry for the exception to "a schedule's result never pushes" ([24](../../blueprint/24-attention-and-notifications.md)), and the main data model's schedule change, ship first.

**Design:** the schedule proposal card with "Call me", and the call moment reused from N12b.

**New unknowns:** none. S522 and S523 ran in N12b.

**Demo:** ask PA for a call in five minutes with the weather. Confirm the card on the phone. Lock it. Five minutes later it rings with "PA"; answer and unlock; PA speaks the weather at once.

**Done when:**
- The call rings within 30 s of the slot, and the bot speaks within N12's first-sound budget after unlock.
- A schedule that would call while Focus silences Botroom ends as missed, with the one ordinary notification (D-NAT-102).
- Deleting the schedule on the web stops the next call.
- The design gate passes for the proposal card.

**Left out:** retries after a missed scheduled call (D-NAT-094); a ring for a schedule the person did not confirm.

## Rung N13: Rocket: Siri, Shortcuts and Handoff reach my bots

**Previously:** the apps were the way in. **Now:** "Ask PA to …", "Stop Job Finder", a Control Center control, Spotlight results for bots, and Handoff between the Mac and the iPhone.

**Promise:** "I can reach my bots from anywhere on my devices, even without opening Botroom."

**Build:** App Intents (Message, Open, Stop), with Siri's confirmation before a send (D-NAT-037). The control. Spotlight entities. `NSUserActivity` per open bot ([09](09-the-iphone-app.md)).

**Design:** the Siri confirmation snippet and the control, from [09](09-the-iphone-app.md).

**New unknowns:** S514.

**Demo:** "Hey Siri, ask PA to remind me about the plumber." Siri shows the confirmation, and the message lands in PA's conversation. "Stop Job Finder" stops a running task. Open ButlerBot on the Mac, then pick up the iPhone, and it offers the same bot.

**Done when:**
- Nothing is sent without Siri's confirmation.
- A Spotlight result opens the bot's conversation.
- Signing out removes the Spotlight items.
- The design gate passes for the snippet and the control.

## After the rocket (not planned yet)

- An iPad layout (D-NAT-002).
- Apple Watch: The attention list and Run once on the wrist.
- visionOS.
- Offline sending (D-NAT-030 says no today).
- QR device pairing (D-NAT-011, deferred).
- Developer ID and Sparkle for the Mac, if TestFlight's 90-day expiry bites (D-NAT-026). Weigh it against Grok Bot's cost: more than twenty changes to its own updater in three months, seven of them in 0.71.2 alone ([grokbot-release-history](../../research/grokbot-release-history.md), L2).
- A Mac "incoming call" panel while the app runs (D-NAT-099).
- Answering a card by voice during a call, with its own spike (D-NAT-098).
- Share suggestions for group conversations (D-NAT-104).
- More than one account per install (D-NAT-050).
