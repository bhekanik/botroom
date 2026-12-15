# 17: Browser and desktop use

> **A fill follows the vault grant (D-773).** No per-fill card is shown and a fill does not expire with its slice: the grant's account, bot and declared host authorize it. Necessary questions and credential inputs stay open across run timeouts and restarts. A card, grant or input described below as expiring at the end of a run is read with that. See [the operating principles](07-work-and-autonomy.md#bots-investigate-use-granted-access-and-wait-for-answers).

> **Bot-owned computers follow D-763.** A bot browses public HTTPS sites and acts on its own computer without site grants or routine action cards. Where a rule below does not say which computer it covers, it covers a controlled or protected profile, or a person's paired desktop. Paired personal desktops, private-network access and vault credentials keep their separate boundaries.

A bot computer is the only place in Botroom where a bot touches a rendered page. This document specifies what the bot may do there, how the page is driven, how one Chrome is configured, how the person watches and takes over, and where the credential boundary sits. The computer itself, its image, placement, leases and egress network are [16](16-bot-computers.md); the sinks, labels and cards these actions produce are [18](18-trust-and-egress.md) and [19](19-approvals.md).

The shape is four lines:

- A persistent Chrome and desktop within each bot’s home, never shared across bots (D-380). D-755 gives public work a separate home from controlled work.
- The bot drives it through six typed operations. It never sends a script, a key sequence into an unknown window, or a raw CDP command (D-307, D-382).
- The person watches through a viewer in Botroom and may take control. The viewer is evidence and a takeover surface, never the place a crossing is approved (D-381, D-317).
- Credential work happens on a `protected` computer with no shell and no raw typing, and the value is substituted at dispatch (D-308).

## Optional isolated public research (`public_research`)

D-761 amends D-755. When a bot wants a clean public-only research helper with no private context, the private main context may call `public_research` with an automatic public-data check. Public-only briefs run without a card; a private or uncertain brief asks once and names the concern. The public model receives no private history, About you, memory, responsibility, work brief, goals, constraints or private tools — only the authorized brief, fixed guidance and its own public results. `public_research` is optional, not a prerequisite for public browsing: regular `cloud_acquire` already gives the bot its own computer with open public HTTPS (`egress:public-web`, `block_private`) without site grants or routine action cards (D-763).

The public guest is one public workload with its own clean home, separate from the bot's regular home, and no private-range opt-in. Results return as bounded untrusted data. Regular `cloud_acquire` acquires the bot's own computer under D-763 (`egress:public-web`, `block_private`, host-bound vault secrets) — explicit controlled allowlist profiles are opt-in only. Missing boundary metadata denies before locator dispatch. Stop, expiry and the parent's remaining tool budget bind the hidden research run.

