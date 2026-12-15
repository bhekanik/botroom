# Recently opened conversations remain readable offline

Open a bot's conversation while connected. Quit Botroom, then reopen that bot while offline.
The saved messages draw before the transcript read and remain readable when the read fails.
Send and Stop wait for a fresh accepted workspace snapshot and a live connection.
An unfinished live reply never becomes a saved message.

The app keeps up to ten recently read conversations, with at most 150 transcript entries each.
An entry can contain several messages. Whole-page checkpoints preserve server positions when the default view filters entries.
Older checkpoints leave the saved tail first. The open in-memory conversation can still page beyond the saved limit while connected.

The cache belongs to the server origin and account. Sign-out removes that account's saved messages, drafts and command ledger.
An expired sign-in removes messages and roster data but preserves drafts and the ledger for that account's next sign-in.
A fresh roster removes saved conversations that it no longer exposes. Late transcript responses cannot recreate them.
Files use atomic writes, device data protection and backup exclusion.
If a write fails, the open conversation remains readable and shows that recent messages could not be saved.

## Reproduce the relaunch and boundary checks

Run from the repository root:

```sh
agent-work run -- swift test --package-path apple/Packages/BotroomKit --jobs 5 \
  --filter 'OfflineConversationTests|TranscriptCacheTests|ConversationCacheOrderingTests'
```

The relaunch check fails on base `660daf96` because the saved bot has no conversation mapping.
Source `f51c8844` passes that check, retention limits, filtered paging, account cleanup, late-response guards and write-failure recovery.
Full checks pass 157 Mac and 161 iOS tests. Both Debug app builds pass.

The installed Debug simulator opens the read-only design fixture, then relaunches with `--conversation-offline-fixture`.
Every fixture network request fails. The six saved messages stay visible and Send stays disabled.
The [offline screenshot](../../evidence/design-gate/native-offline-conversations-20261114/offline-relaunch.png) shows that synthetic history.
The [portable record](../../evidence/verification/native-offline-conversations-20261114/verification.json) pins source, checks and scrolling traces.
The rich-reply and 500-entry checks pass at 355 and 346 frames over six seconds at requested 60 Hz.
Both travel 6,000 points, with no transcript update or offset correction during measurement.

Physical iPhone, installed TestFlight, Mac UI, 120 Hz and energy acceptance remain open.
The Mac console is locked, which prevents its UI-test helper from starting.

Build `202611142305` is available through Household TestFlight on both platforms.
The [delivery record](../delivery/native-offline-conversations-20261114.md) pins signing and Apple readback.
