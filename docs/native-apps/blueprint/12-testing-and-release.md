# 12: Testing and release

A native rung is done when its demo is observed on a TestFlight build on BK's iPhone and Mac and the design gate passes. Tests passing is required and is never enough (D-NAT-032, D-NAT-033). This document says what each test layer proves and where it runs, how a build gets from a commit to BK's devices, and what "released" and "done" mean for a native rung.

Source baseline: botroom `origin/main` at `58213062` (2026-11-13).

## Each test layer proves one thing

The suite stays lean: no snapshot test of every view, no test that repeats another layer's proof (D-NAT-032).

| Layer | Proves | Runs where | Command |
|---|---|---|---|
| Package unit tests (Swift Testing) | Contract decoding, event routing, the transcript window, the command ledger, the stream parser and reconnect rules, faces parity, the banned-word check | MacBook, macOS destination | `agent-work run -- xcodebuild test -project apple/Botroom.xcodeproj -scheme BotroomKitTests -destination 'platform=macOS' -skipPackagePluginValidation -jobs 5` |
| Node suite additions | The contract snapshot is current, and each server change in [11](11-server-changes.md) behaves | workbox for the full suite, the VPS release pipeline on every merge | `npm test` |
| XCUITest journeys | One journey per rung per platform against a real coordinator | MacBook, iPhone 17 Pro simulator (iOS 27.0) and macOS | `agent-work run -- xcodebuild test -project apple/Botroom.xcodeproj -scheme Botroom -testPlan Journeys -destination '<platform>' -skipPackagePluginValidation -jobs 5` |
| Simulator walk | The rung's demo and key moments, used by an agent before BK's time is spent | MacBook simulator and the Mac app | Driven through the session's device tooling |
| Device walk | What a simulator cannot prove: APNs, Face ID on an action, the Dynamic Island, the passkey sheet, Tailscale off and on, haptics | BK's iPhone and Mac, TestFlight build | Rows in `docs/delivery/user-test-ledger.md` |
| Design gate | The rung looks and feels as [03](03-design-concept.md) says | Screenshots from the journeys, read by a person or an agent | D-NAT-033 |

Heavy Node runs go to workbox, the build machine formerly named Workbox, started through `ops/journeys/when-idle.mjs` so release journeys are not disturbed. They never run on BuildHost. Xcode work runs on MacBook, BK's MacBook, because it needs a Mac. Each `xcodebuild` call is one `agent-work` job with at most five workers, and waits, polling and reading results happen outside the queue.

### Package unit tests

Use `OffscreenWindow` for Mac test windows so tests leave BK's desktop usable. [Window fixture and test](../../../apple/Packages/BotroomKit/Tests/BotroomFeaturesTests/OffscreenWindow.swift).

These live under `apple/Packages/BotroomKit/Tests/` and use Swift Testing. The project's shared scheme `BotroomKitTests` runs every package test target. They run on the macOS destination only, because the package holds no iOS-only code and a macOS run is the fastest.

| Target | What it covers |
|---|---|
| `BotroomContractTests` | Every recorded fixture decodes into its generated type. The forward fixtures (below) still decode |
| `BotroomCoreTests` | `EventRouter.route` for every row of the mapping table in [01](01-architecture.md), the 60 ms coalescing, `reset`. The transcript merge and follow rules, ported from the web's own cases for `mergePage` and `syncTranscript`. The command ledger's recovery steps against a fake transport. The SSE line parser and `LiveConnection` against a scripted byte stream: the `Last-Event-ID` header, `reset`, backoff 1, 2, 5, 10 s, the 45 s idle timeout, and the 401, offline and unreachable cases, including a non-Botroom 403 (D-NAT-041) |
| `BotroomFacesTests` | Parity with the TypeScript engine within 0.5 pt (D-NAT-012), and the seed for known bot ids |
| `BotroomRoomTests` | Room parity from N11 (S512) |
| `BotroomDesignTests` | No banned word in `Localizable.xcstrings` (D-NAT-028) |

### Fixtures shared with the server

Two kinds of fixture come from the TypeScript side, and the Node suite fails when either is stale. That keeps the two languages honest without a person comparing them.

- Faces parity. `npm run faces:fixtures` writes path points and eye parameters for every body, colour and state at fixed clock times into `apple/Packages/BotroomKit/Tests/BotroomFacesTests/Fixtures/`. `npm run faces:export` writes the generated body rings into `BotroomFaces/Resources/bodies.json` and the 11 face and bubble colour swatches into `BotroomFaces/Resources/palette.json` (D-NAT-205). A Node test regenerates both in memory and compares them with the files ([06](06-faces-and-the-room.md)).
- Recorded contract responses. `npm run contract:fixtures` starts the fixture server, signs in, and records real responses into `BotroomContractTests/Fixtures/`: `state.read`, `transcript.read` pages, receipts, error envelopes for 400, 401, 404, 409 and 503, and a captured event stream with a `reset`. It also writes forward copies of each with an unknown field, an unknown event type and an unknown enum value added. The Swift tests decode both. The forward copies prove the "tolerate what is new" rule that S515 sets up. The script is run again whenever the contract snapshot changes.

