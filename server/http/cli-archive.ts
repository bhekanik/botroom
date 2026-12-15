import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const build = async () => {
  const script = fileURLToPath(new URL('../../scripts/build-cli.ts', import.meta.url));
  const { stdout: bytes } = await promisify(execFile)(process.execPath, [script], {
    encoding: 'buffer',
    maxBuffer: 8 * 1024 * 1024,
    timeout: 60000,
  });
  return { bytes, sha256: createHash('sha256').update(bytes).digest('hex') };
};

let cached: ReturnType<typeof build> | undefined;
export function cliArchive() {
  return (cached ??= build().catch((error) => {
    cached = undefined;
    throw error;
  }));
}

export function cliScript(origin: string, sha256: string) {
  const server = new URL(origin).origin;
  return `#!/bin/sh
set -eu
ORIGIN='${server}'
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
command -v npm >/dev/null && command -v node >/dev/null && [ "$(node -p 'parseInt(process.versions.node)')" -ge 24 ] || {
  echo 'Install Node.js 24 or newer with npm, then run this command again.' >&2
  exit 1
}
curl -fsSL "$ORIGIN/install/cli.tgz" -o "$WORK/botroom.tgz"
node -e 'const bytes=require("node:fs").readFileSync(process.argv[1]); if(require("node:crypto").createHash("sha256").update(bytes).digest("hex")!==process.argv[2]) throw Error("CLI checksum mismatch. Download the installer again.")' "$WORK/botroom.tgz" '${sha256}'
mkdir -p "$HOME/.local/lib"
npm install --global --prefix "$HOME/.local" --offline --ignore-scripts --no-audit --no-fund "$WORK/botroom.tgz"
if [ ! -e "\${XDG_CONFIG_HOME:-$HOME/.config}/botroom/origin" ]; then
  "$HOME/.local/bin/botroom" use "$ORIGIN"
fi
echo 'Installed ~/.local/bin/botroom. Run botroom guide for examples. This computer is not paired by the CLI.'
`;
}
