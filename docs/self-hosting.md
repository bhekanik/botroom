# Set up Botroom on your own server

Run Botroom on an always-on host so your bots stay online, run scheduled checks, and stay reachable from your phone and browser.

Running `npm start` on your laptop is useful for trying Botroom out or working on the app, but it stops the moment you close the terminal or put the laptop to sleep. For real day-to-day use, give Botroom its own always-on runner behind HTTPS.

## Choose where to run it

Give Botroom at least **2 vCPU, 2 GiB RAM, and ~2 GB of free disk** (plus space for attachments and backups). In testing, a 2 vCPU / 2 GiB Linux VM builds Botroom from scratch in ~45 seconds and uses ~300–330 MiB of container RAM while idle.

| Mode inside `bash configure.sh` | Best for | What it sets up |
| --- | --- | --- |
| **Standalone Linux service** (`--standalone`) | Most always-on installs on Ubuntu, Debian, Fedora, RHEL, or Arch Linux (`x86_64` or `arm64`, `systemd`) | Node.js 24, `botroom.service`, optional Tailscale Serve or Caddy HTTPS, optional built-in Podman bot computers |
| **Docker Compose** (`--docker`) | Linux servers/VMs running Docker, or macOS/Windows with no host Node.js or `sudo` needed | Writes `.env` (`0600`) and optional Caddy HTTPS override, builds [Dockerfile](../Dockerfile), starts [compose.yaml](../compose.yaml) with persistent `botroom_data` volume |
| **Local foreground run** (`--foreground`) | Quick evaluation or developing on the repo | Runs `node scripts/setup.ts` + `npm start` in your terminal only; stops on Ctrl+C |

Common always-on host choices:

- **A Linux VPS** (for example Hetzner, DigitalOcean, Linode, or Vultr) if you want Botroom reachable from anywhere without relying on your home connection.
- **A local Linux VM** on your computer (for example UTM, Lima, OrbStack, Multipass, or Proxmox) if you want Botroom isolated from your main OS without paying for a cloud server.
- **An always-on Linux machine at home** (a mini PC or spare desktop) if you want local network access to services like Home Assistant or Ollama.
- **Docker Compose** on any Linux server, VM, or desktop with Docker installed.

## Install with one command

On a Linux server, VM, or Mac, run:

```sh
curl -fsSL https://raw.githubusercontent.com/bhekanik/botroom/main/bootstrap.sh | bash
```

[bootstrap.sh](../bootstrap.sh) installs Git if missing, clones Botroom into `~/botroom` (override with `BOTROOM_DIR`), and launches `configure.sh`. Or clone manually and run `bash configure.sh`:

```sh
git clone https://github.com/bhekanik/botroom.git
cd botroom
bash configure.sh
```

First, `configure.sh` asks how you want to run Botroom:

1. **Standalone Linux service (`systemd`)** — elevates with `sudo` if needed, installs Node.js 24 automatically, writes `install.env` (mode `0600`), lets you review it (`No, save config only` stops before installing), and runs `install.sh` unattended.
2. **Docker Compose** — runs without `sudo` or host Node.js, generates `.env` (mode `0600`) and Caddy config if you pick a domain, builds and starts [compose.yaml](../compose.yaml), and waits until Botroom responds.
3. **Local foreground run** — runs `node scripts/setup.ts` and starts `npm start` in your current terminal.

To skip the first prompt in scripts, pass `--standalone`, `--docker`, or `--foreground`.

## Standalone Linux service (`systemd`)

When you choose **Standalone Linux service** (or run `sudo bash configure.sh --standalone`):

### 1. Pick how you want to reach Botroom

Botroom always binds only to loopback (`127.0.0.1:4310` by default) and relies on a proxy on the same host for HTTPS. `configure.sh` offers three modes:

1. **Private link with Tailscale** (recommended if you want private HTTPS with no domain or open public ports). The installer installs and enables Tailscale, signs you in, and runs `tailscale serve --bg 4310` so `https://<host>.<tailnet>.ts.net` forwards to `127.0.0.1:4310`. First-account setup verifies your Tailscale login email automatically, with no setup code.
2. **Your own web address with Caddy** (for a custom domain such as `botroom.example.com`). The installer checks your domain's DNS `A` record against the server's public IP, installs Caddy, writes a reverse-proxy block in `/etc/caddy/Caddyfile`, opens TCP ports `80` and `443` in `ufw` or `firewalld` if active, and generates a one-time setup code (`BOTROOM_SETUP_TOKEN`) for creating your owner account.
3. **This computer only** (`http://localhost:4310`). The installer starts Botroom as a `systemd` service bound to `127.0.0.1:4310` without installing Tailscale or Caddy. Pick this if you only want local access on that machine, or if you plan to configure your own reverse proxy afterward.

