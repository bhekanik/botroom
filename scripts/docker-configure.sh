#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)
WORK_DIR="$SCRIPT_DIR"
MODE=""
PROXY_MODE="docker"
DOMAIN=""
EMAIL=""
PORT="4310"
FORCE_ENV=0
SKIP_DNS_CHECK=0
WRITE_ONLY=0
YES=0
LOCK_SETUP=0
SUMMARY_FILE=""

usage() {
  cat <<'EOF'
Usage:
  bash configure.sh --docker [options]

Guided setup for running Botroom with Docker Compose. Collects your answers up
front, writes .env (mode 0600) and Caddy files if needed, builds and starts the
containers, and prints your URL and first-time setup code.

Options:
  --local                         Local access only (http://localhost:4310)
  --domain <botroom.example.com>  Custom domain with HTTPS
  --caddy-docker                  Terminate HTTPS in Docker Caddy on ports 80/443 (default with --domain)
  --caddy-host                    Use your own host reverse proxy in front of 127.0.0.1:<port>
  --tailscale                     Private HTTPS via Tailscale Serve
  --email <you@example.com>       Workspace owner email (required for --domain and --tailscale)
  --port <port>                   Host loopback port (default: 4310)
  --dir <path>                    Target Botroom directory (default: repository root)
  --summary-file <path>           Where to save the final summary (default: ./install-summary.txt)
  --skip-dns-check                Skip DNS check in --domain mode
  --force-env                     Overwrite an existing .env file
  --write-only                    Write configuration files without running docker compose
  --yes                           Run without interactive confirmation prompts
  --lock-setup                    Disable first-account setup in .env and reload Docker Compose
  -h, --help                      Show this help
EOF
}

die() {
  echo "" >&2
  echo "Error: $*" >&2
  exit 1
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

dns_record_name() {
  local d=$1
  local stripped=${d//[^.]/}
  if [[ ${#stripped} -ge 2 ]]; then
    printf '%s' "${d%%.*}"
  else
    printf '@'
  fi
}

random_hex_32() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 32
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c 'import secrets; print(secrets.token_hex(32))'
  else
    od -An -tx1 -N32 /dev/urandom | tr -d ' \n'
    printf '\n'
  fi
}

write_private_file() {
  local dest=$1
  local content=$2
  local dir
  dir=$(dirname "$dest")
  mkdir -p "$dir"
  local tmp
  tmp=$(umask 077 && mktemp "$dir/.botroom-tmp.XXXXXX")
  chmod 0600 "$tmp"
  printf '%s' "$content" >"$tmp"
  mv "$tmp" "$dest"
  chmod 0600 "$dest"
}

write_public_file() {
  local dest=$1
  local content=$2
  local dir
  dir=$(dirname "$dest")
  mkdir -p "$dir"
  local tmp
  tmp=$(mktemp "$dir/.botroom-tmp.XXXXXX")
  printf '%s' "$content" >"$tmp"
  mv "$tmp" "$dest"
  chmod 0644 "$dest"
}

detect_public_ip() {
  if command -v curl >/dev/null 2>&1; then
    local ip
    ip=$(curl -4fsS --max-time 4 https://api.ipify.org 2>/dev/null | tr -d '[:space:]' || true)
    if [[ $ip =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
      printf '%s' "$ip"
      return 0
    fi
  fi
  printf ''
}

resolve_ipv4_list() {
  local host=$1
  if command -v dig >/dev/null 2>&1; then
    dig +short A "$host" 2>/dev/null | grep -E '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' || true
  elif command -v getent >/dev/null 2>&1; then
    getent ahostsv4 "$host" 2>/dev/null | awk '{print $1}' | sort -u || true
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c 'import socket, sys
try:
    print("\n".join(sorted({r[4][0] for r in socket.getaddrinfo(sys.argv[1], None, socket.AF_INET)})))
except Exception:
    pass' "$host" 2>/dev/null || true
  fi
}

detect_tailscale_info() {
  command -v tailscale >/dev/null 2>&1 || return 0
  local status_json
  status_json=$(tailscale status --json 2>/dev/null || true)
  [[ -n $status_json ]] || return 0
  if command -v python3 >/dev/null 2>&1; then
    printf '%s' "$status_json" | python3 -c '
import json, sys
try:
    d = json.load(sys.stdin)
    if d.get("BackendState") != "Running":
        sys.exit(0)
    self_info = d.get("Self") or {}
    dns = (self_info.get("DNSName") or "").rstrip(".")
    uid = str(self_info.get("UserID") or "")
    login = (((d.get("User") or {}).get(uid) or {}).get("LoginName") or "").strip().lower()
    print(f"{dns}|{login}")
except Exception:
    pass
' 2>/dev/null || true
  fi
}

check_docker_ready() {
  if ! command -v docker >/dev/null 2>&1; then
    if [[ $(uname -s) == Darwin ]]; then
      die "Docker is not installed. On macOS, install OrbStack (brew install --cask orbstack && open -a OrbStack) or Colima (brew install colima docker docker-compose docker-buildx && colima start)."
    fi
    die "Docker is not installed. Install Docker Engine and the Compose plugin first: https://docs.docker.com/engine/install/"
  fi
  if ! docker compose version >/dev/null 2>&1; then
    die "Docker Compose plugin ('docker compose') is not available. Install docker-compose and ensure cliPluginsExtraDirs is configured in ~/.docker/config.json if installed via Homebrew."
  fi
  if ! docker info >/dev/null 2>&1; then
    if [[ $(uname -s) == Darwin ]]; then
      die "Docker daemon is not running. Open OrbStack / Docker Desktop, or run 'colima start', then retry."
    fi
    die "Docker daemon is not reachable. Start Docker (sudo systemctl start docker) and ensure your user can access it."
  fi
}

parse_args() {
  while (($#)); do
    case $1 in
      -h|--help) usage; exit 0 ;;
      --docker) shift ;;
      --local) MODE=local; shift ;;
      --domain) (($# >= 2)) || die "--domain needs a value."; MODE=https; DOMAIN=$(normalize_domain "$2"); shift 2 ;;
      --caddy-docker) PROXY_MODE=docker; shift ;;
      --caddy-host) PROXY_MODE=host; shift ;;
      --tailscale) MODE=tailscale; PROXY_MODE=host; shift ;;
      --email) (($# >= 2)) || die "--email needs a value."; EMAIL=$(printf '%s' "$2" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]'); shift 2 ;;
      --port) (($# >= 2)) || die "--port needs a value."; PORT=$2; shift 2 ;;
      --dir) (($# >= 2)) || die "--dir needs a value."; WORK_DIR=$2; shift 2 ;;
      --summary-file) (($# >= 2)) || die "--summary-file needs a value."; SUMMARY_FILE=$2; shift 2 ;;
      --skip-dns-check) SKIP_DNS_CHECK=1; shift ;;
      --force-env) FORCE_ENV=1; shift ;;
      --write-only) WRITE_ONLY=1; shift ;;
      --yes) YES=1; shift ;;
      --lock-setup) LOCK_SETUP=1; shift ;;
      *) usage; die "Unknown option: $1" ;;
    esac
  done
}

prompt_line() {
  local label=$1
  local default_val=${2:-}
  local answer=""
  if [[ -n $default_val ]]; then
    printf '%s [%s]: ' "$label" "$default_val" >&2
  else
    printf '%s: ' "$label" >&2
  fi
  IFS= read -r answer || die "Setup cancelled."
  if [[ -z $answer ]]; then
    answer=$default_val
  fi
  printf '%s' "$answer"
}

prompt_yes_no() {
  local label=$1
  local default_yes=${2:-1}
  local hint="Y/n"
  ((default_yes == 0)) && hint="y/N"
  local answer=""
  while true; do
    printf '%s [%s]: ' "$label" "$hint" >&2
    IFS= read -r answer || die "Setup cancelled."
    answer=$(printf '%s' "$answer" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')
    if [[ -z $answer ]]; then
      ((default_yes == 1)) && return 0 || return 1
    fi
    case $answer in
      y|yes) return 0 ;;
      n|no) return 1 ;;
    esac
    echo "Please answer y or n." >&2
  done
}

run_lock_setup() {
  local env_path="$WORK_DIR/.env"
  [[ -f $env_path ]] || die "No .env file found at $env_path."

  local updated=""
  local saw_mode=0
  local line
  while IFS= read -r line || [[ -n $line ]]; do
    case $line in
      BOTROOM_SETUP_TOKEN=*)
        continue
        ;;
      BOTROOM_SETUP_MODE=*)
        updated="${updated}BOTROOM_SETUP_MODE=disabled"$'\n'
        saw_mode=1
        ;;
      *)
        updated="${updated}${line}"$'\n'
        ;;
    esac
  done <"$env_path"
  if ((saw_mode == 0)); then
    updated="${updated}BOTROOM_SETUP_MODE=disabled"$'\n'
  fi

  write_private_file "$env_path" "$updated"
  echo "Updated $env_path: set BOTROOM_SETUP_MODE=disabled and removed BOTROOM_SETUP_TOKEN."

  if ((WRITE_ONLY == 0)); then
    check_docker_ready
    echo "Reloading Docker Compose..."
    (cd "$WORK_DIR" && docker compose up -d)
    echo "First-account setup is now locked down."
  fi
}