### The fixture server for journeys

XCUITest journeys run against a real coordinator on the same Mac, so they cover sign-in, the event stream and receipts end to end with no live data.

- The server is `web/e2e/fixture-server.mjs`, the one the web's Playwright journeys use. It runs the real runtime with scripted inference and a seeded household of bots and history.
- It starts with `BOTROOM_SERVE_WEB=0`, so it serves the API and auth and returns 404 for the web app ([23](../../blueprint/23-application-contract.md)). `createHttpServer` reads that variable (`server.mjs:253`).
- Today the fixture fakes the access layer and has no password sign-in (`web/e2e/fixture-server.mjs:900-923`). N1 adds `FIXTURE_REAL_ACCESS=1`. It builds the real `createAccess` (`access.mjs`) on a temporary `access.sqlite` with `setupMode: 'local'` and seeds one password account, `claude@botroom.invalid`, with a password from `BOTROOM_FIXTURE_PASSWORD`. The email matches Claude's test account on the live server, so a journey reads the same on both.
- The command, run outside the queue because it is light: `PORT=4421 BOTROOM_SERVE_WEB=0 FIXTURE_REAL_ACCESS=1 BOTROOM_FIXTURE_PASSWORD=<generated> node web/e2e/fixture-server.mjs`.
- The app under test gets `http://127.0.0.1:4421` and the password through `XCUIApplication.launchEnvironment`. Use a Debug build for this iPhone test. Mac builds also allow loopback HTTP in Release (D-NAT-048). The iPhone simulator shares the Mac's loopback.

Each native rung adds one journey per platform to the `Journeys` test plan: the rung's demo minus what needs a device. The journey takes the design-gate screenshots as test attachments at iPhone 6.3-inch (402×874 pt) and a 1440×900 Mac window, light and dark, AX3 Dynamic Type on the iPhone, and Reduce Transparency on (D-NAT-033). A person or an agent reads them against [03](03-design-concept.md). Nothing compares pixels.

> Current code (N4, `feat/native-answer-cards-in-app`): the card journey runs against a synthetic account, `apple/BotroomUITests/Fixtures/answer-cards.py`, with no real coordinator. `NativeAnswerCardsTests` (iPhone simulator) presses Send with an edit, Don't send, and a changed card. `AnswerCardsRender` draws the real Mac window and `apple/scripts/capture-answer-cards-iphone.sh` captures the real iPhone app for every state, light and dark. The N4 delivery record sets each against its approved comp and lists the differences. The Mac XCUITest journey is not written: the Mac journeys need an isolated bundle, and the Mac is covered by the render and the package tests.

### Device-only checks go to the user test ledger

The simulator cannot prove six things: APNs delivery, Face ID before a notification action, a Live Activity in the Dynamic Island, the passkey sheet on the tailnet origin, the app's behaviour with Tailscale off and on, and haptics. A rung that depends on one of them is not done until it is walked on the device.

Each such check is one row in the user test ledger, which is not in this repository. The "Live release" column holds the TestFlight build, for example `1.5 (202611131402)`. Agents keep building and report the open rows at the end. Two example rows for N5:

| # | Rung | What to do | What should happen | Live release | Status |
|---|---|---|---|---|---|
| n | Native N5: lock-screen answer | Leave the Mac app in the background. From the web, ask ButlerBot for a harmless action that needs approval. Lock the iPhone. Expand the alert and choose **Don't run**. | Once previews are visible, the banner shows ButlerBot and the request text when supplied. The phone requires authentication before it sends the decision. The web card shows the refusal. | `1.5 (<build>)` from TestFlight | Released, BK walk pending |
| n+1 | Native N5: Tailscale off | Turn Tailscale off on the iPhone at home, open Botroom, then turn Tailscale on. | The line says "Can't reach Botroom. Check that Tailscale is on." The draft stays. With Tailscale on, the roster goes Live without a relaunch. | `1.5 (<build>)` from TestFlight | Released, BK walk pending |

An agent may walk a row on the live server with Claude's household account, `claude@botroom.invalid`, when the row does not need BK's own account or his face. A row that needs Face ID or BK's devices stays his.

### Check an iPhone background refresh

