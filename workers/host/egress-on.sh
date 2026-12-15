#!/usr/bin/env bash
# Switches the per-bot egress proxy on at one Linux bot-computer host (Rung 11; D-568, D-569, D-579, D-603).
#
#   sudo bash egress-on.sh <release.tar> <release-name> [account]
#
# <release.tar> is a Botroom tree with node_modules/ws (the worker needs nothing else from npm). Keep
# setup-linux-host.sh and botroom-computers-firewall.service beside this script: the guard unit comes from them.
# The script backs up the worker config, installs the guard unit that loads at boot (the old unit asks nft for a
# cgroup that does not exist yet at boot, so the guard did not load; D-604), installs the release beside the running
# one, pulls the pinned base the worker builds its proxy from, rebuilds the bot computer image from the release
# (a few minutes), checks that the new code loads the config, switches computerHost.egress on, restarts only that
# account's worker and prints the worker's guard assertion. A worker that does not start is rolled back by the
# script: config, release and state as they were, restarted. The rollback is printed at the end. It changes
# nothing else: not the guard's rules, not any other worker.
set -euo pipefail

TAR=${1:?usage: sudo bash egress-on.sh <release.tar> <release-name> [account]}
NAME=${2:?release name}
ACCOUNT=${3:-botcomputers}
[[ $EUID -eq 0 ]] || { echo "Run it with sudo." >&2; exit 1; }
[[ $NAME =~ ^[A-Za-z0-9._-]{1,64}$ ]] || { echo "The release name may hold only letters, digits, dot, dash and underscore." >&2; exit 1; }
[[ -f $TAR ]] || { echo "No release at $TAR." >&2; exit 1; }

HERE=$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")
[[ -f $HERE/setup-linux-host.sh && -f $HERE/botroom-computers-firewall.service ]] ||
  { echo "Put setup-linux-host.sh and botroom-computers-firewall.service beside this script. Nothing changed." >&2; exit 1; }
