#!/usr/bin/env bash
# A conversation with one bot, with `curl` and `jq` and no Botroom code (D-703).
#
#   BOTROOM_URL          the address of your Botroom, without a path (https://botroom.example, or http://127.0.0.1:PORT)
#   BOTROOM_HEADER_FILE  a file that holds one line, `Authorization: Bearer <your token>`, readable by you alone (mode 0600).
#                        curl reads it with `-H @file`, so the token is never on a command line or in the process list.
#   BOTROOM_BOT          optional: the id or exact name of the bot to talk to. The first bot is used when it is not set.
#   BOTROOM_REPLY_SECONDS  optional: how long to wait for a reply (default 180).
#
# Each step prints one line. The script stops at the first step that does not do what it should, and says why.
# It exits 69 when it cannot start (curl, jq or the header file is missing), 1 when a step fails.
set -euo pipefail

: "${BOTROOM_URL:?Set BOTROOM_URL to the address of your Botroom.}"
: "${BOTROOM_HEADER_FILE:?Set BOTROOM_HEADER_FILE to the file that holds your token header.}"
BOTROOM_URL="${BOTROOM_URL%/}"
REPLY_SECONDS="${BOTROOM_REPLY_SECONDS:-180}"
command -v curl >/dev/null || { echo "This script needs curl." >&2; exit 69; }
command -v jq >/dev/null || { echo "This script needs jq." >&2; exit 69; }

[ -f "$BOTROOM_HEADER_FILE" ] || { echo "The header file $BOTROOM_HEADER_FILE does not exist." >&2; exit 69; }
mode=$(stat -c %a "$BOTROOM_HEADER_FILE" 2>/dev/null || stat -f %Lp "$BOTROOM_HEADER_FILE")
[ "$mode" = 600 ] || [ "$mode" = 400 ] || { echo "The header file holds your token, so only you may read it. Run: chmod 600 $BOTROOM_HEADER_FILE" >&2; exit 69; }

umask 077
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

n=0
say() { n=$((n + 1)); printf '%2d. %s\n' "$n" "$*"; }
fail() { printf 'Stopped: %s\n' "$*" >&2; exit 1; }
uuid() { (uuidgen 2>/dev/null || cat /proc/sys/kernel/random/uuid) | tr 'A-Z' 'a-z'; }

# call METHOD PATH EXPECTED_STATUS [curl arguments...]: the answer is in $work/body, its status in $status.
call() {
  local method=$1 path=$2 want=$3; shift 3
  status=$(curl -sS -o "$work/body" -w '%{http_code}' -X "$method" -H @"$BOTROOM_HEADER_FILE" -H 'Accept: application/json' "$@" "$BOTROOM_URL$path") \
    || fail "$method $path could not reach $BOTROOM_URL."
  if [ "$status" != "$want" ]; then
    fail "$method $path answered HTTP $status, not $want: $(jq -r '.error.message // empty' "$work/body" 2>/dev/null || true)"
  fi
}
json() { call "$1" "$2" "$3" -H 'Content-Type: application/json' --data "$4"; }

# 1. Capabilities: what this Botroom offers a token.
call GET /api/v1/capabilities 200
say "capabilities: contract $(jq -r '.data.contractVersion' "$work/body"), $(jq -r '.data.operations | length' "$work/body") operations."
for operation in desk.open transcript.read attachment.upload resource.read chat.submit run.stop; do
  jq -e --arg o "$operation" '.data.operations | index($o)' "$work/body" >/dev/null || fail "this Botroom does not offer $operation."
done

# 2. Your bots, and the one to talk to.
call GET /api/v1/state 200
bots=$(jq -c '.data.bots' "$work/body")
[ "$(jq 'length' <<<"$bots")" -gt 0 ] || fail "this token reaches no bot."
bot=$(jq -c --arg want "${BOTROOM_BOT:-}" '(if $want == "" then .[0] else (map(select(.id == $want or .name == $want)) | .[0]) end) // empty' <<<"$bots")
[ -n "$bot" ] || fail "no bot named ${BOTROOM_BOT} is in reach of this token."
bot_id=$(jq -r '.id' <<<"$bot")
say "bots: $(jq 'length' <<<"$bots") in reach; talking to $(jq -r '.name' <<<"$bot")."

# 3. Open the bot's one conversation. Opening it again returns the same one.
json POST /api/v1/desks 201 "$(jq -nc --arg b "$bot_id" '{botId: $b}')"
chat=$(jq -r '.data.chatId' "$work/body")
say "conversation: opened $chat."

# wait_for OPERATION: follows the operation's receipt until it is settled, then leaves it in $work/body.
wait_for() {
  local operation=$1 started=$SECONDS execution=
  while :; do
    call GET "/api/v1/operations/$operation" 200
    execution=$(jq -r '.data.execution' "$work/body")
    case "$execution" in queued|running|waiting_for_approval) ;; *) break ;; esac
    [ $((SECONDS - started)) -lt "$REPLY_SECONDS" ] || fail "no reply to $operation after $REPLY_SECONDS seconds (it is still $execution)."
    sleep 1
  done
  waited=$((SECONDS - started))
}
# expect_success WHAT: stops with the reason in the transcript when the operation just waited for did not succeed.
expect_success() {
  local execution reason
  execution=$(jq -r '.data.execution' "$work/body")
  [ "$execution" != succeeded ] || return 0
  call GET "/api/v1/chats/$chat/transcript" 200
  reason=$(jq -r '[.data.entries[].model[]? | select(.role == "assistant") | .errorMessage // empty] | last // empty' "$work/body")
  fail "$1 ended as $execution${reason:+: $reason}"
}
# last_reply [VIEW]: the bot's last words in the transcript, which is where a client reads a conversation. A person reads the default view;
# the state read below is every entry, so the comparison asks for view=all.
last_reply() {
  call GET "/api/v1/chats/$chat/transcript?view=${1:-default}" 200
  jq -r '[.data.entries[].model[]? | select(.role == "assistant") | .content[]? | select(.type == "text") | .text] | last // ""' "$work/body"
}

