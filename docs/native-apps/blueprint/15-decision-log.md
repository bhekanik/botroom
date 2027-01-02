# 15: Decision log

This log holds every decision from the planning session of 2026-11-13 and the additions made later that day, **including the options we rejected**, so a later agent understands how the design got here and knows why an option was rejected before reopening it. A rejected option may be reopened with new evidence or at BK's request, and the new entry says why (main D-783). BK is the decision-maker. Entries marked "BK" are his calls. Entries marked "Claude, delegated by BK" use his standing permission on Botroom to decide product questions and report them (memory `decide-dont-ask`, main D-480). Change a decision only by adding a new entry that replaces the old one.

IDs are scoped: `D-NAT-NNN` for this blueprint. A main-blueprint ID (`D-NNN`) cited here lives in [the main decision log](../../blueprint/31-decision-log.md). The main log records this blueprint's arrival as D-718.

## The arc, briefly

1. BK asked for native Swift/SwiftUI apps for iPhone and Mac, inspired by Grok Bot, grown skateboard to rocket, and built after rung 2d. He asked for codebase exploration, a study of Grok Bot on Mobbin and on his Mac, and state-of-the-art research.
2. We pulled `main` (`58213062`). The main blueprint had already chosen Expo with a shared TypeScript core (D-107), had rejected SwiftUI by name, and had called a native Mac app a non-goal ([25](../../blueprint/25-ios-app.md)). BK's request replaces both, so this blueprint records the replacements (D-NAT-001, D-NAT-002) and the main log gets D-718.
3. The first Mobbin run studied xAI's Grok chat app instead of Grok Bot. BK caught it ("i see you looking at the grok app instead of the grokbot app"). We restarted the run on the Grok Bot page and deleted the wrong captures. The repo already held a 117-screen Grok Bot iPhone study and a 74-capture Mac study from 2026-11-04 (`evidence/ui-redesign-v2/`). Today's Mac study added Grok Bot 1.0.1's settings, menus and shortcut sheet. It also found that the Mac app is Electron.
4. The codebase map showed that the server has been tailnet-only since 2026-11-12. It has no bearer tokens yet (rung 2c), and replies arrive as live-document refreshes, not token streams. The faces are deterministic maths that can be ported. That settled sign-in (D-NAT-011), reach (D-NAT-025), the live reply (D-NAT-018) and faces (D-NAT-012).
5. The web research found that iOS 27 broke chat-list scroll anchoring. That made the transcript list a spike (D-NAT-016). It also found that Liquid Glass needs OS 26, which set the minimum OS (D-NAT-009) and the materials rule (D-NAT-014).
6. We proposed the concept "The room, within reach" and a thirteen-rung ladder, N1 to N13. The room moves from the first build to N11 (D-NAT-013).
7. Writing the domain documents against the code turned up facts the ledger lacked, which produced D-NAT-040 to D-NAT-070:
   - sign-out needs `Origin` (D-NAT-040);
   - Caddy answers off-tailnet devices with 403 (D-NAT-041);
   - "session" is a banned word, so the web's signed-out sentence can't be copied (D-NAT-051);
   - the face engine's randomness had to be made injectable for parity (D-NAT-062).

   We reconciled conflicts between the documents in favour of the web's words and the server's truth, and toward the stated reason rather than the stricter privacy rule (main D-783 settled that tie-break).

8. BK read the summary and answered "decide". The six taste and sequencing questions (Q540 to Q545) became decisions made on his behalf (D-NAT-074). Only Q539 stays with him, because it needs his Apple account and money.
9. The same day brought four more inputs. BK's the companion app showed his house pattern for the project and the bundle id (D-NAT-075, D-NAT-077). S518 against the live server refused a sign-in without `Origin`, which reversed part of D-NAT-040 (D-NAT-076). Grok Bot's release history added a minimum-build gate to F1 (D-NAT-078) and turned its repeated faults into rules and Done-when checks (D-NAT-080 to D-NAT-090). F1 lost the contract pipeline to N1 (D-NAT-079). BK then asked for bots that call him and for sharing straight to a bot, which added calls in N12b and N12c and share suggestions in N6 (D-NAT-091 to D-NAT-108).

## Decisions

### D-NAT-001: Botroom gets native Swift/SwiftUI apps for iPhone and Mac. (BK)
- **Replaces:** D-107 (Expo with a shared TypeScript core), for the native clients.
- **Options rejected:** (a) Expo/React Native (D-107); (b) a Capacitor or WebView wrapper; (c) Electron for the Mac, which is Grok Bot's choice (Electron 43.8.4, bundle `com.anysphere.sand`, inspected 2026-11-13); ChatGPT's Mac app moved to Electron on 2026-07-09 and was criticised as slow; (d) Mac Catalyst.
- **Why:** BK's call. D-107's argument was that two codebases drift. Generated contract types (D-NAT-005) and face parity fixtures (D-NAT-012) answer that. The renderer and clock were written twice under D-107 too.
- **Principle (BK):** "i would like to build a native swift/swiftui ios and macos apps for botroom."

### D-NAT-002: A native Mac app is in scope; iPad is deferred. (BK)
- **Replaces:** [25](../../blueprint/25-ios-app.md) "iPad and Mac native apps … a native desktop app stays a non-goal", and [00](../../blueprint/00-overview.md) "no native desktop app".
- **Deferred, not rejected:** an iPad layout. The multiplatform target does not ship an iPad destination until a rung designs one.

### D-NAT-003: The apps feel like Grok Bot and like each other; Botroom's own decisions win where they differ. (BK; structure by Claude, delegated by BK)
- **Take:** on the iPhone, one list leads to a pushed conversation, with a header face pill, floating round controls and a composer at the bottom. On the Mac, three columns: sidebar, conversation and panel.
- **Leave:** reactions, Reply, threads, Mark as unread (one conversation, D-131); a pinned main bot (Q23); initials top-left for Settings (D-464 puts the account row at the bottom); generated avatars (Q38); the plugin catalogue, Vault and Usage, which are web Settings (D-098).
- **Confirmed by:** Grok Bot's own changelog. It polished reactions in five rounds, reworked its Marketplace four times in a month, made its pinned primary Bot the place account messages land, and changed its Vault three times.
- **Why:** BK asked for both apps to feel like Grok Bot. The main log already took Grok Bot's structure and left its product surface (D-081).
- **Principle (BK):** "my inspiration is grokbot … they shoudl feel similar."

### D-NAT-004: The first native build starts when rung 2d is live, and the apps call only `/api/v1` and `/api/auth/*`. (BK; reconciled by Claude)
- **Amends:** D-715 (BK, the same day: "keep the order, i'll build the app in parallel"). The parallel build starts once 2d is live. After that, native rungs run beside web rungs from rung 3 on.
- **Option rejected:** starting on legacy routes. Rung 2d retires them, and a client built on them would hold the separation back (D-710).
- **Principle (BK):** "the apps will be built after Rung 2d of the blueprint which will make capabilities available via the api."

### D-NAT-005: Swift types come from the contract through Apple's `swift-openapi-generator`, reading a checked-in snapshot. (Claude, delegated by BK)
- **Detail:** `npm run contract:export` writes `apple/Packages/BotroomKit/Sources/BotroomContract/openapi.json`. The generator runs as a build plugin. A Node test fails when the snapshot differs from what the server would serve.
- **Options rejected:** (a) hand-written `Codable` types, which drift; (b) fetching `/api/v1/openapi.json` at build time, which needs sign-in and the network; (c) generating from zod with another tool, which would be a second source.
- **Amended by:** D-NAT-109. The snapshot is a client-tolerant copy of the document.

### D-NAT-006: One event-stream actor, `LiveConnection`, on `URLSession.bytes`. (Claude, delegated by BK)
- **Detail:** it owns `EPOCH:CURSOR` resume, the backoff of 1, 2, 5 and 10 s, and the foreground-only rule. There is one stream per account. Lines are parsed with swift-openapi-runtime's SSE decoder.
- **Why custom code:** Botroom's resume header and its foreground rule are specific to Botroom. No maintained Swift SSE library is verified to send `Last-Event-ID` on reconnect.
- **Kept alternative:** `mattt/EventSource`'s parser.

### D-NAT-007: State lives in a few `@Observable` stores, with no TCA and no SwiftData. (Claude, delegated by BK)
- **Detail:** the stores are `AccountStore`, `RoomStore`, `ConversationStore` (one per open bot) and `NeedsYouStore`. Events invalidate and reads fetch bodies (D-055). The last snapshot is cached per origin and account as files, for the first frame. It is never shared across accounts.
- **Options rejected:** (a) TCA, which solves no problem here and was in a 2.0 beta preview in April 2026; (b) SwiftData or Core Data, because the server is the system of record.

### D-NAT-008: The code lives in the botroom repo under `apple/`: one Xcode project, one multiplatform app target, three extensions, one local package. (Claude, delegated by BK)
- **Detail:** `apple/Botroom.xcodeproj` uses folder-synchronised groups and `.xcconfig` files. Target `Botroom` builds for iOS and macOS with the same bundle id. The extensions are `BotroomNotificationService`, `BotroomShare` and `BotroomLiveActivity`. The local package `apple/Packages/BotroomKit` has the modules `BotroomContract`, `BotroomCore`, `BotroomFaces`, `BotroomRoom`, `BotroomDesign` and `BotroomFeatures`.
- **Why one repo:** a contract change, its server side and its client side land in one PR, with one issues folder and one release record.
- **Options rejected:** (a) a separate repo, which means contract drift and two PRs per change; (b) XcodeGen or Tuist, an extra tool now that synchronised folders keep the project file quiet.
- **Replaced in part by:** D-NAT-075. The project is generated by XcodeGen from `apple/project.yml`; option (b) is no longer rejected for XcodeGen.

### D-NAT-009: The minimum is iOS 26.0 and macOS 26.0, built with the current Xcode. (Claude, delegated by BK)
- **Why:** Liquid Glass and the SwiftUI APIs we use need 26. iOS 26 ran on 86% of recent iPhones on 2026-06-07, and the household's devices are current. Uploads need the iOS 27 SDK from April 2027.
- **Options rejected:** (a) a 27 minimum, which excludes 26 devices for no gain; (b) an 18 minimum, which has no glass.

### D-NAT-010: Swift 6 language mode; UI modules isolate to the main actor by default, and core modules use explicit actors. (Claude, delegated by BK)

### D-NAT-011: Sign-in keeps D-108; the app is a session client, not a personal-token client. (Claude, delegated by BK)
- **Amended by:** D-NAT-076. Sign-in sends `Origin` too.
- **Detail:** email and password post natively with no `Origin`. A passkey goes through `ASWebAuthenticationSession` and a code exchange (N9). The session lives in the Keychain, this device only, never synced, and shared with the extensions through an access group. It is sent as a `Cookie`.
- **Options rejected:** (a) personal tokens from rung 2c, whose scopes leave out approval and settings by design (D-713); (b) native `ASAuthorization` passkeys, because Apple's CDN cannot fetch the association file from a tailnet-only host (D-108); (c) QR device pairing, deferred, not rejected: it adds a server surface with no gain over password plus the web-sheet passkey.

### D-NAT-012: Faces are ported to Swift with parity fixtures; nothing is re-imagined. (Claude, delegated by BK)
- **Refined by:** D-NAT-062 (the DOM-free frame module) and D-NAT-063 (only the states Botroom uses). Colour does not change geometry, so the fixtures cover the palette as a table, and the 0.5 pt tolerance applies to whole-frame traces at the 96 pt size ([06](06-faces-and-the-room.md)).
- **Detail:** the face spec, seed, body data and maths are ported to `BotroomFaces`. Body rings are exported from the TypeScript generator as JSON. Fixtures from the TypeScript engine are checked within 0.5 pt. One shared clock drives every face. The renderer is SwiftUI `Canvas` in a `TimelineView`, with `CAShapeLayer` kept as the alternative (S504). The OpenMausBot NOTICE ships in the app's Acknowledgements.
- **Options rejected:** (a) Lottie or Rive, which is a different engine that would drift; (b) pre-rendered images, which would be dead faces (except the Live Activity and notification poses, B4); (c) generated avatars (Q38).

### D-NAT-013: The room comes to the apps at N11, not in the first build. (Claude, delegated by BK)
- **Detail:** on the Mac the room is its own window (D-NAT-064).
- **Replaces:** D-464's "the room band ships in i1", for the native apps.
- **Why:** under Expo the simulation came free from shared TypeScript. In Swift it is a port with its own parity risk. The roster of live faces already shows who is working, and Grok Bot's home is a list.
- **Settles:** Q543. Decided by Claude on 2026-11-13, delegated by BK ("decide").
- **Revisit if:** BK wants the room earlier.

### D-NAT-014: Botroom draws matte content inside the system's glass chrome; the only custom glass is the floating iPhone header controls and the composer bar. (Claude, delegated by BK)
- **Amended (2026-11-13, review):** the Mac quick panel also uses the system's glass, because it floats over other apps as Spotlight does ([08](08-the-mac-app.md)).
- **Deviates from:** the web's "no blur, no glass" ([03](../../blueprint/03-design-concept.md)), for native only.
- **Why:** on OS 26, a custom matte chrome reads as foreign. Apple asks for custom glass only on the most important functional elements. Grok Bot's iPhone header uses floating translucent circles.
- **Rule:** faces, messages and cards are never glass. Under Reduce Transparency every glass surface falls back to `card`.
- **Settles:** Q541. Decided by Claude on 2026-11-13, delegated by BK ("decide"). The F1 comps still check it on the device.

### D-NAT-015: Content text is Geist and Geist Mono with Dynamic Type; system UI stays SF. (Claude, delegated by BK)
- **Why:** this continues D-085, so one product reads the same on the web and on the phone. Menus, alerts and share sheets are the system's.
- **Settles:** Q542. Decided by Claude on 2026-11-13, delegated by BK ("decide"). The F1 comps still check it on the device.

### D-NAT-016: The transcript list is a collection view behind SwiftUI unless S501 proves `LazyVStack` holds position. (Claude, delegated by BK)
- **Why:** iOS 27 broke `scrollTo` and prepend anchoring for variable-height rows (FB24968838). That is exactly Botroom's case: one long conversation, with older pages loaded above.

### D-NAT-017: Message text renders through Textual by default, with MarkdownView as the configurable alternative. (Claude, delegated by BK)
- **Why:** replies arrive as whole-document refreshes, at most about four a second, so selection and fidelity matter more than token-rate performance. Both alternatives stay configurable behind `MessageTextRenderer`. S503 sets the default.

### D-NAT-018: The live reply works as on the web: an event, then a throttled read. (Claude, delegated by BK)
- **Detail:** on `transcript.live` the app reads `transcript.read` `after` the last id, at least 250 ms apart, one read in flight. Text grows in place.
- **Option rejected:** a fake typing animation, or inventing a token stream that rung 2c left out.

### D-NAT-019: One `DecisionCard` renders every card kind; a kind it can't render links to the web. (Claude, delegated by BK)
- **Detail:** the words come from [19](../../blueprint/19-approvals.md) and D-450. A decision waits for the server (D-342). An unknown kind shows "Open in Botroom on the web", so the app fails closed and never shows a blank card.

### D-NAT-020: Pages and HTML cards render in a non-persistent `WKWebView` with no native bridge. (Claude, delegated by BK)
- **Detail:** they land in N6. Before N6 a page is a link tile.

### D-NAT-021: Push is direct APNs from the coordinator with `@parse/node-apn`, under the payload rules of D-109. (Claude, delegated by BK)
- **Options rejected:** (a) Firebase or Expo push, a third-party processor of household metadata; (b) a hand-written HTTP/2 client, kept only as a fallback because a maintained library exists.

### D-NAT-022: The lock screen and Mac notifications offer **Run once**, **Don't run** and **Open**, answered in the background with the same fingerprint and revision as the web card. (Claude, delegated by BK)
- **Detail:** Run once and Don't run are `authenticationRequired`. If an answer fails, a local notification says "Couldn't answer. Open ⟨bot⟩." and the card waits in the app.
- **Option rejected:** silent failure.

### D-NAT-023: The Mac gets a menu bar face, a quick panel on ⌃⌥Space, bots in their own windows, a full keyboard map, Services and Share, and launch at login. (Claude, delegated by BK)
- **Option rejected:** ⌥Space as the default. A sandboxed app cannot register an Option-only shortcut since macOS 15.
- **Why:** Grok Bot has none of the always-there surfaces. They are where a native Mac app beats a browser tab, and they carry the concept (the room at the edge of the screen).

### D-NAT-024: The iPhone gets haptics, Share "Send to a bot", and a Live Activity with the Dynamic Island; there is no Home Screen widget. (Claude, delegated by BK)
- **Keeps:** Q124.
- **Amended by:** D-NAT-104 (bots as share-sheet suggestions) and D-NAT-107 (how the extension opens the app, with a fallback line).

### D-NAT-025: The household reaches Botroom through the Tailscale app with VPN On Demand; the app does not embed a tailnet node. (Claude, delegated by BK)
- **Detail:** the unreachable copy names Tailscale and links to it.
- **Options rejected:** (a) TailscaleKit inside the app, kept as a spike if a household member can't run the Tailscale app; (b) Funnel or public exposure, which reverses the 2026-11-12 tailnet-only decision.

### D-NAT-026: Each rung ships to TestFlight internal testing for both apps, built and uploaded by `apple/scripts/release.sh` on a Mac. (Claude, delegated by BK)
- **Detail:** one App Store Connect record covers both platforms. The marketing version is `1.<rung>`. The build number is the UTC `yyyyMMddHHmm`. Each build carries plain-language "What to test" notes.
- **Options rejected:** (a) Developer ID with Sparkle on the Mac, a second channel to revisit if the 90-day expiry bites; (b) a public App Store listing, which nobody authorised; (c) Xcode Cloud or GitHub runners for now; (d) fastlane, an extra tool for what `xcodebuild` does.

### D-NAT-027: The native ladder is N1 to N13; main rung 19 is N1 to N4 accepted, and main rung 19b is N5. (Claude, delegated by BK)
- **Amended by:** D-NAT-072, which adds foundation turn F1 before N1.
- **Replaces:** [25](../../blueprint/25-ios-app.md)'s i1 to i5.
- **Principle (BK):** "i prefer an app to grow infunctionality in the skateboard to rocket way where we stack the functionality slowly but at each stage it's a usable and functional app."

### D-NAT-028: Every UI string lives in one String Catalog that mirrors the web's words; a test rejects the banned words. (Claude, delegated by BK)

### D-NAT-029: The apps are optimistic where the web is, and never for a send, an answer, a grant or a credential. (Claude, delegated by BK)
- **Detail:** a sent message appears at once as "sending", and the server's receipt confirms it. On `outcome_unknown` the app reads the operation and never posts again (D-136, D-392).

### D-NAT-030: Offline keeps the draft and disables Send with the reason; drafts are per bot, account, origin and device. (Claude, delegated by BK)
- **Keeps:** D-464's "the composer is disabled rather than queued".

### D-NAT-031: The Mac app is a client, never a worker; it is not Botroom Helper. (Claude, delegated by BK)
- **Option rejected:** merging the Mac app with Botroom Helper. That would make a UI process the responsible process for Full Disk Access, and would tie client releases to worker releases (D-041).

### D-NAT-032: Tests prove packages with Swift Testing and each rung's journey with one XCUITest per platform; device-only checks go to the user test ledger. (Claude, delegated by BK)

### D-NAT-033: The native design gate adds iPhone and Mac screenshots in both themes, AX3 type, Reduce Transparency, and a three-device journey. (Claude, delegated by BK)

### D-NAT-034: Voice uses Botroom's server pipeline and the ported voice state machine. (Claude, delegated by BK)
- **Option rejected:** OpenAI Realtime or LiveKit straight from the app. That would bypass per-bot voice resolution, the household's provider keys and the speech limit, and would create a second voice product.

### D-NAT-035: Search is a sheet on the iPhone and the ⌘K palette on the Mac; a result opens the conversation at that message. (Claude, delegated by BK)

### D-NAT-036: A notification may show the bot's face, drawn on the device by the Notification Service Extension from the cached face spec. (Claude, delegated by BK)
- **Replaced in part by:** D-NAT-067. The app renders the face as a PNG still into the app group, and the extension only reads it.
- **Why:** the face is identity, not content. Q28 allows the name and the kind. The extension makes no network call and adds no text.

### D-NAT-037: Siri, Shortcuts, Spotlight and Handoff come last, at N13. (Claude, delegated by BK)
- **Detail:** "Ask ⟨bot⟩ …" sends only after Siri's confirmation, because the person spoke the request.
- **Settles:** Q544. Decided by Claude on 2026-11-13, delegated by BK ("decide"). The F1 comps still check it on the device.

### D-NAT-038: The second household member gets the same apps through their own TestFlight invitation and their own Tailscale. (Claude, delegated by BK)
- **Keeps:** Q27.

### D-NAT-039: The bundle id is `com.planetaryescape.botroom`, with app group `group.com.planetaryescape.botroom` and URL scheme `botroom`. (Claude, delegated by BK)
- **Rule:** BK registers this identifier under A6 (Q539). Only a clash at registration changes it, and then the new id replaces it everywhere.
- **Replaced by:** D-NAT-077, `xyz.planetaryescape.Botroom` on BK's team, the prefix his other apps use.

## Decisions made while writing the domain documents

These came out of reading the code at `58213062` and `3f4ff9cb` while the domain documents were written. Each one resolves a gap or a conflict the ledger left open.

### D-NAT-040: The apps send no `Origin` on `/api/v1`, but the one cookie-bearing `/api/auth` POST, sign-out, sends `Origin` equal to the profile's origin. (Claude, delegated by BK)
- **Amends:** [25](../../blueprint/25-ios-app.md)'s "must never add one".
- **Why:** Better Auth 1.7.14 refuses an auth POST that carries a cookie but no `Origin` or `Referer` (`node_modules/better-auth/dist/api/middlewares/origin-check.mjs:96-111`). Sign-in carries no cookie and passes. `server.mjs:486` rejects only a mismatched `Origin`.
- **Options rejected:** (a) never send `Origin`, which breaks sign-out with a 403; (b) send it on every request, which adds nothing.
- **Amended by:** D-NAT-076. S518 showed the live server refuses sign-in without `Origin` too, so every `/api/auth/*` POST sends it.

### D-NAT-041: A response without Botroom's JSON envelope, at any status, means Botroom was not reached; the app shows Unreachable with the Tailscale sentence. (Claude, delegated by BK)
- **Why:** since 2026-11-12, Caddy answers every device off the tailnet with 403, the home network included (`docs/deployment.md:52`). Read as `operation_denied`, "Tailscale is off" would look like "not allowed".

### D-NAT-042: One APNs device token belongs to one account at a time. (Claude, delegated by BK)
- **Detail:** `push_devices.token` is unique across accounts. Re-registering moves the row, as `push_subscriptions` does (`push.ts:102-105`). Each row records its `sessionContext` and dies with that session. `platform` gains `macos`.
- **Replaces:** [25](../../blueprint/25-ios-app.md) and main [02](../../blueprint/02-data-model.md)'s unique `(account, token)` and the `ios`-only platform.
- **Options rejected:** (a) an account id in the payload, which puts an identifier on the lock-screen path; (b) one token per account on a device, which would show one account's pushes under the other's sign-in.

### D-NAT-043: The APNs `aps` mapping is fixed. (Claude, delegated by BK)
- **Detail:** the title is the bot's name. The body is the web's fixed words. The badge is the actionable count. The category is `approval` or `open`, because doc 25's `question` and `policy` had the same single action. `thread-id` is per bot, `mutable-content` is 1, and there is no sound. The interruption level is `time-sensitive` for input and escalation, and `active` for result and test.
- **Options rejected:** (a) `critical`, which needs Apple's approval and is wrong here; (b) `active` for everything, even though a waiting ask blocks a bot; (c) a sound, which [24](../../blueprint/24-attention-and-notifications.md) rules out.

### D-NAT-044: When the actionable count falls, the server sends a badge-only push. (Claude, delegated by BK)
- **Detail:** `aps.badge` only, priority 5, collapse id `badge`, inside the cap of 6 per minute.
- **Why:** the badge must match the web's Needs-you count, and an item cleared on another device can reach the badge only by a push.
- **Clarified by:** D-NAT-081. An expiry or a withdrawal lowers the count too.

### D-NAT-045: The passkey exchange code is bound to a PKCE `S256` verifier, and the web sheet is ephemeral. (Claude, delegated by BK)
- **Detail:** the server ends the sheet's own session when the code is redeemed.
- **Options rejected:** (a) an unbound code, which any app that registers `botroom://` could redeem; (b) the shared Safari cookie jar, which leaves an orphaned browser session behind.

### D-NAT-046: On the Mac the event stream stays open while the app runs, and closes on system sleep; the iPhone stays foreground-only. (Claude, delegated by BK)
- **Why:** the menu bar face and its panel are live surfaces (D-NAT-023).

### D-NAT-047: An explicit Sign out wipes the account's partition on the device. (Claude, delegated by BK)
- **Detail:** it wipes drafts, the cache, the command ledger, the Keychain item, the faces cache and delivered notifications.
- **Replaced in part by:** D-NAT-051, for a sign-in that ended without a Sign out.
- **Amended by:** D-NAT-108. The wipe also deletes the app's donated interactions.

### D-NAT-048: The Mac app can connect to a server on the same Mac over HTTP

The Mac app and Debug builds accept loopback HTTP. The original HTTPS requirement still applies to iPhone releases and every server on another device. See `apple/Config/Release.xcconfig` and `BotroomAddress.parse`.

### D-NAT-049: N1 assumes rung 2d puts `data.activity` on v1 `bot.activity` events; until it does, the app reads the roster on each `bot.activity`, coalesced at 60 ms. (Claude, delegated by BK)
- **Detail:** the same slice carries `data.tool` on `progress` and `data.key` on `settings.changed`.
- **Why:** the v1 feed drops `activity` today (`server/application/events.ts:31-36`), D-509 allows it, and the labels are fixed words.
- **Option rejected:** blocking N1 on rung 2d's choice.

### D-NAT-050: One install holds one signed-in account; switching account means signing out. (Claude, delegated by BK)
- **Why:** each household member has their own devices (D-NAT-038), and the web has no account switcher. The push device row, the badge and the extensions' Keychain item each belong to one account.
- **Options rejected:** (a) several profiles with a switcher; (b) several servers side by side.

### D-NAT-051: A 401 deletes the cached roster, conversations and faces, keeps drafts and the command ledger, and the sign-in step says "You were signed out. Sign in to continue." (Claude, delegated by BK)
- **Replaces:** D-NAT-047 for a sign-in that ended without a Sign out. Also replaces native 03's first draft, which showed a dimmed roster.
- **Amended by:** D-NAT-108. The wipe also deletes the app's donated interactions.
- **Why:** revoking a sign-in from the web is how a person cuts off a lost phone. "Session" is a banned UI word (main [03](../../blueprint/03-design-concept.md)), so the web's sentence cannot be copied.

### D-NAT-052: The Tailscale reach setting is stated by the person and is on by default; the address is proved by the `auth_required` envelope of `GET /api/v1/capabilities`. (Claude, delegated by BK)
- **Why:** the production name resolves to a home-network address while Caddy refuses non-tailnet devices, so the app cannot infer reach.

### D-NAT-053: A `result` push reads "A reply is waiting" under the bot's name, and the web takes the same words. (Claude, delegated by BK)
- **Option rejected:** a sentence that says whether the work succeeded, which [24](../../blueprint/24-attention-and-notifications.md) forbids.

### D-NAT-054: A notification offers Run once and Don't run only when it stands for exactly one waiting ask, and that ask is an approval; everything else offers Open. (Claude, delegated by BK)
- **Why:** Run once on "Needs you · 3 asks" would answer an ask the person cannot see.
- **Option rejected:** a Notification Content Extension that shows the card's text, which breaks Q28.
- **Amended by D-NAT-213.**

### D-NAT-055: The apps ask for notification permission after the first send on the device, never at first launch. (Claude, delegated by BK)
- **Detail:** "Get told when a bot needs you." with **Later** and **Turn on**. After Later it returns once, 7 days later. After that it lives only in Settings.
- **Option rejected:** Grok Bot's onboarding prompt (`grokbot-ios/s-023.png`). At first launch the person has no bot yet, and a declined system prompt cannot be shown again.

### D-NAT-056: A message's long-press holds Copy, How was this done? and Listen; a failure row keeps Retry. (Claude, delegated by BK)
- **Why:** "Listen" is the web's label (`MessageActions.tsx:45`). The web's other message actions stay on the web. Deferred, not rejected.

### D-NAT-057: The apps never open a grant sheet or a vault form; cards that need one hand off to the web card. (Claude, delegated by BK)
- **Replaced by:** D-NAT-169, under D-NAT-158.
- **Detail:** this covers a grant offer, a credential, a skill draft, guided setup and the task card. Run once and Don't run still work natively.
- **Why:** B7 and D-098. A grant's scope and expiry need the full sheet of [19](../../blueprint/19-approvals.md).

### D-NAT-060: Native faces use five sizes, 20, 28, 32, 44 and 96 pt; 44 pt is new, for iPhone roster rows. (Claude, delegated by BK)
- **Options rejected:** (a) 40 pt, which is smaller than the 44 pt target it anchors; (b) 32 pt, which is too small at arm's length.
- **Why:** 44 pt falls in the 20 fps tier, so main [04](../../blueprint/04-bots-and-faces.md) needs no change. The empty states use 96 pt, not 160.

### D-NAT-061: Faces respond to device conditions. (Claude, delegated by BK)
- **Detail:** ProMotion caps faces at 60 fps. Low Power Mode and thermal `.serious` put every face in the 20 fps tier, keeping blinks. Thermal `.critical` holds every pose. Off-screen faces, and faces in inactive scenes or hidden windows, stop. Tiers are measured in points.
- **Options rejected:** (a) ignoring Low Power Mode; (b) stopping all motion, which reads as offline.

### D-NAT-062: Split the frame logic out of `BotFaceEngine.tsx` into a DOM-free `face-frame.ts` with injected randomness and clock before the port. (Claude, delegated by BK)
- **Why:** whole-frame parity needs pure functions with a fixed random source. This lands in N1.
- **Options rejected:** (a) fixtures of the pure helpers only, because the spring and the pose scheduler are where a port drifts; (b) porting the React component as it is.

