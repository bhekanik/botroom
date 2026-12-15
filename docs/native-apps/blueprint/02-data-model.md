# 02: Data model

The apps hold very little. The coordinator is the system of record ([02](../../blueprint/02-data-model.md)). On the device there is a list of connection profiles, one session per account in the Keychain, a cached first frame, the person's drafts, a ledger of commands that left the device, face stills for the extensions, and the push registration. Each is below as the Swift type that `BotroomCore` defines. The second half is the four server tables that the native rungs add.

Source baseline: botroom `origin/main` at `58213062` (2026-11-13).

## Conventions follow the server's

- **Ids are the server's strings, kept opaque.** The app never parses an id and never mints one, except an `operationId` (rule below). An entry id is a string or an integer on the wire (`NativeId` in `contracts/schemas/operations.ts:6`), so Swift holds it as `NativeID` and compares by its string form, as the web does (`sameId` in `web/src/transcript/transcript-window.ts:40`).
- **An `operationId` is a lowercase UUID the app creates** before it sends a command. The server lowercases it too (`OperationId` in `contracts/schemas/chat.ts:5`).
- **Instants on the device are `Date` values, encoded as epoch milliseconds**, and the names end in `At` (`createdAt`, `lastSentAt`). This matches the main convention, "Instants are integer epoch milliseconds, and the name ends in `At`" ([02](../../blueprint/02-data-model.md)). A server instant keeps the server's own form. Activity's `since` is an ISO string today (`activity.mjs:110`), so the app keeps it as the server sent it.
- **Names match the contract.** A field the server names `chatId`, `botId`, `cardId` or `accountId` has the same name in Swift. The product word for a bot's conversation is "conversation". `chatId` stays on the wire because it names storage, not a product noun (D-461).
- **Every file the app writes starts with `"v": 1`.** A cache file that does not decode, or has another `v`, is deleted and rebuilt from the server. A drafts or ledger file that does not decode is renamed to `<name>.unreadable-<epoch ms>.json` and kept, because it holds the person's words or a command identity. It is never deleted silently.
- **Everything with account data is keyed by partition.** `PartitionKey` is the first 32 hex characters of `SHA-256("<origin>\n<accountId>")`. Paths are in [01](01-architecture.md).

```swift
public struct NativeID: Codable, Hashable, Sendable, CustomStringConvertible {
  public let description: String           // "123" or "a1b2…"; equality is by this string
  // Decodes from a JSON string or a JSON integer, encodes back to the same JSON kind.
}

public struct PartitionKey: Codable, Hashable, Sendable, RawRepresentable {
  public let rawValue: String              // 32 lowercase hex characters
  public init(origin: URL, accountId: String)  // SHA-256("\(origin)\n\(accountId)").prefix(32)
}
```

## Connection profiles say which server and which account

A profile is the doc 25 shape (D-110, B5 in the ledger): an origin, a kind, an account and a label. The app ships the household's default address and the owner may change it (D-NAT-110).

```swift
public struct ConnectionProfile: Codable, Hashable, Sendable, Identifiable {
  public enum Kind: String, Codable, Sendable { case https, tailscale }
  public var origin: URL          // scheme, host and port only: no path, query, fragment or credentials
  public var kind: Kind           // .tailscale makes the unreachable line name Tailscale (D-NAT-025)
  public var accountId: String    // user.id from the sign-in response
  public var label: String        // the origin's host, shown under "Welcome back" (04)
  public var createdAt: Date
  public var id: PartitionKey { PartitionKey(origin: origin, accountId: accountId) }
}

struct ProfilesFile: Codable { var v = 1; var profiles: [ConnectionProfile]; var active: PartitionKey? }
```

- A profile exists only after a sign-in succeeds. The sign-in form holds the origin, kind and label until then. The account id is not known before the server answers.
- The origin must be `https`. In Debug builds a loopback `http` origin (`127.0.0.1`, `localhost`, `[::1]`) is also accepted, for the fixture server (D-NAT-048). The headless client has the same rule (`scripts/examples/headless-chat.ts:35` (read at `9d27f333`; deleted in rung 2c)).
- `profiles.json` lives in Application Support ([01](01-architecture.md)). It holds no secret.
- One install holds one signed-in account at a time (D-NAT-050). `profiles` therefore holds at most one profile; switching account means signing out and signing in again, which moves the push registration with it (D-NAT-042). The list stays an array so a later rung can lift the limit without a migration.

