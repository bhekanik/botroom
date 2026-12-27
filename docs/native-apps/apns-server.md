# The coordinator sends native notifications through APNs

Set these variables in the coordinator environment before restarting it:

```dotenv
BOTROOM_APNS_KEY_ID=<APNs key ID>
BOTROOM_APNS_TEAM_ID=TEAMID1234
BOTROOM_APNS_TOPIC=xyz.planetaryescape.Botroom
BOTROOM_APNS_KEY_FILE=/etc/botroom-apns/AuthKey_<KEYID>.p8
```

Keep the key outside the repository and release archive. The service account must be able to read it.
If any variable is missing, APNs stays off and logs one configuration message at startup.
The device operations disappear from `capabilities` and return `503 unavailable`.

Use an APNs authentication key from Apple Developer, not an App Store Connect API key.
Place the `.p8` file in a folder readable by the service account (for example `/etc/botroom-apns/AuthKey_<KEYID>.p8`, owned `root:botroom`, mode `0640`, in a `0750` folder), since `/etc/botroom/` is root-only. Set the four variables in `/etc/botroom/botroom.env`.

## Each registration belongs to a signed-in session

Call `POST /api/v1/devices` with the app's session and this body:

```json
{
  "token": "<64–200 lowercase hex characters>",
  "platform": "ios",
  "environment": "production",
  "bundleId": "xyz.planetaryescape.Botroom",
  "appBuild": "202611131009"
}
```

`platform` accepts `ios` or `macos`. Use `production` for TestFlight and `sandbox` for development builds.
The server returns `201 {id, registeredAt}` for a new token and `200` for an existing token, inside the v1 envelope.
Registration refreshes the app build and session link. A token moves to the account that registers it.
An account keeps ten devices. A new registration evicts the least recently registered device beyond that limit.

`GET /api/v1/devices` returns `{devices: [...]}` with each device's id, platform, environment, app build, label and timestamps.
The response excludes the APNs token and session context.
`POST /api/v1/devices/remove {id}` returns `{removed: boolean}`.
`POST /api/v1/devices/test {id}` returns `{delivered: boolean}`.
A foreign id returns `false`. Personal tokens cannot call these operations.
Signing out or revoking a session removes its devices immediately. Each send also checks the session's expiry and registration ownership.

Unknown fields, invalid bodies and unsupported query parameters return `400 invalid_input`.
A bundle id that differs from the configured topic returns `422 unknown_bundle`.
POST bodies require JSON and cannot exceed 4,096 bytes.

## Alerts share the web notification decision

The existing `Push` service selects the account and item once for both transports.
APNs carries attention alerts and one result when the person's request finishes while they are away.
Startup items do not produce alerts. Badges carry the account's attention count, including failures, and update when the count falls.

The alert's title is the bot's name and its body is the message itself, at most 220 characters (D-1221).
`server/notifications/apns-payloads.ts` builds it. The payload also carries ids, the in-app link, and the item's expiry and answer options when it has them.
A `release` alert is the exception: its title is `Botroom release`, its body is fixed text, and it leaves the badge as it is (D-1263). The release pipeline sends it, not the running server (`ops/release/notify.ts`).
A single waiting approval, policy card, setting card or question gets its own category with lock-screen actions. Results and escalations use `reply`. Multiple asks and other card kinds use `open`.
Alerts play the default sound unless the item is `passive`. Badge-only pushes contain only `aps.badge` and use priority `5`.

An alert for a bot's own conversation also carries `content-available: 1`, so iOS can wake the app to read that conversation before the person opens it (D-1283). Group, test and release alerts do not. Apple describes `content-available` only for [silent pushes without an alert](https://developer.apple.com/documentation/usernotifications/generating-a-remote-notification), and it does not guarantee that a background push is delivered. So the app also reads what it missed when it opens. Do not make a feature depend on this wake-up.

When an item stops waiting, expires, or its chat has no unread reply, the server sends each of the account's devices a background push with `kind: 'clear'` and priority `5`.
It names the notification tags, card ids and chat ids to remove, and the app removes the matching delivered notifications.
`push_active` records each delivered alert until that clear goes out (`server/notifications/push-lifecycle.ts`).

The event stream accepts `presence=background` or `presence=nearby`.
Neither counts as looking at a conversation. A foreground stream needs a recent presence report for that conversation.
An active Mac receives alert pushes instead of the account's iPhones. Badge updates reach every device.

`POST /api/v1/bots/{botId}/notifications {operationId, muted}` changes that account's preference for a visible bot.
`state.read` includes `bots[].notificationsMuted`. A mute stops both web and APNs alerts. Bot deletion removes the preference.

## The server updates and ends Live Activities

`POST /api/v1/live-activities` gives the server the push token of one Live Activity, and `POST /api/v1/live-activities/end` forgets it.
The server updates that activity while the bot works and ends it when the run ends ([rules](blueprint/11-server-changes.md#7-live-activities-n10)).
These pushes use the same key, with the topic `<BOTROOM_APNS_TOPIC>.push-type.liveactivity`. They need no new setting.

## The sender bounds retries and refreshes credentials

The lockfile pins `@parse/node-apn` to `8.2.0`, published on 2026-11-01.
The lockfile overrides `node-forge` with `1.4.4`, the lowest release with no known advisory, to remove the APNs dependency's audit findings.
The provider renews after 40 minutes of use. Sandbox and production use separate providers.
A test verifies the library's ES256 JWT signature, issuer and key id with a generated fixture key.

`410`, `BadDeviceToken` and `DeviceTokenNotForTopic` remove the matching registration.
A stale send cannot remove a registration that moved to another session.
Authentication errors renew the provider and retry once. A second authentication error stops APNs until restart with fixed configuration.
Network errors, `429`, `500` and `503` retry after one and four seconds, then stop.
Each device accepts six notifications per minute. Logs omit device tokens, key contents and notification content.

Run the focused checks:

```sh
agent-work run -- node --test --test-isolation=none --test-force-exit test/identity/devices.test.ts test/notifications/apns.test.ts
agent-work run -- npm run typecheck
npm run contract:export
npm run check:runtime-catalog
```
