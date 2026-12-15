#!/usr/bin/env bash
# Updates the bot-computer host worker in one Linux account to a staged release, and brings its egress guard up to
# the release's own (D-604, D-610, D-620, D-623).
#
#   sudo bash update-host-worker.sh <release.tar> <release-name> [account]
#
# <release.tar> is a Botroom tree with node_modules/ws. Keep setup-linux-host.sh and botroom-computers-firewall.service
# beside this script: the guard file and unit are rendered by the functions the host setup uses, so there is one copy.
#
# In order:
#   1. backs up the worker unit, config and link, the guard file and unit, and saves the guard's counters,
#   2. installs the release beside the running one and checks the new code accepts the config,
#   3. installs the guard unit that loads at boot, after running its first step once,
#   4. stops the worker, copies its state, restarts the guard unit (its only steps start the account's user.slice and
#      replace the table in one nft transaction, so its rule names that slice as it is now and there is no gap; the
#      worker checks the unit loaded after the slice started), switches the release and starts only this worker,
#   5. waits for the worker's guard line.
# A worker that does not start is rolled back to its release, unit, config and state. A worker that starts but
# cannot prove its guard stays up and offers nothing (D-568); the script says so, prints the evidence and exits 2.
# It changes nothing else: not the egress setting, not the bot image, not any other worker or nftables table.
set -euo pipefail

TAR=${1:?usage: sudo bash update-host-worker.sh <release.tar> <release-name> [account]}
NAME=${2:?release name}
ACCOUNT=${3:-botcomputers}
[[ $EUID -eq 0 ]] || { echo "Run it with sudo." >&2; exit 1; }
[[ $NAME =~ ^[A-Za-z0-9._-]{1,64}$ ]] || { echo "The release name may hold only letters, digits, dot, dash and underscore." >&2; exit 1; }
[[ -f $TAR ]] || { echo "No release at $TAR." >&2; exit 1; }

HERE=$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")
[[ -f $HERE/setup-linux-host.sh && -f $HERE/botroom-computers-firewall.service ]] ||
  { echo "Put setup-linux-host.sh and botroom-computers-firewall.service beside this script. Nothing changed." >&2; exit 1; }
# shellcheck source=SCRIPTDIR/setup-linux-host.sh
source "$HERE/setup-linux-host.sh"

ACCOUNT_UID=$(id -u "$ACCOUNT")
ACCOUNT_HOME=$(getent passwd "$ACCOUNT" | cut -d: -f6)
as_account() {
  runuser -u "$ACCOUNT" -- env HOME="$ACCOUNT_HOME" XDG_RUNTIME_DIR="/run/user/$ACCOUNT_UID" \
    DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$ACCOUNT_UID/bus" "$@"
}

# The unit names the release, the Node binary and the config; nothing is guessed. LinuxBox's names the release directly.
UNIT_FILE=$(as_account systemctl --user show botroom-worker.service -p FragmentPath --value)
WD=$(sed -n 's/^WorkingDirectory=//p' "$UNIT_FILE" | tail -1)
EXEC=$(sed -n 's/^ExecStart=//p' "$UNIT_FILE" | tail -1)
NODE=$(awk '{print $1}' <<<"$EXEC")
CONFIG=$(grep -o -- '--config [^ ]*' <<<"$EXEC" | awk '{print $2}' || true)
if [[ ! -d $WD || ! -x $NODE || ! -f $CONFIG ]]; then
  echo "The unit is not the expected shape (WorkingDirectory=$WD, node=$NODE, config=$CONFIG). Nothing changed." >&2
  exit 1
