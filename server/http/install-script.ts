export function installScript({
  origin,
  sha256,
  wsVersion,
}: {
  origin: string;
  sha256: string;
  wsVersion: string;
}): string {
  return `#!/bin/sh
# Installs the Botroom helper for your user, then asks a few questions in this terminal.
set -eu

ORIGIN='${origin}'
SHA256='${sha256}'
CODE="\${1:-}"
HOME_DIR="\${BOTROOM_HOME:-$HOME/.botroom}"

fail() {
  printf '%s\\n' "$1" >&2
  exit 1
}
step() {
  curl -fsS -m 10 -X POST "$ORIGIN/api/worker/enroll/progress" \\
    -H 'Content-Type: application/json' \\
    -d "{\\"code\\":\\"$CODE\\",\\"step\\":{\\"id\\":\\"$1\\",\\"status\\":\\"$2\\",\\"detail\\":\\"$3\\",\\"fix\\":\\"$4\\"}}" >/dev/null 2>&1
}

[ -n "$CODE" ] || fail "Usage: curl -fsSL $ORIGIN/install/computer.sh | sh -s -- <code>"
case "$CODE" in *[!A-Za-z0-9_-]*) fail "That code has characters Botroom never issues. Copy the command from Botroom again." ;; esac

step code running "" "" || fail "This code was already used or has expired. Get a new one in Botroom."
step code done "" ""

command -v curl >/dev/null 2>&1 || fail "curl is missing. Install curl, then run the command again."
command -v tar >/dev/null 2>&1 || fail "tar is missing. Install tar, then run the command again."
command -v node >/dev/null 2>&1 || {
  step helper failed "Node.js 24 or later is not installed." "Install Node.js 24 or later from https://nodejs.org/en/download, then run the command again."
  fail "Node.js 24 or later is not installed. Install it from https://nodejs.org/en/download, then run the command again."
}
[ "$(node -p 'Number(process.versions.node.split(".")[0])')" -ge 24 ] || {
  step helper failed "Node.js is older than 24." "Install Node.js 24 or later from https://nodejs.org/en/download, then run the command again."
  fail "Node.js is older than 24. Install Node.js 24 or later from https://nodejs.org/en/download, then run the command again."
}

step helper running "" ""
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
curl -fsSL "$ORIGIN/install/helper.tgz" -o "$WORK/helper.tgz" || {
  step helper failed "The helper could not be downloaded." "Check that this computer can reach $ORIGIN, then run the command again."
  fail "The helper could not be downloaded from $ORIGIN."
}
if command -v sha256sum >/dev/null 2>&1; then GOT="$(sha256sum "$WORK/helper.tgz" | cut -d' ' -f1)"; else GOT="$(shasum -a 256 "$WORK/helper.tgz" | cut -d' ' -f1)"; fi
[ "$GOT" = "$SHA256" ] || {
  step helper failed "The helper did not match its checksum." "Get a new command in Botroom and try again."
  fail "The helper did not match its checksum, so nothing was installed."
}
mkdir -p "$HOME_DIR/helper"
rm -rf "$HOME_DIR/helper/workers"
tar -xzf "$WORK/helper.tgz" -C "$HOME_DIR/helper"
if [ ! -e "$HOME/.local/bin/botroom" ] && ! command -v botroom >/dev/null; then
  mkdir -p "$HOME/.local/lib"
  npm install --global --prefix "$HOME/.local" --offline --ignore-scripts --no-audit --no-fund "$HOME_DIR/helper/botroom-cli.tgz"
  if [ ! -e "\${XDG_CONFIG_HOME:-$HOME/.config}/botroom/origin" ]; then
    "$HOME/.local/bin/botroom" use "$ORIGIN"
  fi
fi
printf '{"private":true,"type":"module","dependencies":{"ws":"${wsVersion}"}}\\n' > "$HOME_DIR/helper/package.json"
(cd "$HOME_DIR/helper" && npm install --omit=dev --no-audit --no-fund --silent) || {
  step helper failed "npm could not install the helper's one dependency." "Run npm install in $HOME_DIR/helper to see why, then run the command again."
  fail "npm could not install the helper's one dependency."
}
step helper done "" ""

if [ "\${BOTROOM_NONINTERACTIVE:-}" = "1" ]; then
  NODE_NO_WARNINGS=1 exec node "$HOME_DIR/helper/workers/installer/main.ts" --server "$ORIGIN" --code "$CODE" --home "$HOME_DIR" --non-interactive
fi
[ -r /dev/tty ] || fail "This needs a terminal to ask a few questions. Run the command in an interactive terminal."
NODE_NO_WARNINGS=1 exec node "$HOME_DIR/helper/workers/installer/main.ts" --server "$ORIGIN" --code "$CODE" --home "$HOME_DIR" < /dev/tty
`;
}