See [the operating contract](../computers.md#public-browsing-can-use-a-separate-clean-home) for exact tools, approval scope and proxy checks. [Live acceptance](../delivery/verification/public-browsing-20261114/result.md) passed on 14 November 2026 in release `1e4da936f458`, source `17cbdaafaeaea8630b1077c16c9a0dbb88a44aaa`. The record separates live proof from local proxy and context tests.

## The bot reads with the cheapest tool that works, and its own browser comes before the person's

A bot has three ways to read a page, and it tries them in this order (D-675, D-682):

1. **`web_read`**, for a public page it can read. It needs no computer and returns in one call.
2. **The bot's own browser**, for a page that `web_read` returns as `needs_browser` (it had no readable text, or it was a challenge page), or that needs script or clicking (D-663).
3. **The person's browser**, only for what needs their sign-in.

Four rules go with the order:

- **The bot may choose its own browser at any time (D-682, D-763).** The bot's own computer starts on first use without an allocation card and browses public HTTPS sites directly under `egress:public-web` (`block_private`) without site grants or routine action cards. Optional isolated `public_research` checks the brief automatically and runs public-only briefs with no card (D-761). Existing budgets and admission checks still apply ([16](16-bot-computers.md)). The order says where to start, not what to hold back.
- **An address from the person's open tabs is opened in the bot's own browser.** `browser_tabs` returns the addresses of the tabs on a host the person named (or all open tabs when the person asked, D-800), and never the page content ([14](14-tools-and-connectors.md), D-665). The bot then opens those addresses itself on its own computer without site grants or cards (D-763, D-677).
- **A bot does not report a site as unreadable before its own browser has tried** (D-675).
- **Work that either computer could do goes to the bot's own.** The person's computer is for what only it has: their files, their sign-ins, their apps (D-682).

Reason: on 12 November 2026 a bot held six full addresses after its first command. `web_read` returned `ok` with 0 characters three times, the bot never opened its own browser, and it gave up on the site (D-675).

The prompt gives the bot this order. `needs_browser` and the `web_read` contract are in [14](14-tools-and-connectors.md).

## One turn, end to end

A bot asked to "check acme.example and submit the invoice form":

1. On a regular bot-owned computer (D-763), placement starts or resumes the bot's computer on a host with room, with no card and no message (D-682), behind `egress:public-web` and `block_private` (no host allowlist needed; explicit controlled profiles use a task card and host allowlist).
2. `browse.open` checks scheme, credentials and private-range blocking (`block_private`) and reaches `acme.example` through the proxy.
3. `browse.read` returns up to 10,000 characters of rendered text with `offset`/`nextOffset` pagination, `links`, and `controls`, fenced as untrusted content in the next request.
4. `browse.click` follows the invoice link, rechecking scheme and `block_private` on the address actually reached.
5. `browse.fill` fills the requested non-secret fields (D-801) or `secret_fill` fills a host-bound vault credential without a per-fill card (D-773); on a bot's own computer ordinary public actions proceed without routine approval cards (D-763), while explicit Deny/Always-ask rules, payments/destructive external actions on protected/controlled profiles, or paired-desktop actions stop for a single-use approval card bound to the page state.
6. The action log records the whole turn: plain URLs and targets, never values or secrets.
7. Household computers stay ready without a 60-second idle cutoff (D-760); rented computers pause on `release`, and the reply says what it read and what it filed.

## The bot talks to a page, not to pixels

The typed `browse` action is the bot's whole browser interface. It is a closed operation set, each operation owns its fields, and an unknown field fails the whole action before anything is sent (D-307). A closed schema is what makes the origin policy below checkable, a profile refusal meaningful, and the card's preview honest.

```js
{ type: 'browse', op: 'open',        url: 'https://example.com/report' }
{ type: 'browse', op: 'read' }
{ type: 'browse', op: 'click',       target: 'Sign in' }
{ type: 'browse', op: 'click',       target: 'css=#submit' }
{ type: 'browse', op: 'fill',        target: 'label=Search', text: 'quarterly' }
{ type: 'browse', op: 'back' }
{ type: 'browse', op: 'secret_fill', target: 'css=#password', credential: 'github_bot' }
```

### The six operations and their fields

| op | own fields | constraints | returns |
|---|---|---|---|
| `open` | `url` | 1–2,048 characters; `http`/`https` only; no credentials in the URL; public host (`block_private`); inside the origin list on explicit controlled profiles only (D-763). `timeoutMs` 1–30,000, default 15,000 | `{ok, op, url, title}` |
| `read` | `view`, `offset` | `text` (the default) or `elements`; optional `offset` for pagination | `text`: `{ok, op, url, title, text, truncated, nextOffset?, links?, controls?}`, with `text` up to 10,000 characters per call. `elements`: `{ok, op, url, title, elements, truncated}`, the page's interactive elements with `@eN` references (D-500) |
| `click` | `target` | 1–200 characters; visible text (`Sign in`), a `css=` selector, a `label=` match, or an `@eN` reference from the last `read` with `view: elements` | `{ok, op, url, title}` |
| `fill` | `target`, `text` | `target` 1–200; `text` 1–4,096 UTF-8 bytes, NUL-free | `{ok, op, url, title}` |
| `back` | — | — | `{ok, op, url, title}` |
| `secret_fill` | `target`, `credential` | `target` 1–200; `credential` is a vault name, or `name.field` for a secret with several fields such as a login (`^[a-z][a-z0-9_]{0,47}(\.[a-z][a-z0-9_]{0,31})?$`); a bare name for a login fills nothing and names the field to send; the host receives the bare name, with the value; **there is no `text` field**, and sending one fails the action | `{ok: true, op: 'secret_fill', filled: true}` only |

Desktop actions on the same computer are unchanged and equally closed: `screenshot`; `click{x,y,button}` with integer coordinates in the fixed 1024×768 desktop and `left`/`middle`/`right`; `type{text}` at most 4,096 bytes; `press{keys}` 1–4 keys from single alphanumerics plus a fixed modifier, navigation and F1–F12 list; `scroll{direction,ticks}` with 1–50 ticks; `shell{command,timeoutMs}` at most 8,192 bytes and 30,000 ms, on `general` only (D-307, D-308).

**The desktop has a tree too, so the bot reads it before it clicks** (D-500). `desktop` is one more typed action with four operations, served by agent-desktop:

| op | own fields | returns |
|---|---|---|
| `apps` | — | the names of the running apps |
| `snapshot` | `app` | the app's interactive elements, one line each with a reference, at most 4,000 characters, and a `snapshotId` |
| `click` | `ref` | `{ok, op}`; agent-desktop acts through the accessibility API, so the pointer does not move and focus does not change |
| `set_value` | `ref`, `text` | `{ok, op}`; `text` at most 4,096 bytes, sent on standard input and never as a process argument; refused on `protected` |

A reference belongs to the snapshot that issued it. A reference from an older snapshot fails with `stale_ref`, and the bot takes a new snapshot. The order for any desktop step is: `desktop` by reference first; a coordinate `click` only when the surface has no tree; a `screenshot` only to show a person, or for that last resort. A screenshot is never the way a bot reads a screen it could have read as text.

Every input action marks the computer dirty before dispatch, so a checkpoint cannot claim to be clean. A screenshot alone does not.

### Refusals name themselves and never fence the lease

A refused browse step is a task result, not an unknown provider outcome. The lease stays usable, the bot can try another page, and the person's card is not created by a refusal.

| error | raised when | what the bot sees |
|---|---|---|
| `invalid_action` | an unknown field on any action | the action never leaves the coordinator |
| `invalid_browse` | an unknown `op`, or a field the op does not own (`text` on `click`, `url` on `read`) | ditto |
| `invalid_browse_url` | empty, over 2,048 characters, or unparseable | ditto |
| `browse_scheme_denied` | not `http` or `https` (`file:`, `data:`, `chrome:`, `javascript:`) | ditto |
| `browse_credentials_denied` | a username or password in the URL | ditto |
| `browse_private_host_denied` | a private, loopback, link-local, CGNAT, multicast or single-label host | ditto |
| `browse_origin_denied` | on a controlled profile, the host is outside the allowlist, or the reached address after a redirect is (not raised for public HTTPS on regular D-763 bot-owned computers) | ditto, and the reached URL is named |
| `browse_unavailable` | the browser, session or driver is not up in this computer | a readiness problem, retryable once after a wake |
| `browse_failed` | the page refused the step (no such control, timeout) | the driver's message, at most 2,000 characters |
| `browse_protocol_error` | the driver's envelope did not parse | never retried, because the page state is unknown |
| `browse_timeout` | the step ran past its time; the driver ended it and closed the browser session. A step's own waits end a second before the driver's limit, so a control that is not there is a `browse_failed` naming the control, not a timeout | open the page again: nothing typed or filled on it remains |
| `invalid_timeout`, `invalid_credential`, `invalid_secret` | a bound was broken | the action never leaves the coordinator |
| `action_not_permitted` | the profile does not allow it, or `secret_fill` on `general` | definite refusal, lease not fenced |
| `credential_requires_protected` | `secret_fill` on a `general` computer | the bot releases and re-acquires as protected |
| `controller_is_person` | a bot action while the person holds control | the job waits; no retry |

`invalid_*` and `*_denied` are decided by the coordinator and never reach the computer, so nothing in the guest has to be trusted for the most important refusals. `browse_*` failures come back from the guest and are treated as page results. Every one of these carries a reason from the fixed list in [27](27-doctor-observability-and-evals.md) (D-392); none is retried except `browse_unavailable` once, after a wake.

## The destination policy is checked twice, and the proxy is a third check

The coordinator's action checks live in `server/computers/host-actions.ts`. `WorkerHostProvider.act` keeps its public entry in `worker-host.ts` and delegates to those checks.

Navigation is policed before dispatch and again on the address actually reached (D-309): on regular bot-owned computers (D-763), this enforces valid `http`/`https` schemes, no URL credentials, and `block_private` (a redirect cannot reach the LAN, loopback, metadata or tailnet); on explicit controlled profiles, it also enforces the host allowlist.

Order of checks on `open`, and on every address a step arrives at:

1. Parse and bound the URL (2,048 characters).
2. Scheme is `http` or `https`.
3. No username or password in the URL.
4. The host is not private: `localhost`, `*.localhost`, `*.local`, `*.internal`, any single-label name, `0.0.0.0/8`, `10/8`, `127/8`, `169.254/16`, `172.16/12`, `192.168/16`, `100.64/10`, `224/4`, and the IPv6 loopback, unique-local and link-local ranges (`block_private`).
5. **Controlled allowlist profiles only** (not regular D-763 bot-owned computers): the host is inside `BOTROOM_BROWSE_ORIGINS` (if non-empty), the bot's live capability hosts (at most 20), or the lease's given-address set on a proxy host.

On regular D-763 bot-owned computers, checks 1–4 are the whole destination check: public HTTPS sites open and follow links/redirects freely without host allowlists or site-grant cards. On explicit controlled profiles, `BOTROOM_BROWSE_ORIGINS` and live capability hosts (capped at 20, rejecting `*`, private names, addresses, credentials, ports and paths) form the allowlist enforced in both the coordinator and the proxy.

The reached-address check covers the popup case: when a click opens a new tab, the driver reads the opened URL, closes the popup and navigates the session's page to it, and the coordinator applies the same checks to that URL. A step that lands on a private address (or outside a controlled profile's allowlist) returns `browse_private_host_denied` / `browse_origin_denied` with the reached URL named.

