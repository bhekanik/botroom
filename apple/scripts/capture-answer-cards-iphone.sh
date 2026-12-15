#!/bin/bash
# Captures the answer-card states from the real Debug app on an iPhone simulator, fed by the synthetic fixture in
# BotroomUITests/Fixtures/answer-cards.py. Usage: capture-answer-cards-iphone.sh <simulator-name> <app> <out-dir>
set -euo pipefail
SIM="$1"; APP="$2"; OUT="$3"
PORT=35851
BUNDLE=xyz.planetaryescape.Botroom
FIXTURE="$(cd "$(dirname "$0")/../BotroomUITests/Fixtures" && pwd)/answer-cards.py"
ORIGIN="http://127.0.0.1:$PORT"
mkdir -p "$OUT"
server_pid=""
start_server() { python3 "$FIXTURE" --port $PORT --scenario "$1" >/dev/null 2>&1 & server_pid=$!; sleep 1; }
stop_server() { [ -n "$server_pid" ] && kill "$server_pid" 2>/dev/null || true; server_pid=""; }
scenario() { curl -s -XPOST "$ORIGIN/__scenario" -d "{\"name\":\"$1\",\"delay\":${2:-0}}" >/dev/null; }
trap 'stop_server; xcrun simctl terminate "$SIM" $BUNDLE >/dev/null 2>&1 || true' EXIT

xcrun simctl boot "$SIM" 2>/dev/null || true
xcrun simctl bootstatus "$SIM" -b >/dev/null
xcrun simctl status_bar "$SIM" override --time 09:41 --batteryState charging --batteryLevel 100 --cellularBars 4 --wifiBars 3
xcrun simctl install "$SIM" "$APP"

launch() { # theme open [extra args...]
  local theme="$1" open="$2"; shift 2
  xcrun simctl terminate "$SIM" $BUNDLE >/dev/null 2>&1 || true
  xcrun simctl launch "$SIM" $BUNDLE --native-home-fixture-origin "$ORIGIN" --native-home-fixture-account "cards-$theme" \
    --native-home-fixture-open "$open" -appearance.colorScheme "$theme" "$@" >/dev/null
}
shoot() { xcrun simctl io "$SIM" screenshot --type=png "$OUT/iphone-$1-$2.png" >/dev/null 2>&1; }

want() { [ -z "${ONLY:-}" ] || [[ " $ONLY " == *" $1 "* ]]; }
for theme in light dark; do
  start_server send-none
  want send-arriving && { launch $theme bot:butler --native-home-fixture-hold-arrival 1; sleep 7
    scenario send-pending; sleep 2; shoot send-arriving $theme; }
  want send-pending && { scenario send-pending; launch $theme bot:butler; sleep 7; shoot send-pending $theme; }
  want send-long && { scenario send-long; launch $theme bot:butler; sleep 7; shoot send-long $theme; }
  want send-busy && { scenario send-pending 40; launch $theme bot:butler --native-home-fixture-press allow; sleep 9; shoot send-busy $theme; }
  want send-held && { scenario send-pending; launch $theme bot:butler; sleep 7
    curl -s -XPOST "$ORIGIN/__stream" -d '{"down":true}' >/dev/null; sleep 5; shoot send-held $theme; }
  stop_server

  start_server shell-pending
  want shell-pending && { launch $theme bot:dev; sleep 7; shoot shell-pending $theme; }
  for state in allowed-once:butler grant-settled:dev denied:butler expired:butler; do
    want "${state%%:*}" && { scenario "${state%%:*}"; launch $theme "bot:${state##*:}"; sleep 7; shoot "${state%%:*}" $theme; }
  done
  stop_server
done
echo "Captured to $OUT"
