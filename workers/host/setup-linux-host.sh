#!/usr/bin/env bash
# Makes one Linux machine (Arch-family, Debian/Ubuntu, or Fedora/RHEL) a Botroom bot-computer host, once, as root (C3, D-568, D-569).
#
#   sudo bash setup-linux-host.sh --coordinator <https://host:port|http://localhost:port> \
#     [--release <botroom-NAME.tar> | --from-dir <repo-dir>] [--node <node-v24.X.Y-linux-x64.tar.xz>] \
#     [--enroll-file <file>] [--worker-name <name>] [--account botcomputers] [--max-running 2]
#
# When --release is omitted, --from-dir defaults to this checkout (must contain workers/agent.mjs and node_modules/ws).
# When --node is omitted, the script reuses an installed Node 24+ binary or downloads and verifies the official Node 24 build.
# <file> holds a one-use enrolment code for a `computer:host` worker; it is deleted once used.
#
# What it does, in order, each step skipped when it is already done:
#   1. installs rootless Podman (pacman or apt-get) and ensures a Node 24+ binary is available,
#   2. creates the hosting account: no SSH keys, no login shell, its own subuid/subgid range, lingering,
#   3. installs the egress guard (workers/host/egress-guard.nft and its unit) for that account's cgroup,
#   4. installs the release, writes the worker config (computerHost on, egress on) and its user unit,
#   5. builds the bot computer image and pulls the proxy's base image as the account,
#   6. enrols the worker with the code, starts it and prints its guard assertion and a rollback.
# It never touches another account, another worker or another nftables table.
set -euo pipefail

ARCH_PACKAGES=(podman crun passt catatonit netavark aardvark-dns)
APT_REQUIRED_PACKAGES=(podman crun passt uidmap iptables nftables openssl dbus-user-session curl xz-utils)
APT_OPTIONAL_PACKAGES=(catatonit netavark aardvark-dns slirp4netns)
DNF_REQUIRED_PACKAGES=(podman crun shadow-utils nftables openssl curl xz)
DNF_OPTIONAL_PACKAGES=(passt catatonit netavark aardvark-dns slirp4netns iptables dbus-daemon)
SUBID_COUNT=65536
SUBID_FLOOR=200000
SCRIPT_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)

usage() {
  echo "usage: sudo bash setup-linux-host.sh --coordinator <https://host:port|http://localhost:port> [--release <botroom-NAME.tar> | --from-dir <dir>] [--node <node-v24.X.Y-linux-x64.tar.xz>] [--enroll-file <file>] [--worker-name <name>] [--account <name>] [--max-running <1-8>]" >&2
}
die() { echo "$*" >&2; exit 1; }
short_host() { local name; name=$(uname -n); printf '%s\n' "${name%%.*}"; }

detect_pkg_manager() {
  if command -v pacman >/dev/null 2>&1; then
    echo pacman
  elif command -v apt-get >/dev/null 2>&1; then
    echo apt-get
  elif command -v dnf >/dev/null 2>&1; then
    echo dnf
  else
    die "Unsupported Linux distribution (expected pacman, apt-get, or dnf)."
  fi
}

