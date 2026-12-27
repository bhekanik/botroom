# Conversations stay current while closed and remain readable offline

Open a bot's conversation while connected. Quit Botroom, then reopen that bot while offline.
The saved messages draw before the transcript read and remain readable when the read fails.
Send and Stop wait for a fresh accepted workspace snapshot and a live connection.
An unfinished live reply never becomes a saved message.

The app keeps up to 24 conversations, with at most 150 transcript entries each.
It fills them before the person opens them (D-1283, `ClosedConversationUpdates.swift`):

- When the app starts, returns to the front or reconnects, it reads what each bot's conversation missed, four at a time.
- When a message arrives for a conversation that is not open, the app reads it at once.
- When a notification for a bot's conversation reaches an iPhone, iOS can wake the app for a moment to read that conversation. iOS decides if and when. It does not wake an app that the person swiped away. To check it, [open the conversation in Airplane Mode](blueprint/12-testing-and-release.md#check-that-a-notification-brings-the-messages).
- After more than one page of missed entries, the app keeps the newest page and drops the older saved ones.

An entry can contain several messages. Whole-page checkpoints preserve server positions when the default view filters entries.
Older checkpoints leave the saved tail first. The open in-memory conversation can still page beyond the saved limit while connected.

Group conversations do not get this early read.

The cache belongs to the server origin and account. Sign-out removes that account's saved messages, drafts and command ledger.
An expired sign-in removes messages and roster data but preserves drafts and the ledger for that account's next sign-in.
A fresh roster removes saved conversations that it no longer exposes. Late transcript responses cannot recreate them.
Files use atomic writes, device data protection and backup exclusion.
If a write fails, the open conversation remains readable and shows that recent messages could not be saved.

## Reproduce the relaunch and boundary checks

Run from the repository root:

```sh
agent-work run -- swift test --package-path apple/Packages/BotroomKit --jobs 5 \
  --filter 'ClosedConversationUpdateTests|OfflineConversationTests|TranscriptCacheTests|ConversationCacheOrderingTests'
```

`ClosedConversationUpdateTests` covers messages that arrive for a closed conversation, and the background read.
The other three cover the relaunch, retention limits, filtered paging, account cleanup, late-response guards and write-failure recovery.

## Results from 14 November 2026

The relaunch check fails on base `660daf96` because the saved bot has no conversation mapping. It passes on `f51c8844`.

The installed Debug simulator opens the read-only design fixture, then relaunches with `--conversation-offline-fixture`.
Every fixture network request fails. The six saved messages stay visible and Send stays disabled.
The rich-reply and 500-entry checks pass at 355 and 346 frames over six seconds at requested 60 Hz.
Both travel 6,000 points, with no transcript update or offset correction during measurement.

This run did not cover a physical iPhone, an installed TestFlight build, the Mac UI, 120 Hz or energy use.