### D-NAT-063: Port only the engine states and rows Botroom's poses use; `effects.ts` is not ported. (Claude, delegated by BK)
- **Why:** no Botroom pose reaches confetti, trails or glyphs. Dead code in a second language is maintenance with no user.

### D-NAT-064: On the Mac the room is its own window (Window → Room, ⌥⌘0), not the sidebar header. (Claude, delegated by BK)
- **Why:** a window can sit on a second display as a status board. The sidebar header would push the roster down on every screen.

### D-NAT-065: The Mac panel and the iPhone bot profile have four tabs: Details, Work, Library, Computer; Memory and Trust stay on the web. (Claude, delegated by BK)
- **Options rejected:** (a) the web's six tabs, because Memory and Trust are web surfaces under D-098; (b) three tabs, which drops Work, which answers "what is this bot doing on its own".

### D-NAT-066: The Mac's keys follow the platform where it differs from the web. (Claude, delegated by BK)
- **Detail:** ⇧⌘I is the panel, ⌘. stops the bot, ⌘B is the compact sidebar, ⌘F is search within the open bot, and ⌘0 opens the main window. Grok Bot's Skills, Connect apps, Add selection, Reload, View Unread and Zoom ⌘0 are dropped.
- **Option rejected:** copying the web's or Grok Bot's keys as they are.

### D-NAT-067: Every face outside the live app is a still drawn by the app's own engine and stored per origin, account and bot in the app group. (Claude, delegated by BK)
- **Replaces:** D-NAT-036's drawing in the extension. No extension imports `BotroomFaces`.
- **Detail:** stills live at `<app group>/faces/<partition>/<sha256(botId)>-<pose>-<light|dark>.png`. The notification face is the rest pose at 64 pt @3x. The Live Activity has one still per state at 24 and 44 pt. An `index.json` beside them gives the share extension its bot list.
- **Detail:** this covers the 18 pt monochrome menu bar image, the notification face and the Live Activity poses. The menu bar face animates only one 300 ms turn when its bot starts needing the person.
- **Replaces:** [25](../../blueprint/25-ios-app.md)'s bundled tinted poses, which lose each bot's eyes.
- **Options rejected:** (a) rendering inside an extension, because of memory and time limits; (b) an animated menu bar item.

### D-NAT-068: The quick panel closes on the server's receipt, not before. (Claude, delegated by BK)
- **Detail:** a refusal keeps it open with the reason. An unknown outcome shows "Checking whether your last message went through…" while the app reads the operation.
- **Replaces:** native 03's first draft, "after the send is accepted locally".
- **Why:** D-NAT-029 and D-342: never pretend a send succeeded.

### D-NAT-069: Voice mode shows two client-side poses, listening and speaking; the face never has a mouth. (Claude, delegated by BK)
- **Detail:** listening is engine `listening` with `wide`, and speaking is `humming` with `rest`. Needs-you and failed always win. The web adds the same `VOICE_POSE` in main rung 18.
- **Options rejected:** (a) a mouth, which main 04 and D-124 rule out; (b) an orb or full-screen waveform; (c) a CallKit call screen.
- **Amended by:** D-NAT-091. A call the bot places uses CallKit, because nothing else rings a locked iPhone. Voice mode started in the app keeps the strip.

