# Set up Botroom on your own server

Install and run Botroom on an always-on Linux server, Linux VM, or Mac so your bots stay online, run scheduled checks, and stay reachable from your phone and browser.

## Install with one command

Run one command on Linux, macOS, or Windows (WSL2):

```sh
curl -fsSL https://raw.githubusercontent.com/bhekanik/botroom/main/bootstrap.sh | bash
```

[bootstrap.sh](../bootstrap.sh) installs Git if missing, clones Botroom into `~/botroom` (override with `BOTROOM_DIR=/path/to/botroom`), and starts [configure.sh](../configure.sh). Prefer to clone manually first?

```sh
git clone https://github.com/bhekanik/botroom.git
cd botroom
bash configure.sh
```

`configure.sh` asks how you want to run Botroom, collects your settings up front, lets you review them before making changes, and runs the install automatically.

| Mode inside `configure.sh` | Best for | What it sets up |
| --- | --- | --- |
| **Standalone Linux service** (`--standalone`) | Always-on installs on Ubuntu, Debian, Fedora, RHEL, or Arch Linux (`x86_64` or `arm64`, `systemd`) | Installs Node.js 24, writes `install.env` (`0600`), sets up `botroom.service`, optional Tailscale Serve or Caddy HTTPS, optional built-in Podman bot computers |
| **Docker Compose** (`--docker`) | Linux servers/VMs running Docker, or macOS (OrbStack, Colima, Docker Desktop) with no host Node.js or `sudo` needed | Writes `.env` (`0600`) and optional Caddy HTTPS files, builds [Dockerfile](../Dockerfile), starts [compose.yaml](../compose.yaml) with a persistent `botroom_data` volume |
| **Local foreground run** (`--foreground`) | Quick evaluation or developing on the repo | Runs `node scripts/setup.ts` and starts `npm start` in your terminal; stops on Ctrl+C |

To skip the first menu in scripts, pass `--standalone`, `--docker`, or `--foreground`. To write config files and inspect them before starting anything, add `--write-only`.

## Host sizing and prerequisites

Give an always-on host at least **2 vCPU, 2 GiB RAM, and 2 GB of free disk** (plus space for attachments and backups). In testing, a 2 vCPU / 2 GiB Linux VM builds Botroom from scratch in ~45 seconds and uses ~300–330 MiB of RAM while idle.

- **Linux VPS** (Hetzner, DigitalOcean, Linode, Vultr): reachable anywhere without relying on your home connection.
- **Local Linux VM** (UTM, Lima, OrbStack, Multipass, Proxmox): keeps Botroom isolated from your main OS without renting a server.
- **Home Linux box** (mini PC or spare desktop): gives bots direct LAN access to local services such as Home Assistant or Ollama.
- **macOS with Docker Compose:** install a container runtime before choosing Docker mode:
  - **OrbStack** (fastest cold start and build): `brew install --cask orbstack`, then open OrbStack.
  - **Docker Desktop:** `brew install --cask docker-desktop`, then open Docker. If you skip its symlink installer, add `/Applications/Docker.app/Contents/Resources/bin` to your `PATH`.
  - **Colima** (CLI-only VM): install packages, register the Homebrew CLI plugins path in `~/.docker/config.json`, and start the VM:

```sh
brew install colima docker docker-compose docker-buildx
```

Add `cliPluginsExtraDirs` to `~/.docker/config.json`, then start Colima:

```json
{
  "cliPluginsExtraDirs": ["/opt/homebrew/lib/docker/cli-plugins"]
}
```

```sh
colima start
```

Verify Docker Compose works before running the installer:

```sh
docker compose version
```

## Standalone Linux service (`systemd`)

When you select **Standalone Linux service** in `configure.sh` (or pass `--standalone`), the script elevates with `sudo` if needed and walks through two choices.

### 1. Pick how to reach Botroom

Botroom binds only to loopback (`127.0.0.1:4310` by default) and relies on a proxy on the same host for HTTPS. `configure.sh` offers three modes:

1. **Private link with Tailscale** (recommended when you want private HTTPS with no domain or open public ports). Installs and enables Tailscale, signs you in, and runs `tailscale serve --bg 4310` so `https://<host>.<tailnet>.ts.net` forwards to `127.0.0.1:4310`. First-account setup checks your Tailscale login email automatically, with no setup code.
2. **Your own web address with Caddy** (for a custom domain such as `botroom.example.com`). Checks your domain's DNS `A` record against the server's public IP, installs Caddy, writes `/etc/caddy/Caddyfile`, opens TCP ports `80` and `443` in `ufw` or `firewalld` if active, and creates a one-time setup code (`BOTROOM_SETUP_TOKEN`) for your owner account.
3. **This computer only** (`http://localhost:4310`). Starts `botroom.service` on `127.0.0.1:4310` without installing Tailscale or Caddy. Pick this for local-only access or if you plan to place your own reverse proxy in front of Botroom.

### 2. Decide on built-in bot computers

`configure.sh` asks whether to install built-in bot computers on the same server (default: off). Enabling it runs `workers/host/setup-linux-host.sh`, which installs rootless Podman, creates a dedicated `botcomputers` account, loads an `nftables` egress guard, and builds the bot desktop image. It requires Linux cgroup v2 (`/sys/fs/cgroup/cgroup.controllers`) and a nameserver in `/etc/resolv.conf`.

You can leave this off during initial setup and pair a separate Mac or Linux computer later from `Settings > Computers`.

### 3. Verify the standalone install

When `install.sh` completes, it installs Botroom in your cloned folder (or copies it to `/opt/botroom` under a dedicated `botroom` system user if you cloned under `/root`), writes `.env` (`0600`), enables `/etc/systemd/system/botroom.service`, and writes `install-summary.txt` and `install.log` (both `0600`).

Check that the service is running and responding:

```sh
sudo systemctl status botroom --no-pager
curl -fsS http://127.0.0.1:4310/api/access
```

If you configure `BOTROOM_EXTRA_ORIGINS` later, pass `-H "Host: botroom.example.com"` to `curl`. Keep `install-summary.txt` and `install.env` private: in custom-domain mode, the summary holds your one-time setup code.

### Scripted standalone installs

Write `install.env` first so you can inspect it before installing:

```sh
sudo bash configure.sh --standalone --write-only --domain botroom.example.com --email you@example.com --no-bot-computers
sudo bash install.sh --env-file install.env
```

Run `bash configure.sh --help` or `bash install.sh --help` for every flag (`--tailscale`, `--local`, `--port`, `--with-bot-computers`, `--skip-dns-check`, `--force-env`).

## Docker Compose

Choose **Docker Compose** inside `configure.sh` to configure, build, and start Botroom without host Node.js or `sudo`.

### 1. Choose an access mode during setup

`configure.sh` generates `.env` (`0600`), with fresh random secrets in the custom-domain and Tailscale modes, writes `Caddyfile` and `compose.override.yaml` when you choose automatic HTTPS in Docker, runs `docker compose up -d --build`, waits until Botroom answers, and saves your URL and first-time setup code in `install-summary.txt` (`0600`):

1. **Local only (`http://localhost:4310`):** starts immediately on host loopback `127.0.0.1:4310`.
2. **Your own domain with automatic HTTPS (Caddy in Docker):** checks DNS, exposes ports `80` and `443` with persistent `caddy_data` and `caddy_config` volumes and `header_up -Tailscale-User-Login`, and generates a one-time `BOTROOM_SETUP_TOKEN`.
3. **Your own domain behind an existing host reverse proxy:** binds only `127.0.0.1:4310` and prints the Caddy block for your host.
4. **Private HTTPS with Tailscale Serve:** detects your Tailscale MagicDNS hostname and login email if Tailscale is running, binds `127.0.0.1:4310`, and prints the `sudo tailscale serve --bg 4310` command.

The first cold build takes ~38–45 seconds (~760 MB server image plus ~88 MB for Caddy); cached rebuilds take ~1–2 seconds.

After creating your owner account in custom-domain mode, lock down first-account setup in one command (sets `BOTROOM_SETUP_MODE=disabled`, removes `BOTROOM_SETUP_TOKEN`, preserves `BETTER_AUTH_SECRET`, and reloads Compose):

