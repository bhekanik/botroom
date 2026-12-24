# 11: Server changes the apps need

The apps add no route of their own to the legacy router. Everything they call is on `/api/v1` or on the `/api/auth` allow-list, and every addition goes through the release channel like any other change (D-715, D-702). Most of what the apps need is built by rungs 2c and 2d anyway. This document lists what the native rungs need on top, which rung needs it, and who builds it.

Source baseline: botroom `origin/main` at `58213062` (2026-11-13).

## Every addition is additive once the first phone build exists

D-711 says a v1 shape may change until a client released apart from the server exists, and after that a rung adds and never breaks. The first native TestFlight build on BK's phone is that moment (D-715). From then on:

- A new operation, a new optional field, a new event type and a new enum value are allowed.
- A changed shape is a new operation beside the old one. The old one is `retired` only after every household device runs a build that uses the new one (D-711).
- An added enum value is only safe if the generated Swift types accept it. S515 checks this before N1. The capabilities list is the first case: it is a closed `z.enum` of operation names (`contracts/schemas/operations.ts:67`), and every operation below adds a name to it.

Every new route gets a catalog row (D-045), passes `npm run check:runtime-catalog`, registers its schemas in `openApiDocument()` (`server/http/openapi-document.ts`) and appears in `capabilities` (`server/http/app.ts:74`). Then `npm run contract:export` updates the Swift snapshot in the same pull request ([01](01-architecture.md)).

## What is needed, when, and by whom

