# Operate a Botroom deployment

Use this runbook to operate, back up, upgrade, and extend an always-on Botroom coordinator. For initial installation on a Linux server or with Docker Compose, start with [Set up Botroom on your own server](self-hosting.md).

## Current deployment

When using the release pipeline (`ops/release/README.md`), the live release lives behind the `/opt/botroom/current` symlink, with its commit recorded in `release-manifest.json` beside the app directory.

```sh
readlink -f /opt/botroom/current
grep -m1 '"gitCommit"' "$(dirname "$(readlink -f /opt/botroom/current)")/release-manifest.json"
sudo botroom-release history
sudo botroom-release status
```

Every automated release writes a backup under `/var/lib/botroom/backups`, keeping the newest 10 backups and one per day for 14 days without removing manual backups (D-650). A release whose rehearsal changes or deletes existing rows waits for `sudo botroom-release approve <40-character sha>`.

## Open Botroom on a second address, or move to a new one

The browser app can answer on several addresses at once, so a domain change needs no cut-over (see [connection configuration](connections.md#answer-on-more-than-one-address)). Set up to three variables in your environment file:

```dotenv
BOTROOM_PUBLIC_ORIGIN=https://botroom.example.com
BOTROOM_EXTRA_ORIGINS=https://botroom-vps.tail1234.ts.net:8443
BOTROOM_WORKER_ORIGIN=https://botroom-vps.tail1234.ts.net:8443
```

- `BOTROOM_PUBLIC_ORIGIN` is the primary browser address.
- `BOTROOM_EXTRA_ORIGINS` keeps a second address working alongside it (up to eight comma-separated origins).
- `BOTROOM_WORKER_ORIGIN` pins paired computers to an address they can always reach.

The proxy in front of each address must pass the original `Host` header through. Passkeys are bound to the hostname they were registered on, so add a passkey under **Account** on the new address before retiring the old one. Restart `botroom.service` (or `docker compose up -d`) after editing.

## Expose webhooks through Tailscale Funnel

Inbound webhooks (`POST /api/webhooks/<triggerId>`) and Composio app triggers (`POST /api/webhooks/composio`) let external services wake bots without opening the Botroom web app to the public internet (D-1209). Expose only `/api/webhooks` on port `443`:

```sh
sudo tailscale funnel --bg --https=443 --set-path=/api/webhooks http://127.0.0.1:4310/api/webhooks
tailscale funnel status
```

If the server carries a Tailscale ACL tag, include that tag in the `funnel` entry under `nodeAttrs`. To turn public webhook ingress off later, run `sudo tailscale funnel --https=443 off`.

Add the webhook origin (and optional Composio signing secret) to your environment file and restart Botroom:

```dotenv
BOTROOM_WEBHOOK_ORIGIN=https://botroom-vps.tail1234.ts.net
BOTROOM_COMPOSIO_WEBHOOK_SECRET=<secret returned by Composio>
```

Verify that `/` stays closed (`404`) while unknown triggers return `404` JSON (`{"error":"trigger_not_found"}`) and unsigned Composio requests return `401` JSON (`{"error":"missing_standard_headers"}`).

## Give each page its own host

A bot can publish a page (`docs/blueprint/14-tools-and-connectors.md`). Serving each page on `<id>.<BOTROOM_PAGES_HOST>` isolates bot-authored HTML from the app's cookies and origin:

```dotenv
BOTROOM_PAGES_HOST=pages.example.com
```

Configure a wildcard site in Caddy that forwards `Host` through to Botroom:

```caddyfile
*.pages.example.com {
	# Configure a wildcard TLS provider for your DNS host
	reverse_proxy 127.0.0.1:4310
}
```

The coordinator serves only published pages on that host: every app and API path returns `404`, and no app cookie is set or read.

## Turn on app connections

Add a Composio project API key and optional Google OAuth web client credentials to your environment file and restart Botroom:

```dotenv
BOTROOM_COMPOSIO_API_KEY=<Composio project API key>
BOTROOM_GOOGLE_CLIENT_ID=<Google web client ID>
BOTROOM_GOOGLE_CLIENT_SECRET=<Google web client secret>
```

`BOTROOM_COMPOSIO_MONTHLY_CALLS` overrides the default 10,000-call allowance (Botroom stops at 90% of it). Keep `DATA_DIR/access-secret` in your backups because Botroom derives each account's opaque Composio user ID from it.

## Live updates need an unbuffered proxy

The web client keeps one Server-Sent Events stream open at `GET /api/v1/events` (`text/event-stream`). Any proxy in front of Botroom must stream `text/event-stream` without buffering and allow idle connections longer than the 15-second ping. Botroom sends `X-Accel-Buffering: no` and flushes headers immediately; Caddy and nginx both handle this cleanly.

## Worker-hosted bot computers

Bot computers run as rootless Podman containers on a paired Linux host rather than inside the coordinator. Standalone and source installs write the settings in step 3 to `.env` for you. With Docker, add them yourself. No bot computer runs until you pair a computer host:

1. On a Linux host (Ubuntu/Debian, Fedora/RHEL, or Arch Linux with cgroup v2), run `workers/host/setup-linux-host.sh` as root with a one-use `computer:host` enrollment code, or select built-in bot computers during `bash configure.sh`.
2. The script installs rootless Podman, creates an unprivileged `botcomputers` account with lingering, loads the `nftables` egress guard (`workers/host/egress-guard.nft`), builds the bot desktop image, and enrolls the host worker.
3. On the coordinator, enable worker-hosted computers in `.env` and restart:

```dotenv
BOTROOM_CLOUD_ENABLED=true
BOTROOM_CLOUD_PROVIDER=worker
BOTROOM_CLOUD_BUDGET_MINUTES=600
```

See [computers](computers.md) and [workers](workers.md) for isolation boundaries and pairing details.

## Inspect and restart

```sh
sudo systemctl status botroom --no-pager
sudo journalctl -u botroom -n 40 --no-pager
sudo systemctl restart botroom
```

Botroom drains open work and releases `coordinator.lock` on `SIGTERM` (exiting within ~1 second when idle, capped at 20 seconds).

## Back up and restore

For clean production backups, stop Botroom first so SQLite WAL journals are flushed and cross-database state stays consistent:

1. Wait for active jobs to finish, then stop Botroom (`sudo systemctl stop botroom` or `docker compose stop botroom`).
2. Back up your `.env` file and the entire `DATA_DIR` directory, including:
   - `app.sqlite`, `pi.sqlite`, `access.sqlite` (and any `-wal`/`-shm` files if present)
   - `access-secret`
   - `knowledge/`, `attachments/`, `pages/`, and `subscriptions/`
   - Your owner provider auth store (`PI_AUTH_PATH`, `/data/pi-auth.json` in Docker)
3. Never copy `coordinator.lock` or `coordinator.lock.held` into a restored runtime.
4. Start Botroom again (`sudo systemctl start botroom` or `docker compose start botroom`) and verify `/api/access`, sign-in, and connected workers.
5. Keep backups encrypted and private — they contain session signing secrets, OAuth credentials, and personal workspace data. Always rehearse restores in an isolated directory before overwriting live databases.

## Publish the public site with a support address

The files under `site/` describe Botroom. They do not contain a workspace or a sign-in endpoint.
Set `BOTROOM_PUBLIC_SUPPORT_EMAIL` to the public contact address for your deployment.
Keep personal addresses out of source control.

From the repository root, run `node scripts/build-public-site.ts <new-output-directory>`.
Choose a new directory outside the checkout. The command copies the static files and puts the
contact address on the support and privacy pages. It refuses to overwrite an existing directory.

CAUTION: Deploy the output directory, never `site/` itself. If you deploy `site/`, the support and
privacy pages lose the contact address and link to GitHub Discussions instead. The App Store listing
points to both pages.

Serve the output with clean URLs. Then compare every page with the build, including the pages you
did not change:

```sh
for page in index support privacy; do
  route=${page#index}
  curl -fsS "https://<your-site>/$route" | cmp - "<new-output-directory>/$page.html" && echo "$page matches"
done
curl -fsS https://<your-site>/support | grep -c mailto:
curl -fsS https://<your-site>/privacy | grep -c mailto:
```

You should see three `matches` lines, then `1` twice. Open the email link on both pages in a
signed-out browser and check the address.

### Replace the video or another asset

`site/vercel.json` tells browsers to keep files under `/assets/` for a year without checking for a
new copy. Give a replacement file a new name and update every page that uses it. If you reuse the
name, people who visited before keep the old file.

The video on the home page uses three files in `site/assets/film/`: the MP4, its poster image and
its captions. The README uses its own still, `docs/screenshots/launch-film.webp`. Replace all four
together so that the captions and pictures match the video.