### 2. Decide on built-in bot computers

`configure.sh` asks whether to install built-in bot computers on the same server (default: off). Turning this on runs `workers/host/setup-linux-host.sh`, which installs rootless Podman, creates a dedicated `botcomputers` account, loads an `nftables` egress guard, and builds the bot desktop image. It requires Linux cgroup v2 (`/sys/fs/cgroup/cgroup.controllers`) and a nameserver in `/etc/resolv.conf`.

You can skip this during initial install and pair a separate computer later from `Settings > Computers`.

### 3. Verify the installation

When `install.sh` finishes, it:

- Installs Botroom in your cloned directory (or copies it to `/opt/botroom` under a dedicated `botroom` system user if you cloned under `/root`).
- Writes `.env` (mode `0600`) and builds the web app.
- Enables and starts `/etc/systemd/system/botroom.service` so Botroom starts automatically on reboot.
- Writes `install-summary.txt` and `install.log` (both mode `0600`). Keep `install-summary.txt` and `install.env` private: the summary contains your first-time setup code in custom-domain mode.

Check that the service is running and responding locally:

```sh
sudo systemctl status botroom --no-pager
curl -fsS http://127.0.0.1:4310/api/access
```

If you set `BOTROOM_EXTRA_ORIGINS` later, pass `-H "Host: botroom.example.com"` to `curl`.

### Unattended and scripted installs

To write `install.env` without running the install right away:

```sh
sudo bash configure.sh --write-only --domain botroom.example.com --email you@example.com --no-bot-computers
sudo bash install.sh --env-file install.env
```

Run `bash configure.sh --help` or `bash install.sh --help` to see every flag, including `--tailscale`, `--local`, `--port`, `--with-bot-computers`, `--skip-dns-check`, and `--force-env`.

## Run Botroom with Docker Compose

Use [configure.sh](../configure.sh) in Docker mode to configure, build, and start Botroom in one step — no Node.js or `sudo` needed on the host.

### Prerequisites

- **Linux VPS or VM:** Docker Engine and the Docker Compose plugin (`docker compose version`).
- **macOS:** Install a Docker runtime first (all three are tested with this stack):
  - **OrbStack** (fastest cold start and build): `brew install --cask orbstack`, then open OrbStack. It sets the `orbstack` Docker context automatically.
  - **Colima** (CLI-only, runs in a 2 vCPU / 2 GiB VM by default): `brew install colima docker docker-compose docker-buildx`, add `"/opt/homebrew/lib/docker/cli-plugins"` under `"cliPluginsExtraDirs"` in `~/.docker/config.json`, then run `colima start`.
  - **Docker Desktop:** `brew install --cask docker-desktop`, then open Docker. If you skip its system symlink installer, add `/Applications/Docker.app/Contents/Resources/bin` to your `PATH` so `docker-credential-desktop` is found.

### 1. Run guided Docker setup

Run the one-command installer (or `bash configure.sh` from a checkout) and choose **Docker Compose** (pass `--docker` to skip the first prompt):

```sh
curl -fsSL https://raw.githubusercontent.com/bhekanik/botroom/main/bootstrap.sh | bash -s -- --docker
```

The script asks up front how you want to open Botroom, then generates `.env` (mode `0600`) with fresh random secrets, writes `Caddyfile` and `compose.override.yaml` when you choose automatic HTTPS in Docker, runs `docker compose up -d --build`, waits until Botroom responds, and prints your URL and first-time setup code (saved in `install-summary.txt`, mode `0600`):

1. **Local only (`http://localhost:4310`):** starts immediately on host loopback `127.0.0.1:4310`.
2. **Your own domain with automatic HTTPS (Caddy in Docker):** checks DNS, exposes ports `80` and `443` with persistent `caddy_data`/`caddy_config` volumes and `header_up -Tailscale-User-Login`, and generates a one-time `BOTROOM_SETUP_TOKEN`.
3. **Your own domain behind an existing host reverse proxy:** binds only `127.0.0.1:4310` and prints the 3-line Caddy block for your host.
4. **Private HTTPS with Tailscale Serve:** detects your Tailscale MagicDNS hostname and login email if Tailscale is running, binds `127.0.0.1:4310`, and prints the `sudo tailscale serve --bg 4310` command.

