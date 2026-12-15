#!/usr/bin/env bash
# Installs the sweep on this Mac as a LaunchAgent that runs every 15 minutes.
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
LABEL=${BOTROOM_DEV_SWEEP_LABEL:-org.botroom.dev-sweep}
DIR=$HOME/.local/share/botroom-dev-sweep
PLIST=$HOME/Library/LaunchAgents/$LABEL.plist
NODE=${1:-${BOTROOM_NODE:-$(command -v node 2>/dev/null || echo "$HOME/.local/share/botroom-journeys/node/bin/node")}}
[[ -x $NODE ]] || { echo "No Node at $NODE. Pass its path as the first argument." >&2; exit 1; }
mkdir -p "$DIR" "$HOME/.local/state/botroom-dev-sweep"
cp "$HERE/sweep.ts" "$DIR/sweep.ts"
cat >"$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$NODE</string><string>$DIR/sweep.ts</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>/usr/sbin:/usr/bin:/bin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>StartInterval</key><integer>900</integer>
  <key>Nice</key><integer>10</integer>
  <key>LowPriorityIO</key><true/>
  <key>StandardErrorPath</key><string>$HOME/.local/state/botroom-dev-sweep/launchd.log</string>
  <key>StandardOutPath</key><string>$HOME/.local/state/botroom-dev-sweep/launchd.log</string>
</dict></plist>
PLIST
plutil -lint "$PLIST" >/dev/null
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Installed $LABEL. It logs each stop to ~/.local/state/botroom-dev-sweep/sweep.log."
