#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
ORIGINAL_ARGS=("$@")
ENV_FILE=""
LOG_FILE=""
SUMMARY_FILE=""
PORT=4310
MODE=""
DOMAIN=""
EMAIL=""
SKIP_DNS_CHECK=0
BOT_COMPUTERS=0
BOT_COMPUTERS_FAILED=0
YES=0
FORCE_ENV=0
CLI_MODE=""
CLI_DOMAIN=""
CLI_EMAIL=""
CLI_PORT=""
CLI_BOT_COMPUTERS=""
CLI_FORCE_ENV=""
STDOUT_IS_TTY=0
[[ -t 1 ]] && STDOUT_IS_TTY=1

usage() {
  cat <<'EOF'
Usage:
  sudo bash configure.sh                 Interactive setup, then unattended install
  sudo bash install.sh                   Same as configure.sh when no mode flags are passed
  sudo bash install.sh --env-file <path> Unattended install from an env file (no prompts)

Options:
  --env-file <path>               Read install settings from an env file (implies --yes)
  --log-file <path>               Write full install log here (default: ./install.log)
  --summary-file <path>           Write final URL and setup code here (default: ./install-summary.txt)
  --email <you@example.com>       Your email address (owner account)
  --domain <botroom.example.com>  Your domain name (installs Caddy + HTTPS automatically)
  --tailscale                     Use Tailscale Serve (private HTTPS, no domain needed)
  --local                         Run on this computer only (http://localhost:4310)
  --port <port>                   Local port (default: 4310)
  --skip-dns-check                Do not wait for DNS verification in --domain mode
  --with-bot-computers            Also set up isolated bot computers on this server
  --no-bot-computers              Skip the computer helper (default)
  --force-env                     Overwrite an existing .env file
  --yes                           Run without interactive prompts
  -h, --help                      Show this help
EOF
}

die() {
  echo "" >&2
  echo "Error: $*" >&2
  exit 1
}

STEP=0
step() {
  STEP=$((STEP + 1))
  echo ""
  echo "==> $STEP. $* (unattended)"
}

is_valid_email() {
  [[ $1 =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]]
}

normalize_domain() {
  local raw=$1
  raw=${raw#https://}
  raw=${raw#http://}
  raw=${raw%%/*}
  raw=$(printf '%s' "$raw" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')
  printf '%s' "$raw"
}

is_valid_domain() {
  [[ $1 =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]]
}

strip_quotes() {
  local val=$1
  if [[ ${#val} -ge 2 ]]; then
    if [[ ${val:0:1} == '"' && ${val: -1} == '"' ]]; then
      val=${val:1:${#val}-2}
    elif [[ ${val:0:1} == "'" && ${val: -1} == "'" ]]; then
      val=${val:1:${#val}-2}
    fi
  fi
  printf '%s' "$val"
}

load_env_file() {
  local file=$1
  [[ -f $file ]] || die "Install env file not found: $file"
  local line key val
  while IFS= read -r line || [[ -n $line ]]; do
    line=${line%$'\r'}
    [[ $line =~ ^[[:space:]]*$ || $line =~ ^[[:space:]]*# ]] && continue
    [[ $line == *=* ]] || die "Invalid line in $file: $line"
    key=${line%%=*}
    val=${line#*=}
    key=$(printf '%s' "$key" | tr -d '[:space:]')
    val=$(strip_quotes "$val")
    case $key in
      BOTROOM_INSTALL_MODE) MODE=$val ;;
      BOTROOM_INSTALL_DOMAIN) DOMAIN=$(normalize_domain "$val") ;;
      BOTROOM_INSTALL_EMAIL) EMAIL=$val ;;
      BOTROOM_INSTALL_PORT) PORT=$val ;;
      BOTROOM_INSTALL_BOT_COMPUTERS) BOT_COMPUTERS=$val ;;
      BOTROOM_INSTALL_FORCE_ENV) FORCE_ENV=$val ;;
      *) die "Unknown setting in $file: $key" ;;
    esac
  done <"$file"
}

detect_pkg_manager() {
  if command -v apt-get >/dev/null 2>&1; then
    echo apt-get
  elif command -v dnf >/dev/null 2>&1; then
    echo dnf
  elif command -v pacman >/dev/null 2>&1; then
    echo pacman
  else
    die "This installer supports Ubuntu/Debian (apt-get), Fedora/RHEL (dnf), and Arch Linux (pacman)."
  fi
}

parse_args() {
  while (($#)); do
    case $1 in
      -h|--help) usage; exit 0 ;;
      --env-file) (($# >= 2)) || die "--env-file needs a value."; ENV_FILE=$2; YES=1; shift 2 ;;
      --log-file) (($# >= 2)) || die "--log-file needs a value."; LOG_FILE=$2; shift 2 ;;
      --summary-file) (($# >= 2)) || die "--summary-file needs a value."; SUMMARY_FILE=$2; shift 2 ;;
      --email) (($# >= 2)) || die "--email needs a value."; CLI_EMAIL=$2; shift 2 ;;
      --domain) (($# >= 2)) || die "--domain needs a value."; CLI_MODE=https; CLI_DOMAIN=$(normalize_domain "$2"); shift 2 ;;
      --tailscale) CLI_MODE=tailscale; shift ;;
      --local) CLI_MODE=local; shift ;;
      --port) (($# >= 2)) || die "--port needs a value."; CLI_PORT=$2; shift 2 ;;
      --skip-dns-check) SKIP_DNS_CHECK=1; shift ;;
      --with-bot-computers) CLI_BOT_COMPUTERS=1; shift ;;
      --no-bot-computers) CLI_BOT_COMPUTERS=0; shift ;;
      --force-env) CLI_FORCE_ENV=1; shift ;;
      --yes) YES=1; shift ;;
      *) usage; die "Unknown option: $1" ;;
    esac
  done
}

resolve_config() {
  if [[ -n $ENV_FILE ]]; then
    load_env_file "$ENV_FILE"
  fi
  [[ -n $CLI_MODE ]] && MODE=$CLI_MODE
  [[ -n $CLI_DOMAIN ]] && DOMAIN=$CLI_DOMAIN
  [[ -n $CLI_EMAIL ]] && EMAIL=$CLI_EMAIL
  [[ -n $CLI_PORT ]] && PORT=$CLI_PORT
  [[ -n $CLI_BOT_COMPUTERS ]] && BOT_COMPUTERS=$CLI_BOT_COMPUTERS
  [[ -n $CLI_FORCE_ENV ]] && FORCE_ENV=$CLI_FORCE_ENV

  [[ $PORT =~ ^[0-9]+$ ]] && ((PORT >= 1 && PORT <= 65535)) || die "--port must be between 1 and 65535."
  [[ $BOT_COMPUTERS == 0 || $BOT_COMPUTERS == 1 ]] || die "BOTROOM_INSTALL_BOT_COMPUTERS must be 0 or 1."
  [[ $FORCE_ENV == 0 || $FORCE_ENV == 1 ]] || die "BOTROOM_INSTALL_FORCE_ENV must be 0 or 1."

  case $MODE in
    https|tailscale|local) ;;
    "") die "No install mode set. Run sudo bash configure.sh or pass --env-file <path>." ;;
    *) die "Invalid install mode: $MODE (expected https, tailscale, or local)." ;;
  esac

  if [[ -n $EMAIL ]]; then
    EMAIL=$(printf '%s' "$EMAIL" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')
    is_valid_email "$EMAIL" || die "Invalid email address: $EMAIL"
  fi

  if [[ $MODE == https ]]; then
    [[ -n $DOMAIN ]] || die "Custom domain mode requires BOTROOM_INSTALL_DOMAIN or --domain. Run sudo bash configure.sh to answer interactively."
    is_valid_domain "$DOMAIN" || die "Invalid domain name: $DOMAIN"
    [[ -n $EMAIL ]] || die "Custom domain mode requires BOTROOM_INSTALL_EMAIL or --email. Run sudo bash configure.sh to answer interactively."
  elif [[ $MODE == tailscale && -n $DOMAIN ]]; then
    is_valid_domain "$DOMAIN" || die "Invalid domain name: $DOMAIN"
  fi

  local base_dir=$SCRIPT_DIR
  if [[ -n $ENV_FILE ]]; then
    base_dir=$(cd "$(dirname "$ENV_FILE")" && pwd -P)
  fi
  [[ -n $LOG_FILE ]] || LOG_FILE="$base_dir/install.log"
  [[ -n $SUMMARY_FILE ]] || SUMMARY_FILE="$base_dir/install-summary.txt"
}

chown_for_caller() {
  local target=$1
  if [[ -n ${SUDO_USER:-} && ${SUDO_USER} != root ]] && id -u "$SUDO_USER" >/dev/null 2>&1; then
    chown "$SUDO_USER:$(id -gn "$SUDO_USER")" "$target"
  fi
}

download_file() {
  local url=$1 dest=$2
  if ((STDOUT_IS_TTY)); then
    curl -fL --progress-bar "$url" -o "$dest"
  else
    curl -fsSL "$url" -o "$dest"
  fi
}

install_base_packages() {
  local pm=$1
  step "Installing system tools"
  if [[ $pm == apt-get ]]; then
    export DEBIAN_FRONTEND=noninteractive
    echo "   Updating package lists..."
    apt-get update
    echo "   Installing curl, ca-certificates, git, and xz-utils..."
    apt-get install -y curl ca-certificates git xz-utils
  elif [[ $pm == dnf ]]; then
    echo "   Installing curl, ca-certificates, git, and xz..."
    dnf install -y curl ca-certificates git xz
  else
    pacman -Sy --noconfirm --needed curl ca-certificates git xz
  fi
}

install_node24() {
  if command -v node >/dev/null 2>&1; then
    local major
    major=$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)
    if [[ $major =~ ^[0-9]+$ ]] && ((major >= 24)); then
      echo "   Node.js $(node -v) is already installed."
      return 0
    fi
  fi

  step "Installing Node.js 24"
  local arch node_arch
  arch=$(uname -m)
  case $arch in
    x86_64) node_arch=x64 ;;
    aarch64|arm64) node_arch=arm64 ;;
    *) die "Unsupported CPU architecture: $arch" ;;
  esac

  local tmp
  tmp=$(mktemp -d /tmp/botroom-node-install.XXXXXX)

  curl -fsSL "https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt" -o "$tmp/SHASUMS256.txt"
  local line sum file
  line=$(grep "linux-${node_arch}\.tar\.xz$" "$tmp/SHASUMS256.txt" | head -n 1 || true)
  [[ -n $line ]] || { rm -rf "$tmp"; die "Could not find a Node.js 24 Linux ${node_arch} archive in SHASUMS256.txt."; }
  sum=$(printf '%s' "$line" | awk '{print $1}')
  file=$(printf '%s' "$line" | awk '{print $2}')

  echo "   Downloading $file..."
  download_file "https://nodejs.org/dist/latest-v24.x/$file" "$tmp/$file"
  echo "   Verifying checksum and extracting Node.js..."
  printf '%s  %s\n' "$sum" "$tmp/$file" | sha256sum -c --quiet - || { rm -rf "$tmp"; die "Node.js download checksum failed."; }

  local dir_name=${file%.tar.xz}
  rm -rf /usr/local/lib/nodejs-botroom
  mkdir -p /usr/local/lib/nodejs-botroom
  tar -xJf "$tmp/$file" -C /usr/local/lib/nodejs-botroom
  rm -rf "$tmp"
  ln -sf "/usr/local/lib/nodejs-botroom/$dir_name/bin/node" /usr/local/bin/node
  ln -sf "/usr/local/lib/nodejs-botroom/$dir_name/bin/npm" /usr/local/bin/npm
  ln -sf "/usr/local/lib/nodejs-botroom/$dir_name/bin/npx" /usr/local/bin/npx
  export PATH="/usr/local/bin:$PATH"
  echo "   Installed Node.js $(node -v)."
}

configure_tailscale() {
  local pm=$1
  step "Setting up private HTTPS with Tailscale"
  if ! command -v tailscale >/dev/null 2>&1; then
    echo "   Installing Tailscale..."
    if [[ $pm == apt-get || $pm == dnf ]]; then
      curl -fsSL https://tailscale.com/install.sh | sh
    else
      pacman -Sy --noconfirm --needed tailscale
    fi
  fi
  systemctl enable --now tailscaled >/dev/null 2>&1 || true

  local state
  state=$(tailscale status --json 2>/dev/null | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.BackendState || '')" 2>/dev/null || true)
  if [[ $state != Running ]]; then
    if ((YES)); then
      die "Tailscale is not signed in yet. Run sudo bash configure.sh first so Tailscale sign-in happens before the unattended install."
    fi
    echo ""
    echo "   Sign in to Tailscale using the link below, then come back here:"
    tailscale up
  fi

  local ts_json ts_dns ts_login
  ts_json=$(tailscale status --json)
  ts_dns=$(printf '%s' "$ts_json" | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); const n = (d.Self && d.Self.DNSName || '').replace(/\.$/, ''); console.log(n)")
  [[ -n $ts_dns ]] || die "Could not detect your Tailscale MagicDNS hostname. Make sure MagicDNS and HTTPS Certificates are enabled in your Tailscale admin console."
  DOMAIN=$ts_dns

  ts_login=$(printf '%s' "$ts_json" | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); const id = d.Self && d.Self.UserID != null ? String(d.Self.UserID) : ''; const u = id && d.User && d.User[id]; console.log(((u && u.LoginName) || '').trim().toLowerCase())")
  if [[ -z $EMAIL ]]; then
    if is_valid_email "$ts_login"; then
      EMAIL=$ts_login
      echo "   Using your Tailscale account email: $EMAIL"
    else
      die "Could not read an email address from Tailscale (got '${ts_login:-none}'). Run sudo bash configure.sh or set BOTROOM_INSTALL_EMAIL in install.env."
    fi
  elif is_valid_email "$ts_login" && [[ $EMAIL != "$ts_login" ]]; then
    echo "   Note: your Tailscale login is $ts_login, while owner email is set to $EMAIL."
    echo "   Tailscale Serve checks that your Tailscale login matches BOTROOM_OWNER_LOGIN on first setup."
  fi

  tailscale serve --bg "$PORT"
  echo "   Tailscale Serve is forwarding https://$DOMAIN to 127.0.0.1:$PORT."
}

configure_caddy() {
  local pm=$1
  step "Setting up automatic HTTPS with Caddy"
  if ! command -v caddy >/dev/null 2>&1; then
    echo "   Installing Caddy..."
    if [[ $pm == apt-get ]]; then
      export DEBIAN_FRONTEND=noninteractive
      apt-get install -y caddy
    elif [[ $pm == dnf ]]; then
      dnf install -y caddy
    else
      pacman -Sy --noconfirm --needed caddy
    fi
  fi

  mkdir -p /etc/caddy
  local caddyfile=/etc/caddy/Caddyfile
  local block
  block=$(cat <<EOF
# BEGIN BOTROOM
$DOMAIN {
	reverse_proxy 127.0.0.1:$PORT
}
# END BOTROOM
EOF
)
  if [[ -f $caddyfile ]] && grep -q '^# BEGIN BOTROOM$' "$caddyfile"; then
    local tmp
    tmp=$(mktemp)
    awk '
      /^# BEGIN BOTROOM$/ { skip=1; next }
      /^# END BOTROOM$/ { skip=0; next }
      !skip { print }
    ' "$caddyfile" > "$tmp"
    printf '\n%s\n' "$block" >> "$tmp"
    mv "$tmp" "$caddyfile"
  elif [[ -f $caddyfile ]] && ! grep -q '^:80 {' "$caddyfile" && grep -q '[^[:space:]#]' "$caddyfile"; then
    cp "$caddyfile" "${caddyfile}.botroom.bak"
    printf '\n%s\n' "$block" >> "$caddyfile"
  else
    printf '%s\n' "$block" > "$caddyfile"
  fi
  chmod 0644 "$caddyfile"

  if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
    ufw allow 80/tcp >/dev/null || true
    ufw allow 443/tcp >/dev/null || true
  fi
  if command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
    firewall-cmd --permanent --add-service=http >/dev/null 2>&1 || true
    firewall-cmd --permanent --add-service=https >/dev/null 2>&1 || true
    firewall-cmd --reload >/dev/null 2>&1 || true
  fi

  if ! caddy validate --config "$caddyfile" >/dev/null 2>&1; then
    caddy validate --config "$caddyfile"
    die "Caddy configuration validation failed."
  fi
  systemctl enable --now caddy.service >/dev/null 2>&1 || true
  systemctl reload-or-restart caddy.service
  echo "   Caddy is forwarding https://$DOMAIN to 127.0.0.1:$PORT."
}

prepare_install_dir() {
  step "Installing and building Botroom"
  [[ -f "$SCRIPT_DIR/server.mjs" && -f "$SCRIPT_DIR/package.json" ]] || die "Run install.sh from inside the Botroom repository directory."

  APP_USER=${SUDO_USER:-}
  if [[ -z $APP_USER || $APP_USER == root ]]; then
    APP_USER=botroom
    if ! id -u "$APP_USER" >/dev/null 2>&1; then
      useradd --system --create-home --home-dir /var/lib/botroom --shell /usr/sbin/nologin "$APP_USER"
    fi
  fi

  if [[ $SCRIPT_DIR == /root/* || $SCRIPT_DIR == /root ]]; then
    INSTALL_DIR=/opt/botroom
    echo "   Copying Botroom into $INSTALL_DIR so the $APP_USER service account can run it..."
    mkdir -p "$INSTALL_DIR"
    tar -C "$SCRIPT_DIR" \
      --exclude='./node_modules' \
      --exclude='./web/node_modules' \
      --exclude='./data' \
      --exclude='./install.env' \
      --exclude='./install.log' \
      --exclude='./install-summary.txt' \
      -cf - . | tar -C "$INSTALL_DIR" -xf -
    chown -R "$APP_USER:$APP_USER" "$INSTALL_DIR"
  else
    INSTALL_DIR=$SCRIPT_DIR
    if [[ $APP_USER == botroom ]]; then
      chown -R "$APP_USER:$APP_USER" "$INSTALL_DIR"
    fi
  fi

  local setup_args=(--port "$PORT")
  if [[ $MODE == https ]]; then
    setup_args+=(--mode https --public-origin "https://$DOMAIN" --owner "$EMAIL")
  elif [[ $MODE == tailscale ]]; then
    setup_args+=(--mode tailscale --public-origin "https://$DOMAIN" --owner "$EMAIL")
  elif [[ -n $EMAIL ]]; then
    setup_args+=(--mode local --owner "$EMAIL")
  fi
  if ((FORCE_ENV)); then
    setup_args+=(--force-env)
  fi

  local npm_bin
  npm_bin=$(command -v npm)
  local node_dir
  node_dir=$(dirname "$(command -v node)")
  su -s /bin/bash "$APP_USER" -c "export PATH=\"$node_dir:\$PATH\"; cd \"$INSTALL_DIR\" && \"$npm_bin\" run setup -- $(printf '%q ' "${setup_args[@]}")"
}

install_systemd_service() {
  step "Starting Botroom in the background"
  local node_bin
  node_bin=$(command -v node)
  cat >/etc/systemd/system/botroom.service <<EOF
[Unit]
Description=Botroom personal AI workspace
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$APP_USER
WorkingDirectory=$INSTALL_DIR
EnvironmentFile=$INSTALL_DIR/.env
ExecStart=$node_bin $INSTALL_DIR/server.mjs
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

  systemctl daemon-reload
  systemctl enable --now botroom.service
  systemctl restart botroom.service

  local ready=0
  local curl_args=(-fsS --max-time 2)
  if [[ -n $DOMAIN ]]; then
    curl_args+=(-H "Host: $DOMAIN")
  fi
  printf '   Waiting for Botroom to start on http://127.0.0.1:%s' "$PORT"
  for _ in $(seq 1 60); do
    if curl "${curl_args[@]}" "http://127.0.0.1:$PORT/api/access" >/dev/null 2>&1; then
      ready=1
      break
    fi
    printf '.'
    sleep 1
  done
  echo ""
  ((ready == 1)) || {
    journalctl -u botroom.service -n 40 --no-pager >&2 || true
    die "Botroom did not respond on http://127.0.0.1:$PORT within 60 seconds."
  }
  echo "   Botroom is running and enabled to start automatically on reboot."
}

setup_bot_computers() {
  ((BOT_COMPUTERS == 1)) || return 0
  step "Setting up built-in bot computers on this server"
  local node_bin enroll_file status
  node_bin=$(command -v node)
  enroll_file=$(mktemp /tmp/botroom-host-enroll.XXXXXX)
  chown "$APP_USER:$APP_USER" "$enroll_file"
  chmod 0600 "$enroll_file"

  local data_dir="$INSTALL_DIR/data"
  if [[ -f "$INSTALL_DIR/.env" ]]; then
    local env_data
    env_data=$(grep '^DATA_DIR=' "$INSTALL_DIR/.env" | tail -n 1 | cut -d= -f2- || true)
    if [[ -n $env_data ]]; then
      if [[ $env_data == /* ]]; then
        data_dir=$env_data
      else
        data_dir="$INSTALL_DIR/$env_data"
      fi
    fi
  fi

  status=$(su -s /bin/bash "$APP_USER" -c "\"$node_bin\" \"$INSTALL_DIR/scripts/mint-host-enroll.ts\" --data-dir \"$data_dir\" --out \"$enroll_file\"")
  if [[ $status == ALREADY_ENROLLED ]]; then
    rm -f "$enroll_file"
    echo "   Bot computers are already enrolled on this server."
    return 0
  fi

  chown root:root "$enroll_file"
  chmod 0600 "$enroll_file"
  bash "$INSTALL_DIR/workers/host/setup-linux-host.sh" \
    --coordinator "http://localhost:$PORT" \
    --from-dir "$INSTALL_DIR" \
    --enroll-file "$enroll_file"
  rm -f "$enroll_file"
}

print_summary() {
  local origin="http://localhost:$PORT"
  if [[ $MODE == https || $MODE == tailscale ]]; then
    origin="https://$DOMAIN"
  fi
  local token=""
  if [[ -f "$INSTALL_DIR/.env" ]]; then
    token=$(grep '^BOTROOM_SETUP_TOKEN=' "$INSTALL_DIR/.env" | tail -n 1 | cut -d= -f2- || true)
  fi

  local heading="Botroom is installed and running!"
  if ((BOT_COMPUTERS_FAILED)); then
    heading="Botroom is running (bot computers setup needs a retry)"
  fi

  local summary
  summary=$(cat <<EOF

============================================================
  $heading
============================================================

Open Botroom at:
  $origin

What to do next:
EOF
)
  if [[ -n $token ]]; then
    summary+=$(cat <<EOF

1. Open $origin in your browser.
2. When asked for your first-time setup code, paste this once:
     $token
3. Create your password, connect a model (ChatGPT, OpenRouter,
   or Ollama), and create your first bot.
EOF
)
  elif [[ $MODE == tailscale ]]; then
    summary+=$(cat <<EOF

1. Open $origin in your browser from any device signed in to
   your Tailscale account ($EMAIL). Tailscale verifies your
   account automatically, so no setup code is needed.
2. Create your password, connect a model (ChatGPT, OpenRouter,
   or Ollama), and create your first bot.
EOF
)
  else
    summary+=$(cat <<EOF

1. Open $origin in your browser.
2. Create your account, connect a model (ChatGPT, OpenRouter,
   or Ollama), and create your first bot.
EOF
)
  fi

  summary+=$(cat <<EOF


Apps and devices:
- Linux / Windows / Browser: Open $origin in Chrome, Brave, or Edge.
  There is no separate Linux desktop app; use your browser's
  "Install app" menu to install Botroom as a desktop web app (PWA).
- Mac / iPhone / iPad: Open the Botroom Mac or iPhone app and enter
  $origin as your server address, or open $origin in Safari and add
  it to your Home Screen or Dock.
- Pair your own computer later: Open $origin and go to
  Settings > Computers > Add computer.
EOF
)

  if ((BOT_COMPUTERS_FAILED)); then
    local retry_cmd="sudo bash $SCRIPT_DIR/install.sh"
    if [[ -n $ENV_FILE ]]; then
      retry_cmd="sudo bash $SCRIPT_DIR/install.sh --env-file $ENV_FILE"
    fi
    summary+=$(cat <<EOF


Bot computers note:
  Botroom itself is installed and running, but built-in bot computers
  did not finish setting up. Inspect $LOG_FILE and retry with:
    $retry_cmd
EOF
)
  fi

  summary+=$(cat <<EOF


Background service:
  Botroom runs in the background and starts automatically on reboot.
  Check status:   sudo systemctl status botroom
  Full log:       $LOG_FILE
  Saved summary:  $SUMMARY_FILE
EOF
)

  mkdir -p "$(dirname "$SUMMARY_FILE")"
  local tmp
  tmp=$(mktemp "$(dirname "$SUMMARY_FILE")/.install-summary.XXXXXX")
  chmod 0600 "$tmp"
  printf '%s\n' "$summary" >"$tmp"
  mv "$tmp" "$SUMMARY_FILE"
  chmod 0600 "$SUMMARY_FILE"
  chown_for_caller "$SUMMARY_FILE"

  printf '%s\n\n' "$summary"
}

run_unattended() {
  local pm=$1
  install_base_packages "$pm"
  install_node24
  if [[ $MODE == tailscale ]]; then
    configure_tailscale "$pm"
  fi
  prepare_install_dir
  install_systemd_service
  if [[ $MODE == https ]]; then
    configure_caddy "$pm"
  fi
  if ! setup_bot_computers; then
    BOT_COMPUTERS_FAILED=1
  fi
  print_summary
  ((BOT_COMPUTERS_FAILED == 0))
}

main() {
  parse_args "$@"

  if [[ -z $ENV_FILE && -z $CLI_MODE && -z $LOG_FILE && -z $SUMMARY_FILE ]] && ((YES == 0)); then
    if [[ -f "$SCRIPT_DIR/configure.sh" ]]; then
      exec bash "$SCRIPT_DIR/configure.sh" --standalone "${ORIGINAL_ARGS[@]}"
    fi
  fi

  resolve_config
  if ((EUID != 0)); then
    die "Please run this installer with sudo:\n  sudo bash install.sh --env-file ${ENV_FILE:-install.env}"
  fi

  local pm
  pm=$(detect_pkg_manager)

  trap '' HUP
  mkdir -p "$(dirname "$LOG_FILE")"
  touch "$LOG_FILE"
  chmod 0600 "$LOG_FILE"
  chown_for_caller "$LOG_FILE"

  set +e
  run_unattended "$pm" </dev/null 2>&1 | tee --output-error=warn -a "$LOG_FILE"
  local install_status=${PIPESTATUS[0]}
  set -e
  exit "$install_status"
}

main "$@"