```sh
bash configure.sh --lock-setup
```

### 2. Verify the Docker install

Check container status and the access endpoint:

```sh
docker compose ps
curl -fsS http://127.0.0.1:4310/api/access
```

On a fresh local install, `/api/access` returns:

```json
{"user":null,"setupRequired":true,"setup":true,"setupMode":"local","setupEmail":null,"canInvite":false,"recentSignIn":false}
```

What Compose runs:

- **`botroom`:** multi-stage Node.js 24 image running as unprivileged `node` (`uid 1000`) with `init: true`. Stores SQLite databases, uploads, knowledge files, and owner ChatGPT sign-in (`PI_AUTH_PATH=/data/pi-auth.json`) inside the `botroom_data` volume (`0700`).
- **`proxy`:** `caddy:2-alpine` sidecar sharing the network namespace (`network_mode: service:proxy`) so Botroom stays bound strictly to `127.0.0.1` while publishing `127.0.0.1:4310` (and `80`/`443` in Docker Caddy HTTPS mode).

> [!NOTE]
> The Docker image runs the Botroom coordinator only; it does not run rootless Podman bot computers inside the container. Pair a Mac or Linux machine from `Settings > Computers` after sign-in, or configure E2B in `.env`.

### Scripted Docker installs

Preview generated files with `--write-only` first, then run with `--yes`:

```sh
# Dry-run config generation (writes .env and Caddy files without starting containers)
bash configure.sh --docker --domain botroom.example.com --email you@example.com --write-only

# Local only on http://localhost:4310
bash configure.sh --docker --local --yes

# Custom domain with automatic Caddy HTTPS on ports 80/443
bash configure.sh --docker --domain botroom.example.com --email you@example.com --yes
```

Run `bash configure.sh --docker --help` for all flags (`--caddy-docker`, `--caddy-host`, `--tailscale`, `--port`, `--skip-dns-check`, `--force-env`, `--write-only`, `--lock-setup`).

## First sign-in and connecting devices

1. Open the URL printed in `install-summary.txt`.
2. Create your owner account:
   - **Local mode:** enter your name, email, and a password of at least 12 characters.
   - **Custom-domain mode:** paste the one-time setup code from `install-summary.txt` (or `BOTROOM_SETUP_TOKEN` in `.env`), then set your password. Lock down setup afterward (`bash configure.sh --lock-setup` for Docker; see step 4 below for standalone).
   - **Tailscale mode:** open the URL from a device signed in to your Tailscale account.
3. Open `Settings > Models` to connect ChatGPT, OpenRouter, Ollama, or any OpenAI-compatible provider, then select `+ > New bot` in the sidebar.
4. Connect your other devices:
   - **Desktop browser:** open your Botroom URL in Chrome, Brave, Edge, or Safari and install it as a web app (PWA).
   - **iPhone or Mac:** open `Settings > Account > Connection` in the web app and scan the QR code on iPhone, or enter your server URL directly. The Apple Watch app uses the sign-in on your paired iPhone.
   - **Pair your own computer:** open `Settings > Computers > Add a computer` and run the pairing command on that machine.

## Put Caddy in front of an existing local install

If you already installed Botroom in `--local` mode (or with `node scripts/setup.ts`) and want to move it onto your own domain with host Caddy:

1. Point an `A` (or `AAAA`) DNS record for your domain (for example `botroom.example.com`) to your server's IP address, and open TCP ports `80` and `443`.
2. If you do not have accounts yet, regenerate `.env` for HTTPS mode (otherwise keep your existing `BETTER_AUTH_SECRET` and edit `.env` by hand following [.env.example](../.env.example) and [connection settings](connections.md)):

```sh
node scripts/setup.ts \
  --mode https \
  --public-origin https://botroom.example.com \
  --owner you@example.com \
  --skip-install \
  --skip-build \
  --force-env
sudo systemctl restart botroom
```

3. Install Caddy and add a site block to `/etc/caddy/Caddyfile`:

```caddyfile
botroom.example.com {
	reverse_proxy 127.0.0.1:4310
}
```

