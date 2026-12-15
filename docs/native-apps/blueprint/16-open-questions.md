# 16: Open questions and spikes

Spike and question numbers continue the main blueprint's sequence. The main open-questions document reserves `S500`–`S599` and `Q500`–`Q599` for this blueprint, so the two never collide. Main spikes S53 to S57, written for Expo, are replaced by S510, S506 and S511 here; S54 and S55 have no native successor, because the renderer check is S504 and Swift has no `expo/fetch`.

**The native IDs moved on 2026-11-13.** Main commit `affbc6d5` used S100, S101 and Q139–Q141 for main items, inside the range first reserved here. This blueprint moved to `S500`–`S599` and `Q500`–`Q599`, far from the main sequence, and the main open-questions document reserves the new range (D-718). Every native spike and question kept its last two digits: the old `S106` is S506, the old `Q139` is Q539.

## Spikes (run against the live Botroom on a real iPhone and a real Mac)

For each spike, record the request, the response with private data removed, the date and the conclusion in `docs/research/spikes/`. Then update the document it affects.

| # | Question | Why it matters | Blocks | Affects |
|---|---|---|---|---|
| S500 | Does `LiveConnection` hold one stream per account through the following: resume with `Last-Event-ID: EPOCH:CURSOR` after a drop; take a `reset` after a server restart; revalidate on the 15 s ping; stop on background and resume on foreground; and tell a 401 from an unreachable server with one probe? | The roster and every later rung read through it. A missed `reset` shows stale faces forever | N1 | [01](01-architecture.md), [04](04-sign-in-and-reach.md) |
| S501 | On iOS 27 and macOS 27, does a SwiftUI `LazyVStack` with `scrollPosition` keep the reading position when older pages load above, stay anchored to the bottom when a reply grows, and hold 60 fps on a 2,000-entry transcript? If not, does a `UICollectionView`/`NSTableView` wrapper (or ListViewKit) do all three? | iOS 27 broke `scrollTo` and prepend anchoring for variable rows (FB24968838). Botroom's one long conversation is that case | N2. **Ran on macOS 27, 2026-11-13**; iOS 27 still to run, see [the result](#s501-result-2026-11-13) | [05](05-the-conversation.md), D-NAT-016, D-NAT-117 |
| S502 | Do the Swift face maths reproduce the TypeScript engine's fixtures within 0.5 pt, for every body, colour, eye style and state, at fixed clock times? | A face that disagrees with the web breaks "same thing looks the same everywhere" | N1 | [06](06-faces-and-the-room.md), D-NAT-012 |
| S503 | On ten real Botroom transcripts, which renderer, Textual or MarkdownView, gets tables, code, links, lists and long text right, gives native range selection, and redraws a growing reply four times a second with no visible jump? | It sets the default renderer. The other stays configurable | N2. **Ran 2026-11-13** on Claude's test transcripts; see [the result](#s503-result-2026-11-13) | [05](05-the-conversation.md), D-NAT-017, D-NAT-116 |
| S504 | With 30 live faces on an iPhone 15 and a 2020 M1 Mac, does `Canvas` in `TimelineView` stay under a 10% main-thread budget at the 20/30/60 fps tiers? If not, does `CAShapeLayer` do it? What is the battery cost of an hour on Home? | Faces at native frame rates are one of the reasons for going native (D-106) | N3 | [06](06-faces-and-the-room.md) |
| S505 | **Answered in N4 (D-1012).** The contract carries a card's fingerprint, revision, grant offer, capability ids and a send's message, and `policy_card.decide` takes an `emailEdit`. The apps answer a send, a command, a tool call and a worker approval, and hand off the rest. Does the rung 2d contract describe every card kind, with its buttons, revision and fingerprint, well enough for one `DecisionCard` to render each one? Which kinds need "Open in Botroom on the web"? | A blank or wrong card is a trust failure | N4 | [07](07-needs-you-and-notifications.md), D-NAT-019 |
| S506 | Does a push from the coordinator through `@parse/node-apn` reach a TestFlight build, which uses the production APNs environment, on the iPhone and the Mac? Does a 410 remove the device row? Does the provider token refresh inside Apple's 20–60 minute window? | Lock-screen approval rests on it. It replaces main S56 | N5 | [07](07-needs-you-and-notifications.md), [11](11-server-changes.md) |
| S507 | Does a Run once action with `authenticationRequired`, handled in the background, read the Keychain session, call `approval.read` then `approval.decide`, and finish before iOS suspends the app? What happens on a locked Mac? | A decision that silently fails is worse than none | N5 | [07](07-needs-you-and-notifications.md), D-NAT-022 |
| S508 | Can the share extension read the session from the shared Keychain group, on the iPhone and the Mac, and upload nothing itself? The hand-off to the app is S524's question since D-NAT-107 | "Send to a bot" must never send on its own and must never need a second sign-in | N6 | [09](09-the-iphone-app.md), [08](08-the-mac-app.md) |
| S509 | Under the sandbox on macOS 26 and 27, does a non-activating `NSPanel` open from a KeyboardShortcuts global shortcut (default ⌃⌥Space) in under 100 ms, take typing without activating the app, and work across Spaces and full-screen apps? | The quick panel is the Mac's hand-off moment | N7 | [08](08-the-mac-app.md), D-NAT-023 |
| S510 | Does `ASWebAuthenticationSession` complete a passkey ceremony on the tailnet origin and return `botroom://signed-in?code=` to the app, and does `/api/auth/app-exchange` turn the code into a session within 60 s, once? | Passkey sign-in on the phone. Replaces main S53. Built and run on simulators and the fixture server; the passkey itself waits for BK's devices ([result](#s510-result-2026-12-02)) | N9 | [04](04-sign-in-and-reach.md), [11](11-server-changes.md) |
| S511 | Can the Live Activity extension draw the pre-rendered tinted face poses within the widget memory and update budgets, and do `liveactivity` pushes start, update and end it as B4 says? | The Dynamic Island must show a pose, never a stale or blank face. Replaces main S57 | N10 | [09](09-the-iphone-app.md), [06](06-faces-and-the-room.md) |
| S512 | Does the Swift port of the room simulation reproduce the web's positions for the same seed and time within 1 pt, and what does it cost on the iPhone? | Same room on every device | N11. **Positions ran 2026-12-02**; the cost on a real iPhone is still to run, see [the result](#s512-result-2026-12-02) | [06](06-faces-and-the-room.md), D-NAT-183 |
| S513 | With `AVAudioEngine` voice processing on, does the ported voice state machine hear barge-in while it speaks, through Botroom's server pipeline, within the main blueprint's thresholds (D-458, D-459)? | Hands-free must not talk over the person or hear itself | N12 | [10](10-voice.md) |
| S514 | Does the Siri AI Developer Preview, for internal TestFlight testers, run "Ask ⟨bot⟩ …" through an App Intent with a confirmation, and "Stop ⟨bot⟩" while a Live Activity is active? | The rocket rung rests on a preview programme | N13 | [09](09-the-iphone-app.md), D-NAT-037 |
| S515 | Does `swift-openapi-generator` build `BotroomContract` from Botroom's real OpenAPI 3.1 document on Xcode 27? Check dotted operation ids with `namingStrategy: idiomatic`, the recursive `JsonValue` from `z.json()`, discriminated unions and a non-interactive build. Does an older client decode a newer server's added enum value? `Capabilities.operations` is a closed `z.enum` (`contracts/schemas/operations.ts:67`). | The additive-only rule (D-711) is useless if one added operation breaks every installed app. Fallback: `contract:export` relaxes response-side enums to `string` in the snapshot | N1. **Ran 2026-11-13**; see [the result](#s515-result-2026-11-13) | [01](01-architecture.md), [11](11-server-changes.md), D-NAT-005, D-NAT-109 |
| S518 | Password sign-in against the live origin and Better Auth 1.7.14: is the cookie captured from `Set-Cookie`, does sign-out succeed with `Origin`, and is it refused without it? | Confirms D-NAT-040 before N1 ships | F1 (check). **Ran 2026-11-13**; see [the result](#s518-result-2026-11-13) | [04](04-sign-in-and-reach.md), D-NAT-076 |
| S519 | With Tailscale off, at home (Caddy answers 403) and away (no route), does the app show Unreachable with the Tailscale sentence in both cases, and never "not allowed"? | Confirms D-NAT-041 on real networks | N1 (check) | [04](04-sign-in-and-reach.md) |
| S520 | Do the badge-only pushes of D-NAT-044 reach a TestFlight build and set the badge with the app closed? | The badge must match the web's count | N5 (check) | [07](07-needs-you-and-notifications.md), [11](11-server-changes.md) |
| S521 | On macOS 26 and 27, does `NavigationSplitView` hold a 64 pt face-only sidebar that never collapses, with the sidebar toggle removed and `SidebarCommands` left out? If not, `NSSplitViewController` with a fixed minimum behind the same SwiftUI views | 03 says the sidebar never hides completely | F1 (check) | [08](08-the-mac-app.md) |
| S522 | Does a VoIP push from the coordinator through `@parse/node-apn` 8.2.0 (`pushType: 'voip'`, topic `xyz.planetaryescape.Botroom.voip`, expiry 0) reach a TestFlight build on a locked iPhone? Does the app report it to CallKit, read the Keychain session, and reach the tailnet server through VPN On Demand within 20 s? Over 50 pushes, including duplicates and expired ones, does no iOS 26 diagnostic dialog appear? What happens under Sleep Focus and Do Not Disturb, with and without Botroom as an allowed app? | iOS 26 terminates an app that gets a VoIP push and reports no call, and repeated failures stop VoIP delivery. A call that rings but cannot reach Botroom is a broken promise | N12b | [09](09-the-iphone-app.md), [11](11-server-changes.md), D-NAT-091, D-NAT-101, D-NAT-102 |
| S523 | Inside a CallKit call on a locked iPhone, does N12's `VoiceSession` with a voice-processing `AVAudioEngine`, started in `didActivate`, meet N12's first-sound budget (700 ms self-hosted, 1.2 s hosted) and barge-in thresholds, on the speaker and on AirPods? Does `protectedDataDidBecomeAvailableNotification` fire when Face ID unlocks during a call? | The call is voice mode in a new audio session, and the unlock gate of D-NAT-096 rests on that notification | N12b | [10](10-voice.md), D-NAT-096, D-NAT-097 |
| S524 | On iOS 26 and 27, on a TestFlight build: does a bot appear in the share sheet's suggestion row after outgoing donations? Does `extensionContext.intent` carry the `conversationIdentifier`? Does the responder-chain open land on the composer, and does the fallback line show when it fails? Does `deleteAll` remove the suggestion after Sign out? On macOS, does the share extension's open of `botroom://` bring the main window forward on that bot? | Apple documents no way for a share extension to open its app, and the suggestion row is ranked by the system. Replaces S508's hand-off question | N6 | [09](09-the-iphone-app.md), [08](08-the-mac-app.md), D-NAT-104, D-NAT-107 |

### S513 is partly answered (2026-12-02)

The apps' speech detector is Apple's sound classifier, with the web's thresholds (D-NAT-182). On the web's recorded sentence, `VoiceSpeechDetectorTests` hears the speech, ignores room noise and ends the turn within the web's range. `VoiceModeStoreTests` runs the whole loop on that recording, through the store, the transcription request and the composer. The record is [S513](../../research/spikes/S513-voice-mode-barge-in.md).

Still open, on a real iPhone and a real Mac with the TestFlight build: barge-in on the speaker and on AirPods, the bot never interrupting itself, and the first sound within 700 ms on MacBook. Also only on a device: a route change mid-reply plays the held sentence again on the new route; a pause turns the microphone indicator off; Listen and automatic reading stay silent while voice mode runs. The steps are in the record and in the user test ledger.

### S504 remains unverified (2026-11-13)

The N3 candidate passes focused schedule, parity and lifecycle checks. Offscreen native comps show the face surfaces in light, dark and reduced-motion variants. These checks do not measure reference-device timing or energy. The iPhone 15 and 2020 M1 Mac measurements, installed send latency and TestFlight design gate remain open. Device support failed installation in the parent session. The implementation continuation did not install or drive a device. See [the N3 handover](../../archive/native-apps/n3-face-motion-handover.md) for commands and evidence.

### S504 first pass on a Mac (2026-11-13)

This is not the S504 result. It is a first look at whether the budget is near. The debug-only bench (`FaceBenchView`, launched with `-faceBench`) shows 30 faces at 44 pt, three of each activity state, for 20 s live and then 20 s still. It reads the main thread's own CPU time with `thread_info`. The run used the code that landed as `2cd07c1b`, in an unoptimised Debug build, on an M3 Max running other builds at a load average of about 140.

| Faces | Main thread |
|---|---|
| 30 live | 237.6 ms/s (23.8%) |
| 30 still | 1.2 ms/s (0.1%) |

The live figure is more than twice the 10% budget. Unoptimised Swift and a loaded host both inflate it, so it does not settle S504. It does show that the result needs an optimised build on the two reference devices. An `-O` build of the bench was ready, but the host's load average was above 460 when it could run, so it was not measured. The first bench build found a defect: an explicit `.id` on a live face's `TimelineView` became the row identity in a `LazyVGrid`, and only one of the 30 faces drew. `e668bba6` (on main as `b142cbd8`) fixed it before this measurement.

### S501 result (2026-11-13)

Run on macOS 27 (Darwin 27.0, Xcode 27.0) with a harness: a SwiftUI `ScrollView` holding a `LazyVStack` with `scrollTargetLayout()`, `scrollPosition($position, anchor: .top)` and `defaultScrollAnchor(.bottom, for: .initialOffset)`, in a real 420 × 800 pt window. Rows are bubbles of 8 to 98 words, so heights vary. The window starts with the newest 100 of 2,000 rows, and the reader sits near the top of them.

| Check | Result |
|---|---|
| Prepend 100 rows above the reader, 19 times, to 2,000 rows | The top visible row kept its id on every page, and its on-screen position moved at most 0.3 pt |
| Grow the last row 8 times, 4 times a second, with `scrollTo(edge: .bottom)` after each | The bottom stays in view |
| Jump through all 2,000 rows in 200 steps | 1.75 s; no step took longer than 33 ms. This is a rough timing, not a frame-time trace |

Not run: iOS 27. The device tools on the build Mac failed ("Device support failed during installing device support") and listed no iOS Simulator, so the iPhone half waits for the TestFlight build. The check there is N2's Done-when: page back 500 messages on a real iPhone and watch the top message.

Conclusion: on macOS 27 `LazyVStack` with `scrollPosition` does all three, so the transcript is SwiftUI on both platforms for now (D-NAT-117). The app also puts the top row back after a prepend if the scroll view lost it, which costs nothing when it did not. If the iPhone check fails, the collection-view wrapper of D-NAT-016 replaces `TranscriptList` behind the same store.

### S503 result (2026-11-13)

Run against a test bot in Claude's test account (`claude@botroom.invalid`) on the live server, one conversation with six replies from `openai/gpt-6-luna`: a heading, a bulleted and a numbered list, a two-column table, a Swift code block, a link, two paragraphs of prose and a three-row table. BK's own transcripts are not reachable from this account, so "ten real transcripts" is not met; the TestFlight build is the check on his.

| | Textual 0.5.0 (2026-06-15) | MarkdownView, `Lakr233` 4.1.7 (2026-07-16) |
|---|---|---|
| Parser | Foundation's `AttributedString` Markdown | `swift-cmark` |
| Drawing | SwiftUI `Text`, so Dynamic Type, colour scheme and the app's fonts apply as to any `Text` | Its own UIKit and AppKit text view (`Litext`) |
| Tables, code blocks, lists, links | All four, with syntax colouring | All four |
| Native range selection | `textual.textSelection(.enabled)` on iOS and macOS | Its own selection |
| Dependencies it adds | 2 (`swift-concurrency-extras`, `swiftui-math`) | 5 (`Litext`, `SwiftMath`, `swift-collections`, `swift-cmark`, `LRUCache`) |
| Growing reply | Replaced as a whole value on each refresh; SwiftUI animates the height | Not built |

`ConversationPreviewRender` draws the recorded replies at iPhone and Mac width, dark and light (`CONVERSATION_PREVIEW=<transcript.json> swift test --filter ConversationPreviewRender`). Apple's own `AttributedString` Markdown, the fallback the brief named, draws inline styles and links only: no tables and no code blocks.

Conclusion: Textual is the default renderer (D-NAT-116). MarkdownView was not linked: it would add five packages and a second text system for no gain seen on these transcripts. `MessageRenderer` keeps the seam, with Apple's renderer as the second case, so MarkdownView can be added there if Textual fails on BK's transcripts.

### S518 result (2026-11-13)

Run against the live server (`https://botroom.example.com`, Better Auth 1.7.14) on 2026-11-13. Private data is removed.

| Request | Result |
|---|---|
| `POST /api/auth/sign-in/email`, no `Origin` | `403`, `MISSING_OR_NULL_ORIGIN` |
| `POST /api/auth/sign-in/email`, `Origin` equal to the origin | `200`, body `{redirect, token, user{id, name, email, …}}`, `Set-Cookie: __Secure-botroom.session_token=…` |
| `POST /api/auth/sign-out` with the cookie, no `Origin` | `403` |
| `POST /api/auth/sign-out` with the cookie and `Origin` | `200` |

Conclusion: D-NAT-040 was wrong about sign-in. Better Auth refuses a POST with neither `Origin` nor `Referer` even when it carries no cookie. Every `/api/auth/*` POST now sends `Origin` (D-NAT-076), and [04](04-sign-in-and-reach.md) says so. The cookie name and the `user` fields match what [04](04-sign-in-and-reach.md) expects, so the cookie capture and the account name need no change.

### S515 result (2026-11-13)

Run on Xcode 27.0 with `swift-openapi-generator` 1.14.3, `swift-openapi-runtime` 1.13.3 and `swift-openapi-urlsession` 1.4.0, against the snapshot exported from `origin/main` at `8063afdb` (101 paths, OpenAPI 3.1.0). The live replies are Claude's test account's (`claude@botroom.invalid`, no bots).

| Check | Result |
|---|---|
| Build `BotroomContract` with `namingStrategy: idiomatic`, from the command line with `-skipPackagePluginValidation` | Builds in 44 s. Dotted ids work: `state.read` becomes `state_read`. Discriminated unions build |
| `{type: "null"}` inside an `anyOf` | Skipped with a warning, 19 places, `JsonValue` included |
| Decode live `GET /api/v1/capabilities` | Passes |
| Decode live `GET /api/v1/state` (`view: null`) | **Fails**: `data.view` |
| Decode capabilities with one added operation | **Fails**: `Cannot initialize OperationsPayloadPayload from invalid String value` |
| Decode capabilities with one added field | **Fails**: `Additional properties are disabled` |

Conclusion: the generator builds from the real document, but the strict types break on today's server and on any additive change. The export now writes a client-tolerant copy (D-NAT-109). After it, all four decodes pass, including the added operation and field. `apple/Packages/BotroomKit/Tests/BotroomContractTests/ToleranceTests.swift` keeps the four cases.

### S510 result (2026-12-02)

Built in D-NAT-181. What is checked without BK's devices:

| Check | Result |
|---|---|
| The exchange on the server's own code (`test/access/app-exchange.test.ts`) | One session per code, once, within 60 s; the sheet's session ends; every refusal makes no session |
| The web page and Devices in Chrome on `FIXTURE_REALAUTH=1` (`web/e2e/app-sign-in.spec.ts`) | The page signs in, asks, and hands over one code that the exchange accepts once; **Cancel** signs the sheet out |
| The iPhone simulator (iOS 27.0) on the same server (`NativePasskeysTests`) | The system sheet opens `/app-sign-in`, the password fallback signs in on the page, **Sign in** returns to the app, and the app is signed in |
| Apple's documents | A native passkey needs `webcredentials`, and its file comes from Apple's CDN; D-NAT-181 quotes them |

The passkey prompt itself needs iCloud Keychain and Face ID or Touch ID, so it waits for BK. On a TestFlight build with D-NAT-181, on the tailnet:

1. On the iPhone, sign out of Botroom. Press **Sign in with a passkey**, then **Continue** in the system's prompt.
2. On the page, press **Sign in with a passkey** and use Face ID. Then press **Sign in** on "Sign in to the app?".
3. The app opens Home. On the web, Settings → Account → **Devices** shows "iPhone · Botroom app", and no new "iPhone · Safari" row.
4. Repeat 1 to 3 on the Mac. The sheet opens in the default browser, or in Safari. Devices shows "Mac · Botroom app".
5. On the iPhone, with Nerd view on, wait five minutes after sign-in, open Settings → **Advanced** → **New token**, press **Use a passkey**, and make a token. Revoke it afterwards.
6. On the web, sign out the iPhone from Devices. Within 15 s the app shows the sign-in step.

### S512 result (2026-12-02)

Run on Xcode 27.0, macOS 27, from `feat/native-room` on `origin/main` `01e476831`. The fixtures come from the web engine through `npm run room:fixtures`.

| Check | Result |
|---|---|
| 300 single steps from three seeded worlds of ten bots: the world after the step, the poses 9 ms later and `nextWake` | Match. Worst difference 1.2e-13 in the simulation's units. Every seat, route, pastime, hop and wake time is the same |
| Three four-minute runs from `createWorld` (4,985 to 11,967 steps), replayed by Swift with the same step times | The same number of steps. Every bot within 0.0005 pt of the web at every two-second sample, which is the fixture's rounding |
| Layouts at seven sizes, the sky in twelve zones on six days, bubbles, the phone's ten bots, sort order | Match exactly |
| One frame of ten bots at 402 × 350 on the Mac, Debug build, a 60 s run at 60 fps | 1.1 to 1.7 ms of simulation, poses and bubble layout per frame, by how busy the Mac was |
| iPhone 18 Pro Max simulator, iOS 27.0, Debug build, the real fixture server with four waiting bots, CPU of the app over 20 s, three runs | Home with the room: 3.09 s (15% of one core). A conversation open, the room paused: 0.72 s (3.6%) |

Conclusion: the port reproduces the web's positions for the same seed and time, far inside 1 pt. The phone and the web do not start their rooms at the same moment, so a wandering bot stands in a different place on each. A bot's zone and seat follow its state and the order of the bot ids, so a working bot takes the same desk on both. The cost is not settled. On the simulator the room adds about 12% of one core while a bot waits, because a waiting bot keeps the room at the web's 30 fps attention cadence. The simulator runs a Debug build on a Mac and is no measure of a phone. BK measures a Release build on the oldest household iPhone with Instruments (row 107 of the user test ledger). If it is over 10%, a new decision chooses what to cut ([06](06-faces-and-the-room.md#cost-budget)); the room has no 20 fps tier. The simulator numbers above are from the band above the list, before BK moved the room behind a button. Since then the room runs only while it is open, so Home with the room closed costs what Home cost before N11.

## Product questions for BK

BK's standing rule is to decide product questions and ask only for what only he can do (D-480). On 2026-11-13 he answered "decide", so Q540 to Q545 are decided (D-NAT-074). Only Q539 is still his, because it needs his Apple account and money.

| # | Question | Status |
|---|---|---|
| Q539 | Registering the bundle id and app group on BK's team, one App Store Connect record covering iOS and macOS, an internal testing group with both household accounts, an App Store Connect API key for uploads, and an APNs auth key (.p8). BK's team `TEAMID1234` already signs the companion app. | **Needs BK** (extends main Q26 and action A6). Blueprint assumes `xyz.planetaryescape.Botroom` (D-NAT-077) |
| Q540 | Is the concept right: "The room, within reach", with faces as the hero, the threshold following him to the lock screen and the menu bar, and the system's glass as the frame? | Decided (D-NAT-074, delegated by BK, 2026-11-13) |
| Q541 | System glass on chrome, custom glass on the floating iPhone header and composer, and matte content. This deviates from the web's "no glass". | Decided (D-NAT-074, delegated by BK, 2026-11-13) |
| Q542 | Geist for content text on native rather than SF Pro. | Decided (D-NAT-074, delegated by BK, 2026-11-13) |
| Q543 | The room at N11 rather than in the first build. | Decided (D-NAT-074, delegated by BK, 2026-11-13) |
| Q544 | "Ask ⟨bot⟩ …" through Siri sends after Siri's own confirmation. | Decided (D-NAT-074, delegated by BK, 2026-11-13) |
| Q545 | Bot messages in `card` bubbles, as Grok Bot does, with the person's bubble in the bot's colour. The web shows the bot's messages without a bubble. | Decided (D-NAT-074, delegated by BK, 2026-11-13) |
| Q546 | Should the lock screen ever offer Send on an email? A worker approval's notification offers Run once and Don't run (D-NAT-054). A send's notification offers Open (D-1013), because Send would send text the person has not read. | Open. N4 does not build it |

Decided in this blueprint, not left for BK: no quiet hours for calls (D-NAT-102, keeping D-480 and D-517), native Swift (BK), the Mac app (BK), TestFlight for the Mac (D-NAT-026), reach through the Tailscale app (D-NAT-025), no widget (Q124), no iPad layout yet (D-NAT-002), session sign-in rather than tokens (D-NAT-011).
