# Botroom for iPhone and Mac

The Mac app runs without Node.js. To install the optional [command-line tool](../docs/cli.md), open **Settings → Computers → Terminal** in your server’s web app. Installing the tool leaves computer access off. **Use this Mac** starts a separate pairing process.

The native apps, built in Swift and SwiftUI from one multiplatform target. The plan is the
[native-apps blueprint](../docs/native-apps/blueprint/README.md). The apps sign in with a password or passkey, show the bot roster, run direct and group conversations, answer decision cards, and open the Room, voice mode, live computer screens, bot profile tabs, and native Settings, Safety, and Skills screens with `ConfirmSheet` confirmations for destructive actions.
The Mac also has a menu bar face and quick panel. Closing the main window keeps its live updates running.

Settings → Appearance offers Follow system, Light and Dark. The choice stays on this device across relaunch and account changes.
See [the Appearance check](../docs/native-apps/appearance.md) for the open-sheet reset journey and current proof limits.

Recently opened conversations remain readable after relaunch while offline.
The [offline-history guide](../docs/native-apps/offline-conversations.md) explains retention, account cleanup and verification.

## Build and run

You need Xcode 27 and XcodeGen (`brew install xcodegen`). The Xcode project is generated, not committed
(D-NAT-075).

```sh
cd apple
xcodegen generate
open Botroom.xcodeproj        # run the Botroom scheme on an iPhone Simulator or My Mac
```

Use HTTPS for your server. If Botroom runs on the same Mac, you can also use
`http://localhost:4310`. On iPhone, only Debug builds allow HTTP for a local test server (D-NAT-048).

## Test

```sh
cd apple/Packages/BotroomKit
agent-work run -- swift test --jobs 5
```

A Mac test never puts a window on the visible screen. Every test window is an `OffscreenWindow`, which is far off screen, transparent and ignores the mouse.
`MacConversationDesignRender` and `ANSWER_FIELD_KEYS` need the real screen. They are off by default: run them only when nobody uses the Mac.

`ConversationViewportTests` renders the full Mac conversation with an empty or multiline composer.
To save its images, run this from the package directory:

```sh
CONVERSATION_VIEWPORT_SNAPSHOTS=/tmp/botroom-viewport agent-work run -- swift test --jobs 5 --filter ConversationViewportTests
```