fi
STATE=$(as_account "$NODE" -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).stateDir)' "$CONFIG")
[[ $STATE == /* && -d $STATE ]] || { echo "The config names no state directory ($STATE). Nothing changed." >&2; exit 1; }
PREVIOUS=$(readlink -f "$WD")
TARGET="$ACCOUNT_HOME/.local/share/botroom/releases/$NAME/app"
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
B="$ACCOUNT_HOME/.local/share/botroom/backups/pre-$NAME-$STAMP"
NFT=$(command -v nft)
GUARD=/etc/botroom/computers.nft
GUARD_UNIT=/etc/systemd/system/botroom-computers-firewall.service
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

echo "Host account: $ACCOUNT (uid $ACCOUNT_UID), node $(as_account "$NODE" --version)"
echo "Guard unit:   $(systemctl is-active botroom-computers-firewall.service || true)"
echo "Running:      $PREVIOUS"
echo "Installing:   $TARGET"

# 1. Back up (copies; nothing is moved). The counters reset when the guard reloads, so they are kept here first.
mkdir -p "$B"; chmod 700 "$B"
cp -p "$UNIT_FILE" "$B/botroom-worker.service"
cp -p "$CONFIG" "$B/config.json"
[[ -L $WD ]] && readlink "$WD" >"$B/current-link.txt"
[[ -f $GUARD ]] && cp -p "$GUARD" "$B/computers.nft"
[[ -f $GUARD_UNIT ]] && cp -p "$GUARD_UNIT" "$B/botroom-computers-firewall.service"
"$NFT" list table inet botroom_computers >"$B/guard-before.txt" 2>&1 || true
ps -u "$ACCOUNT" -o pid=,cgroup=,args= | grep -E '[p]asta|[c]onmon' >"$B/pasta-before.txt" || true
chown -R "$ACCOUNT:" "$B"
echo "Backed up:    $B"
echo "Guard drops so far (counters on its drop rules):"
grep -E 'counter packets' "$B/guard-before.txt" | sed 's/^[[:space:]]*/  /' || echo "  (no guard table loaded)"

# 2. Install beside the running release and check the new code accepts the config.
if [[ ! -d $TARGET ]]; then
  mkdir -p "$TARGET"; tar -x --no-same-owner -f "$TAR" -C "$TARGET"
  chown -R "$ACCOUNT:" "$ACCOUNT_HOME/.local/share/botroom/releases/$NAME"
fi
(cd "$TARGET" && as_account "$NODE" --input-type=module -e "
  const { loadConfig } = await import('./workers/agent.mjs');
  loadConfig(process.argv[1]); console.log('Config:       accepted by the new release');" "$CONFIG")

# 3. The guard file and unit from this release. Both are checked before either is installed; the unit's new first
# step runs once here, so a unit that would fail at boot is never installed.
render_guard "$ACCOUNT_UID" "$TARGET/workers/host/egress-guard.nft" >"$WORK/computers.nft"
"$NFT" -c -f "$WORK/computers.nft"
render_firewall_unit "$ACCOUNT_UID" "$NFT" "$TARGET/workers/host/botroom-computers-firewall.service" "$ACCOUNT" "$(command -v runuser)" >"$WORK/firewall.service"
PRE=$(sed -n 's/^ExecStartPre=//p' "$WORK/firewall.service")
$PRE
install -d -m 0755 /etc/botroom
GUARD_STATE=$(install_file "$WORK/computers.nft" "$GUARD" root 0644)
UNIT_STATE=$(install_file "$WORK/firewall.service" "$GUARD_UNIT" root 0644)
systemctl daemon-reload
systemctl enable botroom-computers-firewall.service >/dev/null 2>&1
echo "Guard file:   $GUARD_STATE; guard unit: $UNIT_STATE, loads at boot"

rollback() {
  echo "The worker did not start on $NAME. Rolling back to $PREVIOUS." >&2
  as_account systemctl --user stop botroom-worker.service || true
  cp -p "$B/botroom-worker.service" "$UNIT_FILE"
  [[ -f $B/current-link.txt ]] && as_account ln -sfn "$(cat "$B/current-link.txt")" "$WD"
  cp -p "$B/config.json" "$CONFIG"
  mv "$STATE" "$STATE.failed-$STAMP"
  cp -a "$B/state" "$STATE"
  as_account systemctl --user daemon-reload
  as_account systemctl --user start botroom-worker.service
  echo "Rolled back: release $PREVIOUS, unit, config and state from $B. The failed state is $STATE.failed-$STAMP." >&2
  echo "The guard file and unit stay the new ones: they hold the same rule. Worker now: $(as_account systemctl --user is-active botroom-worker.service || true)." >&2
  echo "Read why with: sudo journalctl _UID=$ACCOUNT_UID --since @$START" >&2
}

# 4. Stop, copy the state while stopped, reload the guard, switch, start. Bot computers run in scopes of their own and
# keep running (D-620), so the reload is the unit's restart: after the daemon-reload above the unit has no ExecStop,
# so the restart only replaces the table in one transaction, and the unit's start time is what the worker checks
# against the account's user.slice before every launch (D-623).
START=$(date +%s)
as_account systemctl --user stop botroom-worker.service
cp -a "$STATE" "$B/state"
systemctl restart botroom-computers-firewall.service
grep -q "user-$ACCOUNT_UID.slice" <<<"$("$NFT" list table inet botroom_computers)" || { echo "The guard table is not loaded for uid $ACCOUNT_UID." >&2; rollback; exit 1; }
if [[ -L $WD ]]; then
  as_account ln -sfn "$TARGET" "$WD"
else
  sed -i "s|^WorkingDirectory=.*|WorkingDirectory=$TARGET|" "$UNIT_FILE"
fi
as_account systemctl --user daemon-reload
as_account systemctl --user start botroom-worker.service
echo "Restarted. Waiting for the guard line..."

# 5. The worker proves its guard with a probe container a few seconds after it starts.
# Not $LINES: in a terminal bash resets it to the window height after each external command (checkwinsize).
GUARD_LOG=""
for _ in $(seq 1 45); do
  sleep 2
  GUARD_LOG=$(journalctl _UID="$ACCOUNT_UID" --since "@$START" -o cat 2>/dev/null | grep -E 'guard proven|not contained|no network|Worker stopped' || true)
  [[ -n $GUARD_LOG ]] && break
done
echo "${GUARD_LOG:-No guard line yet. Read it with: sudo journalctl _UID=$ACCOUNT_UID --since @$START}"
if [[ $(as_account systemctl --user show botroom-worker.service -p ActiveState --value) != active ]] || grep -q 'Worker stopped' <<<"$GUARD_LOG"; then
  rollback
  exit 1
fi

cat <<EOF

Rollback:
  sudo runuser -u $ACCOUNT -- env XDG_RUNTIME_DIR=/run/user/$ACCOUNT_UID systemctl --user stop botroom-worker.service
  sudo cp -p $B/botroom-worker.service $UNIT_FILE && sudo cp -p $B/config.json $CONFIG
  $( [[ -f $B/current-link.txt ]] && echo "sudo runuser -u $ACCOUNT -- ln -sfn $(cat "$B/current-link.txt") $WD" )
  sudo rm -rf $STATE && sudo cp -a $B/state $STATE
  sudo runuser -u $ACCOUNT -- env XDG_RUNTIME_DIR=/run/user/$ACCOUNT_UID systemctl --user daemon-reload
  sudo runuser -u $ACCOUNT -- env XDG_RUNTIME_DIR=/run/user/$ACCOUNT_UID systemctl --user start botroom-worker.service
EOF

if ! grep -q 'guard proven' <<<"$GUARD_LOG"; then
  echo
  echo "The worker runs but does not offer computer:host: its guard is not proven. Evidence:" >&2
  ps -u "$ACCOUNT" -o pid=,cgroup=,args= | grep -E '[p]asta|[c]onmon' >&2 || echo "  no pasta or conmon running now" >&2
  "$NFT" list table inet botroom_computers | grep -E 'cgroupv2|counter packets' >&2 || true
  exit 2
fi
