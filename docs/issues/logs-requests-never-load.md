# The Requests list in Logs never loads

Status: open.

## Problem

Open Logs, choose a bot, then choose Requests. The page shows "Loading past requests…" and stays there. It never asks the server for the list. On the All tab the list is missing, with no message.

`web/src/activity/LogsRequestsSection.tsx` asks for the list only when the workspace state has `userRequests.available === true`. Logs has no open chat, so it reads `/api/v1/workspace` without a chat, and `server/runtime/wire/surface-snapshot.ts` then sends `userRequests: null`. The query stays off, and a query that is off counts as pending, so the page says that it is loading.

Seen on 26 December 2026 with the browser test fixtures and the web build of `7138ada42`, from a direct link and from an open chat. No request to `/api/v1/chats/<chat>/requests` left the page. Not checked on a signed-in production page. The code path is the same there.

## Next step

Do not read `userRequests` from the workspace here. Ask `/api/v1/chats/<chat>/requests` for the chosen bot's chat, and treat `available: false` in that answer as "not available".

## Acceptance

- Requests shows the past requests of the chosen bot, or says that there are none.
- "Loading past requests…" shows only while a request is running.
- After a failed first load, the list fills itself in when the server is back. With two pages loaded, a failed refresh keeps both (D-1279).
- A browser journey covers the first two points.
