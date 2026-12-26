# The Requests list in Logs never loads

Status: fixed on 26 December 2026 in PR 177. Close it when the release is live.

## Problem

Open Logs, choose a bot, then choose Requests. The page shows "Loading past requests…" and stays there. It never asks the server for the list. On the All tab the list is missing, with no message.

`web/src/activity/LogsRequestsSection.tsx` asks for the list only when the workspace state has `userRequests.available === true`. Logs has no open chat, so it reads `/api/v1/workspace` without a chat, and `server/runtime/wire/surface-snapshot.ts` then sends `userRequests: null`. The query stays off, and a query that is off counts as pending, so the page says that it is loading.

Seen on 26 December 2026 with the browser test fixtures and the web build of `7138ada42`, from a direct link and from an open chat. No request to `/api/v1/chats/<chat>/requests` left the page. Not checked on a signed-in production page. The code path is the same there.

## Fix

Logs now asks `/api/v1/chats/<chat>/requests` for the chosen bot's chat and does not read the workspace flag. The server's access rules did not change: a person who may not see the requests gets `available: false` and no rows, and the page says that they are not available for this bot. A failed next page keeps the rows that are already there and offers "Try again".

## Acceptance

- Requests shows the past requests of the chosen bot, or says that there are none.
- "Loading past requests…" shows only while a request is running.
- After a failed first load, the list fills itself in when the server is back. With two pages loaded, a failed refresh keeps both (D-1279).
- A browser journey covers the first two points.

## Evidence

- `web/test/panel/details-and-logs.test.tsx`: two tests, both fail on the old code.
- `web/e2e/off-happy-path.spec.ts`: "past requests load in Logs, and a list that did not load fills itself in".
- Fixture run on desktop and phone with 45 real past requests: 40 rows load, all 40 stay when the next page fails, and "Try again" then shows all 45.