Validate and reload Caddy:

```sh
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl enable --now caddy
sudo systemctl reload caddy
```

4. Open `https://botroom.example.com`, create your owner account with `BOTROOM_SETUP_TOKEN` from `.env`, then set `BOTROOM_SETUP_MODE=disabled` and remove `BOTROOM_SETUP_TOKEN` in `.env` (keep `BETTER_AUTH_SECRET` unchanged) and restart:

```sh
sudo systemctl restart botroom
```

For extra origins (`BOTROOM_EXTRA_ORIGINS`), isolated bot-published pages (`BOTROOM_PAGES_HOST`), or webhook origins (`BOTROOM_WEBHOOK_ORIGIN`), see [connection settings](connections.md) and [.env.example](../.env.example).

## Updates and backups

### Docker Compose

Inspect logs:

```sh
docker compose logs -f botroom
```

Update to the latest commit (preserves `botroom_data` and `.env`):

```sh
git pull
docker compose up -d --build
```

Back up your data while Botroom is stopped so SQLite WAL state is flushed:

```sh
docker compose stop botroom
umask 077
docker compose run --rm --no-deps --entrypoint tar botroom \
  -czf - --exclude='coordinator.lock*' -C /data . > botroom-data-backup.tar.gz
docker compose start botroom
```

Store `.env` alongside `botroom-data-backup.tar.gz` and keep both private.

### Standalone Linux service (`systemd`)

Inspect status and logs:

```sh
sudo systemctl status botroom --no-pager
sudo journalctl -u botroom -n 50 --no-pager
```

Update when cloned under your own Linux user:

```sh
git pull
node scripts/setup.ts --reinstall
sudo systemctl restart botroom
```

`scripts/setup.ts` preserves `.env` unless you pass `--force-env`. If you originally installed from `/root` (running out of `/opt/botroom`), run `git pull` in your checkout and re-run `sudo bash install.sh --env-file install.env`; it updates `/opt/botroom` while keeping `data/` and `.env`. The installer does not refresh dependencies that are already there, so refresh them and restart:

```sh
cd /opt/botroom
sudo -u botroom node scripts/setup.ts --reinstall
sudo systemctl restart botroom
```

Back up your data cleanly:

```sh
sudo systemctl stop botroom
```

Copy `.env` and the entire `DATA_DIR` (`./data` by default: `app.sqlite`, `pi.sqlite`, `access.sqlite`, `access-secret`, `knowledge/`, `attachments/`, `pages/`, `subscriptions/`), then start the service again:

```sh
sudo systemctl start botroom
```

Never copy `coordinator.lock` or `coordinator.lock.held` into a restored runtime. See [deployment](deployment.md#back-up-and-restore) for full restore steps.

## Troubleshooting

- **`Docker Compose plugin ('docker compose') is not available` (macOS + Colima):** Confirm `cliPluginsExtraDirs` in `~/.docker/config.json` includes `"/opt/homebrew/lib/docker/cli-plugins"`, then verify with `docker compose version`.
- **`Docker daemon is not running`:** Open OrbStack or Docker Desktop, run `colima start` on macOS, or run `sudo systemctl start docker` on Linux, then re-run `bash configure.sh`.
- **DNS check fails in custom-domain mode:** Confirm your `A` record points to the server's public IP (`dig +short A botroom.example.com`) and ports `80` and `443` are open. If you are staging behind a tunnel or changing DNS later, pass `--skip-dns-check`.
- **Tailscale email mismatch:** In Tailscale Serve mode, `--email` must match your Tailscale login email (`tailscale status --json`). Leave `--email` blank in interactive setup to use the detected Tailscale login automatically.
- **Cannot find the first-time setup code:** Read `install-summary.txt` (or `BOTROOM_SETUP_TOKEN` in `.env`) on the server. Keep it out of chat and logs.
- **Install failed mid-run:** Check `install.log` (standalone) or `docker compose logs --tail 100 botroom proxy` (Docker). Re-running `bash configure.sh` is safe and keeps an existing `.env` unless you pass `--force-env` or answer yes when it asks to overwrite it.
