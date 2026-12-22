# Configure a connection profile

Choose the transport for your own deployment without embedding a personal hostname or machine list in the app. **Settings > Account** shows these settings, and the workspace owner can request a change there. The [React contract](blueprint/05-workspace.md) owns that screen.

## Configure the effective deployment

| Variable | Value |
|---|---|
| `HOST` | Loopback only; defaults to `127.0.0.1` |
| `PORT` | Local listener port; defaults to `4310` |
| `BOTROOM_PUBLIC_ORIGIN` | Your externally reachable HTTPS origin; no path, credentials, query or fragment |
| `BOTROOM_EXTRA_ORIGINS` | Optional. Other addresses the same server answers on: comma-separated HTTPS origins (HTTP only for loopback), each written exactly as a browser sends it (lower-case, no trailing slash, no path or credentials). At most eight |
| `BOTROOM_WORKER_ORIGIN` | Optional. The address computers connect to, one of the origins above. Defaults to `BOTROOM_PUBLIC_ORIGIN` |
| `BOTROOM_WEBHOOK_ORIGIN` | Optional. Public HTTPS origin used for inbound webhook URLs (for example a path-restricted Tailscale Funnel host, D-1209). Does not need to appear in `BOTROOM_EXTRA_ORIGINS` |
| `BOTROOM_WHATSAPP_WEB_VERSION` | Optional. Pins the WhatsApp Web version Botroom connects with, as three numbers. Botroom looks up the current version when this is unset. See [WhatsApp](whatsapp.md) |
| `BOTROOM_CONNECTION_MODE` | `local`, `https` or `tailscale`. Defaults to `https` (`token` setup) when `BOTROOM_PUBLIC_ORIGIN` is set, unless the origin ends in `.ts.net` (which defaults to `tailscale`) |
| `BOTROOM_HOME_DOMAINS` | Optional. Comma-separated private domain suffixes (for example `home.example.com`) treated as home LAN hosts alongside `.local`, `.lan`, `.home`, `.internal`, and `.ts.net` |
| `BOTROOM_HOST_PROVIDER` | Optional. Hosting provider label shown in Settings > Services (defaults to `Your server host`). Optional `BOTROOM_DNS_PROVIDER`, `BOTROOM_TLS_ISSUER`, `BOTROOM_REVERSE_PROXY`, and `BOTROOM_NETWORK_TAILSCALE` override the remaining infrastructure disclosures |
| `BOTROOM_OWNER_LOGIN` | Your workspace-owner email, not a hardcoded personal account. If you change this value and restart, the owner role moves to the account with the new email, the previous owner becomes an ordinary member, and the workspace has no owner when no account has that email |
| `BOTROOM_SETUP_MODE` | `local`, `tailscale`, `token` or `disabled` |
| `BOTROOM_SETUP_TOKEN` | A random out-of-band bootstrap secret, 32–256 characters; only for `token` setup |
| `BETTER_AUTH_SECRET` | Stable private auth-signing secret, at least 32 characters; preserve it on upgrade |

No public origin defaults to local development. Setting `BOTROOM_PUBLIC_ORIGIN` with no explicit `BOTROOM_CONNECTION_MODE` defaults to `https` (token-protected setup) unless the origin hostname ends in `.ts.net`, which defaults to `tailscale`. Existing Tailscale deployments on a custom domain set `BOTROOM_CONNECTION_MODE=tailscale` explicitly. Local setup is rejected for a remote origin. The server never configures your proxy, firewall, tunnel, DNS or SSH.

For an HTTPS deployment, set the mode and your origin in the host's protected environment, supply the auth secret/owner email, and configure your own HTTPS proxy to the loopback listener. Keep secrets out of Git. Generate the bootstrap token using a cryptographically random secret generator, not a remembered password. Do not reuse it as a worker token or normal account password.

## Answer on more than one address

`BOTROOM_PUBLIC_ORIGIN` is the primary browser address. Add `BOTROOM_EXTRA_ORIGINS` when the same server is also reached by another name, for example a home domain and a private tailnet name. Accounts, sessions and passkeys are one set shared by every address. What differs per address:

- **Passkeys.** Each address has its own relying party (its hostname), so a passkey made on one address works only there. Account settings lists each passkey with its address and offers "Add a passkey for this address" when the current one has none.
- **Cookies.** They stay host-only and Secure, so a browser never sends one address's cookie to another.
- **Host and Origin.** With extra origins set, the request's `Host` header must be one of the addresses, or sign-in, passkey and session routes answer 403 (a signed-in API call answers 401). A browser `Origin` must be exactly one of the addresses (no case, trailing-slash or port variant, and never `null`) and must also be the address the request was sent to. Your proxy must pass the original `Host` through. With no extra origins the server behaves exactly as before and does not read `Host` for authentication.
- **Absolute URLs** the server builds, such as invitation links, use the address the owner is on.
- **Computers** connect to `BOTROOM_WORKER_ORIGIN`, not to whichever address the owner has open. Add a computer shows that address, and existing computers keep the URL in their setup file. Set it to the address those computers can always reach, and never to one that resolves only on a home network if any of them travel.
- **Push** uses the primary as its VAPID subject.

Start-up fails on an invalid entry, a worker origin that is not listed, or more than eight extra origins.

## Protect first-account setup

`token` setup requires `x-botroom-setup-token` on the first `/api/access` check and `/api/access/register` request. Supply it only through your administrator-controlled setup client over HTTPS; never in the URL. The token is stripped before forwarding to Better Auth and never saved in the connection table or audit. A request from an untrusted non-loopback peer is rejected even with the right token. The reverse proxy must keep the backend private.

The setup client posts `{name,password}` to `/api/access/register`; the email comes from `BOTROOM_OWNER_LOGIN`, not the form. Simultaneous registration is serialized. After the first account exists, the bootstrap gate cannot create another owner. Sign in normally with a password/passkey. Use the owner's email-bound invitation for the second household account. You may then set `BOTROOM_SETUP_MODE=disabled` and remove the bootstrap token through an authorized host update; do not change `BETTER_AUTH_SECRET`.

Tailscale setup still requires the exact configured login header from the trusted loopback Serve boundary. Tailscale headers do not authorize token-mode setup and never replace a normal app session. Local mode is only for a loopback-origin developer deployment.

`GET /api/access` includes `setupMode` (`local`, `tailscale`, `token`, or `disabled`) alongside `setupRequired` and `setup` (`server/access/accounts.ts`). Web (`web/src/auth/access-flow.ts`) and Apple (`WelcomeView.swift`) read `setupMode` directly so each deployment mode shows its own setup instructions instead of assuming token setup.

## Connect Apple apps from Settings

Signed-in users open **Settings → Account → Connection** (`web/src/settings/ConnectAppleApp.tsx`) to view a client-side QR code and a direct **Open in Botroom app** link encoding `botroom://connect?server=<origin>`. The link carries only the normalized server origin and never embeds credentials or setup tokens. Scanning the QR code on iPhone or opening the link fills the server address on first launch and asks for confirmation before switching servers when already signed in to another deployment.

## Read how the workspace is reached

`GET /api/v1/settings/connection` with a normal account session returns the mode in force and the addresses. It is read-only: the host's environment (`BOTROOM_CONNECTION_MODE` and the origins above) sets all of it, and Settings → Advanced shows it.

```json
{
  "effectiveMode": "tailscale",
  "origin": "https://workspace.example.test",
  "origins": ["https://workspace.example.test"],
  "workerOrigin": "https://workspace.example.test",
  "context": "<current-session-context>"
}
```

When `BOTROOM_WEBHOOK_ORIGIN` is configured, the response also includes `"webhookOrigin": "https://webhooks.example.test"`. When unset, the key is omitted.

A "requested mode" preference used to exist. It recorded a wish and changed nothing, so it was removed (D-854). Network cutover needs its own auth, worker-reconnect, HTTPS and streaming acceptance.

## Connect computers

Use the existing [worker enrollment](workers.md) flow. Configure each worker's own name, coordinator origin, local roots and executables there. A fresh workspace contains no machines. Existing names, tokens, grants, native sessions and histories remain unchanged. The current two-account household is one shared workspace, not multi-tenant isolation.