## The session is one Keychain item per account

```swift
public struct StoredSession: Codable, Sendable {
  public var v = 1
  public var origin: URL
  public var accountId: String
  public var cookieHeader: String   // every "name=value" pair from the sign-in Set-Cookie, joined with "; "
  public var createdAt: Date
}
```

| Keychain attribute | Value | Reason |
|---|---|---|
| `kSecClass` | `kSecClassGenericPassword` | A blob, not an internet password the system offers to autofill |
| `kSecAttrService` | `xyz.planetaryescape.Botroom.session` | One service name for every session item |
| `kSecAttrAccount` | `"<origin>|<accountId>"` | One item per account per server, so two profiles never share a cookie |
| `kSecAttrAccessGroup` | `<TeamID>.xyz.planetaryescape.Botroom.shared` (D-NAT-077) | The share extension reads it (S508). The notification extension does not need it |
| `kSecAttrAccessible` | `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` | D-NAT-011. Readable by a background launch after the first unlock, for example to register a new push token. Never moved to another device |
| `kSecAttrSynchronizable` | `false` | Each device is its own revocable session. iCloud Keychain sync would copy one session to several devices |
| `kSecUseDataProtectionKeychain` | `true` | Required on macOS for access groups, and the modern keychain on both platforms |
| `kSecValueData` | `StoredSession` as JSON | |

The cookie pairs are stored the way the headless client stores them (`scripts/examples/headless-chat.ts:53` (read at `9d27f333`; deleted in rung 2c)). On an `https` origin Better Auth names the cookie `__Secure-botroom.session_token` (prefix `botroom`, secure cookies, `access.mjs:46`). On the loopback fixture it is `botroom.session_token`. The app does not care about the name. It sends back what it received.

The app ignores the cookie's expiry attributes. A v1 response never sets a cookie. Only `/api/auth/*` responses pass `Set-Cookie` through (`server.mjs:500-501`). The server's 401 is the only sign that a session ended. When an `/api/auth/*` response sets the session cookie again, the app replaces the stored value.

## The snapshot cache draws the first frame

```swift
public struct RosterSnapshot: Codable, Sendable {
  public var v = 1
  public var savedAt: Date
  public var bots: [CachedBot]              // in the sidebar order the server sent (D-090)
  public var groups: [CachedGroup]
  public var needsYouCount: Int             // the actionable count (D-184)
}
public struct CachedBot: Codable, Sendable {
  public var id: String; public var name: String
  public var face: FaceSpec                 // {v:1, body, color, eyes, eyeScale}
  public var activity: Activity?            // {state, chatId?, label, since?, needsYou, with?}
  public var chatId: String?                // the desk's conversation, once opened
  public var lastLine: String?; public var lastAt: String?; public var unread: Bool
}
public struct ConversationSnapshot: Codable, Sendable {
  public var v = 1
  public var chatId: String; public var botId: String
  public var savedAt: Date; public var lastOpenedAt: Date
  public var window: TranscriptWindow       // the tail only, at most 150 entries
}
```

What the cache holds, and its bounds:

| File | Holds | Bound |
|---|---|---|
| `roster.json` | `RosterSnapshot` | 1 MB. Rewritten after each roster read |
| `conversations/<chat key>.json` | `ConversationSnapshot` for one conversation | The newest 150 entries, the size of the server's snapshot tail ([23](../../blueprint/23-application-contract.md)). Image block bytes are dropped and replaced by an `elided` mark, so a file stays under 2 MB |
| all conversation files | | At most 20, evicted by oldest `lastOpenedAt` |
| the whole partition | | 32 MB. Above it, conversation files are evicted oldest first until it fits |

Rules:

- The cache is read only for the first frame and for the offline view. The first server read replaces it.
- A cached conversation whose window is marked stale (an event arrived while it was closed) still draws, then the open reads the server.
- The cache is never read for another partition. The type that loads it takes a `PartitionKey`, and the path comes from that key. No API lists or reads another partition (B2: "never cache a snapshot across accounts").
- Image bytes are kept in `Caches/Botroom/<partition>/images/`, keyed by the SHA-256 of the bytes. The system may purge them. The transcript then draws a placeholder until the live read returns.

