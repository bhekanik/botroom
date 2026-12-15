#!/bin/bash
# Installs or updates the journeys runner on a dedicated Linux or macOS runner host. Idempotent.
# Runs as the user who owns the runs, with no root. On Linux it uses user systemd units, so
# `loginctl enable-linger` must be on; on a Mac a LaunchAgent in the user's session.
#
#   [BOTROOM_REPO='git@github.com:org/botroom.git'] [JOURNEYS_WORKERS=n] install.sh <ops/journeys dir> '<release pipeline public key>' <pipeline host address>
#
# The key is authorized for one forced command (gate.mjs), from that address only. JOURNEYS_WORKERS
# sets Playwright's worker count on this machine (config.json); unset keeps the project's default.
set -euo pipefail
SRC=${1:?ops/journeys directory}
PIPELINE_KEY=${2:?the release pipeline public key (journeys_key.pub on the VPS)}
FROM=${3:?the address the pipeline connects from}
HOME_DIR=${HOME:?}
DEST=$HOME_DIR/.local/share/botroom-journeys
NODE_VERSION=${BOTROOM_NODE_VERSION:-v24.22.2}
# GitHub's published ed25519 host key fingerprint (docs.github.com, "GitHub's SSH key fingerprints").
GITHUB_ED25519=SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU
LABEL=${BOTROOM_JOURNEYS_LABEL:-org.botroom.journeys}

case "$(uname -s)" in
  Linux) OS=linux; NODE_DIST=linux-x64; ARCHIVE=tar.xz; SHA256="sha256sum -c -"
    [ "$(loginctl show-user "$USER" -p Linger --value)" = yes ] || { echo "turn on lingering first: sudo loginctl enable-linger $USER"; exit 2; } ;;
  Darwin) OS=mac; ARCHIVE=tar.gz; SHA256="shasum -a 256 -c -"
    case "$(uname -m)" in arm64) NODE_DIST=darwin-arm64 ;; x86_64) NODE_DIST=darwin-x64 ;; *) echo "unsupported Mac: $(uname -m)"; exit 2 ;; esac ;;
  *) echo "unsupported system: $(uname -s)"; exit 2 ;;
esac
install -d -m 700 "$DEST" "$HOME_DIR/.local/state/botroom-journeys"
# Every module file, so the TypeScript modules behind the entries are installed with them (D-844).
for file in "$SRC"/*.mjs "$SRC"/*.ts; do [ -e "$file" ] && install -m 600 "$file" "$DEST/$(basename "$file")"; done

if [ ! -x "$DEST/node/bin/node" ] || [ "$("$DEST/node/bin/node" -v)" != "$NODE_VERSION" ]; then
  tmp=$(mktemp -d)
  curl -fsSL "https://nodejs.org/dist/$NODE_VERSION/node-$NODE_VERSION-$NODE_DIST.$ARCHIVE" -o "$tmp/node.$ARCHIVE"
  curl -fsSL "https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt" -o "$tmp/SHASUMS256.txt"
  (cd "$tmp" && grep " node-$NODE_VERSION-$NODE_DIST.$ARCHIVE\$" SHASUMS256.txt | sed "s/node-.*/node.$ARCHIVE/" | $SHA256)
  rm -rf "$DEST/node" && mkdir "$DEST/node" && tar -xf "$tmp/node.$ARCHIVE" -C "$DEST/node" --strip-components=1
  rm -rf "$tmp"
fi

if [ -n "${JOURNEYS_WORKERS:-}" ]; then
  case "$JOURNEYS_WORKERS" in ''|*[!0-9]*) echo "JOURNEYS_WORKERS must be a number"; exit 2 ;; esac
  "$DEST/node/bin/node" -e 'const fs=require("fs");const p=process.argv[1];let c={};try{c=JSON.parse(fs.readFileSync(p,"utf8"))}catch{}c.workers=Number(process.argv[2]);fs.writeFileSync(p,JSON.stringify(c,null,2)+"\n")' "$DEST/config.json" "$JOURNEYS_WORKERS"
  chmod 600 "$DEST/config.json"