guide_dns_if_needed() {
  ((SKIP_DNS_CHECK == 0)) || return 0
  [[ $MODE == https && $PROXY_MODE == docker ]] || return 0
  [[ -t 0 ]] || return 0

  local pub_ip ips
  pub_ip=$(detect_public_ip)
  ips=$(resolve_ipv4_list "$DOMAIN")
  if [[ -n $pub_ip ]] && printf '%s\n' "$ips" | grep -Fxq "$pub_ip"; then
    echo "DNS verified: $DOMAIN already points to $pub_ip."
    return 0
  fi

  echo ""
  echo "DNS check: $DOMAIN does not point to this server yet."
  echo "Add this DNS record at your domain provider:"
  echo "  Type:  A"
  echo "  Name:  $(dns_record_name "$DOMAIN")"
  echo "  Value: ${pub_ip:-<your server IP address>}"
  echo ""
  echo "HTTPS activates automatically once DNS updates and ports 80/443 are open."
}

collect_interactive() {
  if [[ -z $MODE ]]; then
    [[ -t 0 ]] || die "No mode selected in non-interactive shell. Pass --local, --domain <host>, or --tailscale."
    echo ""
    echo "=== Botroom Docker Setup ==="
    echo "Answer a few questions and Docker Compose will build and start everything."
    echo ""
    echo "How do you want to open Botroom?"
    echo "  1) Local only (http://localhost:$PORT)  - fastest for Mac/PC or testing"
    echo "  2) Your own domain with automatic HTTPS (Caddy in Docker, ports 80/443)"
    echo "  3) Your own domain behind an existing host reverse proxy (127.0.0.1:$PORT)"
    echo "  4) Private HTTPS with Tailscale Serve (127.0.0.1:$PORT)"
    local choice=""
    while true; do
      choice=$(prompt_line "Choose 1-4" "1")
      case $choice in
        1) MODE=local; PROXY_MODE=host; break ;;
        2) MODE=https; PROXY_MODE=docker; break ;;
        3) MODE=https; PROXY_MODE=host; break ;;
        4) MODE=tailscale; PROXY_MODE=host; break ;;
        *) echo "Enter 1, 2, 3, or 4." >&2 ;;
      esac
    done
  fi

  if [[ $MODE == https ]]; then
    while [[ -z $DOMAIN ]] || ! is_valid_domain "$DOMAIN"; do
      if [[ -n $DOMAIN ]]; then
        echo "Invalid domain: $DOMAIN" >&2
      fi
      [[ -t 0 ]] || die "--domain requires a valid domain name (for example botroom.example.com)."
      DOMAIN=$(normalize_domain "$(prompt_line "What web address do you want to use? (e.g. botroom.example.com)")")
    done
    while [[ -z $EMAIL ]] || ! is_valid_email "$EMAIL"; do
      if [[ -n $EMAIL ]]; then
        echo "Invalid email: $EMAIL" >&2
      fi
      [[ -t 0 ]] || die "--domain mode requires --email you@example.com."
      EMAIL=$(prompt_line "What is your owner email address?" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')
    done
    guide_dns_if_needed
  elif [[ $MODE == tailscale ]]; then
    local ts_info ts_dns ts_login
    ts_info=$(detect_tailscale_info)
    ts_dns=${ts_info%%|*}
    ts_login=${ts_info#*|}
    [[ $ts_info == *"|"* ]] || { ts_dns=""; ts_login=""; }
    if [[ -z $DOMAIN && -n $ts_dns ]]; then
      DOMAIN=$(normalize_domain "$ts_dns")
      echo "Detected Tailscale hostname: $DOMAIN"
    fi
    if [[ -z $EMAIL && -n $ts_login ]] && is_valid_email "$ts_login"; then
      EMAIL=$ts_login
      echo "Detected Tailscale login: $EMAIL"
    fi
    while [[ -z $DOMAIN ]] || ! is_valid_domain "$DOMAIN"; do
      [[ -t 0 ]] || die "--tailscale requires a Tailscale MagicDNS hostname (pass --domain <host>.<tailnet>.ts.net or sign in to Tailscale)."
      DOMAIN=$(normalize_domain "$(prompt_line "Tailscale MagicDNS hostname (e.g. host.tailnet.ts.net)" "$ts_dns")")
    done
    while [[ -z $EMAIL ]] || ! is_valid_email "$EMAIL"; do
      [[ -t 0 ]] || die "--tailscale requires --email matching your Tailscale login."
      EMAIL=$(prompt_line "Exact email on your Tailscale account" "$ts_login" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')
    done
  else
    if [[ -t 0 && $YES -eq 0 && $PORT == "4310" ]]; then
      PORT=$(prompt_line "Local port" "4310")
    fi
  fi

  [[ $PORT =~ ^[0-9]+$ ]] && ((PORT >= 1 && PORT <= 65535)) || die "--port must be between 1 and 65535."
}

render_env_content() {
  local auth_secret=$1
  local setup_token=$2
  local lines=""
  lines="# Generated by configure.sh --docker"$'\n'
  lines="${lines}BOTROOM_PORT=${PORT}"$'\n'
  if [[ $MODE == https ]]; then
    lines="${lines}BOTROOM_PUBLIC_ORIGIN=https://${DOMAIN}"$'\n'
    lines="${lines}BOTROOM_CONNECTION_MODE=https"$'\n'
    lines="${lines}BOTROOM_SETUP_MODE=token"$'\n'
    lines="${lines}BOTROOM_OWNER_LOGIN=${EMAIL}"$'\n'
    lines="${lines}BETTER_AUTH_SECRET=${auth_secret}"$'\n'
    lines="${lines}BOTROOM_SETUP_TOKEN=${setup_token}"$'\n'
  elif [[ $MODE == tailscale ]]; then
    lines="${lines}BOTROOM_PUBLIC_ORIGIN=https://${DOMAIN}"$'\n'
    lines="${lines}BOTROOM_CONNECTION_MODE=tailscale"$'\n'
    lines="${lines}BOTROOM_SETUP_MODE=tailscale"$'\n'
    lines="${lines}BOTROOM_OWNER_LOGIN=${EMAIL}"$'\n'
    lines="${lines}BETTER_AUTH_SECRET=${auth_secret}"$'\n'
  else
    lines="${lines}BOTROOM_CONNECTION_MODE=local"$'\n'
    lines="${lines}BOTROOM_SETUP_MODE=local"$'\n'
  fi
  printf '%s' "$lines"
}

render_caddyfile_content() {
  cat <<EOF
# Managed by configure.sh --docker
:14310 {
	reverse_proxy 127.0.0.1:${PORT}
}

${DOMAIN} {
	reverse_proxy 127.0.0.1:${PORT} {
		header_up -Tailscale-User-Login
	}
}
EOF
}

render_override_content() {
  cat <<'EOF'
# Managed by configure.sh --docker
services:
  proxy:
    ports:
      - '80:80'
      - '443:443'
      - '443:443/udp'
    command:
      - caddy
      - run
      - --config
      - /etc/caddy/Caddyfile
      - --adapter
      - caddyfile
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
      - caddy_config:/config

volumes:
  caddy_data:
  caddy_config:
EOF
}

remove_managed_file_if_present() {
  local path=$1
  if [[ -f $path ]] && head -n 1 "$path" | grep -q '^# Managed by configure\.sh --docker$'; then
    rm -f "$path"
  fi
}

wait_for_botroom() {
  local curl_args=(-fsS --max-time 2)
  if [[ -n $DOMAIN ]]; then
    curl_args+=(-H "Host: $DOMAIN")
  fi
  printf 'Waiting for Botroom on http://127.0.0.1:%s' "$PORT"
  local i
  for i in $(seq 1 60); do
    if curl "${curl_args[@]}" "http://127.0.0.1:${PORT}/api/access" >/dev/null 2>&1; then
      echo " ready."
      return 0
    fi
    printf '.'
    sleep 1
  done
  echo ""
  (cd "$WORK_DIR" && docker compose logs --tail=40 botroom >&2) || true
  die "Botroom did not respond on http://127.0.0.1:${PORT}/api/access within 60 seconds."
}

print_and_save_summary() {
  local setup_token=$1
  local origin="http://localhost:${PORT}"
  [[ $MODE == https || $MODE == tailscale ]] && origin="https://${DOMAIN}"

  local summary=""
  summary=$(cat <<EOF

============================================================
  Botroom (Docker Compose) is configured!
============================================================

Open Botroom at:
  ${origin}
EOF
)

  if [[ $MODE == https && -n $setup_token ]]; then
    summary="${summary}$(cat <<EOF


What to do next:
1. Open ${origin} in your browser.
2. When asked for your first-time setup code, paste this once:
     ${setup_token}
3. Create your owner password, connect a model in Settings > Models,
   and create your first bot.
4. After creating your owner account, lock down first-account setup:
     bash configure.sh --lock-setup
EOF
)"
  elif [[ $MODE == tailscale ]]; then
    summary="${summary}$(cat <<EOF


What to do next:
1. Forward Tailscale Serve to port ${PORT} on this host (if not already active):
     sudo tailscale serve --bg ${PORT}
2. Open ${origin} from a device signed in to your Tailscale account (${EMAIL}).
3. Create your owner password, connect a model in Settings > Models,
   and create your first bot.
EOF
)"
  else
    summary="${summary}$(cat <<EOF


What to do next:
1. Open ${origin} in your browser.
2. Create your owner account, connect a model in Settings > Models,
   and create your first bot.
EOF
)"
  fi

  if [[ $MODE == https && $PROXY_MODE == host ]]; then
    summary="${summary}$(cat <<EOF


