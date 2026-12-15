# 01: Architecture

Botroom's native apps are two thin clients of one server. The iPhone app and the Mac app are one multiplatform SwiftUI target built from one local Swift package, `BotroomKit`. They call only `/api/v1` and `/api/auth/*` on the coordinator (D-NAT-004). The coordinator stays the system of record. The apps keep a cached first frame, the person's drafts and a ledger of commands they sent, and nothing else.

Source baseline: botroom `origin/main` at `58213062` (2026-11-13). Every file and line cited below was read at that commit. The files cited are unchanged at `origin/main` `3f4ff9cb`.

## The whole system on one page

```
 BK's iPhone (iOS 26+)                              BK's Mac (macOS 26+)
┌──────────────────────────────────────┐          ┌──────────────────────────────────────────┐
│ Botroom.app                          │          │ Botroom.app (App Sandbox)                │
│  scenes · BotroomFeatures · stores   │          │  main window · menu bar · quick panel    │
│  LiveConnection actor (foreground)   │          │  LiveConnection actor (while running)    │
├──────────────┬────────────┬──────────┤          ├───────────────────┬──────────────────────┤
│ Botroom      │ Botroom    │ Botroom  │          │ BotroomNotification│ BotroomShare (N6)   │
│ Notification │ Share (N6) │ Live     │          │ Service (N5)       │                     │
│ Service (N5) │            │ Activity │          │                    │                     │
│              │            │ (N10)    │          │                    │                     │
└──────┬───────┴─────┬──────┴────┬─────┘          └─────────┬──────────┴──────────┬──────────┘
       │  BotroomKit: Contract · Core · Faces · Room · Design · Features (one local package)
       │  Keychain access group (session) · app group container (face stills, share inbox)
       ▼                                                     ▼
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│ Tailscale app, VPN On Demand, on every device (D-NAT-025)                                 │
└──────────────────────────────────────────┬───────────────────────────────────────────────┘
                                           │ HTTPS, tailnet only
                                           ▼
                 Caddy  botroom.example.com    tailnet devices only, 403 to everything else
                                           │
                 Tailscale Serve  <vps>.<tailnet>:8443
                                           │
                                           ▼
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│ coordinator  127.0.0.1:4310  (server.mjs)                                                 │
│   /api/auth/*        Better Auth 1.7.14 behind the access.mjs allow-list                  │
│   /api/v1/*          Hono contract (server/http/app.ts), JSON envelopes                          │
│   /api/v1/events     SSE invalidations, id EPOCH:CURSOR, ping 15 s                         │
│   push               web push (push.ts) + APNs sender (@parse/node-apn, N5)              │
│   app.sqlite · pi.sqlite · access.sqlite                                                  │
└──────────────────────────────────────────┬───────────────────────────────────────────────┘
                                           │ HTTP/2, token auth (.p8), topic xyz.planetaryescape.Botroom
                                           ▼
                      APNs  api.push.apple.com (TestFlight)  ·  api.sandbox.push.apple.com (Debug)
                                           │
                       ┌───────────────────┴───────────────────┐
                       ▼                                       ▼
            iPhone: alerts, liveactivity (N10)           Mac: alerts
```

The reach facts come from the live deployment. Caddy answers only tailnet devices since 2026-11-12 and returns 403 to everything else, the home network included (`docs/deployment.md:52`). So every device needs Tailscale on, even at home. The coordinator binds `127.0.0.1:4310` only ([28](../../blueprint/28-delivery-and-operations.md)). APNs is the one path that does not need the tailnet: a push goes from the VPS to Apple to the device. Acting on a push still needs the tailnet.

## Why this shape

