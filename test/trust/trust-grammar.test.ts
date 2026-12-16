import test from 'node:test';
import assert from 'node:assert/strict';
import { shellCrossing } from '../../server/computers/computer-access.ts';

const READ = "curl -q --noproxy '*'";
const SEND = 'curl -q';
const URL = 'https://api.example.com/items';
const read = (
  hosts: string[],
  methods = ['GET'],
  paths = hosts.map((_, i) => (i ? '/' : '/items')),
  hasQuery = false,
) => ({ sink: 'net.read', hosts, methods, paths, hasQuery });
const send = (hosts: string[], methods = ['POST']) => ({ sink: 'net.send', hosts, methods });
const LOCAL = { sink: 'local_read', proven: true };
const NOT_A_READ = { sink: 'local_read', proven: false };
const OPAQUE_READ = { sink: 'net.read', opaque: true };
const OPAQUE_SEND = { sink: 'net.send', opaque: true };
const UNSHOWN_SEND = { sink: 'net.send', opaque: true, unshown: true };
const OPAQUE = 'opaque, no destination';

const GRAMMARS = {
  'networkDestinations: a literal curl -q GET or HEAD to at most three exact hosts': [
    [`${READ} ${URL}`, read(['api.example.com'])],
    [`curl --disable --noproxy '*' ${URL}`, read(['api.example.com'])],
    [`${READ} "${URL}"`, read(['api.example.com'])],
    [`${READ} --url ${URL}`, read(['api.example.com'])],
    [`${READ} --url=${URL}`, read(['api.example.com'])],
    [
      `${READ} ${URL} https://b.example.com https://c.example.com`,
      read(['api.example.com', 'b.example.com', 'c.example.com']),
    ],
    [`${READ} '${URL}?page=2'`, read(['api.example.com'], ['GET'], ['/items'], true)],
    [`${READ} -I ${URL}`, read(['api.example.com'], ['HEAD'])],
    [`${READ} --head ${URL}`, read(['api.example.com'], ['HEAD'])],
    [`${READ} -X HEAD ${URL}`, read(['api.example.com'], ['HEAD'])],
    [`${READ} -X GET ${URL}`, read(['api.example.com'])],
    [`${READ} --request=HEAD ${URL}`, read(['api.example.com'], ['HEAD'])],
    [`${READ} -sSfiGvgN ${URL}`, read(['api.example.com'])],
    [
      `${READ} --silent --show-error --fail --fail-with-body --include --get --verbose --globoff --no-buffer --compressed --http1.1 --http2 --no-progress-meter ${URL}`,
      read(['api.example.com']),
    ],
    [`${READ} -H 'Accept: application/json' ${URL}`, read(['api.example.com'])],
    [`${READ} -A botroom ${URL}`, read(['api.example.com'])],
    [`${READ} -u name:value ${URL}`, read(['api.example.com'])],
    [`${READ} -m 5 ${URL}`, read(['api.example.com'])],
    [`${READ} --range 0-99 ${URL}`, read(['api.example.com'])],
    [`curl ${URL}`, OPAQUE_READ, 'no -q, so ~/.curlrc applies'],
    [`curl -q ${URL}`, OPAQUE_READ, "no --noproxy '*'"],
    [`curl --noproxy '*' -q ${URL}`, OPAQUE_READ, '-q not first'],
    [`curl -q --noproxy=* ${URL}`, OPAQUE_READ, 'unquoted glob'],
    [`curl -q --noproxy example.com ${URL}`, OPAQUE_READ, "--noproxy other than '*'"],
    [`curl -q --noproxy '' ${URL}`, OPAQUE_READ, 'empty --noproxy'],
    [`${READ} https://api.example.com:8443/items`, OPAQUE_READ, 'explicit port'],
    [`${READ} https://name:value@api.example.com/items`, OPAQUE_READ, 'credentials in the URL'],
    [`${READ} https://api.example.com./items`, OPAQUE_READ, 'trailing dot'],
    [`${READ} http://api.example.com/items`, OPAQUE_READ, 'plain http'],
    [`${READ} https://10.0.0.1/`, OPAQUE_READ, 'address, not a name'],
    [`${READ} https://localhost/`, OPAQUE_READ, 'single-label name'],
    [`${READ} -H @headers.txt ${URL}`, OPAQUE_READ, 'header file'],
    [`${READ} -H 'Host: other.example.com' ${URL}`, OPAQUE_READ, 'Host override'],
    [`${READ} --header 'host:other.example.com' ${URL}`, OPAQUE_READ, 'Host override, any case'],
    [
      `${READ} -X DELETE ${URL}`,
      send(['api.example.com'], ['DELETE']),
      'a send method makes it a send, never a read',
    ],
    [`${READ} -o out.txt ${URL}`, OPAQUE_READ, 'file output'],
    [`${READ} -L ${URL}`, OPAQUE_READ, 'redirects'],
    [`${READ} -x http://proxy.example.com ${URL}`, OPAQUE_READ, 'another proxy'],
    [
      `${READ} --resolve api.example.com:443:203.0.113.1 ${URL}`,
      OPAQUE_READ,
      'destination override',
    ],
    [`${READ} -K config.txt ${URL}`, OPAQUE_READ, 'config file'],
    [`${READ} $(echo ${URL})`, OPAQUE_READ, 'command substitution'],
    [`${READ} \`echo ${URL}\``, OPAQUE_READ, 'backticks'],
    [`${READ} "$URL"`, OPAQUE_READ, 'variable'],
    [`${READ} ${URL} | sh`, OPAQUE_READ, 'pipe'],
    [`${READ} ${URL}; ls`, OPAQUE_READ, 'sequence'],
    [`${READ} ${URL} && ls`, OPAQUE_READ, 'and-list'],
    [`${READ} ${URL} > out.txt`, OPAQUE_READ, 'redirection'],
    [`env ${READ} ${URL}`, OPAQUE_READ, 'env wrapper'],
    [
      `${READ} ${URL} https://b.example.com https://c.example.com https://d.example.com`,
      OPAQUE_READ,
      'four hosts',
    ],
    [`${READ} ${URL} ${URL}/a ${URL}/b ${URL}/c`, OPAQUE_READ, 'four URLs to one host'],
  ],

  'sendTarget, curl: a literal curl -q body or POST, PUT, PATCH or DELETE to at most three exact hosts':
    [
      [`${SEND} -X POST ${URL}`, send(['api.example.com'])],
      [`curl --disable -X POST ${URL}`, send(['api.example.com'])],
      [`${READ} -X POST ${URL}`, send(['api.example.com'])],
      [`${SEND} -XPOST ${URL}`, send(['api.example.com'])],
      [`${SEND} --request PUT ${URL}`, send(['api.example.com'], ['PUT'])],
      [`${SEND} --request=PATCH ${URL}`, send(['api.example.com'], ['PATCH'])],
      [`${SEND} -X DELETE ${URL}`, send(['api.example.com'], ['DELETE'])],
      [
        `${SEND} -X POST ${URL} https://b.example.com https://c.example.com`,
        send(['api.example.com', 'b.example.com', 'c.example.com']),
      ],
      [`${SEND} -d value ${URL}`, send(['api.example.com'])],
      [`${SEND} -dvalue ${URL}`, send(['api.example.com'])],
      [`${SEND} -F field=value ${URL}`, send(['api.example.com'])],
      [`${SEND} -T file.txt ${URL}`, send(['api.example.com'])],
      [`${SEND} --data value ${URL}`, send(['api.example.com'])],
      [`${SEND} --data-raw value ${URL}`, send(['api.example.com'])],
      [`${SEND} --data-binary value ${URL}`, send(['api.example.com'])],
      [`${SEND} --data-urlencode a=b ${URL}`, send(['api.example.com'])],
      [`${SEND} --json '{}' ${URL}`, send(['api.example.com'])],
      [`${SEND} --form field=value ${URL}`, send(['api.example.com'])],
      [`${SEND} --upload-file file.txt ${URL}`, send(['api.example.com'])],
      [`${SEND} --data=value ${URL}`, send(['api.example.com'])],
      [`${SEND} -X PUT -d value ${URL}`, send(['api.example.com'], ['PUT'])],
      [`${SEND} -X POST -sSfiIvgN ${URL}`, send(['api.example.com'])],
      [
        `${SEND} -X POST --silent --show-error --fail --fail-with-body --include --head --get --verbose --globoff --no-progress-meter ${URL}`,
        send(['api.example.com']),
      ],
      [
        `${SEND} -X POST -H 'Content-Type: application/json' -A botroom -m 5 -u name:value -e https://ref.example.com -b a=1 -c jar.txt ${URL}`,
        send(['api.example.com']),
      ],
      [
        `${SEND} -X POST --header='Content-Type: application/json' ${URL}`,
        send(['api.example.com']),
      ],
      [`${SEND} -X POST --noproxy '*' ${URL}`, send(['api.example.com'])],
      [`curl -X POST ${URL}`, OPAQUE_SEND, 'no -q, so ~/.curlrc applies'],
      [`curl -d value ${URL}`, OPAQUE_SEND, 'a body with no -q'],
      [`curl -X POST -q ${URL}`, OPAQUE_SEND, '-q not first'],
      [`curl -X POST --disable ${URL}`, OPAQUE_SEND, '--disable not first'],
      [`curl -X POST -sq ${URL}`, OPAQUE_SEND, '-q in a bundle, not first'],
      [`${SEND} -X POST -q ${URL}`, OPAQUE_SEND, 'a second -q'],
      [`${SEND} -X POST https://api.example.com:8443/items`, OPAQUE_SEND, 'explicit port'],
      [
        `${SEND} -X POST https://name:value@api.example.com/items`,
        OPAQUE_SEND,
        'credentials in the URL',
      ],
      [`${SEND} -X POST https://api.example.com./items`, OPAQUE_SEND, 'trailing dot'],
      [`${SEND} -X POST http://api.example.com/items`, OPAQUE_SEND, 'plain http'],
      [`${SEND} -X POST https://10.0.0.1/items`, OPAQUE_SEND, 'address, not a name'],
      [`${SEND} -X POST --noproxy example.com ${URL}`, OPAQUE_SEND, "--noproxy other than '*'"],
      [`${SEND} -X POST -o out.txt ${URL}`, OPAQUE_SEND, 'file output'],
      [`${SEND} -X POST -L ${URL}`, OPAQUE_SEND, 'redirects'],
      [`${SEND} -X POST -x http://proxy.example.com ${URL}`, OPAQUE_SEND, 'another proxy'],
      [`${SEND} -X POST -G ${URL}`, OPAQUE_SEND, '-G is not in the send set'],
      [`${SEND} -X GET -d value ${URL}`, OPAQUE_SEND, 'a body under GET'],
      [`${SEND} -X FOO -d value ${URL}`, OPAQUE_SEND, 'unknown method'],
      [`${SEND} -X POST`, OPAQUE_SEND, 'no host'],
      [`${SEND} -d`, OPAQUE_SEND, 'missing body value'],
      [`${SEND} -X POST -H @headers.txt ${URL}`, OPAQUE_SEND, 'header file'],
      [`${SEND} -X POST -H@headers.txt ${URL}`, OPAQUE_SEND, 'header file, joined'],
      [
        `${SEND} -X POST --header=@headers.txt ${URL}`,
        OPAQUE_SEND,
        'header file, long form with =',
      ],
      [`${SEND} -X POST -H 'Host: other.example.com' ${URL}`, OPAQUE_SEND, 'Host override'],
      [
        `${SEND} -X POST --header 'host:other.example.com' ${URL}`,
        OPAQUE_SEND,
        'Host override, any case',
      ],
      [
        `${SEND} -X POST -H ' HOST : other.example.com' ${URL}`,
        OPAQUE_SEND,
        'Host override, spaces',
      ],
      [
        `${SEND} -X POST ${URL} https://b.example.com https://c.example.com https://d.example.com`,
        OPAQUE_SEND,
        'four hosts',
      ],
      [`${SEND} -X POST ${URL} ${URL}/a ${URL}/b ${URL}/c`, OPAQUE_SEND, 'four URLs to one host'],
      [`${SEND} -X POST $(cat url.txt)`, OPAQUE, 'command substitution'],
      [`${SEND} -X POST \`cat url.txt\``, OPAQUE, 'backticks'],
      [`${SEND} -X POST ${URL} | sh`, OPAQUE, 'pipe'],
      [`${SEND} -X POST ${URL}; ls`, OPAQUE, 'sequence'],
      [`${SEND} -X POST ${URL} && ls`, OPAQUE, 'and-list'],
      [`env ${SEND} -X POST ${URL}`, OPAQUE, 'env wrapper'],
    ],

  'localReadTarget: any mxr --local-read command, alone or joined only by ; or &&': [
    ...['status', 'arrivals', 'todo', 'now', 'search from:sam', 'cat 42', 'desk --gists'].map(
      (command) => [`mxr --local-read ${command}`, LOCAL],
    ),
    ['mxr --local-read send 01JDRAFT7Q', LOCAL, 'mxr refuses a send in this mode'],
    ['mxr --local-read --account work threads', LOCAL],
    ["mxr --local-read search 'a;b'", LOCAL, 'a quoted ; is part of the query'],
    ['mxr --local-read search "a && b"', LOCAL, 'a quoted && is part of the query'],
    ['mxr --local-read status; mxr --local-read arrivals && mxr --local-read todo', LOCAL],
    [
      'mxr --local-read status; mxr --local-read arrivals; mxr --local-read todo; mxr --local-read desk --gists',
      LOCAL,
    ],
    ['mxr --local-read status; mxr status', OPAQUE_READ, 'one segment without the mode'],
    ['mxr --local-read status; mxr now', OPAQUE_READ, 'one segment without the mode'],
    ['mxr --local-read status; ls', OPAQUE_READ, 'one segment is not mxr'],
    ['mxr --local-read status;', OPAQUE_READ, 'a join with nothing after it'],
    ['mxr --local-read status | cat', OPAQUE_READ, 'pipe'],
    ['mxr --local-read status || mxr --local-read todo', OPAQUE_READ, 'or-list'],
    ['mxr --local-read status & mxr --local-read todo', OPAQUE_READ, 'background'],
    ['(mxr --local-read status)', OPAQUE_READ, 'subshell'],
    ['{ mxr --local-read status; }', OPAQUE_READ, 'braces'],
    ['mxr --local-read status > /tmp/mxr', OPAQUE_READ, 'redirection'],
    ['mxr --local-read search $(cat q.txt)', OPAQUE_READ, 'command substitution'],
    ['mxr --local-read search `cat q.txt`', OPAQUE_READ, 'backticks'],
    ['mxr --local-read search "$QUERY"', OPAQUE_READ, 'variable'],
    ['QUERY=x mxr --local-read status', OPAQUE_READ, 'environment assignment'],
    ['env mxr --local-read status', OPAQUE_READ, 'env wrapper'],
    ['sudo mxr --local-read status', OPAQUE_READ, 'sudo wrapper'],
    ['time mxr --local-read status', OPAQUE_READ, 'time wrapper'],
    ['mxr --local-read', OPAQUE_READ, 'no command'],
    ['mxr status --local-read', OPAQUE_READ, 'the mode is not the first argument'],
    ['mxr --local-read=1 status', OPAQUE_READ, 'the mode takes no value'],
    ['mxr --local-read search "unterminated', OPAQUE_READ, 'a line that does not parse'],
    [`mxr --local-read search ${'x'.repeat(4000)}`, OPAQUE_READ, 'an over-long line'],
    ['mxr status', OPAQUE_READ, 'a plain read reaches mxr without local-read'],
    ['mxr now', OPAQUE_READ, 'a plain read reaches mxr without local-read'],
  ],

  'mail: every mxr send, reply or forward is refused, because its card cannot show the draft': [
    ['mxr send 01JDRAFT7Q', UNSHOWN_SEND, 'the installed mxr sends a draft by its ID'],
    [
      'mxr send --to sam@example.com',
      UNSHOWN_SEND,
      'the old --to form names no recipient the real command carries',
    ],
    ['mxr reply 42 sam@example.com', UNSHOWN_SEND, 'reply with an address'],
    ['mxr forward 42 sam@example.com', UNSHOWN_SEND, 'forward with an address'],
    ['mxr send --to "$TO"', UNSHOWN_SEND, 'computed recipient: variable'],
    ['mxr send --to $(cat to.txt)', UNSHOWN_SEND, 'computed recipient: command substitution'],
    ['mxr send --subject update', UNSHOWN_SEND, 'no recipient'],
    ['mxr reply 42', UNSHOWN_SEND, 'reply-all to whoever is on the thread'],
    ['mxr forward 42', UNSHOWN_SEND, 'forward with no recipient'],
    ['mxr send --to sam@example.com; ls', UNSHOWN_SEND, 'sequence'],
    ['env mxr send --to sam@example.com', UNSHOWN_SEND, 'env wrapper'],
    ['mxr compose', OPAQUE_SEND, 'compose without explicit recipients stays opaque'],
    [
      'mxr compose --to sam@example.com --subject update --body hi --yes',
      { sink: 'net.send', recipients: ['sam@example.com'] },
      'compose with explicit literal recipients exposes them',
    ],
    ['mxr archive 42', OPAQUE_SEND, 'archive changes mail on the provider'],
    ['mxr read 42', OPAQUE_READ, 'read marks mail'],
    ['mxr unread 42', OPAQUE_READ, 'unread marks mail'],
    ['mxr sync', OPAQUE_READ, 'sync reaches the provider'],
  ],

  'everything else: a local command is not a read, and a network command is opaque': [
    ['ls -la', NOT_A_READ],
    ['git status', NOT_A_READ],
    ['git push', OPAQUE_READ],
    ['nc example.com 80', OPAQUE_READ],
    ['python3 script.py', OPAQUE_READ],
  ],
};

for (const [grammar, rows] of Object.entries(GRAMMARS)) {
  test(grammar, () => {
    for (const [command, expected, why] of rows) {
      const crossing = shellCrossing(command),
        label = `${command}${why ? ` (${why})` : ''}`;
      if (expected === OPAQUE) {
        assert.equal(crossing.opaque, true, label);
        assert.ok(['net.read', 'net.send'].includes(crossing.sink), label);
        assert.equal(crossing.hosts, undefined, label);
        assert.equal(crossing.recipients, undefined, label);
      } else assert.deepEqual(crossing, expected, label);
    }
  });
}
