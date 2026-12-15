import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const chrome = new URL('../../workers/image/chrome/', import.meta.url).pathname;
const containerfile = readFileSync(
  new URL('../../workers/image/Containerfile', import.meta.url),
  'utf8',
);
const KEY = /^ARG CHROME_KEY=(.+)$/m.exec(containerfile)?.[1]!;
const sha256 = (data: string) => createHash('sha256').update(data).digest('hex');
const stanza = (version: string, sum: string) =>
  `Package: google-chrome-stable\nVersion: ${version}\nArchitecture: amd64\nFilename: pool/main/g/google-chrome-stable/google-chrome-stable_${version}_amd64.deb\nSize: 4\nSHA256: ${sum}\nDescription: The web browser from Google\n`;

type Options = {
  signer?: string;
  sqvFails?: boolean;
  packagesTampered?: boolean;
  version?: string;
  deb?: string | null;
  pool?: string | null;
};

function folder({
  signer = KEY,
  sqvFails = false,
  packagesTampered = false,
  version = '1.2.3.4-1',
  deb = 'DEB!',
  pool = 'DEB!',
}: Options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'chrome-deb-'));
  const dir = join(root, 'chrome'),
    bin = join(root, 'bin');
  mkdirSync(dir);
  mkdirSync(bin);
  cpSync(join(chrome, 'verified-deb.sh'), join(dir, 'verified-deb.sh'));
  const packages = stanza(version, sha256('DEB!'));
  const release = `Origin: Google LLC\nSHA256:\n ${sha256(packages)} ${packages.length} main/binary-amd64/Packages\n ${'0'.repeat(64)} 1 main/binary-arm64/Packages\n`;
  writeFileSync(
    join(dir, 'InRelease'),
    `-----BEGIN PGP SIGNED MESSAGE-----\nHash: SHA256\n\n${release}-----BEGIN PGP SIGNATURE-----\nstub\n-----END PGP SIGNATURE-----\n`,
  );
  writeFileSync(
    join(dir, 'Packages-amd64'),
    packagesTampered ? packages.replace('Size: 4', 'Size: 5') : packages,
  );
  writeFileSync(join(dir, 'linux_signing_key.pub'), 'key');
  if (deb !== null) writeFileSync(join(dir, `google-chrome-stable_${version}_amd64.deb`), deb);
  const stub = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  stub(
    'sqv',
    sqvFails
      ? 'exit 1'
      : `out=$5; [ -e "$out" ] && { echo 'File exists (os error 17)' >&2; exit 1; }; sed -n '/^$/,/^-----BEGIN PGP SIGNATURE/p' "$6" | sed '1d;$d' > "$out"; echo ${signer}`,
  );
  stub(
    'curl',
    `while [ $# -gt 1 ]; do [ "$1" = -o ] && out=$2; shift; done; printf '%s' ${JSON.stringify(pool ?? '')} > "$out"; [ -n ${JSON.stringify(pool ?? '')} ]`,
  );
  const out = join(root, 'google-chrome.deb');
  const run = () =>
    spawnSync('bash', [join(dir, 'verified-deb.sh'), dir, version, KEY, 'amd64', out], {
      env: { PATH: `${bin}:${process.env.PATH}` },
      encoding: 'utf8',
    });
  return { run, out };
}

test("the build installs only the package Google signed, and stops with nothing installed when any link from Google's signature to it does not hold", () => {
  const good = folder();
  const result = good.run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(good.out, 'utf8'), 'DEB!');
  const cases = {
    'a package that is not the one Google signed': [
      { deb: 'EVIL' },
      /does not match the SHA-256 in Google's signed index/,
    ],
    'a pool download that is not the one Google signed': [
      { deb: null, pool: 'EVIL' },
      /does not match the SHA-256 in Google's signed index/,
    ],
    'an index signed by another key': [{ signer: 'A'.repeat(40) }, /not by the pinned key/],
    'an index whose signature does not verify': [{ sqvFails: true }, /does not verify/],
    'a Packages file the signed index does not name': [
      { packagesTampered: true },
      /not the file Google's signed index names/,
    ],
  } satisfies Record<string, [Options, RegExp]>;
  for (const [name, [options, message]] of Object.entries(cases)) {
    const f = folder(options);
    const result = f.run();
    assert.notEqual(result.status, 0, name);
    assert.match(result.stderr, message, name);
    assert.ok(!existsSync(f.out), `nothing to install: ${name}`);
  }
});
