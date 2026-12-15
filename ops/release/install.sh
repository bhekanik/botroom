#!/bin/bash
# Installs or updates the release pipeline on the VPS. Idempotent. Runs as root.
#
#   [BOTROOM_REPO='git@github.com:org/botroom.git'] [BOTROOM_NODE='/path/to/node'] [JOURNEYS_TARGETS='user@host user@host'] install.sh <ops/release dir to install from> <origin> [<origin>...]
#
# Leaves automatic releases paused on a first install, so the first run can be watched by hand:
#   botroom-release run-now && botroom-release status && botroom-release resume
set -euo pipefail
SRC=${1:?ops/release directory}; shift
[ "$#" -ge 1 ] || { echo "give the public origins the smoke test checks"; exit 2; }
TOOL=/opt/botroom/release-tool
CONF=/etc/botroom/release
STATE=/var/lib/botroom-release
CI=/var/lib/botroom-ci
# GitHub's published ed25519 host key fingerprint (docs.github.com, "GitHub's SSH key fingerprints").
GITHUB_ED25519=SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU

id botroom-ci >/dev/null 2>&1 || useradd --system --home-dir "$CI/home" --shell /usr/sbin/nologin botroom-ci
install -d -m 700 -o root -g root "$STATE" "$STATE/runs" "$STATE/approvals" "$STATE/stage" "$CONF"
install -d -m 700 -o botroom-ci -g botroom-ci "$CI" "$CI/home" "$CI/npm-cache" "$CI/work" "$CI/test"

FIRST=0
[ -f "$CONF/release.json" ] || FIRST=1
NODE_BIN=${BOTROOM_NODE:-$(command -v node 2>/dev/null || ls -1 /opt/botroom/node-v24*/bin/node 2>/dev/null | tail -n 1 || true)}
[ -n "$NODE_BIN" ] && [ -x "$NODE_BIN" ] || { echo "set BOTROOM_NODE to a Node 24+ binary"; exit 2; }
NODE_DIR=$(dirname "$NODE_BIN")
python3 -I - "$CONF/release.json" "${BOTROOM_REPO:-}" "$NODE_DIR" "$@" <<'PY'
import json, sys
path, repo, node_dir, origins = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4:]
try: config = json.load(open(path))
except FileNotFoundError: config = {}
config['origins'] = origins
config['nodeBin'] = node_dir
if repo:
    config['repo'] = repo
json.dump(config, open(path, 'w'), indent=2)
PY
chmod 600 "$CONF/release.json"

if [ ! -f "$CONF/deploy_key" ]; then
  ssh-keygen -q -t ed25519 -N '' -C "botroom-release@$(hostname) read-only" -f "$CONF/deploy_key"
fi
chmod 600 "$CONF/deploy_key"
if [ ! -f "$CONF/known_hosts" ]; then
  ssh-keyscan -t ed25519 github.com 2>/dev/null > "$CONF/known_hosts.new"
  [ "$(ssh-keygen -lf "$CONF/known_hosts.new" | awk '{print $2}')" = "$GITHUB_ED25519" ] || { echo "github.com host key does not match the published fingerprint"; rm -f "$CONF/known_hosts.new"; exit 3; }
  mv "$CONF/known_hosts.new" "$CONF/known_hosts"
fi

# The browser journeys run on other machines (ops/journeys), which share them as shards (D-649). Their
# gate key, and with JOURNEYS_TARGETS (user@host, space-separated; JOURNEYS_TARGET for one) set, each
# machine's host key on first use and the list in release.json. Compare each pinned fingerprint with
# the one the machine itself reports (`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` there).
if [ ! -f "$CONF/journeys_key" ]; then
  ssh-keygen -q -t ed25519 -N '' -C "botroom-release@$(hostname) journeys gate" -f "$CONF/journeys_key"
fi
chmod 600 "$CONF/journeys_key"
JOURNEYS_TARGETS=${JOURNEYS_TARGETS:-${JOURNEYS_TARGET:-}}
if [ -n "$JOURNEYS_TARGETS" ]; then
  touch "$CONF/journeys_known_hosts"
  for target in $JOURNEYS_TARGETS; do
    host=${target#*@}
    if ! ssh-keygen -F "$host" -f "$CONF/journeys_known_hosts" >/dev/null; then
      ssh-keyscan -t ed25519 "$host" 2>/dev/null > "$CONF/journeys_known_hosts.new"
      [ -s "$CONF/journeys_known_hosts.new" ] || { echo "no host key from $host"; rm -f "$CONF/journeys_known_hosts.new"; exit 3; }
      echo "Pinned journeys machine $host: $(ssh-keygen -lf "$CONF/journeys_known_hosts.new")"
      cat "$CONF/journeys_known_hosts.new" >> "$CONF/journeys_known_hosts" && rm -f "$CONF/journeys_known_hosts.new"
    fi
  done
  # "target" keeps a release tool older than D-649 working; it reads only the first machine.
  python3 -I - "$CONF/release.json" $JOURNEYS_TARGETS <<'PY'
import json, sys
path, targets = sys.argv[1], sys.argv[2:]
config = json.load(open(path))
config['journeys'] = {'targets': targets, 'target': targets[0]}
json.dump(config, open(path, 'w'), indent=2)
PY
fi

rm -rf "$TOOL.next"; cp -a "$SRC" "$TOOL.next"; chown -R root:root "$TOOL.next"; chmod -R u=rwX,go=rX "$TOOL.next"
rm -rf "$TOOL.previous"; [ ! -d "$TOOL" ] || mv "$TOOL" "$TOOL.previous"; mv "$TOOL.next" "$TOOL"
cat > /usr/local/bin/botroom-release <<EOF
#!/bin/sh
exec "$NODE_BIN" /opt/botroom/release-tool/botroom-release.mjs "\$@"
EOF
chmod 755 /usr/local/bin/botroom-release

install -m 644 "$TOOL/systemd/botroom-release.service" /etc/systemd/system/botroom-release.service
install -m 644 "$TOOL/systemd/botroom-release.timer" /etc/systemd/system/botroom-release.timer
[ "$FIRST" = 0 ] || date -u +%FT%TZ > "$CONF/paused"
systemctl daemon-reload
systemctl enable --now botroom-release.timer
echo "Deploy key (add to GitHub as read-only): $(cat "$CONF/deploy_key.pub")"
echo "Journeys gate key (give to ops/journeys/install.sh): $(cat "$CONF/journeys_key.pub")"
[ ! -f "$CONF/paused" ] || echo "Automatic releases are paused. Run 'botroom-release run-now' once, then 'botroom-release resume'."
