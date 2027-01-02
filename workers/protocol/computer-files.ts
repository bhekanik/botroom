import { basename } from 'node:path';

export const COMPUTER_FILE_BYTES = 25 * 1024 * 1024;
export const COMPUTER_FILE_RESULT_BYTES = Math.ceil(COMPUTER_FILE_BYTES / 3) * 4 + 4096;
export const PERSONAL_PROFILE_CAPABILITY = 'protocol:personal_profile_v1';
export const COMPUTER_FILES_CAPABILITY = 'computer:files';
export const COMPUTER_HOME_CLEAR_CAPABILITY = 'computer:home-clear';
export const COMPUTER_HOME_MOVE_CAPABILITY = 'computer:home-move';
export const COMPUTER_FILE_CHUNK_BYTES = 36 * 1024;

export function computerFilePath(input: unknown): string {
  if (
    typeof input !== 'string' ||
    !input ||
    Buffer.byteLength(input) > 1000 ||
    /[\x00-\x1f\x7f\\]/.test(input)
  ) {
    throw new Error('invalid_computer_file_path');
  }
  const path = input.startsWith('~/')
    ? input.slice(2)
    : input.startsWith('/home/botroom/')
      ? input.slice(14)
      : input;
  if (
    path.startsWith('/') ||
    path.split('/').some((part) => !part || part === '..' || part === '.')
  ) {
    throw new Error('invalid_computer_file_path');
  }
  return path;
}

export function computerFileName(path: string): string {
  const name = basename(path)
    .normalize('NFC')
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\- ]+/, '')
    .trim();
  return name || 'download.bin';
}

export const READ_COMPUTER_FILE = `set -eu
root=$(realpath -e -- "$1")
path=$2
[ -f "$root/$path" ] || exit 44
exec 3< "$root/$path"
actual=$(readlink -f -- /proc/self/fd/3)
case "$actual" in "$root"/*) ;; *) exit 45 ;; esac
[ -f /proc/self/fd/3 ] || exit 44
size=$(stat -L -c %s -- /proc/self/fd/3)
[ "$size" -le "$3" ] || exit 46
printf '%s\\n' "$size"
head -c "$(($3 + 1))" <&3
[ "$(stat -L -c %s -- /proc/self/fd/3)" = "$size" ] || exit 47
`;

export const WRITE_COMPUTER_FILE = `set -eu
umask 077
root=$(realpath -e -- "$1")
[ ! -L "$root/inbox" ] || exit 45
mkdir -p -- "$root/inbox"
exec 3< "$root/inbox"
[ "$(readlink -f -- /proc/self/fd/3)" = "$root/inbox" ] || exit 45
cd /proc/self/fd/3
name=$2
expected=$3
if [ -e "$name" ] || [ -L "$name" ]; then
  [ ! -L "$name" ] && [ -f "$name" ] || exit 48
  actual=$(sha256sum -- "$name")
  [ "$(stat -c %s -- "$name")" = "$4" ] && [ "\${actual%% *}" = "$expected" ] || exit 48
  exit 0
fi
temporary=$(mktemp .botroom-inbox-XXXXXXXX)
trap 'rm -f -- "$temporary"' EXIT HUP INT TERM
cat > "$temporary"
actual=$(sha256sum -- "$temporary")
[ "$(stat -c %s -- "$temporary")" = "$4" ] && [ "\${actual%% *}" = "$expected" ] || exit 47
[ "$(readlink -f -- /proc/self/fd/3)" = "$root/inbox" ] || exit 45
ln -T -- "$temporary" "$name" || exit 48
`;
