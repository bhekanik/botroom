#!/bin/bash
# Builds the bot computer image from workers/image (D-849, D-851). `npm run build:computer-image` and
# setup-linux-host.sh both run this, as the account that builds and runs the image.
#
#   bash workers/host/build-computer-image.sh [tag]        (default: localhost/botroom-computer:latest)
#
# The image packs the browse extension with this host's own key, and a CRX's id comes from the key that signs it. The key
# is made here the first time, in a file only this account can read, and never replaced, so the extension's id stays the
# same across rebuilds on this host; another host has its own key and its own id. The key reaches the build only as a
# Podman build secret: it is in no image layer, no build argument and not in the build context.
# BOTROOM_BROWSE_EXTENSION_KEY names another key file; PODMAN names another podman.
set -euo pipefail

die() { echo "build-computer-image: $*" >&2; exit 1; }
TAG=${1:-localhost/botroom-computer:latest}
[[ $TAG =~ ^[a-z0-9][a-z0-9._/:-]{0,199}$ ]] || die "not a local image reference: $TAG"
PODMAN=${PODMAN:-podman}
CONTEXT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../image" && pwd -P)
KEY=${BOTROOM_BROWSE_EXTENSION_KEY:-${XDG_CONFIG_HOME:-$HOME/.config}/botroom/browse-extension.pem}
[[ $KEY == /* ]] || die "the key file must be an absolute path: $KEY"
KEY_DIR=$(dirname "$KEY")
# The key must never be in the build context, where a COPY could put it in a layer. Checked before anything is made.
key_dir_real=$KEY_DIR
[[ -d $KEY_DIR ]] && key_dir_real=$(cd "$KEY_DIR" && pwd -P)
[[ $key_dir_real/ != "$CONTEXT"/* ]] || die "$KEY is inside the build context $CONTEXT"

if [[ ! -e $KEY && ! -L $KEY ]]; then
  ( umask 077 && mkdir -p "$KEY_DIR" )
  # mktemp makes the file 0600. `ln` refuses an existing name, so a key another run made first is kept, not replaced.
  made=$(mktemp "$KEY_DIR/.browse-extension.XXXXXX")
  trap 'rm -f "$made"' EXIT
  openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$made" 2>/dev/null || die "openssl could not make a key"
  if ln "$made" "$KEY" 2>/dev/null; then echo "build-computer-image: made this host's browse extension key at $KEY" >&2; fi
  rm -f "$made"; trap - EXIT
fi

# The key must be this account's own regular file, readable by nobody else.
[[ -f $KEY && ! -L $KEY ]] || die "$KEY is not a regular file"
[[ -O $KEY ]] || die "$KEY does not belong to this account"
mode=$(ls -ld "$KEY" | cut -c1-10)
[[ $mode == -rw------- || $mode == -r-------- ]] || die "$KEY must be readable by this account only (chmod 600), not $mode"

# The id is computed here as well, so the image can carry it in a label; the build computes it again from the secret
# and fails if the two differ.
ID=$(openssl pkey -in "$KEY" -pubout -outform DER | openssl dgst -sha256 | sed 's/^.*= *//' | cut -c1-32 | tr 0-9a-f a-p)
[[ $ID =~ ^[a-p]{32}$ ]] || die "could not read an extension id from $KEY"

ROOT=$(cd "$CONTEXT/../.." && pwd -P)
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
cp -R "$CONTEXT" "$STAGE/image"
CONTEXT=$STAGE/image
if [[ -f $ROOT/botroom-cli.tgz ]]; then
  cp "$ROOT/botroom-cli.tgz" "$CONTEXT/botroom-cli.tgz"
elif [[ -f $ROOT/scripts/build-cli.ts ]]; then
  node "$ROOT/scripts/build-cli.ts" > "$CONTEXT/botroom-cli.tgz"
else
  die "The CLI package is missing. Update the Botroom helper and retry."
fi
BASE_IMAGE=''
if [[ ${BOTROOM_COMPUTER_BASE_IMAGE:-} == auto ]]; then
  DEFAULT_BASE_IMAGE=${BOTROOM_COMPUTER_BASE_IMAGE_DEFAULT:-}
  if [[ -n $DEFAULT_BASE_IMAGE ]]; then
    if "$PODMAN" image exists "$DEFAULT_BASE_IMAGE" >/dev/null 2>&1; then
      BASE_IMAGE=$DEFAULT_BASE_IMAGE
    else
      echo "build-computer-image: checking prebuilt base image $DEFAULT_BASE_IMAGE..." >&2
      if "$PODMAN" pull "$DEFAULT_BASE_IMAGE"; then
        BASE_IMAGE=$DEFAULT_BASE_IMAGE
      else
        echo "build-computer-image: prebuilt base image unavailable, building locally..." >&2
      fi
    fi
  fi
elif [[ -n ${BOTROOM_COMPUTER_BASE_IMAGE:-} && ${BOTROOM_COMPUTER_BASE_IMAGE} != local ]]; then
  BASE_IMAGE=$BOTROOM_COMPUTER_BASE_IMAGE
fi

if [[ -n $BASE_IMAGE ]]; then
  [[ $BASE_IMAGE =~ ^[a-zA-Z0-9][a-zA-Z0-9._/:@-]{0,240}$ ]] || die "invalid BOTROOM_COMPUTER_BASE_IMAGE: $BASE_IMAGE"
  TMP_FILE=$STAGE/Containerfile
  awk 'BEGIN{emit=0} /^FROM base AS final/{print "FROM '"$BASE_IMAGE"' AS final"; emit=1; next} emit{print}' "$CONTEXT/Containerfile" > "$TMP_FILE"
  grep -q '^FROM ' "$TMP_FILE" || die "could not derive thin Containerfile from base stage"
  "$PODMAN" build --file "$TMP_FILE" --secret "id=browse-extension-key,src=$KEY" --build-arg "BROWSE_EXTENSION_ID=$ID" --tag "$TAG" "$CONTEXT"
else
  "$PODMAN" build --secret "id=browse-extension-key,src=$KEY" --build-arg "BROWSE_EXTENSION_ID=$ID" --tag "$TAG" "$CONTEXT"
fi
if [[ ${BOTROOM_PRUNE_BUILD_CACHE:-0} == 1 ]]; then
  "$PODMAN" image prune -f >/dev/null 2>&1 || true
fi
echo "build-computer-image: $TAG carries the browse extension $ID" >&2
