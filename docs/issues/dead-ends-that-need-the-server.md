# People can dismiss reminders without answering them

Status: fixed. Follows D-1287 and D-NAT-230.

## What to check

1. In a group where a bot asks for you, choose **Not now**. The reminder leaves your list. The group gets no reply.
2. In a bot’s Work tab, choose **Not now** under a sign-in reminder. The app stays in Settings so you can sign in later. If you sign in and the connection breaks again, a new reminder appears.
3. On Apple Watch, choose **Dismiss on Watch**. The item leaves the Watch list. It stays available on the phone.
4. In an Apple chat with two requests, the oldest request you can answer appears first. Requests that need someone else wait behind it.
5. On a read-only approval, choose **Dismiss**. The card disappears on that device. The owner can still decide.
6. If a setting changed but the web app could not confirm it, choose **Dismiss**. The change stays in place. **Finish confirming** on the short record retries only the confirmation.
7. If a web request through `postV1` stalls for a minute, the app stops waiting. Check the result before retrying. The server may have received the request.
8. If the original bot no longer exists, open **Settings → Personal → Unsent Watch recordings** on the unlocked iPhone. Save or share the recording, or confirm deletion. Closing the sheet keeps the file.

The server stores the first two dismissals for the account and request. The Watch, card and confirmation controls save their state locally.

## Evidence

The group and connection tests exercise the reminder lifecycle in [group-escalation.test.ts](../../test/groups/group-escalation.test.ts) and [reconnect-needs-you-runtime.test.ts](../../test/connectors/reconnect-needs-you-runtime.test.ts). The [web card tests](../../web/test/workspace/approval-ui.test.tsx) check that dismissal sends no decision and confirmation does not repeat a change. The [Apple card tests](../../apple/Packages/BotroomKit/Tests/BotroomCoreTests/DecisionAnswerTests.swift) check the order of requests.

## Outside this audit

Widgets, the update and app lock screens, WhatsApp settings, new group setup, first-run screens and shared items whose bot was deleted.