The first cold build takes about 38–45 seconds (~760 MB server image plus ~88 MB for Caddy); cached rebuilds take ~1–2 seconds, and Botroom answers HTTP 200 within ~3 seconds (`healthy` within ~6 seconds).

After creating your owner account in custom-domain mode, lock down first-account setup in one command (disables `BOTROOM_SETUP_MODE`, removes `BOTROOM_SETUP_TOKEN`, preserves `BETTER_AUTH_SECRET`, and reloads Compose):

```sh
bash configure.sh --lock-setup
```

### Non-interactive Docker flags

To run without prompts (or pass `--write-only` to inspect files before starting):

```sh
# Local only on http://localhost:4310
bash configure.sh --docker --local --yes

# Custom domain with automatic Caddy HTTPS on ports 80/443
bash configure.sh --docker --domain botroom.example.com --email you@example.com --yes
```

Run `bash configure.sh --docker --help` for all flags (`--caddy-docker`, `--caddy-host`, `--tailscale`, `--port`, `--skip-dns-check`, `--force-env`, `--write-only`, `--lock-setup`).

### What Docker Compose runs

- **`botroom`:** multi-stage Node.js 24 image containing the server, built web app (`web/dist`), CLI builder, and worker helper archive. It runs as the unprivileged `node` user (`uid 1000`) with `init: true` for clean signal handling, and stores all databases, uploads, knowledge files, and your owner ChatGPT sign-in (`PI_AUTH_PATH=/data/pi-auth.json`) inside the `botroom_data` volume (mode `0700`).
- **`proxy`:** a `caddy:2-alpine` sidecar sharing the same network namespace (`network_mode: service:proxy`). Botroom always binds strictly to `127.0.0.1` and requires first-account setup requests to arrive over loopback (`server/http/connections.ts`, `server/access/accounts.ts`). Sharing the network namespace keeps Botroom off `0.0.0.0` while publishing `127.0.0.1:4310` (and ports `80`/`443` in Docker Caddy HTTPS mode).

Verify manually anytime:

```sh
docker compose ps
curl -fsS http://127.0.0.1:4310/api/access
```

On a fresh local install, `/api/access` returns:

```json
{"user":null,"setupRequired":true,"setup":true,"setupMode":"local","setupEmail":null,"canInvite":false,"recentSignIn":false}
```

> [!NOTE]
> The Docker image runs the Botroom coordinator only; it does not run rootless Podman bot computers inside the container. To give bots computers, pair a Mac or Linux machine from `Settings > Computers` after sign-in, or configure E2B in `.env`.

### 2. Docker logs, updates, and backups

Inspect logs:

```sh
docker compose logs -f botroom
```

Update to the latest commit (preserves `botroom_data` and `.env`):

```sh
git pull
docker compose up -d --build
```

Back up your data cleanly while Botroom is stopped so SQLite WAL state is flushed:

```sh
docker compose stop botroom
umask 077
docker compose run --rm --no-deps --entrypoint tar botroom \
  -czf - --exclude='coordinator.lock*' -C /data . > botroom-data-backup.tar.gz
docker compose start botroom
```

Back up `.env` alongside `botroom-data-backup.tar.gz` and keep both files private.

## Put Caddy in front of an existing install

If you installed Botroom in `--local` mode (or set it up manually with `node scripts/setup.ts`) and want to expose it on your own domain with Caddy, configure both `.env` and Caddy on the host.

### 1. Point DNS and open ports

At your DNS provider, add an `A` (or `AAAA`) record pointing your domain (for example `botroom.example.com`) to your server's IP address, and allow inbound TCP ports `80` and `443` through your server firewall and cloud security group.

### 2. Configure Botroom for your HTTPS origin

Botroom rejects non-loopback `HOST` bindings and requires an explicit HTTPS origin for remote access (`server/http/connections.ts`). Regenerate `.env` for HTTPS mode from the Botroom directory (replace the domain and email with yours):