## TranscriptWindow is one contiguous run of entries

The type mirrors the web's `View` and `window` (`web/src/transcript/transcript-window.ts:14-19`) and the main contract's window fields `{start, firstId, lastId, total, hasEarlier, hasLater}` ([23](../../blueprint/23-application-contract.md)). The field names inside `entries` come from the generated contract for `transcript.read` (rung 2c).

```swift
public struct TranscriptWindow: Codable, Sendable {
  public var entries: [PublicEntry]          // generated type: {id: NativeID, model: [PublicMessage]}
  public var start: Int                      // position of entries[0] in the whole transcript
  public var total: Int
  public var firstId: NativeID?
  public var lastId: NativeID?
  public var hasEarlier: Bool                // start > 0
  public var hasLater: Bool                  // start + entries.count < total
  public var live: LiveDocument?             // the reply being written: view.docs["pi.live"]
  public var liveStartedAt: Date?            // the start time of the response the live document came from
  public var trusted: Bool                   // false after a reset or a failed continuity check
}
public struct LiveDocument: Codable, Sendable { public var raw: JSONValue }  // shape owned by rung 2c
```

- **Merging is a union by position.** A page that does not touch the held run, or disagrees about which entry sits at a position, replaces the run. This ports `mergePage` (`transcript-window.ts:48-66`), and it gives the same result whatever order a delta, an older page and a full snapshot land in.
- **The live document from the later-started response wins.** This ports `takeDocs` (`transcript-window.ts:68-76`). A stale response cannot bring back a reply that has finished.
- **An untrusted window is replaced by the next full snapshot.** The follow algorithm is in [01](01-architecture.md).
- Entries are addressed by id, never by position, because a compaction can shift positions (`transcript-window.ts:188-195`).

## A draft is kept per bot, account and server

```swift
public struct Draft: Codable, Sendable {
  public var v = 1
  public var botId: String
  public var text: String
  public var attachments: [DraftAttachment]  // N6: local files waiting to upload, at most 4 (D-149)
  public var updatedAt: Date
}
public struct DraftAttachment: Codable, Sendable {
  public var id: String                      // the local copy, at drafts/<bot key>.files/<id>
  public var attachmentId: String            // the upload's operation ID, chosen before the first byte (D-NAT-161)
  public var name: String; public var mime: String
  public var byteCount: Int; public var resized: Bool; public var truncated: Bool
  public var state: State                    // waiting, uploading, ready or failed
  public var problem: AttachmentProblem?
  public var chatId: String?; public var expires: Date?   // set once attachment.upload answers
}
```

- One file per bot at `accounts/<partition>/drafts/<bot key>.json`. The bot key is the SHA-256 of the bot id, so file names hold no ids.
- The composer writes the draft 300 ms after the last keystroke and when the app goes to the background. A relaunch restores it exactly (doc 25, D-NAT-030).
- Drafts belong to one device. They do not follow the person to another device (journey 2 in [03](03-design-concept.md)).
- Sending a message clears the draft only after the command ledger has recorded the send. The words are always in the draft, the ledger or both.
- Offline, the composer stays editable and Send is disabled with the reason (D-NAT-030, D-464). Nothing is queued.

## The command ledger makes every send recoverable

Every command that changes server state gets a ledger entry before its POST. This is how the app keeps the main contract's rule: "the client persists operation identity and input before the first POST" ([23](../../blueprint/23-application-contract.md), D-050).

```swift
public struct PendingOperation: Codable, Sendable, Identifiable {
  public enum Kind: String, Codable, Sendable { case chatSubmit, approvalDecide, runStop }
  public enum State: String, Codable, Sendable {
    case recorded        // written, POST not yet sent
    case sent            // POST sent, no response yet
    case accepted        // a receipt came back; execution may still be running
    case unknown         // the response was lost, or the server said outcome unknown
    case notAccepted     // the server refused it before any effect (4xx with outcome not_accepted)
    case settled         // a terminal receipt was seen, or the person dismissed it
  }
  public var id: UUID                        // the operationId, sent lowercase
  public var kind: Kind
  public var target: String                  // chatId, approvalId or runId: the path parameter
  public var body: Data                      // the exact JSON body sent, byte for byte
  public var fingerprint: String             // SHA-256 hex of kind + "\n" + target + "\n" + body
  public var createdAt: Date
  public var lastAttemptAt: Date?
  public var state: State
  public var receipt: Data?                  // the last receipt JSON from the server
  public var errorCode: String?              // the server's error.code for notAccepted
}

struct OperationsFile: Codable { var v = 1; var operations: [PendingOperation] }
```