detect_nameservers() {
  local resolv=${1:-/etc/resolv.conf}
  [[ -r $resolv ]] || return 1
  awk '
    /^[[:space:]]*nameserver[[:space:]]+/ {
      addr = $2
      sub(/#.*$/, "", addr)
      sub(/%.*$/, "", addr)
      if (addr != "" && !seen[addr]++) print addr
    }
  ' "$resolv"
}

# Sets RELEASE, FROM_DIR, NAME, NODE_TAR, NODE_DIR, COORDINATOR, ENROLL_FILE, WORKER_NAME, ACCOUNT, MAX_RUNNING.
parse_args() {
  RELEASE='' FROM_DIR='' NODE_TAR='' NODE_DIR='' COORDINATOR='' ENROLL_FILE='' WORKER_NAME='' ACCOUNT=botcomputers MAX_RUNNING=2
  while (($#)); do
    case $1 in
      -h|--help) usage; exit 0 ;;
      --release|--from-dir|--node|--coordinator|--enroll-file|--worker-name|--account|--max-running) (($# >= 2)) || { usage; die "$1 needs a value."; } ;;
      *) usage; die "Unknown argument: $1" ;;
    esac
    case $1 in
      --release) RELEASE=$2 ;;
      --from-dir) FROM_DIR=$2 ;;
      --node) NODE_TAR=$2 ;;
      --coordinator) COORDINATOR=${2%/} ;;
      --enroll-file) ENROLL_FILE=$2 ;;
      --worker-name) WORKER_NAME=$2 ;;
      --account) ACCOUNT=$2 ;;
      --max-running) MAX_RUNNING=$2 ;;
    esac
    shift 2
  done
  [[ -n $COORDINATOR ]] || { usage; die "Pass --coordinator."; }
  if [[ -n $RELEASE && -n $FROM_DIR ]]; then
    die "Pass either --release or --from-dir, not both."
  fi
  if [[ -n $RELEASE ]]; then
    NAME=$(basename "$RELEASE" .tar); NAME=${NAME#botroom-}
    [[ $NAME =~ ^[A-Za-z0-9._-]{1,64}$ ]] || die "Name the release file botroom-<name>.tar, with only letters, digits, dot, dash and underscore."
  else
    FROM_DIR=${FROM_DIR:-$SCRIPT_ROOT}
    NAME="local-$(date -u +%Y%m%dT%H%M%SZ)"
  fi
  if [[ -n $NODE_TAR ]]; then
    NODE_DIR=$(basename "$NODE_TAR" .tar.xz)
    [[ $NODE_DIR =~ ^node-v24\.[0-9]+\.[0-9]+-linux-(x64|arm64)$ ]] || die "--node must be an official Node 24 Linux build, node-v24.X.Y-linux-x64.tar.xz."
  fi
  if [[ ! $COORDINATOR =~ ^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?$ && ! $COORDINATOR =~ ^http://(localhost|127\.0\.0\.1)(:[0-9]{1,5})?$ ]]; then
    die "The coordinator must be an https origin (or http://localhost:<port> for local setup)."
  fi
  [[ $ACCOUNT =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] || die "The account name may hold only lowercase letters, digits, dash and underscore."
  [[ $MAX_RUNNING =~ ^[1-8]$ ]] || die "--max-running must be 1-8."
  if [[ -z $WORKER_NAME ]]; then
    local short; short=$(short_host)
    WORKER_NAME="$(printf %s "${short:0:1}" | tr '[:lower:]' '[:upper:]')${short:1} bot computers"
  fi
  ((${#WORKER_NAME} <= 80)) && [[ $WORKER_NAME != *[[:cntrl:]]* ]] || die "The worker name must be 1-80 printable characters."
}

# The first start at or above SUBID_FLOOR whose COUNT ids overlap no range in the given
# /etc/subuid-style files. Missing files count as empty.
free_subid_start() {
  local count=$1; shift
  local file
  for file in "$@"; do if [[ -r $file ]]; then cat "$file"; fi; done | awk -F: -v count="$count" -v start="$SUBID_FLOOR" '
    NF >= 3 && $2 ~ /^[0-9]+$/ && $3 ~ /^[0-9]+$/ { n++; lo[n] = $2 + 0; hi[n] = $2 + $3 }
    END {
      s = start; moved = 1
      while (moved) { moved = 0; for (i = 1; i <= n; i++) if (s < hi[i] && lo[i] < s + count) { s = hi[i]; moved = 1 } }
      printf "%d\n", s
    }'
}

# The guard template with the hosting account's uid in its rule line, plus the host's active nameserver(s) when supplied.
render_guard() {
  local uid=$1 template=$2
  shift 2 || true
  local out
  out=$(sed -E "/^[[:space:]]+socket cgroupv2 /s#user-[0-9]+\.slice/user@[0-9]+\.service#user-${uid}.slice/user@${uid}.service#" "$template")
  [[ $(grep -c "^[[:space:]]*socket cgroupv2 level 4 \"user.slice/user-${uid}.slice/user@${uid}.service/user.slice\" jump guard" <<<"$out") == 1 ]] ||
    die "The guard template in this release has an unexpected shape; nothing was installed from it."
  if (($# > 0)); then
    local v4=() v6=() ns
    for ns in "$@"; do
      if [[ $ns =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]]; then
        v4+=("$ns")
      elif [[ $ns =~ ^[0-9A-Fa-f:]+$ && $ns == *:* ]]; then
        v6+=("$ns")
      fi
    done
    ((${#v4[@]} + ${#v6[@]} > 0)) || die "No valid nameserver addresses were provided for the egress guard."
    local dns_rules=""
    if ((${#v4[@]} == 1)); then
      dns_rules="    ip daddr ${v4[0]} meta l4proto { tcp, udp } th dport 53 accept"
    elif ((${#v4[@]} > 1)); then
      local joined_v4
      joined_v4=$(printf '%s, ' "${v4[@]}")
      joined_v4=${joined_v4%, }
      dns_rules="    ip daddr { ${joined_v4} } meta l4proto { tcp, udp } th dport 53 accept"
    fi
    if ((${#v6[@]} == 1)); then
      dns_rules+="${dns_rules:+$'\n'}    ip6 daddr ${v6[0]} meta l4proto { tcp, udp } th dport 53 accept"
    elif ((${#v6[@]} > 1)); then
      local joined_v6
      joined_v6=$(printf '%s, ' "${v6[@]}")
      joined_v6=${joined_v6%, }
      dns_rules+="${dns_rules:+$'\n'}    ip6 daddr { ${joined_v6} } meta l4proto { tcp, udp } th dport 53 accept"
    fi
    out=$(DNS_RULES="$dns_rules" awk '
      /^[[:space:]]*ip daddr 127\.0\.0\.53 meta l4proto \{ tcp, udp \} th dport 53 accept$/ && !replaced {
        print ENVIRON["DNS_RULES"]
        replaced = 1
        next
      }
      { print }
      END { if (!replaced) exit 1 }
    ' <<<"$out") || die "The guard template is missing its DNS allow rule; nothing was installed from it."
  fi
  printf '%s\n' "$out"
}

# The guard's unit, waiting on that account's user manager and using this host's nft. nft resolves the
# cgroup path when it loads the rule and refuses one that does not exist, and the account's user.slice
# exists only once something starts it (Podman's first container, normally). So the unit starts that
# slice first, which also makes the guard load at boot. A started slice stays until it is stopped.
# The unit is bound to that user manager and started with it, so the rule reloads whenever it makes a new
# user.slice; the worker refuses to launch while the guard's last load is older than that slice (D-623).
# runuser is this host's own: /usr/bin on Arch, /usr/sbin on Debian, and a wrong path fails the guard at boot.
render_firewall_unit() {
  local uid=$1 nft=$2 template=$3 account=$4 runuser=$5 out
  [[ $runuser == /* && -x $runuser ]] || die "No runuser at '$runuser'; the guard unit needs this host's own."
  out=$(sed -E -e "s#^(After|BindsTo)=user@[0-9]+\.service#\1=user@${uid}.service#" -e "s#^(WantedBy=.*)user@[0-9]+\.service#\1user@${uid}.service#" \
      -e "s#/usr/sbin/nft#${nft}#g" -e '/^ExecStartPre=.*user\.slice/d' "$template" |
    awk -v pre="ExecStartPre=${runuser} -u ${account} -- env XDG_RUNTIME_DIR=/run/user/${uid} systemctl --user start user.slice" \
      '{ print } /^\[Service\]$/ { print pre }')
  # The guard follows that user manager (D-623): bound to it, started with it, and never removed by a stop.
  if ! grep -q "^After=user@${uid}.service" <<<"$out" || ! grep -q "^BindsTo=user@${uid}.service$" <<<"$out" ||
    ! grep -q "^WantedBy=.* user@${uid}.service$" <<<"$out" || grep -q "^ExecStop=" <<<"$out" ||
    ! grep -q "^ExecStartPre=.*-u ${account} .*user.slice$" <<<"$out"; then
    die "The guard unit template in this release has an unexpected shape; nothing was installed from it."
  fi
  printf '%s\n' "$out"
}

# The worker's user unit. Absolute paths only: egress-on.sh reads the link, Node and config from it,
# and the release is reached through WorkingDirectory, never an absolute path through the symlink
# (Node then resolves the module URL differently from argv[1] and the worker exits silently).
render_worker_unit() {
  local node=$1 link=$2 config=$3
  cat <<EOF
[Unit]
Description=Botroom worker (bot computers only)

[Service]
WorkingDirectory=$link
# Without the user bus, Podman starts containers with their limits missing and the worker refuses them.
Environment=DBUS_SESSION_BUS_ADDRESS=unix:path=%t/bus
Environment=PATH=/usr/local/bin:/usr/bin:/bin
ExecStart=$node workers/agent.mjs --config $config
Restart=on-failure
RestartSec=10

[Install]
WantedBy=default.target
EOF
}

# The worker config: hosting only. No commands, engines, file access or approvals; one empty workspace.
render_worker_config() {
  local node=$1; shift
  "$node" -e '
    const [name, coordinatorUrl, stateDir, workspaceId, workspaceDir, maxRunning] = process.argv.slice(1);
    console.log(JSON.stringify({
      name, coordinatorUrl, stateDir, workspaces: { [workspaceId]: workspaceDir },
      commands: {}, engines: {}, fileAccess: [], approvals: false,
      computerHost: { enabled: true, maxRunning: Number(maxRunning), memory: "2g", cpus: 1, network: "isolated",
        pauseMode: "auto", homeSizeMb: 10240, egress: { enabled: true } },
    }, null, 2));' "$@"
}

# Installs $1 (a rendered file) at $2 when it differs, backing up the old one. Prints "changed" or "same".
install_file() {
  local source=$1 target=$2 owner=$3 mode=$4
  if [[ -f $target ]] && cmp -s "$source" "$target"; then echo same; return; fi
  [[ -f $target ]] && cp -p "$target" "$target.bak-$STAMP"
  install -o "$owner" -g "$(id -gn "$owner")" -m "$mode" "$source" "$target"
  echo changed
}

as_account() {
  runuser -u "$ACCOUNT" -- env HOME="$ACCOUNT_HOME" XDG_RUNTIME_DIR="/run/user/$ACCOUNT_UID" \
    DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$ACCOUNT_UID/bus" PATH=/usr/local/bin:/usr/bin:/bin "$@"
}

# Every step is idempotent, so the answer to a failure is to fix it and run the same command again.
on_exit() {
  local status=$?
  rm -rf "${WORK:-}"
  if ((status)) && ((${STARTED:-0})); then
    echo "Stopped before the end. The steps before it stay done; fix the cause and run the same command again." >&2
    print_rollback >&2
  fi
}

print_rollback() {
  local packages=''
  [[ -s /etc/botroom/installed-packages ]] && packages=$(tr '\n' ' ' </etc/botroom/installed-packages)
  cat <<EOF

Rollback, in this order:
  sudo runuser -u $ACCOUNT -- env XDG_RUNTIME_DIR=/run/user/${ACCOUNT_UID:-<uid>} systemctl --user disable --now botroom-worker.service
  sudo loginctl disable-linger $ACCOUNT; sudo loginctl terminate-user $ACCOUNT
  sudo systemctl disable --now botroom-computers-firewall.service; sudo nft delete table inet botroom_computers
  sudo userdel -r $ACCOUNT
  sudo rm -rf /etc/botroom /etc/systemd/system/botroom-computers-firewall.service${NODE_DIR:+ /opt/botroom/$NODE_DIR}; sudo systemctl daemon-reload
EOF
  if [[ -n $packages ]]; then
    if [[ ${PKG_MANAGER:-pacman} == apt-get ]]; then
      echo "  sudo apt-get remove -y $packages"
    elif [[ ${PKG_MANAGER:-pacman} == dnf ]]; then
      echo "  sudo dnf remove -y $packages"
    else
      echo "  sudo pacman -Rns $packages"
    fi
  fi
  echo "Then revoke \"$WORKER_NAME\" in Settings → Computers."
}

install_host_packages() {
  local work=$1
  if [[ $PKG_MANAGER == pacman ]]; then
    pacman -Qq | sort >"$work/before"
    pacman -S --needed --noconfirm "${ARCH_PACKAGES[@]}"
    pacman -Qq | sort >"$work/after"
  elif [[ $PKG_MANAGER == dnf ]]; then
    rpm -qa --qf '%{NAME}\n' | sort -u >"$work/before"
    local install_list=("${DNF_REQUIRED_PACKAGES[@]}") pkg
    for pkg in "${DNF_OPTIONAL_PACKAGES[@]}"; do
      if dnf list --available "$pkg" >/dev/null 2>&1 || rpm -q "$pkg" >/dev/null 2>&1; then
        install_list+=("$pkg")
      fi
    done
    echo "   Installing Podman and host dependencies..."
    dnf install -y "${install_list[@]}"
    rpm -qa --qf '%{NAME}\n' | sort -u >"$work/after"
  else
    dpkg-query -W -f='${Package}\n' | sort >"$work/before"
    echo "   Updating package lists..."
    apt-get update
    local install_list=("${APT_REQUIRED_PACKAGES[@]}") pkg
    for pkg in "${APT_OPTIONAL_PACKAGES[@]}"; do
      if apt-cache show "$pkg" >/dev/null 2>&1; then install_list+=("$pkg"); fi
    done
    echo "   Installing Podman and host dependencies..."
    DEBIAN_FRONTEND=noninteractive apt-get install -y "${install_list[@]}"
    dpkg-query -W -f='${Package}\n' | sort >"$work/after"
  fi
  comm -13 "$work/before" "$work/after" >"$work/new"
  if [[ -s $work/new && ! -s /etc/botroom/installed-packages ]]; then install -m 0644 "$work/new" /etc/botroom/installed-packages; fi
}

ensure_node_binary() {
  local work=$1 machine=$2 arch existing candidate major
  if [[ -n $NODE_TAR ]]; then
    local target="/opt/botroom/$NODE_DIR/bin/node"
    if [[ ! -x $target ]]; then
      install -d -m 0755 /opt/botroom
      rm -rf "/opt/botroom/$NODE_DIR.partial"; mkdir "/opt/botroom/$NODE_DIR.partial"
      tar -xJ --no-same-owner -f "$NODE_TAR" -C "/opt/botroom/$NODE_DIR.partial" --strip-components=1
      mv "/opt/botroom/$NODE_DIR.partial" "/opt/botroom/$NODE_DIR"
    fi
    major=$("$target" -p 'process.versions.node.split(".")[0]')
    [[ $major -ge 24 ]] || die "$target is Node $major; the worker runs on Node 24 or newer."
    printf '%s\n' "$target"
    return
  fi
  for existing in /opt/botroom/node-v24*/bin/node /usr/local/bin/node "$(command -v node 2>/dev/null || true)"; do
    if [[ -n $existing && -x $existing ]]; then
      major=$("$existing" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
      if [[ $major =~ ^[0-9]+$ && $major -ge 24 ]]; then
        printf '%s\n' "$existing"
        return
      fi
    fi
  done
  case $machine in
    x86_64) arch=x64 ;;
    aarch64) arch=arm64 ;;
    *) die "Unsupported architecture for automatic Node 24 download: $machine" ;;
  esac
  curl -fsSL "https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt" -o "$work/SHASUMS256.txt"
  local filename
  filename=$(awk -v suffix="linux-${arch}.tar.xz" '$2 ~ suffix"$" { print $2; exit }' "$work/SHASUMS256.txt")
  [[ -n $filename ]] || die "Could not find an official Node 24 linux-${arch} tarball in nodejs.org SHASUMS256.txt."
  NODE_DIR=$(basename "$filename" .tar.xz)
  curl -fsSL "https://nodejs.org/dist/latest-v24.x/$filename" -o "$work/$filename"
  (cd "$work" && grep " $filename\$" SHASUMS256.txt | sha256sum -c --status) || die "Downloaded $filename failed SHA-256 verification."
  install -d -m 0755 /opt/botroom
  rm -rf "/opt/botroom/$NODE_DIR.partial"; mkdir "/opt/botroom/$NODE_DIR.partial"
  tar -xJ --no-same-owner -f "$work/$filename" -C "/opt/botroom/$NODE_DIR.partial" --strip-components=1
  mv "/opt/botroom/$NODE_DIR.partial" "/opt/botroom/$NODE_DIR"
  printf '%s\n' "/opt/botroom/$NODE_DIR/bin/node"
}

main() {
  parse_args "$@"
  # The account cannot enter the caller's folder (often a home folder), and rootless podman exits when it cannot
  # return to the folder it started in, so every step runs from /.
  [[ -z $RELEASE || $RELEASE == /* ]] || RELEASE=$PWD/$RELEASE
  [[ -z $FROM_DIR || $FROM_DIR == /* ]] || FROM_DIR=$PWD/$FROM_DIR
  [[ -z $NODE_TAR || $NODE_TAR == /* ]] || NODE_TAR=$PWD/$NODE_TAR
  [[ -z $ENROLL_FILE || $ENROLL_FILE == /* ]] || ENROLL_FILE=$PWD/$ENROLL_FILE
  cd /
  [[ $EUID -eq 0 ]] || die "Run it with sudo."
  PKG_MANAGER=$(detect_pkg_manager)
  [[ -f /sys/fs/cgroup/cgroup.controllers ]] || die "This host does not run cgroup v2; the guard matches a cgroup v2 path."
  local NAMESERVERS=()
  mapfile -t NAMESERVERS < <(detect_nameservers /etc/resolv.conf || true)
  ((${#NAMESERVERS[@]} > 0)) ||
    die "No nameserver entries found in /etc/resolv.conf; bot computers need a working host DNS resolver."
  if [[ -n $RELEASE ]]; then
    [[ -f $RELEASE ]] || die "No release at $RELEASE."
    local listing
    listing=$(tar -t -f "$RELEASE")
    if ! grep -qE '^(\./)?workers/agent\.mjs$' <<<"$listing" || ! grep -q 'node_modules/ws/package\.json$' <<<"$listing"; then
      die "$RELEASE is not a Botroom tree with node_modules/ws."
    fi
  else
    [[ -f "$FROM_DIR/workers/agent.mjs" && -f "$FROM_DIR/node_modules/ws/package.json" ]] ||
      die "$FROM_DIR is not a Botroom tree with node_modules/ws. Run npm ci --ignore-scripts first."
  fi
  local machine; machine=$(uname -m)
  if [[ -n $NODE_TAR ]]; then
    [[ -f $NODE_TAR ]] || die "No Node build at $NODE_TAR."
    [[ ($machine == x86_64 && $NODE_DIR == *-x64) || ($machine == aarch64 && $NODE_DIR == *-arm64) ]] || die "$NODE_DIR is not for this $machine host."
    local sums; sums=$(dirname "$NODE_TAR")/SHASUMS256.txt
    if [[ ! -f $sums ]] || ! grep -q " $NODE_DIR.tar.xz\$" "$sums"; then die "Put nodejs.org's SHASUMS256.txt for $NODE_DIR.tar.xz beside it."; fi
    (cd "$(dirname "$NODE_TAR")" && grep " $NODE_DIR.tar.xz\$" SHASUMS256.txt | sha256sum -c --status) || die "$NODE_TAR does not match its SHASUMS256.txt line."
  fi

  STAMP=$(date -u +%Y%m%dT%H%M%SZ)
  WORK=$(mktemp -d)
  trap on_exit EXIT
  local work=$WORK
  STARTED=1
  install -d -m 0755 /etc/botroom

  echo "1. Packages and Node ($PKG_MANAGER)"
  install_host_packages "$work"
  local NODE
  NODE=$(ensure_node_binary "$work" "$machine")
  echo "   using Node $("$NODE" -v) at $NODE"

  echo "2. Account $ACCOUNT"
  # Podman < 5.0 with netavark overmounts /var/lib inside rootless-netns when /var/lib/cni is absent
  # (containers/podman#18162, #22227), which hides /var/lib/<account>/.local/share/containers/storage/networks.
  install -d -m 0755 /var/lib/cni
  if ! getent passwd "$ACCOUNT" >/dev/null; then
    local nologin_shell
    nologin_shell=$(command -v nologin 2>/dev/null || echo /usr/sbin/nologin)
    useradd --create-home --home-dir "/var/lib/$ACCOUNT" --shell "$nologin_shell" --user-group --comment 'Botroom bot computers' "$ACCOUNT"
  fi
  ACCOUNT_UID=$(id -u "$ACCOUNT")
  ACCOUNT_HOME=$(getent passwd "$ACCOUNT" | cut -d: -f6)
  [[ -e $ACCOUNT_HOME/.ssh/authorized_keys ]] && die "$ACCOUNT has SSH keys in $ACCOUNT_HOME/.ssh. A hosting account must have none; remove them and run this again."
  chmod 0700 "$ACCOUNT_HOME"
  local kind start
  for kind in uid gid; do
    if ! grep -q "^$ACCOUNT:" "/etc/sub$kind" 2>/dev/null; then
      start=$(free_subid_start "$SUBID_COUNT" /etc/subuid /etc/subgid)
      usermod "--add-sub${kind}s" "$start-$((start + SUBID_COUNT - 1))" "$ACCOUNT"
    fi
  done
  echo "   uid $ACCOUNT_UID, home $ACCOUNT_HOME, subuid $(grep "^$ACCOUNT:" /etc/subuid | cut -d: -f2-), subgid $(grep "^$ACCOUNT:" /etc/subgid | cut -d: -f2-)"
  loginctl enable-linger "$ACCOUNT"
  systemctl start "user@$ACCOUNT_UID.service"
  for _ in $(seq 1 30); do [[ -S /run/user/$ACCOUNT_UID/bus ]] && break; sleep 1; done
  [[ -S /run/user/$ACCOUNT_UID/bus ]] || die "$ACCOUNT's user bus did not start (/run/user/$ACCOUNT_UID/bus)."

  echo "3. Release $NAME"
  local releases=$ACCOUNT_HOME/.local/share/botroom/releases TARGET LINK=$ACCOUNT_HOME/.local/share/botroom/current
  TARGET=$releases/$NAME/app
  if [[ ! -d $TARGET ]]; then
    install -d -o "$ACCOUNT" -g "$(id -gn "$ACCOUNT")" -m 0700 "$ACCOUNT_HOME/.local" "$ACCOUNT_HOME/.local/share" "$ACCOUNT_HOME/.local/share/botroom" "$releases"
    mkdir -p "$TARGET.partial"
    if [[ -n $RELEASE ]]; then
      tar -x --no-same-owner -f "$RELEASE" -C "$TARGET.partial"
    else
      cp -a "$FROM_DIR/workers" "$TARGET.partial/workers"
      if [[ -f $FROM_DIR/botroom-cli.tgz ]]; then
        cp "$FROM_DIR/botroom-cli.tgz" "$TARGET.partial/"
      else
        "$NODE" "$FROM_DIR/scripts/build-cli.ts" > "$TARGET.partial/botroom-cli.tgz"
      fi
      install -d "$TARGET.partial/node_modules"
      cp -a "$FROM_DIR/node_modules/ws" "$TARGET.partial/node_modules/ws"
      if [[ -f "$FROM_DIR/package.json" ]]; then cp -a "$FROM_DIR/package.json" "$TARGET.partial/package.json"; fi
    fi
    chown -R "$ACCOUNT:" "$releases/$NAME"
    mv "$TARGET.partial" "$TARGET"
  fi

  echo "4. Egress guard"
  local nft guard_state unit_state
  nft=$(command -v nft)
  render_guard "$ACCOUNT_UID" "$TARGET/workers/host/egress-guard.nft" "${NAMESERVERS[@]}" >"$work/computers.nft"
  render_firewall_unit "$ACCOUNT_UID" "$nft" "$TARGET/workers/host/botroom-computers-firewall.service" "$ACCOUNT" "$(command -v runuser)" >"$work/firewall.service"
  as_account systemctl --user start user.slice
  "$nft" -c -f "$work/computers.nft"
  guard_state=$(install_file "$work/computers.nft" /etc/botroom/computers.nft root 0644)
  unit_state=$(install_file "$work/firewall.service" /etc/systemd/system/botroom-computers-firewall.service root 0644)
  systemctl daemon-reload
  systemctl enable botroom-computers-firewall.service >/dev/null 2>&1
  # Always: the worker checks that the guard loaded after the account's user.slice started (D-623), and the unit's
  # restart replaces the table in one transaction, so it never leaves a gap.
  systemctl restart botroom-computers-firewall.service
  echo "   guard file: $guard_state; guard unit: $unit_state, restarted"
  local loaded; loaded=$("$nft" list table inet botroom_computers)
  grep -q "user-$ACCOUNT_UID.slice" <<<"$loaded" || die "The guard table is not loaded for uid $ACCOUNT_UID."
  echo "   loaded: $(grep -m1 'socket cgroupv2' /etc/botroom/computers.nft | sed 's/^ *//')"

  echo "5. Worker config and unit"
  local config_dir=$ACCOUNT_HOME/.config/botroom-worker STATE=$ACCOUNT_HOME/.local/state/botroom-worker
  local CONFIG=$config_dir/config.json workspace_id unit_dir=$ACCOUNT_HOME/.config/systemd/user
  workspace_id="$(short_host | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9-')-host"
  as_account mkdir -p -m 0700 "$config_dir" "$STATE" "$ACCOUNT_HOME/workspace" "$unit_dir"
  render_worker_config "$NODE" "$WORKER_NAME" "$COORDINATOR" "$STATE" "$workspace_id" "$ACCOUNT_HOME/workspace" "$MAX_RUNNING" >"$work/config.json"
  install_file "$work/config.json" "$CONFIG" "$ACCOUNT" 0600 >/dev/null
  render_worker_unit "$NODE" "$LINK" "$CONFIG" >"$work/worker.service"
  install_file "$work/worker.service" "$unit_dir/botroom-worker.service" "$ACCOUNT" 0644 >/dev/null
  (cd "$TARGET" && as_account "$NODE" --input-type=module -e "
    const { loadConfig } = await import('./workers/agent.mjs');
    const config = loadConfig(process.argv[1]);
    if (!config.computerHost?.egress?.enabled) throw new Error('egress is not on');
    console.log('   config valid, egress on');" "$CONFIG")

  echo "6. Images (a few minutes the first time)"
  local IMAGE BASE
  read -r IMAGE BASE < <(cd "$TARGET" && as_account "$NODE" --input-type=module -e "
    const { readFileSync } = await import('node:fs');
    const { validateComputerHost } = await import('./workers/computer-host.mjs');
    const host = validateComputerHost(JSON.parse(readFileSync(process.argv[1], 'utf8')).computerHost);
    console.log(host.image, host.egress.image);" "$CONFIG")
  [[ -n ${IMAGE:-} && -n ${BASE:-} ]] || die "The release did not name the bot computer and proxy images."
  # The worker builds its proxy from this base and never pulls, so the base must be here.
  if ! as_account podman image exists "$BASE"; then
    echo "   Pulling proxy base image ($BASE)..."
    as_account podman pull "$BASE"
  fi
  # What `npm run build:computer-image` runs; npm itself is not installed for the worker. The script makes the
  # account's browse extension key once, in ~/.config/botroom/browse-extension.pem (0600), and passes it to the build
  # as a secret (D-851).
  echo "   Building bot computer image ($IMAGE)..."
  (cd "$TARGET" && as_account env PATH="$(dirname "$NODE"):/usr/local/bin:/usr/bin:/bin" BOTROOM_PRUNE_BUILD_CACHE=1 BOTROOM_COMPUTER_BASE_IMAGE="${BOTROOM_COMPUTER_BASE_IMAGE:-auto}" bash workers/host/build-computer-image.sh "$IMAGE")
  echo "   $IMAGE built, $BASE present"

  local PREVIOUS=''
  [[ -L $LINK ]] && PREVIOUS=$(readlink "$LINK")
  as_account ln -sfn "$TARGET" "$LINK"
  as_account systemctl --user daemon-reload

  echo "7. Enrolment"
  local credentials=$STATE/credentials.json
  if [[ -f $credentials ]]; then
    echo "   already enrolled; no code used"
  else
    [[ -n $ENROLL_FILE && -f $ENROLL_FILE ]] || die "This worker is not enrolled yet. Pass --enroll-file with a one-use code from the coordinator."
    local code pid
    code=$(tr -d '[:space:]' <"$ENROLL_FILE")
    [[ $code =~ ^[A-Za-z0-9_-]{16,100}$ ]] || die "$ENROLL_FILE does not hold an enrolment code."
    # setpriv execs, so $pid is the worker itself and SIGTERM reaches its own shutdown handler.
    (cd "$TARGET" && exec setpriv --reuid="$ACCOUNT_UID" --regid="$(id -g "$ACCOUNT")" --init-groups --reset-env \
      env XDG_RUNTIME_DIR="/run/user/$ACCOUNT_UID" DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$ACCOUNT_UID/bus" \
      "$NODE" workers/agent.mjs --config "$CONFIG" --enroll "$code") >"$work/enrol.log" 2>&1 &
    pid=$!
    for _ in $(seq 1 30); do
      [[ -f $credentials ]] && break
      kill -0 "$pid" 2>/dev/null || break
      sleep 1
    done
    kill -TERM "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
    if [[ ! -f $credentials ]]; then
      cat "$work/enrol.log" >&2
      die "Enrolment failed. If the code expired or was used, ask for a new one and run this again."
    fi
    rm -f "$ENROLL_FILE"
    echo "   enrolled; the code file is deleted"
  fi
  local WORKER_ID
  WORKER_ID=$("$NODE" -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).workerId' "$credentials")

  echo "8. Start"
  # Not $LINES: in a terminal bash resets it to the window height after each external command (checkwinsize).
  local START GUARD_LOG=''
  START=$(date +%s)
  as_account systemctl --user enable botroom-worker.service >/dev/null 2>&1
  as_account systemctl --user restart botroom-worker.service
  echo "   Waiting for worker egress guard check..."
  for _ in $(seq 1 45); do
    sleep 2
    GUARD_LOG=$(journalctl _UID="$ACCOUNT_UID" --since "@$START" -o cat 2>/dev/null | grep -E 'guard proven|not contained|no network|Worker stopped' || true)
    [[ -n $GUARD_LOG ]] && break
  done
  echo
  echo "Worker:   $WORKER_NAME ($WORKER_ID)"
  echo "Release:  $TARGET${PREVIOUS:+ (was $PREVIOUS)}"
  echo "${GUARD_LOG:-No guard line yet. Read it with: sudo journalctl _UID=$ACCOUNT_UID --since @$START}"
  # A new host runs only once its guard is proven. A worker that cannot prove it offers nothing anyway (D-568), but
  # it is stopped here too, so a first install never leaves a running host that nobody has seen contained (D-620).
  if ! grep -q 'guard proven\|no network' <<<"$GUARD_LOG"; then
    as_account systemctl --user disable --now botroom-worker.service >/dev/null 2>&1 || true
    echo "The worker is stopped: its guard is not proven. Evidence:" >&2
    ps -u "$ACCOUNT" -o pid=,cgroup=,args= | grep -E '[p]asta|[c]onmon' >&2 || echo "  no pasta or conmon running now" >&2
    "$nft" list table inet botroom_computers | grep -E 'cgroupv2|counter packets' >&2 || true
    print_rollback
    STARTED=0
    exit 2
  fi
  print_rollback
  STARTED=0
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then main "$@"; fi