```sh
node scripts/setup.ts \
  --mode https \
  --public-origin https://botroom.example.com \
  --owner you@example.com \
  --skip-install \
  --skip-build \
  --force-env
```

That writes a mode `0600` `.env` bound to `127.0.0.1:4310` with fresh random `BETTER_AUTH_SECRET` and `BOTROOM_SETUP_TOKEN` values. Print the one-time setup token only when you are ready to create your owner account, and keep it out of logs and chat.

> [!NOTE]
> If you already have accounts in `data/access.sqlite`, do not run `--force-env` blindly. Keep your existing `BETTER_AUTH_SECRET` and edit `.env` by hand instead, following [.env.example](../.env.example) and [connection settings](connections.md).

Restart Botroom so it loads the updated `.env`:

```sh
sudo systemctl restart botroom
```

### 3. Add a Caddy reverse proxy

Install Caddy from your distro package manager or [caddyserver.com](https://caddyserver.com/docs/install), then add a site block to `/etc/caddy/Caddyfile`:

```caddyfile
botroom.example.com {
	reverse_proxy 127.0.0.1:4310
}
```

Caddy automatically obtains and renews a Let's Encrypt TLS certificate, forwards the original `Host` header, and streams Botroom's live event feed (`GET /api/v1/events`) without buffering.

Validate the configuration and reload Caddy:

```sh
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl enable --now caddy
sudo systemctl reload caddy
```

Open `https://botroom.example.com` in your browser, paste the `BOTROOM_SETUP_TOKEN` from `.env` when prompted, and create your owner password.

### 4. Lock down first-account setup

Once your owner account exists, disable the bootstrap gate in `.env` by setting `BOTROOM_SETUP_MODE=disabled` and removing `BOTROOM_SETUP_TOKEN` (keep `BETTER_AUTH_SECRET` unchanged), then restart Botroom:

```sh
sudo systemctl restart botroom
```

For extra addresses (`BOTROOM_EXTRA_ORIGINS`), isolated bot-published pages (`BOTROOM_PAGES_HOST`), or webhook origins (`BOTROOM_WEBHOOK_ORIGIN`), see [connection settings](connections.md) and [.env.example](../.env.example).

## First sign-in and connecting devices

1. Open the URL printed in `install-summary.txt`.
2. Complete owner account setup (in custom-domain mode, paste the one-time setup code from `install-summary.txt` or `.env`; in Tailscale mode, open the link from a device signed in to your Tailscale account).
3. Go to `Settings > Models` to connect ChatGPT, OpenRouter, or Ollama, then select `+ > New bot` in the sidebar.
4. Connect other devices:
   - **Desktop browser:** open your Botroom URL in Chrome, Brave, Edge, or Safari and install it as a web app (PWA).
   - **iPhone, iPad, or Mac app:** open `Settings > Account > Connection` in the web app and scan the QR code, or enter your server URL directly.
   - **Pair your own computer:** open `Settings > Computers > Add computer` and run the command it shows on the machine you want to pair.

## Day-to-day maintenance

### Check status and logs

```sh
sudo systemctl status botroom --no-pager
sudo journalctl -u botroom -n 50 --no-pager
```

### Update Botroom

If you cloned Botroom under your own Linux user account, pull the latest commits, rebuild, and restart the service:

```sh
git pull
node scripts/setup.ts --reinstall
sudo systemctl restart botroom
```

`scripts/setup.ts` keeps your existing `.env` unless you pass `--force-env`. If you originally installed from `/root` (so the service runs out of `/opt/botroom`), run `git pull` in your checkout and re-run `sudo bash install.sh --env-file install.env`; it updates `/opt/botroom` while preserving `data/` and `.env`.

### Back up your data

Stop `botroom.service` before copying SQLite files so committed WAL data is not missed:

```sh
sudo systemctl stop botroom
```

Back up your `.env` file and the entire `DATA_DIR` directory (`./data` by default), including `app.sqlite`, `pi.sqlite`, `access.sqlite`, `access-secret`, `knowledge/`, `attachments/`, `pages/`, and `subscriptions/`, then start the service again:

```sh
sudo systemctl start botroom
```

Never copy `coordinator.lock` or `coordinator.lock.held` into a restored runtime, and keep backups private because they contain auth secrets and provider tokens. See [deployment](deployment.md#back-up-and-restore) for full restore and verification notes.