1. **Native Swift and SwiftUI, not a cross-platform stack** (D-NAT-001, BK). Rejected: Expo with a shared TypeScript core (D-107), a Capacitor or WebView wrapper, Electron on the Mac (Grok Bot's choice, and ChatGPT's in July 2026, which reviewers called slow), and Mac Catalyst. D-107's argument was drift between two codebases. Generated contract types (D-NAT-005) and parity fixtures for faces (D-NAT-012) answer it.
2. **One multiplatform app target for iPhone and Mac** (D-NAT-002, D-NAT-008). One bundle id gives one APNs topic and one App Store Connect record with universal purchase (D-NAT-026). Rejected: Catalyst, where `#if os(iOS)` is true on the Mac and the Mac gets an iPad app's chrome. Rejected: two app targets with two bundle ids, which means two APNs topics and two records for no gain. iPad is deferred, not rejected (D-NAT-002).
3. **The code lives in the botroom repo under `apple/`** (D-NAT-008). A server change, the contract snapshot and the app change land in one pull request. One issues folder and one release record cover all of them. Rejected: a separate repo, where the contract drifts and every change needs two pull requests. The project file is generated by XcodeGen from `apple/project.yml`, BK's house pattern from the companion app, because a text spec merges cleanly and a hand-kept `project.pbxproj` does not (D-NAT-075). Rejected: Tuist, a second tool for no gain over that pattern.
4. **Types and the client are generated from the server's own OpenAPI document** (D-NAT-005). Rejected: hand-written `Codable` types, which drift. Rejected: fetching `/api/v1/openapi.json` at build time, which needs a sign-in and a network. Rejected: Quicktype from zod.
5. **One event-stream actor per account, written by us** (D-NAT-006). The resume header `EPOCH:CURSOR` and the foreground rule are Botroom's own. The libraries we checked do not resume with `Last-Event-ID` reliably. `mattt/EventSource`'s parser is the kept alternative for the line parsing.
6. **A few `@Observable` stores, no TCA, no SwiftData** (D-NAT-007). The server is the system of record. Events invalidate and reads fetch bodies (D-055). TCA solves no problem we have here. SwiftData or Core Data would be a second database that disagrees with the first.
7. **Minimum iOS 26.0 and macOS 26.0** (D-NAT-009). Liquid Glass and the current SwiftUI APIs need 26. Rejected: 27 as the minimum, which excludes 26 devices for no gain. Rejected: 18, which has no glass.
8. **Swift 6 language mode, main-actor by default only where views live** (D-NAT-010). The UI modules default to `MainActor`. The contract, core, faces and room modules are nonisolated with explicit actors, so their maths and I/O never run on the main thread by accident.
9. **UIKit places the iPhone transcript; Textual renders message text** (D-NAT-016, D-NAT-017, D-NAT-133). Long-message scrolling failed on the iOS 26.1 simulator. The iPhone uses `UICollectionView` with the existing SwiftUI rows in `UIHostingConfiguration`. The Mac keeps the `LazyVStack` that passed its S501 prepend check (D-NAT-117).
10. **Direct APNs from the coordinator with `@parse/node-apn`** (D-NAT-021). Rejected: Firebase or Expo push, a third-party processor of the household's metadata. Rejected: a hand-written HTTP/2 client while a maintained library exists. Doc 25's `node:http2` fallback stays only for the case where `@parse/node-apn` fails the repo's dependency checks.
11. **Reach is the Tailscale app, not an embedded tailnet node** (D-NAT-025). Rejected: Tailscale Funnel or any public exposure (deployment decision 2026-11-12). TailscaleKit stays the alternative to spike if a household member cannot run the Tailscale app.
12. **The Mac app is a client, never a computer or a worker** (D-NAT-031, D-041). It never holds Botroom Helper's privacy grants and has its own bundle id. Rejected: merging it with Botroom Helper, which would make a UI process responsible for Full Disk Access and tie client releases to worker releases.

## What each process owns

| Process | Owns | Never does |
|---|---|---|
| Botroom.app (iPhone) | The session in the Keychain, the stores, the event stream while in the foreground, drafts, the command ledger, notification actions | Run a bot's computer (D-041), hold a stream in the background, send a command it did not record first |
| Botroom.app (Mac) | The same, plus the menu bar extra, the quick panel, bot windows and launch at login (D-NAT-023) | Hold privacy grants for a worker (D-NAT-031) |
| BotroomNotificationService | Turning a push into a communication notification with the bot's face, a still the app rendered into the app group (D-NAT-036, D-NAT-067) | Drawing a face, any network call, any text beyond the payload's fixed words and bot name |
| BotroomShare | Handing a shared item to the app's composer for one bot (S508) | Sending a message (D-NAT-024) |
| BotroomLiveActivity | Showing per-bot stills from the app's engine (D-NAT-067) for the content state (N10) | Running the face engine, any network call |
| Coordinator | Every decision: who may act, who is told, what an event means, what a receipt proves | Trust anything a client says about the account |

