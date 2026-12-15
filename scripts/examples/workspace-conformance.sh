#!/usr/bin/env bash
# Exercise the workspace slices with curl and jq, without loading Botroom code.
# --read-only reads metadata. --schedule-demo creates, pauses, edits, resumes and removes one future schedule.
# --full-demo also runs conversation.sh, which sends real model requests.
# All modes need a token header and session cookie jar, each mode 0600/0400.
set -euo pipefail
: "${BOTROOM_URL:?Set BOTROOM_URL to the app origin.}"
: "${BOTROOM_HEADER_FILE:?Set BOTROOM_HEADER_FILE to the protected token header file.}"
: "${BOTROOM_SESSION_COOKIE_FILE:?Set BOTROOM_SESSION_COOKIE_FILE to the protected curl cookie jar.}"
mode=${1:---read-only}
[[ $mode == --read-only || $mode == --schedule-demo || $mode == --full-demo ]] || { echo 'Use --read-only, --schedule-demo or --full-demo.' >&2; exit 69; }
BOTROOM_URL=${BOTROOM_URL%/}
conversation=${BOTROOM_CONVERSATION_SCRIPT:-$(dirname "$0")/conversation.sh}
if [[ $mode == --full-demo && ! -f $conversation ]]; then echo 'Full demo needs conversation.sh beside this script or BOTROOM_CONVERSATION_SCRIPT.' >&2; exit 69; fi
for tool in curl jq; do command -v "$tool" >/dev/null || { echo "This script needs $tool." >&2; exit 69; }; done
for file in "$BOTROOM_HEADER_FILE" "$BOTROOM_SESSION_COOKIE_FILE"; do
  [[ -f $file ]] || { echo 'A credential file is missing.' >&2; exit 69; }
  permissions=$(stat -c %a "$file" 2>/dev/null || stat -f %Lp "$file")
  [[ $permissions == 600 || $permissions == 400 ]] || { echo 'Only you may read credential files: use chmod 600.' >&2; exit 69; }
done
umask 077
work=$(mktemp -d)
schedule='' prompt='' bot='' chat=''
fail() { printf 'Stopped: %s\n' "$*" >&2; exit 1; }
call() {
  local identity=$1 method=$2 route=$3 expected=$4; shift 4
  local auth=(-H @"$BOTROOM_HEADER_FILE")
  [[ $identity == token ]] || auth=(--cookie "$BOTROOM_SESSION_COOKIE_FILE")
  status=$(curl -sS --max-time 30 -o "$work/body" -w '%{http_code}' -X "$method" "${auth[@]}" -H 'Accept: application/json' -H "Origin: $BOTROOM_URL" "$@" "$BOTROOM_URL$route") || return 1
  [[ $status == "$expected" ]] || return 1
  if [[ $expected == 200 || $expected == 201 ]]; then
    jq -e 'has("data") and (.data | type == "object" or type == "array")' "$work/body" >/dev/null
  else jq -e '(.error.code | type == "string") and (.error.message | type == "string")' "$work/body" >/dev/null; fi
}
json() { local identity=$1 method=$2 route=$3 expected=$4 body=$5; call "$identity" "$method" "$route" "$expected" -H 'Content-Type: application/json' --data "$body"; }
uuid() { (uuidgen 2>/dev/null || cat /proc/sys/kernel/random/uuid) | LC_ALL=C tr '[:upper:]' '[:lower:]'; }
cleanup() {
  local result=$?
  # After a lost create result, find only this invocation's unique prompt. Never repeat the creation.
  if [[ -n $prompt && -n $bot ]]; then
    if ! call session GET "/api/v1/bots/$bot/schedules" 200; then
      echo 'Cleanup could not read schedules. Inspect the conformance prompt before continuing.' >&2; result=1
    else
      local ids
      ids=$(jq -r --arg prompt "$prompt" '.data.schedules[] | select(.prompt == $prompt) | .id' "$work/body")
      while IFS= read -r id; do
        [[ -n $id ]] || continue
        if ! json session POST "/api/v1/schedules/$id/delete" 200 '{}'; then
          printf 'Cleanup could not remove conformance schedule %s.\n' "$id" >&2; result=1
        fi
      done <<<"$ids"
    fi
  fi
  rm -rf "$work"
  trap - EXIT
  exit "$result"
}
trap cleanup EXIT