Host reverse proxy (Caddy example for /etc/caddy/Caddyfile):
  ${DOMAIN} {
  	reverse_proxy 127.0.0.1:${PORT}
  }
EOF
)"
  fi

  summary="${summary}$(cat <<EOF


Useful commands (from ${WORK_DIR}):
  Status:   docker compose ps
  Logs:     docker compose logs -f botroom
  Update:   git pull --ff-only && docker compose up -d --build
  Stop:     docker compose down
  Summary:  ${SUMMARY_FILE}
EOF
)"

  write_private_file "$SUMMARY_FILE" "${summary}"$'\n'
  printf '%s\n\n' "$summary"
}

main() {
  parse_args "$@"
  [[ -n $SUMMARY_FILE ]] || SUMMARY_FILE="$WORK_DIR/install-summary.txt"

  if ((LOCK_SETUP == 1)); then
    run_lock_setup
    return 0
  fi

  collect_interactive

  local env_path="$WORK_DIR/.env"
  local write_env=1
  if [[ -f $env_path && $FORCE_ENV -eq 0 ]]; then
    if [[ -t 0 && $YES -eq 0 ]]; then
      if ! prompt_yes_no "$env_path already exists. Overwrite it?" 0; then
        write_env=0
        echo "Keeping existing $env_path."
      fi
    else
      write_env=0
      echo "Keeping existing $env_path (pass --force-env to overwrite)."
    fi
  fi

  local auth_secret=""
  local setup_token=""
  if ((write_env == 1)); then
    if [[ $MODE == https || $MODE == tailscale ]]; then
      auth_secret=$(random_hex_32)
    fi
    if [[ $MODE == https ]]; then
      setup_token=$(random_hex_32)
    fi
  elif [[ -f $env_path ]]; then
    setup_token=$(grep '^BOTROOM_SETUP_TOKEN=' "$env_path" | tail -n 1 | cut -d= -f2- || true)
  fi

  local origin="http://localhost:${PORT}"
  [[ $MODE == https || $MODE == tailscale ]] && origin="https://${DOMAIN}"

  local mode_label="$MODE"
  if [[ $MODE == https ]]; then
    mode_label="https (${PROXY_MODE} Caddy)"
  fi

  echo ""
  echo "Configuration summary:"
  echo "  Mode:        ${mode_label}"
  echo "  Address:     ${origin}"
  echo "  Host port:   127.0.0.1:${PORT}"
  [[ -n $EMAIL ]] && echo "  Owner email: ${EMAIL}"
  echo "  Directory:   ${WORK_DIR}"
  echo ""

  local start_now=1
  if ((WRITE_ONLY == 1)); then
    start_now=0
  elif [[ -t 0 && $YES -eq 0 ]]; then
    if ! prompt_yes_no "Write config and start Docker Compose now?" 1; then
      start_now=0
    fi
  fi

  if ((write_env == 1)); then
    write_private_file "$env_path" "$(render_env_content "$auth_secret" "$setup_token")"
    echo "Wrote $env_path (mode 0600)."
  fi

  if [[ $MODE == https && $PROXY_MODE == docker ]]; then
    write_public_file "$WORK_DIR/Caddyfile" "$(render_caddyfile_content)"
    write_public_file "$WORK_DIR/compose.override.yaml" "$(render_override_content)"
    echo "Wrote $WORK_DIR/Caddyfile and $WORK_DIR/compose.override.yaml."
  else
    remove_managed_file_if_present "$WORK_DIR/Caddyfile"
    remove_managed_file_if_present "$WORK_DIR/compose.override.yaml"
  fi

  if ((start_now == 0)); then
    print_and_save_summary "$setup_token"
    echo "Config saved. Start when ready: docker compose up -d --build"
    return 0
  fi

  check_docker_ready
  echo "Building and starting Botroom with Docker Compose..."
  (cd "$WORK_DIR" && docker compose up -d --build)
  wait_for_botroom
  print_and_save_summary "$setup_token"
}

main "$@"
