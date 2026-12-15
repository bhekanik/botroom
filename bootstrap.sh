#!/usr/bin/env bash
set -euo pipefail

REPO_URL="${BOTROOM_REPO_URL:-https://github.com/bhekanik/botroom.git}"
INSTALL_DIR="${BOTROOM_DIR:-$HOME/botroom}"

die() {
  echo "" >&2
  echo "Error: $*" >&2
  exit 1
}

ensure_git() {
  if command -v git >/dev/null 2>&1; then
    return 0
  fi

  echo "Installing Git..."
  if [[ $(uname -s) == Darwin ]]; then
    die "Git is required. Run 'xcode-select --install' on macOS, then retry."
  fi

  local sudo_prefix=""
  if ((EUID != 0)); then
    command -v sudo >/dev/null 2>&1 || die "Git is not installed and sudo is unavailable. Install git first, then retry."
    sudo_prefix="sudo"
  fi

  if command -v apt-get >/dev/null 2>&1; then
    $sudo_prefix env DEBIAN_FRONTEND=noninteractive apt-get update
    $sudo_prefix env DEBIAN_FRONTEND=noninteractive apt-get install -y git ca-certificates
  elif command -v dnf >/dev/null 2>&1; then
    $sudo_prefix dnf install -y git ca-certificates
  elif command -v pacman >/dev/null 2>&1; then
    $sudo_prefix pacman -Sy --noconfirm --needed git ca-certificates
  else
    die "Git is not installed. Install git using your system package manager, then retry."
  fi
}

main() {
  ensure_git

  if [[ -d "$INSTALL_DIR/.git" ]]; then
    echo "Updating existing Botroom checkout in $INSTALL_DIR..."
    git -C "$INSTALL_DIR" pull --ff-only
  elif [[ -e "$INSTALL_DIR" ]]; then
    die "$INSTALL_DIR already exists and is not a Botroom git checkout. Set BOTROOM_DIR=/path/to/botroom to choose another folder."
  else
    echo "Cloning Botroom into $INSTALL_DIR..."
    git clone "$REPO_URL" "$INSTALL_DIR"
  fi

  cd "$INSTALL_DIR"
  if [[ -t 0 ]]; then
    exec bash "$INSTALL_DIR/configure.sh" "$@"
  elif [[ -r /dev/tty ]]; then
    exec bash "$INSTALL_DIR/configure.sh" "$@" </dev/tty
  else
    exec bash "$INSTALL_DIR/configure.sh" "$@"
  fi
}

main "$@"
