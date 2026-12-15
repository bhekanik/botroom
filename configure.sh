#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)

die() {
  echo "" >&2
  echo "Error: $*" >&2
  exit 1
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

ensure_node24() {
  if command -v node >/dev/null 2>&1; then
    local major
    major=$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)
    if [[ $major =~ ^[0-9]+$ ]] && ((major >= 24)); then
      return 0
    fi
  fi

  local pm
  pm=$(detect_pkg_manager)
  if ! command -v curl >/dev/null 2>&1 || ! command -v xz >/dev/null 2>&1; then
    echo "Preparing setup tools (curl, xz)..."
    if [[ $pm == apt-get ]]; then
      export DEBIAN_FRONTEND=noninteractive
      apt-get update
      apt-get install -y curl ca-certificates xz-utils
    elif [[ $pm == dnf ]]; then
      dnf install -y curl ca-certificates xz
    else
      pacman -Sy --noconfirm --needed curl ca-certificates xz
    fi
  fi

  echo "Installing Node.js 24..."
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

  if [[ -t 1 ]]; then
    curl -fL --progress-bar "https://nodejs.org/dist/latest-v24.x/$file" -o "$tmp/$file"
  else
    curl -fsSL "https://nodejs.org/dist/latest-v24.x/$file" -o "$tmp/$file"
  fi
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
}

ensure_clack() {
  if [[ -f "$SCRIPT_DIR/node_modules/@clack/prompts/dist/index.mjs" ]]; then
    return 0
  fi

  local cache_dir=/tmp/botroom-configure-ui
  if [[ -f "$cache_dir/node_modules/@clack/prompts/dist/index.mjs" ]]; then
    export BOTROOM_CLACK_DIR="$cache_dir"
    return 0
  fi

  local ver
  ver=$(node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).dependencies['@clack/prompts'] || '1.9.0'" "$SCRIPT_DIR/package.json")
  echo "Loading interactive setup UI..."
  mkdir -p "$cache_dir"
  npm install --no-save --no-audit --no-fund --ignore-scripts --loglevel=error --prefix "$cache_dir" "@clack/prompts@$ver"
  export BOTROOM_CLACK_DIR="$cache_dir"
}

run_local_foreground() {
  if ! command -v node >/dev/null 2>&1; then
    die "Node.js 24 or newer is required for a local foreground run. Install Node.js 24 from https://nodejs.org/en/download (or choose Docker Compose instead)."
  fi
  local major
  major=$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)
  if ! [[ $major =~ ^[0-9]+$ ]] || ((major < 24)); then
    die "Node.js 24 or newer is required (found $(node -v 2>/dev/null || echo unknown)). Install Node.js 24 from https://nodejs.org/en/download (or choose Docker Compose instead)."
  fi

  echo ""
  echo "Setting up Botroom for a local foreground run..."
  (cd "$SCRIPT_DIR" && node "$SCRIPT_DIR/scripts/setup.ts")

  if [[ -t 0 ]]; then
    printf '\nStart Botroom now in this terminal? [Y/n]: ' >&2
    local answer=""
    IFS= read -r answer || return 0
    answer=$(printf '%s' "$answer" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')
    if [[ -z $answer || $answer == y || $answer == yes ]]; then
      cd "$SCRIPT_DIR"
      exec npm start
    fi
  fi
}

choose_install_target() {
  local os_name
  os_name=$(uname -s)
  echo "" >&2
  echo "=== Botroom Setup ===" >&2
  echo "" >&2
  echo "How do you want to run Botroom?" >&2
  if [[ $os_name == Darwin ]]; then
    echo "  1) Docker Compose — runs in the background (recommended on Mac)" >&2
    echo "  2) Local foreground run — quick test in this terminal (stops on Ctrl+C)" >&2
    while true; do
      printf 'Choose 1-2 [1]: ' >&2
      local choice=""
      IFS= read -r choice || die "Setup cancelled."
      [[ -n $choice ]] || choice=1
      case $choice in
        1) printf 'docker'; return 0 ;;
        2) printf 'foreground'; return 0 ;;
        *) echo "Enter 1 or 2." >&2 ;;
      esac
    done
  else
    echo "  1) Standalone Linux service (systemd) — recommended on a VPS or Linux VM" >&2
    echo "  2) Docker Compose — containers, no Node.js needed on the host" >&2
    echo "  3) Local foreground run — quick test in this terminal (stops on Ctrl+C)" >&2
    while true; do
      printf 'Choose 1-3 [1]: ' >&2
      local choice=""
      IFS= read -r choice || die "Setup cancelled."
      [[ -n $choice ]] || choice=1
      case $choice in
        1) printf 'standalone'; return 0 ;;
        2) printf 'docker'; return 0 ;;
        3) printf 'foreground'; return 0 ;;
        *) echo "Enter 1, 2, or 3." >&2 ;;
      esac
    done
  fi
}

main() {
  local want_help=0 write_only=0 target=""
  local passthrough=()
  for arg in "$@"; do
    case $arg in
      --docker) target=docker ;;
      --standalone|--systemd) target=standalone ;;
      --foreground|--local-run) target=foreground ;;
      --lock-setup|--caddy-docker|--caddy-host|--dir)
        [[ -n $target ]] || target=docker
        passthrough+=("$arg")
        ;;
      -h|--help) want_help=1; passthrough+=("$arg") ;;
      --write-only) write_only=1; passthrough+=("$arg") ;;
      *) passthrough+=("$arg") ;;
    esac
  done

  if [[ -z $target && $want_help -eq 0 && $write_only -eq 0 ]]; then
    if [[ -t 0 ]]; then
      target=$(choose_install_target)
    elif [[ $(uname -s) == Darwin ]]; then
      target=docker
    else
      target=standalone
    fi
  fi

  if [[ $target == docker ]]; then
    if ((${#passthrough[@]} > 0)); then
      exec bash "$SCRIPT_DIR/scripts/docker-configure.sh" "${passthrough[@]}"
    else
      exec bash "$SCRIPT_DIR/scripts/docker-configure.sh"
    fi
  fi

  if [[ $target == foreground ]]; then
    run_local_foreground
    return 0
  fi

  if ((want_help == 0 && write_only == 0 && EUID != 0)); then
    if [[ -t 0 ]] && command -v sudo >/dev/null 2>&1; then
      echo "Standalone Linux service setup needs sudo; elevating..."
      if ((${#passthrough[@]} > 0)); then
        exec sudo bash "$SCRIPT_DIR/configure.sh" --standalone "${passthrough[@]}"
      else
        exec sudo bash "$SCRIPT_DIR/configure.sh" --standalone
      fi
    fi
    die "Please run standalone Linux setup with sudo:\n  sudo bash configure.sh --standalone\nOr run Docker setup without sudo:\n  bash configure.sh --docker"
  fi

  ensure_node24
  ensure_clack
  if ((${#passthrough[@]} > 0)); then
    exec node -- "$SCRIPT_DIR/scripts/configure.ts" "${passthrough[@]}"
  else
    exec node -- "$SCRIPT_DIR/scripts/configure.ts"
  fi
}

main "$@"