fi
if [ -n "${BOTROOM_REPO:-}" ]; then
  "$DEST/node/bin/node" -e 'const fs=require("fs");const p=process.argv[1];let c={};try{c=JSON.parse(fs.readFileSync(p,"utf8"))}catch{}c.repo=process.argv[2];fs.writeFileSync(p,JSON.stringify(c,null,2)+"\n")' "$DEST/config.json" "$BOTROOM_REPO"
  chmod 600 "$DEST/config.json"
fi

if [ ! -f "$DEST/deploy_key" ]; then
  ssh-keygen -q -t ed25519 -N '' -C "botroom-journeys@$(hostname) read-only" -f "$DEST/deploy_key"
fi
if [ ! -f "$DEST/known_hosts" ]; then
  ssh-keyscan -t ed25519 github.com 2>/dev/null > "$DEST/known_hosts.new"
  [ "$(ssh-keygen -lf "$DEST/known_hosts.new" | awk '{print $2}')" = "$GITHUB_ED25519" ] || { echo "github.com host key does not match the published fingerprint"; rm -f "$DEST/known_hosts.new"; exit 3; }
  mv "$DEST/known_hosts.new" "$DEST/known_hosts"
fi

# The pipeline's key may only run the gate, from the pipeline's address, with no shell, pty or forwarding.
mkdir -p "$HOME_DIR/.ssh" && touch "$HOME_DIR/.ssh/authorized_keys" && chmod 600 "$HOME_DIR/.ssh/authorized_keys"
key_body=$(echo "$PIPELINE_KEY" | awk '{print $2}')
[ -n "$key_body" ] || { echo "the pipeline key is not an ssh public key"; exit 2; }
grep -v -F "$key_body" "$HOME_DIR/.ssh/authorized_keys" > "$HOME_DIR/.ssh/authorized_keys.new" || true
echo "restrict,from=\"$FROM\",command=\"$DEST/node/bin/node $DEST/gate.mjs\" $PIPELINE_KEY" >> "$HOME_DIR/.ssh/authorized_keys.new"
chmod 600 "$HOME_DIR/.ssh/authorized_keys.new" && mv "$HOME_DIR/.ssh/authorized_keys.new" "$HOME_DIR/.ssh/authorized_keys"

if [ "$OS" = linux ]; then
  install -d -m 700 "$HOME_DIR/.config/systemd/user"
  install -m 644 "$SRC/systemd/botroom-journeys.service" "$SRC/systemd/botroom-journeys.path" "$HOME_DIR/.config/systemd/user/"
  systemctl --user daemon-reload
  systemctl --user enable --now botroom-journeys.path
else
  # launchd starts the runner while the queue directory holds anything, as the systemd path unit does.
  # It runs in the user's session, at a lower priority than what the person is doing.
  STATE_DIR="$HOME_DIR/.local/state/botroom-journeys"
  install -d -m 700 "$STATE_DIR/queue" "$HOME_DIR/Library/LaunchAgents"
  PLIST="$HOME_DIR/Library/LaunchAgents/$LABEL.plist"
  cat > "$PLIST.new" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$DEST/node/bin/node</string><string>$DEST/runner.mjs</string></array>
  <key>QueueDirectories</key><array><string>$STATE_DIR/queue</string></array>
  <key>Nice</key><integer>10</integer>
  <key>LowPriorityIO</key><true/>
  <key>StandardOutPath</key><string>$STATE_DIR/launchd.log</string>
  <key>StandardErrorPath</key><string>$STATE_DIR/launchd.log</string>
</dict>
</plist>
PLIST
  plutil -lint "$PLIST.new" >/dev/null && mv "$PLIST.new" "$PLIST"
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$PLIST"
fi
echo "Deploy key (add to GitHub as read-only): $(cat "$DEST/deploy_key.pub")"