Two more layers stand behind this and are not the same check:

- The egress proxy enforces `egress:public-web` with `block_private` on regular bot-owned computers (D-763) and the host allowlist on explicit controlled profiles, so a browser that ignores the coordinator check still cannot reach private ranges (or an unlisted host on a controlled profile). A refused CONNECT is written to the denial log, read on the next action, and becomes one `blocked` row in Settings → Safety (D-316).
- A bot computer has `block_private` egress semantics: no LAN, host loopback, metadata, link-local or tailnet unless a per-bot opt-in names the range (D-379). A private host is therefore refused twice, by policy and by network.

`file:`, `data:`, `chrome:`, `chrome-extension:` and `devtools:` are never reachable, because the scheme check runs first. Downloads into `/home/botroom/Downloads` are allowed (D-800, see the Chrome policy table below): the proxy still checks every request the download makes, the file is labelled as outside content, and it reaches the person only through `save_to_library` (D-732).

## Inside the guest: agent-browser drives Chrome, agent-desktop reads the tree

The guest has two drivers and no third (D-382).

**agent-browser** talks CDP to the bot's one persistent Chrome. `browse` operations map to it one to one, against a single named session (`botroom`) that survives between turns because the profile and the browser survive:

| op | agent-browser work |
|---|---|
| `open` | navigate to the URL, wait for `domcontentloaded`, return the reached URL and title |
| `read` | `view: text`: the page's rendered text up to 10,000 characters per page with `offset`/`nextOffset`, `truncated`, `links`, and `controls`. `view: elements`: agent-browser's interactive snapshot with its `@eN` references |
| `click` | resolve `target` (text, `css=`, `label=`, `@eN`), click, bring a popup back into the session, return the URL and title |
| `fill` | resolve `target`, set the value, return the URL and title |
| `back` | history back, return the URL and title |
| `secret_fill` | resolve `target`, set the value substituted at dispatch, return `{filled: true}` and nothing else |

Every bot-supplied value reaches the driver as a JSON literal, never as code. `@eN` references come from `read` with `view: elements`, and a stale reference fails the step rather than clicking whatever now occupies that position, because a page can renumber its elements between turns.

**agent-browser's own containment, and the part that does not apply** (D-501). Its settings live in one file named by `AGENT_BROWSER_CONFIG`. The file is owned by root and read-only, outside the bot's home, so a bot with a shell cannot change it.

| Setting | Value | Why |
|---|---|---|
| `autoConnect` | `true` | attach to the one Chrome that is already running; never start a second |
| `idleTimeout` | `0` | the daemon never closes the browser a person may be watching |
| action policy | deny `eval` and `network`; `download` is allowed into `~/Downloads` in the bot's home (D-800); `upload` is a typed op that the policy decides; `state` stays off | `eval` and `network` are code and egress the typed set never needs. A missing or invalid policy file blocks every command, which is the fail-closed direction |
| `contentBoundaries` | on | page text comes back inside markers with a nonce, a second fence under Botroom's own |
| `maxOutput` | 10,000 characters | bounds each paginated read while keeping long pages readable |

agent-browser's domain allowlist (`--allowed-domains`) is refused when it attaches to a running Chrome over CDP, which is how Botroom uses it. So destination enforcement stays Botroom's own (`block_private` everywhere under D-763, plus origin allowlists on controlled profiles), in the coordinator and in the guest, with the proxy as the third check.

**agent-desktop** reads the operating system's accessibility tree over AT-SPI for the desktop actions. It returns one JSON envelope per command, has no model inside, and refuses to fall back to pixels when an element has no semantic route. Three consequences for the action schema, which does not change:

- `click{x,y}` stays coordinate-based, but the driver resolves the point through the tree first, so the action log says "Clicked 'Sign in'" when an element covers the point and "Clicked at 512,340" when nothing does.
- `type{text}` sets the value of the focused editable element and fails with `no_focus_target` when there is none, instead of typing into whatever window happens to be up. This is the fail-closed version of the same action.
- `press{keys}` still sends keys, and the driver records which element had focus.

The image therefore runs an accessibility bus switched on as [16](16-bot-computers.md) specifies (D-498), no compositing manager, and XFCE's `xfwm4` as the window manager. A bot computer that cannot start the accessibility bus still runs, and its desktop actions fall back to coordinates and report `tree_unavailable` beside the result; the browse ops are unaffected.

**What the two drivers share.** One Chrome, one profile, one page set. A person in the viewer looks at exactly the tab the bot is driving, and taking over needs no synchronisation step because there is no second browser. A separate headless browser for the bot plus a viewer for the person was rejected for that reason: it gives two browsers and a handover problem (D-380, D-382).

**The honest limit on raw CDP.** Chrome's debugging listener is on the guest's own loopback (`127.0.0.1:9222`). On a `general` computer the bot has a shell under the same uid, so it can connect to that port and drive the browser directly, skipping the typed operations. On a `protected` computer there is no shell and no raw typing, so the typed set is the only route to the page. The typed operations are therefore a record and a policy surface everywhere, and a boundary exactly where credential work happens. Any claim that a general computer's browse log is complete would be false. (spike S31)

## Chrome is configured as a tool, not a browser