1. Install Household build `202612112329` or a later build with [the fix](https://github.com/bhekanik/botroom/pull/1461). Record the installed build and iOS version. Sign in and open a room.
2. Return to the Home Screen and leave Botroom in the background. Record the time. [AppDelegate](../../../apple/Botroom/AppDelegate.swift) sets the earliest start time to 15 minutes after the request. iOS chooses when to run it.
3. Check the device logs for a launch of `xyz.planetaryescape.Botroom.refresh` and its completion. If Botroom crashes, [match the report to the archive](../../../apple/README.md#trace-an-iphone-crash-during-background-refresh). If you cannot confirm that the task ran, leave the background refresh check open. A quiet return to the app does not prove the task ran.

[BotroomApp](../../../apple/Botroom/BotroomApp.swift) reads the room and what each bot's conversation missed (`RoomStore.catchUp`), then syncs shared integrations. It does this only when it has a current profile and room. Botroom reports success if the task finishes without cancellation. Check the room contents separately if you need to confirm fresh data.

### Check that a notification brings the messages

Use build `202612270051` or a later build (D-1283).

1. Open Botroom once, then return to the Home Screen. Do not swipe the app away. iOS does not wake an app that the person closed.
2. Wait two minutes, so that the app's live connection has closed. Then ask a bot for a reply from the web. Wait for its notification on the iPhone. Do not tap it.
3. Turn on Airplane Mode. Open Botroom from its icon, then open that bot.

The new message is there if a background read worked. The 15-minute background refresh can also bring it, so repeat the check if you need to be sure that the notification did it. Without Airplane Mode, the check proves nothing, because the app also reads missed messages when it opens. If the message is missing, repeat the check with Low Power Mode off before you report a fault. iOS can skip a background wake-up.

### Check a real notification on iPhone

Sign in to the same account on the web and in TestFlight. Allow notifications, use an unmuted bot and quit the Mac app. An active Mac can receive the alert instead of the phone. Leave the chat on the web before the reply arrives.

1. Ask for a reply with a distinctive first line. Lock the phone. If iOS hides previews, authenticate to read the alert. Compare its first words with the reply. Tap the body and check that the same conversation opens.
2. On a second reply, expand the alert, choose **Reply**, enter a unique phrase and tap **Send**. Authenticate if prompted. Check the web conversation for one copy of the phrase.
3. Leave an approval alert untouched on the phone. Decline the request on the web. Check Notification Centre before opening Botroom and again after the app refreshes. Record whether the alert cleared in the background, cleared after refresh or remained. A falling badge alone does not count.

For a timing comparison, record the tap and the screen together. Count frames from the tap to the first readable words in the app, then to the matching message or actionable card in the transcript. Divide each count by the recording frame rate to get seconds. If the transcript appears first, use that frame for both. Compare the same phone, network and task across builds. Report cold launches separately from returns to an open app. Keep any missed or wrong destinations in the results.

Record the build and results.

## Phase 0: the Apple accounts and two keys

Only BK can do these (Q539, which extends A6 and Q26). An agent never creates an Apple account, a key or a billing setting. Keep signing credentials outside the repo. The [release command](../../../apple/README.md#release-to-testflight) reads the App Store Connect key from an operator-managed file. See the APNs step below for the server key.

1. Apple Developer Program membership. BK's team `TEAMID1234` already signs the companion app, so the membership exists. Check that it is active on https://developer.apple.com/account under Membership details; if it lapsed, renew it at https://developer.apple.com/programs/enroll/.
2. Register the App IDs in the [release target table](01-architecture.md#the-apple-release-targets) and register the shared group. Follow the [App Group check](../../../apple/README.md#check-the-app-group-before-signing) for each release target with an App Group entitlement.
3. The App Store Connect record. At https://appstoreconnect.apple.com/apps, choose **+** then **New App**. Tick iOS and macOS, choose the bundle id above, and name it Botroom. One record with both platforms gives universal purchase (D-NAT-026).
4. The internal testers group. In the app's **TestFlight** tab, under **Internal Testing**, choose **+**, name the group "Household" and turn on automatic distribution. Add BK. The second household member first needs a role at https://appstoreconnect.apple.com/access/users (Developer is enough), then joins the group (D-NAT-038).
5. The App Store Connect API key, for uploads:
   1. Open https://appstoreconnect.apple.com/access/integrations/api. The first time, the Account Holder chooses **Request Access**.
   2. Under **Team Keys**, choose **+**. Name it "Botroom release" and give it the **App Manager** role.
   3. Download the `.p8` file. Apple offers it once.
   4. Copy the Key ID from the row and the Issuer ID from the top of the page.
   5. In 1Password, create the item "App Store Connect API key" in the Botroom vault. Put the file's text in a concealed field `private_key`, and add fields `key_id` and `issuer_id`.
   6. Delete the downloaded file.
6. The APNs auth key, for push:
   1. Open https://developer.apple.com/account/resources/authkeys/list and choose **+**.
   2. Name it "Botroom APNs" and tick **Apple Push Notifications service (APNs)**. If Apple asks for an environment, choose Sandbox & Production.
   3. Choose **Continue**, then **Register**, then **Download**. Apple offers the `.p8` once.
   4. In 1Password, create "APNs auth key" in the Botroom vault with the file's text in `private_key`, plus `key_id` and `team_id`.
   5. On the VPS, as root, create `/etc/botroom/apns/` with mode 0700. Write the key to `/etc/botroom/apns/AuthKey_<KEYID>.p8` with mode 0600.
   6. Add the four `BOTROOM_APNS_*` lines of [11](11-server-changes.md) to `/etc/botroom/botroom.env` and restart `botroom.service`.
   7. Delete the downloaded file.

Neither key ever goes into Git, a release archive, an evidence file, a chat or a log line ([28](../../blueprint/28-delivery-and-operations.md)).

## Ship the iOS and macOS builds to TestFlight

Record the source commit and run the package tests and Journeys plan before releasing. Give each its own `agent-work run` job.

Use the release command from the Mac setup guide. Pass What to Test notes that say what BK can try in the build. The script signs and exports an iOS archive with the embedded Watch app, and a separate macOS archive. After upload, verify both builds, the notes locale and the Household group. [Release command](../../../apple/README.md#release-to-testflight). [Release script](../../../apple/scripts/release.mjs).

If a fix is ready, ship it on the current rung. Review the screens that the fix changes (D-NAT-090).

## Released, then done

A native rung has the same three states as a web rung, never merged into one ([28](../../blueprint/28-delivery-and-operations.md)):

| State | Established by |
|---|---|
| Merged | The pull request is on `main`. Any server change in it is live through the normal release channel |
| Released | Both builds are `VALID` in App Store Connect and installed from TestFlight on BK's iPhone and Mac |
| Done | The rung's demo is observed on that TestFlight build on BK's devices, the user test ledger rows are walked, and the design gate passes (D-NAT-033) |

The design gate is the six items in [03](03-design-concept.md):

1. Comps before code.
2. Screenshots read against the concept.
3. Key moments used on a real iPhone and a real Mac.
4. The journeys walked across the iPhone, the Mac and the web, with the same bot in the same state.
5. Accessibility.
6. A screenshot next to Grok Bot's equivalent.

A rung whose only open items are BK's rows is "released, BK walk pending". Nobody records it as done until BK walks those rows.

The server side of a native rung is released first, through the VPS channel. The app build that depends on it comes after, because a TestFlight build must never call an operation the live server lacks. Every server change is additive (D-711), so an older app build keeps working against a newer server.

## Rollback means expiring the build and shipping the last good one

- A bad build. In App Store Connect, expire it (TestFlight, the build, **Expire Build**, or `PATCH /v1/builds/<id>` with `expired: true` through `asc.mjs`). Testers then reinstall the previous build, which TestFlight keeps installable until it expires. Record the reason in the build's release record.
- To block an unsafe build, set `BOTROOM_APPLE_MINIMUM_BUILD` on the server to the first safe build. Older builds show the update screen. The public app links to Botroom in the App Store. Household builds link to TestFlight (D-NAT-078, D-NAT-223, [11](11-server-changes.md#12-the-minimum-build-when-needed)). Expiring a build in App Store Connect gives the person no instructions.
- No good build left. Check out the last good SHA and run the [release command](../../../apple/README.md#release-to-testflight) again. It gets a new, larger build number, because App Store Connect refuses a build number it has seen.
- A server change. The VPS rollback rules apply ([28](../../blueprint/28-delivery-and-operations.md)). A server rollback that removes an operation a released build uses is refused. Because changes are additive, the previous server release still serves the older builds.

## Builds expire after 90 days

TestFlight expires a build 90 days after upload (R15). An expired build stops launching on the device. So:

- Every release record carries its expiry date.
- When the newest build on a platform is 75 days old and no rung is shipping, an agent ships a refresh build from the current `main`. It keeps the marketing version and gets a new build number. Its notes say "No changes. This build replaces one that expires on <date>."
- From April 2027, App Store Connect accepts only uploads built with the iOS 27 SDK or later. MacBook already has Xcode 27.0.
- If the 90-day cycle becomes a burden, Developer ID with Sparkle for the Mac is the recorded alternative (D-NAT-026). Changing to it needs a new decision.