# 4. Send a message. The operation id is made and written down before it is sent, so a lost answer can be asked about again.
op=$(uuid); echo "$op" >"$work/operation"
json POST "/api/v1/chats/$chat/messages" 202 "$(jq -nc --arg o "$op" '{operationId: $o, text: "Say hello in one short sentence."}')"
run=$(jq -r '.data.native.runId' "$work/body")
say "sent: operation $op accepted as run $run."

# 5. Sending the same operation again does not ask the bot a second time: it is the same run.
json POST "/api/v1/chats/$chat/messages" 202 "$(jq -nc --arg o "$op" '{operationId: $o, text: "Say hello in one short sentence."}')"
[ "$(jq -r '.data.native.runId' "$work/body")" = "$run" ] || fail "the same operation started a second run."
say "repeated: the same operation is the same run, so a lost answer is safe to ask about again."

# 6. Wait for the reply by asking the operation, then read it from the transcript.
wait_for "$op"
expect_success "the run"
reply=$(last_reply)
[ -n "$reply" ] || fail "the run succeeded but the transcript holds no reply."
say "reply: after ${waited}s: \"$(printf '%s' "$reply" | tr '\n' ' ' | cut -c1-80)\"."

# 7. A file goes up, under an id of your own, and comes back byte for byte.
codeword="pelican-$(uuid | cut -c1-8)"
file=$work/notes.txt
printf 'The codeword in this file is %s.\n' "$codeword" >"$file"
attachment=$(uuid)
call POST "/api/v1/chats/$chat/attachments?operationId=$attachment&name=notes.txt" 201 -H 'Content-Type: text/plain' --data-binary @"$file"
resource=$(jq -r '.data.resourceId' "$work/body")
say "upload: notes.txt is $resource."

# 8. Ask about the file.
op=$(uuid); echo "$op" >"$work/operation"
json POST "/api/v1/chats/$chat/messages" 202 "$(jq -nc --arg o "$op" --arg a "$attachment" '{operationId: $o, text: "What is the codeword in the attached file? Answer with the codeword only.", attachmentIds: [$a]}')"
wait_for "$op"
expect_success "the run about the file"
reply=$(last_reply)
case "$reply" in *"$codeword"*) ;; *) fail "the reply did not name the codeword $codeword: \"$reply\"." ;; esac
say "file: the bot read it and answered with $codeword."

# 9. Download the file you sent and compare the bytes. A file the bot makes is fetched the same way, by its resource id.
curl -sS -f -H @"$BOTROOM_HEADER_FILE" -o "$work/back.txt" "$BOTROOM_URL/api/v1/resources/$(jq -rn --arg r "$resource" '$r | @uri')/content" || fail "the download of $resource failed."
cmp -s "$file" "$work/back.txt" || fail "the downloaded bytes differ from the file that went up."
say "download: $(wc -c <"$work/back.txt" | tr -d ' ') bytes came back identical."
call GET "/api/v1/chats/$chat/transcript" 200
made=$(jq -r '[.. | strings | select(test("^artifact:[A-Za-z0-9_.-]+$"))] | first // empty' "$work/body")
if [ -n "$made" ]; then
  curl -sS -f -H @"$BOTROOM_HEADER_FILE" -o "$work/made" "$BOTROOM_URL/api/v1/resources/$(jq -rn --arg r "$made" '$r | @uri')/content" || fail "the download of $made failed."
  say "bot file: $made, $(wc -c <"$work/made" | tr -d ' ') bytes."
else
  say "bot file: the bot has made no file in this conversation yet, so there is none to fetch."
fi

# 10. Start a long run and stop it.
op=$(uuid); echo "$op" >"$work/operation"
json POST "/api/v1/chats/$chat/messages" 202 "$(jq -nc --arg o "$op" '{operationId: $o, text: "Count from 1 to 3000, one number per line, and do not stop until you reach 3000."}')"
run=$(jq -r '.data.native.runId' "$work/body")
json POST "/api/v1/runs/$run/stop" 200 "$(jq -nc --arg o "$(uuid)" '{operationId: $o}')"
stopped=$(jq -r '.data.status' "$work/body")
case "$stopped" in cancellation_requested|already_terminal) ;; *) fail "Stop answered $stopped." ;; esac
wait_for "$op"
say "stop: $stopped, and the run is no longer running (its receipt says $(jq -r '.data.execution' "$work/body"))."

# 11. The same transcript through the app's own read of the conversation: the two agree on the last words.
app_reply=$(call GET "/api/v1/state?chat=$chat" 200 && jq -r '[.data.view.entries[].model[]? | select(.role == "assistant") | .content[]? | select(.type == "text") | .text] | last // ""' "$work/body")
[ "$app_reply" = "$(last_reply all)" ] || fail "the state read and the transcript read disagree about the last reply."
say "agreement: the state read and the transcript read show the same last reply."

# 12. A token cannot decide a card. This is the one refusal that is the same for every token.
status=$(curl -sS -o "$work/body" -w '%{http_code}' -X POST -H @"$BOTROOM_HEADER_FILE" -H 'Content-Type: application/json' \
  --data "$(jq -nc --arg o "$(uuid)" '{operationId: $o, fingerprint: "none", decision: "allow"}')" "$BOTROOM_URL/api/v1/approvals/none/decision")
[ "$status" = 403 ] || fail "a token's decision on a card answered HTTP $status, not 403."
say "refusal: a token cannot decide a card (HTTP 403)."

echo "All $n steps passed."
