# 04: Sign-in and reach

The apps reach one Botroom server that the person names, sign in to it as one account, and say plainly when that server cannot be reached. Everything here lands in F1 and N1 (D-NAT-072), except the passkey handoff and the device list (N9) and the sharing of the sign-in with extensions (N5 and N6). Code facts are read at `origin/main` `3f4ff9cb` (2026-11-13). The files cited did not change since the ledger's baseline `58213062`.

Rests on: D-NAT-011 (sign-in), D-NAT-025 (reach), D-NAT-077 (identifiers), D-110 (nothing compiled in), D-108 (passkey handoff), D-357 (sessions), the transport and storage decisions of [01](01-architecture.md) and [02](02-data-model.md) (D-NAT-040, D-NAT-041, D-NAT-045, D-NAT-048), the new D-NAT-050 to D-NAT-052 below, and the later D-NAT-076 (`Origin` on every auth POST), D-NAT-078 (the minimum-build gate) and D-NAT-085 (slow states wait 2 s).

## The front door is one face and two fields

D-NAT-142 keeps the system field frame, form type and keyboard-focus indicator. Address, email and password have no extra bordered wrapper.

The Welcome screen is the first thing a new install shows and the place every sign-in problem returns to. It must feel like the front door of a shared house, not a login form ([21](../../blueprint/21-accounts-and-privacy.md#how-it-should-feel)). In the concept's terms ([03](03-design-concept.md)), it is the room before the lights come on: one face, the word Botroom and one primary action.

What the eye lands on first is the face. It is the web's fixed product face (`{v:1, body:'blob', color:'sky', eyes:'pill', eyeScale:1}`, `web/src/auth/SignIn.tsx:15`) at 96 pt, centred in the upper third. It is a still face until N3. From N3 it greets once when the screen appears, as the web's does (`greet`, `SignIn.tsx:121`). Then come the heading and one line, then the two fields, then the one primary button. Everything else recedes: the address is a muted caption under the heading with a quiet Change link, and the passkey line is muted text under the button.

Two steps, each with the same face:

1. **The address step**, shown on every fresh install with no saved server (D-NAT-210, amending D-NAT-110). The app bundles no personal server address (`BotroomDefaultAddress` is removed from `Info.plist`). The user enters a hostname or `https://` URL, scans the QR code from the web app's **Settings → Account → Connection** on iPhone, or opens a `botroom://connect?server=<origin>` link. An email typed there gets its own sentence.
2. **Sign in** with an existing account on that server. If the server needs an owner, the app explains how to finish setup in a browser. The owner can then choose **Check again**. The apps never accept installation tokens or create accounts. **Change server** returns to the address step. In Settings, **Switch server** clears the saved address. **Sign out** keeps it.

When the address points to a server on your local network, iPhone and Mac can ask for Local Network access. Allow it to reach that server. If you declined earlier, turn on Botroom in **Privacy & Security → Local Network**, then try again.

The server address and account together identify the person’s data-sharing choice (D-NAT-220). The app explains which services may receive data before it opens conversations. A person can allow sharing or sign out. Existing sessions without a choice follow the same steps. Signing out clears the choice. The sign-in screen and Settings link to the [privacy policy](https://botroom.planetaryescape.xyz/privacy) and [support](https://botroom.planetaryescape.xyz/support).

```
iPhone, dark, first run: the address step     iPhone, dark: the sign-in step
┌───────────────────────────────┐             ┌───────────────────────────────┐
│ 9:41                    ▮▮▮ ▰ │             │ 9:41                    ▮▮▮ ▰ │
│                               │             │                               │
│             ◕◕                │  96 pt face │             ◕◕                │
│                               │  greets     │                               │
│            Botroom            │  once       │         Welcome back          │
│                               │             │ Sign in to your Botroom       │
│       Add your Botroom        │             │ workspace.                    │
│  Enter the address you open   │             │ botroom.example.com     Change│  muted caption
│  Botroom with in the browser. │             │                               │
│                               │             │ Email                         │
│ ┌───────────────────────────┐ │             │ ┌───────────────────────────┐ │
│ │ botroom.example.com       │ │             │ │ bk@example.com            │ │
│ └───────────────────────────┘ │             │ └───────────────────────────┘ │
│ I reach it through        (●) │  on by      │ Password                      │
│ Tailscale                     │  default    │ ┌───────────────────────────┐ │
│                               │             │ │ ••••••••••••              │ │
│                               │             │ └───────────────────────────┘ │
│ ┌───────────────────────────┐ │             │ ┌───────────────────────────┐ │
│ │         Continue          │ │  primary    │ │          Sign in          │ │  primary
│ └───────────────────────────┘ │             │ └───────────────────────────┘ │
│                               │             │ Passkeys come to this app     │  muted, until N9
│                               │             │ later. Use your password.     │
└───────────────────────────────┘             └───────────────────────────────┘
```

On the Mac the same content sits in the main window's content area, a 400 pt column centred on `background`, with the sidebar hidden. The window keeps its system toolbar with no items, so the window still reads as the Mac's own.

```
Mac, dark, 1440×900 window: the sign-in step
┌──────────────────────────────────────────────────────────────────────────────┐
│ ● ● ●                                                                        │
├──────────────────────────────────────────────────────────────────────────────┤
│                                     ◕◕                                       │
│                                  Botroom                                     │
│                                Welcome back                                  │
│                    Sign in to your Botroom workspace.                        │
│                    botroom.example.com · Change                              │
│                   Email      [ bk@example.com              ]                 │
│                   Password   [ ••••••••••••                ]                 │
│                              [          Sign in            ]  ⏎              │
│               Passkeys come to this app later. Use your password.            │
└──────────────────────────────────────────────────────────────────────────────┘
```

The micro-interactions:

- **Focus.** On the iPhone the field is focused when the step appears, so the keyboard rises with it; the face and heading move up with the keyboard and never sit under it. On the Mac the first empty field takes focus and Return submits.
- **Autofill.** The email field is `.username` and the password field is `.password`, so iCloud Keychain and password managers offer the saved web login for this domain. That is the fastest path, and it works because the web login is saved under the same host.
- **Busy.** The button's label becomes "One moment…" (`SignIn.tsx:166`) and the face shows its thinking pose, a still until N3. No spinner (D-087).
- **Success.** From N3 the face blinks once. The screen cross-fades (240 ms) into Home, which draws on its first frame from the snapshot the sign-in fetched. The first-open key moment of [03](03-design-concept.md#key-moments) starts here.
- **Failure.** From N3 the face droops once. The sentence appears inline under the field it belongs to, never in an alert ([03](03-design-concept.md#shared-patterns), "Errors").
- **Reduced motion.** No greet and no droop: the face holds its idle pose, and the cross-fade drops to 80 ms.

## The connection profile names one server chosen at first launch

A profile is `{origin, kind:'https'|'tailscale', accountId, label}` (B5, D-110). Under D-NAT-210 (amending D-NAT-110 for App Store distribution), the app bundles no default server address in `Info.plist`. A fresh install opens directly on "Connect to your Botroom server", where the person enters a bare hostname or `https://` URL, scans a QR code from the web app's **Settings → Account → Connection** on iPhone, or taps a `botroom://connect?server=<origin>` deep link. That link carries only the normalized server origin, never credentials or setup tokens. Opening a connect link for a different server while signed in asks confirmation before switching.

**What the address field accepts.** The app normalises before it asks the network:

1. Trim spaces. If there is no scheme, prefix `https://`.
2. Parse as a URL. Refuse a username, a password, a query or a fragment, the same rule as the conformance client (`scripts/examples/headless-chat.ts:34` (read at `9d27f333`; deleted in rung 2c)). A path of `/` is dropped; any other path is refused.
3. Refuse `http://`, except for `localhost`, `127.0.0.1` and `[::1]` in Debug builds only (D-NAT-048). A session cookie over plain HTTP is a cookie anyone on the path can read, and App Transport Security refuses it anyway.
4. Lowercase the host and keep an explicit port (`:8443` matters for a Tailscale Serve address).
5. The result is the `origin`. The `label` is the host, shown as the caption under "Welcome back".

The refusal sentence is one line under the field: "Enter the address only, like botroom.example.com." The field keeps what was typed.

**The address is then proved, not trusted (D-NAT-052).** Continue sends `GET {origin}/api/v1/capabilities` with no cookie and a 10 s timeout. A Botroom server answers `401` with the v1 envelope `{error:{code:'auth_required', …}}` before it looks at anything else (`server/http/app.ts:61`). That body is the proof:

| What came back | What the step says | Next |
|---|---|---|
| `401` with `error.code == 'auth_required'` | Nothing | The sign-in step |
| `200` with `data.contractVersion` (a sign-in already shared, which cannot happen on a fresh install) | Nothing | The sign-in step |
| Any other answer, including a `403` that is not the v1 envelope | "That address isn't a Botroom server, or Botroom isn't answering there." | Stay; the field keeps the text |
| A TLS certificate failure (`TransportFailure.tlsFailure`) | Clear TLS certificate guidance naming HTTPS trust and certificate validity | Stay, with **Try again** |
| A network failure (no route, refused, timeout) | The Unreachable words for the chosen kind, below | Stay, with **Try again** |

`contractVersion` must be `'1'` (`server/http/app.ts:74`). A server that reports another major version gets "This Botroom server needs a newer version of the app." because a v2 server is a server this build cannot speak to safely ([23](../../blueprint/23-application-contract.md#apiv1-is-contract-version-1)).

**A build the server refuses shows one screen (D-NAT-078).** `contractVersion` catches a server too new for the app. The minimum-build gate catches an app too old for the server. After sign-in and on each return to the foreground, the app reads `GET /api/v1/capabilities` with the session. When `data.clients.apple.minimumBuild` is present and the app's build number (`CFBundleVersion`, UTC `yyyyMMddHHmm`, D-NAT-026) is smaller, the app replaces every screen with the Welcome face and one line, "Update Botroom in TestFlight.", and one button, **Open TestFlight**, which opens the TestFlight app. Nothing else works until the build changes, because the server has said this build is unsafe. An absent field means no gate, and there is no "recommended" build and no prompt. F1 decodes the two fields it reads with a hand-written `Decodable`; N1's generated type replaces it (D-NAT-079). The server field lands with the first build that must be forced ([11](11-server-changes.md)). The gate ships in F1, because a build without it can never learn it.

**What `kind` means.** `tailscale` means "this server is reachable only over the tailnet". It changes exactly one thing: the Unreachable sentence names Tailscale and links to it. It changes no request. The switch "I reach it through Tailscale" is on by default, because the household's server answers only tailnet devices since 2026-11-12, at home too (`docs/deployment.md`, "Open **https://botroom.example.com**"). A person with a public HTTPS Botroom turns it off. The app cannot infer the kind from the address: `botroom.example.com` resolves to a home-network address, not a tailnet one, and from the home network Caddy answers it with `403` (same section). So the person states it, and the app never guesses (D-NAT-052).

**One profile per install (D-NAT-050).** `ProfilesFile` ([02](02-data-model.md)) holds at most one profile. Changing the address is sign out, then **Change** on the sign-in screen. After a `401`, the sign-in step's **Change** does the same: it confirms that the drafts on this device are deleted, then removes the old profile, its Keychain item and its partition before the new address is used, so one server's data can never be read inside the other's window (B5).

## Password sign-in is one request, and the cookie is the credential

The app is a session client with the web's authority, not a personal-token client (D-NAT-011). The request:

```http
POST {origin}/api/auth/sign-in/email
Origin: {origin}
Content-Type: application/json
Accept: application/json

{"email":"bk@example.com","password":"…"}
```

- **The cookie is captured from `Set-Cookie`, not from the body.** Better Auth's response body carries a `token`, but the cookie value is the signed form of it, and the server checks that signature. So the app reads the `Set-Cookie` headers of the response and keeps the first `name=value` pair of each, as the conformance client does (`headless-chat.ts:53` (read at `9d27f333`; deleted in rung 2c)). With HTTPS the session cookie is `__Secure-botroom.session_token` (`access.mjs:45-46`: `cookiePrefix: 'botroom'`, `useSecureCookies` on `https:`). The request uses a `URLSession` with `httpShouldSetCookies = false` and no `HTTPCookieStorage`, so no system cookie jar ever holds the session.
- **No cookie, no sign-in.** A `200` with no session cookie is a failure: "Sign-in didn't finish. Try again." It is never treated as signed in.
- **Who the account is.** The sign-in response body carries `user` with `id`, `name` and `email`. The app keeps `user.id` in the profile as `accountId`, and shows `user.name` and `user.email` in Settings → Account. Before sign-in, `WelcomeView` probes `GET /api/access` (`AuthClient.swift`) to read `setupRequired`, `setup`, `setupMode`, and `setupEmail` so a fresh server routes to the right first-time setup flow (D-NAT-210).
- **Then the first snapshot.** `GET /api/v1/state` with the cookie. Its `meta.epoch` and `meta.cursor` open the event stream ([02](02-data-model.md), D-NAT-006).
- **Rate limit.** Sign-in allows 5 attempts a minute, keyed on the peer address, and behind the loopback proxy every client is one peer, so both household members share the budget (`access.mjs:48-49`, 91). A `429` shows "Too many tries. Wait a minute, then try again." The app never retries a sign-in by itself.
- **Wrong password.** The server's own message, inline under the password field, as on the web ([21](../../blueprint/21-accounts-and-privacy.md#sign-in-a-passkey-per-address-a-password-fallback)). The password field is cleared; the email stays.

**Every `/api/auth/*` POST sends the profile's exact origin, sign-in included (D-NAT-076).** D-NAT-040 first read the code and expected Better Auth 1.7.14 to refuse only a POST that carries a cookie and neither `Origin` nor `Referer` (`node_modules/better-auth/dist/api/middlewares/origin-check.mjs:101-111`). S518 on the live server showed otherwise on 2026-11-13: sign-in without `Origin` got `403 MISSING_OR_NULL_ORIGIN`, and sign-in with it got `200` and the session cookie ([16](16-open-questions.md#s518-result-2026-11-13)). So sign-in, sign-out and N9's code exchange all send `Origin: {origin}`, which both of Botroom's own checks accept: `server.mjs:486` passes an `Origin` in the allowed set whose host matches `Host`, and `access.mjs:145` passes an `Origin` equal to the address asked. `/api/v1` requests carry no `Origin` ([01](01-architecture.md#every-request-follows-the-same-transport-rules)).

## The sign-in lives in the Keychain, shared only with the app's own extensions

One Keychain item per account holds the sign-in (D-NAT-011). Its type, `StoredSession`, and every attribute are in [02](02-data-model.md#the-session-is-one-keychain-item-per-account). The ones that shape behaviour:

- Service `xyz.planetaryescape.Botroom.session`, account `"<origin>|<accountId>"`: one item per account per server (B5).
- `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`: a background launch after the first unlock can read it, for a notification action or a new push token, and it never leaves this device.
- Never synchronizable: iCloud Keychain would copy one device's sign-in to another, and each device must be its own revocable sign-in (R12).
- Access group `<TeamID>.xyz.planetaryescape.Botroom.shared` (team `TEAMID1234`, D-NAT-077), with `kSecUseDataProtectionKeychain` on both platforms, so the app's own extensions can read it and nothing else can.

The cookie value never goes in a URL, a log line, a crash report, an analytics event or the snapshot cache. `BotroomCore`'s logger redacts the `Cookie` header by name, and a test sends a request through it and asserts the value is absent from the log.

The Notification Service Extension does not read the sign-in. It shows a face from the app group's cache and makes no network call (D-NAT-036). The notification actions run in the app's own process ([07](07-needs-you-and-notifications.md)). So only the share extension (N6, spike S508) and later the App Intents (N13) need the access group.

Every file that holds account data lives under a partition key, the first 32 hex characters of `SHA-256("<origin>\n<accountId>")`, so one account's cache can never be opened as another's (B2, [02](02-data-model.md)). Until N5 the files live in the app's own container. From N5 the app group `group.xyz.planetaryescape.Botroom` (D-NAT-077) holds what the extensions read: the face stills and the bot index that the app renders (D-NAT-067), and the share extension's inbox ([01](01-architecture.md)).

## A sign-in lasts 30 days from its last use, and the server ends it

**Lifetime.** A Better Auth session expires 30 days after its last refresh, and the server refreshes it at most once a day when it is used (`access.mjs:45`: `expiresIn: 30 * 86400, updateAge: 86400`; the refresh is `shouldBeUpdated` in `better-auth/dist/api/routes/session.mjs:179-183`). The refresh moves the expiry in the database and keeps the same token. So the stored cookie never needs rewriting, and an app opened at least once a month stays signed in. The app ignores the cookie's own `Max-Age`, because the server's record is the truth.

**Revocation.** A sign-in ends on the server in four ways: sign-out on this device, a password change on any device (`revokeSessionsOnPasswordReset`, `access.mjs:35`, and [21](../../blueprint/21-accounts-and-privacy.md#sign-in-a-passkey-per-address-a-password-fallback)), expiry, and from N9 a sign-out from the web's device list. The event stream's 15 s ping revalidates the sign-in, so a revoked device stops receiving within 15 s ([24](../../blueprint/24-attention-and-notifications.md#limits)). The next request, or the next stream attempt, reads `401 auth_required`.

**What the person sees (D-NAT-051).** The app does not keep a revoked device showing its data. On a `401` it deletes the snapshot cache, the face cache and the delivered notifications for this account, closes the stream, and shows the sign-in step with one line under the heading:

> You were signed out. Sign in to continue.

The email field is filled in. The drafts and the command ledger stay in the account's partition and come back when the same account signs in again on the same origin; another account gets its own partition and cannot read them ([02](02-data-model.md#deletion-on-sign-out-wipes-the-partition)). The roster, the conversation windows and the face cache are deleted. The roster is not kept visible behind the sheet.

Why: revoking a sign-in from the web is how a person cuts off a lost phone, and a phone that keeps showing the roster under a dimmed sheet has not been cut off. The web's words are "Your session ended. Sign in to continue." (`SignIn.tsx:148`), but "session" is on the banned list of the main [03](../../blueprint/03-design-concept.md) (D-130), and the String Catalog's test fails on it (D-NAT-028). This replaces two points of D-NAT-047 in [02](02-data-model.md): the cached roster and conversations are no longer kept after a `401`, and the sentence no longer says "session". It also replaces the "Signed out" key moment in native [03](03-design-concept.md#key-moments), which kept the dimmed roster. The web should take the same sentence.

## One account per install, and switching is signing out

The app holds one signed-in account on one server at a time (D-NAT-050). There is no account switcher and no second profile.

- **The household has one person per device.** Each member has their own iPhone and Mac, their own TestFlight invitation and their own Tailscale (D-NAT-038). A device shared by two Botroom accounts is not a case the household has.
- **The web has no switcher either.** "There is no account switcher and no member list" ([21](../../blueprint/21-accounts-and-privacy.md#how-it-should-feel)). A switcher in the app would make the native client the one place the house looks like it has seats.
- **Everything device-scoped is per account.** A push device row belongs to one account (`push_devices.account`, [25](../../blueprint/25-ios-app.md#push-goes-from-the-vps-to-apple-with-the-message)), the badge is one account's attention count, and the extensions read one Keychain item. Two accounts at once would mean two device rows for one APNs token and a badge that means two things.

There is no profile switching ([02](02-data-model.md#connection-profiles-say-which-server-and-which-account)); D-NAT-042's rule that a token moves to the account that registers it stays, for the moment one account signs out and another signs in on the same device.

Rejected: (a) several profiles side by side with a switcher, as Grok Bot's account card might suggest, for the three reasons above; (b) one profile per server with several servers listed, because a household has one server and each extra profile is another cache to keep apart (B5). Revisit only if a real person needs two Botroom accounts on one device.

Switching is: Settings → Account → **Sign out**, then sign in as the other account. Sign-out is the same act on the iPhone and the Mac.

## Sign-out ends the sign-in on the server first, then wipes the device

Sign-out sits in Settings → Account. It confirms once, in the system's own alert, because it deletes drafts:

> Sign out of Botroom?
> Your drafts on this device are deleted.
> [Cancel] [Sign out]

Then the steps of [02](02-data-model.md#deletion-on-sign-out-wipes-the-partition), in order: settle any pending send by reading its operation; `devices.remove` for this device's push row (N5), while the cookie still works, so a signed-out phone stops getting the account's notifications; end every Live Activity (N10); `POST /api/auth/sign-out` with the cookie and `Origin` (D-NAT-076), which deletes the session row; delete the Keychain item; delete the account's partition (roster, conversations, drafts, ledger, device record) and caches; remove delivered notifications and set the badge to 0; delete Spotlight items and the `NSUserActivity` (N13); remove the profile. The app then shows the sign-in screen with the address kept, so signing in again, or as the other household account, is one step.

If `devices.remove` or sign-out cannot reach the server, the wipe still happens, because the person asked to leave this device. The sign-in screen then says, once: "Signed out on this device. Botroom couldn't be told, so this sign-in stays active until it expires or you sign it out on the web." From N9 the web's device list is where that is finished. The server-side session then simply expires, unused, 30 days later.

## Passkeys come through the system's web sheet in N9

A native passkey cannot work here: it needs an `apple-app-site-association` file that Apple's CDN fetches, and the host is tailnet-only (F5, R12, D-108). D-NAT-181 records Apple's own words for this. So the apps keep D-108's handoff, built in N9 with spike S510's design.

The sign-in step has a bordered button, **Sign in with a passkey**, under **Sign in** (D-NAT-181). Every Botroom account also has a password: accounts are created with one, and the password is the fallback ([21](../../blueprint/21-accounts-and-privacy.md#sign-in-a-passkey-per-address-a-password-fallback)). The button runs the PKCE-bound handoff of [11](11-server-changes.md#8-passkey-sign-in-through-the-web-sheet-n9) (D-NAT-045):

1. The app makes a random `verifier`, its `S256` `challenge` and a random `state`, and keeps them in memory.
2. `ASWebAuthenticationSession` opens `{origin}/app-sign-in?challenge=…&state=…` with callback scheme `botroom` (D-NAT-077) and an ephemeral browser session. On the iPhone the presentation anchor is the key window; on the Mac, the main window. The sheet needs Tailscale too.
3. The page signs the person in with Safari's passkey and shows "The Botroom app is asking to sign in as {name}" with **Cancel** and **Sign in** ([25](../../blueprint/25-ios-app.md#sign-in-password-natively-passkey-through-the-system-sheet)).
4. **Sign in** returns `botroom://signed-in?code=…&state=…`. The code is single-use and lives 60 seconds (D-108).
5. The app checks `state`, then posts `POST /api/auth/app-exchange {code, verifier}` with no cookie. The response sets the session cookie, captured exactly as in password sign-in.
6. **Cancel**, or the person closing the sheet, returns to the sign-in step with nothing said. A refused code shows the server's sentence ("This sign-in link has expired. Try again from the app.") under the button. The app never holds a half sign-in.

Settings → Account → Passkeys lists the account’s passkeys and their addresses. To add a key, choose Add passkey and sign in to the same account in the system sheet. The sheet registers the key on the address shown and returns to Settings (D-NAT-195).

**N9 also gives the web and the apps a device list.** Settings → Account lists each signed-in device with **Sign out** on each other row (session-only, D-704, D-NAT-181). A native sign-in can be signed out from the web, and a lost phone stops getting notifications at once.

The new token sheet's sign-in step has **Use a passkey** before **Sign in**, as on the web. It runs the same handoff for the sheet's one-request session (D-NAT-178, D-NAT-181).

## Reach is Tailscale's job, and the app says so when it fails

The household reaches Botroom through the Tailscale app with VPN On Demand on every device (D-NAT-025). The apps embed no tailnet node. A phone needs Tailscale even at home, because Caddy answers only tailnet devices (`docs/deployment.md`). Push still arrives off the tailnet, because APNs goes from the server to Apple to the device. Acting on a push needs the tailnet ([07](07-needs-you-and-notifications.md)).

When the server cannot be reached, the app says which thing to check and links to it:

| Profile kind | The words | The action |
|---|---|---|
| `tailscale` | "Can't reach Botroom. Check that Tailscale is on." | **Open Tailscale**, then **Retry now** |
| `https` | "Can't reach Botroom. Check your connection to the Botroom server." | **Retry now** |

**Open Tailscale** opens Tailscale's App Store page: `https://apps.apple.com/app/tailscale/id1470499037` on the iPhone and `https://apps.apple.com/app/tailscale/id1475387142` on the Mac (both checked on 2026-11-13). The App Store shows **Open** when Tailscale is installed and **Get** when it is not, so one link serves both cases. We found no documented URL scheme for the Tailscale app, so the app does not guess one. TailscaleKit stays the kept alternative if a household member cannot run the Tailscale app (D-NAT-025).

The `https` sentence shortens the web's two-part message ("Can't reach Botroom" / "Check your connection to the Botroom server, then try again.", `web/src/auth/access-flow.ts:49`) into one line, because the connection line is one line.

## The connection line has six states, and only four of them show

`LiveConnection` (D-NAT-006) owns one state per account. The connection line is a slim matte pill under the header: the iPhone's floating header and the Mac conversation's toolbar. It is the only global error ([03](03-design-concept.md#shared-patterns)). It is `card` with a 1 pt `border`, caption type, and it rises 4 pt and fades in over 160 ms. It is announced politely to VoiceOver, as the web's is (`live.tsx:151`). When the state returns to Live it fades out with no "connected" moment.

| State | When | The words | What the UI does |
|---|---|---|---|
| **Live** | The stream is open | Nothing | Everything works. There is no "connected" badge |
| **Reconnecting** | The stream dropped, or an attempt got an answer from Botroom that was not the stream | "Reconnecting…", then the seconds left, then **Retry now** (`web/src/live/live-status.ts:36`, `live.tsx:154-157`). The line appears only when the state lasts 2 s, so a brief drop shows nothing (D-NAT-085) | Faces freeze in their last pose (D-124). Cached reads stay. Send and card buttons wait: Send is disabled with the line as its reason, and a card shows "Reconnecting… You can decide once Botroom is back." ([19](../../blueprint/19-approvals.md#reconnecting)). Backoff 1 s, 2 s, 5 s, 10 s, then every 10 s |
| **Offline** | `NWPathMonitor` reports no usable path | "You're offline. Botroom reconnects when you're back." (`live-status.ts:34`). No countdown, no button | As Reconnecting. The draft stays editable (D-NAT-030). When the path returns, the app opens a fresh stream at once and resets the backoff |
| **Unreachable** | The network is up but no attempt got an answer from Botroom | The kind's sentence from the table above, with its actions | As Reconnecting, on the same backoff. A path change or the app coming to the foreground retries at once |
| **Signed out** | A stream attempt or any request got `401 auth_required` | The sign-in step with "You were signed out. Sign in to continue." | D-NAT-051: the cache is deleted, drafts are kept for the same account |
| **Reset** | The stream sent `reset`, or a reopen found the epoch changed or the cursor unknown | Nothing | Refetch the snapshot and every open conversation's tail; draw the result in place. No arrival animation replays and no bot appears to say again what it said (D-057). Card buttons wait until that snapshot lands (D-615) |

Offline, Unreachable and Signed out show at once, because each is a fact, not a wait (D-NAT-085). Grok Bot learned this after it dropped banners for brief reconnects (0.58.0) and kept "You're offline" for a computer that is truly offline (0.79.2) ([grokbot-release-history](../../research/grokbot-release-history.md)).

Before the first stream of a launch opens there is no pill: Home shows the cached frame, as on the web (`live.tsx:83-84`). A first connection that fails moves straight to the state its attempt lands in.

### The probe tells signed out from unreachable from a server that is only slow

The stream request is the probe: its status line arrives before its body, so the app needs no second request to learn why it failed ([01](01-architecture.md#every-request-follows-the-same-transport-rules), rule 15). Each attempt to open the stream lands in one state:

```
the attempt's result                                       → state
───────────────────────────────────────────────────────────────────────
the stream opens                                           → Live
401 and error.code == 'auth_required'                      → Signed out
another status with Botroom's envelope ({data, meta} or
  {error:{code, …}}), e.g. a 503 while the server restarts → Reconnecting
a failed connection while NWPathMonitor reports no path    → Offline
a failed connection, a timeout, or an answer without
  Botroom's envelope (Caddy's 403, an HTML page)           → Unreachable
```

A stream that was Live and drops shows Reconnecting until the next attempt lands in one of the rows above. The address step, before any sign-in exists, uses `GET /api/v1/capabilities` instead, because there is no stream to open yet.

The envelope test is what tells Botroom from whatever sits in front of it (D-NAT-041). At home with Tailscale off, the request reaches Caddy, which answers `403` with no Botroom envelope, so the app says "Check that Tailscale is on" instead of "Reconnecting…" forever. Away from home with Tailscale off, the home-network address has no route and the request fails, which lands in the same state. Spike S519 checks both on a real iPhone.

A `503` from Caddy with no envelope is Unreachable, because a stopped server behind a running proxy is a server the person cannot reach. A `503` with the envelope is Botroom answering, so the stream will come back.

### The stream runs only in the foreground

One stream per account, only while the app is active (B2, D-NAT-006). On background the stream is cancelled and the state freezes. On foreground the app reconnects with `Last-Event-ID: EPOCH:CURSOR` and either replays or takes a `reset`. A background app is reached only by APNs ([07](07-needs-you-and-notifications.md)). On the Mac, "foreground" means the app is running: the menu bar face keeps the stream open while the main window is closed, because the menu bar is always on screen (D-NAT-023, [08](08-the-mac-app.md)).

## Requests follow one set of rules

`BotroomCore`'s `APIClient` applies these to every request, so no feature can forget one:

- Base URL is the profile's origin; paths are `/api/v1/*` and `/api/auth/*` only (D-NAT-004).
- `Cookie` from the Keychain item. No `Origin` on `/api/v1`; `Origin: {origin}` on every `/api/auth/*` POST (D-NAT-076).
- `Accept: application/json`; POST bodies exactly `application/json`, under 64 KiB, strict objects ([23](../../blueprint/23-application-contract.md#method-media-and-query-strictness-are-per-route)).
- Redirects are refused (`headless-chat.ts:41` (read at `9d27f333`; deleted in rung 2c) does the same), because a redirect on an authenticated request is either a misconfigured proxy or an attack, and neither should receive the cookie.
- Unknown response fields and unknown event types are tolerated; required fields are validated by the generated types (D-NAT-005).
- `401 auth_required` from any request moves the account to Signed out. Every other error is handled where the request was made, by its code ([23](../../blueprint/23-application-contract.md#errors-are-a-list-of-client-actions)).

## What this document adds to the decision log

- **D-NAT-050:** one signed-in account per install; switching is signing out. Replaces the profile switching of [02](02-data-model.md).
- **D-NAT-051:** a `401` deletes the cached roster, conversations and faces, keeps drafts and the ledger for the same account, and shows the sign-in step with "You were signed out. Sign in to continue." Replaces those two points of D-NAT-047.
- **D-NAT-052:** the address is proved by the `auth_required` envelope of `GET /api/v1/capabilities`, and the Tailscale kind is stated by the person, on by default.

Spikes: S518 ran on 2026-11-13 against the live origin. It confirmed the cookie capture and the `user` fields, and it showed that sign-in needs `Origin` too, which D-NAT-076 records ([16](16-open-questions.md#s518-result-2026-11-13)). S519 (Tailscale off at home and away) is a check inside N1, not a new unknown: the code read above predicts its answer, and it confirms it on the device.
