#!/bin/bash
set -uo pipefail
SIM="$1"; DERIVED="$2"
PORT=36041
BUNDLE=xyz.planetaryescape.Botroom
HERE="$(cd "$(dirname "$0")/.." && pwd)"
LOG="$(mktemp -t notification-tap)"
python3 "$HERE/BotroomUITests/Fixtures/native-conversation.py" --port $PORT >/dev/null 2>&1 & server_pid=$!
push_after_home() {
  until grep -aq "Pressing Home button" "$LOG"; do sleep 1; done
  sleep 3
  xcrun simctl push "$SIM" $BUNDLE "$HERE/BotroomUITests/Fixtures/notification-tap.json" >/dev/null
}
push_after_home & pusher_pid=$!
trap 'kill $server_pid $pusher_pid 2>/dev/null; xcrun simctl shutdown "$SIM" 2>/dev/null; rm -f "$LOG"' EXIT
xcrun simctl shutdown "$SIM" 2>/dev/null; xcrun simctl erase "$SIM"
TEST_RUNNER_BOTROOM_NATIVE_TAP_CHECK=1 TEST_RUNNER_BOTROOM_NATIVE_NOTIFICATIONS_ORIGIN="http://127.0.0.1:$PORT" \
  xcodebuild test-without-building -project "$HERE/Botroom.xcodeproj" -scheme Botroom -destination "platform=iOS Simulator,id=$SIM" \
  -derivedDataPath "$DERIVED" -only-testing:BotroomUITests/NativeNotificationsTests/testTappingANotificationOpensItsBot > "$LOG" 2>&1
status=$?
grep -aE "error: -|Test Case .*(passed|failed)" "$LOG"
exit $status
