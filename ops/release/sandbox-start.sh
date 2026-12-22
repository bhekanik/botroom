#!/bin/bash
# One rehearsal start: runs the candidate server against a private copy of live state, with no
# network but loopback, as the botroom user, checks the stable routes on both public hostnames, and
# stops it. Never prints the env file. Runs as root.
#
#   sandbox-start.sh <app dir> <rehearsal dir> <log file>
#
# The rehearsal dir holds data/, home/ and tmp/ prepared by botroom-release.mjs. Exit 0 means the
# server became ready, every route answered as expected and the server exited cleanly.
set -euo pipefail
APP=${1:?app dir}; R=${2:?rehearsal dir}; LOG=${3:?log file}
NODE=${BOTROOM_NODE:-$(command -v node 2>/dev/null || ls -1 /opt/botroom/node-v24*/bin/node 2>/dev/null | tail -n 1 || echo /usr/local/bin/node)}
ENV_FILE=${BOTROOM_ENV_FILE:-/etc/botroom/botroom.env}
PORT=${BOTROOM_REHEARSAL_PORT:-4399}
HOSTS=${BOTROOM_REHEARSAL_HOSTS:?space-separated public hostnames}
PID=
cleanup() { if [ -n "$PID" ]; then kill -TERM "$PID" 2>/dev/null || true; wait "$PID" 2>/dev/null || true; fi; }
trap cleanup EXIT

[ -z "$(ss -ltn "sport = :$PORT" | tail -n +2)" ] || { echo "rehearsal port $PORT is busy"; exit 2; }

cat > "$R/run.sh" <<EOF
set -a; . $ENV_FILE; set +a
export BOTROOM_REHEARSAL=1 DATA_DIR=$R/data PORT=$PORT HOST=127.0.0.1 HOME=$R/home PI_AUTH_PATH=$R/home/.pi/agent/auth.json TMPDIR=$R/tmp
cd $APP
exec unshare --net /bin/bash -c 'ip link set lo up; exec setpriv --reuid=botroom --regid=botroom --init-groups -- "\$@"' bash "\$@"
EOF
chmod 700 "$R/run.sh"

bash "$R/run.sh" "$NODE" server.mjs > "$LOG" 2>&1 &
PID=$!
for _ in $(seq 1 90); do grep -q 'Botroom →' "$LOG" && break; kill -0 "$PID" 2>/dev/null || break; sleep 1; done
grep -q 'Botroom →' "$LOG" || { echo "server did not become ready"; exit 3; }
echo "ready"
sleep 5

fail=0
check() { # method path host expected
  local status
  status=$(nsenter --target "$PID" --net curl -s -o /dev/null -w '%{http_code}' --max-time 5 -X "$1" -H "Host: $3" \
    -H 'content-type: application/json' $([ "$1" = POST ] && echo "-d {}") "127.0.0.1:$PORT$2" || echo 000)
  echo "  $1 [$3] $2 $status"
  [ "$status" = "$4" ] || { echo "  expected $4"; fail=1; }
}
for host in $HOSTS; do
  # Routes every release has served since the React app; a release that drops one is held for a person.
  for path in / /sign-in /needs-you /offline.js; do check GET "$path" "$host" 200; done
  for path in /api/state /api/events; do check GET "$path" "$host" 401; done
  check POST /api/vault/add "$host" 401
  roots=$(nsenter --target "$PID" --net curl -s --max-time 5 -H "Host: $host" "127.0.0.1:$PORT/" | grep -c 'id="root"' || true)
  echo "  root [$host] $roots"; [ "$roots" = 1 ] || fail=1
done

kill -0 "$PID" 2>/dev/null || { echo "server exited during checks"; exit 4; }
kill -TERM "$PID"; set +e; wait "$PID"; rc=$?; set -e; PID=
echo "exit=$rc"
[ "$rc" = 0 ] || exit 5
[ "$fail" = 0 ] || exit 6
