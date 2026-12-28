# <img src="web/public/icons/icon-192.png" width="40" height="40" align="absmiddle" alt=""> Botroom

**Grok Bot, on your own terms.**

Bring your own infrastructure and your own models. Give each bot a job, a memory and a computer.

Ask one bot to flag clashes in your calendar. Have another compare train fares for your next holiday. Leave a third to work on a bug while you sleep.

Botroom started as a self-hosted clone of Grok Bot. Then we started adding the things we wanted for ourselves.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/botroom-dark.webp">
  <img src="docs/screenshots/botroom-light.webp" alt="Botroom on the web. Pip and Scout are pinned in the sidebar. In the room, Pip is waiting for approval." width="100%">
</picture>

<a href="https://botroom.planetaryescape.xyz/#video">
  <img src="docs/screenshots/launch-film.webp" alt="Watch the two-minute Botroom video. A computer under a desk shows the bots’ room on its front." width="100%">
</a>

[Watch the two-minute video](https://botroom.planetaryescape.xyz/#video). We built its greenhouse for the video. It’s an example of what you can add. To make your own, [add a room to Home](docs/rooms.md).

## What you control in Botroom

[Grok Bot](https://grok.com/product/bot) gives each person a cloud computer for their bots. In Botroom, you can [host a desktop for a bot](docs/computers.md) or [pair a Mac or Linux machine](docs/workers.md) to use the tools you already have.

Choose a model for each bot. Your calendar bot can use a local model through Ollama while your research bot uses your ChatGPT subscription or OpenRouter key.

Each bot keeps one conversation and a memory you can edit. If you [connect Home Assistant](docs/home-assistant.md), you can ask which lights you left on.

## Set up Botroom

Run Botroom on an always-on host so your bots stay online, run scheduled checks, and stay reachable from your phone and browser. Use a Linux VPS, a local Linux VM (such as UTM, Lima, OrbStack, or Proxmox), an always-on Linux machine at home, or Docker.

Install and configure Botroom with one command:

```sh
curl -fsSL https://raw.githubusercontent.com/bhekanik/botroom/main/bootstrap.sh | bash
```

[bootstrap.sh](bootstrap.sh) installs Git if needed, clones Botroom into `~/botroom` (override with `BOTROOM_DIR`), and runs [configure.sh](configure.sh). Prefer to clone manually first?

```sh
git clone https://github.com/bhekanik/botroom.git
cd botroom
bash configure.sh
```

[configure.sh](configure.sh) walks you through setup up front, lets you review your settings, and runs the rest automatically:

- **How to run it:** choose a **standalone Linux service (`systemd`)** on Ubuntu, Debian, Fedora, RHEL, or Arch Linux (installs Node.js 24 and elevates with `sudo` automatically), **Docker Compose** (builds [Dockerfile](Dockerfile) and starts [compose.yaml](compose.yaml) with no host Node.js or `sudo` needed), or a **local foreground run** for quick testing.
- **How to open it:** choose **private HTTPS with Tailscale** (recommended, no domain needed), **your own domain with automatic HTTPS via Caddy**, an existing host reverse proxy, or **local only** (`http://localhost:4310`).
- **Built-in bot computers (optional, Linux service):** include rootless Podman and isolated bot desktops on the same server, or leave it off and pair a computer later.

When installation finishes, open the URL in `install-summary.txt`. Keep `install.env` and `install-summary.txt` private: the summary contains your first-time setup code in custom-domain mode. In Docker custom-domain mode, lock down first-account setup afterward with `bash configure.sh --lock-setup`.

Follow the [self-hosting guide](docs/self-hosting.md) for host sizing, unattended flags, DNS setup, updates, and backups. See [connection settings](docs/connections.md) and the [environment example](.env.example) for all configuration options.

## Create your first bot

Botroom needs a model before you can create a bot. If you already have a model, skip the first step.

1. In `Settings > Models`, select `Sign in with ChatGPT`. Select `Continue on OpenAI` to finish signing in.
2. In the sidebar, select `+` and then `New bot`.
3. Enter a name and select `Create`. Botroom opens the chat for that bot.

If OpenAI cannot redirect you to Botroom, paste the final callback URL into `Settings > Models`. Keep it out of chat.

To change one bot’s model, open its panel and select `Details > Default model`. For other providers, see [model connections and spending limits](docs/safety.md).

## Botroom on iPhone, Mac and Apple Watch

Get Botroom for [Mac](https://apps.apple.com/app/id6834351064?platform=mac) or [iPhone and Apple Watch](https://apps.apple.com/app/id6834351064) from the App Store. Each app needs version 26 or later of its operating system.

On your Mac or iPhone, enter your Botroom server address and sign in. You can also [build the apps from source](apple/README.md#build-and-run).

Scout lets you know your train to Edinburgh now leaves 40 minutes earlier. Pip drafts a note to Jo and waits for you to tap `Send`.

<p align="center">
  <img src="docs/screenshots/iphone-train.webp" width="31%" alt="Scout reports that the train leaves 40 minutes earlier and suggests when to leave home.">
  <img src="docs/screenshots/iphone-approval.webp" width="31%" alt="Pip shows the email to Jo with options to send, edit or decline.">
  <img src="docs/screenshots/iphone-edinburgh.webp" width="31%" alt="An illustrated Saturday in Edinburgh, from breakfast in Stockbridge to dinner near the theatre.">
</p>

On Mac, Penny shows how much of your £500 budget went on the train, hotel and dinner. On Apple Watch, open Penny’s chat and tap `Talk` to ask what’s left.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/mac-watch-dark.webp">
  <img src="docs/screenshots/mac-watch-light.webp" alt="Penny shows £414 of a £500 trip budget on Mac. On Apple Watch, Penny says there’s £86 left after dinner." width="100%">
</picture>

## Use Botroom from the terminal

A standalone or source install includes the [Botroom CLI](docs/cli.md) and does not pair your computer. To read examples offline, run the guide.

```sh
~/.local/bin/botroom guide
```

If you installed with Docker, or want the CLI on another computer, open `Settings > Computers > Terminal` in the web app. Run the command shown there.

## Try it locally or develop

To test Botroom in a foreground terminal or work on the code, run it directly on your machine. This run stops when you press Ctrl+C or close the terminal; use [Set up Botroom](#set-up-botroom) for an always-on deployment.

You need Git and Node.js 24 or newer with npm.

```sh
git clone https://github.com/bhekanik/botroom.git
cd botroom
node scripts/setup.ts
npm start
```

Open [localhost:4310](http://localhost:4310). On a fresh install, Botroom shows “Make yourself at home”. Enter your name, email and a password of at least 12 characters. Select `Create account` to become the workspace owner.

Setup installs dependencies in the root and `web/`, then builds the web app. It creates `.env` only if the file is missing. On later starts, run `npm start` from the repository root.

Running setup directly avoids [an npm error that can block nested installs](https://github.com/npm/cli/issues/9912) (`EALLOWSCRIPTS`).

### Work on the web app

Leave `npm start` running. In a second terminal, run this command from the repository root.

```sh
npm --prefix web run dev
```

Open [localhost:5310](http://localhost:5310) to see your edits. Vite forwards API requests to port 4310. Port 4310 still shows the last build from `web/dist`. Press Ctrl+C in each terminal to stop both servers.

### Check it

With Bash 5 or newer on your `PATH`, run the setup and installer tests from the repository root.

```sh
node --test test/scripts/setup.test.ts test/scripts/install-script.test.ts
```

Check that the test summary shows `fail 0`.

For concurrent [Playwright runs](web/e2e/README.md), give each run a free block of 100 ports. Set `E2E_PORT_BASE` to the first port in each block.

See the [server scripts](package.json) and [web scripts](web/package.json) for the available checks.

## Documentation

- [Set up Botroom on a VPS, Linux VM, or Docker Compose](docs/self-hosting.md) with Tailscale or Caddy HTTPS, updates, and backups.
- [Configure connection profiles and extra origins](docs/connections.md) or [operate the private deployment](docs/deployment.md).
- [Send a message over HTTP](docs/api/conversation-with-curl.md).
- [Check two-way audio and set up iPhone calls](docs/live-calls.md) for scheduled briefings or urgent requests. To have a bot dial someone else, [connect a phone provider](docs/outbound-phone.md).
- [Message your bots on WhatsApp](docs/whatsapp.md) with a second number.
- [Pair a computer](docs/workers.md). Its tools run with the permissions of the paired account.
- [Set up a bot computer](docs/computers.md).
- [Add a room to Home](docs/rooms.md) with your own day and night images.
- [Inspect and manage repeatable code-mode routine scripts](docs/code-mode.md).
- [Find a server module](docs/blueprint/01-architecture.md) or [read the design decisions](docs/blueprint/31-decision-log.md).
- [Contribute](CONTRIBUTING.md), review the [security policy](SECURITY.md), or read the [MIT license](LICENSE).
