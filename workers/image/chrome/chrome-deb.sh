#!/bin/bash
# Pins a Google Chrome version for the bot image, and stages Botroom's copy of its packages into a release (D-629).
#
#   chrome-deb.sh pin <version>     A Chrome bump: captures Google's signed index for <version> into this folder,
#                                   downloads both packages, checks them against it, keeps them as assets of the GitHub
#                                   release chrome-<version>, and sets CHROME_VERSION in the Containerfile. Review the
#                                   diff and open a PR; the image build checks Google's signature (verified-deb.sh).
#   chrome-deb.sh fetch [arch...]   Before a host release is packed: puts Botroom's copy of the pinned package for each
#                                   architecture (amd64 and arm64 by default) into this folder, so the build installs it
#                                   and needs nothing from Google that day. Needs `gh` signed in to the repository; falls
#                                   back to Google's pool. The packages are never committed (.gitignore).
#
# Version strings are the package version in Google's index, for example 157.0.8103.78-1.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
containerfile="$here/../Containerfile"
google=https://dl.google.com/linux/chrome/deb
archs=(amd64 arm64)
detect_repo() {
  if [ -n "${BOTROOM_REPO:-}" ]; then
    printf '%s\n' "$BOTROOM_REPO"
    return
  fi
  local origin
  origin=$(git -C "$here" remote get-url origin 2>/dev/null || true)
  case "$origin" in
    git@github.com:*.git) printf '%s\n' "${origin#git@github.com:}" | sed 's/\.git$//' ;;
    https://github.com/*.git) printf '%s\n' "${origin#https://github.com/}" | sed 's/\.git$//' ;;
    https://github.com/*) printf '%s\n' "${origin#https://github.com/}" ;;
    *) printf '%s\n' "" ;;
  esac
}
repo=$(detect_repo)
fail() { echo "chrome-deb: $*" >&2; exit 1; }
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d ' ' -f 1; }
# The SHA-256 of google-chrome-stable <version> in a Packages file, or nothing.
listed() {
  awk -v RS= -v version="$2" '{
    package = v = sha = ""
    n = split($0, lines, "\n")
    for (i = 1; i <= n; i++) {
      split(lines[i], kv, ": ")
      if (kv[1] == "Package") package = kv[2]; else if (kv[1] == "Version") v = kv[2]; else if (kv[1] == "SHA256") sha = kv[2]
    }
    if (package == "google-chrome-stable" && v == version) print sha
  }' "$1"
}
deb() { echo "google-chrome-stable_$1_$2.deb"; }
release() { echo "chrome-$1"; }

pin() {
  local version=$1 arch sum
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+-[0-9]+$ ]] || fail "give the package version, for example 157.0.8103.78-1"
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  curl -fsSL -o "$tmp/InRelease" "$google/dists/stable/InRelease"
  curl -fsSL -o "$tmp/linux_signing_key.pub" https://dl.google.com/linux/linux_signing_key.pub
  for arch in "${archs[@]}"; do
    curl -fsSL -o "$tmp/Packages-$arch" "$google/dists/stable/main/binary-$arch/Packages"
    sum=$(listed "$tmp/Packages-$arch" "$version")
    # Google's index lists only the newest stable build, so a version can be pinned only while it is the current one.
    [ -n "$sum" ] || fail "Google's index lists google-chrome-stable $(awk -v RS= '/Package: google-chrome-stable\n/' "$tmp/Packages-$arch" | sed -n 's/^Version: //p') for $arch, not $version"
    curl -fsSL -o "$tmp/$(deb "$version" "$arch")" "$google/pool/main/g/google-chrome-stable/$(deb "$version" "$arch")"
    [ "$(sha256 "$tmp/$(deb "$version" "$arch")")" = "$sum" ] || fail "$(deb "$version" "$arch") does not match Google's index"
  done
  [ -n "$repo" ] || fail "set BOTROOM_REPO=<owner/repo> or run inside a GitHub clone to publish Chrome release assets"
  # Botroom's copy: release assets on the repository, read by `fetch`. An existing release keeps its assets.
  if gh release view --repo "$repo" "$(release "$version")" >/dev/null 2>&1; then
    echo "chrome-deb: GitHub release $(release "$version") already exists; its assets are kept" >&2
  else
    gh release create --repo "$repo" "$(release "$version")" --latest=false --title "Google Chrome $version for the bot image" \
      --notes "Botroom's copy of google-chrome-stable $version (amd64, arm64), as Google's signed apt index listed it when it was pinned. Checked against that index by workers/image/chrome/verified-deb.sh (D-629). Not a Botroom release." \
      "$tmp/$(deb "$version" amd64)" "$tmp/$(deb "$version" arm64)"
  fi
  cp "$tmp/InRelease" "$tmp/linux_signing_key.pub" "$tmp"/Packages-* "$here/"
  sed -i.bak "s/^ARG CHROME_VERSION=.*/ARG CHROME_VERSION=$version/" "$containerfile" && rm -f "$containerfile.bak"
  echo "chrome-deb: pinned $version. Build the image on amd64 and arm64, then open a PR with the diff." >&2
}

fetch() {
  local version arch file sum
  version=$(sed -n 's/^ARG CHROME_VERSION=//p' "$containerfile")
  [ $# -gt 0 ] || set -- "${archs[@]}"
  for arch in "$@"; do
    file=$(deb "$version" "$arch")
    sum=$(listed "$here/Packages-$arch" "$version")
    [ -n "$sum" ] || fail "chrome/Packages-$arch does not list $version; pin it first"
    if [ -f "$here/$file" ] && [ "$(sha256 "$here/$file")" = "$sum" ]; then echo "chrome-deb: $file already here" >&2; continue; fi
    rm -f "$here/$file"
    if [ -n "$repo" ] && command -v gh >/dev/null 2>&1; then
      gh release download --repo "$repo" "$(release "$version")" --pattern "$file" --dir "$here" 2>/dev/null \
        || { echo "chrome-deb: no mirrored copy of $file on GitHub; taking Google's pool" >&2
             curl -fsSL -o "$here/$file" "$google/pool/main/g/google-chrome-stable/$file"; }
    else
      echo "chrome-deb: downloading $file from Google's pool" >&2
      curl -fsSL -o "$here/$file" "$google/pool/main/g/google-chrome-stable/$file"
    fi
    [ "$(sha256 "$here/$file")" = "$sum" ] || { rm -f "$here/$file"; fail "$file does not match chrome/Packages-$arch"; }
    echo "chrome-deb: $file ($sum)" >&2
  done
}

case "${1:-}" in
  pin) [ $# -eq 2 ] || fail "usage: chrome-deb.sh pin <version>"; pin "$2" ;;
  fetch) shift; fetch "$@" ;;
  *) fail "usage: chrome-deb.sh pin <version> | fetch [arch...]" ;;
esac