curl -fsS --max-time 30 -H @"$BOTROOM_HEADER_FILE" "$BOTROOM_URL/api/v1/openapi.json" -o "$work/openapi" || fail 'OpenAPI is unavailable.'
jq -e '.openapi and (.paths | type == "object") and (.components.schemas | type == "object")' "$work/openapi" >/dev/null || fail 'OpenAPI is incomplete.'
jq '[.paths[][] | .operationId? // empty]' "$work/openapi" >"$work/operations"
jq -e 'length == (unique | length)' "$work/operations" >/dev/null || fail 'Operation IDs are not unique.'
read_slice() {
  local identity=$1 operation=$2 route=$3 expected=${4:-200}
  jq -e --arg operation "$operation" 'index($operation) != null' "$work/operations" >/dev/null || fail "$operation is missing from OpenAPI."
  call "$identity" GET "$route" "$expected" || fail "$operation did not return its expected response (HTTP ${status:-unavailable})."
  printf '%s: HTTP %s\n' "$operation" "$expected"
}
read_slice token capabilities /api/v1/capabilities
read_slice token state.read /api/v1/state
cp "$work/body" "$work/state"
bot=$(jq -r --arg wanted "${BOTROOM_BOT_ID:-}" '.data.bots | (if $wanted == "" then .[0] else map(select(.id == $wanted))[0] end) | .id // empty' "$work/state")
[[ -n $bot ]] || fail 'Choose a bot within the token scope with BOTROOM_BOT_ID.'
chat=$(jq -r --arg bot "$bot" '[.data.chats[] | select(.botId == $bot) | .id][0] // empty' "$work/state")
[[ -n $chat ]] || fail 'Open a conversation with this bot before running the check.'
read_slice token bot.list /api/v1/bots
read_slice token attention.read /api/v1/attention
read_slice token about_you.read /api/v1/about-you
read_slice token knowledge.search "/api/v1/chats/$chat/knowledge"
read_slice token skills.read /api/v1/skills
read_slice token schedules.read "/api/v1/bots/$bot/schedules"
read_slice token usage.read /api/v1/usage
read_slice token library.list "/api/v1/bots/$bot/library"
read_slice session page.list /api/v1/pages
read_slice token search.read '/api/v1/search?q=conformance'
read_slice session workspace.read "/api/v1/workspace?chat=$chat"
group=$(jq -r '.data.groups[0].id // empty' "$work/body")
owner=$(jq -r '.data.viewer.owner' "$work/body")
jq -e '.data.workers | type == "array"' "$work/body" >/dev/null || fail 'Workspace has no computer inventory.'
# Dream and its settings are account-projected workspace data. Reading them starts no job.
jq -e '.data | has("dream") and has("dreamAll")' "$work/body" >/dev/null || fail 'Workspace has no dream views.'
printf 'computers and dream views: present in workspace.read\n'
if [[ -n $group ]]; then read_slice session group.read "/api/v1/groups/$group/transcript"
else
  read_slice session group.read "/api/v1/groups/$(uuid)/transcript" 404
  printf 'group.read: no existing group; only the missing-group boundary was observed\n'
fi
for entry in \
  'trust.read|/api/v1/trust' 'trust.computers|/api/v1/trust/computers' 'vault.read|/api/v1/vault' \
  'token.list|/api/v1/tokens' 'openrouter.read|/api/v1/providers/openrouter' \
  'custom_provider.list|/api/v1/providers/custom' 'subscription.read|/api/v1/providers/subscription' \
  'voice.read|/api/v1/voice' 'web_search.read|/api/v1/web-search' 'managed_connections.read|/api/v1/managed-connections' \
  'home_assistant.read|/api/v1/home-assistant' 'connection.read|/api/v1/settings/connection'; do
  read_slice session "${entry%%|*}" "${entry#*|}"
done
if [[ $owner == true ]]; then read_slice session doctor.read /api/v1/doctor
else read_slice session doctor.read /api/v1/doctor 404; fi

