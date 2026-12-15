export const COMPUTER_PERSON_SHELL_CAPABILITY = 'computer:person-shell-4';
const REMOVED = [
  'BASH_ENV',
  'ENV',
  'SSH_CLIENT',
  'SSH2_CLIENT',
  'SSH_CONNECTION',
  'SSH_TTY',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_CACHE_HOME',
  'XDG_STATE_HOME',
  'CURL_HOME',
];
export const PERSON_SHELL = ['/usr/bin/env', ...REMOVED.flatMap((name) => ['-u', name])];
export const PERSON_COMMAND = [
  '/bin/sh',
  '-c',
  [
    'd=$(/usr/bin/mktemp -d /tmp/botroom-person.XXXXXXXX) && cd "$d" && : >.curlrc || exit 125',
    'BOTROOM_BOT_HOME="$HOME" HOME="$d" /bin/sh -c "$1" </dev/null; s=$?',
    'cd / && /bin/rm -rf "$d"; exit "$s"',
  ].join('\n'),
  'botroom-person',
];