### D-NAT-070: Both apps put the bot's messages in `card` bubbles, as Grok Bot does, and the person's bubble takes the bot's colour, as on the web. (Claude, delegated by BK)
- **Deviates from:** main [05](../../blueprint/05-workspace.md), where the bot's message has no bubble.
- **Why:** BK asked the apps to feel like Grok Bot, a messaging app with bubbles on both sides ("it's built like a messaging app", D-673). The bot-coloured bubble (D-086) keeps the one identity cue the web and the apps share.
- **Option rejected:** a brass-tinted bubble for the person (native 03's first draft), which loses the bot's colour.
- **Settles:** Q545. Decided by Claude on 2026-11-13, delegated by BK ("decide"). The F1 comps still check it on the device.

## Decisions from the consistency review

A fresh review of all nineteen documents on 2026-11-13 found contradictions between the parallel authors and breaks in the journeys. Most fixes only align the text with an existing decision. These three needed a decision of their own.

### D-NAT-071: The `result` push uses the web's away rule, and a Mac stream held open in the background never counts as presence. (Claude, delegated by BK)
- **Detail:** the Mac keeps its stream open while the app runs (D-NAT-046). It opens that stream with a background flag, and the server leaves it out of the away check ([11](11-server-changes.md)). N5 ships this with the APNs sender.
- **Why:** without the flag, a Mac on a desk would make BK always present, and no phone would ever hear that a task finished (D-693).
- **Option rejected:** leaving the `result` push to a later main rung, which would leave N5's promise half-true.
- **Refined by:** D-NAT-084. A Mac the person is using takes the notification, and the iPhone stays quiet.

### D-NAT-072: A foundation turn, F1, comes before N1: both apps install from TestFlight, sign in, show the person's account and sign out. (Claude, delegated by BK)
- **Why:** N1 as written held the project, the contract pipeline, the release chain, sign-in, the event stream, the face port and two rosters. That is more than one session. The orchestrate rule allows one foundation turn that ends in something checkable.
- **Rule:** F1 is ceremony, not a product rung. N1 is the first usable rung.
- **Amended by:** D-NAT-078 (F1 carries the minimum-build gate) and D-NAT-079 (the contract pipeline moves to N1).

### D-NAT-073: The Mac app has no camera entitlement, and it can save Library files where the person chooses. (Claude, delegated by BK)
- **Why:** on the Mac, attaching is the picker, drag and paste. Continuity Camera arrives through those paths with no entitlement. Saving a file needs `files.user-selected.read-write`.

## Decisions after BK's "decide"

### D-NAT-074: The open taste and sequencing questions are decided as the blueprint proposed. (Claude, delegated by BK, 2026-11-13)
- **Principle (BK):** "if something needs a decision make the decision, dont' wtop till everything is done" and "decide".
- **Settles:** Q540, the concept "The room, within reach" ([03](03-design-concept.md)). Q541, system glass on chrome with matte content (D-NAT-014). Q542, Geist for content text (D-NAT-015). Q543, the room at N11 (D-NAT-013). Q544, Siri sends only after its own confirmation (D-NAT-037). Q545, bot messages in bubbles (D-NAT-070).
- **Why:** each one follows a reason already in the log, and none needs BK's money, accounts or another person. Under decide-dont-ask, comp approval may be given on his behalf and recorded as delegated.
- **Still checked:** the F1 and N2 comps are still made and read against [03](03-design-concept.md) before building. They are approved on BK's behalf and recorded as delegated. If BK disagrees with a screen, he changes it with a new entry here.
- **Not settled:** Q539. Only BK can join the Apple Developer Program and create the keys.

## Decisions from BK's house pattern and the S518 run

Later on 2026-11-13 four facts arrived: BK's the companion app shows his own pattern for an Xcode project and a bundle id, S518 ran against the live server, the Grok Bot release history showed a gate F1 must carry, and F1 turned out to call no generated operation.

### D-NAT-075: The Xcode project is generated by XcodeGen from `apple/project.yml`, as BK's the companion app does. (Claude, delegated by BK)
- **Replaces:** D-NAT-008's rejection of XcodeGen, and its "folder-synchronised groups" detail. The rest of D-NAT-008 stands: one repo, one multiplatform target, three extensions, one local package.
- **Detail:** `apple/project.yml` declares the targets, the local package, the `.xcconfig` files, and the Info.plist and entitlements paths. `xcodegen generate` in `apple/` writes `apple/Botroom.xcodeproj`. The generated project is not committed: `.gitignore` lists it, and `release.sh` regenerates it before every build ([12](12-testing-and-release.md)). Build settings still live in `.xcconfig` files ([01](01-architecture.md#build-settings-live-in-xcconfig-files)).
- **Why:** it is BK's working house pattern. the companion app's spec is `apps/ios/project.yml` in `companion-app` at `d50aae65`, with `bundleIdPrefix: xyz.planetaryescape`. A text spec merges cleanly, where `project.pbxproj` conflicts on every target or capability change. XcodeGen 2.46.0 is installed on MacBook (checked 2026-11-13).
- **Differs from the companion app:** the companion app commits its generated project, because Xcode Cloud builds the checked-in project (the comment at the top of its `project.yml`). Botroom builds with `release.sh` on MacBook (D-NAT-026), so nothing needs the generated file in Git.
- **Options rejected:** (a) a hand-kept project with folder-synchronised groups (D-NAT-008's choice), because target and capability changes still conflict in the project file; (b) Tuist, a second tool with its own Swift manifest, for no gain over the pattern BK already uses; (c) committing the generated project, which brings back the conflicts the spec removes.
- **Revisit if:** Xcode Cloud builds the apps. Then commit the generated project, as the companion app does.

### D-NAT-076: Every `/api/auth/*` POST carries `Origin` equal to the profile's origin, sign-in included; `/api/v1` requests carry none. (Claude, delegated by BK)
- **Amends:** D-NAT-040, which sent `Origin` on sign-out only, and D-NAT-011's "email and password post natively with no `Origin`".
- **Evidence:** S518, run against the live server on 2026-11-13 ([16](16-open-questions.md#s518-result-2026-11-13)). Sign-in without `Origin` got `403 MISSING_OR_NULL_ORIGIN`. Sign-in with `Origin` got `200` with `{redirect, token, user{id, name, email, …}}` and the `__Secure-botroom.session_token` cookie. Sign-out without `Origin` got `403`, and with `Origin` got `200`.
- **Why:** D-NAT-040 read the code and predicted that a POST with no cookie passes. The live server refuses it. One rule for every auth POST is simpler than two, and it is what a browser sends. N9's `/api/auth/app-exchange` follows the same rule.
- **Options rejected:** (a) D-NAT-040's split, which the live server refuses; (b) `Origin` on `/api/v1` too, which adds nothing, because v1 checks only a mismatched `Origin` (`server.mjs:486`).

### D-NAT-077: The bundle id is `xyz.planetaryescape.Botroom` on team `TEAMID1234`, with app group `group.xyz.planetaryescape.Botroom` and keychain group `$(AppIdentifierPrefix)xyz.planetaryescape.Botroom.shared`. (Claude, delegated by BK)
- **Replaces:** D-NAT-039. The URL scheme stays `botroom`.
- **Detail:** the extensions are `xyz.planetaryescape.Botroom.NotificationService`, `.Share` and `.LiveActivity`, and the UI tests `.UITests`. The APNs topic is `xyz.planetaryescape.Botroom`, the VoIP topic `xyz.planetaryescape.Botroom.voip` (D-NAT-103) and the Live Activity topic `xyz.planetaryescape.Botroom.push-type.liveactivity`. The Keychain service is `xyz.planetaryescape.Botroom.session`. The Handoff activity type is `xyz.planetaryescape.Botroom.conversation`.
- **Why:** BK's apps use the `xyz.planetaryescape` prefix with the product name capitalised. the companion app is `xyz.planetaryescape.the companion app` on team `TEAMID1234` (`apps/ios/project.yml:87-88` at `d50aae65`). So A6 registers ids under a team BK already has, not under an invented prefix.
- **Rule:** BK registers these under A6 (Q539). Only a clash at registration changes them, and then the new id replaces them everywhere.

### D-NAT-078: F1 carries a minimum-build gate. (Claude, delegated by BK)
- **Detail:** after sign-in and on each return to the foreground, the app reads `GET /api/v1/capabilities` with the session. When `data.clients.apple.minimumBuild` is present and the app's own build number is smaller, the app shows only the update screen. D-NAT-223 sets the destination for each distribution channel. Build numbers are UTC `yyyyMMddHHmm` (D-NAT-026), so a plain integer comparison orders them. An absent field means no gate. There is no "recommended build" and no nag.
- **Server:** the field is additive. It lands with the first build that must force an update, not before ([11](11-server-changes.md#what-is-needed-when-and-by-whom)). F1 ships only the reader.
- **Why:** Grok Bot had an "Update required" screen by 0.26.0, two weeks after launch, and its 1.0.1 bundle carries minimum-version settings. D-711 keeps server changes additive, but a client bug, such as a card kind drawn wrong or a send posted twice, can only be stopped by refusing that build. TestFlight's Expire Build stops a build launching, but tells the person nothing; the gate says what to do, and the server sets it. A gate cannot be added to builds already installed.
- **Options rejected:** (a) adding the gate when a bad build exists, which is too late, because that build has no gate; (b) a recommended-build prompt, the update nagging Grok Bot had to limit to one prompt a day; (c) `contractVersion` alone, which catches a server too new for the app, never an app too old for the server.

### D-NAT-079: The Swift contract pipeline moves from F1 to N1. (Claude, delegated by BK)
- **Amends:** D-NAT-072's F1 build list.
- **Detail:** `npm run contract:export`, the snapshot test, the generator plugin and spike S515 land in N1. F1 reads `capabilities` by HTTP status and the v1 envelope, and decodes its two fields, `contractVersion` and `clients.apple.minimumBuild`, with a small hand-written `Decodable` that the generated type replaces in N1. Sign-in is `/api/auth/*`, which the OpenAPI document does not describe. S515 still runs before N1, as Phase-0 ceremony beside the export, not as one of N1's two unknowns.
- **Why:** F1 calls no generated operation, so the generator would be ceremony in the foundation turn with nothing to exercise it. [11](11-server-changes.md) already listed the export as N1's.

## Decisions from Grok Bot's release history

Grok Bot shipped 61 desktop entries and 23 iPhone versions in three months, and half of all changes were fixes. The faults came back in the same few places. Each entry below makes one of them a rule or a Done-when check before Botroom ships the same fault.

### D-NAT-080: A bot never goes quiet on the apps: two quick sends both get answered, and a face never stays thinking after its run ends. (Claude, delegated by BK)
- **Detail:** N2's Done-when checks it. Two sends a second apart each land once, and both are answered, the second as a steer the bot reads next (D-135). A run that ends with no new message returns the face to rest and shows its outcome. A failed run shows the failure row. Apart from the 300 ms turn on send, the face's pose follows the server's activity, never a local timer.
- **Rests on:** main D-721 (every message gets an answer) and D-722 (a task always ends with a result), which main rung 2e builds on the server (D-731). This entry makes the apps show it: the check is what reaches the screen.
- **Why:** Grok Bot fixed silent turns four times (0.57.0, 0.60.0, 0.63.0, 0.71.2) and lost answers to quick double sends twice (0.59.0, 0.77.0). On Botroom the face is the activity signal, so a face stuck in thinking is the native form of "the bot went quiet".

### D-NAT-081: Needs you clears when a card expires or is withdrawn, not only when it is answered. (Claude, delegated by BK)
- **Detail:** an expired or withdrawn card leaves the Needs-you row, the badge, the menu bar count and the bot's needs-you pose within one event round-trip (N4). A fall from expiry or withdrawal sends D-NAT-044's badge-only push like any other fall (N5). The app's copy of a card never outlives `attention.read`.
- **Clarifies:** D-NAT-044. "The count falls" includes expiry.
- **Why:** Grok Bot's "Waiting for you" stuck after the wait ended in 0.57.0, 0.71.2 and 0.79.3, and on its forum. A stale "needs you" teaches the person to ignore the one signal allowed to interrupt.

### D-NAT-082: When a safety check itself fails, the action does not run, and the conversation says so with Try again. (Claude, delegated by BK)
- **Detail:** the card's outcome line reads "Not run. Botroom couldn't check this action." with **Try again**, which asks the server to run the check again ([07](07-needs-you-and-notifications.md#answering-waits-for-the-server)). S505 confirms the 2d contract has a typed outcome and a retry for it. If it has none, the server adds them before N4 ships ([11](11-server-changes.md#what-is-needed-when-and-by-whom)).
- **Keeps:** fail closed (AGENTS.md: "an audit failure denies").
- **Why:** on 29 to 31 Oct Grok Bot's Auto-review check failed, blocked actions with no card and no way to approve, and the only workaround switched the check off for every bot. A silent block teaches the person to turn the protection off. Botroom has no switch to turn off (D-330), so a silent block would leave the person stuck.

### D-NAT-083: "Grant for longer on the web" opens the web's grant sheet for that exact card. (Claude, delegated by BK)
- **Replaced by:** D-NAT-169, under D-NAT-158.
- **Keeps:** D-NAT-057. The apps still never open a grant sheet.
- **Detail:** the link opens `{origin}/b/{botId}/c/{chatId}?card={target}&grant=open`, which lands on the web card with its grant sheet open and its scope filled in, never on the web's front page. If the web has no such parameter when N4 starts, N4 adds it ([11](11-server-changes.md#what-is-needed-when-and-by-whom)).
- **Why:** Grok Bot's iPhone approvals were one-time only, and a user reported "10000 approve once requests" (forum, 31 Aug). Botroom's apps also offer only Run once. Without a one-tap path to a scoped grant, the phone becomes the place approvals repeat. A scoped grant is the allowed answer; a blanket allow is not (D-330).

### D-NAT-084: While the person is at the Mac, the Mac takes the notification and the iPhone stays quiet. (Claude, delegated by BK)
- **Refines:** D-NAT-071. A Mac stream held open with nobody at the Mac is still never presence.
- **Answers:** main Q541 ("Should a push to the phone wait while the person is active in the app on another device?") for the native apps. It changes who is told, so the main log gets an entry when N5 ships.
- **Detail:** the Mac app's stream says where the person is. With a Botroom window key, it carries no flag, as today. With no Botroom window key, but the screen unlocked and the system's last input under 2 minutes ago, it carries `presence=nearby`. Otherwise it carries `presence=background` (D-NAT-071). While one of the account's Mac streams is unflagged or `nearby`, an alert push for that account goes to that Mac's device row and not to the account's iPhones. Badge-only pushes still go to every device. The away check of D-693 is unchanged: only an unflagged stream with the conversation open counts as "in the conversation" ([11](11-server-changes.md#the-away-check-ignores-a-background-mac-stream-n5)).
- **Why:** Grok Bot quieted the phone for a bot open on the computer (0.65.0), then sent replies and questions to the Mac or PC while the person used it (0.71.2). Two devices buzzing for one card is two interruptions, and "only the threshold interrupts" also means "only once" (D-612).
- **Options rejected:** (a) the Mac app frontmost as the only signal, which buzzes the phone while BK types in another app at the same Mac; (b) letting both devices buzz.

### D-NAT-085: A slow state shows its words only after about 2 s; a specific state shows at once. (Claude, delegated by BK)
- **Detail:** the connection line's "Reconnecting…" and the bubble's "Sending…" caption appear only when the state lasts 2 s. Before that, the bubble is at 70% opacity and Send is disabled, with no words. A status line the server derived shows at once. Offline, Unreachable and Signed out show at once, because each is a fact, not a wait. A card's reason for a disabled button shows at once, because a disabled button always carries its reason (D-342). The face still turns to thinking within 300 ms of a send.
- **Why:** Grok Bot showed progress only after two seconds (0.57.0), dropped the banner for brief reconnects (0.58.0), held generic statuses back while specific ones showed at once (0.78.1), and said "offline" only when truly offline (0.79.2). Flicker reads as instability, and the face already gives instant feedback.

### D-NAT-086: The reading position survives a bot switch, a window resize and a reconnect. (Claude, delegated by BK)
- **Detail:** N2's Done-when checks that switching to another bot and back shows the same message at the same place, with no jump and no empty flash. Resizing the Mac window mid-transcript keeps the top visible message in place. A reconnect keeps the older pages already loaded, unless the merge rules drop the window ([05](05-the-conversation.md#the-transcript-window-holds-one-contiguous-run-of-the-conversation), rule 3). N7 checks that a search result opens on its message.
- **Why:** Grok Bot fixed transcript jumps and flashes nine times across both apps (0.51.0 to 0.79.2, iPhone 1.1 to 1.10.0). S501 proves the list can hold position. These checks prove the app holds it in the moves people make.

### D-NAT-087: Input never answers what the person did not aim at: the composer never answers an open card, Return never sends mid-composition, and Esc and ⌘Return act only on the top layer. (Claude, delegated by BK)
- **Detail:** a send from the composer while a question card is open is an ordinary message, and the card stays open and unanswered. Return while an input method has marked text sends nothing. Esc closes only the topmost sheet, palette, popover or menu. ⌘Return in a sheet or a card's text field acts on that layer, never on the composer behind it. The card rules land in N4, and the full keyboard map in N7.
- **Why:** Grok Bot shipped each fault: a typed follow-up answered an open card (fixed 0.75.2), Enter sent mid-IME (0.78.1), and Escape and Cmd+Enter acted on the wrong layer (1.0.1). Each is an answer given without intent, which is worse than no answer.

### D-NAT-088: Stop also ends the work a run handed to other bots and helpers, and their waiting cards; after Stop nothing from that run arrives. (Claude, delegated by BK)
- **Rests on:** main D-728 (Stop ends everything the request started, and a stopped run's card settles as stopped), which main rung 16 builds (D-731).
- **Detail:** N2's Done-when checks that after Stop's receipt no card and no reply from that run arrives later, and that its waiting cards settle as stopped. Once main rung 16 is live, the same check covers work the run handed to helpers and teammates; until then the apps show what the server does and claim no more ([11](11-server-changes.md#what-is-needed-when-and-by-whom)).
- **Why:** Grok Bot extended Stop to the computer (0.53.0), to bots it had handed work to (0.56.0), and to subagents with their pending cards (0.71.2). A card that arrives after Stop asks the person to approve work they cancelled.

### D-NAT-089: Files, the Library and the Computer view open while the bot's computer sleeps, and say "Asleep" in words. (Claude, delegated by BK)
- **Keeps:** D-NAT-031 and "opening never wakes" (ledger G4).
- **Detail:** a file tile and a Library item read from Botroom's server, never from the computer, so they open with the computer asleep (N6, N8). The Computer view shows the last screenshot and "Asleep" (N8). No screen ever waits behind a computer that is starting.
- **Why:** Grok Bot reached this rule after three months of fixes: a full-window "Setting up" screen removed (0.71.2), focusing a window stopped waking the computer (0.70.2), images load while the computer sleeps (0.71.2). Botroom starts there.

### D-NAT-090: A fix ships as a new build of the current rung, with notes that say what changed; `release.sh` refuses notes that say only "bug fixes" or "improvements". (Claude, delegated by BK)
- **Detail:** a fix build keeps `MARKETING_VERSION` `1.<rung>` and gets a new build number (D-NAT-026). It adds a dated section at the top of `apple/release-notes/1.<rung>.md`, and the script posts that section as What to Test. The script refuses a section whose words, ignoring case and punctuation, are only "bug fixes", "improvements", "bug fixes and improvements" or "minor fixes". It also copies the section into the app bundle, and Settings → About shows it as "What's new in this build".
- **Rule:** a fix build is not a rung. It needs no new unknown, and its design gate covers only the screens it changes.
- **Matches:** main D-730: a line says what the person can now do, and a fix names the old behaviour.
- **Why:** Grok Bot's Mac shipped about one build a day, with bursts of patch builds after big releases, and its iPhone notes decayed to "Bug fixes and improvements" from 1.18.0. Users asked for a changelog in week three. A fix must not wait for a rung (memory `release-often`), and every release gets a plain-language changelog (memory `ship-changelog`).

As of 2026-12-29, [the release command](../../../apple/README.md#archive-and-upload) takes the dated entry as an argument. When Apple closes a version to new builds, increase the patch version before uploading. The [release notes](../../../apple/release-notes/1.0.md) stay together for the whole 1.0 series.

## Decisions on calls and direct share

On 2026-11-13 BK asked for two more things: "we can learn from the companion app about how to call the user so that grokbot can call the user or send notifications to the user" and "user should be able to share in ios directly to a specific bot". The research proposed P1 to P18. They are accepted here in the same order, as D-NAT-091 to D-NAT-108.

### D-NAT-091: A bot can call the person on the iPhone: a VoIP push from the coordinator, the system call screen through CallKit, and N12's voice mode on Botroom's server pipeline after the answer. (Claude, delegated by BK)
- **Amends:** D-NAT-069's rejection of "a CallKit call screen", for a call the bot places only. Voice mode started in the app stays in the voice strip.
- **Why:** BK asked for it. CallKit is the only way to ring a locked iPhone with a full-screen call. Botroom already has a voice loop, so a call needs a ring, not a second voice product.
- **Options rejected:** (a) the companion app's LiveKit room and agent worker, a second voice product with its own model, costs and processor, which D-NAT-034 rejects; LiveKit Cloud also recorded every session by default (the companion app D-068); (b) a phone-line call through Telnyx or Twilio, with a per-minute cost, robocall law and a phone number for a bot, which the companion app deferred for those reasons (its decision 072); (c) a VoIP push that rings with no audio, because Apple sends VoIP pushes for real calls only; (d) AlarmKit, which schedules local alarms, cannot be started by a server at an unknown moment and carries no voice; (e) critical alerts, which D-NAT-043 rejects.
- **Main log:** calls change the product, the server and the contract, so the main log gets one entry before N12b ships. It records the ring as an exception to [24](../../blueprint/24-attention-and-notifications.md)'s "no sound", because a silent call is not a call.

### D-NAT-092: A call happens only when the person chose it, in one of three ways; a bot never decides to call on its own. (Claude, delegated by BK)
- **On a request:** the person asks in their own message, "call me when it's done" or "call me if you need me". The bot records it with a typed tool, `call_me {when: 'done' | 'needs_you'}`. The server accepts the tool only in a request whose root turn is the account's own message (not a schedule, wake, helper or another person's turn), once per request. At worst an injected call costs one ring about a request the person started, so the check is the request's root, not a reading of the text (memory `verify-dont-block`).
- **Per bot:** the bot profile's switch "Call me when {bot} needs me" is off by default. When on, an `input` or `escalation` item for that bot rings instead of pushing.
- **A schedule that calls (N12c):** "Call me at 8:30 on weekdays with the day's plan" becomes a schedule proposal card that the person confirms ("Add this schedule?", [19](../../blueprint/19-approvals.md)). The run starts before the slot, and the phone rings at the slot when the first reply exists, so the bot speaks at once. This is an exception to "a schedule's result never pushes" ([24](../../blueprint/24-attention-and-notifications.md)), and it needs its own main-log entry when N12c ships.
- **Why:** a call is the strongest interruption a phone has. D-162 holds: initiative chooses its own moment, so it may not choose a call.

### D-NAT-093: Calls are off for each account until that account turns them on. (Claude, delegated by BK)
- **Detail:** the first time a person asks for a call, one quiet row appears where D-NAT-055's priming row sits: "{bot} will ring this iPhone like a phone call. The call screen shows only {bot}'s name." with **Not now** and **Allow calls**. After that, Settings → Notifications holds one switch, **Calls**. CallKit asks no system permission, so this row is the consent. The microphone permission comes from N6's dictation priming. Each household account opts in on its own devices.
- **With calls off:** the bot says so in its reply ("Calls are off on your iPhone, so I'll send a notification instead"), and the push rules apply.

### D-NAT-094: A call replaces the push for its item on a phone that can ring; a call that fails falls back to that push; nothing retries. (Claude, delegated by BK)
- **Who rings:** the account's iPhones with a VoIP token, when the account has calls on. Every other device, the Mac included, gets the ordinary push at the same moment.
- **Falling back:** no `calls.ringing` within 20 s, no answer after 40 s, or a dead token sends that iPhone the ordinary push with D-NAT-043's fixed words. That push is also the missed-call notice. A decline means "not now": nothing more is sent, and the item stays in Needs you with the badge. The first device to answer wins, and every other ringing iPhone ends its call as answered elsewhere.
- **Why no retry:** [24](../../blueprint/24-attention-and-notifications.md) forbids "a repeated nudge for an item the person is deliberately ignoring". the companion app retries a daily check-in twice; Botroom's items wait in Needs you, so a retry adds nothing.

### D-NAT-095: The call screen shows the bot's name only, and calls stay out of Phone Recents. (Claude, delegated by BK)
- **Detail:** `CXCallUpdate.localizedCallerName` is the bot's name, at most 60 characters. `remoteHandle` is `.generic` with the notification's opaque thread id, `bot:<sha256(botId), base64url, 22 chars>` ([07](07-needs-you-and-notifications.md#the-payload-carries-the-message-itself)). No video, hold, grouping or DTMF. `CXProviderConfiguration.includesCallsInRecents` is false. The VoIP payload is `{v: 1, callId, botName, expiresAt}`, with `expiresAt` 45 s after sending. The name must be in the payload, because CallKit needs it before any network call, and Q28 already allows it.
- **Why Recents is off:** the app cannot delete a Recents entry, so Sign out could not wipe it (D-NAT-047). Calling back from Recents would need `INStartCallIntent`, which nobody asked for.

### D-NAT-096: Lock-screen calls connect directly unless Botroom App Lock is turned on. (Amended by BK, 2026-12-18)
- **Detail:** when the person answers on a locked iPhone with App Lock turned off, the app connects voice immediately through CallKit's active audio session using the `AfterFirstUnlock` session cookie and profile. When Botroom App Lock is turned on, the app speaks one fixed line in the device voice (`AVSpeechSynthesizer`, offline): "It's {bot}. Unlock your iPhone to hear it." It holds until `UIApplication.protectedDataDidBecomeAvailableNotification` fires, then stops the prompt and connects voice directly without requiring the app to enter the foreground. On an unlocked phone the bot speaks at once.
- **Why:** scheduled check-in calls should work hands-free on the lock screen like ordinary phone calls when App Lock is off, while people who enable App Lock keep the Face ID boundary before bot speech plays.

### D-NAT-097: A call is the one case where voice mode runs while the iPhone is locked or the app is in the background. (Claude, delegated by BK)
- **Amends:** [10](10-voice.md#leaving-the-app-ends-voice-mode)'s "the app goes to the background, the screen locks: voice mode ends", for a CallKit call only.
- **Detail:** `UIBackgroundModes` gains `voip` and `audio`, and `audio` is used only while a CallKit call is live. CallKit owns the audio session. The app starts its voice-processing `AVAudioEngine` in `provider(_:didActivate:)` and stops it in `didDeactivate`, as the companion app does (`CallKitActions.swift:68-89` at `d50aae65`), with the companion app's AirPods routing lesson (its D-125). Hanging up ends voice mode and closes the microphone. Voice mode's own rules end the call too: 30 s of silence, and Stop.
- **Why:** [22](../../blueprint/22-voice.md)'s promise is that the microphone is on only while something visible says so. During a call, the system's call screen and its microphone indicator say so.

### D-NAT-098: A call never decides a card. (Claude, delegated by BK)
- **Detail:** on a needs-you call, after unlock, the bot says the card's eyebrow and title in the server's words (D-666), for example "PA wants to send 1 email to sam@example.com". The app shows the `DecisionCard` on screen, and the person taps **Run once** or **Don't run** as anywhere else. On a done call the bot reads the reply under read-aloud's rules ([22](../../blueprint/22-voice.md)), then listens.
- **Why:** containment before approval. A spoken yes would need its own binding to the card's fingerprint and revision, and an analysis of mishearing and spoken injection. Deferred, not rejected; it would need its own spike.

### D-NAT-099: Only the iPhone rings; the Mac gets the ordinary notification. (Claude, delegated by BK)
- **Why:** Apple lists `CXProvider` and `PKPushType.voIP` for iOS, iPadOS, Mac Catalyst, visionOS and watchOS, not native macOS (https://developer.apple.com/documentation/callkit/cxprovider, https://developer.apple.com/documentation/pushkit/pkpushtype/voip).
- **Deferred, not rejected:** a Mac "incoming call" panel while the app runs. It would be a new interruption surface with its own design gate.

### D-NAT-100: Bounds on calls protect the device; they are not a budget. (Claude, delegated by BK)
- **Detail:** one live call per account; at most one call per request and one per item; a decline ends calling for that item or request; a fuse of 4 rings per account per hour, after which the push rules apply and the server logs a fault. The monthly speech limit (D-256) applies to an answered call as to voice mode.
- **Why:** the 6-per-minute push cap is "for the device, not the product" ([24](../../blueprint/24-attention-and-notifications.md)). The fuse stops a bug loop from ringing a phone all night. One person-chosen call per request never reaches it, so it is no cap on BK's intent.

### D-NAT-101: A call needs the tailnet, and the call says so when it is not there. (Claude, delegated by BK)
- **Detail:** the report to CallKit needs no network. After it, the app reads the session from the Keychain (`AfterFirstUnlockThisDeviceOnly`, so a locked phone can read it) and calls `calls.ringing` over Tailscale with VPN On Demand. If Botroom cannot be reached when the person answers, the device voice says "Can't reach Botroom. Check that Tailscale is on." and the call ends. The 20 s deadline then sends the ordinary push.

### D-NAT-102: Botroom has no quiet hours for calls; the system's Focus and Sleep decide whether the phone rings. (Claude, delegated by BK)
- **Keeps:** Q49, D-480 and D-517. This is decided, not an open question.
- **Detail:** Botroom asks for no Focus entitlement and never bypasses Focus. A call that Focus silences ends as missed, and D-NAT-094's push fallback applies. A person who wants no night calls sets Sleep Focus or leaves the per-bot switch off.
- **Why:** the main blueprint already rejected quiet hours inside Botroom, and the system's Focus is the one place a person sets "not now" for every app.

### D-NAT-103: The coordinator places calls through N5's APNs sender, with a `calls` table, six call operations and two settings operations. (Claude, delegated by BK)
- **Detail:** `push_devices.voipToken`, `sendVoip` in `apns.ts` (topic `xyz.planetaryescape.Botroom.voip`, `apns-push-type: voip`, priority 10, expiration 0), the `calls`, `call_accounts` and `call_bots` tables, the operations `calls.ringing`, `calls.answer`, `calls.decline`, `calls.unanswered`, `calls.end` and `calls.read`, the settings `account.calls.update` and `bot.calls.update`, and the `call_me` tool. They are specified in [11](11-server-changes.md#11-calls-n12b) and [02](02-data-model.md#server-tables-the-apps-need). They ship in N12b, through Botroom's release channel, before the app build that uses them (D-715).
- **Why:** one rule about who is told feeds both the ring and the push, as D-NAT-021 requires for web push and APNs.

### D-NAT-104: The iPhone's share sheet suggests bots, because the app donates one outgoing `INSendMessageIntent` for each send the server confirmed. (Claude, delegated by BK)
- **Amends:** D-NAT-024, which named Share but not suggestions.
- **Detail:** the recipient is the bot as an `INPerson` with an app-specific `INPersonHandle` whose value is the notification's opaque thread id. Its display name is the bot's name, and its image is a rest-pose still at 120 pt @3x (360 px). The `conversationIdentifier` and the interaction's `groupIdentifier` are the same opaque id. The intent's `content` stays nil, so no message text is donated. The app donates only after the server's receipt (D-NAT-029), from the composer, the quick panel and Siri sends (N13). The share extension never sends, so it never donates. Group conversations are not donated yet.
- **Why:** it is Apple's documented path ("Supporting suggestions in your app's share extension"). The opaque id keeps bot ids out of the system's donation store.
- **Amended by D-NAT-213.**

### D-NAT-105: The notification service extension donates the same bot as the incoming sender. (Claude, delegated by BK)
- **Detail:** the communication notification of D-NAT-036 and D-NAT-067 uses D-NAT-104's `INPerson` handle and `conversationIdentifier`, so the notification and the share suggestion name one conversation. Only outgoing donations are documented to feed share suggestions; the incoming one is for the notification's face.

### D-NAT-106: From a suggestion, the share extension skips the bot list. (Claude, delegated by BK)
- **Detail:** the extension's `Info.plist` has `IntentsSupported` = `["INSendMessageIntent"]` and an `NSExtensionActivationRule` dictionary within D-149's limits: up to four images, text, URLs and files. Never `TRUEPREDICATE`, which App Review rejects. From a suggestion, the extension reads `extensionContext.intent`, maps its `conversationIdentifier` to a bot through the faces index, and hands off at once, because the tap on the suggestion was the person's choice. It still converts HEIC to JPEG and refuses anything over the limits with the reason. From the app icon, or for an unknown id (a bot deleted on the web, another account), the bot list shows as D-NAT-024 says.

### D-NAT-107: The share extension stages the item in the app group, then opens the app on the bot's composer through the responder chain; if that fails, the sheet says so. (Claude, delegated by BK)
- **Amends:** D-NAT-024's "opens the app", by naming the mechanism. It replaces S508's hand-off question with S524; S508 keeps the shared-Keychain question.
- **Detail:** the extension writes the item to `<app group>/share-inbox/<partition>/<id>/`. It opens `botroom://b/<botId>?compose=<id>` through the responder chain's `UIApplication.open`. If the open reports failure, the sheet says "Added to {bot}'s message. Open Botroom to send it." The app picks up any staged item at its next foreground and puts it in that bot's composer. Staged items older than 24 hours are deleted.
- **Why:** Apple documents no way for a share extension to open its app (`NSExtensionContext.open` supports only Today and iMessage extensions on iOS). One developer reports the responder-chain open works on iOS 26 and 27 (https://developer.apple.com/forums/thread/848791). Internal TestFlight builds skip App Review, so the open is a risk of breaking in an iOS update, not of rejection. The staged file makes that failure visible and recoverable, and journey 4 still ends in the composer with nothing sent ([03](03-design-concept.md#the-journeys-end-to-end)).
- **Options rejected:** (a) sending from the extension after the person presses Send, which needs uploads and outcome-unknown recovery in a process that dies when the sheet closes; (b) staging only, which makes the person open Botroom by hand every time.
- **Revisit:** before any App Store listing, because App Review could reject the open.

### D-NAT-108: Donations end with the sign-in and with the bot; the Mac donates nothing. (Claude, delegated by BK)
- **Amends:** the wipe lists of D-NAT-047 and D-NAT-051, which gain "donations".
- **Detail:** `INInteraction.deleteAll()` runs on Sign out and on a 401 wipe. When a bot leaves the roster, `INInteraction.delete(with: groupIdentifier)` runs for it. The Mac donates nothing, because native macOS has no documented share-suggestion path; its share extension shows the bot list, and Services (N7) stays the Mac's quick path.
- **Why:** Apple asks for deletion on sign-out ("Deleting Donated Shortcuts"), and a deleted bot must not stay in the share sheet.
- **Amended by D-NAT-213.**

## Decisions from building F1 and N1

### D-NAT-109: The Swift package reads a client-tolerant copy of the contract, written by `contract:export`. (Claude, delegated by BK)
- **Amends:** D-NAT-005's "reading a checked-in snapshot". The snapshot is no longer byte-for-byte the served document.
- **Detail:** `clientDocument()` in `scripts/export-contract.ts` rewrites the document before it is written to `apple/Packages/BotroomKit/Sources/BotroomContract/openapi.json`. It drops `additionalProperties: false`, turns a closed string `enum` into a plain string, and makes a property that may be null optional instead of an `anyOf` with `{type: "null"}`. `JsonValue`, which allows null among five other kinds, becomes `{}`. The web's TypeScript types keep the strict document. The snapshot test still fails when the file differs from the export.
- **Why:** S515 (2026-11-13) decoded the live server's replies with the types `swift-openapi-generator` 1.14.3 made from the strict document. `state` failed on `view: null`, and `capabilities` failed on one added operation and on one added field. An installed app would break on the first additive server change, against README rule 2 and D-711. This is the fallback S515 named.
- **Options rejected:** (a) hand-written decoders, which drift (D-NAT-005); (b) relaxing the server's zod contracts, which would weaken the server's own response checks; (c) a generator fork or config flag, which 1.14.3 does not offer.

### D-NAT-110: The app knows the household's Botroom server address; the first screen asks only for email and password. (Claude, delegated by BK; amended by D-NAT-210)
- **Amends:** [04](04-sign-in-and-reach.md)'s address step, which was the first screen of every new install.
- **Detail:** `BotroomDefaultAddress` in `Info.plist` (`apple/project.yml`) is `botroom.example.com`. With no last address, the app opens on email and password for it, and the address shows as one line with **Change**. Behind Change, the field is "Botroom server address", and `name@host` is refused with "That's an email address…" before any request.
- **Why:** BK, on the first TestFlight build (2026-11-13), typed his email into the address field and got "That address didn't answer like Botroom". Then: "if we know the address already, why are we making the user fill it in?" and "if you want the Botroom server address, why doesn't the field say botroom server address?" The apps are for one household on one server (D-NAT-026), so asking for the address is a question with one answer.
- **Options rejected:** (a) keeping the address step with a better hint, which still asks a question the app can answer; (b) discovering the server on the tailnet, which needs Local Network permission and finds nothing away from home.

### D-NAT-112: The status line's face is 28 pt and performs while the bot works, and a band of light crosses its words. (Claude, from main D-751)
- **Amends:** D-NAT-060's 20 pt row, and [05](05-the-conversation.md)'s status line.
- **Detail:** the face under the newest message is 28 pt. It performs only in `thinking`, `writing`, `working` and `helping`: a row of beats seeded by the run's id (look, tilt, lean, rock, eye change, turn), each a 180 ms move and a 0.5 to 1.2 s hold. The turn is the engine's `spin` (700 ms), on arrival, on each change of the words, and once in every 6 to 9 s. One band of light crosses the label every 1.2 s. In every waiting state the face is still. Under Reduce Motion there is no motion and no band, and the elapsed time shows from the first second. The beats and times are main [04](../../blueprint/04-bots-and-faces.md#the-status-lines-face-performs-while-the-bot-works)'s, ported with parity fixtures in N3. N2 draws the 28 pt still face and the label.
- **Why:** BK, 2026-11-13 (main D-751): "we should make the bot here a little bigger and more animated, with spins and all that", and "the idea is to have something to signal to the user in a good way that something is happening." The native apps must look the same as the web (D-NAT-012).

### D-NAT-116: Message text renders through Textual 0.5.0; Apple's `AttributedString` Markdown is the configured fallback. (Claude, delegated by BK)
- **Amends:** D-NAT-017's "MarkdownView as the configurable alternative". MarkdownView is not linked yet.
- **Detail:** `MessageText` in `BotroomFeatures` draws a message through `MessageRenderer`, an environment value. `.textual` (the default) uses `StructuredText` with native selection; `.attributedString` uses Foundation's inline Markdown. Textual is pinned at exactly 0.5.0, released 2026-06-15; its two dependencies are pinned in `Package.resolved`. Its licence and theirs are in Settings → About → Acknowledgements.
- **Why:** S503 (2026-11-13). Textual draws tables, code, lists and links through SwiftUI's own `Text`, so the app's fonts, Dynamic Type and selection work as everywhere else, with two dependencies. MarkdownView brings five and its own text system. The bar of ten real transcripts is not met yet: the test account has none of BK's, so the TestFlight build is that check.
- **Options rejected:** (a) linking MarkdownView now as a second renderer nobody uses, which is five packages of upkeep; (b) Apple's Markdown alone, which has no tables or code blocks.

### D-NAT-117: The transcript is a SwiftUI `LazyVStack` with `scrollPosition` on both platforms, pending the iPhone half of S501. (Claude, delegated by BK)
- **Amends:** D-NAT-016's default of a collection view.
- **Detail:** `TranscriptList` keeps the top visible message by id (`scrollPosition(anchor: .top)`), opens at the bottom (`defaultScrollAnchor(.bottom, for: .initialOffset)`), follows the bottom only while the reader is within 80 pt of it, and loads the page before the window when the reader comes within one screen of the top. After a prepend it puts the top row back if the scroll view lost it. Each conversation remembers its top visible message for a bot switch (D-NAT-086); RoomStore holds the last three conversations' windows in memory.
- **Why:** S501 on macOS 27 (2026-11-13): 19 prepends of 100 rows of varied height to 2,000 rows moved the top row at most 0.3 pt. The iPhone half could not run on the build Mac, whose device tools failed, so N2 is not done until a TestFlight build pages back 500 messages on a real iPhone (14, Done-when).
- **Options rejected:** building the `UICollectionView`/`NSCollectionView` wrapper first, which is two platform-specific lists for a fault the Mac does not show.

## Decisions from building N7

### D-NAT-113: The app owns the account's room store; the Mac main window is one `Window` scene. (Claude, delegated by BK)
- **Amends:** N1's Home, which created the `RoomStore` and stopped it when Home disappeared, and N1's `WindowGroup` main window on the Mac.
- **Detail:** `RoomHub` in BotroomCore holds the one `RoomStore` for the signed-in account. The app shell creates it next to `AccountStore` and starts it at launch. It follows the account's phase: it opens a store and its stream on sign-in, and stops it on sign-out, on an ended sign-in, on the update gate and on a change of account. Home, the menu bar face and its panel all read `RoomHub.room(for:)`, so the Mac opens one stream per account (D-NAT-006). The hub also launches the account when no window has done so, because the Mac can start with only its menu bar face. On the Mac the main window is `Window("Botroom", id: "main")`: Window → Botroom (⌘0) and the panel's Open Botroom bring it back, File has no New Window (⌘N is New Bot, N8), and closing it keeps the app running (`applicationShouldTerminateAfterLastWindowClosed` is false).
- **Why:** the menu bar face must keep working with the window closed (08). A second store in the menu bar would open a second stream for the same account and could show a different roster from the window.
- **Options rejected:** (a) a second `RoomStore` owned by the menu bar extra, which doubles the stream; (b) keeping the store in Home and passing it up, which ties the stream to the window's lifetime.

### D-NAT-124: Sign out revokes local ownership before the network wait. (Codex, N2b)
- Amends D-NAT-047 and D-NAT-051. The wipe and retention rules stay the same.
- RoomHub flushes drafts and invalidates command callbacks before AccountStore ends the local sign-in.
- Explicit Sign out then deletes the account partition. An expired sign-in keeps drafts and the command ledger.
- AccountStore captures the old cookie, ends the local sign-in, and posts sign-out with that cookie.
- A late response cannot write old account files or end a newer sign-in.
- Reason: the network wait otherwise leaves command callbacks and draft timers able to write during sign-out.

## Decisions from building N3

### D-NAT-118: Each face asks SwiftUI for its own frames; no separate display-link clock drives the faces. (Codex, from N3 implementation)
- **Amends:** [06](06-faces-and-the-room.md) "Timing", which specified a shared `CADisplayLink` clock on iOS and a view display link on macOS.
- **Detail:** each live face uses a `Canvas` in a `TimelineView`. `FaceSchedule` asks `FaceEngine` for the next frame it needs: a motion frame at the web's 20/30/60 fps tiers, or the next pose, blink or done-overlay change. Every face uses the same absolute time base through `FaceClock.ms`. The web's pose and blink timers become due-time checks on each frame. Low Power Mode and `.serious` thermal state impose a 20 fps floor. `.critical` thermal state and a non-live stream freeze each face on its last frame. Reduce Motion keeps each state's eye shapes and stops body motion, one-offs, blinks and glances. No face waits more than 250 ms between frames, so a new state shows within the 300 ms the roadmap allows. The inner live face uses the bot seed as its `.id`, so switching bots resets that face's state. The roster row keeps its existing identity.
- **Why:** SwiftUI's `TimelineView` provides display-synchronized updates, so a second display link adds a scheduler. Per-face schedules avoid drawing still faces between blinks. A first pass on a Mac, not yet the S504 result, is recorded in [16](16-open-questions.md).
- **Options rejected:** (a) a `CADisplayLink` clock that invalidates every registered face through Observation; (b) `TimelineView(.animation)` at a fixed tier, which redraws still faces 20 times a second.
- **Parity:** the web timers run in React effects with `Math.random`. Fixtures replay them through `web/scripts/faces/native/face-trace.ts`, using `mulberry32(fnv1a(botId))`. `FaceEngine` ports that driver. The driver ends a one-off when its time expires. The component ends it on an empty transform string. They differ only when a frame lands exactly on a hop's first instant.

### D-NAT-114: The status line's beat sequence is written once in TypeScript, and Swift ports it. (Codex, from N3 implementation)
- **Amends:** D-NAT-112, which asks for parity fixtures of the beat sequence before the web has one.
- **Detail:** `web/src/faces/engine/performance.ts` holds pure seeded `beats`, `turns` and `performanceAt` functions. They use `mulberry32(fnv1a(runId))`; turns use a separate seed. `BotroomFaces/Performance.swift` ports them. Native `BotActivity` has no run id, so the status line seeds from the chat id and run start time. `performance.json` pins one seed's beats, turns and frames, and the engine's `spin` every 50 ms. The native implementation starts beats after the 300 ms arrival hold and 700 ms turn. Beat weights are look 3, tilt 2, eyes 2, lean 1 and rock 1. It avoids repeating a beat except look. Lean rolls 20° toward the words and aims at (0.9, 0.5). Rock rolls −10°, +10°, then −10°. An eye change lasts for its beat. A turn's expression lasts 1 s after the turn. The state's own expression shows about 63% of the time for the fixture seed. Word changes before the arrival turn are covered by it. The web's status line does not call this module yet. The server does not emit `helping` today; native maps that future state to the working pose and keeps it in the performing set.
- **Why:** a fixture needs a reference, and a sequence written twice, once per language, would drift. The face engine already ports TypeScript to Swift this way (D-NAT-012).
- **Options rejected:** (a) a Swift-only sequencer with golden fixtures written from Swift, which proves nothing about the web; (b) waiting for the web's rung 2e, which would block the native performance.

### N3 verification corrections (2026-11-13)

The continuation applies D-NAT-012, D-NAT-030, D-NAT-061, D-NAT-074, D-NAT-112, D-NAT-114 and D-NAT-118. It makes no new product decision. D-NAT-126 through D-NAT-132 remain unused by this continuation.

The schedule predicts with an engine copy because Apple's `TimelineSchedule.entries(from:mode:)` returns future update dates. Enumeration must not consume a displayed engine's pose timers or random source. `RoomStore` owns completion confirmation and the done overlay. A reconnect resets arrival history. The v1 projection retains visible chat run metadata, so performance can use the real run id.

The existing sky blob with pill eyes remains the Welcome mark. Settings → Appearance adds the specified Reduce Motion switch. The app setting cannot override system Reduce Motion. One open-conversation owner announces state changes and requests the specified iPhone haptics. These choices follow the existing design.

Under D-NAT-074, Codex accepts the offscreen source comps as implementation evidence on BK's behalf. This accepts their face hierarchy and state shapes. It does not pass the on-device design gate. Haptics, VoiceOver journeys, installed latency and S504 still need real-device checks. The live web status line does not use the new performance module.

## Decisions from checking the iPhone transcript

### D-NAT-133: UIKit places the iPhone transcript after the long-message scrolling gate fails. (Codex, delegated by BK)

- Amends D-NAT-117 for the iPhone. The Mac keeps its tested SwiftUI stack.
- The iOS 26.1 simulator hung in SwiftUI layout while jumping through a tall message. Replacing bottom-ID commands with edge commands did not fix the complete journey.
- `IOSConversationTranscript` uses a list-layout `UICollectionView` and serialized diffable snapshots. `UIHostingConfiguration` hosts the existing message, outgoing, retry and status views.
- A saved row ID and point offset preserve the reading position through prepends and reopening. A bottom position resumes following replies. Restoration keeps a tall row visible while UIKit replaces its estimated height.
- Jump takes 240 ms, or runs immediately under Reduce Motion. Its completion resolves the current last row because a receipt or reset can shrink the snapshot during that animation.
- Reason: D-NAT-016 already names this fallback when native scrolling fails. Source tests now exercise UIKit on iOS, including the recorded failing transcript. The earlier AppKit tests cannot establish iPhone behavior.
- Device, TestFlight, design and reference-performance acceptance remain separate.


## Decisions from repairing the iPhone conversation

### D-NAT-134: The iPhone conversation uses neutral bubbles and a glass face pill. (BK, 2026-11-14)

- BK approved the rendered direction with “Approve this direction.” The comparison included light, dark, keyboard, AX3 and Reduce Transparency states.
- This amends the iPhone appearance in [03](03-design-concept.md), [05](05-the-conversation.md) and [09](09-the-iphone-app.md). The Mac keeps its existing appearance.
- Outgoing messages use `accent` with `foreground` text. Bot messages keep `card`. The live face carries the bot color.
- The face pill uses the title token and glass, with a solid `card` and border under Reduce Transparency. Apple's Back control and swipe remain. Only the navigation bar background hides.
- The composer centers its text beside Send. The Send circle is quieter while disabled and keeps a 44 pt touch target.
- Reason: BK rejected the shipped iPhone appearance as unfinished. The approved prototype gives the conversation a consistent header, text rhythm and composer.
- Approval accepts the visual direction. It does not waive device, TestFlight, accessibility or performance checks.

## Decisions from repairing scroll jumps

### D-NAT-135: Carry Textual 0.5.0 with the pinned upstream first-layout repair. (Codex, 2026-11-15)

- This amends D-NAT-116's remote dependency pin. `apple/Packages/Textual` contains its production source and MIT license, plus the production patch from upstream PR 90 at `e7e269ff3f5ae21eae1ee5cfab4931dc15c278b3`. Its README preserves the base revision and reproduction steps.
- Parsing, inline styling, text construction and nested block spacing resolve on the first measurement. The released renderer fills them after that measurement, changing message heights during lazy scrolling.
- BK's recorded Mac gesture and the native replay show the same 396.75 pt displacement beyond the wheel input. The patched replay passes. Six Markdown comparison images match the released renderer exactly.
- A separate local patch passes table spacing through the environment. The old preference pass changes the iPhone table height by 8 pt. The first-measurement check covers tables, code, headings, paragraphs, lists and quotes.
- Keep full Markdown and native selection. The inline-only fallback remains a fallback. Return to a released upstream package after it passes the same scrolling and rendering checks.

### D-NAT-136: Display older pages after the current scroll gesture settles. (Codex, 2026-11-15)

- Fetch older messages through the existing serialized reader. Hold a prepend while the iPhone drags or decelerates, or while the Mac scroll phase is active.
- When scrolling stops, publish the latest fetched page around the current visible message. Preserve its identity and point offset. Day dividers cannot anchor a prepend because their identity can disappear when the same day gains earlier messages.
- The iPhone retains its UIKit snapshot placement. The Mac retains SwiftUI and uses measured row geometry outside observation to express the saved position.
- The regression checks reject loss of all shared visible rows. Momentum after finger release is native scrolling, so it is recorded separately from idle movement.
- Device, TestFlight, design and hardware performance acceptance remain required.

### D-NAT-137: Every native feature includes a visual and interaction design check. (BK, 2026-11-15)

- Amends D-NAT-033 and D-NAT-074 by applying their design discipline to every feature within a rung.
- Use Grok Bot, ChatGPT's iPhone app and Apple's Messages as references. Consult OpenAI dots and Meta Muse when their relevant screens are available.
- Choose the reference and intended experience before implementation. Compare the running feature before release, including the states and interactions it changes.
- Keep the existing comp approval rule for new or central directions. This requirement adds no review-provider gate and waives no installed, accessibility or performance check.
- Reason: BK requires the app's look and feel to receive the same attention as its functionality.

### D-NAT-138: Share message actions, quoted replies and reactions with the web. (BK, 2026-11-15)

- Implements [D-759](../../blueprint/31-decision-log.md#d-759-message-actions-quoted-replies-and-emoji-reactions-work-across-web-iphone-and-mac-bk-2026-11-15). It replaces D-NAT-003's Reply/reaction exclusion and extends D-NAT-056.
- Copy, Listen, Reply and React form a compact action row beneath a message. The context menu retains the same actions and request details.
- Reply adds a cancelable source preview inside the composer. Sending keeps the quote separate from the person's typed words. The sent quote opens the original message.
- Reactions sync through the shared contract and never start a model turn. Stale choices require fresh intent. A failed mutation preserves its operation identity for recovery.
- Manual Listen uses the existing account voice, provider and budget path. N12 still owns dictation and full voice mode.
- Preserve neutral outgoing messages, native text selection, scroll continuity and platform controls. Icons and feedback follow the ChatGPT flows recorded in D-759.
- BK requested the density correction and said the revised toolbar feels “significatly better.” Device, TestFlight, accessibility and performance gates remain required.

### D-NAT-139: Reply images use the signed proxy and reserve their space before loading. (Codex, 2026-11-15)

- Clarifies the image route in [05](05-the-conversation.md). Remote reply images use the existing `media_image.read` operation and account cookie, following main D-271. Stored attachments and files keep `resource.read`.
- An unsigned image never loads from its original host automatically. Open original is an explicit browser action. The existing proxy controls access and redirects.
- The transcript supplies no image dimensions. Reserve a 4:3 frame, capped at 360 pt, and fit the decoded image inside it. Loading, success and failure keep that frame height.
- Decode a bounded thumbnail away from the main actor. Leaving an account prevents its pending image bytes from reaching a later account.
- Reason: the native reader must preserve the accepted scroll repair while loading remote content. Textual's default loader fetches the original URL without Botroom's signature or account cookie.
- This adds no server route, authority or generated contract. Quick Look stays in N6. Device, TestFlight, accessibility and performance gates remain required.

### D-NAT-140: Native conversations use the approved open reply layout and neutral chrome. (BK, 2026-11-16)

- BK accepted the rendered iPhone and Mac prototype with “Implement this direction.” This amends D-NAT-134 and the composition in [03](03-design-concept.md).
- Bot replies use an open reading area. Person messages use `accent` and `foreground` on both platforms. Faces retain the bot color. Keep the existing selectable Markdown renderer and measured scroll placement.
- Copy, Listen, Reply, React and More form a compact row with 44 pt targets. Reaction counts keep their fixed action lane. Quote cancellation keeps typed words.
- The composer uses a pill with a quiet disabled Send circle. iPhone uses system material, with a solid `card` under Reduce Transparency. Mac uses a matte `card`. Recovery and Stop retain their existing controls and guards.
- iPhone Home uses an inline system title and Account in the leading header control. Settings still opens as its existing sheet. Mac keeps the system sidebar, toolbar and Settings window.
- Roster labels use system text styles. Conversation content keeps Geist. Mac starts at 16 pt and retains per-window text zoom.
- The accepted prototype is isolated source `b4f671f8`. Its synthetic captures establish composition, not production behavior. See [the implementation brief](../conversation-design-20261116.md).
- Reason: BK rejected the published apps as unfinished. The layout must feel consistent across the roster, reading area, actions and composer. This approval waives no installed, device, accessibility or performance check.

### D-NAT-141: Native attention uses the face expression and status words without a surrounding ring. (BK, 2026-11-16)

- BK rejected the circles around waiting bots as unclear and mistaken-looking in the Mac roster.
- Remove the brass circle from the shared native face slot on iPhone and Mac. Keep the server-derived activity, face expression, status sentence and Needs you count.
- This corrects the native ring treatment attributed to D-124. It changes no attention priority, card state or approval behavior.
- Use the same treatment in the roster, conversation header, group member faces and menu bar panel. The face silhouette stays visible without an added circular border.

### D-NAT-142: Native text fields keep the system frame and focus treatment. (BK, 2026-11-16)

- BK rejected the doubled input outlines on the Mac sign-in screen and requested native inputs.
- Address, email and password use the system text-field style and system form type. Do not wrap a native field in another bordered box.
- Preserve the visible keyboard-focus indicator, field labels, AutoFill, secure password entry and submit behavior.
- Changing servers clears the typed password. Keep the email and the saved address, including its scheme and port. Disabled submit labels stay readable.
- Existing conversation composition stays under D-NAT-140. A decorative border is not a reason to replace a working system control.

### D-NAT-143: Reactions reach the full system emoji picker, and iPhone messages support swipe Reply. (BK, 2026-11-16)

- Extends D-NAT-138 after BK reported that the six fixed emoji offered no route to another choice.
- A plus button beside the shortcuts opens More emoji. The context menu offers the same route.
- iPhone keeps a compact popover at the message and uses the system emoji keyboard. Mac opens the system character palette from a separate reaction field.
- Choosing an emoji applies it, like the six shortcuts. Do not add a separate confirmation form. Preserve compound emoji and skin tones.
- The reaction field never reuses the conversation draft. Cancel keeps the draft and quote. Pending and uncertain reactions keep their existing receipt identity and explicit retry.
- A leading swipe on an eligible iPhone message offers Reply. Full swipe selects that message. The system handles vertical-scroll arbitration and return motion.
- Direct and group conversations share the action. Nonmessage rows offer no Reply swipe. Recheck the message identity when the action runs.
- Mac retains the pointer and context-menu actions. Keep accessible buttons alongside the iPhone gesture.

### D-NAT-144: Needs you opens its live list before all native cards are complete. (BK, 2026-11-16)

- BK reported that the visible Needs you row did nothing on both platforms. This replaces the N1–N3 read-only entry rule.
- Keep the row available at zero. Only actionable items add a count. Unread results can still appear in the list at zero.
- The native list uses the same account state snapshot as the roster. Opening or refreshing the list sends no receipt or decision.
- Until N4 supplies the native card and anchor journey, each item explicitly opens its existing Botroom web destination. Never imply that the card is already native.
- Connector fixes use the account's Tools destination. Never turn a connector-supplied URL into native navigation.
- N4 remains incomplete. Native cards, full anchor navigation and the remaining N4 acceptance checks stay open.

### D-NAT-145: Everyday settings belong in the native apps. (BK; implementation design delegated, 2026-11-16)

- BK reported: “there's very few settings or configuration i can do from the native apps”. The existing web-only scope does not meet that need.
- Model choices, voice preferences, notification controls and general preferences must have native controls. This amends the blanket web delegation in D-098 as applied to everyday settings.
- Use system forms, pickers, navigation and accessibility. Keep the conversation draft and quote when Settings opens and closes. Do not add custom outlines.
- Keep the existing server operations, account boundaries, revisions and recovery rules. An uncertain save triggers a read. It never triggers an automatic mutation replay.
- Deliver useful settings in separate TestFlight slices. The first slice adds read-aloud providers already set up, reading speed, Deepgram voice selection and a local Apple voice. It changes no provider setup or credential authority.
- Notifications retain their N5 registration and delivery acceptance. The remaining model and general settings are required work, not shipped features.
- The [everyday Settings brief](../everyday-settings-20261116.md) defines the current slice and acceptance.

### D-NAT-146: On iPhone, More emoji opens a short sheet above the keyboard. (Design gate, 2026-11-16)

- Amends the iPhone presentation in D-NAT-143. The six shortcuts stay in the compact popover at the message.
- Reason: the design-gate capture showed that once the system emoji keyboard opened, iOS moved the full picker popover to the top of the screen. It covered the back button, and its arrow pointed at no message.
- More emoji closes the shortcuts and opens a short sheet with the reaction field, Cancel and a drag indicator. The context-menu route uses the same sheet. The conversation header stays visible.
- Every other D-NAT-143 rule holds: choosing an emoji applies it, the field never reuses the draft, and Cancel keeps the draft and quote.

### D-NAT-147: The native roster takes D-774's order, pins and one dot from the server. (Native build, 2026-11-17)

- The apps keep the order of `state.read` exactly. They never sort, so the web and both apps show the same list.
- Each row shows one leading dot, the face, the name, a pin mark, the latest message time and one line. Only work in progress replaces the bot's last words. The relative activity time and the generic Done line are gone from the row.
- Pin to top and Unpin live in the row's native context menu: a long press on iPhone, a secondary click on the Mac. A server without D-774 offers no menu.
- A pin saves with the bot's `revision` and a new `operationId`. The row moves only after the save and a fresh roster read. A stale revision or a refusal reads again and shows the server's sentence with Try again. An unknown outcome is settled by that read, never by a replay.
- Offline, the cached pins stay, the menu item is disabled, and the menu says "Reconnect to save pins."
- `bot.roster.changed` queues the coalesced roster read. Only a live change moves rows, in 180 ms. First load, cached hydration, reconnect and reset apply the order at once. Reduce Motion never travels.
- Rows keep their bot IDs, so selection, drafts, reply targets and reading position stay with the bot when rows move.
- Open gap: SwiftUI gives no reliable signal that a row's context menu is open, so a live change can still move rows under an open menu. A pin chosen from the menu moves only after the menu closes.

### D-NAT-148: On the Mac, an open menu holds the roster order. (Native build, 2026-11-18)

- Narrows the open gap in D-NAT-147 for the Mac. AppKit posts `NSMenu.didBeginTrackingNotification` and `didEndTrackingNotification` for every menu it tracks, the row's context menu included.
- While a menu tracks, the rows and their Pinned and Recent sections stay where they were. Dots, previews and times still update. A bot that arrived meanwhile joins the end. A bot that left goes at once. The new order applies when the menu closes, as on the web.
- The menu bar's own menus hold the order too. This is harmless, because nothing on the roster is being pointed at then.
- iPhone has no public signal for an open context menu. There, a live change can still move rows under it.

## Decisions from building N5

### D-NAT-150: A lock-screen answer that does not settle at once reads the card again, and trusts only its state. (Claude, delegated by BK)
- **Amends:** [07](07-needs-you-and-notifications.md) step 5's "after one `operation.read`".
- **Detail:** the handler reads `approval.read` (`ApprovalViewEnvelope`), writes the `operationId` to `accounts/<partition>/answers.json`, and posts `approval.decide` with the card's fingerprint and `updated` as `expectedRevision`, and no `dwellMs`. A receipt with the settled status (`approved` for Run once, `denied` for Don't run) ends it. Any other result except a 401 (`pending`, `unknown`, `409`, a dropped connection) reads the card once more: the same decision settled means done; anything else posts "Couldn't answer. Open {bot}." A later try for the same card and answer reuses the stored `operationId`.
- **Why:** `operation.read`'s contract describes only `chat.submit`. The server checks `expectedRevision` before it replays a stored receipt, so posting the same decision again after it landed answers 409 (`server/application/decisions.ts`). The card's own status is the record either way.
- **Options rejected:** (a) re-posting the decision, which fails exactly when the first post worked; (b) widening `operation.read`'s contract for one caller.

### D-NAT-151: Debug Mac builds carry no push entitlement. (Claude, delegated by BK)
- **Detail:** iOS takes `aps-environment` from `$(APS_ENVIRONMENT)` in both configurations (development for Debug, production for Release). The Mac takes `com.apple.developer.aps-environment` = production only in Release, from `Botroom/Botroom-Release.entitlements`; Debug uses `Botroom.entitlements` without it. `BotroomAPNsEnvironment` in Info.plist is `sandbox` for Debug and `production` for Release, and is what `devices.register` sends.
- **Why:** the verification builds sign ad hoc (`CODE_SIGN_IDENTITY=-`), and Xcode refuses a Mac app with a push entitlement signed that way ("requires signing with a development certificate"). Push is checked on TestFlight builds, which are Release.
- **Revisit:** if Mac push needs checking from a development-signed Debug build.

### D-NAT-152: Until N8's bot profile, the per-bot mute is a list in Settings → Notifications. (Claude, delegated by BK)
- **Amends:** [07](07-needs-you-and-notifications.md)'s N5 mute on the roster row (trailing swipe on the iPhone, context menu on the Mac).
- **Detail:** Settings → Notifications shows this device's switch, **Send a test**, and a **Bots** section with one switch per bot, on by default, with the footer "Needs you still shows everything from a bot you mute." A switch moves at once and moves back with "Couldn't change notifications for {bot}. Try again." on failure (D-NAT-029). Turning the device switch off removes this device's row and keeps it off on later launches until it is turned on again.
- **Why:** several rungs were editing the roster row at once. A list in Settings ships the operation without touching that row; N8 adds the profile switch, and the row gestures can follow there.

### D-NAT-153: The Mac changes its stream's presence by reconnecting, and polls idle time every 15 s. (Claude, delegated by BK)
- **Detail:** `MacPresenceMonitor` watches app activation, key windows, screen lock (`com.apple.screenIsLocked`), sleep and display sleep, and polls `CGEventSource.secondsSinceLastEventType` every 15 s. `MacActivity.presence` gives no flag while a Botroom window is key, `nearby` while unlocked with input under 2 minutes ago, and `background` otherwise. A change closes the room's stream and opens one with the new `?presence=`; the read that follows every open repairs anything missed.
- **Why:** the server reads presence when the stream opens (`server/http/app.ts`, `presence.ts`), so a change needs a new connection. The 15 s poll bounds how late the iPhone takes over after the person leaves.

### D-NAT-154: The roster row mutes a bot from N5, and Settings keeps its list. (Claude, delegated by BK)
- **Amends:** D-NAT-152, which held the row gestures back while several rungs edited the roster row.
- **Detail:** **Mute notifications** and **Unmute notifications** are in the row's menu on both apps, and on the iPhone's trailing swipe. A muted row shows a small bell-slash mark and says "Notifications muted" to VoiceOver. The change shows at once, and a failure changes it back with an alert that offers **Try again**.
- **Why:** the roster work has landed, so the reason for holding the gestures back has gone. [07](07-needs-you-and-notifications.md) and [09](09-the-iphone-app.md) place the mute on the row from N5.

### D-NAT-155: The notification extension links one small module of its own. (Claude, delegated by BK)
- **Amends:** [01](01-architecture.md), which had the extension import `BotroomCore` for the app group paths.
- **Detail:** `BotroomFaceStills` holds the app group files and the step that turns a notification into a communication notification. It imports system frameworks only. The app writes the stills through it, and the extension reads them through it.
- **Why:** `BotroomCore` brings the generated API client, and a notification extension has a small memory limit.
- **Detail:** a simulated push (`simctl push`) never starts a service extension. The Debug check `--native-face-notification-check` runs the same code on a local notification, so a UI test can see the face. Real delivery through the extension needs a real device.

### D-NAT-156: A reply retry whose answer was lost is posted again under the same operation ID. (Claude, delegated by BK)
- **Amends:** D-NAT-029 for reply retries only. A sent message still recovers by reading its operation and never posts again.
- **Detail:** Check reads the transcript after the failed reply. If that settles nothing, the app posts the same operation ID with the failed run named (D-827). A replay or an accepted retry ends the wait, and a refusal returns the composer to normal.
- **Why:** the transcript cannot always settle a lost answer, and sending stayed blocked until the person went to the web.

### D-NAT-157: N4 answers cards in the apps under main D-1011 to D-1016. (Claude, delegated by BK)

- **Amends:** D-NAT-144 (a row opens the web) and D-NAT-019, D-NAT-057 and D-NAT-083 as they apply to a card the apps now answer.
- **Detail:** BK approved the N4 comps with five answers (D-1011). The apps answer a send, a command, a tool call and a worker approval, and hand the rest to the web (D-1012). One answerer, six outcomes and no automatic resend (D-1013). Cards sit in the transcript by time (D-1014). Undo, Edit and the change request follow the web's rules (D-1015). A row opens the conversation (D-1016).
- **Lock screen:** N5 is unchanged. The `approval` category offers Run once and Don't run only for a worker approval, and a send's notification carries `open` (D-1013).
- **Why:** [07](07-needs-you-and-notifications.md) drew Run once and Don't run on a send, which D-780 contradicts.
- **Amended by D-NAT-213.**

### D-NAT-158: The apps reach full feature parity with the web, web-only features included. (BK, 2026-12-01)

- BK: "yes, i want full feature parity including what is web only by decision today".
- **Replaces:** the web-only scope of D-098 as it applies to the apps, D-NAT-057 (no grant sheet or vault form), D-NAT-083 (a grant opens the web) and the hand-offs of D-NAT-019 and D-1012, each when its native screen ships. Until then the hand-off stays. The hand-off is removed in the change that ships the screen (D-862).
- **Keeps:** the server as the one owner of authority, revisions, receipts and refusals. A native grant has the same bot, account, sink, destination, data class and expiry as the web's, and there is no blanket allow (D-330). A secret goes from the form to the server and is never cached on the device. An unknown card kind still hands off. Nothing runs on the device for a bot (D-041, D-NAT-031).

### D-NAT-159: A chat's model opens from its chip, or from the header face pill until + arrives. (Claude, delegated by BK)

- **Amended by:** D-NAT-177. Conversation naming is removed, and with it the one setting that had no Undo.
- **Amends:** the read-only chip of [05](05-the-conversation.md). Keeps D-661: no chip on the bot's default and no picker in the Mac toolbar.
- **Detail:** the chip opens **Model for this chat** as a sheet. A conversation on the default opens it from a one-item menu on the face pill. The list is the one Settings → Models uses, with the web's groups, reasons, prices and sorts. A choice closes the list at once, and a refusal shows an alert with the server's reason. The chip follows once the server confirms.
- **Detail:** each change sends the revision the app read. An uncertain save reads the workspace back and never posts again. Undo shows under the changed row until the next change, for every setting with an undo route. The server has none for automatic naming.
- **Why:** the web keeps this item in +. The apps have no + before N6, and an item that only a changed chat can reach would never let a person make the first change.
- **Ends:** the pill's menu goes when N6 puts **Model for this chat…** in +. From N8 a tap on the pill opens the bot.
- **Options rejected:** (a) a toolbar button, against D-661; (b) the choice only in Settings, which is a list of chats the apps do not have.

### D-NAT-160: The apps answer questions, the timezone setting, schedule proposals and schedule changes. (Claude, delegated by BK)

- **Amends:** D-1012 and D-1014, under D-NAT-158. These four kinds no longer hand off. A card of one of these kinds that the app cannot describe in full (no fingerprint, another setting, an unknown schedule type, an unknown change) still hands off.
- **Answering:** the rules of D-1013, with the same answerer. A reply of 5xx, a dropped reply or an unreadable reply may have landed, so the app reads the workspace once and never posts again. **Check again** frees the buttons only after a successful read, for every card kind. When the server refuses and the card still waits, the card shows the server's words, as the web does. A question that moved on says "This question changed since you opened it. Read it again, then answer." and keeps the typed answer.
- **Settled lines:** a question, a timezone, a schedule and a schedule change leave the web's record line. Their server rows for settings and schedule proposals carry no time. The app places such a line at the moment it saw the card settle, and shows none for a card that settled before this visit.
- **Differs from the web's layout, not its words or rules:** suggested answers are the lettered list of [07](07-needs-you-and-notifications.md). "Question 1 of 2" is its own line above the title. The timezone opens a searchable list. Next runs take one line each in the schedule's own zone, a windowed interval shows its real times, and a schedule whose time has passed says why **Change it** is off.
- **Why:** BK wants full parity (D-NAT-158). A line with no time would sit under every later message.
- **Design:** delegated. The cards reuse the approved N4 card, buttons and states.

### D-NAT-161: The apps attach files from N6, and the transcript names the files of a person's message. (Claude, delegated by BK, 2026-12-01)

- **Detail:** the app chooses the upload's operation ID before the first byte and keeps it, with a local copy, in the draft. Retry and a relaunch post the same ID and the same bytes, so a lost upload reply leaves one file. A send records its files in the command ledger and recovers by reading its operation (D-NAT-029). An upload that expires within five minutes, or belongs to another desk, uploads again under a new ID before the send.
- **Transcript:** a person's transcript entry carries `data.attachments` (id, name, type, size, status), read from the server's input receipt. The apps show those files on the sent message on every device, and a file that is gone says "No longer available". The text that names the files for the model stays out of the transcript.
- **Remove:** a removed file leaves the composer at once and is deleted on the server. A file that a waiting message still needs is kept, so Send again and Check keep working.
- **Conversion:** HEIC becomes JPEG from every source. The photo picker, the camera and a pasted or promised picture convert any other image type to JPEG. A file the person chose keeps its type. A photo over 4 MiB or 16 megapixels is resized (D-806). A photo within the limits goes byte for byte.
- **A message with files needs words**, because `chat.submit` refuses empty text. Files never steer a working bot.
- **Model:** + holds **Model for this chat…** on both apps, and the header face pill's menu is removed, as D-NAT-159 says.
- **Mac:** + opens a menu with the file picker. Paste attaches files, and a picture that comes with no text. The composer takes drops. The Mac app gains read-only access to files the person selects.
- **Comps:** the menu, chips and sent files follow the blueprint's drawing and the web's chip. Captures on both platforms in light and dark were reviewed and approved as delegated (D-NAT-074).
- **Options rejected:** (a) keeping the sent files only in this device's ledger, which shows them on one device and loses them after seven days; (b) a second upload under a new ID after a lost reply.

### D-NAT-162: The apps run the web's message actions, and a lost answer is read back. (Claude, delegated by BK)

- **Extends:** D-NAT-138 and D-NAT-158. **Amends:** D-NAT-156, whose recovery now also covers Regenerate and Edit and resend.
- **Detail:** Regenerate, Regenerate with another model…, Edit and resend, Save as memory, Save to Library and Copy link to message use the web's words and availability. The message row, the context menu and the Mac's Message menu build their actions from one list. The row shows Regenerate on the latest reply and Edit on the person's latest message, and More holds the rest. The Message menu acts on the latest reply and on the person's latest message.
- **Detail:** Regenerate and Edit name the run they replace (`expectedRunId`), which the web does not send. Edit after a Regenerate or a Retry names the newest attempt at that message. When their answer is lost, the app reads the transcript at once. If that settles nothing, Check reads it again and repeats the same operation ID. The server replays an operation it has seen, so it runs once.
- **Detail:** when the answer of a save is lost, the app reads the Library or the notes. It reports the save when it finds this message's file, or a note with the same title and words. If the save is not there, Try again reads first and then sends. A Library save keeps its operation ID. The note operation has no operation ID, and the server refuses a second note from the same message.
- **Detail:** a reply that Regenerate replaced, and a message that Edit replaced, are dimmed with the web's line and **Show newer**. They have no actions. The apps also dim a message that was regenerated and then edited. The web leaves that message undimmed.
- **Detail:** Edit and Save as memory are sheets. The web edits in place and saves from a side sheet. **Open** after a save opens the bot's Memory or Library on the web until the apps have them.
- **Why:** the actions change what the bot does or keeps, so a repeat must not run twice, and the person must not be told that a save failed when it landed.
- **Options rejected:** (a) a second retry store for Regenerate and Edit, which would give the composer two send gates; (b) the web's inline edit form, because a transcript cell resizes under the keyboard on the iPhone.

### D-NAT-163: Search keeps the web's kinds, filters and words, and every landing goes through one path. (Claude, delegated by BK, 2026-12-01)

- **Amends:** the search sections of [08](08-the-mac-app.md) and [09](09-the-iphone-app.md), which grouped results by type and gave the iPhone Grok Bot's filter menu. Keeps D-NAT-035, D-NAT-066, D-NAT-086 and D-NAT-087.
- **Results:** up to 20, in the server's order, with the web's kind labels, filters, summary and empty states. **Group by** is the web's, with **Best match** as the default. A result names the bot first, then the kind.
- **Opening:** a message, a decision and a result open in the app when the conversation is the bot's current one. A decision on a card lands on the settled card. Work, artifacts, memory, constraints and memory changes open the web at the web's panel, with a ↗ on the row, until their screens ship (D-NAT-158). A kind the app does not know also opens the web.
- **Landing:** search, a Needs-you row and a push link give the conversation an anchor (a journal entry, a card, a received reply or the newest end). A result above the window reads `transcript.read` with `journal`, replaces the window and fills to the newest message. A card above the window loads earlier pages to its time. A card that is not the live one opens the live one. A landing wins over the "New messages" divider, pulses once, and is forgotten when the person leaves, so coming back keeps the reading place. An entry that is gone says so and opens the newest end.
- **Offline copy:** a window that a landing replaced is not written to the offline copy.
- **Mac list:** a row that is not laid out yet gets a fresh list, because the lazy list estimates its place wrongly and lands on another message.
- **Palette:** it is a layer over the main window, not a sheet, so a click outside closes it. Its field takes ↑, ↓, Return and Esc after the input method, so composing never opens a result. No read receipt is sent while it covers the conversation. It does not open over a sheet.
- **Left out:** asking a bot with @ (the quick panel is the Mac's place for it), former bot names (`state.read` does not carry them), and the palette actions with no native screen.
- **Search events:** one session for each opening, `opened` at the first searchable word and `result_opened` with the kind. No query text.
- **Options rejected:** (a) grouping by type before the server's order, which hides the best match; (b) a sheet for the palette, which a click outside does not close.

### D-NAT-164: The bot profile opens on Details alone, a changed setting keeps its Undo in the profile, and New bot reads a lost create back. (Claude, delegated by BK, 2026-12-01)

- **Amends:** the four tabs of D-NAT-065, which come as their own slices. Until a second tab ships there is no tab row, and no empty tab. Ends the hand-offs of [09](09-the-iphone-app.md) and [08](08-the-mac-app.md) for instructions and Delete, under D-NAT-158. **Manage in the web app** stays for memory, permissions, secrets and skills until their native screens ship.
- **Opening:** a tap on the face pill opens the profile on both apps. On the Mac it is the inspector, also on ⇧⌘I and the toolbar button, and the Mac remembers whether it is open.
- **Undo:** one bar at the bottom of the profile says what changed, with the web's words, and offers Undo until the next change or until the person dismisses it. This replaces the 6-second toast of [09](09-the-iphone-app.md), which a person who uses VoiceOver can miss. A change confirmed by reading back has no Undo, because the app never received its revision.
- **Revisions:** rename, release of an old name, instructions and the default model send the revision the editor opened with. A bot whose conversation is not open yet has no readable revision. The app then opens the conversation, reads again, and refuses when the value moved. The face and sharing have no revision, as on the web.
- **Lost replies:** every change is read back once and never posts again. A new bot counts as made when a bot with that name that the person owns was not in the list before. If the read also fails, Create stays off until **Check again** finds out. A lost clear is checked against the transcript. A press of Clear again keeps the same operation ID. The Notifications switch and the roster's mute now read back too, where they moved back without reading.
- **Clear conversation** is in the profile's Danger section, beside Delete. The web keeps it on the roster row's menu.
- **Leaving:** when a bot goes from the roster, by a delete here or on another device, the app leaves its conversation.
- **Mac:** the app gains read-write access to files the person selects, for **Download a copy first** (D-NAT-073).
- **Comps:** the profile, the face editor and New bot follow the drawings of [09](09-the-iphone-app.md) and [08](08-the-mac-app.md) and the web's words. Captures on both platforms in light and dark were reviewed and approved as delegated (D-NAT-074).
- **Options rejected:** (a) four tabs with three that say "later"; (b) no revision for a bot with no conversation, which lets an old editor overwrite a newer change; (c) a swipe on the roster row for Clear, which puts a destructive action under a gesture.

### D-NAT-165: The apps make, change and leave groups, with the web's words and rules. (Claude, delegated by BK, 2026-12-01)

- **Amends:** [03](03-design-concept.md), [05](05-the-conversation.md) and [09](09-the-iphone-app.md), which kept making and changing a group on the web, under D-NAT-158. D-180 to D-182 stand: the server owns members, limits, owners and refusals.
- **New group:** a sheet on both apps, from its own button. It lists people and bots, names a private bot that others can talk to, and makes the group with the first message. A bot that the person sees only through a group is not offered.
- **The group panel:** a sheet on the iPhone and the inspector on the Mac (⇧⌘I). The group's name in the header also opens it. It holds people, bots, Keep this group, Restore for a tidied group, and Leave group. Only the owner removes people. The last bot cannot be removed. Each removal and a leave asks first, in the web's words.
- **Rename:** not in the apps, because the web has no control for it.
- **A lost reply:** the app reads the groups again and shows what the server holds. It does not send the change again by itself. If that read fails, changes stay off until **Check again** works. A new group whose reply is lost is found by its members, name and keep choice among groups that were not there before. If the request never arrived, the form keeps its words, and the same form goes again under the same operation ID, which the server answers with one group. A group that landed without its first message opens with the words in its composer.
- **Revisions:** the group operations carry no expected revision. The app numbers its reads by when they start, so an older read that ends late does not replace a newer one. A change that the latest read already shows is not sent.
- **Retry in a group:** Retry and **Try another model**, without the model that failed. A lost reply is read back from the transcript. When that read fails, the next press reads first and keeps the operation ID.
- **What this bot saw:** in the message's ⋯ menu, for a reply that has a saved window.
- **Leaving:** the app returns to the roster. A group that went away for another reason says "This group isn’t available".
- **Comps:** delegated (D-NAT-033, D-NAT-074). The iPhone uses the system's grouped form, and the Mac draws the same sections as palette cards, because the system's form is grey on this background. Captures on both platforms in light and dark, and on the iPhone at a large text size, were reviewed as delegated.
- **Options rejected:** (a) New group inside a menu under +, against the one-job + of [09](09-the-iphone-app.md); (b) a full page for New group, as on the web, which would replace the open conversation on the Mac; (c) adding people to a group that exists, because the web has no control for it.
- **Amended by:** D-NAT-196 (group owners can add people to an existing group from `GroupPanel`, and destructive confirmations use `ConfirmSheet`).

### D-NAT-166: The apps answer skill drafts, shared notes, permission rules, preferences and sheet writes, and a plan stays on the web. (Claude, delegated by BK)

- **Amends:** D-1012 and D-NAT-057 (its skill draft), under D-NAT-158. These five kinds no longer hand off. A card of one of these kinds still hands off when the app cannot describe it in full, or when its payload offers, makes or remembers access.
- **Plans:** a task plan and a goal plan still hand off. Go ahead makes one capability for each line (D-712), and a goal also carries a spend limit and an end date (D-571, D-906). Plans wait for the grants slice.
- **Rules:** a rule card can save a standing Allow. It makes no capability, and the server decides which rules exist, as on the web.
- **Answering:** the rules of D-1013 and D-NAT-160. A skill approval sends only the fields that changed. A policy decision sends the card's fingerprint. A refusal that says the review is stale reads "This approval changed since you opened it". Any other refusal on a card that still waits shows the server's words.
- **Skill draft:** the card shows the text first, and **Edit** opens the fields in a sheet with **Cancel** and **Done** (D-NAT-162's reason: a transcript cell resizes under the keyboard). Only **Save skill** on the card sends anything. An edited card says "You edited this. It saves exactly as shown." The web shows the fields on the card. **Choose bots** and the audience line are the web's. A change to a skill shows the diff, and **Show the whole skill** opens the rest. The diff compares lines and marks each one as added, removed or unchanged. It compares up to 2,000 changed lines, and shows a longer change as the old text followed by the new one. An edit lives in memory until it is saved.
- **Long text:** a skill's instructions and its diff scroll above 288 pt, as on the web. A box on these cards that scrolls fades at its bottom edge, because a clean cut can hide the line that matters.
- **Limits:** name 80 characters, description 1,024 characters, instructions 81,920 bytes. The card says which limit holds **Save skill** back, in the server's words.
- **Settled lines:** a skill leaves the web's line. A note, a rule, a preference and a sheet leave a line only when denied, expired or ended (D-1014), and a sheet also when it was not made or may not have been made. **Open the sheet** opens Google Sheets.
- **Why:** BK wants full parity (D-NAT-158). A plan approved in the app would be the first native grant, which D-NAT-158 gives its own slice.
- **Design:** delegated. The cards reuse the approved N4 card, buttons and states.
- **Options rejected:** (a) showing a plan that has no lines in the app, because one kind would be answered in two places and a goal still lets a bot act and spend while nobody watches; (b) always-open skill fields, which fill the iPhone with a form before the person has read the skill.

### D-NAT-167: The apps hold About you and Usage & limits with the web's words, and a lost change is read back before another can be sent. (Claude, delegated by BK, 2026-12-01)

- **Amends:** D-098 for About you and Usage, under D-NAT-158.
- **Save:** an entry change sends the revision of the line the person opened, so an older edit never replaces a newer line. Limits and fixed costs have no revision on the server. When the answer is lost, the app reads the page again. If it finds the change, the form closes. If it cannot read, no change can be sent until **Check again** reads. This also holds when the app goes to the background during a save. A repeat of the same add keeps its action ID. A refused change is never reported as saved, even if the page looks the same.
- **Remove and Restore:** the web's Settings has Forget and no Remove. Remove (Undo) and Restore are on the "Remembered about you" line in a conversation. The apps have no such line yet, so Settings has Forget only, as on the web.
- **Differs from the web's layout, not its words or rules:** add, edit, set a limit and add a cost are sheets. Pin, Edit and Forget… are in the row's menu, as on the web's phone. The chart shows on the iPhone too, where the web shows only the list. **Show as table** shows the list on both apps, and an accessibility text size shows the list by itself. Choosing a day shows its numbers in the legend above the chart.
- **Chart:** Swift Charts with the web's colour for each source. VoiceOver reads one summary, steps through the days, and can open the audio graph. The Mac chart takes ←, →, Home, End and Esc.
- **Links:** a line's conversation, a bot's details, an expensive run and **What each bot remembers** open the web with a ↗, because Settings has no route to a conversation. **Open Models** stays in the app.
- **Export:** the system's save panel writes `about-you.md`. The Mac app's access to files the person selects changes from read-only to read and write.
- **Design:** delegated (D-NAT-074). The screens reuse the Models form. Captures on both apps in light, dark and the largest text were reviewed.
- **Options rejected:** (a) the share sheet for Export, which on the Mac has no step that saves a file; (b) the latest revision on a second save, which overwrites a change the person has not seen.

### D-NAT-168: Dictation keeps a recording that did not become words, and only Retry sends it again. (Claude, delegated by BK)

- **Amends:** [05](05-the-conversation.md) and [10](10-voice.md). Keeps D-458, D-252, D-NAT-034 and D-NAT-158.
- **Where the mic is:** beside Send, always, as on the web. The earlier drawing let Send replace it, so a person could not dictate after typed words or stop a recording over them.
- **Where words land:** after the text in the draft, as on the web, not at the caret.
- **Retry:** the transcription has no operation ID, so the app never posts a recording twice by itself. When the reply is lost, unreadable or a refusal that another try can fix, the strip gives the reason, says "Your recording is kept." and offers **Retry** and **Discard**. Until then the mic in that conversation is off, so a new recording cannot replace the kept one. A recording that is too short or too long is not kept. The kept recording is in memory only. Sign-out, Discard and quitting the app end it.
- **Leaving the screen:** when the app goes to the background, or a phone call takes the microphone, the recording ends and is kept for Retry. Nothing is uploaded until the person presses it. Back, another view and Cancel drop the recording and a late answer (D-252). Moving to another bot on the Mac does not end it.
- **Words:** the web's sentence names the provider that needs set-up and gives the reason. **Open Voice settings** and **Open Usage & limits** open the web, because the keys have no native screen. The strip names the provider's label without the part in brackets.
- **Gestures:** a press records at once. A release after 300 ms of recording transcribes, and an earlier release records hands-free. ⌘D follows the same rule on the Mac, and losing focus counts as a release.
- **Options rejected:** (a) sending a kept recording again when the connection returns, which can pay twice and lands words the person did not ask for; (b) writing it to disk for a relaunch, against "Audio is never kept"; (c) transcribing when the app goes to the background, because a pocketed phone did not ask for it.

### D-NAT-169: The apps answer plans, grants, access, narrowing, credentials and secret fills, and a card they cannot describe in full still hands off. (Claude, delegated by BK)

- **Amends:** D-1012 and D-NAT-166 (its plans), and replaces D-NAT-057 and D-NAT-083, under D-NAT-158. These kinds no longer hand off, and "Grant for longer on the web" is removed (D-862).
- **Same grant as the web:** the app sends the card's fingerprint, the expiry and the scope the person chose. It sends no bot, account, sink, destination or data class, so it cannot widen one. The server computes the grant again from its own offer. **This bot** is preselected, and **All my bots** is the web's account-wide choice (D-475).
- **Described in full:** the app checks each key of the offer, each plan line, each goal term and each access scope. A key, sink, method, origin or expiry it does not know, a wildcard host or recipient, a character outside printable ASCII in a destination, or a bot it cannot name makes the card hand off. The web ignores such keys. The sheet also shows the method, path, query, tool and size limits, and a plan line shows its methods and whether a query is allowed, because the web's sheet leaves these out.
- **Who may grant:** the owner of the bot that the server's card or job names, and only when that bot owns the conversation. A shell command also needs the person's own computer. The server checks the same again.
- **Moved cards:** the app refuses before it sends when the card on the device has another fingerprint, revision or content than the one the person opened, when its deadline passed, or when the answer is not one the card offers.
- **Read back:** a grant counts as made only when the server shows this one: granted, with a capability, and with the chosen expiry. A goal must show the chosen end and limit. After a refusal, a settled card says "This was already answered, so your answer wasn’t used." **Allow $5 more** is read back by the limit and is never sent again. A lost Undo is read back from the live grants.
- **Secrets:** [07](07-needs-you-and-notifications.md) has the rules. Each save has a new action ID, so a retyped value is never taken for an earlier one. A field the server marks as not secret, such as a user name, is a plain text field, as on the web.
- **Settled lines:** the web's lines. An access change and a narrowing also leave a line, because they last. **Manage** opens the web's Settings, which have no native screen.
- **Notifications:** unchanged. Only a worker's approval is answered from a notification (D-NAT-054).
- **Design:** delegated. The cards reuse the approved N4 card, buttons and states. The sheet has no pinned buttons, so the person passes every row before **Grant**. The credential fields sit under the storage line, next to the buttons, because the iPhone keeps the end of the card in view when the keyboard opens. **Stop** and **Allow $5 more** are buttons under their line, because a link that wraps is a small target.
- **Options rejected:** (a) to drop a malformed offer and keep the card, as the web does, which hides that the server offered more than the app can show; (b) a sheet to type a secret, which adds a second place where it lives; (c) one action ID for a credential card, which would report an older value as the one just typed.

### D-NAT-170: Memory and Library are profile tabs, and the app opens a page or a card without the session cookie in the web view. (Claude, delegated by BK, 2026-12-01)

- **Amends:** D-NAT-065, which kept Memory on the web, under D-NAT-158. The profile has three tabs: Details, Memory and Library, in the web's order. Work, Requests, Computer and Trust have no tab until they ship. **Open** after a save (D-NAT-162) opens the tab. The page and card rows of the transcript open in the app. Ends the sentence of [05](05-the-conversation.md) that a page is never rendered in the app, which disagreed with D-NAT-020. D-582 stands: no byte a bot wrote loads from the app's origin with the session.
- **Scope:** the web's two tabs, with its words and rules. The web's Memory tab has no dream part, so the apps have none there. While the person searches, the apps hide what the bot reads now, because on an iPhone it pushes the results off the screen. The web has no rename for a file. A file's **Open in chat** shows only for the bot's own conversation, because the apps cannot open the others.
- **Pages:** the app reads `/api/pages/open` with its session and does not follow the redirect. It loads the one-use grant of D-583 in a non-persistent `WKWebView`. The page host sets its own cookie there, and the session cookie never enters the web view. The view stays on that host, its frames stay under `/_c/`, and a request for a new sign-in asks the app for a new grant. With no page host (D-582's path form), the app reads the page's shell natively and loads only the sealed file under `/p/<id>/_c/`, and refuses it without the sandbox policy. That form has no page bar.
- **Cards:** the app reads the card natively and loads its bytes with the server's policy header at an address that does not exist. It refuses a card whose policy has no sandbox or opens a connection. A card with scripts off also has JavaScript off. A card's follow-up button does nothing, because filling the composer needs a bridge (D-NAT-020).
- **Files:** Quick Look, from Botroom's server (D-NAT-089). An HTML or SVG file opens in the same sealed view with scripts off, because Quick Look can load what the file names. The opened copy is removed when it closes and when the session ends. **Download** saves a copy where the person chooses. 08's **Save…** is the web's **Download**.
- **Links:** a link in a card or in a page with no bar shows its full address and asks first, in the words of the page's own bar.
- **Lost replies:** a note, a forget, a share, a restore, a removal and a page change are read back once and not sent again by themselves. A new note is found by its words among notes that were not there before, an edit by its revision, a forget by the note that is gone, a share by its waiting review, and a restore by the export. A share keeps its request ID. Deleting what a request made is confirmed by reading only when the request made one item. A rebuild has nothing to read back, so the app says it could not confirm it. After a read that fails, the next press reads first.
- **Confirming:** Forget, Remove, Delete and Delete page… are sheets, because the reason for a refusal and **Try again** must stay on screen.
- **Comps:** delegated (D-NAT-033, D-NAT-074). The tabs use the profile's rows and the web's groups. Captures on both platforms in light and dark, and on the iPhone at the largest text size, were reviewed as delegated.
- **Options rejected:** (a) the session cookie in the web view, for the web's own card address: that is the cookie a hostile card would want, and the server refuses a top-level load; (b) the page's files alone on every install, which drops the page's versions, source, download and scripts switch; (c) inline cards in the transcript, which stay N6's work.

### D-NAT-171: The Mac's panel is a plain column, not the system's inspector. (Claude, delegated by BK, 2026-12-01)

- **Amends:** the inspector of D-NAT-065, D-NAT-164 and D-NAT-165. What the panel holds, ⇧⌘I, the toolbar button and the remembered state are unchanged.
- **Width:** 340 pt, fixed. The inspector could be dragged from 300 to 420 pt. No released build had it.
- **Why:** with `.inspector` open in a conversation, a Mac window crashes with "The window has been marked as needing another Update Constraints in Window pass". On 2026-12-01 `ConversationViewportTests` with the panel open crashed in 3 of 3 runs with the inspector and passed in 3 of 3 with the column. A test run that crashes leaves the panel open in the preferences that all test runs share, as the control runs showed. The suites' crashes of that morning fit this, but nobody read those preferences at the time. Each test window now has its own preferences.
- **Resize:** a narrower window made the rows taller, so the list took itself to be far from its end and stopped following it. In a 900 pt window with the panel open the conversation was blank. A change of width now keeps the end while the list follows it.
- **Row places:** during a relayout the list makes copies of a row that never appear, and a leaving copy can report after the live one. `TranscriptRowFrames` keeps one place for each copy, and only copies that have appeared count. Before this, leaving a conversation after a search landing could save the wrong reading place.
- **Options rejected:** (a) an inspector whose size is set at once, after which a suite run still crashed; (b) an `NSSplitView` of our own, which brings back the same AppKit layout.

### D-NAT-172: The apps hold Safety, Keys and passwords and the Trust tab, and save an exact command rule from its card. (Claude, delegated by BK, 2026-12-01)

- **Amends:** D-098 for Safety and secrets, and D-NAT-065's tabs, under D-NAT-158. The profile gains the Trust tab. Ends the hand-off of Permissions and Secrets in Details, the **Secrets** link of a credential card, **Manage** on its line, and “Always allow this exact command” on the web only. **Skills** and a computer's access level still open the web. Job search's key stays in its own settings.
- **Scope:** the web's Safety, its words and its owner rules. The approval numbers are under Advanced in Nerd view on the web. The apps have no Advanced, so they are at the end of Safety in Nerd view. The audit is a page of its own, because a list of 100 rows inside a form hides what follows it.
- **Every bound:** a grant's row shows all the limits the server set. The web leaves out the size, the tool, the query, the address and the task. A limit the app does not know, or a row it cannot read, keeps **Revoke** and adds a link to the web.
- **Allow a destination:** the form is the web's, with the methods shown. It takes one exact host or one exact address and refuses a wildcard before it sends. Only a public read can have no end. The app sends what the form shows and nothing else.
- **A grant that was there already:** the server answers with an older grant that covers the same crossing and does not change it. The app says so and reports nothing as made.
- **Rules:** each change sends the revision of the page the person opened. A rule with a field, an action or a decision the form cannot show has no **Edit**, because saving it would drop a limit. The form refuses `*` and `?`.
- **Always allow this exact command:** the card shows the control when the web does. A press opens a sheet that names the bot, the exact command, every computer with Full access, and that it lasts until removed. The web sends at once. The app sends the fingerprint and the choice, and never a rule. When the server's rule is not this bot's exact command, the whole card hands off (D-NAT-169). The line has no Undo, as on the web; it has **Manage in Settings → Safety**.
- **Secrets:** D-NAT-169's rules for the value. The API has no revision for a secret, so the app reads the vault again before it sends an edit or a new value, and refuses when the secret moved. A lost add counts when a secret with that name and label is there that was not there before. A lost replacement counts when the vault records a newer one. A bot that the account no longer owns stays in the list so that it can be switched off.
- **Lost replies:** as D-NAT-167. After a read that fails, every change is off until a read works, and the next press of a confirmation reads first. A refused change is never reported as made, even when the page looks the same.
- **Opening:** Settings has **Safety** and **Keys and passwords**. A link to either opens it as a sheet, by the one way of D-NAT-174. A link that must open the web, such as a limit the app cannot show, says so and leaves the app.
- **Known refusal:** the server refuses to add or revoke an “All my bots” grant from Settings, on the web and in the apps. The app shows the server's words.
- **Design:** delegated (D-NAT-033, D-NAT-074). Settings pages reuse the About you form, the profile rows and the grant sheet. Captures on both apps in light and dark, and on the iPhone at the largest text size, were reviewed as delegated.
- **Options rejected:** (a) to send the exact-command rule at once, as the web does, with two of its four limits not on the card; (b) a confirmation for **Revoke**, which the web does not have and which slows a reduction; (c) the Settings window from a card on the Mac, a second way to open one page.
- **Amended by:** D-NAT-178 (Skills and Advanced moved in-app), D-NAT-196 (revoking a capability grant confirms in `ConfirmSheet`), and main D-1136 (revoking an “All my bots” grant now succeeds; adding one from Settings remains refused).

### D-NAT-173: Work, Requests and Computer are profile tabs, the composer runs a job and schedules a task, and the live screen stays on the web. (Claude, delegated by BK, 2026-12-01)

- **Amends:** D-NAT-065, D-NAT-089 and the read-only computer of [08](08-the-mac-app.md) and [09](09-the-iphone-app.md), under D-NAT-158. D-041 and D-NAT-031 stand: nothing runs on the device for a bot. The profile has six tabs in the web's order: Details, Memory, Work, Requests, Library and Computer. The tab row wraps to a second line, as on the web. The iPhone's computer button and the Mac's computer window are not built, because the tab holds what the web's tab holds.
- **Schedules:** the web keeps them on Details, so the apps do too, with the watches also on Work. A row has Run now, the switch, and the editor with its next runs. **Schedule a task…** is on Details and in the composer.
- **The still:** the app shows the last picture that the server holds. It reads a picture when the server names a new version, at most one each second, and only while the tab shows. Opening the tab posts nothing while the bot or nobody has the computer.
- **Control:** where the web shows the live screen, the app shows a screenshot. This is the web's own control on a host without a live view. A person who has control can click, type, press keys, run a command, release or hand back. The app takes one screenshot when control starts, as the web does. **Take over** shows when the web offers it: on a host that serves the live view, to the bot's owner.
- **The live screen:** it stays on the web, behind **Open the live screen on the web**. Its client and its bytes come from the bot's computer and need the session cookie in a web view, which D-NAT-170 refuses.
- **Live screen replaced by:** D-NAT-188, which opens it in the apps without the cookie in the web view.
- **Owner rules:** Computer details and Recent actions are the owner's. Only the person whose schedule it is can edit it, run it or change a watch. The owner can also delete it.
- **What is sent:** an edit, a watch's permissions, Delete and Remove send the revision that the person opened. The web's Remove on a watch sends none. A release attests a clean starting point only when the person ticks the box.
- **Lost replies:** a pause, an edit, a delete, a new schedule, a job, a cancel, a start, a take over, a hand back, a release and a mark on a question are read back once and not sent again by themselves. A new schedule or job counts as made only when it has the same content and was not there before. **Run now**, **Start a computer** and **Check clearing** keep their operation ID, so another press asks about the same request. A click, typed text, keys and a command have no ID and nothing to read back. The app says that it could not confirm them and does not send them again. A clean session start also has nothing to read back.
- **Requests:** the waiting rows are the app's Needs you rows for this bot, with its open questions. A row opens its card or message. A group's ask and the reason of a failed run are not in the app's Needs you, so they are not here.
- **Differs from the web's layout, not its words or rules:** a watch's permissions are in a sheet, and Add a computer and Settings → Computers open the web with a ↗. Backup models and limits open in the app (D-NAT-174).
- **Comps:** delegated (D-NAT-033, D-NAT-074). The tabs use the profile's rows. Captures on both platforms in light and dark, and on the iPhone at the largest text size, were reviewed as delegated.
- **Options rejected:** (a) the live viewer in a web view with the session cookie; (b) a native decoder for the viewer's stream, because the viewer's client and server come from one pin on the host (D-852); (c) a second read-only computer screen beside the tab; (d) a screenshot on a timer, which keeps a rented computer awake.

### D-NAT-174: The apps set up providers, model lists, voice, web search, Home Assistant and job search, and a key is in one field and one request. (Claude, delegated by BK, 2026-12-01)

- **Amends:** D-NAT-159 (the model lists and provider set-up were web-only), D-NAT-167 and D-NAT-168 (their links to Settings), and the Voice screen of D-NAT-145, under D-NAT-158.
- **Scope:** the web's Models, Voice, Web search, Home Assistant, Job search and Tools sections, with their words, owner rules, revisions and availability. App connections, Skills and Set up on a computer open the web with a ↗. **Read replies aloud automatically** is not shown, because the apps do not read automatically yet, and a switch that does nothing here would be wrong. Chrome's dictation sentence is left out.
- **Layout:** the web's one long Models section is a list of rows that open a screen each, as the system's Settings does. A provider's row shows its state and its sentence. A picker's row shows how many models are on. The Models page starts with the providers, then the pickers, then the default models, as on the web.
- **Voice:** it is in Tools, as on the web, so "Open Settings → Tools → Voice." is true in the apps. **Make default** and **Use as fallback** on a provider replace the pickers, because two ways to make one choice is a defect (D-862). A provider's own voice is one of its settings.
- **Keys:** the rules of [07](07-needs-you-and-notifications.md) (D-NAT-169). The value is in a `SecretEntry` while its screen is open, and it is cleared before the request leaves. **Test connection** sends it and keeps it in the field, as on the web, because a person cannot type a long key twice. Leaving the screen or the app clears it. The app holds only the last four characters, to read a lost answer back.
- **Lost answers:** one read after a lost answer decides. A key counts as saved when the server shows its last four characters and a newer time. Voice, web search and Home Assistant have no time, so a replacement with the same last four characters stays unconfirmed. A new provider is found by its name among providers that were not there before. A change that the read does not show says "Couldn’t confirm your change." and **Check again** settles it, also when the app went to the background during the save.
- **ChatGPT sign-in:** `ASWebAuthenticationSession`, with the person's browser session as on the web. OpenAI's callback is `http://127.0.0.1:1455`, which the session cannot match (`Callback.customScheme("http")` does not match it). On the iPhone the app listens on that loopback port only while the session is open. It takes one GET of `/auth/callback` whose `state` is the one in the link, closes the session, and sends the address to the server's `respond` route, which is where the web's pasted address goes. The server keeps the PKCE verifier. The code is never stored. The Mac app does not listen, because that needs the network-server entitlement. There the browser shows the address, and the person pastes it, as on the web.
- **Links:** a link to a Settings section that the app has opens it as a sheet over the current screen. Any other section still opens the web. The card links **Job search** and **Manage** follow the same rule.
- **Voice test:** the same two routes as the web, with the provider named. A clip is at most 8 seconds, is in memory only, and is dropped when the screen closes. A test is sent once and is never repeated by itself.
- **Design:** delegated (D-NAT-074). The screens reuse the Models and Usage forms. Captures on both apps in light and dark, and on the iPhone at the largest text, were reviewed.
- **Options rejected:** (a) a paste step only, which the iPhone's session cannot serve, because it has no address bar to copy from; (b) a web view in the app, which OpenAI can refuse and which would see the password; (c) the network-server entitlement on the Mac for one sign-in.

### D-NAT-175: The apps have the conversation's records, files, card actions, asking with @, links and read-aloud rules of the web. (Claude, delegated by BK, 2026-12-01)

- **Amends:** D-NAT-145, D-NAT-162, D-NAT-163, D-NAT-165, D-NAT-167 and D-NAT-170, whose "left out" items this builds, under D-NAT-158.
- **Records:** the transcript has a line for a fact the bot saved about you and a line for a preference the bot changed, in the web's words and at their time. Both come from the one workspace read that the cards use. A line is undone with its own revision. A lost reply is read back. If that read fails, the line offers **Check** and sends nothing. A change that a newer change replaced keeps a disabled Undo.
- **Where a preference line belongs:** the web shows it when the change happened during one of this conversation's tool calls. `view=default` held no such calls, so it now keeps a mark for them: the id, the name and the time, with no arguments and no result. A server without this shows those lines only in Nerd view.
- **Timezone:** the store reads `workspace.read` in place of `state.read`, because the change history is there. A workspace change is undone in the name of the first bot, as the web does with no bot open.
- **Files:** **Files & retention…** in + lists this conversation's private files with Download and Delete, and the web's text on how they are kept. A deleted file is marked on its message at once.
- **Card:** the card's row has the web's menu. **View source**, **Copy HTML** and **Save to Library** read the card's call from the transcript when they are pressed, so the window and the offline copy do not hold 200 KB for each card. A page made from a card is under it, and a published page's row says when the page is deleted or expired. A lost Save to Library is read back by conversation, owner and content, because the server names no message for a saved reply.
- **Asking with @:** an ask is a send of that bot's composer, with its ledger and its recovery, and it leaves the draft alone. The app opens the conversation at once. When the send fails, the words and **Send again** or **Check** are there. The web keeps them in the palette.
- **Search:** former names match, as "Formerly …". A Memory, constraint, proposal, Work or Library result opens its tab. The iPhone's Search has the palette's actions. An action for a Settings section opens the sheet of D-NAT-174, which now has About you too. **Open Settings → Account** and **General** open Settings, because the apps have no such pages. The actions for sections with no native screen are left out.
- **Find in a bot:** the message menu has it, as [09](09-the-iphone-app.md) says. The web has the filter and no menu item.
- **Groups:** dictation, the @ menu, the web's waiting card with **Review**, its status words, and the read mark that clears the unread dot. **Review** opens the waiting card in a sheet, because the apps do not open a bot's thread inside a group. The web has no group attachments, no automatic reading in a group, and no group messages in search, so the apps have none.
- **Links:** an address of this server that the app can show opens in the app when it is pressed inside the app. An address of another conversation keeps the browser, and so does one inside a card or a page. Outside the app the system opens the browser: an associated domain needs a file that Apple's CDN can read (D-108).
- **Reading aloud:** one player for the app, so reading continues in another conversation and on Home. The bar has the web's words, speed and stop. The message's own button stops it. Text goes sentence by sentence, with a short first piece, and the next piece is fetched during the current one. **Read replies aloud automatically** is in Settings → Tools → Voice. A new reply is read only in the bot's conversation on screen, never one that was there when it opened. Leaving the app for the background stops it on the iPhone. Losing focus does not stop it on the Mac.
- **The group's end on the Mac:** `GroupWidthTests` in the real home window lost the newest message once, in a full parallel run on a loaded Mac, after a new message. The group now uses the conversation's rule (D-NAT-171): a change of width, and a new message, hold the end while the list follows it.
- **Comps:** delegated (D-NAT-033, D-NAT-074). The captures on both platforms in light and dark, and on the iPhone at the largest text size, were reviewed as delegated.
- **Options rejected:** (a) a second transcript read in `view=all` to find the preference calls, which every open conversation would pay for; (b) the card's HTML in each transcript row; (c) `botroom://` links, which nothing copies.

### D-NAT-176: The apps read Needs you and the account context from `/api/v1/attention`, and a test reads every screen from the server's own code. (Claude, delegated by BK, 2026-12-01)

- **What was wrong:** the apps read the Needs you list and the account context from `/api/v1/state`. The server sends only `attention: {count}` there. Needs you showed "Could not load Needs you", and Mark all read, Listen, dictation and changes to Library files and pages had no account context. BK found it on build `202612011515`. The Python fixtures sent the missing fields, so no test failed.
- **Now:** each roster read also reads `/api/v1/attention`. When that read fails, the roster still loads and the last list and context stay. Needs you says it could not load only after a read failed, and shows progress before that.
- **Fixtures:** `/api/v1/state` in every fixture carries the count only. `RealServerTests` reads every screen from the server's code.
- **Not changed:** a group's ask is still not in the apps' Needs you, although the count includes it.
- **Options rejected:** to add the list to `/api/v1/state`, because the server already has a route for it and every state read would then carry it.

### D-NAT-177: The apps do not name conversations. (BK, 2026-12-01)

- **Amends:** D-NAT-159. Follows D-1135.
- **Rule:** the Models screen has no Naming conversations row and no "Name conversations automatically" switch. Dreaming's first choice is **Automatic**. A Needs you row shows the bot, the need and, for a group or a hand-off between bots, that label. A Library line adds the same label and nothing for the bot's own conversation. An About you line names the bot only.
- **Rule (release order):** an app with this change goes to TestFlight and onto BK's phone and Mac before the server change is live. Build 202612011515 decodes `backgroundModels.naming` as required (`ModelsSnapshot.swift` at `64fdc7253`). Without it, its Models screen loses the Dreaming and Preparing requests rows, until the app updates. Nothing else in that build reads a naming field as required. An app with this change works with the older server too: it reads Dreaming's model as the chosen one.
- **Options rejected:** a `naming` field the server keeps for one build, which D-862 does not allow without a condition that ends it.

### D-NAT-178: The apps have Skills, App connections, Services, Computers, Doctor, tokens and Advanced, and a computer's pairing code stays in memory. (Claude, delegated by BK, 2026-12-02)

- **Amends:** D-NAT-173 and D-NAT-174 (their links to App connections, Skills and Settings → Computers), D-NAT-163 (the palette's Doctor action), under D-NAT-158. The web links that these screens replace are removed (D-862).
- **Scope:** the web's Skills, App connections, Services & technology, Connection, Computers, Doctor and Advanced, with their words, owner rules, revisions and availability. The web has no rename for a computer and no change of its bots after pairing, so the apps have none. **Install on your phone** is not in the apps, because it installs the web app. A passkey cannot sign in again for a token (N9).
- **Places:** Skills and App connections are in Tools, and Computers and Doctor are rows of Settings. Services & technology is in About. Advanced is there when Nerd view is on, as on the web. Connection is in Account. Doctor shows only to the workspace owner, with the web's count. What a device has already seen in Doctor is kept on the device, as on the web.
- **Layout:** a built-in skill's switch is on its page, so a row is one target. Choosing Google services is a sheet. The activity log is a page. A revoked computer stays at the end, as on the web.
- **Connecting an app:** `ASWebAuthenticationSession` opens the server's link, only when it is `https`, has a host and carries no user name or password. Nothing listens on the device. When the session closes, or the app comes back while a sign-in waits, the app sends the web's **check**. An account with a state or an access the app does not know opens the web.
- **Pairing a computer:** the app sends what the web sends, once for each code. It shows the command only when the code and the server's address are plain and the server answered with the access the person chose. If not, it opens the web. The code is in memory while the screen is open and is dropped when the person leaves it. It stays while the app is in the background, because the person pastes it elsewhere. An access level the app does not know is not shown as Off. It opens the web.
- **Full access** shows the web's whole warning before it is sent. An access that changed since the person opened the menu is not sent.
- **Skills:** one action ID for each change, so a repeated press asks about the same change. An edit sends the revision that was opened. If the skill changed elsewhere, the typed text stays and **Reload** drops it, as on the web. A folder is copied without hidden files and links, zipped by the system, and the copy is removed. Text from a file is never run.
- **Tokens:** the list, **Revoke** and **New token**. A sign-in older than five minutes asks for the password. The app uses that new session for the one request and then signs it out, so the app's own session does not change. A `401` on the new session never signs the app out. The token's value is in memory while its sheet is open and is hidden on the iPhone while the app is not in front. A token whose reply is lost is found by its name among tokens that were not there before. The app says that its value did not arrive. It does not make a second one. When the app leaves the front while a token is made, the reply counts as lost: **Check again** reads the list before another token can be made.
- **Doctor:** **Run now** can take minutes, because the server also checks each connection. It does not hold the rest of the page. A lost reply is read back from the last nightly checkup's time.
- **Lost replies:** each other change is read back once and is not sent again by itself, as in D-NAT-174.
- **Found by the real server:** the workspace sends a computer's `revoked` as `0` or `1`. The Tools screen of D-NAT-174 read it as a boolean and dropped every computer, so **On your computers** was empty. Both screens now read both forms.
- **Tests:** `RealServerTests` reads each screen and `RealServerChangesTests` makes each change on `web/e2e/fixture-server.mjs`. `NativeSkillsComputersTests` runs on the same server, so these screens have no hand-written fixture. `FIXTURE_TOKENS=1` gives that server tokens and a password sign-in.
- **Comps:** delegated (D-NAT-033, D-NAT-074). The screens reuse the forms of D-NAT-174. Captures on both apps in light and dark, and on the iPhone at the largest text size, were reviewed.
- **Options rejected:** (a) to replace the app's session with the new sign-in, which rebuilds the room for one request; (b) a hand-written zip file, when the system makes one; (c) a check on a timer while a sign-in waits, which calls the connection service while nobody looks.

### D-NAT-179: The apps have no Needs you screen: rows say what waits, and opening one lands on it. (BK, 2026-12-01)

- **Amends:** D-NAT-163, D-NAT-173 and D-NAT-176. Follows D-1137, with BK's words there.
- **Rule, rows:** a bot's and a group's row show the server's waiting words in place of the preview, with the same dots as the web. They replace the words from `activity.label` that the first native fix of D-1113 used, so a row has one source of words. A group's dot is in front of its faces. The accessible name says the words once.
- **Rule, landing:** opening a bot goes to its oldest open card or question, else to the first unread reply, also when a reading place was saved. A conversation that is open does not move. A group opens at the message that asks the person. A row, the palette, a shortcut and a notification all set the landing before the conversation opens, because the iPhone's conversation opens before a view can see the change. On the Mac a group holds its landing for half a second: on a first open the scroll came before the rows existed, and the group stayed at its newest end.
- **Rule, other threads:** a card in a hand-off opens in a sheet over the bot's conversation, from the row, from the Requests tab and from a notification. A failed hand-off opens the same sheet with its reason.
- **What was wrong:** the apps took the oldest chat of a bot as its conversation. A group thread or a hand-off that was older than the bot's own conversation would open in its place. The server now names the kind of each chat, and the apps take the bot's own.
- **What was wrong:** a notification of a bot's `@person` opened Home, because the app knew no group links, and the app took it down at once, because no bot of the roster waited. It now opens the group at the message, and stays until it is answered. A notification of a card in a group opens the group with the card.
- **Rule, failures:** the apps mark a failed run and a computer task seen when their conversation is in front of the person. They sent nothing before.
- **Rule, menu bar:** the panel lists the bots that work. The number and the face beside the clock stay. The face follows the row that leads, bot or group: an approval, then a question, then a failure. Its name says that row's place and what waits: "needs you" for an ask, "couldn’t finish" for a failure. A failure alone never says "needs you".
- **Rule, summary and Mark all as read:** the summary was the first row of the list, with ✕, until D-NAT-186 removed it. **Mark all as read** is in the title's menu on the iPhone, in the list's `⋯` menu and a row's menu on the Mac, and in Search.
- **Stop notice:** while the conversation's read has a `stopNotice`, and the bot does not work, it is the last row, with the bot's face, as D-1114 does on the web.
- **Links:** `/needs-you` is no place in the apps. A link to it opens the browser.
- **Contract:** `RealServerTests` checks the kinds of the chats, each row's words and thread, each group's row, the summary (until D-NAT-186), and that the count is the sum of the rows, on the server's own code.
- **Comps:** delegated (D-NAT-033, D-NAT-074). The captures on both platforms in light and dark, and on the iPhone at the largest text size, were reviewed as delegated.
- **Options rejected:** (a) to compute the rows in the apps from `/api/v1/attention`, which is how the list missed groups; (b) to open a hand-off's whole conversation, which the apps have no screen for.

### D-NAT-180: The notification delegate finishes its work on the main thread, with completion handlers. (Claude, delegated by BK, 2026-12-02)

- **What was wrong:** BK tapped a notification on the iPhone, and the app quit. The delegate's `didReceive` and `willPresent` were `async` and `nonisolated`. UIKit then called its own completion away from the main thread. That failed a main-thread check in UIKit (`_performBlockAfterCATransactionCommitSynchronizes:`), and the app stopped with `SIGABRT`. The crash report from 2026-12-02 shows it.
- **Now:** the delegate uses the completion-handler forms. It reads the notification, then calls the completion handler from a main-actor task, after the bot opens. The Mac app uses the same coordinator.
- **Check:** `apple/scripts/check-notification-tap.sh` turns notifications on, leaves the app, sends a push with `simctl push` and taps the banner. Botroom must open the bot and stay open.

### D-NAT-181: The apps sign in with a passkey through the web's own page, list the signed-in devices, and take a passkey for a new token. (Claude, delegated by BK, 2026-12-02)

- **Amends:** D-NAT-178 (a passkey can now confirm a new token), D-NAT-045 and [11](11-server-changes.md) sections 8 and 9 (the names and the stored fields below), under D-NAT-158. Builds N9 and spike S510's design.
- **Why the web sheet and not a native passkey.** Apple's documents settle it. A native passkey needs the `webcredentials` associated domain: "You need to have an associated domain with the `webcredentials` service type when making a registration or assertion request; otherwise, the request returns an error" ([Supporting passkeys](https://developer.apple.com/documentation/authenticationservices/supporting-passkeys)). Since iOS 14 and macOS 11, the device gets the `apple-app-site-association` file from "an Apple-managed content delivery network (CDN)", not from the server ([Supporting associated domains](https://developer.apple.com/documentation/xcode/supporting-associated-domains)). Botroom's host answers only tailnet devices, so the CDN cannot fetch it. A private server can skip the CDN only in an alternate mode. In `developer` mode, "only apps that you sign with a development profile can use developer mode, and users must opt-in on any device they use". `managed` works "only [on] devices using a mobile device management (MDM) profile" ([Associated Domains Entitlement](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.associated-domains)). TestFlight builds are not development-signed, and the household's devices have no MDM profile. A web page in `ASWebAuthenticationSession` uses the browser's own passkey for its own origin, so it needs none of this.
- **Server.** `server/access/app-handoff.ts` is a Better Auth plugin behind the access allow-list. `POST /api/auth/app-handoff {challenge, state}` needs the sheet's session and `Origin`. The challenge is 43 base64url characters. It answers `{code}`: 32 random bytes. The store keeps the code's SHA-256 digest, the account, the challenge, the sheet's session id and an expiry 60 s ahead. It keeps no code, no verifier and no state, because the app checks the state. `POST /api/auth/app-exchange {code, verifier}` takes no cookie. It deletes the row before it checks anything, so a code works once, also after a wrong verifier. It then needs an unexpired row, SHA-256 of the verifier equal to the challenge, the sheet's session still alive for the same account, and the account. Then it makes a new session with the app's user agent, ends the sheet's session, sets the cookie and answers `{user: {id, name, email}}`, with no token in the body. Every refusal is `400` "This sign-in link has expired. Try again from the app." Both routes allow 5 a minute.
- **A hand-off needs a sign-in from the last two minutes.** `/app-handoff` refuses an older session with `403` "This sign-in took too long. Close this and try again from the app." Without this rule, any live session could hand itself to an outside client with its own PKCE challenge, and the exchange made a new session whose `createdAt` was now. That new session passed the five-minute check for a new token (D-NAT-178), so a stolen 20-day-old cookie could make a token. The sheet is ephemeral, so its session is seconds old when the person presses **Sign in**. Two minutes leaves time to read the question, and it is shorter than the token's five minutes. The new session also keeps the sheet session's `createdAt`, so a hand-off never makes a session fresher than its sign-in. The verifier must have RFC 7636's form, 43 to 128 unreserved characters; another verifier uses up the code like a wrong one.
- **Session expiry is checked in code.** Better Auth stores `session.expiresAt` as ISO text. In SQLite, text sorts above every number, so `expiresAt > Date.now()` held for every session. Devices, revoke, the exchange and `sessionActive` (used by APNs) now parse the time and compare it in code.
- **Web push belongs to the sign-in that turned it on.** A `push_subscriptions` row stores the `sessionContext` of the session that subscribed, as `push_devices` does. The session-ended hook removes it, and the Devices row shows **Gets notifications** for it. Better Auth deletes an expired session only when its cookie comes back, so the hook alone misses a browser that never returns. So before each web push send, `Push` asks whether the row's sign-in is still live, through the same injected `sessionActive` check that APNs uses. A row whose sign-in has expired or ended is deleted and gets nothing. This also removes a row that `subscribe` saved for a sign-in that ended between its check and its write: the row goes at its first send. With no check wired, a row tied to a sign-in gets nothing (fail closed). A row with no sign-in stays under its `legacyUntil`. Nothing logs the code or the verifier: Better Auth's logger is off.
- **A browser subscribed before this rule keeps its notifications.** Notifications that are on in a browser are a chosen setting, so they survive the release (D-504). The first start of this release adds `sessionContext` and `legacyUntil` to the old table. It keeps each old row with no sign-in, and sets its `legacyUntil` to the time of that start plus 30 days. A later start does not move that time, because the server sets it only when it adds the column. On every load of the web app, if the browser already has permission and a subscription, the app renews that subscription under its current sign-in (`renewPush`). It never asks for permission, and it does not wait for Settings. A renew is its own request mode (`renew: true` on `POST /api/v1/push/subscriptions`). In that mode the server only updates a row with the same endpoint and the same account: it sets `sessionContext`, the keys and the label, and clears `legacyUntil`. It never inserts a row and never changes `account`. So when one person turns notifications on and signs out, the next person on that browser does not get web push without choosing it. When the browser had to subscribe again because the signing key changed, the app also sends `previousEndpoint`, and the server moves that same-account row to the new endpoint. If no row matches, the reply is `{subscribed: false}`, and Settings → Notifications shows notifications as off. Its row says **On** only when the server holds it. The explicit **Enable** in Settings is not a renew: it saves the browser for whoever is signed in, as before.
- **An old row goes after 30 days.** The server removes each old row whose `legacyUntil` has passed. It does this on start and before each send (`Push.start`, `Push.scan`, `Push.finished` and `Push.test`), so an old row gets no push after its time, also when the server does not restart. An old row has no sign-in, so a sign-out cannot stop it. A browser that has not loaded Botroom since this release therefore keeps getting web push for at most 30 days. The limit is 30 days because a sign-in lasts 30 days from its last use (`session.expiresIn`, renewed each day). A browser that is still signed in loads Botroom inside that time and moves its row to its sign-in. A browser that does not load Botroom in 30 days has no live sign-in left, so it loses nothing it could still use. The code for old rows goes in a later change.
- **Devices.** `session.list` (`GET /api/v1/account/sessions`) and `session.revoke` (`POST /api/v1/account/sessions/{sessionId}/revoke`) follow the names of `token.list` and `token.revoke`, not `sessions.read` with an `{id}` body. They are session-only. A row's id is the SHA-256 of the session id, the context the server already uses, and grants nothing. The label comes from the stored user agent: "iPhone · Botroom app" or "Mac · Botroom app" for the apps, else the device and the browser ("Mac · Safari"). A user agent with no known browser shows the device alone, or "Unknown device". The raw user agent stays on the server. This device is not signed out from the list: the server answers `400` "Use Sign out to sign out this device.", so one job has one way. Signing out deletes the session through Better Auth, so the existing hook closes its streams at once and removes its push device and its web push subscriptions.
- **The apps' user agent.** Every request and the event stream send `Botroom/<version> (iPhone; iOS <x.y>)` or `Botroom/<version> (Mac; macOS <x.y>)` (01).
- **Web.** `/app-sign-in` checks the challenge and the state. A signed-out sheet goes to the web's sign-in page, which says "Sign in here first. The Botroom app asks you next." Then the page asks "Sign in to the app?" and "The Botroom app is asking to sign in as {name}.", with **Sign in** and **Cancel**. **Cancel** signs the sheet out and returns `botroom://signed-in?state=` with no code. The page acts only on a sign-in that the web's sign-in page made for this link's `state`, which it marks in `sessionStorage`. A browser that was already signed in when the link opened sees "Sign in from the app" and "This browser is already signed in, so it can’t sign in the app. Open the Botroom app and choose Sign in with a passkey.", with **Go to Botroom**. It gets no **Sign in** and no **Cancel**, so a link someone sends can't sign it out or hand it off. A link without a good challenge says "This sign-in link has expired" and "Try again from the app." The page opens no event stream. Settings → Account has **Devices** under Password, with "This device", "Active today", "Active yesterday" or "Active N days ago", "Gets notifications", and **Sign out** on each other row. **Sign out** asks "Sign out {label}?" with "It stops getting notifications and must sign in again to use Botroom.", **Keep signed in** and **Sign out**. The row leaves when the server answers. A device already gone says "That device was already signed out."
- **Apps.** The sign-in step has **Sign in with a passkey** as a bordered button under **Sign in**. The line that said passkeys come later is removed. The sheet is ephemeral, so it never reuses a web sign-in. **Cancel**, or the person closing the sheet, returns to the sign-in step with nothing said. An answer with another state shows the expired sentence. Settings → Account → **Devices** has the web's words and rules.
- **Tokens.** The sheet's sign-in step has **Use a passkey** before **Sign in**, in the web's order. The new session is the token sheet's fresh session, used for the one request and then signed out, as the password is in D-NAT-178. A passkey for another account is refused, and its session ends.
- **Not in this slice:** the passkey list. Adding a passkey needs the address it is made on, so Settings → Account keeps **Manage on web** for it.
- **Left behind:** a person who signs in on the sheet and then closes it with the system's **Cancel** leaves the sheet's web session until it expires. It shows in Devices and can be signed out there.
- **Tests:** `test/access/app-exchange.test.ts` (a happy path, reuse, a wrong verifier, a verifier of the wrong length, expiry after 60 s, a deleted account, an ended sheet, the challenge's form, no `Origin`, the digest, a stale sign-in, the kept sign-in time, both rate limits) and `test/access/sessions.test.ts` (only the caller's rows, labels, push, revoke with its push row, a foreign id, this device, a token, an expired session, a live stream, web push, an expired browser's web push, and a renew on a browser one person turned on and another signed in to). `test/notifications/push.test.ts` keeps an old row through the start, moves it to the sign-in that registers it again, and removes it 30 days after the first start. It also proves that a row whose sign-in ended or expired, or ended before the row was written, gets nothing and goes at its first send; that a renew never inserts or moves a row; that a renew after a key change replaces the same account's row; and that a renew claims an old row only for its own account. `test/access/sessions.test.ts` moves an old row to a sign-in over HTTP and removes it at sign-out. `web/test/pwa/push.test.tsx` renews a kept subscription on load, sends the old endpoint after a key change, keeps **Enable** without `renew`, and never asks a browser for permission. `web/test/auth/app-sign-in.test.tsx` and `web/test/settings/push-rows.test.tsx` cover the page and the notifications row. `web/e2e/push.spec.ts` makes the browser's row old, reloads the page, and sees the row tied to the sign-in again without Settings. `web/e2e/app-sign-in.spec.ts` runs the page and Devices on `FIXTURE_REALAUTH=1`, which runs the real `createAccess`. `PasskeyTests`, `SignedInDevicesTests`, `RealServerTests` and `NativePasskeysTests` cover the apps.
- **Comps:** delegated (D-NAT-033, D-NAT-074). The iPhone captures in light, dark and the largest text size, and the Mac captures in light and dark, were reviewed.
- **Options rejected:** (a) a native passkey with `webcredentials`, which the CDN cannot fetch; (b) the relying party on the public parent domain, which would end every passkey made so far (D-504 keeps credentials); (c) a sheet that shares Safari's cookies, which would reuse or leave a web session the person did not choose; (d) storing the state on the server, which adds nothing the app does not check.

### D-NAT-182: Voice mode in the apps is the web's state machine, with Apple's sound classifier as its speech detector. (Claude, delegated by BK, 2026-12-02)

- **Amends:** [10](10-voice.md) (voice mode, its numbers and its states), D-NAT-069 and D-NAT-175, under D-NAT-158. Follows D-1144.
- **Port:** `VoiceSession` in `BotroomCore` is `web/src/voice/voice-session.ts` at `b6102e30d`, with its events, transitions, guards and numbers. Its tests are ported one for one, with a table of the end-of-turn thresholds and the 4,000-step random walk. The phases are the web's seven. The web has no `queued` phase: words said while the bot works go at once, as a steer. The numbers in the old table of [10](10-voice.md) (an end of turn at 0.7 s, 2.4 s for a clause, a 900 ms acknowledgement) were a target that the web never built, so the apps do not have them either.
- **Speech detector:** the web uses Silero, one probability each 32 ms. The apps use Apple's sound classifier (`SNClassifySoundRequest`, `.version1`, its `speech` class), with a 0.5 s window and a result each 31.25 ms, timed by the audio it read. The web's numbers apply unchanged: 0.6 for 200 ms is speech, under 0.35 is quiet, 1 s of quiet ends the turn, 400 ms of speech interrupts. As in D-1144, the strip says "Listening" only after the detector reads a frame of that microphone. After 4 s without one it uses the loudness meter, and then it never listens while it speaks. `VoiceSpeechDetectorTests` checks this on the web's own recorded sentence (S513).
- **Barge-in:** one `AVAudioEngine` with voice processing captures and plays. The bot's voice plays through it, so the echo canceller hears it: the server's audio is decoded in memory, and the device voice is written into the engine. Each sentence fades in over 200 ms. The engine pauses when the microphone is closed and nothing plays, and while voice mode is paused. While the bot speaks with the loudness meter only, the input runs because voice processing joins input and output, and its samples are dropped. Every engine change runs on one serial queue, and a sound plays only while the engine runs. A route or configuration change installs the tap again with the new input format, restarts the engine and goes on from the half second that was playing; if the engine does not start, voice mode stops.
- **Speaking:** voice mode reads through the read-aloud player of D-NAT-175, as the web reads through its player. The bar shows the bot's name, speed, pause and stop, and a stop there ends that reply. While voice mode runs, Listen, ⇧⌘R and automatic reading do not play, because they play outside the echo-cancelled engine; starting voice mode stops a Listen that plays. The voice test in Settings is off while voice mode runs, for the same reason.
- **Sending:** the words go through the composer's send with its operation id and ledger. When the send fails, voice mode stops with the web's words, and the words are in the message box. In a group the words go as their own message and never replace typed text.
- **Where:** a bot's conversation and a group, as on the web. The voice button is in the send button's place while the draft is empty. Dictation and voice mode never run at once. ⇧⌘D starts and stops it on the Mac, in a new Conversation menu, and ⇧⌘R reads the latest reply.
- **Leaving:** the iPhone ends voice mode in the background, and pauses it while the app is briefly inactive ("Paused. The microphone is off."). The Mac pauses it while Botroom is not the active app ("Paused while Botroom is in the background. The microphone is off."), and ends it on Hide, Minimise of the conversation's window, screen lock and sleep. Back, another bot, Stop, Esc and ⇧⌘D end it. Typing pauses it.
- **Faces:** the listening and speaking poses of D-NAT-069 show on the face in the strip and in the header. Speaking uses the web engine's `humming` row (a 2.8 s pulse, no blink) with resting eyes. The eye squash on the first 250 ms of speech is not built. A group's strip has no face.
- **Not built here:** the acknowledgement line, because the apps do not show the request acknowledgement yet; CallKit and VoIP pushes, which are N12b (S522, S523).
- **Also:** Settings → Tools → Voice read the device's voices on the main thread when the page opened. On the iOS 27.0 simulator that call waited on the speech service and the app stopped answering; a spindump showed the main thread in `AVSpeechSynthesisVoice.speechVoices()`. The list now loads off the main thread when its screen opens.
- **Comps:** delegated (D-NAT-033, D-NAT-074). The captures on both platforms in light and dark, and on the iPhone at the largest text size, were reviewed as delegated.
- **Options rejected:** (a) the loudness meter only, as the old table of [10](10-voice.md) said, because the web never interrupts without a speech detector; (b) Silero as a Core ML model, which adds a model to ship and update; (c) `AVAudioPlayer` for the bot's voice, which the echo canceller does not hear.

### D-NAT-183: The room is a line-by-line port of the web's room, behind a button on the iPhone and in its own Mac window, and it rests when the device must save. (Claude, delegated by BK; the iPhone place by BK, 2026-12-02)

- **Builds:** rung N11, as D-NAT-013 and D-NAT-064 planned it. Follows D-NAT-158.
- **Port:** `BotroomRoom` holds the web's `sim.ts`, `world-state.ts`, `steering.ts`, `pastime.ts`, `behaviour.ts`, `pose.ts`, `lights.ts`, `daylight.ts`, `home-bots.ts`, `bubble-layout.ts`, `scene.ts` and the `layout()` of `scenes/room-layout.ts` and `rooms.tsx`, in the same order of operations. Bodies, activities and routes are classes, because the web changes them through shared references. Three helpers copy V8 where Swift differs: `JS.hypot` (V8 divides by the largest value first), `JS.round` (half rounds up) and `JS.localeCompare` (the sort order of `String.localeCompare` for bot ids). `Mulberry32` in `BotroomFaces` now shows its state, so a fixture can restore a body's random generator.
- **Proof (S512):** `npm run room:fixtures` writes the fixtures from the web engine; `web/test/world/room-fixtures.test.ts` fails when they are stale. 300 single steps from three worlds of ten bots match the web within 1.2e-13 in the simulation's units, with every seat, route, pastime and wake time the same. Three four-minute runs from `createWorld`, replayed with the same step times, stay within 0.0005 pt of the web, which is the fixture's rounding. Layouts at seven sizes, the sky in twelve zones on six days, bubbles, the phone's ten bots and the sort order match exactly.
- **Drawing:** `RoomView` redraws the set with one `Canvas` per depth and puts each bot's live `BotFace` between them, so a desk or a sofa arm covers a bot as on the web. `BotFace` takes the room's gaze, as the web's `gaze` prop does. The colours are the web's day and night materials, mixed in OKLab by the daylight as the web's CSS does. The furniture's ambient motion (steam, water bubbles, leaves, the TV picture) is not drawn: it is decoration, and each would be another clock.
- **iPhone (BK, 2026-12-02):** the room is behind a button. The first build put it in a band above the bot list, 40% of the screen's height, as the web's `40dvh`. BK saw the iPhone captures: the band took about 40% of the screen from the list. Asked where the room should live on the iPhone, he chose "Behind a button: the list stays full height, a room button in the top bar opens the room full screen, and closing it returns to the list." So Home is the bot list at full height. The top bar has a **Room** button (SF Symbol `house`, the web sidebar's `House` for Home). It opens the room full screen, with a close button and the Mac window's summary line above the room. The room's scene is as wide as the screen and no taller than it is wide, centred in the space. A first capture drew the scene at the full 402 × 760 pt: the web's layout gave half of it to bare wall, the bots stood small at the bottom, and the summary ran into a lamp cord. The layout is the web's, checked by the S512 fixtures, so the screen gives it a shape the web uses instead of changing it. The room runs only while it is open. It shows ten bots, the waiting and the busy first, and "+N more in the list". A bot or its bubble closes the room and opens the conversation through the row's landing (D-NAT-179). The band and its height code are removed.
- **Mac:** Window → Room (⌥⌘0), 960 × 600 pt, at least 640 × 400, every bot. The header shows the web's summary line without the "Home" title, because the window's title says Room. A bot opens in the main window through the notification link, which lands as a row does. The web Home's **Continue** button is not in the window: the Mac has no "last opened bot" outside the main window.
- **Rest:** the room is still, with every bot at its place, when the stream is not live, under Reduce Motion (the system's or the app's), in Low Power Mode, at a serious or critical thermal state and when the app is in the background. A closed room does not exist, so it costs nothing. A still room asks for no frames.
- **Frames:** a live room asks for a frame at up to 60 fps while a bot moves, every 33 ms while a bot waits on the person (the web's attention cadence), and else at its next wake, at most 5 s away. It has no 20 fps tier: Low Power Mode and a serious thermal state rest the room instead. A room asks for its next frame before its first frame has made its world, so `RoomModel.nextDue` answers "one frame from now" until then. Before this fix, a room that opened live drew one frame and stood still.
- **Contract:** the apps now read `activity.with`, which the web uses to stand two working bots side by side. `RealServerTests` starts a `message_bot` run on the fixture server and compares each bot's activity fields, a real `with` among them, with what the server's own code sends. `/api/v1/state` now sends each bot's `access: {groupOnly}` ([11](11-server-changes.md)): the server worked it out for the roster but dropped it from the reply. The apps leave a group-only bot out of the room and the bot list, as the web's `rosterBots` does, so the room's seats match the web and pressing such a bot cannot open a direct conversation.
- **Accessibility:** each bot is a button named "{name}, {status}", and a speech bubble is a button that says what it opens. A bot that newly needs the person is announced once, as the web's room does. Bubble text keeps the web's fixed size at every text size: at 1.25 times, the capture at the largest size shrank both waiting bots' bubbles to dots, and the rows below carry the same words at the person's size.
- **Comps:** delegated (D-NAT-033, D-NAT-074). The iPhone Home with its Room button, and the open room in light, dark, Reduce Motion and the largest text size, and the Mac window in light and dark, were captured off screen and reviewed.
- **Options rejected:** (a) one `Canvas` for the whole room, because bots are buttons with live faces; (b) a `WKWebView` of the web's room, which D-NAT-012 rejects for the faces; (c) a looser port that keeps only the zones, because S512 asks for the same positions; (d) drawing the ambient motion, for the reason above; (e) on the iPhone, the band above the list (BK's choice above).

### D-NAT-184: The bot profile has the web's setup questions, dreaming, deliveries, month, skills, a group's ask and a failure's reason. (Claude, delegated by BK, 2026-12-02)

- **Amends:** D-NAT-164 (**Manage in the web app** for skills), D-NAT-170 (**Open in chat** only for the bot's own conversation), D-NAT-173 and D-NAT-176 (a group's ask and the reason of a failed run not in the apps), under D-NAT-158. The Skills link to the web is removed (D-862). The computer's live screen stays on the web (D-NAT-173).
- **Requests:** a bot's ask in a group is a row of **Waiting on you**, in the web's words "{bot} asks you in {group}". The row opens the group at the bot's message, and on the iPhone the profile closes first. `/api/v1/state` sends no `groups`, so the row names the group by the title of the bot's group chat. When the app has read the group, the row uses the group's full title, as the web does, and so does any other row from that group. A failure row says the bot's own words while the bot shows that failure in that chat, as on the web. A computer task keeps "A computer task didn’t finish".
- **Details:** **This month** under the default model, with the web's words, and it opens Usage & limits. It reads the current month on its own, because the Usage screen can show another month. **Recent deliveries** after Schedules: this bot's ten newest, with the web's source words, the reason in red and its next step. **Dreaming** after Recent deliveries, then Safety with Permissions, Secrets and **Skills**.
- **Skills:** a sheet with the web's words. **Your skills** turns one of your skills on or off for this bot, with one action ID for each change (D-NAT-178). **Built-in skills** read and change this bot's overrides (`?bot=` and `botId`). A built-in skill's switch is on its page, as in Settings (D-NAT-178). Only the bot's owner can change a built-in skill, so for anyone else the page shows the server's words "Only this bot’s owner can change it." and no override field. The web shows the controls and the server refuses.
- **Dreaming:** the web's section and Nightly sheet, with its words and owner rules. On someone else's bot, the Nightly row is not a button and says "Only {owner} can change this." **Dream now** stays, because the server lets anyone who can send start one. **Dream now** keeps its request ID until the server answers, so another press asks about the same request. An exclusion sends the lifecycle revision it opened and one action ID for that revision and value. A lost start, stop, undo, exclusion or nightly change is read back once and never sent again by itself. **Confirm nightly** works only for the time that was previewed. **Open source chat N** shows only for the bot's own conversation (D-NAT-170).
- **Setup questions:** the web's setup card in the bot's own conversation, with every step and its words, and the profile's **Finish setting up {name}** row. The card reads `onboarding` from the workspace read that the cards use. It is not in the queue of asks, so it never counts in "N more after this", and it stays at the end of the transcript, as on the web. The web's paused rule holds: a paused or partly written setup shows only after the person resumes it in this session. A `setup-` row, the palette and a notification land on the card, not on the newest message. They resume first when the setup is paused. Every step sends the revision, a lost reply is read back once by revision and step, and the typed answer stays after a failure.
- **Library:** **Open in chat** on a file from a group's chat opens the group. A hand-off's thread still has none, because the apps do not open a whole hand-off (D-NAT-179).
- **Tests:** `RealProfileGapsTests` reads and changes each part on `web/e2e/fixture-server.mjs` with `FIXTURE_HOUSEHOLD=1 FIXTURE_DELIVERIES=1`. `RealServerTests` and `RealServerChangesTests` cover setup and dreaming. The fixture's `FIXTURE_DELIVERIES` adds three receipts, and its household plan has a bot ask Sam in a group.
- **Comps:** delegated (D-NAT-033, D-NAT-074). The sections reuse the profile's rows, and the skills sheet reuses the Settings forms. Captures on both platforms in light and dark, and on the iPhone at the largest text size, were reviewed as delegated.
- **Options rejected:** (a) a group's ask named only by the group read, which drops the row before that read finishes; (b) the shared Usage store for the month, which can show another month; (c) the setup card in the queue of asks, which hides it behind other asks and changes the counts; (d) the switch of a built-in skill on its list row, which makes the row two targets; (e) a Nightly sheet on someone else's bot that the server then refuses.

### D-NAT-185: The apps draw a card in the transcript with its follow-up, open a group's thread, and close the small gaps. (Claude, delegated by BK, 2026-12-02)

- **Amends:** D-NAT-170 (a card's follow-up did nothing, and inline cards were left to N6), D-NAT-175 (**Review** showed only a thread's cards), D-NAT-163 and D-NAT-175 (the palette's dreaming actions and the shortcut list were left out), D-NAT-178 (**Don’t retry** was not in the apps) and D-NAT-174 (household sharing was not in the apps), under D-NAT-158.
- **Card in the transcript:** a card's row has the web's caption: its title, **Scripts off** when it has no scripts, **Open full screen** and the card's menu. Under it the card is drawn in the sealed view of D-NAT-170, with the server's policy header and nothing else changed. Its height starts at the web's estimate and follows the card's real height, up to 2,000 points. A taller card shows **See all of it**, which opens it full screen. The web has no such limit. The limit keeps one tall web view out of the transcript's list. The app keeps each card's HTML and measured height for the session, so a row that is drawn again opens at once at the same height. In the chat a card's link does nothing: a card's script can press a link with no tap, and WebKit tells the app no difference. The full-screen view still asks before it opens a link. Each card still takes its own WebKit process: a shared data store did not change that (six cards, six processes either way), so each card keeps its own store.
- **Follow-up:** a script in a separate WebKit content world measures the card and listens for the message that the server's own script posts to the card's window. The card cannot see that world or its message handler, so it reaches the app only through the web's message shape, as on the web. That script forwards a prompt only while `navigator.userActivation.isActive` is true, so a card's script cannot fill the box before the person taps the card. The app takes a prompt only from a card with scripts on, trims it, refuses one over 2,000 characters, and only when the person can write in the conversation. The prompt replaces the draft, the field takes focus and the caret goes to the end, as on the web. It never sends. In the full-screen view the prompt also closes that view. A card inside a group's thread fills no composer.
- **A group's thread:** **Review** opens the bot's whole thread as a read-only transcript, with its cards in place and the web's words "Replies to {bot} go through {group}." and **Back to {group}**. The server refuses a send in a group's chat, so the thread has no composer. A hand-off's sheet now shows the whole thread too, so one view does both jobs. A roster read keeps only a bot's own chats, so the sheet holds its conversation open until it closes. The web lets the person write in a hand-off's chat. The apps do not yet.
- **Don’t retry:** under the newest failed reply, the owner sees the web's line from the chat's doctor case, with **Don’t retry** while the case waits. The press sends the case's action ID. A lost reply is read back from the conversation's workspace read: when the case no longer waits with that action, it landed. If the read fails, the line keeps the problem. After the press the server closes the case as skipped and sends no line for it, so the line goes, as on the web.
- **Palette:** **Dream now ({bot})** for the open bot, or for every bot while the person types, **Dream all bots** or **Stop dreaming all bots**, with the web's words and order. A failure keeps the palette open with the server's words. **Dream now** goes through the bot profile's dreaming store of D-NAT-184, so the palette and the profile start a pass the same way: its held request ID is keyed to the jobs it saw. A lost **Dream all bots** keeps its request ID, so the next press repeats the same request and the server can match it. A reply, or a read that shows the run running, clears the ID. When a repeat gets back a run that has finished, the app sends once more with a new ID, so a press after a finished run starts a new one, as the web's new ID on each press does. A press while a start is still on its way is refused with words, so the palette stays open and claims nothing. The apps have no toast: VoiceOver hears the web's toast words, and the bot's face shows that it dreams.
- **Shortcut list:** the Mac has **Help → Keyboard Shortcuts** (⌘/) and the palette's **Keyboard shortcuts** action. The sheet lists only the keys the Mac app binds, in the web's groups and words where they match. The iPhone app has no list: its only app-wide key is ⌘K, which opens Search.
- **Dictation:** the Mac has **Conversation → Dictate** (⌘D). The key itself still goes through the watcher of D-NAT-168, so a hold talks and a tap is hands-free. The menu item toggles hands-free and says **Stop and Transcribe** while Botroom listens.
- **Household sharing:** Settings → Account → **Household sharing**, for the workspace owner only, as the web's Account page. It lists the same keys, in the same order and words, with a switch each. A change sends the web's request and reads every source again. A lost reply is read back from those sources.
- **Not built:** the search setup card in a conversation. The web finds a search with no key in the tool call's result. The apps read the transcript in `view=default`, and the server drops those results there (`server/conversation/record/transcript-view.ts`). A server change that keeps a mark for such a call, as D-NAT-175 did for preference calls, is still needed.
- **Comps:** delegated (D-NAT-033, D-NAT-074). The card's caption reuses the web's layout, and the other screens reuse rows of D-NAT-174 and D-NAT-178. Captures on both platforms in light and dark, and on the iPhone at the largest text size, were reviewed as delegated.
- **Options rejected:** (a) the card's bytes with a script added to its page, which changes what the server signed with its policy; (b) a message handler in the page's world, which any card script could call; (c) a toast view only for the palette.

### D-NAT-186: The apps have no "Since you were away" row. (BK, 2026-12-02)

- **BK:** about a screenshot of the card at the top of the iPhone bot list: "I don't like this. Also why do I need to be told that bots dreamt, that's info that is not actionable and it's not even useful. It's just taking up real estate." He chose to remove it, over keeping it without the noise or keeping only the counts.
- **Amends:** D-NAT-179's "Rule, summary and Mark all as read" and its contract check. Follows D-1164, which removes the summary from the server and the web.
- **Rule:** the first row of the bot list is a bot, on the iPhone and on the Mac. **Mark all as read** stays where D-NAT-179 put it.
- **Removes:** `SinceAwayRow` and its ✕, `SinceAway.swift` (`SinceAwayView`, `SinceAwayFact`, `SinceAwayVisit`), `sinceAway` in `AttentionSnapshot`, `showSinceAway`, `dismissSinceAway`, `left` and `cameBack` in `AttentionStore`, `SearchPresentation.open(_:)` for a summary line, the strings `roster.sinceAway` and `roster.sinceAway.dismiss`, the Mac's read of the room on a return after 30 minutes, and the summary's unit tests, render, UI test and fixture fields.
- **Installed builds:** build `202612020846` reads the summary as optional, so a server without it shows no row in that build. See D-1164's release order.

### D-NAT-187: The iPhone and Mac apps use Graphite, the web's only theme, in the chrome and in the room. (BK, 2026-12-03)

- **BK:** "I don't like this piss filter theme that you have with the warm colors and the browns and all that. It doesn't feel very professional and feels AI generated. Please, for the love of god, use a better theming." He chose B, Graphite, from three directions captured from the real app.
- **Follows:** D-1189, which replaces D-084 on the web.
- **Rule:** `Palette.swift` has the web's Graphite values one to one, light and dark: background #FAFAFA / #0A0A0A, card #FFFFFF / #151515, accent #F0F0F0 / #222222, border #E3E3E3 / #282828, input #868686 / #717171, foreground #0F0F0F / #F2F2F2, muted #5D5D5D / #A1A1A1, primary #161616 / #BDBDBD with #FAFAFA / #0F0F0F labels, info #504FD5 / #939FF8. `destructive` and the roster colours do not change. The asset catalog's `AccentColor` is the primary and `LaunchBackground` is the background.
- **The room:** `RoomMaterials.swift` uses the web room's grey felt, mid-grey furniture, white ceramic and neutral lamp, and one material set for all four rooms, as on the web. Floor lines show only in the kitchen, as on the web. The sky, the hills outside, the plants, the TV picture, the water cooler and the coffee machine keep their colours.
- **Removes:** the warm values in `Palette.swift`, `RoomMaterials.swift`, `RoomFixtures.swift`, `RoomFurniture.swift` and `RoomSet.swift`, the room's `wall-warmth` glow and the per-room material tables.
- **Comps:** the web comps BK chose. Captures of the iPhone in light, dark and the largest text size, and of the Mac in light and dark, are in the pull request.

### D-NAT-188: The live screen opens in the apps, and the app holds its socket as the web's frame parent does. (Claude, delegated by BK, 2026-12-03)

- **BK:** full parity with the web, including what was web-only by decision (D-NAT-158).
- **Amends:** D-NAT-173's live screen, under D-NAT-158. **Open the live screen on the web** is removed. D-NAT-170 stands: no session cookie enters a web view, and no byte a bot wrote loads from the app's origin with the session (D-582).
- **Rule:** **Open the live screen** shows in the Computer tab where the web shows the live screen: on a host that serves it, to the bot's owner, while the bot or the person holds the computer (D-852, D-853). It opens a full-screen cover on the iPhone and a large sheet on the Mac. The view is the bot computer's own voxl client, read with the app's session from `GET /api/v1/chats/{chatId}/bot-computer/view/app` (main D-1195). The app loads it in a `WKWebView` with a non-persistent store, at an address that does not exist, with the server's policy: `default-src 'none'`, `connect-src 'none'` and `sandbox allow-scripts`, so the page has an opaque origin and no network. The app refuses a document without that policy, and one whose policy lets any `*-src` directive name a source other than `'none'`, `'unsafe-inline'`, `data:`, `blob:`, a nonce or a hash. Navigation stays on that one document. The page's only way out is the app's message bridge. The app opens the socket at `/api/v1/chats/{chatId}/bot-computer/view/ws` itself, with its session cookie, the origin and the job and mode from the server's state, as the web's frame parent does (D-1184). The page never chooses the address, the job or the mode.
- **Limits:** the web's: one socket at a time, a message of 8 MiB at most, and 64 MiB of input or of unacknowledged frames before the app closes the socket with the web's words. The app closes the socket when the cover closes, when the mode or the job changes, and when the app goes to the background. It opens the view again when the app comes back.
- **Words and control:** the web's. The label is "{bot} is working · live", "Needs you at the keyboard" or "You have control". **Take over** asks first, with the web's sheet. With control of the bot's lease, **Hand back**; with the person's own, **Release & pause**. **Shell** is on both platforms. The iPhone also has **Type** and **Keys**, because the iPhone's keyboard does not reach the viewer's canvas. A socket the server closes shows the server's reason, such as "The computer could not open its screen.", with **Open again**. A refused document shows the server's message. A `401` signs the app out.
- **Why not a ticket:** the brief's shape was a one-use ticket in the web view. It needs a new credential, a new unauthenticated socket path on the server, and a page policy that lets the computer's code open a connection. The computer's code is the bot's: the bot controls its computer. The web already keeps that code without network and gives its parent the socket (D-1184). The app holds the session in its own requests (D-NAT-181), so it can be that parent, with nothing new to replay, expire or leak. The server change is one bootstrap for a top-level page.
- **Tests:** `test/http/computer-view-app.test.ts` runs the app bootstrap and checks its policy, the bridge, one socket at a time, binary frames and no bridge outside the app. `test/computers/computer-view.test.ts` checks the app document's refusals (no session, a token, a person it is not shared with) and that the cookie never enters it. `LiveScreenTests` checks the target, the request, the policy check and the limits. `LiveScreenRealTests` opens the real view on `web/e2e/fixture-server.mjs` with `FIXTURE_BOTCOMPUTERS=1 FIXTURE_HOUSEHOLD=1 FIXTURE_LIVE_SOCKET=1` in an off-screen Mac window: the page asks for a socket, the app opens it, the server closes it in its words, the web view has no cookie and an opaque origin, and it cannot navigate away. `NativeLiveScreenTests` does the same on an iPhone and takes over and hands back.
- **Comps:** delegated (D-NAT-033, D-NAT-074). The cover uses the tab's buttons and words. Captures on the iPhone in light, dark and at the largest text size, and on the Mac in light and dark, were reviewed as delegated.
- **Options rejected:** (a) a one-use ticket in the web view, above; (b) the session cookie in the web view (D-NAT-170); (c) the screen inline in the tab, because the server allows one viewer and the tab is narrow; (d) a native decoder, because the client and the server come from one pin on the host (D-852).

### D-NAT-189: A hand-off's thread has the bot's composer, with its own draft, ledger and recovery. (Claude, delegated by BK, 2026-12-03)

- **BK:** full parity with the web (D-NAT-158).
- **Amends:** D-NAT-185's "A group's thread", which opened a hand-off's chat read-only.
- **Rule:** the web shows its composer in a chat unless the server sets `canSend` to false. The server sets it to false in a group's chat and in a chat that is no longer shared with the person. The apps show the composer in a hand-off's sheet when the roster read has that chat with `canSend` true and no group. A chat the roster read does not have stays read-only. A group's thread stays read-only, with "Replies to {bot} go through {group}." and **Back to {group}**. A failed hand-off still shows its failure and no transcript.
- **Composer:** the thread has its own composer, held by the room for the session. It sends to the thread's chat and never opens the bot's own conversation. Its draft, its attached files and its ledger entries carry the thread's chat ID, so the bot's own composer neither shows nor checks what the thread sent, and the thread's composer shows none of the bot's. A lost send gives **Send again** or **Check** in the thread, as in the bot's own conversation. **Stop** and **Retry** on a failed reply work on the thread's run.
- **Left out:** the thread has no message actions, no card follow-ups, no voice mode, no dictation, no Files & retention and no model chip. Each of these reads the bot's own conversation today, so in the thread it would act on the wrong chat.
- **A send during the hand-off's run:** the server takes it as a steer, and refuses to steer a run in a chat with a parent. It throws a plain error, so the web and the apps get a 500 with outcome `unknown`. The apps read the operation back and show that the message did not land, with **Send again**. A send after **Stop**, or after the run ends, lands. The server fault stays open.
- **Tests:** `HandoffThreadComposerTests` checks the separate draft, the target chat and the separate recovery. `BotListTests.aHandoffsThreadTakesWritingAndAGroupsThreadDoesNot` checks the rule. `RealServerTests.aHandoffsThreadTakesTheComposersSend` runs on `web/e2e/fixture-server.mjs` with `FIXTURE_HOUSEHOLD=1`: DevBot hands work to Researcher, the thread's composer stops the hand-off's run and sends, and the words land in the hand-off's transcript.
- **Comps:** delegated (D-NAT-033, D-NAT-074). The composer is the conversation's own. `SmallGapsRender` writes the Mac sheet in light and dark.
- **Options rejected:** (a) a send that opens the bot's own conversation, which is not where the web sends; (b) one composer for the bot that changes its chat, which would mix two chats' drafts and recovery; (c) the read of `conversationContext` for the thread, which today reads only the bot's own conversation.

### D-NAT-190: The apps draw the web's search setup card from the default view's mark. (Claude, delegated by BK, 2026-12-03)

- **BK:** full parity with the web (D-NAT-158).
- **Amends:** D-NAT-185's "Not built", which left out the search setup card. Follows main D-1199.
- **Rule:** the web draws one card after a turn's work when a `web_search` in it found no key. The apps read the mark that `view=default` now keeps (D-1199) and draw one card for each run, at the time of the first result that found no key. The card says that the request resumes when any search in that run said so. A result whose call is on the same page must be a `web_search`. A result whose call is on an earlier page still counts, and marks join across pages by run, as preference calls do.
- **Card:** the web's three states, words and order. While web search settings load, nothing. If the read fails: "Couldn’t load web search setup." with **Try again** and **Web search settings**. With a readable key: "Web search is set up." and whether the request resumes. With no key, or a household key and none of the person's own: "Web search needs a provider", the provider's default and price, its steps and link, the resume line, **Add key** and **Web search settings**, and the storage notice. **Add key** opens the key form of Settings → Tools → Web search inside the card, through the same store. **Web search settings** opens that page in the Settings sheet of D-NAT-174.
- **Where:** in a bot's conversation and in a hand-off's or a group's thread sheet, at the mark's time among the cards. The card is not a message, so it gets no message actions and does not end "waiting for a reply".
- **Tests:** `SearchSetupMarkTests` checks the decode, one mark for each run, the join across pages, the slot and the card's words. `RealServerTests.aSearchWithNoKeyShowsTheSetupCardAndAKeyResumesIt` runs on `web/e2e/fixture-server.mjs` with `FIXTURE_WEBSEARCH=1`: PA's search finds no key, the window holds a resumable mark, the card asks for a key, the key is saved through the card's store, the card says the search is set up, and the request resumes with the answer.
- **Comps:** delegated (D-NAT-033, D-NAT-074). The card uses the rows of Settings → Tools → Web search. `SmallGapsRender` writes the Mac conversation in light and dark.
- **Options rejected:** (a) the card as a bot message, which the composer, read-aloud and retry would treat as the bot's reply; (b) a second transcript read in `view=all` (D-NAT-175).

### D-NAT-191: The palette has every Settings action of the web, in the web's order. (Claude, delegated by BK, 2026-12-03)

- **BK:** full parity with the web (D-NAT-158).
- **Amends:** D-NAT-163's and D-NAT-175's "left out", which kept out the palette actions for Settings sections with no native screen.
- **Checked:** the web's palette lists **New bot**, **Dream now**, **Dream all bots** or **Stop dreaming all bots**, **Mark all as read**, **Open doctor**, one **Open Settings → …** for each of the 17 sections in `web/src/routes/sections.ts`, **Toggle bot panel**, **Turn on Nerd view** or **Turn off Nerd view**, **Toggle theme** and **Keyboard shortcuts**. At `6d61718a3` the apps had all of them except **Open Settings → Safety** and **Open Settings → Safety → Keys and passwords**. Both screens are in the apps (D-NAT-172), so both actions are now in the palette, with the web's words and keywords. The iPhone still has no **Keyboard shortcuts**, because its only app-wide key is ⌘K (D-NAT-185).
- **Order:** the Settings actions follow the web's order: Account, General, General → Services & technology, General → Advanced, About you, Models, Tools and its five children, Computers, Safety, Safety → Keys and passwords, Usage & limits. **Open doctor** comes before them, as on the web.
- **Stays as it is:** **Open Settings → Account** and **Open Settings → General** open Settings, because the apps have no page for either. Account is the first section of the Settings sheet, and General's settings (appearance, timezone, notifications and Nerd view) are rows of that sheet. On the iPhone the actions are in Search (D-NAT-175).
- **Tests:** `PaletteCommandsTests` checks the labels and their order against the web's sections, the place that each action opens, and the web's keywords for the two new actions.
- **Options rejected:** an Account page and a General page only to give the two actions a target. They would repeat the rows of the Settings sheet.


### D-NAT-192. Sending a message returns the transcript to the end

This amends [05](05-the-conversation.md) under D-NAT-158. A send follows the same path as Jump to latest. It ends the unread landing, loads the latest page if necessary, and follows new replies. This applies to Send again. Recovery after relaunch leaves the reading position in place.

### D-NAT-193. Hand-off controls use the thread’s chat

This amends D-NAT-189. A writable hand-off thread uses its own chat for message actions, card follow-ups, voice mode, dictation, private files and the model picker. Reply saves still go to the bot’s Library or memory. Group threads continue to send replies through the group. Closing a hand-off ends its voice mode and restores access to voice mode in the parent conversation.

### D-NAT-194. The Mac Room can continue a conversation and the room animates its furniture

This amends D-NAT-183. The Mac remembers the last bot you open for each account and address. Continue opens that bot in the main window if it is still in the roster. The room animates the cooler bubbles, coffee steam, leaves and TV in their existing layers. The scene’s still conditions stop these animations on iPhone and Mac.

### D-NAT-195. Settings lists passkeys and opens the system sheet to add one

This amends D-NAT-181. Settings → Account → Passkeys can list and remove passkeys through the account’s current sign-in. To add one, the app opens the same origin in an ephemeral system browser sheet. The sheet requires a fresh sign-in to the same account, asks before it registers a key, and ends its web sign-in before it returns. The callback carries the request state and the result. The app refreshes the list with its own sign-in.

### D-NAT-196. Native panels and settings match D-1205 action feedback

This brings the iPhone and Mac apps into action-feedback parity with web [D-1205](../../blueprint/31-decision-log.md#d-1205-every-core-agent-turn-states-what-happened-whether-it-can-be-undone-and-what-comes-next-without-adding-wooden-chrome). It amends D-NAT-172 and D-NAT-165.

Amends D-NAT-172: revoking a capability grant in TrustTab or AllowedSection now asks for confirmation in ConfirmSheet. The sheet names the destination and whether the change affects one bot or all bots, and states that the next request asks again.

Amends D-NAT-165: group owners can add people to an existing group from GroupPanel through an Add a person menu backed by GroupChange.addPerson.

Destructive confirmations in GroupPanel, TrustTab, SafetyView (triggered from AllowedSection), BotSkillsSheet, SkillsSettingsView, AdvancedSettingsView (triggered from AccessTokensSection), and AccountPasskeysView use ConfirmSheet instead of SwiftUI alerts. A SwiftUI alert dismisses as soon as the person taps confirm, so it hides in-flight state and drops server refusal errors. ConfirmSheet stays open while busy, blocks dismissal during the request, and shows refusal errors inline.

Non-timezone setting cards remain handed off to the web under D-NAT-160. `AskCardParser.setting` only parses and applies timezone setting cards in full, so other setting changes open on the web instead of rendering a partial form.

Buttons and loading rows use progressive text labels instead of spinners (main D-087). Profile sheets dismiss before opening Settings so modal sheets do not stack.

### D-NAT-197. Native apps use tactile haptics, spring press feedback, macOS hover plates and iOS 26 Liquid Glass chrome

This amends [03](03-design-concept.md) after BK asked for tactile feel, haptics and craft polish across the iPhone and Mac apps.

- **Haptics (`BotroomDesign/Haptics.swift`):** Replaces the earlier four-moment cap with semantic tactile feedback on iPhone (`UIImpactFeedbackGenerator`, `UISelectionFeedbackGenerator`, `UINotificationFeedbackGenerator`) and Mac Force Touch trackpads (`NSHapticFeedbackManager`) across sends, stops, copy, reply, swipe-to-reply, reactions, dictation, voice mode, jump to latest, roster actions, navigation taps and errors.
- **Tactile controls (`BotroomDesign/Tactile.swift`):** Adds spring press feedback (`TactilePressStyle`, `TactileIconStyle`) and subtle macOS hover plates (`tactileHover`) across buttons, quick actions, composer controls, headers and rows. Reduce Motion turns off scale and slide motion while keeping haptics on.
- **iOS 26 Liquid Glass:** Removes legacy `.toolbarBackground(.regularMaterial, for: .navigationBar)` overrides on Home, Conversation and Group screens, uses interactive `.glassEffect(.regular.interactive(), ...)` on the iPhone composer, face pill and Jump to latest control, and keeps `Palette.card` with a 1 pt border under Reduce Transparency.
- **Home toolbar and composer layout:** Keeps the iPhone Home top bar balanced (Account leading, Room trailing) and places Search, New bot and New group in the floating Liquid Glass bottom toolbar for one-handed reach with zero `More` overflow, removes stock `NavigationLink` disclosure chevrons on iPhone roster rows, bolds waiting and unread bot names, and hides `VoiceModeButton` while a bot is working with voice mode off so Stop stays uncrowded.

### D-NAT-198. Native secondary surfaces align on Graphite elevation, concentric radii, single-row profile tabs and Mac titlebar clearance

This completes the second polish round across Profile, Settings, Welcome, Decision Cards, Room, Search, and Hand-off sheets.

- **Mac Profile inspector (`BotProfileView`, `ProfileTabs`):** Clears the unified macOS titlebar (`56 pt` top clearance in the inspector column), animates inspector show/hide, switches `ProfileTabRow` to a single-row horizontally scrolling pill bar with a `matchedGeometryEffect` active capsule and `.selection` haptics (keeping vertical stacking under Accessibility sizes), and tints "Delete this bot" in `Palette.destructive`.
- **Settings and Welcome (`SettingsView`, `BotroomApp`, `WelcomeView`):** Applies Graphite background and card rows to iOS Settings, adds an Account identity header, SF Symbols on Account/Notifications rows and a footer for Reduce Motion, expands the Mac Settings window (`560×620` ideal), keeps the iOS Welcome form readable above the keyboard without forced auto-focus, and uses elevated Graphite text fields.
- **Decision cards and Room (`DecisionCardView`, `CardControls`, `RoomScreens`, `RoomFixtures`, `RoomView`):** Updates cards to 20 pt continuous outer corners with concentric 12 pt tactile buttons and animated disclosure chevrons, frames the iPhone Room stage, replaces rigid coffee-steam rings with feathered radial wisps, adds a translucent backdrop behind the Room header summary, and styles the Mac Room Continue control as a tactile capsule.
- **Hand-off and typography (`WaitingThreadSheet`, `VoiceModeVisit`, `GroupsBridge`, `ConversationAppearance`):** Ensures `VoiceModeVisit` detaches when a hand-off composer becomes unavailable, adds `RunDetailsView` (`showDetails`) and consistent `liveBot` usage in `WaitingThreadSheet`, wraps `StartNewGroup` as an `Equatable` environment value, and aligns `ConversationAppearance` on Geist (`Typography`).

### D-NAT-199. Mobile Core Haptics textures, game-feel feedback, optimistic reactions/pins and linearizable stores

This builds on D-NAT-197 and D-NAT-198 across the twelve interaction and correctness metrics (coyote time, hitstop, impact frame, perceived latency, optimistic UI, graceful degradation, progressive disclosure, information scent, liveness, deadlock freedom, linearizability, and non-vacuous verification).

- **Bespoke Core Haptics (`BotroomDesign/Haptics.swift`):** Uses `CHHapticEngine` with `playsHapticsOnly = true` and `isAutoShutdownEnabled = true` on iOS to play multi-event transient and continuous haptic signatures for `.send`, `.stop`, `.approve`, `.arrival`, `.decisionArrived`, `.detent`, `.reaction`, `.copy`, `.warning`, and `.error`, gracefully degrading to `UIKit` feedback generators when Core Haptics is unavailable or interrupted, and honoring a Settings → Appearance `Haptics` toggle (`appearance.haptics`).
- **Coyote time, hitstop, and impact frames (`Tactile.swift`, `MessageQuickActions`, `RoomSprites`, `DictationButton`, `ComposerView`, `DecisionCardRow`):** Restores 44 pt iOS action targets on `MessageQuickActions`, enforces 44 pt minimum tap targets on `RoomBotSprite`, expands iOS `DictationButton` touch slop, and adds calibrated hitstop micro-beats plus Reduce-Motion-safe impact rings/pops on Send, Stop, Copy, Reactions, and Decision Card confirmation.
- **Perceived latency and graceful degradation (`Skeleton.swift`, `RosterPendingView`, `ConversationView`, `IOSConversationTranscript`, `BotProfileView`, `MessageImage`, `AttachmentThumbnail`):** Replaces bare loading strings with breathing Graphite skeletons (no spinners per D-087) and adds inline retry controls with readable names on failed images and thumbnails.
- **Optimistic UI, linearizability, liveness, and deadlock freedom (`MessageInteractions`, `RoomStore`, `ConfirmSheet`, `FacePill`):** Applies optimistic updates with automatic rollback on `MessageInteractionStore.choose` and `RoomStore.setPin`, prevents concurrent reads from overwriting active in-flight writes (`activeWriteTarget`, `inFlightPins`, `inFlightMutes`), guards `ConfirmSheet` with `defer { working = false }` and task cancellation on disappear, and adds a trailing profile chevron scent on `FacePill`.

### D-NAT-200. Hide self-reactions, tighten mobile action spacing, format quoted Markdown and surface Find in conversation

Follows D-1207 after BK's TestFlight walk of build `202612072319`:

- **No self-reactions (`MessageQuickActions`, `ConversationView`, `GroupConversationView`):** Hides the React trigger and context-menu item on the user's own messages (`speaker == .bot` in direct chats, `!item.you` in groups).
- **Compact action bar with coyote hit slop (`MessageQuickActions`):** Keeps visual button width at `32 pt` (`36 pt` min pill width) on iPhone while keeping `44 pt` height and `-6 pt` hit-slop insets so icons look tight without shrinking tap targets.
- **Formatted quoted replies (`MessageQuotePreview`, `QuotedMarkdown`):** Parses inline Markdown and strips block markers in reply previews so quoted messages show bold, italic and code instead of raw syntax.
- **Visible Find in conversation (`ConversationView`):** Adds a trailing `magnifyingglass` toolbar button (`conversation.find`) that opens `SearchSheet` pre-filtered to the active bot.

### D-NAT-201. Native read receipts sample during scroll and queue behind in-flight writes

Fixes missed read receipts on iPhone and Mac when a person scrolls past unread replies or starts scrolling right after an unread landing flashes:

- **Continuous scroll sampling (`ConversationReceiptViewport`, `IOSConversationTranscript`, `ConversationView`):** Captures visible replies when dragging begins, samples every 50 ms during active scrolling into an accumulated set, flushes on a non-restarting 250 ms batch timer and immediately when scrolling stops, clears dismantled probe callbacks so UIKit/AppKit window-removal teardown cannot overwrite a live replacement probe with a detached `window == nil` view, and unregisters recycled probes when `UICollectionView` reuses or dismantles cells. Programmatic jumps still use the 250 ms settle timer so skipped replies stay unread.
- **Queued receipt writes (`ConversationAttention`):** Buffers visible message IDs and page receipts while a receipt POST is in flight or while a landed target waits for `GET /api/v1/attention` to return a context, then drains them in batches of up to 100 event IDs. Unprepared pre-jump rows stay unbuffered until the visit prepares, and `known` (`received + unread`) ensures every unread event can match.

### D-NAT-202. Clear confirmed unread state immediately and do not pin unread landings as reading places

Fixes reopening a bot jumping back to an already-read message after exiting from an unread landing:

- **Immediate receipt update (`ConversationAttention`, `AttentionSnapshot`, `AttentionStore`, `RoomStore`):** Passes confirmed `eventIds` from `ConversationAttention` to `RoomStore`, strips them immediately from `AttentionSnapshot` (advancing `firstUnreadReply(chatId:)` to the next unread reply or `nil` and clearing `.reply` on the roster row when none remain), and still runs `scheduleRead()` to reconcile with the server.
- **Unread landings do not overwrite `readingAnchor` (`ConversationStore`, `IOSConversationTranscript`, `ConversationView`):** Tracks `landedOnUnread` for `.received(_)` and `revealUnread(_)` arrivals so automatic unread jumps never persist as `readingAnchor` on exit (while search results, waiting cards, and manual scroll-up after reaching latest keep their reading places).
- **Reopen at latest loads the tail (`ConversationStore`):** When reopening at the newest end (`arrival == nil && readingAnchor == nil`) with a detached older window (`hasLater == true`), restores the cached tail if present and requests `.tail` instead of crawling forward from the old page.

### D-NAT-203. Host the macOS main-window panel as `NavigationSplitView`'s top-level `.inspector` and keep `conversation.find` iOS-only

Amends D-NAT-171 and D-NAT-200 after BK reported the macOS conversation header pill (`FacePill`) drifting off-centre when the right panel is open (PR 1311, `98ab1af2c`, Household TestFlight build `1.0 (202612081659)`):

- **Top-level `.inspector` on `NavigationSplitView` (`HomeView`, `BotProfileView`, `GroupPanelPresentation`):** Hosting the right panel inside a detail-column `HStack` made the unified toolbar treat the chat plus 340 pt panel as one detail width, shifting `ToolbarItem(placement: .principal)` 170 pt to the right. Hosting `.inspector(isPresented:)` directly on `NavigationSplitView` (with `.inspectorColumnWidth(min: 300, ideal: 340, max: 420)`) gives AppKit an inspector tracking separator so `FacePill` and group headers centre over the chat column alone, open or closed, without re-triggering the child-view `SplitViewChildController` constraint crash that drove D-NAT-171. Standalone pop-out bot windows without `NavigationSplitView` keep the 340 pt plain column.
- **No duplicate Mac search button (`ConversationView`):** Guards the `conversation.find` toolbar item to `#if os(iOS)` so macOS keeps its single window-level `SearchToolbarButton` (`⌘K`) while `⌘F` and message context menus still open Find in `{bot}`.

### D-NAT-204. Native Event Triggers live in bot Details below Schedules

Brings full native iPhone and Mac parity for generic signed webhooks and Composio v3.1 connected-app triggers (PR 1346 `6ba219423`, Household TestFlight build `1.0 (202612091235)`):

- Core store and models (`BotroomCore/Webhooks/WebhookModels.swift`, `BotWebhooksStore.swift`, `BotProfiles.swift`): backs all 10 `/api/v1` webhook routes (`GET /api/v1/bots/:botId/webhooks`, create webhook, create app trigger, edit, pause/resume, delete, rotate secret, test-capture, list deliveries, and `POST /api/v1/webhook-deliveries/:deliveryId/replay`) with `PreferenceReadback` and live `"webhooks.changed"` invalidation.
- Explicit null filter clearing (`WebhookEditInput`): Swift's synthesized `Encodable` omits `nil` optional fields, which leaves an existing filter untouched on edit. `WebhookEditInput` carries `clearFilter: Bool` and calls `encodeNil(forKey: .filter)` so clearing every filter field sends `"filter": null`.
- Native Details UI (`BotroomFeatures/Webhooks/`): adds `EventTriggersSection`, `AppTriggerSheet`, `WebhookSheet`, and `WebhookDeliveriesSheet` inside `BotProfileView` Details below `SchedulesSection`. Supports all 6 signature auth modes, custom headers, debounce, filters, loop guard, `trustedSource`, one-time secret reveal and rotation, 5-minute test-event capture with 3-second polling, expandable headers and payload inspection, and replay.

### D-NAT-205. User speech bubbles and active Send buttons take the bot's color by default on iPhone and Mac. (BK, 2026-12-09)

Amends D-NAT-134 and D-NAT-140 after BK asked to match Grok Bot's bot-colored user speech bubbles with high readability across all clients:

- **Single source of truth (`web/src/lib/contrast.ts`, `web/scripts/faces/native/native-data.ts`, `BotroomFaces/FacePalette.swift`, `palette.json`):** Tunes each bot swatch in OKLCH lightness (while keeping `>= 20°` destructive-hue separation and `>= 0.05` pairwise OKLab distinctness across all 55 swatch pairs) so every bubble clears WCAG `>= 5.4:1` and APCA `>= 75 Lc` (`76–93 Lc`), keeps 90%-opacity quoted replies above WCAG AA `4.5:1` (`>= 68 Lc`), softens dark ivory to `#E8E6E0`, and exports `>= 3:1` light-mode borders (`#8E8B84` ivory, `#9A6500` amber) alongside `bubbleDark`, `bubbleDarkForeground`, `bubbleLight`, and `bubbleLightForeground` into `palette.json`.
- **Bot-colored bubbles, quotes, and Send buttons (`ConversationView`, `GroupConversationView`, `MessageQuickActions`, `ComposerView`, `GroupComposer`):** `PersonBubble`, single-bot group outgoing bubbles, and active Send buttons fill with the bot's bubble color, contrasting foreground text, and border when set. Multi-bot groups stay neutral. `MessageQuotePreview` sits inside outgoing bubbles in both 1:1 and group chats using the bubble's foreground tint, sending opacity stays at `0.86` to keep AA readability, and `.tint(style.foreground)` keeps text selection legible inside colored bubbles.
- **Accent preference (`AppearancePreference`, `SettingsView`, `IOSConversationTranscript`, `GroupTranscriptList`):** Adds `AccentPreference` (`bot` default, `neutral` fallback) with explanatory footer copy under Settings → Appearance and reconfigures iOS transcript cells when the preference or single-bot group identity changes.

### D-NAT-206. Native conversation computer bar takes control in one tap and preserves 4xx refusals during readback (BK, 2026-12-09)

Follows D-1214 (PR 1370, `cb3434653`, Household TestFlight build `1.0 (202612092322)`):

- **Direct inline takeover (`ConversationComputerBar.swift`, `ConversationView.swift`, `BotComputerStore+Control.swift`):** Once `GET /api/v1/state` delivers `botComputers`, `ConversationComputerBar` sits above the composer with **Watch live** during normal work, **Take control** plus **Watch** when `needsYou` is set, and **Open screen** plus **Hand back** while held. Tapping **Take control** calls `takeOverActiveBot()` directly and opens `LiveScreenView` over the conversation instead of pushing the user into bot Computer settings. Tapping **Hand back** calls `handBackActiveBot()` directly from the bar.
- **Preserve explicit 4xx refusals (`ChangeReply.swift`, `BotComputerStoreTests.swift`):** When a mutating request fails with an explicit 4xx server message and the follow-up refresh fails transiently, `ChangeReply.refusalMessage` preserves the server's explicit refusal instead of replacing it with the generic `"Couldn’t confirm it"` unconfirmed error.

### D-NAT-207. Show full takeover reasons, inline takeover progress, and a 45-second control timeout (BK, 2026-12-10)

Follows D-NAT-206 and D-1215 (PR 1383 `f67e84dd6`, Household TestFlight build `1.0 (202612100050)`):

- **No truncated takeover reason (`ConversationComputerBar.swift`, `web/src/chat/BotComputerBar.tsx`):** Removed `.lineLimit(3)` on Apple and single-line `truncate` on Web so `needsReason` (already bounded to 200 characters on the server in `server/computers/cloud-takeover.ts`) renders in full with no hidden words.
- **Visible takeover and handback progress (`ConversationComputerBar.swift`, `web/src/chat/BotComputerBar.tsx`):** Replace the static icon with an inline progress spinner on busy buttons and show an explicit status line (`"Preparing the browser for takeover…"` / `"Handing control back…"`) while containment runs.
- **Bounded control timeout (`apple/Packages/BotroomKit/Sources/BotroomCore/Computer/BotComputerStore+Control.swift`):** Lowered `takeOver` and `handBack` timeouts from 120 seconds to 45 seconds to match the server's 28-second containment window plus round-trip margin instead of hanging silently for two minutes.
### D-NAT-208. Apple Bot Library, live /bots/suggest refinement, and default PA first-run onboarding (BK, 2026-12-10)

Follows D-1216 (PR 1389 `72e65927e`):

- **Curated Bot Library and name inference (`apple/Packages/BotroomKit/Sources/BotroomCore/Profile/BotLibrary.swift`, `NewBotView.swift`):** Ports all 12 curated templates (`pa`, `butler`, `finance`, `accountant`, `parenting`, `health`, `career`, `dev`, `business`, `work-pa`, `researcher`, `writer`), category filters, focus chips, and benefit-first connection suggestions into the native New Bot sheet.
- **Live suggest API and interactive creation (`apple/Packages/BotroomKit/Sources/BotroomCore/Profile/NewBotStore.swift`):** Adds `suggest(name:)` against `POST /api/v1/bots/suggest` (matching generated `Swift.String` fields `data.kind == "domain"` and `data.source == "model"`), passes `templateId`, `focusOptions`, `greet`, and `firstRun` on `create(...)`, and decodes `starterBotSeeded` from `GET /api/v1/workspace`.
- **Automatic default PA onboarding (`apple/Packages/BotroomKit/Sources/BotroomFeatures/HomeView.swift`):** `seedDefaultPAIfNeeded(_:)` calls `createDefaultPA()` once when the workspace is empty, `starterBotSeeded == false`, and a usable model is ready, then opens `PA` directly on iPhone (`path = [.bot(id)]`) and Mac (`selection = .bot(id)`).
### D-NAT-209. Compact native read-aloud bar with native speed menu, spoken script drawer, resume pills, and 44 pt voice touch targets (BK, 2026-12-10)

Follows D-1217 and D-NAT-175 (PR 1386, PR 1387, PR 1396, PR 1402, Household TestFlight build `1.0 (202612100252)` from `85feaf643`):

- **Compact capsule bar (`apple/Packages/BotroomKit/Sources/BotroomFeatures/MessageReadAloud.swift`):** `MessagePlaybackBar` sits above the composer (and at the bottom of Home) without repeating the bot face, same-chat bot name, "Playing", or chunk counter. macOS uses a 22 pt pill radius when collapsed and an 18 pt radius when expanded or on iOS.
- **1-tap speed menu and opt-in spoken script drawer (`MessageReadAloud.swift`):** Replaced the cycling speed button with a native SwiftUI `Menu` listing all 6 speeds (`0.75×`, `1×`, `1.25×`, `1.5×`, `1.75×`, `2×`) with an active checkmark, and added a `captions.bubble` toggle opening a scrollable spoken script drawer with clickable timestamp jumps.
- **Resume pills, lock-screen stability, and 44 pt touch targets (`MessageReadAloud.swift`, `ReplyReader.State`, calling and voice pickers):** Persists read-aloud bookmarks in `UserDefaults` (40 entries, 24 h TTL) so messages display `Resume m:ss` pills, keeps background playback and `MPRemoteCommandCenter` controls active across interruptions, and meets 44 pt minimum hit targets across calling and voice picker controls.

### D-NAT-210. App Store first-launch server onboarding, explicit `setupMode` routing, QR handoff, and locale cleanup (BK, 2026-12-10)

Amends D-NAT-110 and pairs with main D-1218 (PR 1398 `42a25b8e1`, Household TestFlight build `1.0 (202612100235)`):

- **No bundled personal server (`apple/project.yml`, `apple/Botroom/Info.plist`, `WelcomeView.swift`):** Removed `BotroomDefaultAddress: botroom.example.com` while keeping App Store bundle IDs (`xyz.planetaryescape.Botroom`), App Groups (`group.xyz.planetaryescape.Botroom`), and Team ID (`TEAMID1234`). Fresh installs open on "Connect to your Botroom server", accept bare hostnames or `https://` URLs, and distinguish offline, TLS certificate failures (`TransportFailure.tlsFailure` in `HTTPClient.swift`), unreachable servers, and non-Botroom endpoints.
- **QR scanner and `botroom://connect` deep link (`ServerConnectLink.swift`, `ServerQRScannerSheet.swift`, `AccountStore.swift`, `RootView.swift`, `BotroomApp.swift`, `SettingsView.swift`):** iPhone scans QR codes from the web app's **Settings → Account → Connection** (isolating `AVCaptureSession` inside `QRSessionBox: @unchecked Sendable` for Swift 6 `MainActor` default isolation). Both iPhone and Mac handle `botroom://connect?server=<origin>`, confirm before switching away from a signed-in server, and provide **Settings → Account → Switch server** (clearing `lastAddress`) separate from **Sign out** (preserving `lastAddress`).
- **Explicit `setupMode` routing (`AuthClient.swift`, `WelcomeView.swift`):** Decodes optional `setupMode` (`local`, `tailscale`, `token`, `disabled`) from `GET /api/access` so `token` shows the setup-code screen while `tailscale`, `local`, `disabled`, and unrecognized modes render tailored setup-blocked guidance with **Check again** and **Change server**.
- **Locale, placeholder, and release-script portability (`ScheduleSheet.swift`, `BotroomCore/`, `PolicyRule.swift`, `AddComputerView.swift`, `SecretSheets.swift`, `PhoneSettingsView.swift`, `apple/scripts/release.mjs`):** Removed hardcoded `en_GB` locales (retaining `en_US_POSIX` only for ISO month keys in `UsageWords.shift`), replaced `mxr` placeholders with `git`, `gh`, and `curl`, generalized UK `+44` phone copy, and made `apple/scripts/release.mjs` run `xcodebuild` directly when `agent-work` is absent or when `BOTROOM_BUILD_WRAPPER=none`.

### D-NAT-211. Ephemeral one-time credential cards, client surface header, and Dismiss on the Take control bar (BK, 2026-12-10)

Pairs with main D-1219 (PR 1406 `f88ec79cf`, Household TestFlight build `1.0 (202612100451)`):

- **One-time credential card copy (`CredentialAsk.swift`, `TrustRecord.swift`, `CredentialBody.swift`, `DecisionCardView.swift`):** Decodes `retention` (`until_removed` or `one_time`) on `CredentialAsk` and renders one-time verification code submission copy and labels without claiming the value is saved to the vault.
- **Client surface header (`ClientSurface.swift`, `CommandClient.swift`, `NotificationsClient.swift`):** Sends `X-Botroom-Surface` (`iphone`, `ipad`, or `mac`) on conversation and turn requests so mobile turns steer bots toward credential and one-time code cards before desktop takeover.
- **Dismissible Take control bar (`ConversationComputerBar.swift`, `BotComputerStore.swift`, `BotComputerStore+Control.swift`):** Wires `Dismiss` to `POST /api/v1/chats/:chatId/bot-computer/dismiss-takeover` so a stale `Take control` bar clears inline without releasing the computer. Verified by 32/32 tests in `CredentialCardTests`, `SecretEntryTests`, `BotComputerStoreTests`, and `GrantCardsTests`.

### D-NAT-212. Retry transient native reaction reads and scope load errors to the React picker (BK, 2026-12-10)

Amends D-NAT-138 (PR 1421 `9cd2fe16c`, Household TestFlight build `1.0 (202612101042)` from `bfb09ce6c`):

- `MessageInteractionStore.read` (`MessageInteractions.swift`) retries transient transport errors (`status == 0`), `408`, `429`, and `5xx` responses after 1 s and 3 s before setting `readFailed = true`, stops immediately on non-transient `4xx` responses (calling `onSignedOut()` on `401`), exposes `loading` and `reload()`, and sends the `Origin` header on reaction POST requests to match the other `BotroomCore` POST clients.
- `ConversationView.swift` and `GroupTranscriptList.swift` no longer pin an unprompted `"Could not load reactions. Try again"` bar in the conversation chrome when background loading fails. Pending reaction write errors and reveal errors stay visible. Group transcripts also key reaction refreshes on `room.messageInteractionRevision` plus visible item IDs.
- `MessageQuickActions.swift` keeps the React trigger and `MessageReactionMenu` enabled after a failed load and renders the retry control inside `ReactionPicker` (`"Could not load reactions."` + `Try again`) and `MessageReactionMenu` (`Reload reactions`), matching web `MessageReactions.tsx`. Verified by 9/9 tests in `MessageInteractionTests` and `MessageReactionPlacementTests` on MacBook.

### D-NAT-213. Lock-screen actions, per-card notifications, share suggestions and widgets follow what PR 1435 shipped (BK, 2026-12-11)

Amends D-NAT-054, D-NAT-104, D-NAT-108 and D-NAT-157 under main D-1222:

- A single waiting policy card offers Approve and Deny, and a single waiting setting card offers Apply and Not now. A single question offers Reply, and a result or escalation offers Reply and Mark read. Every action that answers a card needs device authentication.
- The share extension donates one outgoing `INSendMessageIntent` per share, on iPhone and on Mac, with the bot’s id as the handle.
- Home Screen widgets and Watch complications ship in `BotroomWidgets` and `BotroomWatchWidgets`.

### D-NAT-214. The Mac split view declares its real minimum width, and the transcript's Jump state is read again when a hold ends. (Claude, delegated by BK, 2026-12-11)

- **Amends:** the 900 × 600 pt minimum in `08-the-mac-app.md`. Keeps D-NAT-203: the panel stays in the top-level `.inspector`, and the header pill stays centred. D-NAT-171's plain column does not come back.
- **Minimum:** the split view of `HomeView` has a minimum of 820 pt for the sidebar and the conversation, and the panel adds its own 300 pt (`MacWindowMinimum`), so the window is at least 1,120 pt wide while the panel is open. The minimum height stays 600 pt. `BotroomApp`'s 900 × 600 pt frame stays, so a closed panel keeps the old minimum. A window or a saved frame that is narrower than 1,120 pt with the panel open is held at 1,120 pt.
- **Why:** `SearchMacTests.theSidePanelOpensAndClosesWhileBotsChange` crashed the whole `BotroomFeaturesTests` process with "The window has been marked as needing another Update Constraints in Window pass" on macOS 27.0.1. It needs both the panel toggle and a resize to 900 pt: with no toggle it passed 10 of 10, with no resize 10 of 10, with the width fixed at 1,280 pt 10 of 10, and with every sleep set to 120 ms it still failed 10 of 10. With the panel open, the window's content minimum moved between 440 and 1,120 pt while the panel opened and closed, and a 900 pt window is narrower than 1,120 pt. SwiftUI's `NavigationSplitView` kept changing its child controller's minimum size while AppKit asked for another constraint pass. Apple's forum thread 836901 shows the same exception from a bare `NavigationSplitView` with `.inspector` on macOS 27.0 (26A428).
- **Trials:** each ran the crash test 10 times on this Mac (macOS 27.0.1, load average 5 to 9). The unchanged code passed 2. A fixed 1,120 × 600 pt frame around the whole view passed 10, but `GroupWidthTests.aNarrowerWindowKeepsTheNewestMessage(panelOpen: true)` then crashed 3 of 3 times, so it was rejected. A 900 pt minimum that becomes 1,120 pt only while the panel is open passed 0. Hiding the panel below 1,120 pt and restoring it passed 1. Fixed sidebar and panel widths passed 1. `.navigationSplitViewStyle(.balanced)` passed 4, which is inside the unchanged code's spread. The 820 pt split view minimum with the panel's 300 pt passed 10, passed `GroupWidthTests` twice, and the centring test passed for every trial.
- **Where 820 comes from:** the sidebar minimum is 232 pt and the panel minimum is 300 pt. The conversation column has no minimum of its own in the code, so 820 pt is what the window reported for the open panel (1,120 pt) less the panel's 300 pt, not a sum of named parts.
- **Tests:** `GroupWidthTests` uses 1,120 pt as its narrow width when the panel is open and keeps 900 pt when it is closed. `SearchMacTests.aNarrowerWindowKeepsTheNewestMessageInView` always has the panel open, so it uses 1,120 pt. A narrower window with the panel open is no longer a state the app allows. `aWindowNarrowerThanTheMinimumIsHeldAtTheMinimumWithThePanelOpen` sets a 760 × 480 pt frame once and checks that the window ends at 1,120 × 600 pt or more.
- **Jump state:** `ConversationView` ignored scroll updates while a width hold ran, and nothing read the place again when the hold ended. After a resize during a search landing, `farFromBottom` could stay false with the result in view and 240 rows below, so Jump did not show (`aSearchResultAboveTheWindowLandsInView` failed in 3 of 7 full runs and passed in 5 of 5 runs alone). The list now keeps the latest place and applies it when the hold ends.
- **Options rejected:** (a) a minimum that changes with the panel through the outer frame, which passed 0 of 10; (b) hiding the panel in narrow windows, which passed 1 of 10; (c) a fixed outer frame, which crashed the group panel test; (d) skipping or retrying the test, because the crash is the app's.

### D-NAT-215. A bot calls only when the person must act now. (BK, 2026-12-13)

This amends D-NAT-091, D-NAT-092 and D-NAT-098. A waiting question or approval tells us who can help. Its expiry says nothing about the cost of waiting. Ordinary requests stay in the app with normal notifications. An urgent call requires the specific input and the imminent consequence of waiting, plus permission for this bot or this request. The server saves both before ringing. After answer and unlock, voice opens with them. The lock screen still shows only the bot’s name. Calls the person requests on completion or on a schedule still ring and open with the result.

### D-NAT-216. Search sits at the bottom right on iPhone Home (BK, 2026-12-13)

BK wants to open Search with his right thumb while holding the phone. Keep the native floating toolbar. Group New bot and New group on the left and put Search on the right after a flexible space. Keep each action’s label and haptic feedback. The Mac toolbar stays as it is. See [iPhone Home](09-the-iphone-app.md#home-puts-search-at-the-bottom-right) and the web decision D-1232.

### D-NAT-217. The iPhone and Mac apps show heartbeats and quiet hours. (Claude, delegated by BK, 2026-12-14)

The apps use the heartbeat routes that the web uses. Nothing changes on the server. It follows the web in `HeartbeatSection.tsx`, `QuietHoursGroup.tsx` and `LogsHeartbeatsSection.tsx`, and keeps the web's words unless a point below says otherwise.

- **Where:** a **Heartbeat** section in **Details** of a bot you own, a **Heartbeats** section in **Activity & logs**, and **Quiet hours** in Settings beside Timezone. A bot you do not own gets no section, because the server answers 404 for it.
- **What the person can do:** see the state, rhythm, next check, last check and last result; Pause or Resume; **Check now**; Undo a rhythm that another bot changed; add and remove quiet windows for one bot or for every bot; open the standing agenda. The bot's own quiet windows show read-only.
- **Undo:** the offer shows only while the last audited change of `heartbeat:<botId>` is the row in `siblingChangeId`, as on the web. It posts the same request as the timezone Undo, with `expectedRevision` set to the row id.
- **Lost replies:** Pause, Check now, quiet windows and Undo read the state back after a lost reply and never send the write again. Check now counts as landed when a new manual run appears in the recent runs, because the server holds the reply until the whole check ends.
- **Quiet windows:** the app keeps each window as the raw JSON the server sent. A window of a kind this app does not know stays in the list when it saves, shows as “Quiet window this app can’t show” (or its label), and the server judges it on write. The workspace list sends `expectedRevision`. A refusal shows the server’s words and reads the list again.
- **Differences from the web:** the row is **Last result**, not “Last beat”, so the screen needs no heartbeat jargon. The Heartbeats list shows the newest 10 of the 20 runs the server returns. A preset that is already in the list is disabled. If the workspace has no timezone, a row says the hours follow UTC and links to Timezone.
- **Refresh:** the server sends no heartbeat event. The section reads again on opening, on `settings.changed`, `chat.updated`, `jobs.changed` and `attention.changed`, and on a reconnect.
- **Tests:** `BotHeartbeatStoreTests` and `QuietHoursStoreTests` guard the lost-reply and revision rules. `NativeBotProfileTests.testHeartbeatChecksUndoesPausesAndKeepsQuietHours` runs the journey on the simulator in light and dark.

### D-NAT-218. Personal pins use the same large faces on iPhone and Mac (BK, 2026-12-13)

BK chose the messaging pattern in D-1242 so a person can spot a familiar face before reading. Show two equal portraits where the list width and text size allow. Use a larger row for an unpaired bot or a narrow list. Keep one Pinned heading and leave the space around the faces clear.

Each portrait opens its own bot and offers its own menu. Keep swipe actions on single rows only. Preserve the Mac selection and context menu, and announce each bot’s name, pin state, attention and time. A pin belongs to the person and gives the bot no new role.

### D-NAT-219. Native apps show daily plans, upcoming wakes, and active watches (BK, 2026-12-15)

- **Amends:** D-NAT-217, following main D-1245 (replacing periodic heartbeat polling with once-a-day dream-and-plan plus event-driven and self-scheduled wakes).
- **Detail:** In a bot's **Details**, the section is **Daily plan & wakes** (`HeartbeatSection.swift`), showing `Daily plan` vs `Event-only` state, the daily plan time (`Daily at HH:MM`), **Plan now** (`heartbeat.run`), **Standing focus**, `Upcoming wakes` (`upcomingWakes`), `Active watches` (`activeWatches`), Pause/Resume, Undo, and extra quiet windows. In **Activity & logs**, the history section is **Daily plans** (`HeartbeatRunsSection.swift`).
- **API and verification:** `BotHeartbeatStore` reads `upcomingWakes` and `activeWatches` from `GET /api/v1/bots/:botId/heartbeat` (`contracts/schemas/heartbeats.ts`), covered by `BotHeartbeatStoreTests` and shipped to TestFlight in build `1.0 (202612151707)` for iOS, Apple Watch, and macOS.

### D-NAT-220. The public apps connect to a server the person supplies (BK, 2026-12-20)

This amends D-NAT-026 and D-NAT-210. Release the iPhone app with Apple Watch and the Mac app for free in eligible storefronts. Keep Household TestFlight. People deploy Botroom on their own infrastructure. Owners finish account setup in a browser. The apps take the server address and sign-in details. Only Apple’s reviewers get an isolated test server with fictional data.

Before sharing data, show the reply providers the server names. If it cannot supply a list, tell the person and offer to check again. Ask for permission. Save the choice for the signed-in account on that server. Require a separate choice for Apple Health. Disconnecting stops uploads even if a phone still has an update in flight.

### D-NAT-221. A queued share keeps its original recipient (2026-12-20)

This replaces D-NAT-107. The share extension queues the item when the person taps **Queue**. The person opens Botroom to send it. The app checks the account partition, bot ID and attachments before sending. It never substitutes another bot. This keeps the extension within [Apple’s supported handoff rules](https://developer.apple.com/documentation/foundation/nsextensioncontext/open(_:completionhandler:)).

### D-NAT-222. The Mac window sets the minimum height around the inspector (2026-12-20)

This amends D-NAT-214. Keep the 820 pt minimum width on the sidebar and conversation. The inspector adds at least 300 pt when open. Apply the 600 pt minimum height to the whole view, including the inspector. Let the conversation fill the space the split view gives it. Otherwise, opening a group panel can change the minimum width during layout and crash the app.

With the height on the inner view, AppKit kept recalculating the toolbar inset when it restored a short window. The app crashed before it could show the conversation. The crash also happened on Home with one bot and no pins. `SearchMacTests.aShortRestoredWindowWithTheUnifiedToolbarKeepsTheConversationVisible` checks the 1,220 × 700 pt case. `GroupWidthTests` checks that the newest message stays in view as the window shrinks and grows, with the panel open and closed.

### D-NAT-223. The update screen opens the store that supplied Botroom (2026-12-20)

This amends D-NAT-078 for the public release. The same build can reach people through the App Store and Household TestFlight. Build numbers alone cannot tell the two apart.

Show [Botroom in the App Store](https://apps.apple.com/app/id6834351064) as soon as the update screen opens. Apple’s check can take long enough to leave someone waiting without a way to update. Switch the link to TestFlight if the iPhone [distributor](https://developer.apple.com/documentation/marketplacekit/appdistributor) reports TestFlight or the Mac has a verified [app transaction](https://developer.apple.com/documentation/storekit/apptransaction/shared) in Apple’s sandbox. The server sets the minimum build. It cannot supply a download address.

### D-NAT-224. Watch Talk records at once; Type opens the keyboard (2026-12-21)

On watchOS, `TextFieldLink` always opens the system text sheet first. Apple gives no way to start it in dictation. So **Talk** in `WatchHomeView` and `WatchBotTalkView` now starts `WatchRecorder` in `voiceTurn` mode, which records for up to 120 seconds. **Send** stops the recording. When the iPhone is reachable and the clip is 60,000 bytes or less, the Watch sends it with `WCSession.sendMessage`. Otherwise it queues the clip as a file transfer. On the iPhone, `WatchSessionBridge` asks `RoomStore.transcribeWatchVoiceTurn` to transcribe the clip with `/api/v1/voice/transcribe`. It sends the text to the bot and returns the transcript to the Watch. A separate **Type** button keeps `TextFieldLink` for typing. The `botroom-watch://dictate` complication link also starts a Talk recording. **Note** keeps the 4-hour `voiceNote` mode. BK chose this over handing Talk off to a live iPhone call. PR 83 (`7fd194859`).

### D-NAT-225. A patch version reopens TestFlight after an App Store approval (2026-12-21)

This amends D-NAT-026. After Apple approved 1.0 for the App Store on 21 December 2026, App Store Connect closed the 1.0 TestFlight train and rejected new 1.0 uploads. BK chose `MARKETING_VERSION = 1.0.1` in `apple/Config/Base.xcconfig` (PR 81, `afd39a678`). After each App Store approval, raise the patch number before the next TestFlight upload. Raise the minor number only for a new rung.

### D-NAT-226. The apps open a conversation at its latest message and count the earlier unread ones (BK, 2026-12-24)

This amends D-NAT-179 and D-NAT-202, and follows D-1267. D-NAT-229 amends it. Opening a bot that has unread replies no longer goes to the first of them.

- **Landing:** `RoomStore.openWaiting` still goes to a waiting card. With only unread replies it clears a saved reading place and opens at the latest message. A notification of one reply still opens at that reply.
- **Pill:** `EarlierUnreadPill` floats at the top of the transcript on iPhone and Mac. `ConversationAttention.earlierUnreadCount` takes the server's count for the chat, less the replies seen in this visit and the replies that arrived during it. The pill shows only after the first measurement of the view, so it does not flash when the first unread reply is already in view.
- **Going up:** the pill calls `showFirstUnread()` and then `revealUnread(_:)`, which loads the page when it is above the window. The pill then stays away for that visit.
- **Receipts after the jump:** `ConversationReceiptViewport` tracks every live cell of a message. It kept one per message before, so a recycled cell that went away could take the registration of the cell on screen, and the reply stayed unread after the jump.
- **Watch:** its Talk view already shows the last turn and has no unread landing.

### D-NAT-227. The server ends a Live Activity, because the iPhone app cannot (2026-12-24)

BK asked a bot something, and the Lock Screen still said **Working** 71 minutes later, after the bot had answered. The app started the activity without a push token and ended it itself. iOS suspends the app soon after the phone locks, so the ending never ran. After a relaunch the app also forgot which activity it had started.

- **Server:** the app registers each activity's push token, and the server updates and ends the activity ([11](11-server-changes.md#7-live-activities-n10)). This builds that part of N10. Face poses, **Follow** and push-to-start are still open.
- **No device needed:** registration does not need a `push_devices` row, so the activity also ends for a person who turned notifications off.
- **App:** `BotWorkLiveActivityController` picks up an activity that an earlier launch started, and sign-out removes them all. `BotWorkPlan` decides what to show. A bot that waits for a computer is still working, not finished.
- **How long an ending stays:** 15 seconds for **Reply ready** and 2 minutes for the other two, as the app already did. The 5 minutes in B4 never shipped.
- **When pushes cannot arrive:** after 15 minutes without an update the clock stops, and the line reads "Not updated for a while".

### D-NAT-228. The computer bar shows only while the bot uses its computer, and it can be hidden (Claude, 2026-12-26)

This amends D-NAT-206 and follows D-1280. `BotComputerStatus.isWorking` and `CloudJob.inUse` read the server's `inUse`. A server that does not send it keeps the old behaviour. The working bar has a Hide button (`conversation.computer.hide`). `LiveTarget` does not carry `inUse`, because a changed target makes `LiveScreenController` connect again.

### D-NAT-229. The earlier-unread pill marks the whole conversation read (BK, 2026-12-27)

This amends D-NAT-226 and follows D-1286. `EarlierUnreadPill` calls `ConversationAttention.readAll()` after `showFirstUnread()`. It sends one `attention.readThrough` for the conversation, then receipts for its unread failures. A request that fails stays pending and is sent again after the next read of the conversation, also in a later visit.

### D-NAT-230. People can dismiss a failed message with a button or a swipe (2026-12-27)

This follows D-1287 and amends D-NAT-206.

- **Unsent message:** `UnsentMessageRow` has **Send again** or **Check**, and a cross. On the iPhone and iPad, a long drag or a quick flick to the left also dismisses it. A swipe to the right does nothing, because iOS uses it to go back.
- **What is deleted:** `ComposerStore.discard(_:)` closes the entry in the command ledger, so the row does not come back after a restart. Words in the message box stay. The message's files are deleted from the device unless the draft still has them.
- **Unconfirmed messages:** they can be dismissed too. The message may have arrived, so nothing is deleted on the server.
- **Unfinished Stop:** `dismissStop()` records the server's operation id in the ledger. The same offer does not come back, but a new one shows. The bot keeps working if the Stop did not reach it.
- **Unconfirmed retry:** `ReplyRetryStore.abandon()` frees the message box. The reply can be retried again.
- **Computer bar:** **Dismiss** hides the bar even when the server refuses. The bar comes back when the bot asks for something new (`BotComputerStatus.showsBarAgain`).
- **Other notices:** a cross removes a file problem, a refused reaction, a message that could not be found, a failed read of unread messages and a problem on an answered card. The web search setup card has **Not now**. On the Mac, a meeting can be deleted from its context menu, because a list there has no swipe.
- **Watch:** a tap removes an error. **Don't send** deletes what is still queued, after a confirmation. The deleted messages also leave the Watch chat. "Thinking" ends after 90 seconds. The iPhone stops looking for a reply after about 45 seconds.
- **Deleted bot:** a queued Watch message for a deleted bot blocked every later one. The iPhone now drops it and tells the Watch. It keeps a voice note, which can be hours long, and sends the ones after it.

### D-NAT-231. Feedback follows the action that caused it (2026-12-28)

This amends D-NAT-197 and D-NAT-199. The message menu and quick actions share one copy receipt. A local approval waits for the server's answer. Restoring history, reconnecting or changing the default bot on Watch gives no action cue.

Confirm a copy only after the clipboard accepts it. Keep the card title still by giving **Copy HTML** and **Copied** the same space. A save confirmation belongs above the composer. Inserting it into the list can move the next button away from a finger as the confirmation expires.

Keep both ends of a transition visible. On Mac, a failed quick message keeps the original text and retry ID. A late receipt must leave a newer draft alone.

On Watch, **Queued on Watch** means the recording is still local. Show **Note on iPhone** only when the phone acknowledges that recording. Follow the last turn by ID because the list stops growing at twelve turns. Track the reply separately from the delivery label so **Jump to latest** still works while a message is queued.

Reveal each reply above the delivery label and controls. Keep the previous line readable as it moves up. A delay between the two messages can leave the reader looking at an empty screen. With Reduce Motion, start the new text at partial brightness so it stays visible throughout.

On Watch, a new spoken reply can start before the previous one reports that it stopped. Match each completion to the utterance that started it. Leave Stop on the current reply. Let the speech synthesizer manage its own audio session and keep automatic playback quiet during recording.

Check [Motion](03-design-concept.md#motion) with normal and reduced motion. Verify physical feedback separately on hardware.

### D-NAT-232. Bot rows show the latest message and open its conversation (2027-01-02, amends D-NAT-179 and D-NAT-218)

A status could look like a message and a request could open another thread. On iPhone and Mac, every bot row and portrait shows the desk preview, even when the bot needs attention. The dot, VoiceOver label and menu keep the request accessible. The menu opens the waiting item. Group navigation stays the same.