`LiveTranscriptCheck` reads a real conversation in pages of four and compares it with one whole read. It runs only
with `BOTROOM_LIVE_ORIGIN`, `BOTROOM_LIVE_COOKIE` (the session cookie's value) and `BOTROOM_LIVE_CHAT` set.
`CONVERSATION_PREVIEW=<a transcript.read reply saved as JSON> swift test --filter ConversationPreviewRender` draws that
conversation at iPhone and Mac width, light and dark, to `apple/.build/conversation-preview-*.png`.

`LiveComposerCheck` creates a probe bot, loses one real send response, and recovers the operation without another POST.
It also checks the growing reply, steering and Stop, then deletes its probe bot and signs out.
Run it only with the test account file:

```sh
N2B_LIVE_ACCOUNT_FILE=/path/to/test-account.json agent-work run -- swift test --package-path apple/Packages/BotroomKit --jobs 5 --filter LiveComposerCheck
```

The file contains `origin`, `email` and `password`. The test never prints those values.
The composer and recovery checks run with `agent-work run -- swift test --package-path apple/Packages/BotroomKit --jobs 5`.

Run the native Event Triggers store suite directly:

```sh
agent-work run -- swift test --package-path apple/Packages/BotroomKit --jobs 5 --filter BotWebhooksStoreTests
```

`BotWebhooksStoreTests` checks Composio catalog decoding, webhook creation with one-time secret return, revision-checked edits with explicit `null` filter clearing, secret rotation, test-capture, delivery inspection, replay (`/api/v1/webhook-deliveries/:deliveryId/replay`), deletion, and `401` sign-out handling.

### Check search

`search.py` is a synthetic account with one long conversation, a waiting card far up and a record of every kind. From `apple/`, with a simulator booted:

```sh
python3 BotroomUITests/Fixtures/search.py --port 35911 &
TEST_RUNNER_BOTROOM_NATIVE_SEARCH_CHECK=1 TEST_RUNNER_BOTROOM_NATIVE_SEARCH_ORIGIN=http://127.0.0.1:35911 \
  xcodebuild test -project Botroom.xcodeproj -scheme Botroom -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
  -only-testing:BotroomUITests/NativeSearchTests -skipPackagePluginValidation CODE_SIGN_IDENTITY=-
```

`SearchMacTests` checks the palette keys and the Mac landings. With `SEARCH_RENDER_OUTPUT=/tmp/search`, it writes the Mac window in each state.

### Check attachments

`native-attachments.py` is a synthetic account that can lose an upload's reply or a send's reply. From `apple/`, with the
`Botroom` scheme built for testing:

```sh
python3 BotroomUITests/Fixtures/native-attachments.py --port 35891
TEST_RUNNER_BOTROOM_NATIVE_ATTACHMENTS_CHECK=1 TEST_RUNNER_BOTROOM_NATIVE_ATTACHMENTS_ORIGIN=http://127.0.0.1:35891 \
  agent-work run -- xcodebuild test -project Botroom.xcodeproj -scheme Botroom -jobs 5 -skipPackagePluginValidation \
  -destination 'platform=iOS Simulator,name=iPhone 17,OS=26.4' -only-testing:BotroomUITests/NativeAttachmentsTests
```

Add `TEST_RUNNER_BOTROOM_NATIVE_ATTACHMENTS_OUTPUT=<folder>` to keep the iPhone captures. `ATTACHMENTS_OUTPUT=<folder> swift test
--filter AttachmentsRender`, from the package directory, writes the Mac window in every attachment state.

### Check first-launch server onboarding

Set `SIMULATOR_ID` to a disposable iPhone simulator’s UDID. `FirstLaunchOnboardingUITests` resets its sign-in and checks the address, QR scanner, HTTPS validation and browser setup instructions. It then checks sign-in, data sharing and **Settings → Switch server**. The last fixture asks for a newer build. The test checks that the update screen offers **Open App Store** and keeps Home closed. Keep signing on so the Keychain works. Start these fixtures in a dedicated shell from `apple/`.

```sh
python3 BotroomUITests/Fixtures/native-bot-list.py --onboarding tailscale --port 35941 & tailscale_pid=$!
python3 BotroomUITests/Fixtures/native-bot-list.py --onboarding token --port 35942 & token_pid=$!
python3 BotroomUITests/Fixtures/native-bot-list.py --onboarding sign-in --port 35943 & signin_pid=$!
python3 BotroomUITests/Fixtures/native-bot-list.py --onboarding sign-in --minimum-build 209912312359 --port 35944 & update_pid=$!
trap 'kill "$tailscale_pid" "$token_pid" "$signin_pid" "$update_pid"' EXIT
TEST_RUNNER_BOTROOM_ONBOARD_TAILSCALE_ORIGIN=http://127.0.0.1:35941 \
TEST_RUNNER_BOTROOM_ONBOARD_TOKEN_ORIGIN=http://127.0.0.1:35942 \
TEST_RUNNER_BOTROOM_ONBOARD_UPDATE_ORIGIN=http://127.0.0.1:35944 \
TEST_RUNNER_BOTROOM_ONBOARD_SIGNIN_ORIGIN=http://127.0.0.1:35943 \
  agent-work run -- xcodebuild test -project Botroom.xcodeproj -scheme Botroom -jobs 5 -skipPackagePluginValidation \
  -destination "platform=iOS Simulator,id=$SIMULATOR_ID" \
  -only-testing:BotroomUITests/FirstLaunchOnboardingUITests -only-testing:BotroomUITests/SharedDropTests
```

### Check the bot profile and New bot

`bot-profile.py` is a synthetic account that keeps one revision per setting and can lose a reply. From `apple/`:

```sh
python3 BotroomUITests/Fixtures/bot-profile.py --port 35921
TEST_RUNNER_BOTROOM_NATIVE_PROFILE_CHECK=1 TEST_RUNNER_BOTROOM_NATIVE_PROFILE_ORIGIN=http://127.0.0.1:35921 \
  agent-work run -- xcodebuild test -project Botroom.xcodeproj -scheme Botroom -jobs 5 -skipPackagePluginValidation \
  -destination 'platform=iOS Simulator,name=iPhone 18 Pro Max,OS=27.0' -only-testing:BotroomUITests/NativeBotProfileTests
```

Add `TEST_RUNNER_BOTROOM_NATIVE_PROFILE_OUTPUT=<folder>` to keep the iPhone captures. `PROFILE_OUTPUT=<folder> swift test --filter
BotProfileRender`, from the package directory, writes the Mac window, panel and sheets through the window server.

### Check Memory, Library and pages

`RealServerTests` reads every screen's data from Botroom's own server code. The Python fixtures are written by hand, so they can disagree with the server: on 2026-12-01 they sent the attention list and the account context in `/api/v1/state`, which the server does not (D-NAT-176). Run it before each release. From `web/`, with Node 24, start the server in a terminal that stays open, then run the test from `apple/Packages/BotroomKit`:

```sh
PORT=36021 FIXTURE_SLOW_MS=590000 node e2e/fixture-server.mjs
PORT=36022 FIXTURE_HOUSEHOLD=1 node e2e/fixture-server.mjs
BOTROOM_REAL_ORIGIN=http://127.0.0.1:36021 BOTROOM_REAL_HOUSEHOLD_ORIGIN=http://127.0.0.1:36022 swift test --jobs 5 --filter RealServerTests
```

The test asks DevBot to check CI, so DevBot works with Researcher and `activity.with` has a real value. The second server, with `FIXTURE_HOUSEHOLD=1`, adds Naledi, a second person. The test makes a group with her and one bot, then checks that the apps leave that group-only bot out of her room and bot list. It needs its own server because household mode has no token store, so the Tokens screen fails there. On the same server, DevBot hands work to Researcher, and the test writes in that hand-off's thread through the thread's own composer (D-NAT-189). A third server, `PORT=36024 FIXTURE_WEBSEARCH=1 node e2e/fixture-server.mjs`, with `BOTROOM_REAL_SEARCH_ORIGIN=http://127.0.0.1:36024`, checks the search setup card: a search with no key leaves a mark in the default view, a key saved through the card's store resumes the request (D-NAT-190).

`RealServerChangesTests` makes the conversation's changes on that server: a saved fact removed and restored, the timezone undone, automatic reading, a card's source, its copy in the Library and its page, and a private file deleted. It also changes skills, app connections, computers, Doctor and tokens. Start the server with `FIXTURE_ABOUTYOU=1 FIXTURE_HTMLCARDS=1 FIXTURE_RETRY=1 FIXTURE_TOKENS=1 FIXTURE_MANAGED_GMAIL=1 FIXTURE_ACCESS=1 FIXTURE_BOTCOMPUTERS=1` too, and set `BOTROOM_REAL_CHANGES_ORIGIN`. Wait until the seeded conversations finish, because a busy bot answers late. Doctor's **Run now** takes about four minutes there, so run this test without the queue: `swift test --skip-build --filter RealServerChangesTests`.

### Check passkey sign-in and Devices

`RealPasskeyTests` turns a code from the web's sheet into the app's session, signs out another device and makes a token with a passkey, on Botroom's own sign-in code (D-NAT-181). `FIXTURE_REALAUTH=1` makes the fixture server run the real `createAccess`, with the account `owner@example.test` and the password `correct horse battery`. From `web/`, with Node 24:

```sh
PORT=36031 FIXTURE_SLOW_MS=590000 FIXTURE_REALAUTH=1 node e2e/fixture-server.mjs
BOTROOM_REAL_AUTH_ORIGIN=http://127.0.0.1:36031 swift test --jobs 5 --filter RealPasskeyTests
```

`NativePasskeysTests` signs the iPhone app in through the system's sheet on that server, with the page's password fallback, and signs out another device in **Devices**. Pass `TEST_RUNNER_BOTROOM_NATIVE_PASSKEY_ORIGIN=http://127.0.0.1:36031`. The passkey prompt itself needs a real device: the steps are in S510 of [16](../docs/native-apps/blueprint/16-open-questions.md#s510-result-2026-12-02).

### Check Skills, App connections, Computers, Doctor and tokens

`NativeSkillsComputersTests` runs on that same server, after `RealServerChangesTests`. From `apple/`, with the `Botroom` scheme built for testing:

```sh
TEST_RUNNER_BOTROOM_NATIVE_SETTINGS_CHECK=1 TEST_RUNNER_BOTROOM_NATIVE_SETTINGS_ORIGIN=http://127.0.0.1:36017 \
  xcodebuild test-without-building -project Botroom.xcodeproj -scheme Botroom -skipPackagePluginValidation \
  -destination 'platform=iOS Simulator,name=iPhone 17e,OS=27.0' -only-testing:BotroomUITests/NativeSkillsComputersTests
```

The captures are in the result bundle. `SETTINGS_OUTPUT=<folder> SETTINGS_ORIGIN=http://127.0.0.1:36017 swift test --filter SkillsComputersRender`, from the package directory, writes the Mac screens.

`native-memory-library.py` is a synthetic account with notes, files, a page host on `localhost` and a card. The page and the card both try to reach the app. It can lose a reply. From `apple/`, with the `Botroom` scheme built for testing:

```sh
python3 BotroomUITests/Fixtures/native-memory-library.py --port 35981
TEST_RUNNER_BOTROOM_NATIVE_LIBRARY_CHECK=1 TEST_RUNNER_BOTROOM_NATIVE_LIBRARY_ORIGIN=http://127.0.0.1:35981 \
  xcodebuild test-without-building -project Botroom.xcodeproj -scheme Botroom -skipPackagePluginValidation \
  -destination 'platform=iOS Simulator,name=iPhone 18 Pro Max,OS=27.0' -only-testing:BotroomUITests/NativeMemoryLibraryTests
```

Add `TEST_RUNNER_BOTROOM_NATIVE_LIBRARY_OUTPUT=<folder>` to keep the iPhone captures. `LIBRARY_OUTPUT=<folder> swift test --filter MemoryLibraryRender`, from the package directory, writes the Mac tabs and sheets. `SealedWebViewTests` loads a hostile card and a hostile page in real web views.

### Check the conversation's records, files, cards, search and links

`native-conversation.py` is a synthetic account that can lose or refuse one change. From `apple/`, with the `Botroom` scheme built for testing:

```sh
python3 BotroomUITests/Fixtures/native-conversation.py --port 36015 --recording /tmp/dictation.wav &
TEST_RUNNER_BOTROOM_NATIVE_CONVERSATION_CHECK=1 TEST_RUNNER_BOTROOM_NATIVE_CONVERSATION_ORIGIN=http://127.0.0.1:36015 \
  TEST_RUNNER_BOTROOM_NATIVE_CONVERSATION_RECORDING=/tmp/dictation.wav \
  xcodebuild test-without-building -project Botroom.xcodeproj -scheme Botroom -skipPackagePluginValidation \
  -destination 'platform=iOS Simulator,name=iPhone 17e,OS=27.0' -only-testing:BotroomUITests/NativeConversationTests
```

Add `TEST_RUNNER_BOTROOM_NATIVE_CONVERSATION_OUTPUT=<folder>` to keep the iPhone captures. `CONVERSATION_OUTPUT=<folder> swift test --filter ConversationLeftoversRender`, from the package directory, writes the Mac window and sheets.

### Check a group's ask, deliveries, the month and a bot's skills

These checks run on `web/e2e/fixture-server.mjs` with `FIXTURE_HOUSEHOLD=1 FIXTURE_DELIVERIES=1`, with no hand-written fixture. `FIXTURE_DELIVERIES` adds four delivery receipts to ButlerBot through the server's own `writeDeliveryReceipt`, and the household plan makes InvestBot ask Sam in a group. From `web/`, with Node 24, start the server in a terminal that stays open:

```sh
PORT=36051 FIXTURE_SLOW_MS=590000 FIXTURE_HOUSEHOLD=1 FIXTURE_DELIVERIES=1 node e2e/fixture-server.mjs
```

From `apple/Packages/BotroomKit`, `BOTROOM_REAL_PROFILE_ORIGIN=http://127.0.0.1:36051 swift test --jobs 5 --filter RealProfileGapsTests` reads the deliveries, the month and each bot's skills, makes a group's ask, and changes a skill for one bot. Run `RealServerTests` on a server without `FIXTURE_HOUSEHOLD`, because tokens do not load with it.

From `apple/`, with the `Botroom` scheme built for testing:

```sh
TEST_RUNNER_BOTROOM_NATIVE_PROFILE_GAPS_CHECK=1 TEST_RUNNER_BOTROOM_NATIVE_PROFILE_GAPS_ORIGIN=http://127.0.0.1:36051 \
  xcodebuild test-without-building -project Botroom.xcodeproj -scheme Botroom -skipPackagePluginValidation \
  -destination 'platform=iOS Simulator,name=iPhone 18 Pro Max,OS=27.0' -only-testing:BotroomUITests/NativeProfileGapsTests
```

Add `TEST_RUNNER_BOTROOM_NATIVE_PROFILE_GAPS_OUTPUT=<folder>` to keep the iPhone captures. `PROFILE_GAPS_OUTPUT=<folder> PROFILE_GAPS_ORIGIN=http://127.0.0.1:36051 swift test --filter ProfileGapsRender`, from the package directory, writes the Mac panel, the Requests tab and the skills sheet.

### Check setup questions

`NativeSetupQuestionsTests` runs on `web/e2e/fixture-server.mjs`, with no hand-written fixture. It makes a bot and opens its conversation through the API, starts the optional questions from the bot’s profile, answers, skips, pauses with **Skip setup**, resumes from the profile's **Finish setting up** row and saves. From `apple/`, with the `Botroom` scheme built for testing:

```sh
TEST_RUNNER_BOTROOM_NATIVE_SETUP_CHECK=1 TEST_RUNNER_BOTROOM_NATIVE_SETUP_ORIGIN=http://127.0.0.1:36031 \
  xcodebuild test-without-building -project Botroom.xcodeproj -scheme Botroom -skipPackagePluginValidation \
  -destination 'platform=iOS Simulator,name=iPhone 17e,OS=27.0' -only-testing:BotroomUITests/NativeSetupQuestionsTests
```

The captures are in the result bundle. `SETUP_OUTPUT=<folder> SETUP_ORIGIN=http://127.0.0.1:36031 swift test --filter SetupQuestionsRender`, from the package directory, writes the Mac card and profile. `RealServerChangesTests/setupQuestionsReachTheServer` makes each step on the server's own code.

### Check dreaming

`NativeDreamingTests` runs on `web/e2e/fixture-server.mjs` with `FIXTURE_ABOUTYOU=1`, whose scripted model finishes a dream at once. From `web/`, with Node 24: `PORT=36041 FIXTURE_SLOW_MS=590000 FIXTURE_ABOUTYOU=1 node e2e/fixture-server.mjs`. From `apple/`, with the `Botroom` scheme built for testing:

```sh
TEST_RUNNER_BOTROOM_NATIVE_DREAMING_CHECK=1 TEST_RUNNER_BOTROOM_NATIVE_DREAMING_ORIGIN=http://127.0.0.1:36041 \
  xcodebuild test-without-building -project Botroom.xcodeproj -scheme Botroom -skipPackagePluginValidation \
  -destination 'platform=iOS Simulator,name=iPhone Air,OS=27.0' -only-testing:BotroomUITests/NativeDreamingTests
```

Add `TEST_RUNNER_BOTROOM_NATIVE_DREAMING_OUTPUT=<folder>` to keep the iPhone captures. `DREAMING_OUTPUT=<folder> DREAMING_ORIGIN=http://127.0.0.1:36041 swift test --filter DreamingRender`, from the package directory, writes the Mac panel and the Nightly sheet. `RealServerTests` and `RealServerChangesTests` read dreaming and change it on the same server. The scripted dream changes no notes, so **Undo this dream** is checked by `BotDreamStoreTests` only.

### Check the bot list

`native-bot-list.py` is a synthetic account with every kind of waiting row, groups and a hand-off. It records every post. From `apple/`, with the `Botroom` scheme built for testing:

```sh
python3 BotroomUITests/Fixtures/native-bot-list.py --port 36019
TEST_RUNNER_BOTROOM_NATIVE_LIST_CHECK=1 TEST_RUNNER_BOTROOM_NATIVE_LIST_ORIGIN=http://127.0.0.1:36019 \
  xcodebuild test-without-building -project Botroom.xcodeproj -scheme Botroom -skipPackagePluginValidation \
  -destination 'platform=iOS Simulator,name=iPhone 17e,OS=27.0' -only-testing:BotroomUITests/NativeBotListTests
```

Add `TEST_RUNNER_BOTROOM_NATIVE_LIST_OUTPUT=<folder>` to keep the iPhone captures. `BOT_LIST_OUTPUT=<folder> BOT_LIST_ORIGIN=<origin> swift test --filter BotListMacRender`, from the package directory, writes the Mac rows and what each row opens.

### Check Safety, secrets and the Trust tab

`native-safety.py` is a synthetic account with rules, grants, file access, secrets and an audit. It keeps the policy revision, can lose or refuse a reply, and records only a hash of a secret. From `apple/`, with the `Botroom` scheme built for testing:

```sh
python3 BotroomUITests/Fixtures/native-safety.py --port 36011
TEST_RUNNER_BOTROOM_NATIVE_SAFETY_CHECK=1 TEST_RUNNER_BOTROOM_NATIVE_SAFETY_ORIGIN=http://127.0.0.1:36011 \
  xcodebuild test-without-building -project Botroom.xcodeproj -scheme Botroom -skipPackagePluginValidation \
  -destination 'platform=iOS Simulator,name=iPhone Air,OS=27.0' -only-testing:BotroomUITests/NativeSafetyTests
```

`RealSafetyTests` grants, revokes, saves and removes a rule, and adds, replaces, edits and deletes a secret on Botroom's own server code. Run it as `RealServerTests` above, with `FIXTURE_VAULT=1` for the server so that its vault is on.

Add `TEST_RUNNER_BOTROOM_NATIVE_SAFETY_OUTPUT=<folder>` to keep the iPhone captures. `SAFETY_OUTPUT=<folder> swift test --filter SafetyRender`, from the package directory, writes the Mac screens.

### Check Work, Requests and Computer

`native-work-computer.py` is a synthetic account with work, watches, a request ledger, jobs and a cloud computer. It can lose a reply and records every post. From `apple/`, with the `Botroom` scheme built for testing:

```sh
python3 BotroomUITests/Fixtures/native-work-computer.py --port 36012
TEST_RUNNER_BOTROOM_NATIVE_WORK_CHECK=1 TEST_RUNNER_BOTROOM_NATIVE_WORK_ORIGIN=http://127.0.0.1:36012 \
  xcodebuild test-without-building -project Botroom.xcodeproj -scheme Botroom -skipPackagePluginValidation \
  -destination 'platform=iOS Simulator,name=iPhone Air,OS=27.0' -only-testing:BotroomUITests/NativeWorkComputerTests
```

Add `TEST_RUNNER_BOTROOM_NATIVE_WORK_OUTPUT=<folder>` to keep the iPhone captures. `WORK_OUTPUT=<folder> swift test --filter WorkComputerRender`, from the package directory, writes the Mac tabs and sheets.

### Check the live screen

The live screen opens the bot computer's own viewer in a sealed web view and the app holds its socket (D-NAT-188). The fixture's viewer opens a socket only with `FIXTURE_LIVE_SOCKET=1`, and the fixture's server closes it with "The computer could not open its screen.", because the fixture has no stream. That close proves the whole path: the page asked, the app connected with its session, and the server answered. From `web/`, with Node 24:

```sh
PORT=37461 FIXTURE_BOTCOMPUTERS=1 FIXTURE_HOUSEHOLD=1 FIXTURE_LIVE_SOCKET=1 node e2e/fixture-server.mjs
```

From `apple/Packages/BotroomKit`, `BOTROOM_REAL_LIVE_ORIGIN=http://127.0.0.1:37461 agent-work run -- swift test --jobs 5 --filter LiveScreenRealTests` opens the view in an off-screen Mac window and checks that the web view has no cookie, an opaque origin and no way to navigate. Add `LIVE_OUTPUT=<folder>` to write the Mac sheet in light and dark. From `apple/`, with the `Botroom` scheme built for testing:

```sh
TEST_RUNNER_BOTROOM_NATIVE_LIVE_CHECK=1 TEST_RUNNER_BOTROOM_NATIVE_LIVE_ORIGIN=http://127.0.0.1:37461 \
  TEST_RUNNER_BOTROOM_NATIVE_LIVE_OUTPUT=/tmp/botroom-live \
  agent-work run -- xcodebuild test-without-building -project Botroom.xcodeproj -scheme Botroom -jobs 5 -skipPackagePluginValidation \
  -destination 'platform=iOS Simulator,name=iPhone 18 Pro Max,OS=27.0' -only-testing:BotroomUITests/NativeLiveScreenTests
```

It opens the live screen from the Computer tab, takes over, hands back and closes it, in light, dark and at the largest text size. Start the fixture server again before each of these runs, because ButlerBot's session on the fixture's computer ends after a while.

### Check groups

`native-groups.py` is a synthetic account that can lose or refuse any group change. From `apple/`, with the `Botroom` scheme built for testing:

```sh
python3 BotroomUITests/Fixtures/native-groups.py --port 35931
TEST_RUNNER_BOTROOM_NATIVE_GROUPS_CHECK=1 TEST_RUNNER_BOTROOM_NATIVE_GROUPS_ORIGIN=http://127.0.0.1:35931 \
  agent-work run -- xcodebuild test -project Botroom.xcodeproj -scheme Botroom -jobs 5 -skipPackagePluginValidation \
  -destination 'platform=iOS Simulator,name=iPhone 17,OS=26.4' -only-testing:BotroomUITests/NativeGroupsTests
```

Add `TEST_RUNNER_BOTROOM_NATIVE_GROUPS_OUTPUT=<folder>` to keep the iPhone captures. `GROUPS_OUTPUT=<folder> swift test --filter GroupsMacRender`,
from the package directory, writes the Mac window in every group state.

### Check dictation

`native-dictation.py` is a synthetic account. It writes the recording that the Debug app plays in place of the microphone, so no check listens to this Mac.
Build the `Botroom` scheme for testing, then, from `apple/`:

```sh
python3 BotroomUITests/Fixtures/native-dictation.py --port 35961 --recording /tmp/dictation.wav &
TEST_RUNNER_BOTROOM_NATIVE_DICTATION_CHECK=1 TEST_RUNNER_BOTROOM_NATIVE_DICTATION_ORIGIN=http://127.0.0.1:35961 \
  TEST_RUNNER_BOTROOM_NATIVE_DICTATION_RECORDING=/tmp/dictation.wav \
  xcodebuild test-without-building -project Botroom.xcodeproj -scheme Botroom -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
  -only-testing:BotroomUITests/NativeDictationTests
```

`DICTATION_OUTPUT=<folder> DICTATION_RECORDING=/tmp/dictation.wav swift test --filter DictationRender`, from the package directory, writes the Mac window in each state.
The Debug arguments `--native-home-fixture-dictation <file>` and `--native-home-fixture-microphone denied|ask|refuse|missing` choose the recording and the permission.

### Check voice mode

Voice mode plays the web's recorded sentence, `web/e2e/fixtures/speech.wav`, in place of the microphone, on the same synthetic account as dictation. `VoiceModeStoreTests` and `VoiceSpeechDetectorTests` in the package run the same sentence through the state machine, Apple's speech detector and the store. From `apple/`, with the `Botroom` scheme built for testing:

```sh
python3 BotroomUITests/Fixtures/native-dictation.py --port 35962 --recording /tmp/voice-dictation.wav &
TEST_RUNNER_BOTROOM_NATIVE_VOICE_CHECK=1 TEST_RUNNER_BOTROOM_NATIVE_VOICE_ORIGIN=http://127.0.0.1:35962 \
  TEST_RUNNER_BOTROOM_NATIVE_VOICE_SPEECH="$PWD/../web/e2e/fixtures/speech.wav" \
  xcodebuild test-without-building -project Botroom.xcodeproj -scheme Botroom -destination 'platform=iOS Simulator,name=iPhone 17 Pro,OS=27.0' \
  -only-testing:BotroomUITests/NativeVoiceModeTests
```

Add `TEST_RUNNER_BOTROOM_NATIVE_VOICE_OUTPUT=<folder>` to keep the iPhone captures. `VOICE_OUTPUT=<folder> swift test --filter VoiceModeRender`, from the package directory, writes the Mac window in each state. The Debug argument `--native-home-fixture-voice <file>` chooses the sentence, and `--native-home-fixture-microphone` the permission, as for dictation. Barge-in over the speaker needs a real device: see S513 and ledger row 109.

### Check reply images and output links

From the repository root, run the image, output and reading-position checks:

```sh
agent-work run -- swift test --package-path apple/Packages/BotroomKit --jobs 5 --no-parallel --filter 'MessageMediaTests|TranscriptContentTests|MessageContentTests|ComposerSendTests|ReplyRetryTests|MacConversationDesignRender|MacReadingPositionTests'
```

Signed images load through the existing Botroom proxy with the account cookie.
Loading, success and failure keep the same frame height. Unsigned images offer Open original without loading automatically.
Page and HTML rows need matched successful tool results. Both open in a sealed sheet in the app (D-NAT-170).
An HTML card is also drawn in the row, in the same sealed view (D-NAT-185). A script in its own WebKit content world measures the card and passes its follow-up prompt to the composer. The card cannot see that script. `SealedWebViewTests` checks both, with scripts on and off.
These output rows have no message actions or unread receipts.

Tail reads, older pages and live updates share one reader per conversation, with starts at least 250 ms apart.
Closing a conversation rejects its late replies. Reopening keeps queued reads when the old view task is cancelled.
Stop uses the current desk snapshot before transcript sync catches up.
A submit or retry receipt takes priority until a snapshot read that began after that receipt replaces it.
`ConversationRequestTests`, `SnapshotStopTests` and `ComposerStopTests` cover these orderings.

The UI journey signs in to a real Botroom, opens Settings and signs out. It reads the account from
environment variables and never prints them:

```sh
cd apple
# Once, if `xcrun simctl list devices available` shows no "iPhone 17 Pro":
xcrun simctl create "iPhone 17 Pro" "iPhone 17 Pro"
TEST_RUNNER_BOTROOM_ADDRESS=botroom.example.com TEST_RUNNER_BOTROOM_EMAIL=… TEST_RUNNER_BOTROOM_PASSWORD=… \
  xcodebuild test -project Botroom.xcodeproj -scheme Botroom \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro' -skipPackagePluginValidation CODE_SIGN_IDENTITY=-
```

## Check a notification tap

`check-notification-tap.sh` turns notifications on, leaves the app, sends a push with `simctl push` and taps its banner.
The test passes when Botroom opens the bot and stays open. The script erases the simulator first, so use a spare one.
Build for testing first, then run:

```sh
apple/scripts/check-notification-tap.sh <simulator-id> apple/.build/dd-sim
```

The [simulator fixture](BotroomUITests/Fixtures/notification-tap.json) says “Needs you” and opens Planner. It tests navigation. To check the message itself, use the [iPhone notification checks](../docs/native-apps/blueprint/12-testing-and-release.md#check-a-real-notification-on-iphone).

## Check the decision cards

`AnswerCardsRender` draws the real Mac window for every card state, and `capture-answer-cards-iphone.sh` does the same on an iPhone simulator.
Both read the synthetic account in `BotroomUITests/Fixtures/answer-cards.py`, which holds no real data. Start it, then run either one:

```sh
python3 apple/BotroomUITests/Fixtures/answer-cards.py --port 35852 --scenario send-pending &
cd apple/Packages/BotroomKit
ANSWER_CARDS_OUTPUT=/tmp/cards-mac ANSWER_CARDS_ORIGIN=http://127.0.0.1:35852 agent-work run -- swift test --jobs 5 --filter AnswerCardsRender
```

`NativeAskCardsTests` answers questions, the timezone and schedules on an iPhone simulator and captures each state. `NativeReviewCardsTests` does the same for skill drafts, notes, rules, preferences and sheets, and `NativeGrantCardsTests` for plans, grants, access, narrowing and credentials. The fixture writes a hash of a secret to its audit, never the secret. `GRANT_SHEET_OUTPUT=<folder> swift test --filter GrantCardsTests` writes the Mac grant sheet. Start the fixture with `--audit <file>` and set `TEST_RUNNER_BOTROOM_NATIVE_CARDS_CHECK=1`, `TEST_RUNNER_BOTROOM_NATIVE_CARDS_ORIGIN` and `TEST_RUNNER_BOTROOM_NATIVE_CARDS_AUDIT`.
`ANSWER_FIELD_KEYS=1` adds the Mac text field check in `AnswerFieldTests`, which needs a window that can take the keyboard.

The script takes a simulator name, the built Debug `Botroom.app` and an output folder. It starts its own fixture on port 35851.
The Debug arguments `--native-home-fixture-open bot:<id>`, `--native-home-fixture-press allow|deny` and `--native-home-fixture-hold-arrival 1` open a screen, answer the live card and keep the arrival line lit.

## Check the message actions

`NativeMessageActionsTests` runs each action on an iPhone simulator and `MessageActionsRender` draws the Mac screens.
Both read the synthetic conversation in `BotroomUITests/Fixtures/message-actions.py`. Start it, then run either one:

```sh
python3 apple/BotroomUITests/Fixtures/message-actions.py --port 35901 &
cd apple
TEST_RUNNER_BOTROOM_NATIVE_MESSAGE_ACTIONS_CHECK=1 TEST_RUNNER_BOTROOM_NATIVE_MESSAGE_ACTIONS_ORIGIN=http://127.0.0.1:35901 \
  agent-work run -- xcodebuild test -project Botroom.xcodeproj -scheme Botroom -destination 'platform=iOS Simulator,name=iPhone 17,OS=26.2' \
  -only-testing:BotroomUITests/NativeMessageActionsTests -jobs 5 -skipPackagePluginValidation CODE_SIGN_IDENTITY=-
MESSAGE_ACTIONS_OUTPUT=/tmp/message-actions-mac MESSAGE_ACTIONS_ORIGIN=http://127.0.0.1:35901 \
  agent-work run -- swift test --package-path Packages/BotroomKit --jobs 5 --filter MessageActionsRender
```

## Check About you and Usage & limits

`NativeAboutUsageTests` changes both screens on an iPhone simulator and `AboutUsageRender` draws the Mac screens.
Both read the synthetic account in `BotroomUITests/Fixtures/about-usage.py`. From `apple/`, build for testing, start the fixture, then run either one:

```sh
python3 BotroomUITests/Fixtures/about-usage.py --port 35951 &
TEST_RUNNER_BOTROOM_NATIVE_ABOUT_USAGE_CHECK=1 TEST_RUNNER_BOTROOM_NATIVE_ABOUT_USAGE_ORIGIN=http://127.0.0.1:35951 \
  xcodebuild test-without-building -project Botroom.xcodeproj -scheme Botroom -destination 'platform=iOS Simulator,name=iPhone 17e,OS=27.0' \
  -only-testing:BotroomUITests/NativeAboutUsageTests
ABOUT_USAGE_OUTPUT=/tmp/about-usage-mac ABOUT_USAGE_ORIGIN=http://127.0.0.1:35951 \
  agent-work run -- swift test --package-path Packages/BotroomKit --jobs 5 --filter AboutUsageRender
```

## Check unread landing and viewport receipts

Open a conversation with unread replies. It opens at the latest message.
The New messages divider stays fixed for that visit.
A pill at the top counts the unread replies above the view and goes to the first one, also when it lies above the loaded window.
Choosing the pill marks the whole conversation read.
Jump to latest reads the tail before scrolling there.

Without the pill, a receipt requires an active, uncovered conversation and at least 48 pt of the reply on screen.
The whole reply must fit when it is shorter than 48 pt. Reads alone send no receipt.
The native probes measure bubble bounds without publishing geometry through SwiftUI observation.

Run the model and geometry checks:

```sh
agent-work run -- swift test --package-path apple/Packages/BotroomKit --jobs 5 --no-parallel --filter 'ConversationAttentionTests|ReplyVisibilityTests|MessageReactionPlacementTests|MacReadingPositionTests'
```

The Debug argument `--conversation-unread-fixture` opens 500 synthetic messages without loading an account.
Use a separate app bundle for UI checks. `UnreadConversationMacTests` requires that isolated bundle,
`BOTROOM_UNREAD_MAC_CHECK=1` and a `BOTROOM_UNREAD_MAC_LOG` path that the test runner can write to.
It checks the landing at the latest reply, visible-only receipts, the pill's navigation and its read of the whole conversation, the return to the latest reply and a reply that arrives behind Details.
These fixture checks do not prove installed TestFlight or physical-device acceptance.

## Check conversation scrolling

Build and install the Debug iOS app.
Set `BOTROOM_DEVICE_CLI` to the bound command from `device_open`.
Set `BOTROOM_SIMULATOR_ID` to the identifier from that call.
From the repository root, run this check while no build runs on the Mac:

```sh
python3 apple/scripts/check-conversation-scroll.py \
  --agent-device "$BOTROOM_DEVICE_CLI" \
  --device-id "$BOTROOM_SIMULATOR_ID" \
  --output /tmp/botroom-scroll.json
```

The check scrolls an offline rich reply inside the app for six seconds at a requested 60 Hz.
It opens no account and sends no message. It fails below 90% of the requested refreshes or above 5% of intervals over 25 ms.
It also rejects stalls over 150 ms and motion under 1,000 pt. The JSON file retains each measured frame.

Add `--paged` for a 500-entry fixture. Add `--original-tables` to reproduce the original table grid's cost.
Add `--inline-control` to compare the existing inline renderer, which omits block Markdown. The two controls are mutually exclusive.
The runner signals the app only after launch acknowledgement and rejects an older benchmark protocol.
It sends no UI command during measurement. A detached test window did not reproduce this host-specific cost.
Simulator results do not prove physical iPhone cadence or energy use.

To check whether visible messages move with the finger, run the fixed-height control first:

```sh
python3 apple/scripts/check-scroll-stability.py \
  --agent-device "$BOTROOM_DEVICE_CLI" --udid "$BOTROOM_SIMULATOR_ID" \
  --fixed --fast --gestures 3 --output /tmp/botroom-scroll-fixed.json
python3 apple/scripts/check-scroll-stability.py \
  --agent-device "$BOTROOM_DEVICE_CLI" --udid "$BOTROOM_SIMULATOR_ID" \
  --fast --gestures 25 --output /tmp/botroom-scroll-messages.json
```

The second run uses variable-height messages in the real conversation view.
Each gesture needs four finger-sample pairs and at least 200 pt of travel.
New cells must enter the viewport during the run.
The check rejects extra visible-row movement over 1 pt during finger contact or after scrolling stops.
It also rejects a complete replacement of the visible rows between samples.
It records deceleration without asserting its motion.

Add `--paging` to start near the older-page boundary.
Add `--continue` to keep scrolling the currently open fixture toward older pages.
A gesture at the loaded history boundary can fail the travel requirement. That result does not establish a row shift.
The output includes raw geometry, cell configurations and snapshot-update counts.

To check Mac scrolling, build the fixture host before running it outside the queue:

```sh
cd apple/Packages/BotroomKit
agent-work run -- swift build --jobs 5 --product BotroomScrollCheck
BOTROOM_SCROLL_CHECK_OFFSCREEN=1 BOTROOM_SCROLL_CHECK_OUTPUT=/tmp/mac-scroll.json \
  .build/debug/BotroomScrollCheck --conversation-scroll-stability --scroll-stability-drive
BOTROOM_SCROLL_CHECK_OFFSCREEN=1 BOTROOM_SCROLL_CHECK_OUTPUT=/tmp/mac-paging.json \
  .build/debug/BotroomScrollCheck --conversation-scroll-stability --scroll-stability-drive \
  --scroll-stability-near-earlier
```

The host sends native wheel events only to its own synthetic window.
It rejects movement beyond the supplied scroll input, loss of all shared visible rows, and movement after the native scroll phase becomes idle.
The paging run also requires a fetched page to reach the displayed transcript.
Add `--scroll-stability-fixed-rows` to run the fixed-height control.
Add `--scroll-stability-jump` to check animated Jump to latest in the native event loop.
The fixture stores geometry and synthetic message IDs. It opens no account.
These checks do not establish physical-device cadence or energy use.

To check saved Mac reading positions, run:

```sh
agent-work run -- swift test --package-path apple/Packages/BotroomKit --jobs 5 --filter MacReadingPositionTests
```

The checks mount the full conversation, switch bots, resize the window, and compare the saved message's signed point offset.
They also check reopening after Jump with Reduce Motion. The native scroll host checks Jump's animation separately.

To check the conversation design with the same offline data and pushed navigation:

```sh
"$BOTROOM_DEVICE_CLI" open xyz.planetaryescape.Botroom --relaunch \
  --launch-args --conversation-design-fixture
```

This fixture uses the app's normal appearance. It changes no design setting.
Relaunch without the fixture argument to return to the normal app.

## The contract

`BotroomContract` builds its Swift types and client from `Sources/BotroomContract/openapi.json` with
Apple's OpenAPI generator plugin (D-NAT-005). Command-line builds pass `-skipPackagePluginValidation`,
or `xcodebuild` stops to ask whether to trust the plugin. After a server contract change, run
`npm run contract:export` at the repo root and commit the file; a Node test fails while it is stale.
The export rewrites the document so the app tolerates what a newer server adds: no closed objects, no
closed string enums, and a field that may be null is optional (`scripts/export-contract.ts`, S515).

## Use Botroom outside the main window

- On iPhone, expand a bot reply notification to read its message preview. Choose **Reply** to answer from the notification, or **Mark as read** to clear its unread state.
- Add **Needs You** or **Bots** from the widget gallery on the iPhone Home Screen or Mac desktop. On the iPhone Lock Screen, add **Needs You** to open waiting asks.
- In the system share sheet, choose **Botroom**, select a bot and tap **Queue**. Open and unlock Botroom to send the share. Check the conversation for delivery. [Share flow](../docs/native-apps/blueprint/09-the-iphone-app.md#send-a-share-from-the-iphone-share-sheet)
- On Apple Watch, tap **Talk** under the bot’s name. Recording starts at once; tap **Send** when you finish. Tap **Type** for the keyboard. The **Botroom** complication on the watch face also starts a Talk recording. [Watch guide](../docs/live-calls.md#talk-or-start-a-call-from-apple-watch)
- On Mac, press **Control-Option-Space** while Botroom is running, or choose **Message a bot…** from the Botroom menu bar item.
- In Shortcuts, search for **Talk to Botroom**, **Call Botroom**, **Record Meeting**, or **Message a Bot**. In the system Focus settings, add **Filter Botroom Bots** to choose allowed bots or show urgent asks only. [App Intents](LiveActivity/BotroomIntents.swift)

## Release to TestFlight

### Check the App Group before signing

Open [Apple Developer Identifiers](https://developer.apple.com/account/resources/identifiers/list). For each release target with an App Group entitlement, open its App ID and check that **App Groups → Edit** lists `group.xyz.planetaryescape.Botroom` as selected. Use the [signing target table](../docs/native-apps/blueprint/01-architecture.md#the-apple-release-targets) to map targets to App IDs.

If App Groups shows zero assignments, choose **Configure**, select the group, choose **Continue**, then **Save → Confirm**. Reopen the identifier to check the saved selection. Apple may require a fresh distribution profile after the change. The release command allows Xcode to update provisioning.

### Archive and upload

Add a dated entry at the top of the [release notes](release-notes/1.0.md). Pass the text of that entry to the release command. The same text appears in TestFlight and in Settings under About → What’s new in this build.

Run the command from the repo root on a signing Mac. It uploads two builds. The iOS archive contains the Watch app and its complications. The macOS archive has its own build record.

```sh
BOTROOM_DEVELOPMENT_TEAM=<YOUR_TEAM_ID> \
ASC_KEY_ID=<ASC_KEY_ID> \
ASC_ISSUER_ID="$(cat ~/.config/botroom-release/asc-issuer-id)" \
ASC_KEY_PATH=/path/to/AuthKey_<ASC_KEY_ID>.p8 \
  node apple/scripts/release.mjs "What you can try in this build, in plain words"
```

You can also store your Team ID once in `~/.config/botroom-release/team-id` or in a gitignored `apple/Config/Local.xcconfig` (copied from `apple/Config/Local.xcconfig.example`). Optionally override `BOTROOM_APP_BUNDLE_ID` and `BOTROOM_TESTFLIGHT_GROUP` to publish under your own bundle ID or TestFlight group.

`apple/scripts/release.mjs` looks up the App Store Connect app via `/v1/apps?filter[bundleId]=...` first and skips `/v1/bundleIds` once the app exists (registering the bundle ID only for a first-time setup). It then archives and uploads both platforms with cloud signing, waits for processing to reach `VALID`, writes the "What to test" notes, and keeps the internal group "Household" up to date.

It needs an App Store Connect API key with the Admin or App Manager role. Keep the key file out of the repo. Store the `.p8` key file outside the repository and keep the issuer ID in a local file such as `~/.config/botroom-release/asc-issuer-id`.

Several API keys can sit on one signing Mac. Write the ID of the key that releases Botroom to `~/.config/botroom-release/asc-key-id`. When `ASC_KEY_ID` is not set, the release script reads the key ID from that file. When `ASC_KEY_PATH` is not set, it uses `~/.appstoreconnect/private_keys/AuthKey_<key id>.p8`. With the team ID, issuer ID and key ID files in place, `node apple/scripts/release.mjs "notes"` needs no variables.

The upload step uses `agent-work` with `AGENT_WORK_LANE=light` and `AGENT_WORK_IDLE_SECONDS=0` when `agent-work` is on `PATH`. The light lane leaves the heavy slots to builds, because an upload mostly waits for Apple. An upload uses almost no CPU for minutes, and the queue ends a job that looks idle for 3 minutes. That cut off the Mac upload of build `202612020626`. When `agent-work` is not installed (or when `BOTROOM_BUILD_WRAPPER=none`), `apple/scripts/release.mjs` invokes `xcodebuild` directly. Set `BOTROOM_BUILD_WRAPPER=<command>` to wrap `xcodebuild` with another runner.

The release script builds both archives with `apple/Config/CompileCache.xcconfig`. That file turns on Xcode's compiler cache and keeps it in `~/Library/Caches/botroom-compile-cache`, with a 20 GB limit. Every checkout on the Mac shares that cache, so a new worktree or a deleted build folder does not start from nothing. To use the same cache when you run `xcodebuild` yourself, add `-xcconfig Config/CompileCache.xcconfig` from `apple/`. You can delete the cache folder at any time. The next build is then slower.

The file also maps source paths to fixed names such as `/^src`, because a cached result must not depend on the checkout's folder. For a test that reads a file through `#filePath`, or to step through source in the debugger, build without `-xcconfig`.

If an upload fails with `errSecInternalComponent` while it signs, run `security list-keychains -d user` and `security find-identity -v -p codesigning` on the signing Mac. An Apple Distribution certificate in a locked keychain, such as one that another app's release left on the list, makes Xcode use it and not cloud signing. Take that keychain off the list for the upload only, then put it back in the same place. Its owner may still need it. This stopped the iPhone upload of build `202612141400`. If you use a wrapper script for this (`BOTROOM_BUILD_WRAPPER`), start it with `#!/bin/zsh -f` and keep `/usr/bin` first on `PATH`. With Homebrew's `rsync` first, the export fails with `Copy failed`.

Keep five upload requirements in mind before running `apple/scripts/release.mjs`:

- Linking HealthKit requires both `NSHealthShareUsageDescription` and `NSHealthUpdateUsageDescription` in `apple/project.yml` even for read-only Apple Health sync, or App Store Connect SPI analysis rejects `xcodebuild -exportArchive` (PR 1349 `f477ebf2c`).
- The chosen App Store Connect API key must have access to cloud-managed distribution certificates (check the key permissions in App Store Connect). A key that passes bundle-ID reads or capability mutations can still fail `xcodebuild -exportArchive` if it lacks cloud-signing permission.
- `apple/scripts/release.mjs` stamps `CURRENT_PROJECT_VERSION` with the current UTC minute (`YYYYMMDDHHMM`). App Store Connect rejects any upload whose build number is less than or equal to an already-uploaded build for the same marketing version (`Redundant Binary Upload`). Check active `pueue` archive jobs and App Store Connect `/v1/builds` before starting a second upload.
- Once Apple approves a marketing version for the App Store, App Store Connect closes that version's TestFlight train and rejects new uploads to it. Raise `MARKETING_VERSION` in `apple/Config/Base.xcconfig` (for example `1.0` to `1.0.1`, PR 81) and merge that before the next upload.
- By default, `apple/scripts/release.mjs` exports with `testFlightInternalTestingOnly: true` for internal TestFlight only. Pass `BOTROOM_APP_STORE_ELIGIBLE=1` to export a build eligible for external TestFlight and App Store submission.

### Prepare a public build

Set `BOTROOM_APP_STORE_ELIGIBLE=1` on the release command above. The iPhone archive includes the Watch app. Check both builds in Household. Select the matching iOS and macOS builds in App Store Connect and check the support and privacy links.

Use an isolated server with fictional data for App Review. Test a fresh sign-in, a reply and sign-out. Keep the credentials in the private review fields. Apple needs the server address in the review notes. Keep the server available throughout review. Tell people they need their own server in both listings.

Check the status of each submission. After approval, open both public store pages and check the versions and free price.

### Verify the build in Household

Check each platform separately. The [release script](scripts/release.mjs) uploads iOS first. If Household has access to all builds, testers can get the iPhone update while the Mac archive is still building. The script waits for both records to be `VALID` before it writes the TestFlight notes. A blank note during that wait can belong to an installable build.

Run these read-only checks from the repo root on MacBook. The key variables on the release command apply only to that command. Export them in the shell you use for these checks. Replace the example build number with the one you uploaded.

```sh
export ASC_KEY_ID=<ASC_KEY_ID>
export ASC_ISSUER_ID="$(cat ~/.config/botroom-release/asc-issuer-id)"
export ASC_KEY_PATH=/path/to/AuthKey_<ASC_KEY_ID>.p8
build=202612112329
node apple/scripts/asc.mjs GET "/v1/builds?filter[app]=<APP_ID>&filter[version]=$build&include=preReleaseVersion"
```

1. Match one `IOS` record and one `MAC_OS` record. Check `processingState: VALID` and `expired: false` for both. To verify the Watch payload, inspect the iOS archive under `Products/Applications/Botroom.app/Watch/`.
2. For each build ID, read `/v1/builds/<build-id>/betaBuildLocalizations` and compare the `en-GB` entry with the requested What to test text. The script uses the first existing locale if it finds no `en-GB` entry, so check the locale as well as the text.
3. Read `/v1/builds/<build-id>/buildBetaDetail` and confirm `internalBuildState: IN_BETA_TESTING`. In App Store Connect, open **TestFlight → Household** and find both builds. If using the API, list `/v1/betaGroups/<group-id>/builds` and follow `links.next` until you find both build IDs.
4. To verify a feature on a device, install the build through TestFlight and run the relevant [device walk](../docs/native-apps/blueprint/12-testing-and-release.md#released-then-done).

### Trace an iPhone crash during background refresh

Use the shell from [Verify the build in Household](#verify-the-build-in-household). Find the submission by device and time. Keep the report private. If Apple returns an empty list, check again later. The report for build `202612112136` appeared after the first check.

```sh
node apple/scripts/asc.mjs GET '/v1/apps/<APP_ID>/betaFeedbackCrashSubmissions?limit=10'
```

Set `submission` to the matching record’s ID. Read the build number, role and crashed thread before choosing the archive.

```sh
node apple/scripts/asc.mjs GET "/v1/betaFeedbackCrashSubmissions/$submission/crashLog"
```

Find the archive on the signing Mac, in the worktree that built that version or in `~/Library/Developer/Xcode/Archives/<date>/`. Before you remove a release worktree, move its `.xcarchive` folders there. The steps below need the symbols inside them. Match the UUID from the Botroom row in **Binary Images** to the dSYM. If they differ, stop and find the matching symbols. Use the image load address and the Botroom frame address from the same report. These values belong to the crash on build `202612112136`.

```sh
archive=apple/.build/release/Botroom-ios-202612112136.xcarchive
dwarf="$archive/dSYMs/Botroom.app.dSYM/Contents/Resources/DWARF/Botroom"
xcrun dwarfdump --uuid "$dwarf"
xcrun atos -arch arm64 -o "$dwarf" -l 0x104c00000 0x104c04054
```

For this report, `atos` identifies the launch closure in [AppDelegate](Botroom/AppDelegate.swift). The crash occurred at the Swift executor check on entry. Keep the refresh registration on `.main`. [Apple’s scheduler](https://developer.apple.com/documentation/backgroundtasks/bgtaskscheduler/register%28fortaskwithidentifier%3Ausing%3Alaunchhandler%3A%29) uses a background queue for `nil`. A task inside the closure starts too late to prevent that check.

[Check the fix on iPhone](../docs/native-apps/blueprint/12-testing-and-release.md#check-an-iphone-background-refresh) and record the result separately from TestFlight availability.

### Create the app record once

The App Store Connect app record is made once, by hand: App Store Connect → Apps → New App, with iOS and
macOS, the name Botroom and the bundle id `xyz.planetaryescape.Botroom`. The API cannot create it. It
exists since 2026-11-13 (Apple ID <APP_ID>, SKU `botroom-native`, primary language English (U.K.)). New App
is refused while the Paid Apps Agreement has an unaccepted new version, and accepting it needs the account
holder's two-factor code.

## App icons and faces in this build

Run `node apple/scripts/render-faces.mjs` (set `ICON_PORT` to override port `4601`) after changing the brand mark or face engine. It renders all assets cross-platform in Playwright Chromium without macOS `sips`:

- App icons from `BotroomIcon` (`web/src/components/BotroomLogo.tsx` via `web/dev/pwa-icon.tsx`): iOS Default, Dark, and Tinted `1024` px icons (`AppIcon-1024.png`, `AppIcon-dark-1024.png`, `AppIcon-tinted-1024.png`), macOS squircle slots (`AppIcon-mac-16.png` through `AppIcon-mac-1024.png`), and the watchOS icon (`apple/BotroomWatch/Assets.xcassets/AppIcon.appiconset/AppIcon.png`).
- `WelcomeFace` light and dark stills (`@1x` to `@3x`) from the web face engine so native faces match the web (D-NAT-012).

`BotroomFaces` is the web face engine ported to Swift, including live poses and motion (N3). Its body
and colour data and its test fixtures are generated from the web engine, never typed by hand. After a
change under `web/src/faces`, regenerate both from the repo root and commit them with the change; a web
test fails while either is stale:

```sh
npm run faces:export      # Sources/BotroomFaces/Resources/bodies.json, palette.json
npm run faces:fixtures    # Tests/BotroomFacesTests/Fixtures/rest-pose.json, seed.json
```

To look at every body as Swift draws it, light and dark:
`cd apple/Packages/BotroomKit && FACES_PREVIEW=1 swift test --filter PreviewRender` writes
`apple/.build/faces-preview.png`.

## N3 faces and motion

Settings → Appearance → Reduce Motion keeps each state's eye shapes and stops face motion.
The system's Reduce Motion setting always applies. The Welcome mark uses the live product face.
Only the open conversation announces state changes. On iPhone, a decision arrival requests one medium impact.
A confirmed completed run requests one success haptic while that bot is open.

Run the focused N3 checks from the repository root:

```sh
agent-work run -- swift test --package-path apple/Packages/BotroomKit --jobs 5 --filter 'SchedulePredictionTests|FaceScheduleTests|MotionParityTests|PerformanceParityTests'
```

To render source comps without opening a desktop window, set `N3_DESIGN_OUTPUT` to an output directory:

```sh
N3_DESIGN_OUTPUT=/tmp/botroom-n3-comps agent-work run -- swift test --package-path apple/Packages/BotroomKit --jobs 5 --filter N3DesignRender
```

These comps do not prove installed behavior. S504, real-device haptics, VoiceOver journeys and the TestFlight design gate remain open.

## The room (N11)

`BotroomRoom` is the web's room (`web/src/world`) ported to Swift: the simulation line by line, and the drawing redone with `Canvas` (D-NAT-183). On the iPhone it opens full screen from the **Room** button in Home's top bar, and runs only while it is open. On the Mac it is **Window → Room** (⌥⌘0).

Its fixtures come from the web engine. After a change under `web/src/world`, write them again from the repository root and commit them with the change. `web/test/world/room-fixtures.test.ts` fails while they are stale:

```sh
npm run room:fixtures     # Tests/BotroomRoomTests/Fixtures/*.json
agent-work run -- swift test --package-path apple/Packages/BotroomKit --jobs 5 --filter BotroomRoomTests
```

`ROOM_OUTPUT=<folder> swift test --filter RoomMacRender`, from the package directory, writes the Room window in light and dark, by day and by night, with 10 and 32 bots, in off-screen windows. Without `ROOM_OUTPUT` it still checks that a room that opens live keeps drawing.

`NativeRoomTests` opens, checks and captures the iPhone room against the real fixture server. From `web/`, with Node 24, start `PORT=37431 node e2e/fixture-server.mjs`. Then, from `apple/`, with the `Botroom` scheme built for testing:

```sh
TEST_RUNNER_BOTROOM_NATIVE_ROOM_CHECK=1 TEST_RUNNER_BOTROOM_NATIVE_ROOM_ORIGIN=http://127.0.0.1:37431 \
  TEST_RUNNER_BOTROOM_NATIVE_ROOM_OUTPUT=/tmp/botroom-room \
  agent-work run -- xcodebuild test-without-building -project Botroom.xcodeproj -scheme Botroom -jobs 5 -skipPackagePluginValidation \
  -destination 'platform=iOS Simulator,name=iPhone 18 Pro Max,OS=27.0' -only-testing:BotroomUITests/NativeRoomTests
```

Add `TEST_RUNNER_BOTROOM_NATIVE_ROOM_COST=1` to measure the app's CPU with the room open, and on Home with it closed, for 60 s each.