The client and server split follows the main contract ([23](../../blueprint/23-application-contract.md)). The server decides authority, receipts and who gets a push. The client owns presentation, cache reconciliation, drafts and reconnects.

### Lifecycle

On the iPhone, launch reads the active connection profile and draws the cached roster on the first frame. Then the app reads `state.read`, takes `meta.epoch` and `meta.cursor` from it, and opens the stream with that position. When the scene goes to the background, the app cancels the stream. When it comes back, it reconnects with the last cursor. A notification action launches the app in the background. The app reads the session from the Keychain, reads the card, answers it and ends. It opens no stream.

On the Mac, the stream stays open while the app runs, including when another app is frontmost, because the menu bar face is a live surface (D-NAT-046). The stream closes when the Mac sleeps and reopens on wake. Launch at login uses `SMAppService.mainApp`, so the Mac needs no helper target.

## BotroomKit modules and their dependency rules

The native build gets its package dependencies from [Package.swift](../../../apple/Packages/BotroomKit/Package.swift) and its app and extension dependencies from [project.yml](../../../apple/project.yml).

Keep generated contract types independent of app code. Keep face rendering independent of the contract so parity tests can run without a server. The app renders the faces that extensions use, because the extensions have tight memory and time limits (D-NAT-067, D-NAT-155).

Keep colours and controls separate from server data. Stores own state, and screens own presentation (D-NAT-008).

## The Apple release targets

Bundle IDs follow D-NAT-077 on team `TEAMID1234`. XcodeGen generates the project from [apple/project.yml](../../../apple/project.yml). The iOS archive embeds the Watch app, which embeds the Watch widget extension.

| Target | Bundle id | Platforms | Entitlements | Capabilities and Info.plist keys |
|---|---|---|---|---|
| `Botroom` | `xyz.planetaryescape.Botroom` | iOS 26, macOS 26 | Push: `aps-environment` on iOS, `com.apple.developer.aps-environment` on macOS. From N5: `com.apple.security.application-groups` = `group.xyz.planetaryescape.Botroom`, `com.apple.developer.usernotifications.time-sensitive` (D-NAT-043), `com.apple.developer.usernotifications.communication` (D-NAT-036). macOS also: `com.apple.security.app-sandbox`, `com.apple.security.network.client`. macOS from N6: `com.apple.security.files.user-selected.read-write` (Attach Files… and Save… from Library), `com.apple.security.device.audio-input`. No camera on macOS: the Mac attaches by picker, drag and paste (D-NAT-073) | Push Notifications, App Groups, Time Sensitive Notifications, Communication Notifications. `CFBundleURLTypes` scheme `botroom`. `NSUserActivityTypes` lists `INSendMessageIntent`. `ITSAppUsesNonExemptEncryption` = NO. From N6: `NSMicrophoneUsageDescription`, and `NSCameraUsageDescription` on iOS only. From N10: `NSSupportsLiveActivities` = YES. iOS from N12b: `UIBackgroundModes` = `voip`, `audio`, used only for a CallKit call (D-NAT-097). No Associated Domains (D-NAT-011) |
| `BotroomNotificationService` | `xyz.planetaryescape.Botroom.NotificationService` | iOS, macOS | App group. Keychain group not needed: it makes no network call | `NSExtensionPointIdentifier` `com.apple.usernotifications.service`. `NSUserActivityTypes` lists `INSendMessageIntent` |
| `BotroomNotificationContent` | `xyz.planetaryescape.Botroom.NotificationContent` | iOS | No App Group entitlement | Expanded notification content for approval, policy, setting, question, reply and open categories |
| `BotroomWidgets` | `xyz.planetaryescape.Botroom.Widgets` | iOS, macOS | App Group, macOS sandbox | Needs You and Bots widgets. The iOS widget bundle also includes Live Activities and Control Centre controls |
| `BotroomShare` | `xyz.planetaryescape.Botroom.Share` | iOS, macOS | App Group, macOS sandbox | Share extension with a typed activation rule and `INSendMessageIntent` support |
| `BotroomWatch` | `xyz.planetaryescape.Botroom.watchkitapp` | watchOS 26 | App Group | Watch companion with the `botroom-watch` URL scheme |
| `BotroomWatchWidgets` | `xyz.planetaryescape.Botroom.watchkitapp.Widgets` | watchOS 26 | App Group | Watch complications |
| `BotroomUITests` | `xyz.planetaryescape.BotroomUITests` | iOS | None | XCUITest journeys ([12](12-testing-and-release.md)) |

