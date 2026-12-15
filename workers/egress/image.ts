import { createHash } from 'node:crypto';
import { SCRIPTS } from './container-paths.ts';
import { CONTROL_SCRIPT } from './control-script.ts';
import { FORWARDER_SCRIPT } from './forwarder-script.ts';
import { PROXY_SCRIPT } from './proxy-script.ts';
import type { EgressImage } from './records.ts';

export const DEFAULT_EGRESS_BASE =
  'docker.io/library/node:24-alpine@sha256:a34ab6d7f6f4813f4d0c5469d74685604b962fbdbf5793a7bc7b4998ecb867c8';

export function egressImage(base: string): EgressImage {
  const containerfile = `FROM ${base}\nCOPY proxy.cjs forwarder.cjs control.cjs ${SCRIPTS}/\nENTRYPOINT ["node"]\n`;
  const files = {
    Containerfile: containerfile,
    'proxy.cjs': PROXY_SCRIPT,
    'forwarder.cjs': FORWARDER_SCRIPT,
    'control.cjs': CONTROL_SCRIPT,
  };
  const hash = createHash('sha256').update(JSON.stringify(files)).digest('hex');
  return { tag: `localhost/botroom-egress:${hash.slice(0, 16)}`, hash, files };
}