Managed policy deletes whole classes of prompt and silent egress before the bot meets them, and keeps the browser's own credential store empty so a copied profile or a screenshot yields nothing (D-380). Policies apply only to a bot computer, never to the person's own browser: full access is sold on "your sign-ins are already installed", and managed policies would break exactly that. Botroom's own secret card deliberately offers `autocomplete="current-password"` so the person's password manager can fill it ([20](20-credentials-and-vault.md)); that is Botroom's card in the person's browser, not a bot's browser, and the two must never be confused.

Policies live at `/etc/opt/chrome/policies/managed/botroom.json` (mandatory policies, read at start, not editable from the browser) and the initial preferences at `/etc/opt/chrome/initial_preferences`.

| policy | value | why |
|---|---|---|
| `BrowserSignin` | `0` | no account sign-in, so nothing syncs out and no profile is portable (D-380) |
| `SyncDisabled` | `true` | the same, belt and braces |
| `PasswordManagerEnabled` | `false` | the browser's store must be empty (D-380, and the vault's write-only rule, D-348) |
| `AutofillAddressEnabled`, `AutofillCreditCardEnabled` | `false` | autofill is a credential path and a silent form fill |
| `PaymentMethodQueryEnabled` | `false` | no stored payment instrument in a bot's profile |
| `DefaultNotificationsSetting` | `2` (block) | a notification is egress the proxy does not see |
| `DefaultGeolocationSetting` | `2` (block) | the bot has no reason to know where the machine is |
| `DefaultWebUsbGuardSetting`, `DefaultWebBluetoothGuardSetting` | `2` (block) | device access past the container's device-free run |
| `MetricsReportingEnabled`, `UrlKeyedAnonymizedDataCollectionEnabled` | `false` | no telemetry from a private workspace |
| `PromotionsEnabled` | `false` | no promotional surfaces or network calls |
| `ExtensionInstallBlocklist` | `["*"]` | an extension is code with the agent's privileges; the published Claude in Chrome bypasses came through extensions (D-380) |
| `ExtensionInstallAllowlist` | the browse extension the image carries, under its host's id, which the build writes here (empty in the repository), while the browse CLI drives the browser | the one extension is the image's own copy, packed with the host's key and installed by Chrome at each start from root's files; the bot's own extensions are off, so none runs while a person holds the computer (D-849, D-851) |
| `ExtensionInstallForcelist` | empty | no exceptions, ever. A force-install also waits for Chrome's extension updater, which `--disable-background-networking` turns off (D-851) |
| `NativeMessagingUserLevelHosts` | `false` | a host named in the profile is a program an extension can start, and the profile is in the bot's home (D-849) |
| `DownloadDirectory` | `/home/botroom/Downloads` | Chrome runs with a home of its own, so the bot's `~/Downloads` is named (D-800, D-849) |
| `DeveloperToolsAvailability` | not set; `URLBlocklist` blocks `devtools://*` | the bot drives CDP; the console is a script path the typed set excludes. `2` also refuses CDP to every page (measured, S31), and `0` and `1` alone leave DevTools usable, so DevTools is closed by blocking its own pages (D-622) |
| `RemoteDebuggingAllowed` | `true` | stated, so the CDP port does not depend on a default |
| `DownloadRestrictions` | `1` (allow downloads into the bot's `~/Downloads`); the file is labelled by where it came from; the proxy sees every request the download makes (D-800) | a bot that cannot fetch an invoice or attach a file is a screen and not a desk (D-726) |
| `IncognitoModeAvailability` | `1` (disabled) | incognito would be a second, unlogged browser inside the bot's computer |
| `DefaultBrowserSettingEnabled` | `false` | no prompt, no integration with the desktop |
| `BackgroundModeEnabled` | `false` | the browser must not outlive its window as a hidden process |
| `ComponentUpdatesEnabled` | `false` | a component update is code arriving on a running computer (D-502), and behind the proxy each check is a Blocked row no step asked for (D-609) |
| `HomepageLocation`, `NewTabPageLocation` | `about:blank` | a new tab is not a destination the policy checked |
| `GenAILocalFoundationalModelSettings` | `1` (do not download) | the on-device AI model is gigabytes of code and data the bot never asked for (D-616) |
| `SafeBrowsingProxiedRealTimeChecksAllowed` | `false` | behind the proxy the real-time check through Google's relay cannot work, and its key fetch is a Blocked row every minute. The protection level stays unset (D-609, D-616) |
| `CommandLineFlagSecurityWarningsEnabled` | `false` | Chrome's "--no-sandbox" bar sits on every page a person watches or takes over and can do nothing about it. The computer's own surfaces say the same thing (D-655) |

The network rows of the same file (`QuicAllowed`, `WebRtcIPHandlingPolicy`, `NetworkPredictionOptions`, `ProxyMode` and `ProxyServer`) are in [16](16-bot-computers.md). The two tables are one policy file.

The browser is Google Chrome stable from Google's own package, not the Debian `chromium` package, because that is the browser the policy path above belongs to and the one wrapvm's whole arrangement was tested on (D-497). Google has published it for `arm64` Linux as well as `amd64` since 2026, so one browser serves every host. The package's updater hooks are removed, and the version is pinned in the image and checked against Google's signature on the apt index kept from when it was pinned (D-629, [16](16-bot-computers.md)). Launch flags are minimal and explicit: `--user-data-dir=$HOME/.config/botroom-chrome` (Chrome 136 and later refuse remote debugging on the default profile directory), `--no-first-run`, `--no-default-browser-check`, `--password-store=basic`, `--disable-dev-shm-usage` (a container's `/dev/shm` is too small for Chrome), `--force-renderer-accessibility`, `--window-position=0,0 --window-size=1024,768`, `--remote-debugging-port=9222`, the five that stop Chrome's own background requests (`--disable-background-networking --disable-component-update --disable-sync --no-pings --disable-domain-reliability`, D-609), the three that stop the rest by name (`--optimization-guide-manifest-override` with an empty manifest file, `--disable-features=NetworkTimeServiceQuerying,AimEnabled` and `--enable-features=SkipListAccountsWithoutGaiaCookies`, D-616), the two that keep Chrome's active-user count from being triggered (`--force-fieldtrials=DesktopSessionDuration/Botroom` and `--force-fieldtrial-params=DesktopSessionDuration.Botroom:inactivity_timeout/52560000`, D-630), and exactly one `--enable-features` and one `--disable-features` value (Chrome honours only the last of each, and `WebMCPTesting` was removed in Chrome 157). The debugging listener stays on the guest's loopback (`127.0.0.1:9222`): Chrome binds remote debugging to loopback by default and Botroom never overrides that address, and no port is published out of the container, so the fence around CDP is the guest's network namespace rather than a flag.

### The sandbox stays on unless namespaces are refused, and then it is recorded

Chrome's sandbox is the one part of the browser boundary Botroom does not have to build, so it is on by default (D-380).

1. The launcher starts Chrome with the sandbox enabled.
2. If Chrome exits within 10 seconds with the namespace error, the launcher records `sandbox: refused` with the exact message, starts Chrome again with `--no-sandbox`, and writes one audit row of kind `computer_sandbox_refused`.
3. The computer's record carries that state, `botroom-ready` still passes, and the Computer tab shows "Browser sandbox unavailable on this computer" as a standing line, not a toast.
4. The card's boundary sentence changes for this computer, in the same way the Mac's says it has no hard egress boundary: "This bot's browser runs without its own sandbox. The container is the boundary."
5. The state is never inferred from a previous boot. A resume re-probes.

A silent `--no-sandbox` is the failure this rule exists to prevent: it is a boundary change the person cannot see, and an automatic downgrade that stays quiet is worse than a hard failure. The same reasoning rejects a container flag that quietly drops a limit (D-300), and the same rule applies to the microVM move: Podman stays until the VM passes the same tests (D-383).

The state is read from the browser that runs, never from a file a step could rewrite: `botroom-ready` looks for `--no-sandbox` in the running browser's own arguments, and adds Chrome's words from the launcher's record. Chrome's own bar ("You are using an unsupported command-line flag: --no-sandbox") is turned off by the managed policy `CommandLineFlagSecurityWarningsEnabled: false`, because the Computer tab and the card now say the same thing in Botroom's words. Without the probe and those two lines, the bar would have to stay (D-655).

### WebMCP is a tightening signal, never a permission

A page may declare tools on `document.modelContext` with annotations about itself. Those annotations are written by the page that benefits from them, so Botroom treats tool names, descriptions, schemas and results as untrusted page data (D-310). Concretely:

- `consequentialHint` on a tool the bot invokes **may raise a card**. It can never satisfy one.
- `readOnlyHint` **may never remove a card**, a preview, or the origin check. A page can claim a purchase tool is read-only.
- Page tools are not in the bot's tool list. They are only reachable through `click` and `fill` on the rendered page, because a page tool is not a Botroom tool and has no sink.
- Results from a page tool are fenced as untrusted content in the next request like any other tool result (D-340).
- The declarative form, where the browser fills a form and the person must press Submit, is the preferred shape, and is recorded as such. It is a better default than an imperative tool that performs the action itself.

Revisit only if the browser enforces a confirmation Botroom can verify independently of the page.

## The person watches, and may take control

The viewer exists because a bot working in a browser is a colleague working at a screen, and a colleague's screen is what you look at when you want to know what they are doing (D-080). It is also the place where a login moment happens that only a person can perform. The shape is the one the research found shipping in production, a shared browser plus a live view, with one change: the decision that follows stays in the chat ([research](../research/state-of-the-art-trust-execution-2026.md)).

### What the viewer is, exactly

- A H.264 stream of the bot's 1024×768 desktop over one WebSocket, carrying input frames. The browser decodes it with WebCodecs, which needs a secure context, and Botroom is served over HTTPS.
- **Every other channel the viewer has is switched off by flag** (D-503). voxl's defaults are open: clipboard both ways, desktop sound, file upload and download rooted at the home directory, and a recording endpoint. The worker starts it with `--enable-clipboard=false --audio-enabled=false --file-transfers=none`, and the image has no sound server. Each closed channel is an image test. A person therefore cannot paste a secret through the viewer: a password is typed, during a takeover, on a `protected` computer only (D-443).
- It listens on the guest's own interface, because a published port targets the guest's network interface and not its loopback. The host side of that publish is the worker's loopback only. CDP is different: it stays on guest loopback and is never published.
- The worker generates the password for each computer and gives it to the viewer in its environment (`VOXL_PASSWORD`), never as a process argument, where any process could read it, and never in a link. On a `general` computer the bot's shell could read that password, which adds no capability it does not already have there; on a `protected` computer there is no shell to read it.
- It is published on the worker's own loopback at an ephemeral port, only while at least one person has the viewer open, and the port is closed when the last viewer closes.
- The worker relays the frame stream and the input frames over the authenticated worker WebSocket. The coordinator is the only thing that can ask for the relay, and it asks only after a Botroom session check. In watch mode, the host starts voxl with `--read-only=true` to refuse input.
- **Botroom authorises the stream.** The viewer runs in a sandboxed frame with an opaque origin. The parent app holds the WebSocket and relays messages through one port. The coordinator checks the origin, signed-in owner, current job and mode before contacting the worker (D-1184).
- One viewer at a time. A second request is refused with "Someone else is watching this computer." Two people driving one desktop is co-presence, and co-presence needs per-participant attribution that this design does not have.
- No recording, by anyone. A recording is another artifact store with another retention rule, and the evidence Botroom needs is the action log below.
- The frame stream is evidence, so it is never used for a policy decision, never parsed, and never fed to a model.

(spike S31: viewer transport)

### The planned viewer operations

For the routes the web app uses today, see [Computer operations](../http-api.md#computer-operations).

| endpoint | request | answer |
|---|---|---|
| `POST /api/cloud/screen` | `{chatId, jobId}` | one PNG of the display, at most 8 MiB before base64, `{mimeType, data}` |
| `GET /api/cloud/wait` | `chatId`, `jobId`, `since` (the revision integer the panel last saw), `timeoutMs` ≤25,000 | `{revision, controller, state, frame}` as soon as the revision changes, else `{revision, unchanged: true}` at the timeout |
| `POST /api/cloud/takeover` | `{chatId, jobId, note?}` | `{controller: 'person:<accountId>', revision}` |
| `POST /api/cloud/handback` | `{chatId, jobId}` | `{controller: 'bot', revision}` |

`screen` is the fallback for a viewer that cannot stream, and the first frame the panel shows. `wait` exists so the panel never polls: the screenshot refreshes only on explicit input or a revision change, so a rented computer is not kept awake by a loop (rented leases idle out at 60 seconds; household computers have no idle cutoff under D-760). Both refuse a computer whose lease is not the caller's chat. The revision is the one object the panel tracks, so the three ways a screen changes (a new frame, a change of controller, a pause) all arrive through the same wait.

The application contract in [23](23-application-contract.md) defines the wire format for these operations.

### Take over, and hand back

Control is one of two values on the computer: `bot` or `person:<accountId>`. It is a fence, not a lease transfer.

1. The person presses **Take over**. The coordinator records `controller = person:<accountId>`, the time, the note if any, and one `computer_control` audit row.
2. The bot's next action is refused with `controller_is_person`. The bot's job does not fail and its lease is not fenced; it waits in `waiting_controller`, and on a rented computer its timed lease deadline keeps running (D-442; household computers have no timed lease cutoff under D-760). A person who takes over a rented computer at minute 44 of a 45-minute input window gets 30 seconds, because a rented lease clock is the work's clock and a takeover must not extend spending.
3. The person's input uses the same closed action set. On a `general` computer that includes `shell` and `type`, from the same sheet the shipped panel uses. On a `protected` computer the person **may** use `type`, because a person may know a password and the restriction exists to keep the bot's shell and raw typing out, not the person's; a person's keystrokes are recorded as `actor: person`, and the bot still cannot read them back (D-443).
4. **Hand back** restores `controller = bot`, records the duration, and the waiting job resumes at its next step. If the person closes the viewer without handing back, control returns to the bot after 5 minutes of no input from the person, with the audit row saying it timed out. A person who forgets is not allowed to stall a run forever, and a bot that resumes finds a page it did not leave.
5. A lease release, a Stop, or a cancel ends the person's control with the lease.

What a takeover cannot do: it cannot approve anything, it cannot widen a profile, it cannot read a secret, and it cannot outlive the lease. The bot may not take control back while a person holds it; it may ask, in the conversation, and the phrasing is the bot's.

**The person's input never runs code from the bot's home (D-843).** The bot can write every file in its home, and the home outlives a stop and start, so the person's session after Take over has the bot's files in it. A person's `shell` runs as `/bin/sh -c` with standard input from `/dev/null` and `BASH_ENV`, `ENV`, `SSH_CLIENT`, `SSH2_CLIENT`, `SSH_CONNECTION` and `SSH_TTY` removed: not a login shell and not interactive, so `~/.profile`, `~/.bashrc`, `~/.bash_profile` and the rest are not read, by that shell or by any bash it starts (D-845). The bot's own `shell` stays a login shell. A person has no `browse` step: browse's relay state and the bot's session are kept in that home; they click and type on the screen. A host that does not advertise `computer:person-shell-4` is never sent a person's command: the coordinator refuses it before dispatch and the lease stays usable. The bot's files are not changed. A program also reads its own files from `$HOME` and from the working folder: curl its `~/.curlrc`, ImageMagick its delegates, Python its user site. So the command runs with a new empty folder under `/tmp` as both, removed when the command ends, and with the `XDG_*_HOME` and `CURL_HOME` variables removed (D-847). curl, finding no `.curlrc` there, would go on to the home the password file names, the bot's, so the folder holds an empty `.curlrc` (D-851). `BOTROOM_BOT_HOME` holds the bot's home, `/home/botroom`, and `~` is the empty folder. A command the person types that names a file in the bot's home (`bash -i` there, `. /home/botroom/.profile`, `/home/botroom/script`, `cd /home/botroom` before a program) runs or reads the bot's code because the person asked for it. Not covered: a program that takes the home from the password file and not from `$HOME`, as OpenSSH does for `~/.ssh/config`. Of the image's programs that read the password file, only curl read a config from that home while `HOME` was set (measured, D-851).

**The person's session starts no program from the bot's home (D-849).** The person's own session starts the bot's computer again, and the desktop's start runs its programs before the person sees the screen. It runs only the image's: the browse program and extension the image installs outside the home, every program from the image's system folders and started in `/`, and the window manager and Chrome each with an empty home of their own under `/tmp`, so no D-Bus service, GTK module or NSS module the bot named loads. Chrome's profile is still the bot's, with its sign-ins; the policy turns off every extension in it but the image's own, and every user-level native messaging host. Chrome keeps an extension's code in the profile too, so before Chrome starts, the start clears every extension registration, installed copy, service worker and compiled script there, and Chrome installs the image's packed copy again (D-851). The coordinator starts a person's session only on a host whose worker advertises `computer:person-desktop`, and that worker starts it only from an image labelled `org.botroom.person-desktop=2`. A host or image without them is refused before anything starts, and the bot's own sessions are unaffected.

### The viewer is never the approval surface

A live view is a good place to look and a bad place to decide, and the whole field has moved to the same conclusion (D-317, D-381). Three reasons, in Botroom's terms:

- A click in the viewer leaves no record of what was approved. The action log records that the person clicked; it cannot record what they believed.
- By the time the person sees the effect in a stream, the action has happened. Approval has to stop the run before the final click.
- A card is data: who, for what exact arguments, against which state, until when. A viewer click is none of those.

So the crossing is approved in the conversation, on the threshold card, and the viewer is the evidence beside it. When a card is pending for a browser crossing, the panel keeps the screen visible and the card stays in the chat: "Show what would leave" lists the page, the control, the fields and the data class, and the screen is what the person looks at while deciding. The card is not allowed to be answered from the panel.

## The protected computer holds the credential

A `protected` computer is a different computer with a narrower interface, not a permission bit (D-308). The bot can be driven but not opened, so it cannot read the files, the process table, or anything typed while it works.

| action | `general` | `protected` |
|---|---|---|
| `screenshot`, `click`, `scroll` | yes | yes |
| `browse` (`open`, `read`, `click`, `fill`, `back`) | yes | yes |
| `shell` | yes | no, `action_not_permitted` |
| `type`, `press` (raw keystrokes into whatever is focused) | yes | no, `action_not_permitted` |
| `browse` `secret_fill` | no, `credential_requires_protected` | yes |

`needs: "credential"` always yields a protected computer and overrides a simultaneous request for general, because a bot holding a machine it cannot fill a credential into would just ask again. The profile is chosen at acquire, is recorded on the computer, is sent to the host only for a protected one, cannot change on retry, and is re-checked at the host from the container's own label. Declaring it can only reduce what a bot may do.

`secret_fill` is one operation with no `text`. The dispatch path is five steps and every one of them matters:

1. Submit validates the reference against the vault and the bot's scope.
2. Placement picks a protected computer for a job that declares a credential need.
3. Dispatch resolves the value in memory and never writes it into `execution_jobs.input`; the stored row keeps `{{secret:...}}` or the credential name.
4. The worker writes the fill step for the driver, runs it, and deletes it in the same call. Deletion is hygiene, not the boundary; the boundary is that there is no shell.
5. Results, events, the transcript and the model's context are redacted as they already are for a shell secret, and `secret_fill` returns only `{filled: true}`.

D-773 authorizes `secret_fill` through the existing vault scope for the current account, bot and declared host. No per-fill card is required. The protected profile and destination checks remain.

### What is proven, and what is not

| claim | state |
|---|---|
| The two profiles exist, with per-action field allowlists and refusals on both sides | **Built**: `server/computers/manager.ts` (`PROTECTED_ACTIONS`, `actionAllowed`, `validateAction`), refused again in `workers/computer-host/actions.ts` from the container label |
| `secret_fill` exists in the schema, has no `text`, and is accepted only on protected | **Built** |
| The value is resolved at dispatch and never returned | **Built** in `cloud.ts` (`act` resolves `{{secret:name}}` after `canAct` proves the computer may take it) |
| `shell` and `type` fail on protected without fencing the lease | **Built**; not observed on a live signed-in turn |
| A sentinel value is absent from the stored job, events, result, transcript, context, journal and every artifact | **Not proven.** No byte scan has been run |
| A live protected login end to end (a real site, a real credential, a person watching) | **Not proven.** No sentinel journey over HTTP, independent review or S33 result is recorded (`docs/issues/A13-protected-executor.md`, stage 4) |
| A job that needs a credential is placed without the bot choosing | **Not built.** The credential reference in the job decides at submit, because a bot's claim about what it needs is data (Q75) |

And the honest limit that stays true today: a secret can still reach a bot's own computer as a shell argument on a `general` computer, where that bot's shell can read it from the process table. `{{secret:...}}` in a shell command is convenient and useful, and it is not protected. Host-side placeholder injection through the egress proxy closes that case for HTTPS APIs with a header credential and nothing else (D-378); the bot never holds the value, and a placeholder seen anywhere but the bound host is a 403.

(Q75, decided: the reference decides at submit)

## Approval before consequential clicks on controlled profiles and paired desktops

On regular bot-owned computers (`egress:public-web`, D-763), ordinary public browsing, clicking, typing, filling non-secret task fields (D-801) and vault-scoped `secret_fill` (D-773) run without routine action cards; explicit Deny or Always-ask rules, budgets and Stop still apply.

On explicit controlled profiles or a person's paired desktop, consequential browser steps stop once before dispatch (D-317). A step on those surfaces is **consequential** when any of these deterministic tests holds:

1. The action is a `click` whose accessible name, lower-cased and trimmed, matches a closed verb list: submit, send, save, publish, post, reply, buy, purchase, pay, place order, confirm, accept, agree, sign, transfer, book, reserve, delete, remove, unsubscribe, subscribe, continue to payment.
2. The action is a `click` while the last action on the same page was a `fill` or `secret_fill` in a form that has a password, payment or email field.
3. The action is a `secret_fill` outside its vault scope: within vault scope (account, bot and declared host), `secret_fill` runs without a per-fill card (D-773).
4. The policy engine classifies the step as `net.send` for another reason, such as a controlled profile's egress scope that does not cover the host.
5. The page declares `consequentialHint` on the tool or form the step invokes (D-310).

A step that a task card already lists runs under that line and does not stop again (D-664, [19](19-approvals.md#task)). For any other gated step, the card appears instead of the click, naming the crossing ("{bot} wants to submit on {host}"), what would leave, the URL and page title, with **Don't run**, **Grant** and **Run once** bound to the page-state fingerprint (D-532, D-345).

What the bot sees while a card waits: it is not told "denied". It is told the step is waiting for a decision, and it continues independent authorized work while the card waits in the attention list (D-793, D-917); on approval, the waiting step resumes after rechecking current authority.

Two things are deliberately not built:

- A card per click. The list above is closed and narrow, so an ordinary read-and-click turn has no gate, and a card does not become wallpaper (the target is under 20% of marked replies needing a card, D-323, D-483).
- A second confirmation inside the viewer. One card, one place, one record.

## The per-bot action log

Every browser and desktop step is recorded per bot, so "the bot did something" becomes "here is what it did". Chrome Enterprise calls this the work log in the tab, and it is the cheapest audit surface in the whole design.

One row per action, in `computer_action_log` ([02](02-data-model.md)):

| field | content |
|---|---|
| `id`, `createdAt` | monotonic row, epoch milliseconds |
| `botId`, `jobId`, `rootId`, `chatId` | the work the action belongs to |
| `computerId`, `hostId`, `profile` | where it ran, and whether that computer can be opened |
| `actor` | `bot`, or `person:<accountId>` during a takeover |
| `op` | `browse.open`, `browse.read`, `browse.click`, `browse.fill`, `browse.back`, `browse.secret_fill`, `screenshot`, `click`, `type`, `press`, `scroll`, `shell` |
| `host`, `url` | destination host, and the URL at most 2,048 characters, for browse ops only |
| `target` | the resolved control: its visible text or selector, at most 200 characters; `type` and `fill` store the field, never its value |
| `decision` | `allowed`, `asked`, `denied`, or `waited` for a controller refusal |
| `reason` | the error code or card id that decided it, at most 80 characters |
| `outcome` | `ok`, `failed`, `unavailable`, `unknown` |
| `revision` | the computer's control revision at dispatch |

Never stored: a filled value, a secret, a page body, a screenshot, a header, a cookie, or an accessibility tree. `type` records that keystrokes went to a named element, never which characters. `secret_fill` records the credential's name and the field, never the value, and never the page's rendered result.

Rules:

- Written at dispatch and completed at the result, so a lost result leaves an `unknown` row rather than no row.
- Every dispatched step is its own row, even when two like steps start in the same millisecond (D-1096).
- Kept 90 days, like `egress_audit` and `capability_usage`, then swept. `reason` holds a code from the fixed list in [27](27-doctor-observability-and-evals.md).
- Visible in three places: the Computer tab's recent list, Settings → Safety → Audit when the action crossed a boundary, and the job's own detail. "Show exact action" on a Trust row opens the log row, not the page.
- The Chrome profile's own history is evidence a person may read in the viewer, and it is never the record policy consults. A general computer's shell can clear it, which is exactly why the log is Botroom's.

## The Computer tab

The Computer tab is where a person looks at a colleague's desk: one screen, one sentence about whose hands are on it, and the last few things that happened. Everything else in the tab recedes behind that.

### What the eye lands on first

The screen. It sits at the top of the tab, letterboxed into the panel's 380 px (up to 720 px when the panel is wide), 1024×768 scaled without cropping. While the bot is driving, a 2 px primary line along the screen's top edge is the only chrome that moves, matching the threshold card's line, and a soft ring in the bot's colour fades where each click landed over 600 ms at 12% opacity. That ring is the whole illusion that a colleague is working: the page changes, and something shows where the hand was. Reduced motion drops the ring and keeps the change.

Under the screen, one line: "{bot} has control · 12m" while it works, "{bot} is waiting while you have control" in a takeover, "Stopped" when nothing is leased. That sentence is the caption the dots reference gave and the shipped panel already uses: "Alfred has control · Take over". **Take over** is a quiet outline button on that line, not a filled primary; it is not the point of the tab, and it is not a decision.

A takeover changes the room, not the alert level: the screen's line goes neutral, the click rings stop, and the header face moves to `waiting` with "Waiting while you have control". Handing back settles in 240 ms, the line returns to the bot's colour, and the face hops from `waiting` to `working` in the standard transition (D-087). Nothing flashes red. The only red in this tab is a denied crossing or an unreachable worker.

### The rest of the tab, in order

1. **The screen and its caption**, with **Take over** / **Hand back**, **Refresh** (one screenshot), and a **full screen** toggle that opens the viewer as its own layer.
2. **A standing line when something is degraded**, and only then: "Browser sandbox unavailable on this computer", "This computer is protected, so it cannot open a shell", "The screen is asleep. It wakes when {bot} works."
3. **The active job**, with the status word, the host, elapsed time, live progress from the job events, and **Stop**.
4. **Recent actions**, six rows from the action log: the operation in words ("Opened acme.example/reports", "Clicked 'Sign in'", "Filled the email field", "Filled a saved password"), the page's host, and the age. A row that crossed a boundary carries a primary dot and opens the Trust row. This is the tab's second reason to exist: the person reads six rows and knows what the bot did this turn.
5. **This computer's browser rules**, collapsed: the profile (`general` or `protected`), the egress boundary (`Public web only · private ranges blocked` under D-763, or the controlled allowlist count), with one link to Settings → Computers and one to Settings → Safety.
6. **The bot computer's own controls** at the bottom, quiet: **Stop the computer**, **Start a clean session…** where a native session is involved, and the month's minutes.

The tab has no chrome of its own: no toolbar, no tabs inside the tab, no metrics chart, no "AI browsing" badge. The three states a person must be able to tell apart without reading carefully are *working*, *waiting for me*, and *asleep*, and each has one visual signal, in the bot's colour, never in red.

### Empty, waiting and error states

| state | what it says | what it offers |
|---|---|---|
| never started | "{bot} hasn't used a computer yet." | "Computers are set up in Settings → Computers." |
| asleep | "The screen is asleep. It wakes when {bot} works." | **Wake** (a resume that reports its wait honestly) |
| waiting for a host | "Every computer host that’s on is busy (Workbox: 6 of 6 running). It starts when one frees up." | Retry after reconciliation; no invented queue |
| viewer refused | "You can see this bot's screen only from the account that owns it." or "Someone else is watching this computer." | Close; nothing to retry |
| `browse_unavailable` | "The browser in this computer didn't answer. The next step retries once." | the action row, on demand |
| protected login needed | "{bot} is on a protected computer. If this page needs a password, take over and type it yourself. It stays in that computer." | **Take over** |
| a page asks for a sign-in | "Needs you at the keyboard" on the computer row, in the Computer tab and in the still's caption (D-1092) | **Take over** |
| sandbox refused | "This bot's browser runs without its own sandbox. The container is the boundary." | the audit row |

## Watching a colleague work, in the room's terms

The room is quiet, and this tab is one of its windows. A person opens it to answer one question ("is it doing the right thing?") and closes it. The design consequences:

- The screen is the only thing with colour depth. Chrome around it is the same Graphite neutral as the conversation, and the only `--primary` fill is the line along the top edge and the one button that acts on the computer.
- The writing is in the bot's voice and the person's words, not the browser's: "Alfred opened the invoice page", not "navigation event 200". Status words come from the shared vocabulary in [05](05-workspace.md), so the tab and the sidebar never disagree.
- Nothing animates to decorate. The click ring, the control line, the face's state and the 240 ms settle are the whole motion budget (D-087).
- Failure is a sentence and a next step, never a red banner. The one exception is a denial, because a denial is a decision the person made and should be able to see.

## Numbers, in one place

| quantity | value | source |
|---|---|---|
| desktop | 1024×768×24, no compositing manager | D-306 |
| `read` text | 4,000 characters, `truncated` flag | D-309 |
| `open` URL | 1–2,048 characters | D-309 |
| `target` | 1–200 characters | action schema |
| `fill` text, `type` text | 1–4,096 UTF-8 bytes | D-307 |
| `shell` command, timeout | 8,192 bytes, 1–30,000 ms | D-307 |
| browse step timeout | default 15,000 ms, at most 30,000 ms | action schema |
| screenshot | PNG, 8 MiB before base64 | D-307 |
| egress allowlist, controlled profile | 20 hosts, exact or `*.`, no ports or paths | D-316; a bot's own public browsing needs no allowlist (D-763) |
| lease | household worker-hosted computers have no 20/50-minute lease or 60-second idle cutoff (D-760); rented computers use 20 min default, 50 hard, input stops at 45, idle out at 60 s (not while a card waits), renewed per slice | D-311, D-654, D-689, D-760 |
| takeover no-input timeout | 5 minutes, then control returns to the bot | this document |
| viewer | one WebSocket, one viewer, 1024×768, port closed with the last viewer | this document |
| action log retention | 90 days | this document, matching egress audit |
| cards on browser work | target under 20% of marked replies | D-323, D-483 |

## What is not claimed

- No pixel-based browsing. The bot reads a tree or the page's text, never a screenshot it interprets, because a screenshot of a password field and an adversarial popup are the same pixels.
- No CAPTCHA solving, no stealth, no proxy rotation, no pretending to be a person. They invert the trust model and a persistent personal bot has no legitimate use for them.
- No unguarded password autofill. A sign-in that needs a password uses either vault-scoped `secret_fill` on a protected computer (D-773), the person typing it in a takeover on a protected computer, or a credential bound to a host and injected by the proxy (D-378). Ordinary browser autofill stays off.
- No browsing from a bot that has no computer. A bot with no `computer:host` behind it is offered a truthful blocker, not a mock: "No computer host is on, so there is no browser to use."
- No approval in the viewer, no recording, no co-presence, and no second browser for the agent.
- A general computer's browse log is a record, not proof of everything the bot did on the page, because a shell can reach CDP.