Check each App ID with an App Group entitlement before signing a release. [Portal and signing steps](../../../apple/README.md#check-the-app-group-before-signing).

The macOS release entitlements use the same `group.` identifier as iOS. An archive and upload establish signing and distribution. Run the share and widget flows on a TestFlight install to check that the group works on the device.

## UI code runs on the main actor, and the core uses explicit actors

The apps use the Swift 6 language mode with complete concurrency checking (D-NAT-010).

- `BotroomDesign`, `BotroomFeatures` and the app target default to `MainActor` isolation. In the Xcode targets this is `SWIFT_DEFAULT_ACTOR_ISOLATION = MainActor`. In `Package.swift` it is `.defaultIsolation(MainActor.self)` on those two targets.
- `BotroomContract`, `BotroomCore`, `BotroomFaces` and `BotroomRoom` are nonisolated. A type in them that needs isolation says so explicitly.
- Every target turns on approachable concurrency: `SWIFT_APPROACHABLE_CONCURRENCY = YES` in Xcode, and the upcoming features `NonisolatedNonsendingByDefault` and `InferIsolatedConformances` in the package. A nonisolated async function then runs on its caller's actor unless it is marked `@concurrent`.
- The four stores are `@MainActor @Observable final class`. They live in `BotroomCore` with an explicit `@MainActor`, so views read them without hops.
- `LiveConnection` is an `actor`, one per signed-in account. It hands parsed events to the main actor through an `AsyncStream`.
- JSON decoding of a transcript page, a snapshot or a search result runs in a `@concurrent` function. A 200-entry page decoded on the main actor drops frames.
- `DiskStore` is an `actor` per account partition. It serialises every file write, and each write is atomic (`Data.write(options: .atomic)`).
- A view's task cancels its reads when the view goes away. A command's POST is never cancelled by navigation. The command ledger owns it in an unstructured task until the response or the recovery read settles it, because a cancelled POST is an outcome nobody knows.
- The face clock runs on the main actor and drives every visible face from one `TimelineView(.animation)` schedule. The maths it calls is nonisolated and pure ([06](06-faces-and-the-room.md)).

## Four stores hold the state, and events only invalidate it

State is four `@Observable` stores plus one connection actor and one router (D-NAT-007). Each store holds what the server last said and the client's own pending work. None holds a second opinion about the server's state.

| Store | Holds | Reads it uses |
|---|---|---|
| `AccountStore` | The one connection profile (D-NAT-050), the session state (signed in, session ended), the connection state (Live, Reconnecting, Offline, Unreachable, Signed out), the capabilities list, the device registration | `/api/auth/sign-in/email`, `capabilities`, `devices.register` (N5) |
| `RoomStore` | The roster: each bot's name, face spec, activity, desk `chatId`, last line, time and unread mark, plus groups and the sidebar order | `state.read` |
| `ConversationStore` | One per open bot. The `TranscriptWindow`, the live reply document, the desk's pending card, the composer's sends in flight | `desk.open`, `transcript.read`, `state.read?chat=`, `approval.read` |
| `NeedsYouStore` | The attention counts, the items, the badge number, and `catchingUp` after a reconnect | `attention.read` ([24](../../blueprint/24-attention-and-notifications.md)) |

`AccountStore` creates one `LiveConnection` and one `EventRouter` for the active account and tears them down on sign-out. The app keeps at most three `ConversationStore`s alive, the open one and the two most recent, so going back and forth between two bots does not refetch.

### EventRouter

`EventRouter` has two parts. `route(_ event: LiveEvent) -> [Effect]` is a pure function, tested without a server. An executor on the main actor applies the effects. The mapping mirrors the web's `applyLiveEvent` (`web/src/live/live-events.ts:28-95`), adapted to the v1 stream, which carries ids in `resources` (`server/application/events.ts:31-36`).

| Event type | Resources | Effect |
|---|---|---|
| `bot.activity` | `botId` | `RoomStore` patches that bot's activity at once from `data.activity`, with no fetch, so the face changes within a frame. Without `data.activity`, it queues the coalesced roster read (D-NAT-049) |
| `progress` | `chatId` | If that conversation is open and Nerd view is on, set its tool line from `data.tool`. Otherwise nothing |
| `transcript.appended`, `transcript.live` | `chatId` | If that conversation is open, follow the transcript (below). If not, mark its cached window stale so the next open reads it |
| `cards.changed` | `chatId` | If that conversation is open, read its snapshot (`state.read?chat=`) for the pending card. The attention count changes through `attention.changed` |
| `jobs.changed` | `chatId`, `jobId` | If that conversation is open, read its snapshot. If its bot's Computer view is open, read that too |
| `chat.updated` | `chatId`, `botId` | Queue the coalesced roster read |
| `attention.changed` | none | Queue the coalesced attention read |
| `workers.changed` | none | Queue the coalesced roster read. Read an open Computer view |
| `dream.changed` | `botId`, `runId` | Queue the coalesced roster read. Read an open bot profile |
| `settings.changed` | none | Queue the coalesced read of the account settings the app shows (Nerd view) |
| `group.updated` | `groupId` | Queue the coalesced roster read. Read that group's conversation if it is open |
| `reset` | none | Store the new cursor. Mark every held transcript window untrusted, then read the roster, the attention list and every open conversation's full snapshot |
| anything else | any | Nothing. Count it once per type per launch in `os_log` |

The coalesced reads wait 60 ms, as the web does (`SOON_MS` in `web/src/live/live-events.ts:113`). A run's end publishes `chat.updated` and `attention.changed` together, and one timer turns both into one roster read and one attention read. Each event in the window adds to a set of dirty reads. When the timer fires, the executor runs each dirty read once.

A read that is already in flight is not cancelled. The executor marks it to run once more when it lands, as the web's `followUp` does (`web/src/live/live-events.ts:120-136`). Cancelling would starve the read under a burst of events.

### Following the live reply

The live reply follows the web exactly (D-NAT-018). It is a port of `syncTranscript` in `web/src/transcript/transcript-window.ts:154-205`:

1. One forward read per conversation at a time. An event that arrives during a read sets an `again` flag.
2. Starts are at least 250 ms apart.
3. The read is `transcript.read` with `after` = the last held entry id.
4. If the page does not start right after the held run (`page.window.start != held.start + held.count`), the held run is untrusted. The store takes one full snapshot.
5. If the page says `hasLater` and brought entries, read again at once. If `again` is set, read again after the gap.
6. The live document from a response that started later wins over one that started earlier (`takeDocs`, `transcript-window.ts:68-76`), so a stale response never brings back a finished reply.

Older pages use `before` = the first held entry id, and the same continuity check (`loadEarlier`, `transcript-window.ts:108-121`). Merging is a union by position, ported from `mergePage` (`transcript-window.ts:48-66`).

### Catching up after a drop

After the stream reopens following a drop, the open conversation's `DecisionCard` stays disabled until that conversation's snapshot read lands. A card answered against the state from before the drop could decide on a stale revision. This is the web's `catchingUp` rule (D-615, `web/src/live/live.tsx:66-74`).

## Every request follows the same transport rules

Every request goes through one `Transport` in `BotroomCore`. It wraps the generated client's `URLSession` transport. The rules come from the main contract ([23](../../blueprint/23-application-contract.md)) and doc 25's API rules (B2 in the ledger).

1. **No `Origin` on `/api/v1`.** The server rejects only a mismatched `Origin` (`server.mjs:486`). URLSession sends none.
2. **Send `Origin` on every `/api/auth/*` POST.** Better Auth 1.7.14 refuses an auth POST with no `Origin` or `Referer` with `MISSING_OR_NULL_ORIGIN` (`node_modules/better-auth/dist/api/middlewares/origin-check.mjs:96-111`). S518 showed on 2026-11-13 that the live server refuses sign-in without it too, not only the cookie-bearing sign-out. So sign-in, sign-out and N9's code exchange send `Origin` equal to the profile's origin exactly (D-NAT-076).
3. **The cookie comes from the Keychain.** The transport sets a `Cookie` header from `StoredSession` ([02](02-data-model.md)) on every request to the profile's origin. The session configuration sets `httpCookieStorage = nil` and `httpShouldSetCookies = false`. The shared cookie jar is an unencrypted file, and it could send the cookie somewhere the app did not choose.
4. **Requests go to the profile's origin only, and redirects are refused.** The transport's task delegate returns `nil` for every redirect. The headless client does the same (`redirect: 'error'`, `scripts/examples/headless-chat.ts:41` (read at `9d27f333`; deleted in rung 2c)). A redirect could carry the cookie to another host.
5. **A fixed `User-Agent`.** `Botroom/<marketing version> (<iPhone|Mac>; <iOS|macOS> <version>)`. Better Auth stores it on the session (`userAgent`, `node_modules/@better-auth/core/dist/db/get-tables.mjs:128`), and the web's Devices list names the device from it (N9, [11](11-server-changes.md)).
6. **JSON in and out.** `Accept: application/json` on reads. A POST sends `Content-Type: application/json` exactly, because v1 refuses anything else with 415 (`server/http/app.ts:132`). The client checks the 32,000-character text limit and the 64 KiB body limit before it sends, so a 413 is never the first sign.
7. **Tolerate what is new.** Unknown response fields are ignored. Unknown event types are ignored. An added enum value must not fail decoding. S515 checks that the generated types meet this.
8. **Never invent a retry.** A read may retry on a network failure with the backoff below. A command (`chat.submit`, `approval.decide`, `run.stop`, `desk.open`) is never resent by the app on its own (D-136, D-392). The person resends a failed message with the same `operationId` and unchanged words, and only for a transient failure.
9. **Record the command before the POST.** The app writes the `operationId` and the exact body to the command ledger before the first byte goes out ([02](02-data-model.md)). The headless client does the same (`scripts/examples/headless-chat.ts:69-71`).
10. **An unknown outcome is a read, not a resend.** On `503 outcome_unknown`, `500 internal` (which always says `outcome: unknown`, `server/http/app.ts:69`), a timeout or a lost connection after the request left, the app calls `operation.read` with the same id (D-050). The message shows "Checking whether your last message went through…" until the read settles it ([05](05-the-conversation.md#sending-is-fast-on-screen-and-honest-about-the-server)).
11. **Error codes decide, never prose.** `401 auth_required` means the sign-in ended: delete the cached roster, conversations and faces, keep drafts and the ledger, and show Signed out (D-NAT-051). `409 idempotency_conflict` means read the receipt. `422` shows the domain sentence. `429` honours `Retry-After` on reads only. The client branches on `error.code` ([23](../../blueprint/23-application-contract.md)).
12. **A response that is not Botroom's means Botroom was not reached** (D-NAT-041). Caddy answers a device off the tailnet with 403 (`docs/deployment.md:52`). A response at any status without Botroom's JSON envelope (`{data, meta}` or `{error:{code, …}}`) is a proxy's answer. The app shows Unreachable with the Tailscale sentence, never "not allowed" and never "signed out".
13. **One stream per account, and only in the foreground on the iPhone.** The Mac keeps it while the app runs (D-NAT-046). The extensions never open one.
14. **Reconnect with backoff 1, 2, 5, 10 s** (D-NAT-006, `BACKOFF_MS` in `web/src/live/live.tsx:13`). The tenth second repeats. The server's `retry: 3000` line is ignored, because the client owns the reconnect, as the web does (`web/src/live/live.tsx:6-10`). **Retry now** reconnects at once and resets the attempt count. A path change from unsatisfied to satisfied (`NWPathMonitor`) reconnects at once.
15. **Tell 401, offline and unreachable apart.** The web probes the stream URL and reads only the status (`web/src/live/live.tsx:17-31`). The native stream request gets its status line before the body, so it needs no separate probe. A Botroom 401 means Signed out. A failed connection while `NWPathMonitor` reports no path means Offline. A failed connection, timeout or non-Botroom answer while the path is up means Unreachable. A dropped stream that had been Live shows Reconnecting until the next attempt fails, then Unreachable.
16. **Timeouts.** Reads 30 s. Commands 30 s, after which the outcome is unknown and rule 10 applies. The stream treats 45 s with no bytes as a dead connection, because the server pings every 15 s (`server/http/events.ts:37-41`).

### The stream handshake

The order is fixed, because the wrong order loses events silently ([23](../../blueprint/23-application-contract.md)):

1. Read `state.read`. The server captures the feed position before it reads the snapshot (`server/http/app.ts:78`) and returns it as `meta.epoch` and `meta.cursor`.
2. Open `GET /api/v1/events` with `Last-Event-ID: <epoch>:<cursor>`.
3. The server replays every event after that position, or sends one `reset` if the position is too old, ahead or from another epoch (`events.ts:52-59`, `server/application/events.ts:19-20`).
4. Each event's `id:` line is the new position. `LiveConnection` keeps it in memory and sends it on the next reconnect.

The position lives in memory only. A cold launch always reads a fresh snapshot, so a stored cursor would save nothing.

## Swift types come from a checked-in contract snapshot

[The contract exporter](../../../scripts/export-contract.ts) writes the checked-in Swift OpenAPI snapshot. It adapts the server contract so installed apps tolerate fields and cases from a newer server (D-NAT-109, S515). [The snapshot test](../../../test/scripts/contract-snapshot.test.ts) rejects drift.

[The generator configuration](../../../apple/Packages/BotroomKit/Sources/BotroomContract/openapi-generator-config.yaml) is the source for Swift generation settings. Pass `-skipPackagePluginValidation` in unattended Xcode builds so the plugin can run without a prompt.

The event stream's body is `text/event-stream` (`server/http/app.ts:49`). `LiveConnection` reads it with `URLSession.bytes(for:)` and decodes lines with `swift-openapi-runtime`'s server-sent-events decoder (D-NAT-006). Each event's `data` decodes into the generated `Invalidation` type, which the server must register in the document first ([11](11-server-changes.md)).

The pipeline lands in N1, not F1, because F1 calls no generated operation (D-NAT-079). S515 runs before N1 and checks that the generator builds from the real document: dotted operation ids, the recursive `JsonValue`, discriminated unions, and the forward-compatibility rule for enums.

## Files on the device are partitioned by server and account

Every path that holds account data is partitioned by origin and account. The partition key is the first 32 hex characters of `SHA-256("<origin>\n<accountId>")`. It keeps paths free of email addresses and ids, and two accounts can never share a directory ([02](02-data-model.md)).

```
<app container>/Library/Application Support/Botroom/      excluded from backup
  profiles.json                      the connection profiles, no secrets
  accounts/<partition>/
    roster.json                      SnapshotCache: roster and attention count
    conversations/<chat key>.json    SnapshotCache: one TranscriptWindow tail each
    drafts/<bot key>.json            Draft, one per bot
    operations.json                  PendingOperation ledger
    device.json                      DeviceRegistration (N5)

<app container>/Library/Caches/Botroom/<partition>/
  images/<sha256>                    decoded transcript images
  resources/<resource id>            Library files and attachments for Quick Look (N6)

<app group container: group.xyz.planetaryescape.Botroom>/      from N5
  active.json                        the active partition key, for the extensions
  faces/<partition>/index.json       each bot's name, sha256(botId), roster order and colour, for the share extension (N6)
  faces/<partition>/<sha256(botId)>-<pose>-<light|dark>.png   stills the app renders for the extensions (D-NAT-067)
  share-inbox/<partition>/<id>/      shared items staged for a bot's composer, deleted after 24 h (N6, S524, D-NAT-107)

Keychain, access group <TeamID>.xyz.planetaryescape.Botroom.shared
  service xyz.planetaryescape.Botroom.session, account "<origin>|<accountId>"
```

On the Mac the app container is `~/Library/Containers/xyz.planetaryescape.Botroom/Data/`. Files under Application Support are written with iOS data protection `completeUntilFirstUserAuthentication`, so the notification action handler can read them after the first unlock. Application Support is excluded from backup with `isExcludedFromBackup`, because a restored device must sign in again rather than inherit a cache. The snapshot lives in Application Support rather than Caches, because the system may purge Caches and the first frame would then be empty.

Two settings are per device and live in `UserDefaults.standard`: Appearance (Follow system, Light, Dark, Q25) and the Mac's quick panel shortcut. Everything else is the server's.

## Build settings live in xcconfig files

Settings live in `.xcconfig` files, never in `apple/project.yml`'s target settings, so the spec changes only when a target changes (D-NAT-008, D-NAT-075). The spec names the files with `configFiles`, as the companion app's does.

```
apple/Config/
  Base.xcconfig            every target: team, deployment targets, Swift settings
  Debug.xcconfig           #include "Base.xcconfig"; Debug-only values
  Release.xcconfig         #include "Base.xcconfig"; Release-only values
  Version.xcconfig         MARKETING_VERSION per rung (D-NAT-026)
  App.xcconfig             the app target's bundle id, entitlements, Info.plist
  NotificationService.xcconfig · Share.xcconfig · LiveActivity.xcconfig · UITests.xcconfig
```

| Setting | Value | Reason |
|---|---|---|
| `IPHONEOS_DEPLOYMENT_TARGET`, `MACOSX_DEPLOYMENT_TARGET` | `26.0` | D-NAT-009 |
| `SUPPORTED_PLATFORMS` | `iphoneos iphonesimulator macosx` | One multiplatform target (D-NAT-008) |
| `SUPPORTS_MACCATALYST` | `NO` | A native Mac destination, not Catalyst (D-NAT-001) |
| `TARGETED_DEVICE_FAMILY` | `1` | iPhone only on iOS. iPad is deferred (D-NAT-002) |
| `SWIFT_VERSION` | `6.0` | Swift 6 language mode (D-NAT-010) |
| `SWIFT_DEFAULT_ACTOR_ISOLATION` | `MainActor` on the app and UI targets | D-NAT-010 |
| `SWIFT_APPROACHABLE_CONCURRENCY` | `YES` | D-NAT-010 |
| `CODE_SIGN_STYLE` | `Automatic` | Signing through the App Store Connect API key in `apple/scripts/release.mjs` (D-NAT-026) |
| `DEVELOPMENT_TEAM` | `TEAMID1234`, BK's team (D-NAT-077) | Not a secret. the companion app uses the same team |
| `ENABLE_USER_SCRIPT_SANDBOXING` | `YES` | Build scripts cannot read outside their inputs |
| `BOTROOM_APNS_ENVIRONMENT` | `sandbox` in Debug, `production` in Release | Copied into Info.plist as `BotroomAPNsEnvironment`. `devices.register` sends it, so the server picks the APNs host ([11](11-server-changes.md)) |
| `BOTROOM_ALLOW_LOOPBACK_HTTP` | `YES` in Debug, `NO` in Release | D-NAT-048 |
| `INFOPLIST_FILE` | `Info-Debug.plist` in Debug, `Info.plist` in Release | Only Debug carries `NSAllowsLocalNetworking`, for the loopback fixture server. Release keeps App Transport Security at its default |

The package's `Package.swift` uses `swift-tools-version: 6.2`, `platforms: [.iOS(.v26), .macOS(.v26)]` and `.swiftLanguageMode(.v6)` for every target.

The build Mac, MacBook (BK's MacBook), had Xcode 27.0 (27A266a) and Swift 6.4 on 2026-11-13, with iOS 26.1 to 27.0 simulator runtimes. Builds use the current Xcode with the 27 SDK (D-NAT-009). From April 2027 App Store Connect accepts only uploads built with the iOS 27 SDK or later.