| # | Change | Needed by | Built in |
|---|---|---|---|
| 1 | `contract:export`, the snapshot test, `Invalidation` in the document | N1 | N1 (native). N1 is built; the S505 native safety candidate adds typed `approval.read` and check-only `approval.recheck` |
| 2 | `bot.activity` carries `data.activity` on v1 | N1 (fallback until then) | Built on `feat/native-n1-server`, ahead of rung 2d (D-NAT-049) |
| 3 | The conversation and workspace operations of rungs 2c and 2d | N1 to N8 | Rungs 2c and 2d |
| 4 | `devices.register`, `devices.remove`, `devices.test` | N5 | N5, which is main rung 19b |
| 5 | APNs sender with `@parse/node-apn`, the `result` push and `?presence=background` on the event stream (D-NAT-071) | N5 | N5 |
| 6 | `bot.notifications.update` and `push_muted_bots` | N5 (operation and table, for the row's swipe and context menu); N8 moves the switch into the bot profile | N5 |
| 7 | `live-activities.register`, `.end` and liveactivity pushes (built, D-NAT-227); `.start-token` | N10 | N10 |
| 8 | `/api/auth/app-handoff`, `/api/auth/app-exchange`, `botroom://signed-in` | N9 | Built (D-NAT-181) |
| 9 | `session.list`, `session.revoke` and the web's Devices list | N9 | Built (D-NAT-181) |
| 10 | Voice operations on v1 | N6 (dictation), N12 (voice mode) | Rung 2d, last slice |
| 11 | Calls: `push_devices.voipToken`, `sendVoip`, the `calls`, `call_accounts` and `call_bots` tables, the `calls.*` and call settings operations, the `call_me` tool (D-NAT-103) | N12b; the `schedule` trigger in N12c | N12b, N12c |
| 12 | `data.clients.apple.minimumBuild` on `capabilities` (D-NAT-078) | F1 reads it when present | Built on `feat/native-n1-server`; unset until a build must be forced to update |
| 13 | `presence=nearby` on the Mac's stream, and alert pushes routed to an in-use Mac only (D-NAT-084) | N5 | N5 |
| 14 | A typed outcome and a retry for a safety check that failed (D-NAT-082), if S505 finds the 2d contract lacks them | N4 | The contract has `approval.recheck` (S505). N4 hands a held check to the web; the native retry is not built |
| 15 | The web card opens its grant sheet from `?card={target}&grant=open` (D-NAT-083), if the web lacks it | N4 | The web has it (`use-card-grant.ts`). The apps no longer open it (D-NAT-169) |
| 16 | Stop ends everything the request started and settles its waiting cards as stopped (main D-728, D-NAT-088) | N2 checks the root run; the handed-off part when it ships | Main rung 16 (D-731) |
| 17 | `GET /api/v1/chats/{chatId}/bot-computer/view/app`: the live viewer with a bootstrap for the app's message bridge (main D-1195) | The live screen (D-NAT-188) | Built |

## 1. The contract export and its staleness test (N1)

The Swift package builds its types from a checked-in copy of the OpenAPI document (D-NAT-005).

- `package.json` gains `"contract:export": "node scripts/export-contract.ts"`. Node 24 runs the `.ts` file directly, as `check:runtime-catalog` already does.
- `scripts/export-contract.ts` imports `openApiDocument` from `server/http/index.ts` (the function is in `server/http/openapi-document.ts`), serialises it with sorted keys, two-space indentation and a final newline, and writes `apple/Packages/BotroomKit/Sources/BotroomContract/openapi.json`. It needs no server, no sign-in and no network. `openApiDocument()` is a pure function of the zod registries (`server/http/app.ts:28-53`).
- `test/scripts/contract-snapshot.test.ts` builds the same text and compares it with the file. It fails with the one sentence: "Run npm run contract:export and commit apple/Packages/BotroomKit/Sources/BotroomContract/openapi.json." It runs in `npm test`, so the VPS release pipeline and every merge gate run it.
- The document registers `Invalidation` (`contracts/schemas/events.ts:4-7`) as a component, with the optional `data` object of item 2. Today the event stream's body is a bare string (`server/http/app.ts:49`), so the Swift client would have no type for an event.
- The S505 native safety candidate gives `approval.read` a typed `ApprovalViewEnvelope` and adds `approval.recheck` with its own typed receipt. The exported client retains the exact payload, fingerprint, check error and reviewed revision. A successful recheck leaves a separate owner decision. The remaining card families and browser failure recovery still need S505 work before full N4.

Tests: the snapshot test above. A unit test that `openApiDocument().components.schemas.Invalidation` exists.

> Current code (`feat/native-n1-server`): `scripts/export-contract.ts`, `npm run contract:export` and `test/scripts/contract-snapshot.test.ts` are built. The test skips while the branch has no `apple/` folder. The document registers `Invalidation`, `BotFace` and `BotActivity` as components. `approval.read` still has no response schema.

## 2. `bot.activity` carries the derived activity (N1)

The roster's status line and each face's pose come from the bot's activity, which the server derives once (D-055, `server/bots/activity.ts`). The legacy stream sends it in the event (`live.ts:256` publishes `{botId, activity}`) and the web patches from it (`web/src/live/live-events.ts:32-38`). The v1 projection keeps only the ids in `resources` and drops the rest (`server/application/events.ts:31-36`). So a v1 client today must read the whole roster to change one face.

The main contract already allows an optional `data` object of derived values that are not content (D-509, [23](../../blueprint/23-application-contract.md)). The change:

```ts
// contracts/schemas/events.ts
export const InvalidationData = z.object({
  activity: z.object({
    state: z.string(), chatId: z.string().nullable().optional(), label: z.string(),
    since: z.string().nullable().optional(), needsYou: z.number().int().nonnegative(),
    with: z.string().nullable().optional(),
  }).optional(),
  tool: z.string().optional(),     // progress: the tool's kind, never its arguments
  key: z.string().optional(),      // settings.changed: the setting's key, never its value
});
export const Invalidation = z.object({ type, epoch, cursor, resources, data: InvalidationData.optional() });
```

- `createInvalidationFeed` copies `activity` for `bot.activity`, `tool` for `progress` and `key` for `settings.changed`, and nothing else.
- The label is safe to send. `server/bots/activity.ts:3-4` says labels are "fixed user words, never transcript or card text, because they travel in bot.activity events". The event is already scoped to the one account whose view it describes (`live.ts:256`, audience `[account]`).
- `state` is a string, not an enum, so a new state on the server does not break an old app. The app treats an unknown state as `idle`.

This is an assumption about rung 2d, not a change the native rungs make on their own (D-NAT-049). 2d's bots-and-faces slice decides v1's event payloads. Until `data.activity` arrives, the app reads the roster after each `bot.activity`, coalesced at 60 ms. That fallback is correct and slower, so N1 does not wait for 2d's choice.

Tests: a v1 stream test that a `bot.activity` event carries `data.activity` with exactly the six fields, that a `transcript.live` event carries no `data`, and that another account's stream gets neither.

> Current code (`feat/native-n1-server`): built for `activity` only (`server/application/events.ts`, `contracts/schemas/events.ts`). `progress` and `settings.changed` do not carry `tool` or `key` yet. `state.read` also gives each bot its `face` and optional `activity`, and a top-level `attention: {count}` with the attention badge number (`rosterSignals` in `server/bots/roster-signals.ts`, which counts what the web's `actionableCount` counts). Desks and each bot's last line are not in `state.read` yet.

N3 adds optional `data.activityPosition: {epoch, cursor}` to `state.read`.
The runtime captures its numeric cursor synchronously with roster activity.
Native clients use it to discard activity payloads already represented by that roster.
The HTTP `meta.cursor` stays at its pre-read position so invalidation replay cannot miss changes during awaited reads.
Deploy this additive server field before the N3 client. The generated contract and HTTP ordering regression check the field.

## 3. What the apps take from rungs 2c and 2d

These are built by the main ladder. The native rungs depend on them and add nothing to them.

| Native rung | Operations it calls | Built by |
|---|---|---|
| N1 | `capabilities`, `state.read` with each bot's face, activity, desk and last line, the attention count, `events.observe` | Exists, plus rung 2d's bots slice for faces and desks in `state.read` |
| N2 | `desk.open`, `transcript.read` (`before`, `after`, `around`, `entry`, `view=default`), `chat.submit`, `operation.read`, `run.stop`, `run.details` | Rung 2c |
| N4 | `attention.read`, `approval.read` with a typed card, `approval.decide`, every card kind's read and answer | Rung 2d's attention slice and the card operations |
| N6 | `attachment.upload`, `resource.read`, the page open of [23](../../blueprint/23-application-contract.md) ("What is not built") | Rung 2c, and the pages rung |
| N7 | `search.read` (live today, `server/http/app.ts:82-90`), `search.event` | Exists |
| N8 | Bot create, rename and face update, the bot profile reads (Details, Work, Library, Computer read-only) | Rung 2d's bots, memory and computers slices |
| N12 | Voice operations (item 10) | Rung 2d |

Two of these need care for a native caller:

- **Session, not token.** The apps sign in with a session (D-NAT-011). Operations that change a grant, a capability, a credential, a token or a setting are session-only (D-704). The apps call only the ones they show: the Nerd view switch and the per-bot notification switch.
- **The page open must work without a browser.** `GET /pages/:id/open` checks the session and redirects with a one-use grant ([23](../../blueprint/23-application-contract.md)). The app sends it with the cookie, refuses to follow the redirect, and loads the `Location` URL in a `WKWebView` with a non-persistent store (D-NAT-020). So the session cookie never enters the web view. The route must answer a cookie-bearing request with no `Origin` the same way it answers a browser.

## 4. Device registration (N5)

> Implementation on `feat/native-n5-server`, pending release: device registration, removal, testing and `devices.read` are built. Registration also requires `appBuild`. See [the server reference](../apns-server.md).

`devices.register` and `devices.remove` are the operations doc 25 asked for (D-045, D-464). `devices.test` sends the test notification that doc 24's lifecycle asks for after enabling ([24](../../blueprint/24-attention-and-notifications.md)). All three are session-only, because a device is part of how the account is reached and a token must not add one (D-704).

```ts
// contracts/schemas/devices.ts
export const DeviceRegister = z.strictObject({
  token: z.string().regex(/^[0-9a-f]{64,200}$/),
  environment: z.enum(['sandbox', 'production']),
  platform: z.enum(['ios', 'macos']),
  bundleId: z.string().min(1).max(155),
});
export const DeviceRemove = z.strictObject({ id: z.uuid() });
export const DeviceTest = z.strictObject({ id: z.uuid() });
export const Device = z.object({
  id: z.uuid(), platform: z.enum(['ios', 'macos']), label: z.string(),
  createdAt: z.number().int(), lastSeenAt: z.number().int(), lastSuccessAt: z.number().int().nullable(),
});
```

| Operation | Route | Response `data` |
|---|---|---|
| `devices.register` | `POST /api/v1/devices` | `201 {id, registeredAt}` for a new row, `200` with the same shape for an existing token |
| `devices.remove` | `POST /api/v1/devices/remove` | `200 {removed: boolean}` |
| `devices.test` | `POST /api/v1/devices/test` | `200 {delivered: boolean}` |

Rules:

- `register` is idempotent on `token`. A token another account holds moves to the caller (D-NAT-042). The row records the caller's `sessionContext` (`access.mjs:130`) and a label built from the platform: "iPhone · Botroom app" or "Mac · Botroom app".
- `bundleId` must equal `BOTROOM_APNS_TOPIC`. Anything else is `422 unknown_bundle`, because APNs would refuse every send to it.
- An account holds at most 10 devices. An eleventh drops the oldest by `lastSeenAt`, which is what `push.subscribe` does today (`push.ts:106-107`).
- `remove` of an id that is not the caller's answers `{removed: false}`, not 404, so the answer does not say whether the id exists (`push.ts:113-117` does the same).
- With APNs not configured, `capabilities` leaves out all three operations and each answers `503 unavailable`. The app then hides the notification row with "Notifications aren't set up on this Botroom." It never shows a switch that cannot work.
- A token principal gets `403 operation_denied`.

Errors: `400 invalid_input` for a bad token, environment, platform or unknown field. `401`. `403` for a token. `422 unknown_bundle`. `503 unavailable`.

Tests (`test/identity/devices.test.ts`): strict bodies and query refusal. Idempotent register. A token moving between accounts. The ten-device cap. A foreign id on remove. A token principal refused. Absent from capabilities when APNs is off.

## 5. The APNs sender (N5)

> Implementation on `feat/native-n5-server`, pending release: the shared announce path sends APNs alerts, results and badge updates. Session checks, token pruning, retries, Mac presence routing and per-bot muting are built. S506 still needs live TestFlight delivery. See [the server reference](../apns-server.md).

Push goes straight from the coordinator to Apple with token auth (D-109, D-NAT-021). It is a second transport inside the existing announce path, not a second decision about who is told. `Push.scan` and `Push.announce` (`push.ts:146-177`) already decide which accounts see an item. The change passes each payload to two transports, web push and APNs. So one rule about who is told feeds both, and a fix to one fixes both.

### Configuration

| Variable in `/etc/botroom/botroom.env` | Value |
|---|---|
| `BOTROOM_APNS_KEY_ID` | The 10-character key id of the `.p8` key |
| `BOTROOM_APNS_TEAM_ID` | BK's Team ID |
| `BOTROOM_APNS_KEY_FILE` | `/etc/botroom/apns/AuthKey_<KEYID>.p8`, mode 0600, owner root |
| `BOTROOM_APNS_TOPIC` | `xyz.planetaryescape.Botroom` (D-NAT-077) |

The key is a host secret like `BETTER_AUTH_SECRET` ([28](../../blueprint/28-delivery-and-operations.md)): never in Git, a release archive, evidence, a chat or a log. 1Password holds the copy BK can restore from. [12](12-testing-and-release.md) has the steps to create it. If any of the four is missing, APNs is off and the server says so in `capabilities`.

`apns.ts` holds two `@parse/node-apn` providers, created on first use: `production: true` for TestFlight builds and `production: false` for development-signed builds. Each device row names its environment. One provider token is reused for at least 20 and at most 50 minutes. Apple refuses a token refreshed more often than every 20 minutes and one older than 60 (R7). S506 confirms that `@parse/node-apn` refreshes inside that window, and that the package passes the repo's dependency checks (seven-day minimum release age, no install scripts). If it fails them, doc 25's fallback applies: one file on `node:http2`.

### Payload

Amended by D-1221: the payload now carries the message itself. The current shape and categories are in [07](07-needs-you-and-notifications.md#the-payload-carries-the-message-itself) and `server/notifications/apns-payloads.ts`. The plan below is the N5 starting point.

The custom keys are exactly B3's: `{v:1, kind, botId, botName, tag, url, cardId?}`. `kind` is `input`, `escalation`, `result` or `test` (D-511, D-693). No message text, card text, tool argument, file name, secret or word a bot wrote ever goes in (Q28, D-056). The `aps` dictionary carries only fixed words and the bot's name (D-NAT-043).

```json
{
  "aps": {
    "alert": { "title": "ButlerBot", "body": "Needs you · 2 asks" },
    "badge": 3,
    "category": "approval",
    "thread-id": "bot:<sha256(botId) base64url, 22 chars>",
    "mutable-content": 1,
    "interruption-level": "time-sensitive"
  },
  "v": 1, "kind": "input", "botId": "<id>", "botName": "ButlerBot",
  "tag": "<per-chat tag, as web push>", "url": "/b/<botId>/c/<chatId>?card=approval-<id>",
  "cardId": "approval-<id>"
}
```

| Field | Rule | Reason |
|---|---|---|
| `alert.title` | The bot's name, at most 60 characters | The web's title (`describePush`, `web/pwa/sw.js:91-100`) |
| `alert.body` | `input`, `escalation`: "Needs you", or "Needs you · N asks" when more than one waits (at most 99). `result`: "A reply is waiting" (D-NAT-053; the web takes the same words). `test`: "Notifications are on for this device." with title "Botroom" | The same sentences on every surface (D-NAT-028) |
| `badge` | The account's actionable count: input, failure and escalation rows | The same number as the web's count (D-184) |
| `category` | `approval` only when the push stands for exactly one waiting ask and that ask is an approval card (D-NAT-054). `open` for every other push, including "Needs you · N asks" | `approval` offers **Run once**, **Don't run** and **Open** (D-450, D-NAT-022). Doc 25's `question` and `policy` categories had the same single action, so they are one category |
| `thread-id` | Per bot | The system groups a bot's notifications together |
| `mutable-content` | `1` | The notification extension adds the face (D-NAT-036) |
| `interruption-level` | `time-sensitive` for `input` and `escalation`, `active` for `result` and `test` | A waiting ask blocks a bot. The person's Focus settings still decide whether it breaks through |
| `sound` | absent | Doc 24: "no sound" |
| `cardId` | The ask's target, present on `input` | The action handler reads the card before it answers (D-NAT-022) |

Headers: `apns-push-type: alert`, `apns-priority: 10`, `apns-topic: <BOTROOM_APNS_TOPIC>`, `apns-expiration` = now + 3,600 s (doc 24's TTL), `apns-collapse-id` = `<kind>:<sha256(botId) base64url, 22 chars>` so a burst for one bot and kind collapses to one banner (B3).

### Who is told and when

The sender sends what the announce path decides, and only that:

- A new `input` item: an approval, a question, a credential request, a setting card, a skill draft, a schedule proposal or change (D-462). This is what `Push.items` sends today (`push.ts:140`).
- An `escalation`, when it exists. No escalation item exists in the code yet ([24](../../blueprint/24-attention-and-notifications.md) "Current code").
- A `result` that ends a person's request while that person is not in the conversation (D-693, D-NAT-071). N5 builds it, with the rule of [24](../../blueprint/24-attention-and-notifications.md#who-is-told): the request ended when it is done, blocked or needs a decision; the person is in the conversation when it is open, visible and focused on one of their devices, the condition a view receipt uses; a request that ends on a card sends that card's push and no second one; the push goes to the account that made the request. Both transports share the announce path, so web push carries it too.
- Never a `failure` (D-462).
- Not the owner's release notices. `ops/release/notify.mjs` sends `kind: 'release'` over web push (`web/pwa/sw.js:102-107`). APNs does not carry it in N5.

Before each send the sender drops the device if `push_muted_bots` holds `(account, botId)`, and deletes the row and skips it if its session no longer exists ([02](02-data-model.md)).

When the account's actionable count falls (an item answered on another device, or a card that expired or was withdrawn, D-NAT-081), the sender sends a badge-only push to that account's devices: `aps: {badge: N}`, `apns-priority: 5`, collapse id `badge` (D-NAT-044). Without it, the lock-screen badge would still say 2 after BK answered both asks on the Mac.

Banner suppression is the app's job. The server cannot know which conversation is on screen, so the app's `willPresent` handler returns no banner for a push about the bot whose conversation is open in the foreground (doc 25).

### The away check ignores a background Mac stream (N5)

The Mac keeps its event stream open while the app runs, also when no Botroom window is in front (D-NAT-046). That stream must not count as "in the conversation", or a task handed off from the quick panel would never push. So:

- While no Botroom window is key and visible, the Mac app opens its stream as `GET /api/v1/events?presence=background`. When a window becomes key, it reopens the stream without the flag, with `Last-Event-ID`, so no event is lost.
- The server leaves a stream that carries `presence=background` out of the away check. It still sends that stream every event.
- The iPhone never sends the flag, because its stream runs only in the foreground.
- The events route declares the parameter in the OpenAPI document, because v1 refuses a query parameter it does not know ([23](../../blueprint/23-application-contract.md#method-media-and-query-strictness-are-per-route)).

**An in-use Mac takes the alert push (D-NAT-084).** The parameter has a second value, `presence=nearby`: no Botroom window is key, but the Mac's screen is unlocked and its last input was under 2 minutes ago. The Mac reopens its stream with `Last-Event-ID` when its state changes between unflagged, `nearby` and `background`, so no event is lost. While any of an account's Mac streams is unflagged or `nearby`, the sender sends that account's alert pushes to that Mac's device row and not to its iPhones. Badge-only pushes still go to every device. `nearby` never counts for the away check: only an unflagged stream with the conversation open is "in the conversation" (D-693). Tests: an alert goes to the Mac only while its stream is `nearby`; it goes to every device once the stream is `background`; badge-only pushes reach the iPhone either way.

### Bounds and failures

| Answer from APNs | Action |
|---|---|
| `200` | Update `lastSuccessAt` |
| `410 Unregistered`, `400 BadDeviceToken`, `400 DeviceTokenNotForTopic` | Delete the device row. No retry |
| `403 ExpiredProviderToken`, `403 InvalidProviderToken` | Make a new provider token, retry once. On a second failure, log the reason and stop sending until the configuration changes |
| `429 TooManyRequests`, `500`, `503`, a network failure | Retry twice with backoff (1 s, then 4 s), then drop. The badge and the attention list repair a missed push (doc 25) |

- At most 6 pushes per device per 60 s, across all kinds. Beyond that, a push is dropped, not queued ([24](../../blueprint/24-attention-and-notifications.md)).
- A failed push never changes the item, the run or the card that raised it.
- Items waiting at startup are not announced. `push_sent` already makes this true (`Push.start`, `push.ts:129-134`), and APNs uses the same record.

Tests (`test/notifications/apns.test.ts`, with an injected fake provider as `push.test.ts` injects `send`): the payload for each kind, pinned so that no text from a message, card or file can appear (amended by D-1221: the tests now pin the message `body`). The category for an approval and for a question. A muted bot. A device whose session ended. 410 deletes. Expired provider token retries once. The 6-per-minute cap. The badge-only push on a falling count. A second account's item never reaches the first account's device. A `result` pushes when the person's only stream carries `presence=background`, and does not push while a stream without the flag shows that conversation.

## 6. Muting a bot's notifications (N5; profile switch N8)

```ts
export const BotNotificationsUpdate = z.strictObject({ operationId: OperationId, muted: z.boolean() });   // botId is the path parameter
```

| Operation | Route | Response `data` |
|---|---|---|
| `bot.notifications.update` | `POST /api/v1/bots/:botId/notifications` | `{botId, muted}` |

- Session-only, because it is a setting (D-704).
- Idempotent by its value: muting a muted bot changes nothing.
- A bot the caller cannot see answers `404`, like a missing one.
- The mute is per account and server-side, because the server decides what to send (doc 25). The bot's row in `state.read` carries `notificationsMuted` so the switch shows the truth.

Tests: mute stops APNs and web push for that bot and that account only. Bot deletion removes the row (it carries `botId`).

## 7. Live Activities (N10)

A Live Activity shows a working bot's name, one-line status and elapsed time on the Lock Screen and in the Dynamic Island (B4). It never shows text from the conversation. The iPhone suspends the app soon after it locks, so only the server can end the activity (D-NAT-227).

| Operation | Route | Input | Response `data` |
|---|---|---|---|
| `live-activities.register` | `POST /api/v1/live-activities` | `{activityId, token, environment, botId, chatId, startedAt}` | `{id}` |
| `live-activities.end` | `POST /api/v1/live-activities/end` | `{activityId}` | `{ended: boolean}` |

- Both are session-only. `register` answers `404` for a bot or conversation the caller cannot see. It needs no registered device, because iOS gives a Live Activity its own push token even when notifications are off.
- The server sends `apns-push-type: liveactivity` to topic `xyz.planetaryescape.Botroom.push-type.liveactivity`. The content state is `{phase, statusText, startedAt}`, the shape of `BotWorkActivityAttributes.ContentState`. `startedAt` counts seconds from 1 January 2001, because ActivityKit decodes dates that way.
- An update goes with `apns-priority: 5` when the status line changes, and every 10 minutes while nothing changes. It carries a `stale-date` 15 minutes ahead.
- The ending goes with `apns-priority: 10` and `event: end`. The work must have stopped for 5 seconds, because one request can run in several parts with a short gap between them. **Reply ready** stays for 15 seconds. **Needs you** and **Did not finish** stay for 2 minutes.
- An ending that APNs does not accept is sent again, at most a minute apart. A dead token removes the row.
- A session that ends dismisses its activities at once. A row is removed after 8 hours, the system's own limit.
- While a row exists, the server checks once a second, also with no app or browser connected.

`server/notifications/live-activities.ts` owns this, and `test/notifications/live-activities.test.ts` checks it. Push-to-start and its `start-token` operation wait for **Follow**.

## 8. Passkey sign-in through the web sheet (N9)

A native passkey is impossible on a tailnet-only host, because Apple's CDN must fetch the association file (D-108, R12). The app opens the web sign-in page in `ASWebAuthenticationSession` and receives a one-use code (D-NAT-011). S510 tests the whole flow on the tailnet origin.

The flow, with the PKCE binding of D-NAT-045:

1. The app makes a random 32-byte `verifier`, its `challenge` = base64url SHA-256, and a random `state`.
2. The app opens `https://<origin>/app-sign-in?challenge=<challenge>&state=<state>` in `ASWebAuthenticationSession` with `prefersEphemeralWebBrowserSession = true` and callback scheme `botroom`.
3. The page signs the person in with a passkey or password if needed. It then shows "The Botroom app is asking to sign in as {name}" with **Cancel** and **Sign in** (doc 25).
4. **Sign in** posts `POST /api/auth/app-handoff {challenge, state}` with the sheet's session. The browser sends `Origin`, so Better Auth's check passes.
5. The server stores `sha256(code)`, the user id, the challenge, the state and the sheet's session id, with a 60-second expiry. It answers `{code}`.
6. The page navigates to `botroom://signed-in?code=<code>&state=<state>`. The session hands the URL to the app.
7. The app checks `state`, then posts `POST /api/auth/app-exchange {code, verifier}` with no cookie and with `Origin` equal to the profile's origin, as every auth POST does (D-NAT-076).
8. The server checks that the code exists, is unused and unexpired, and that `SHA-256(verifier)` equals the challenge. It marks the code used, creates a new Better Auth session for the user, ends the sheet's session, and answers like `/api/auth/sign-in/email`: `Set-Cookie` plus `{user: {id, name, email}}`. The app's sign-in code then handles both paths the same way.

Rules:

- Both routes join the `access.mjs` allow-list (`access.mjs:172-187`) and its rate limit of 5 per minute, like sign-in.
- An expired, used, or wrong-verifier code gets `400` with one plain sentence: "This sign-in link has expired. Try again from the app." No session is made.
- The sheet's session ends at redemption, so a sign-in through the app never leaves a second web session behind (D-NAT-045).
- The new session's user agent is the app's fixed `User-Agent`, so the Devices list names it ([01](01-architecture.md)).
- `/app-handoff` refuses a session signed in two minutes ago or more with `403` "This sign-in took too long. Close this and try again from the app." The new session keeps the sheet session's sign-in time as its `createdAt`, so a hand-off never makes a session fresher than its sign-in (D-NAT-181).
- The verifier has RFC 7636's form: 43 to 128 of `A-Z a-z 0-9 - . _ ~`. Any other verifier gets the same `400` and uses up the code.
- The page hands off and **Cancel** signs out only a sign-in that the web's sign-in page made for this link. A browser that was already signed in sees "Sign in from the app" and keeps its sign-in.

Tests (`test/access/app-exchange.test.ts`): a happy path. Expired after 60 s. Reused. Wrong verifier. A verifier of the wrong length. A code redeemed for a user that no longer exists. The sheet's session ended. A stale sign-in. The kept sign-in time. Both rate limits.

Built as D-NAT-181 says, with three differences from the list above. The plugin is `server/access/app-handoff.ts`. The server keeps no state, because the app checks it. A wrong verifier also uses up the code, and a code whose sheet session ended is refused.

## 9. The web's Devices list (N9)

Each native session is an ordinary Better Auth session. Doc 25 says it "appears in Settings → Account on the web and can be revoked there", but no session list exists today. The access allow-list has no session route (`access.mjs:172-187`). N9 adds it.

```ts
export const SessionSummary = z.object({
  id: z.string(),                 // the session's context: sha256 of the session id (access.mjs:130); grants nothing
  current: z.boolean(),
  label: z.string(),              // "iPhone · Botroom app", "Mac · Safari"; derived, never the raw user agent
  createdAt: z.number().int(), lastActiveAt: z.number().int(),   // Better Auth createdAt and updatedAt
  push: z.boolean(),              // a push_devices row belongs to this session
});
export const SessionRevoke = z.strictObject({ id: z.string().min(1).max(128) });
```

| Operation | Route | Response `data` |
|---|---|---|
| `session.list` | `GET /api/v1/account/sessions` | `{sessions: SessionSummary[]}` |
| `session.revoke` | `POST /api/v1/account/sessions/{sessionId}/revoke`, body `{}` | `{revoked: boolean}` |

The names follow `token.list` and `token.revoke` (D-NAT-181). This device answers `400` "Use Sign out to sign out this device."

- Session-only (D-704). The list holds only the caller's own sessions.
- The label comes from the session's stored `userAgent` (`node_modules/@better-auth/core/dist/db/get-tables.mjs:128`). The app's fixed `User-Agent` makes "Botroom app" labels exact. For a browser, the same short form as `deviceLabel` in `push.ts:207-212`.
- Revoking deletes the session and its `push_devices` row. The revoked device's next request gets `401`, and its stream ends within 15 s at the next ping (`server/http/events.ts:37-41`).
- The web shows the list in Settings → Account under **Devices**: label, "This device" for the current one, last active, and **Sign out** on each other row. The words follow the web's Settings rows.

**How it should feel.** The Devices list is the house's front-door key rack: calm, short and plainly in the person's control. The eye lands on the device labels, "iPhone · Botroom app" and "Mac · Botroom app", with "This device" marked; times and the push mark recede into muted text. The key micro-interaction is **Sign out** on a lost phone: one confirmation, then the row leaves only when the server answers (D-NAT-029), and the phone stops getting notifications within one ping.

Tests (`test/access/sessions.test.ts`): only the caller's sessions. Revoke ends the stream at once through the session-ended hook. A foreign id answers `{revoked: false}`. Revoke removes the push device. A token is refused.

## 10. Voice operations on v1 (rung 2d)

The [v1 speech routes](../../http-api.md) accept recordings for transcription and return speech for playback. Streaming clients use the realtime WebSocket. [Test a call](../../live-calls.md) to check the microphone and speaker.

## 11. Calls (N12b)

A bot can ring the person's iPhone (D-NAT-091). The call rides on N5's APNs sender and N12's voice operations, and the server adds a ring, a call record and two switches (D-NAT-103). Everything ships in N12b through Botroom's release channel, before the app build that uses it (D-715). The main-log entry for the ring as an exception to [24](../../blueprint/24-attention-and-notifications.md)'s "no sound" lands first.

| Change | Detail |
|---|---|
| `push_devices.voipToken` | A nullable, unique column ([02](02-data-model.md#server-tables-the-apps-need)). `devices.register` gains an optional `voipToken` (lowercase hex from `pushRegistry(_:didUpdate:for:)`), accepted only with `platform: 'ios'`. D-NAT-042 applies: one VoIP token belongs to one account. `devices.remove` and the session's end clear it. APNs answering 410, `BadDeviceToken` or `DeviceTokenNotForTopic` deletes it |
| `apns.ts` `sendVoip` | `note.pushType = 'voip'`, `note.topic = 'xyz.planetaryescape.Botroom.voip'`, `note.priority = 10`, `note.expiry = 0` (deliver now or never), no collapse id, payload `{v: 1, callId, botName, expiresAt}` with `expiresAt` 45 s ahead. Same providers and provider token as N5. `@parse/node-apn` 8.2.0 passes `pushType` to `apns-push-type` and `expiry >= 0` to `apns-expiration` (`lib/notification/index.js:97-107`) |
| Tables | `calls`, `call_accounts` and `call_bots` ([02](02-data-model.md#server-tables-the-apps-need)) |
| Call operations | `calls.ringing`, `calls.answer` (first device wins; idempotent for the same device), `calls.decline`, `calls.unanswered`, `calls.end`, `calls.read`. Session only; a token principal gets `403`, as for `devices.*` |
| Settings operations | `account.calls.update {operationId, on}` and `bot.calls.update {operationId, onNeedsYou}` with `botId` as the path parameter. Session only (D-704). `state.read` carries `callsOn` for the account and `callOnNeedsYou` per bot, so the switches show the truth |
| Call tools | [Trigger rules](07-needs-you-and-notifications.md#a-bot-can-ring-the-iphone-instead-of-pushing-in-n12b) distinguish queued `done` and `needs_you` requests from immediate `urgent` calls. `call_back_later` schedules one callback |
| The announce path | Routine attention items use ordinary pushes. Only an explicit urgent call can use a queued needs-you request or the bot’s urgent-call switch. A requested completion call still rings at the end of its request (D-NAT-215). |
| Fallback | No `calls.ringing` from an iPhone within 20 s, `calls.unanswered` after its 40 s ring, or a dead VoIP token: that iPhone gets the ordinary push, which carries the message itself (D-1221). `calls.decline` sends nothing more. The first `calls.answer` wins, and the other iPhones end their calls as answered elsewhere (D-NAT-094) |
| Timers | The 20 s ringing deadline and the 45 s ring timeout live in memory. A server restart ends any `queued` or `ringing` call as `server_restart` and never rings again, because [24](../../blueprint/24-attention-and-notifications.md) says a restart must not fire last night's backlog at a phone |
| Bounds | One live call per account; one call per request and per item (`UNIQUE (account, trigger, target)`); a fuse of 4 rings per account per hour, after which the push rules apply and the server logs a fault (D-NAT-100) |
| Voice | [Realtime voice](../../blueprint/22-voice.md#realtime-calls) uses the chat ID. Classic mode uses transcribe and speak |

For a schedule with `delivery: "call"`, the runner records the reply and marks the occurrence delivered before requesting a ring. The occurrence ID identifies the call. A failed ring leaves the reply in chat. Arrival watches skip this step.

Run `node --test test/notifications/calls.test.ts` to check call handling and schedule delivery settings with a fake push provider.

### `state.read` says which bots are group-only (N11)

Each bot in `state.read` carries an optional `access: {groupOnly}`. `groupOnly` is true when the person sees the bot only through a group: they cannot see the bot itself and have no direct conversation with it. The server already worked this out for the roster and dropped it from the reply (`server/entry/chat-applications.ts`); `/api/v1/workspace` sends the same flag to the web. The apps leave such a bot out of the room and the bot list, as the web does (D-NAT-183). `test/groups/groups.test.ts` and `RealServerTests` check it. It is additive.

## 12. The minimum build (when needed)

`capabilities` gains an optional `data.clients.apple.minimumBuild`, an integer in the apps' build-number form, UTC `yyyyMMddHHmm` (D-NAT-026, D-NAT-078). It is additive. The server sets it only when a released build must stop: a card drawn wrong, a send posted twice. The value comes from `/etc/botroom/botroom.env` (`BOTROOM_APPLE_MINIMUM_BUILD`), so setting it needs no release. A value that is not a real UTC time from 2025 to 2100 stops the server at start (`server/http/client-builds.ts`). The app gate ships in F1, so every build can read it. Rolling back an app build ([12](12-testing-and-release.md#rollback-means-expiring-the-build-and-shipping-the-last-good-one)) sets it to the first good build.

## What the apps never ask the server for

- No route only the apps can call. Every operation above is open to the web on the same terms (D-342).
- No change to who is told, what an approval binds to, or what a token may do.
- No public exposure of the host. The APNs path is outbound only, and Funnel stays off (D-NAT-025).


## D-774 needs live roster facts before native pin callers

The shared [roster contract](../../blueprint/23-application-contract.md#every-client-shares-personal-roster-order) owns recency, pins and revisioned saves.
Native preserves the server's bot order and decodes the additive optional metadata. Cached state stays account-scoped.
Do not sort from an activity timestamp, a cached page or a private backing chat.
Wait for the accepted server source before enabling pin writes, then verify installed iPhone and Mac behavior.
This prerequisite does not hold unrelated native work or publication.
