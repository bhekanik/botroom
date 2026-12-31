# The Linux app alerts for an old unread reply at each start

Status: open.

## Problem

On 2026-12-31 the installed app showed "A new reply is ready." a few seconds after each of two starts. No new reply had arrived. A click on the second alert opened a chat whose unread replies were from November and December.

`notifyForAttention` in `web/src/notifications/notifications.ts` keeps the items it has seen in memory. After a start that list is empty, so the first unread item counts as new. A browser tab with alerts turned on does the same. It shows more in the Linux app, because alerts are on by default there.

## Next step

Decide what the first load should do. One option is to record unread replies as seen without an alert, and still alert for approvals and questions that wait for the person. Cover it in `web/test/pwa/attention-notifications.test.ts`.