# The account cannot enter the caller's folder (often a home folder), and rootless podman exits when it cannot return
# to the folder it started in, so every step runs from /.
[[ $TAR == /* ]] || TAR=$PWD/$TAR
cd /
# The guard unit is rendered by the functions the host setup uses, so there is one copy of it. Sourcing runs none of
# that script's steps.
# shellcheck source=SCRIPTDIR/setup-linux-host.sh
source "$HERE/setup-linux-host.sh"

ACCOUNT_UID=$(id -u "$ACCOUNT")
ACCOUNT_HOME=$(getent passwd "$ACCOUNT" | cut -d: -f6)
as_account() {
  runuser -u "$ACCOUNT" -- env HOME="$ACCOUNT_HOME" XDG_RUNTIME_DIR="/run/user/$ACCOUNT_UID" \
    DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$ACCOUNT_UID/bus" "$@"
}

# The unit names the release link, the Node binary and the config; nothing is guessed.
UNIT=$(as_account systemctl --user cat botroom-worker.service)
LINK=$(sed -n 's/^WorkingDirectory=//p' <<<"$UNIT" | tail -1)
EXEC=$(sed -n 's/^ExecStart=//p' <<<"$UNIT" | tail -1)
NODE=$(awk '{print $1}' <<<"$EXEC")
CONFIG=$(grep -o -- '--config [^ ]*' <<<"$EXEC" | awk '{print $2}' || true)
if [[ ! -L $LINK || ! -x $NODE || ! -f $CONFIG ]]; then
  echo "The unit is not the expected shape (WorkingDirectory=$LINK, node=$NODE, config=$CONFIG). Nothing changed." >&2
  exit 1
fi
PREVIOUS=$(readlink "$LINK")
TARGET="$ACCOUNT_HOME/.local/share/botroom/releases/$NAME/app"
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
STATE=$(as_account "$NODE" -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).stateDir)' "$CONFIG")
[[ $STATE == /* && -d $STATE ]] || { echo "The config names no state directory ($STATE). Nothing changed." >&2; exit 1; }
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

echo "Host account: $ACCOUNT (uid $ACCOUNT_UID)"
echo "Guard unit:   $(systemctl is-active botroom-computers-firewall.service || true)"
echo "Running:      $PREVIOUS"
echo "Installing:   $TARGET"

# 1. Back up the config and record the running release.
cp -p "$CONFIG" "$CONFIG.bak-$STAMP"
echo "Backed up:    $CONFIG.bak-$STAMP"

# 2. The guard unit that loads at boot. Its new first step runs once here, so a unit that would fail at boot is
# never installed. It is restarted so its start is newer than the account's user.slice, which the worker checks
# before every launch (D-623). After the daemon-reload the unit has no ExecStop, so the restart only replaces the
# table in one transaction: no gap in the guard.
render_firewall_unit "$ACCOUNT_UID" "$(command -v nft)" "$HERE/botroom-computers-firewall.service" "$ACCOUNT" "$(command -v runuser)" >"$WORK/firewall.service"
PRE=$(sed -n 's/^ExecStartPre=//p' "$WORK/firewall.service")
$PRE
UNIT_STATE=$(install_file "$WORK/firewall.service" /etc/systemd/system/botroom-computers-firewall.service root 0644)
systemctl daemon-reload
systemctl enable botroom-computers-firewall.service >/dev/null 2>&1
systemctl restart botroom-computers-firewall.service
echo "Guard unit:   $UNIT_STATE, restarted, loads at boot$( [[ $UNIT_STATE == changed ]] && echo "; old unit kept as botroom-computers-firewall.service.bak-$STAMP")"

# 3. Install the release beside the running one. An existing directory of that name is reused as is.
if [[ ! -d $TARGET ]]; then
  mkdir -p "$TARGET"
  tar -x -f "$TAR" -C "$TARGET"
  chown -R "$ACCOUNT:" "$ACCOUNT_HOME/.local/share/botroom/releases/$NAME"
fi

# 4. The images, named by the new code from this host's config with egress on.
read -r IMAGE BASE < <(cd "$TARGET" && as_account "$NODE" --input-type=module -e "
  const { readFileSync } = await import('node:fs');
  const { validateComputerHost } = await import('./workers/computer-host.mjs');
  const config = JSON.parse(readFileSync(process.argv[1], 'utf8'));
  const host = validateComputerHost({ ...config.computerHost, egress: { ...(config.computerHost?.egress ?? {}), enabled: true } });
  console.log(host.image, host.egress.image);" "$CONFIG")
# The worker builds its proxy image from this pinned base and never pulls, so the base must be here.
as_account podman image exists "$BASE" || as_account podman pull -q "$BASE" >/dev/null
echo "Proxy base:   $BASE"
# An image from before the browser door starts Chromium without it, and the proxy refuses every page (D-579).
echo "Rebuilding the bot computer image $IMAGE from the release (a few minutes)..."
# The image needs this host's browse extension key as a build secret (D-851); the script makes the key once and passes it.
(cd "$TARGET" && as_account bash workers/host/build-computer-image.sh "$IMAGE" >/dev/null)
echo "Bot image:    rebuilt"

# 5. Switch egress on, then check the new code accepts the config before anything restarts.
as_account "$NODE" -e '
  const fs = require("node:fs"); const path = process.argv[1];
  const config = JSON.parse(fs.readFileSync(path, "utf8"));
  config.computerHost = { ...config.computerHost, egress: { ...(config.computerHost?.egress ?? {}), enabled: true } };
  fs.writeFileSync(path + ".tmp", JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(path + ".tmp", path);' "$CONFIG"
if ! (cd "$TARGET" && as_account "$NODE" --input-type=module -e "
  const { loadConfig } = await import('./workers/agent.mjs');
  const config = loadConfig(process.argv[1]);
  if (!config.computerHost?.egress?.enabled) throw new Error('egress is not on');
  console.log('Config:       valid, egress on');" "$CONFIG"); then
  cp -p "$CONFIG.bak-$STAMP" "$CONFIG"
  echo "The new release refused the config, so it was restored. Nothing restarted." >&2
  exit 1
fi

# 6. Stop, copy the state while stopped, point the link at the new release, start only this worker.
rollback() {
  echo "The worker did not start on $NAME. Rolling back to $PREVIOUS." >&2
  as_account systemctl --user stop botroom-worker.service || true
  as_account ln -sfn "$PREVIOUS" "$LINK"
  cp -p "$CONFIG.bak-$STAMP" "$CONFIG"
  mv "$STATE" "$STATE.failed-$STAMP"
  cp -a "$STATE.bak-$STAMP" "$STATE"
  as_account systemctl --user start botroom-worker.service
  echo "Rolled back: link $PREVIOUS, config $CONFIG.bak-$STAMP, state $STATE.bak-$STAMP. The failed state is $STATE.failed-$STAMP." >&2
  echo "The guard unit stays the new one: it is a fix of its own. Worker now: $(as_account systemctl --user is-active botroom-worker.service || true)." >&2
  echo "Read why with: sudo journalctl _UID=$ACCOUNT_UID --since @$START" >&2
}
START=$(date +%s)
as_account systemctl --user stop botroom-worker.service
cp -a "$STATE" "$STATE.bak-$STAMP"
as_account ln -sfn "$TARGET" "$LINK"
as_account systemctl --user start botroom-worker.service
echo "Restarted. Waiting for the guard assertion..."
# Not $LINES: in a terminal bash resets it to the window height after each external command (checkwinsize).
GUARD_LOG=""
for _ in $(seq 1 30); do
  sleep 2
  GUARD_LOG=$(journalctl _UID="$ACCOUNT_UID" --since "@$START" -o cat 2>/dev/null | grep -E 'guard proven|not contained|no network|Worker stopped' || true)
  [[ -n $GUARD_LOG ]] && break
done
echo "${GUARD_LOG:-No guard line yet. Read it with: journalctl _UID=$ACCOUNT_UID --since @$START}"
if [[ $(as_account systemctl --user show botroom-worker.service -p ActiveState --value) != active ]] || grep -q 'Worker stopped' <<<"$GUARD_LOG"; then
  rollback
  exit 1
fi

cat <<EOF

Rollback (four commands):
  sudo runuser -u $ACCOUNT -- env XDG_RUNTIME_DIR=/run/user/$ACCOUNT_UID systemctl --user stop botroom-worker.service
  sudo runuser -u $ACCOUNT -- ln -sfn $PREVIOUS $LINK
  sudo cp -p $CONFIG.bak-$STAMP $CONFIG && sudo rm -rf $STATE && sudo cp -a $STATE.bak-$STAMP $STATE
  sudo runuser -u $ACCOUNT -- env XDG_RUNTIME_DIR=/run/user/$ACCOUNT_UID systemctl --user start botroom-worker.service
EOF
