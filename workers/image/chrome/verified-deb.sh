#!/bin/bash
# Checks the pinned Google Chrome package for one architecture against Google's signature, and writes it to <out>.
# Run by the Containerfile's chrome-deb stage (D-497, D-629).
#
# This folder holds Google's apt index as it was when the version was pinned: InRelease (signed by Google), the Packages
# file for each architecture and Google's public key. The package itself carries no signature of its own (it has no
# _gpgbuilder member), so the chain is: Google's signature on InRelease, InRelease's SHA-256 of the Packages file, and
# that file's SHA-256 of the package. Because the index is kept here, the check still works after Google's live index
# moves on to a newer Chrome.
#
# The package comes from this folder when the release carries Botroom's copy (chrome-deb.sh fetch), or else from
# Google's pool, where Google keeps old builds. Either way it must match the hash in the signed index.
#
# usage: verified-deb.sh <this folder> <version> <primary key fingerprint> <arch> <out>
set -euo pipefail
dir=$1 version=$2 key=$3 arch=$4 out=$5
fail() { echo "chrome: $*" >&2; exit 1; }
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d ' ' -f 1; }
cd "$dir"
# sqv writes the verified text to a new file and refuses one that exists.
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
verified="$work/Release"

# 1. Google's signature. sqv is the verifier Debian 13's apt uses. It prints the certificate that signed, and accepts a
# signature made while the signing subkey was valid, so an older pin still verifies after Google renews its subkey.
signer=$(sqv --keyring linux_signing_key.pub --cleartext --output "$verified" InRelease) \
  || fail "Google's signature on chrome/InRelease does not verify"
[ "$signer" = "$key" ] || fail "chrome/InRelease is signed by ${signer:-nobody}, not by the pinned key $key"

# 2. The Packages file is the one the signed index names, read from the verified text only.
want=$(awk -v file="main/binary-$arch/Packages" '/^[^ ]/ { sha = ($1 == "SHA256:") } sha && $3 == file { print $1 }' "$verified")
[ -n "$want" ] || fail "the signed index lists no Packages file for $arch"
[ -f "Packages-$arch" ] || fail "chrome/Packages-$arch is missing; pin the version again with workers/image/chrome/chrome-deb.sh pin $version"
[ "$(sha256 "Packages-$arch")" = "$want" ] || fail "chrome/Packages-$arch is not the file Google's signed index names"

# 3. The pinned version, its hash and its path in Google's pool.
read -r sum path < <(awk -v RS= -v version="$version" '{
  package = v = sha = file = ""
  n = split($0, lines, "\n")
  for (i = 1; i <= n; i++) {
    split(lines[i], kv, ": ")
    if (kv[1] == "Package") package = kv[2]; else if (kv[1] == "Version") v = kv[2]
    else if (kv[1] == "SHA256") sha = kv[2]; else if (kv[1] == "Filename") file = kv[2]
  }
  if (package == "google-chrome-stable" && v == version) print sha, file
}' "Packages-$arch") || true
[ -n "${sum:-}" ] && [ -n "${path:-}" ] \
  || fail "google-chrome-stable $version is not in chrome/Packages-$arch; pin it with workers/image/chrome/chrome-deb.sh pin $version"

# 4. The package: Botroom's copy when the release carries it, otherwise Google's pool.
deb="google-chrome-stable_${version}_${arch}.deb"
if [ -f "$deb" ]; then
  from="Botroom's copy in chrome/"
  cp "$deb" "$out.part"
else
  from="https://dl.google.com/linux/chrome/deb/$path"
  curl -fsSL --retry 3 -o "$out.part" "$from" \
    || fail "$deb is not in chrome/ and Google's pool did not serve it; stage Botroom's copy with workers/image/chrome/chrome-deb.sh fetch $arch"
fi
[ "$(sha256 "$out.part")" = "$sum" ] || { rm -f "$out.part"; fail "$deb from $from does not match the SHA-256 in Google's signed index"; }
mv "$out.part" "$out"
echo "chrome: google-chrome-stable $version ($arch) from $from, signed by $key, sha256 $sum" >&2