if [[ $mode == --schedule-demo || $mode == --full-demo ]]; then
  request=$(uuid)
  prompt="API conformance $request"
  at=$(date -u -d '+1 day' +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -v+1d +%Y-%m-%dT%H:%M:%SZ)
  body=$(jq -nc --arg prompt "$prompt" --arg at "$at" --arg request "$request" '{prompt:$prompt,spec:{type:"once",at:$at},confirmed:true,requestId:$request}')
  printf '%s\n' "$request" >"$work/schedule-request"
  json token POST "/api/v1/chats/$chat/schedules" 403 "$body" || fail 'A token reached schedule creation, or the refusal was unreadable.'
  read_slice token schedules.read "/api/v1/bots/$bot/schedules"
  jq -e --arg prompt "$prompt" '[.data.schedules[] | select(.prompt == $prompt)] | length == 0' "$work/body" >/dev/null || fail 'The refused token still created a schedule.'
  json session POST "/api/v1/chats/$chat/schedules" 201 "$body" || fail 'The session could not create its schedule.'
  schedule=$(jq -r --arg chat "$chat" --arg prompt "$prompt" \
    '.data.schedule | select(.chatId == $chat and .prompt == $prompt) | .id // empty' "$work/body")
  [[ -n $schedule ]] || fail 'Schedule creation returned no identity.'
  schedule_readback() {
    local enabled=$1 due=$2
    read_slice token schedules.read "/api/v1/bots/$bot/schedules" >&2
    jq -er --arg id "$schedule" --arg prompt "$prompt" --argjson enabled "$enabled" --arg due "$due" '
      .data.schedules[] | select(.id == $id and .prompt == $prompt and .enabled == $enabled
        and .spec.type == "once" and .nextDue == (($due | fromdateiso8601) * 1000))
      | .revision | select(type == "number")
    ' "$work/body" || fail 'Schedule readback did not match the expected state.'
  }
  schedule_readback true "$at" >/dev/null
  json token POST "/api/v1/schedules/$schedule/enabled" 403 '{"enabled":false}' || fail 'A token reached schedule pause, or the refusal was unreadable.'
  json session POST "/api/v1/schedules/$schedule/enabled" 200 '{"enabled":false}' || fail 'The session could not pause its schedule.'
  revision=$(schedule_readback false "$at")
  printf 'schedule.enable: paused; token readback confirmed\n'

  later=$(date -u -d '+2 days' +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -v+2d +%Y-%m-%dT%H:%M:%SZ)
  edit=$(jq -nc --arg at "$later" --argjson revision "$revision" '{spec:{type:"once",at:$at},expectedRevision:$revision}')
  json token POST "/api/v1/schedules/$schedule/edit" 403 "$edit" || fail 'A token reached schedule edit, or the refusal was unreadable.'
  json session POST "/api/v1/schedules/$schedule/edit" 200 "$edit" || fail 'The session could not edit its schedule.'
  jq -e '.data.changed == true' "$work/body" >/dev/null || fail 'Schedule edit did not report a change.'
  schedule_readback false "$later" >/dev/null
  printf 'schedule.edit: next time changed while paused; token readback confirmed\n'

  json token POST "/api/v1/schedules/$schedule/enabled" 403 '{"enabled":true}' || fail 'A token reached schedule resume, or the refusal was unreadable.'
  json session POST "/api/v1/schedules/$schedule/enabled" 200 '{"enabled":true}' || fail 'The session could not resume its schedule.'
  schedule_readback true "$later" >/dev/null
  printf 'schedule.enable: resumed at the edited time; token readback confirmed\n'
  json token POST "/api/v1/schedules/$schedule/delete" 403 '{}' || fail 'A token reached schedule deletion, or the refusal was unreadable.'
  json session POST "/api/v1/schedules/$schedule/delete" 200 '{}' || fail 'The conformance schedule could not be removed.'
  jq -e '.data.deleted == true' "$work/body" >/dev/null || fail 'Schedule removal was not confirmed.'
  read_slice token schedules.read "/api/v1/bots/$bot/schedules"
  jq -e --arg id "$schedule" '.data.schedules | all(.id != $id)' "$work/body" >/dev/null || fail 'The removed schedule is still listed.'
  prompt=
  printf 'schedule demo: token refused, session saved, API readback passed, cleanup confirmed\n'
fi
if [[ $mode == --full-demo ]]; then
  BOTROOM_BOT="$bot" bash "$conversation" || fail 'The conversation part failed.'
  printf 'Workspace conformance passed (%s), including the model-backed conversation.\n' "$mode"
else printf 'Workspace conformance passed (%s). No model request was sent.\n' "$mode"; fi
