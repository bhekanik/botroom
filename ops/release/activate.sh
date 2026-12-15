#!/bin/bash
# Stop, back up, switch, start (ops/release/README.md). Runs as root while botroom-release holds
# /var/lock/botroom-release. Adapted from the 10-11 November releases' activate scripts.
#
#   activate.sh <release id> <expected live dir> <lock holder>
#
# Refuses unless the lock is ours, the live release is still the one the candidate was rehearsed
# against, and no run, job or dream is active. Prints BACKUP=<dir> and PREVIOUS=<dir> on success.
set -euo pipefail
ID=${1:?release id}; EXPECTED_LIVE=${2:?expected live dir}; HOLDER=${3:?lock holder}
NODE=${BOTROOM_NODE:-$(command -v node 2>/dev/null || ls -1 /opt/botroom/node-v24*/bin/node 2>/dev/null | tail -n 1 || echo /usr/local/bin/node)}
RELEASES=${BOTROOM_RELEASES:-/opt/botroom/releases}
CURRENT=${BOTROOM_CURRENT:-/opt/botroom/current}
LIVE=${BOTROOM_LIVE_DATA:-/var/lib/botroom/app}
BACKUPS=${BOTROOM_BACKUPS:-/var/lib/botroom/backups}
OWNER_AUTH=${BOTROOM_OWNER_AUTH:-/var/lib/botroom/auth/chatgpt.json}
ENV_FILE=${BOTROOM_ENV_FILE:-/etc/botroom/botroom.env}
LOCK=${BOTROOM_RELEASE_LOCK:-/var/lock/botroom-release}
HERE=$(dirname "$(readlink -f "$0")")
REL=$RELEASES/$ID

[ "$(head -1 "$LOCK/info" 2>/dev/null)" = "holder=$HOLDER" ] || { echo "lock not ours"; exit 2; }
[ "$(readlink -f "$CURRENT")" = "$EXPECTED_LIVE" ] || { echo "live release changed since the rehearsal"; exit 3; }
[ -f "$REL/app/server.mjs" ] || { echo "no staged release $ID"; exit 3; }
ACTIVE=$("$NODE" "$HERE/idle-gate.mjs" "$LIVE/app.sqlite" 2>/dev/null || echo unknown)
[ "$ACTIVE" = 0 ] || { echo "not idle (active=$ACTIVE)"; exit 5; }

TS=$(date -u +%Y%m%dT%H%M%SZ)
B=$BACKUPS/pre-$ID-$TS
systemctl stop botroom
SWITCHED=0
trap 'rc=$?; if [ "$rc" -ne 0 ] && [ "$SWITCHED" -eq 0 ]; then systemctl start botroom; fi' EXIT
mkdir -m 700 "$B"
for n in app pi access; do "$NODE" "$HERE/snapshot.mjs" "$LIVE/$n.sqlite" "$B/$n.sqlite"; done
tar -C "$LIVE" -czf "$B/knowledge.tar.gz" knowledge
tar -C "$LIVE" -czf "$B/attachments.tar.gz" attachments
[ ! -d "$LIVE/computer" ] || tar -C "$LIVE" -czf "$B/computer.tar.gz" computer
# Pages bots published (pages.ts): the files behind the page rows in app.sqlite. Created at the first publish, so absent until then.
[ ! -d "$LIVE/pages" ] || tar -C "$LIVE" -czf "$B/pages.tar.gz" pages
[ ! -d "$LIVE/subscriptions" ] || tar -C "$LIVE" -czf "$B/subscriptions.tar.gz" subscriptions
[ ! -f "$OWNER_AUTH" ] || cp -a "$OWNER_AUTH" "$B/owner-chatgpt-auth.json"
cp -a "$ENV_FILE" "$B/botroom.env"
echo "botroom-release" > "$B/made-by"
chmod 600 "$B"/*; chown -R root:root "$B"
( cd "$B" && sha256sum -- * > hashes.txt ) && chmod 600 "$B/hashes.txt"

[ "$(readlink -f "$CURRENT")" = "$EXPECTED_LIVE" ] || { echo "live changed during backup; refusing switch"; exit 3; }
[ "$(head -1 "$LOCK/info")" = "holder=$HOLDER" ] || { echo "lock changed during backup; refusing switch"; exit 2; }
ln -sfn "$REL/app" "$CURRENT"
SWITCHED=1
START=$(date -u +%s)
systemctl start botroom
for _ in $(seq 1 90); do
  if [ "$(systemctl is-active botroom)" = active ] && journalctl -u botroom --since "@$START" --no-pager -o cat | grep -q 'Botroom →'; then
    echo "BACKUP=$B"; echo "PREVIOUS=$EXPECTED_LIVE"; echo "STARTED=$START"; exit 0
  fi
  sleep 1
done
echo "BACKUP=$B"; echo "PREVIOUS=$EXPECTED_LIVE"; echo "STARTED=$START"
echo "not ready after 90 s"
exit 4
