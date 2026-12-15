export const FORWARDER_SCRIPT = String.raw`'use strict';
const fs = require('node:fs');
const net = require('node:net');
const match = /^(\d{1,3}(?:\.\d{1,3}){3}):3128$/.exec(process.env.PROXY_TARGET || '');
if (!match) throw new Error('PROXY_TARGET must be the proxy IPv4 address and port 3128');
const browserFile = '/egress-browser/browser.json';
function relay(client, first) {
  const upstream = net.connect(3128, match[1]);
  upstream.once('connect', () => {
    if (first) upstream.write(first);
    upstream.pipe(client).pipe(upstream);
  });
  const failed = () => { upstream.destroy(); client.destroy(); };
  upstream.once('error', failed);
  client.once('error', failed);
}
// Port 3128 passes bytes through untouched: a request without its job's token is the proxy's to refuse.
net.createServer(client => relay(client, null)).listen(3128, '0.0.0.0');
// Port 3129 is the browser's door (D-579). Chromium cannot answer a proxy challenge, so each request head that arrives
// here gets the browser token of the computer it came from, keyed by that computer's address on this network, and any
// credential the client sent is dropped. A computer with no live browser token gets none, and the proxy refuses it.
function browserToken(address) {
  try {
    const value = JSON.parse(fs.readFileSync(browserFile, 'utf8'));
    const token = value && Object.hasOwn(value, address) ? value[address] : null;
    return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
  } catch { return null; }
}
net.createServer(client => {
  let head = Buffer.alloc(0);
  const read = chunk => {
    head = Buffer.concat([head, chunk]);
    const end = head.indexOf('\r\n\r\n');
    if (end < 0) { if (head.length > 8192) client.destroy(); return; }
    client.off('data', read);
    client.pause();
    const lines = head.subarray(0, end).toString('latin1').split('\r\n').filter((line, index) => index === 0 || !/^proxy-authorization\s*:/i.test(line));
    const token = browserToken(String(client.remoteAddress || '').replace(/^::ffff:/, ''));
    if (token) lines.splice(1, 0, 'Proxy-Authorization: Basic ' + Buffer.from('browser:' + token).toString('base64'));
    relay(client, Buffer.concat([Buffer.from(lines.join('\r\n') + '\r\n\r\n', 'latin1'), head.subarray(end + 4)]));
  };
  client.on('data', read);
  client.once('error', () => client.destroy());
}).listen(3129, '0.0.0.0');
`;