`desk.open` and `devices.register` are not in the ledger. Both are idempotent by their own key (bot and audience, account and token), so repeating them is the recovery.

### Recovery

The app runs recovery on launch, on every return to the foreground, after the stream reconnects, and after a sign-in to the same account.

1. Take every entry in `sent` or `unknown`. Skip an entry whose `lastAttemptAt` is less than 35 s old: its request may still be on the wire, and the command timeout is 30 s ([01](01-architecture.md)).
2. Call `operation.read` with its id (`GET /api/v1/operations/:operationId`). This route answers for messages, decisions and Stop (`server.mjs:457-460`).
3. If a receipt comes back, store it and move to `accepted`. A terminal execution (`succeeded`, `failed`, `cancelled`, `interrupted`) or a terminal decision status moves it to `settled`. The message bubble shows what the receipt proves.
4. If the answer is `404 not_found`, the server never admitted the command. For a message, move to `notAccepted` and show "Your last message didn't go through. It's still here to send." with **Send again** ([05](05-the-conversation.md#sending-is-fast-on-screen-and-honest-about-the-server)). Send again posts the same `operationId` and the same body bytes. The server then returns the same receipt if it did admit it after all, and never a second effect ([23](../../blueprint/23-application-contract.md)).
5. For a decision that the server never admitted, read the card with `approval.read`. If the card still waits at the same revision, the `DecisionCard` enables its buttons again. The same choice reuses the same `operationId`. A different choice gets a new one, and the old entry moves to `settled`. Reusing the id for a different body would earn `409 idempotency_conflict`.
6. If the answer is `401`, stop and wait for a sign-in to the same account. Keep every entry.
7. If the read itself fails on the network, leave the entry as it is. The next trigger tries again.
8. The app never resends a command on its own in any of these steps (D-136, D-392).

Retention: a `settled` entry is removed after 7 days. An entry still `unknown` after 30 days is removed and its bubble says "Your last message may have gone through." The server keeps terminal receipts at least 30 days (Q19), so a read inside that window can still settle it.

## The app renders face stills for the extensions

No extension runs the face engine (D-NAT-067). The app renders each still with its own engine and writes it to the app group. The extensions only read the files.

```swift
public struct FacesIndex: Codable, Sendable {
  public var v = 1
  public var savedAt: Date
  public var bots: [IndexedBot]              // in roster order (D-090)
}
public struct IndexedBot: Codable, Sendable {
  public var name: String                    // at most 60 characters, as in the push payload
  public var sha: String                     // sha256(botId), lowercase hex: the stills' file prefix
  public var order: Int                      // position in BK's roster order
  public var colour: String                  // the bot's colour name (D-086)
}
```

- Stills: `<app group>/faces/<partition>/<sha256(botId)>-<pose>-<light|dark>.png`. No raw id is in a path. The notification face is the rest pose at 64 pt and 3×. The share-suggestion image is the rest pose at 120 pt and 3× (360 px, Apple's minimum), named `-share-` (D-NAT-104). The Live Activity has one still per state at 24 and 44 pt ([06](06-faces-and-the-room.md#faces-outside-the-live-app-are-stills-from-the-same-engine-d-nat-067)).
- Index: `<app group>/faces/<partition>/index.json` holds a `FacesIndex`, for the share extension's bot list. It holds a name, a hash, an order and a colour and nothing else: no activity, no line of text, no conversation id.
- `RoomStore` rewrites the index and the changed stills after each roster read that changed a name, a face or the order.
- The notification extension reads `<app group>/active.json` for the active partition, then the still named by `sha256(botId)` from the payload. A bot with no still (made on the web since the app last ran) gets the app icon.
- The share extension hands the chosen bot's `sha` to the app, and the app maps it back to the bot id.
- The opaque bot id used outside the app is `bot:` plus the first 22 characters of the base64url form of `sha256(botId)`: the notification's `thread-id`, the call's `remoteHandle` and the donated `INPerson` handle, `conversationIdentifier` and `groupIdentifier` (D-NAT-095, D-NAT-104). An extension derives it from the index's `sha`, so a suggestion maps back to a bot with no raw id stored anywhere.

### A staged share waits in the app group

From N6, the share extension writes the item to `<app group>/share-inbox/<partition>/<id>/`: the files as converted, any text, and a small `staged.json` with `{v: 1, sha, createdAt}`. The app moves the item into that bot's draft at its next foreground and deletes the folder. A staged item older than 24 hours is deleted unread, and Sign out deletes the partition's folder with the rest (D-NAT-107).

## The push registration remembers what the server holds

```swift
public struct DeviceRegistration: Codable, Sendable {
  public var v = 1
  public var deviceId: String                // the server's push_devices.id
  public var token: String                   // APNs device token, lowercase hex
  public enum Environment: String, Codable, Sendable { case sandbox, production }
  public var environment: Environment        // from Info.plist BotroomAPNsEnvironment
  public enum Platform: String, Codable, Sendable { case ios, macos }
  public var platform: Platform
  public var bundleId: String                // xyz.planetaryescape.Botroom (D-NAT-077)
  public var voipToken: String?              // PushKit VoIP token, lowercase hex; iPhone only, from N12b (D-NAT-103)
  public var registeredAt: Date
  public var lastSentAt: Date                // the last devices.register call
}
```

- Path: `accounts/<partition>/device.json`, for the active partition only. One device token belongs to one account at a time (D-NAT-042).
- The app calls `devices.register` when the system gives a new token, when the active profile changes, and when `lastSentAt` is more than 7 days old. The server updates `lastSeenAt` on each call.
- From N12b the iPhone registers with PushKit at every launch, because a VoIP push can arrive only to a registered app, and sends the VoIP token with the same `devices.register` call. The server rings only when the account has calls on (D-NAT-093), so a registered token rings nothing by itself.
- The live Activity push tokens (N10) are not stored on the device. The app sends each one to the server when ActivityKit gives it, and the server forgets it when the run ends ([11](11-server-changes.md)).

## Server tables the apps need

These tables are additions to the main data model ([02](../../blueprint/02-data-model.md)). They follow its conventions: side tables, instants in epoch milliseconds ending in `At`, `CREATE TABLE IF NOT EXISTS` in the owning module's constructor, and no enforced foreign keys. The first two are in the main model already as targets (`push_devices`, `push_muted_bots`). The changes to them are marked.

```
-- app.sqlite, owner: apns.ts (N5). Configuration, kept by a content reset.
push_devices(
  id            TEXT PRIMARY KEY,            -- uuid, returned by devices.register
  account       TEXT NOT NULL,               -- account key: 'owner' or 'account:<id>', as push_subscriptions.account
  token         TEXT NOT NULL UNIQUE,        -- APNs device token, lowercase hex; CHANGED: unique across accounts (D-NAT-042)
  environment   TEXT NOT NULL CHECK (environment IN ('sandbox','production')),
  platform      TEXT NOT NULL CHECK (platform IN ('ios','macos')),   -- CHANGED: 'macos' added (D-NAT-021, D-NAT-042)
  bundleId      TEXT NOT NULL,               -- must equal BOTROOM_APNS_TOPIC
  sessionContext TEXT NOT NULL,              -- NEW: sha256 of the session id, the identity.context of access.mjs:130
  label         TEXT NOT NULL,               -- NEW: "iPhone · Botroom app", "Mac · Botroom app"; never a raw user agent
  createdAt     INTEGER NOT NULL,
  lastSeenAt    INTEGER NOT NULL,
  lastSuccessAt INTEGER,                     -- NEW: last send APNs accepted
  voipToken     TEXT UNIQUE                  -- NEW (N12b): PushKit VoIP token, lowercase hex, iPhone only; null when none (D-NAT-103)
)
INDEX push_devices_account ON push_devices(account)
INDEX push_devices_session ON push_devices(sessionContext)

-- app.sqlite, owner: apns.ts (N5: table, operation, row swipe and row menu; N8: the profile switch). Content: it names a bot, so bot deletion removes it.
push_muted_bots(
  account   TEXT NOT NULL,
  botId     TEXT NOT NULL,
  createdAt INTEGER NOT NULL,
  PRIMARY KEY (account, botId)
)

-- app.sqlite, owner: live-activities.mjs (N10). Content of a run, never kept beyond it.
live_activity_tokens(
  id          TEXT PRIMARY KEY,              -- uuid
  account     TEXT NOT NULL,
  deviceId    TEXT NOT NULL,                 -- push_devices.id
  kind        TEXT NOT NULL CHECK (kind IN ('start','update')),
  token       TEXT NOT NULL UNIQUE,          -- ActivityKit push token, lowercase hex
  environment TEXT NOT NULL CHECK (environment IN ('sandbox','production')),
  botId       TEXT,                          -- set for 'update'; null for a device's push-to-start token
  runId       TEXT,                          -- set for 'update'
  activityId  TEXT,                          -- ActivityKit's id, set for 'update'
  createdAt   INTEGER NOT NULL,
  endedAt     INTEGER,                       -- set when the run ends or live-activities.end arrives
  expiresAt   INTEGER NOT NULL               -- 'update': createdAt + 8 h; 'start': lastSeen + 30 days
)
INDEX live_activity_tokens_run ON live_activity_tokens(account, botId, runId)
INDEX live_activity_tokens_device ON live_activity_tokens(deviceId)

-- app.sqlite, owner: calls.mjs (N12b). Content: it names a bot and a request, so bot deletion removes it.
calls(
  id            TEXT PRIMARY KEY,            -- uuid; the VoIP payload's callId and the source of CallKit's v5 UUID
  account       TEXT NOT NULL,
  botId         TEXT NOT NULL,
  chatId        TEXT NOT NULL,
  trigger       TEXT NOT NULL CHECK (trigger IN ('request_done','request_needs_you','bot_needs_you','schedule')),
  target        TEXT NOT NULL,               -- the request id, the card id, or the schedule occurrence (N12c)
  status        TEXT NOT NULL CHECK (status IN ('queued','ringing','answered','ended')),
  endReason     TEXT CHECK (endReason IN ('declined','no_answer','push_undelivered','answered_elsewhere','completed','failed','server_restart','calls_off','fuse')),
  answeredDevice TEXT,                       -- push_devices.id of the first device to answer
  createdAt     INTEGER NOT NULL,            -- call_me or the item that armed it
  ringingAt     INTEGER,
  answeredAt    INTEGER,
  endedAt       INTEGER,
  UNIQUE (account, trigger, target)          -- one call per request and per item (D-NAT-100)
)
INDEX calls_account_status ON calls(account, status)

-- app.sqlite, owner: calls.mjs (N12b). Configuration: a row means the account turned Calls on (D-NAT-093).
call_accounts(
  account   TEXT PRIMARY KEY,
  createdAt INTEGER NOT NULL
)

-- app.sqlite, owner: calls.mjs (N12b). Content: it names a bot. A row means "Call me when {bot} needs me" is on (D-NAT-092).
call_bots(
  account   TEXT NOT NULL,
  botId     TEXT NOT NULL,
  createdAt INTEGER NOT NULL,
  PRIMARY KEY (account, botId)
)

-- access.sqlite, owner: access.mjs (N9), beside passkey_origin and household_invite.
app_exchange_codes(
  codeHash        TEXT PRIMARY KEY,          -- sha256 hex of the code; the code itself is never stored
  userId          TEXT NOT NULL,             -- Better Auth user.id
  challenge       TEXT NOT NULL,             -- base64url SHA-256 of the app's verifier (D-NAT-045)
  state           TEXT NOT NULL,             -- the app's nonce, echoed in the callback
  issuingSession  TEXT NOT NULL,             -- the sheet's own session id, ended at redemption (D-NAT-045)
  createdAt       INTEGER NOT NULL,
  expiresAt       INTEGER NOT NULL,          -- createdAt + 60 000
  usedAt          INTEGER                    -- set once; a second use is refused
)
```

Each table answers the five questions the main model asks of a new table ([02](../../blueprint/02-data-model.md)):

| Table | Owner | Content or configuration | Bot-deletion column | Idempotency key | Retention |
|---|---|---|---|---|---|
| `push_devices` | `apns.ts` | Configuration | none | `token` (a re-register updates the row) | Until `devices.remove`, sign-out, its session ending, or APNs answering 410 or `BadDeviceToken` |
| `push_muted_bots` | `apns.ts` | Content | `botId` | `(account, botId)` | Until unmuted or the bot is deleted |
| `live_activity_tokens` | `live-activities.mjs` | Content | `botId` | `token` | `update` rows: deleted 5 min after `endedAt`, or at `expiresAt`. `start` rows: deleted with their device, or 30 days after last seen |
| `app_exchange_codes` | `access.mjs` | Configuration (auth) | none | `codeHash` | Deleted at redemption or expiry. A sweep at each issue removes rows older than 10 minutes |
| `calls` | `calls.mjs` | Content | `botId` | `(account, trigger, target)` | Ended rows are deleted after 30 days, the receipt window ([23](../../blueprint/23-application-contract.md)). At startup every `queued` or `ringing` row ends as `server_restart` and never rings |
| `call_accounts` | `calls.mjs` | Configuration | none | `account` | Until the account turns Calls off |
| `call_bots` | `calls.mjs` | Content | `botId` | `(account, botId)` | Until the switch is turned off or the bot is deleted |

Two rules carry the most weight:

- **A device dies with its session.** `push_devices.sessionContext` is the hash of the Better Auth session id, the same `context` that `access.identity` returns (`access.mjs:130`). Sign-out, a revoke from the web's Devices list (N9) and session expiry all end the session. The APNs sender checks that the session still exists before each send. A row whose session is gone is deleted and gets no push. Otherwise a lock screen would keep showing an account's bot names after that account signed out on the web.
- **One token belongs to one account.** `devices.register` with a token another account holds moves the row to the caller, as `push_subscriptions` moves an endpoint (`push.ts:102-105`). The payload carries no account id (B3), so a token shared by two accounts would put one account's pushes in front of the other's session (D-NAT-042).

## Deletion on sign-out wipes the partition

Signing out is an explicit choice to remove this account from this device. The app does these steps in order:

1. Run recovery once ([above](#recovery)), so a pending send settles if the server can say.
2. Call `devices.remove` for this device, if registered, which also clears its VoIP token on the server (D-NAT-103). If that call fails, stop PushKit from delivering (`desiredPushTypes = []`), so a signed-out phone can never ring for the account. Then end every Live Activity for this account.
3. Call `POST /api/auth/sign-out` with the cookie and `Origin` (D-NAT-076). A failure here does not stop the wipe. The server also ends the device row with the session.
4. Delete the Keychain item for this origin and account.
5. Delete `accounts/<partition>/`: the roster, the conversations, the drafts, the ledger and `device.json`.
6. Delete `Caches/Botroom/<partition>/`, `<app group>/faces/<partition>/` and `<app group>/share-inbox/<partition>/`. Clear `active.json` if it names this partition.
7. Remove this account's delivered notifications, set the badge to 0, delete the app's donated interactions with `INInteraction.deleteAll()` (D-NAT-108), and delete the account's Spotlight items and `NSUserActivity` records (N13).
8. Remove the profile from `profiles.json`. Keep its origin and kind, so the sign-in screen shows the address ([04](04-sign-in-and-reach.md#sign-out-ends-the-sign-in-on-the-server-first-then-wipes-the-device)).

A sign-in that ended without a sign-out (a 401, a revoke from the web, 30 days of disuse) is different (D-NAT-051, which replaces D-NAT-047 here). The app deletes the cached roster, conversations and faces at once, because a revoke from the web is how a person cuts off a lost phone. It also deletes the donated interactions (D-NAT-108). It keeps only the drafts and the command ledger, so nothing the person wrote is lost and a pending send can still be recovered. The sign-in screen says "You were signed out. Sign in to continue." A sign-in to the same account on the same origin uses the same partition, so the drafts come back. A sign-in to another account gets its own partition and cannot read this one.

## Accounts never cross

- Every on-device store takes a `PartitionKey`. No function lists partitions except sign-out's cleanup of the one it signs out.
- A request is built from the active profile's origin and that account's Keychain item. A cookie is never sent to another origin, and a redirect is refused ([01](01-architecture.md)).
- The extensions read only the partition named in `active.json`.
- On the server, every new table carries `account`, every read filters by the principal's account, and a foreign id answers like a missing one, as `push.unsubscribe` does today (`push.ts:113-117`). No body field may name an account (D-049).
