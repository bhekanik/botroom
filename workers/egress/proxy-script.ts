import { PRIVATE_BLOCKS as OPT_IN_BLOCKS } from '../protocol/computer-egress.ts';
import { BLOCKED_V4, BLOCKED_V6 } from './blocked-addresses.ts';
import { CROSSING_LIMIT, LOG_LIMIT } from './log-limits.ts';

export const PROXY_SCRIPT = String.raw`'use strict';
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const crypto = require('node:crypto');
const dns = require('node:dns').promises;
const file = '/egress/allowlist.json';
const tokenFile = '/egress/tokens.json';
const logFile = '/egress/denials.jsonl';
const crossingFile = '/egress/crossings.jsonl';
const LOG_LIMIT = ${LOG_LIMIT};
const CROSSING_LIMIT = ${CROSSING_LIMIT};
let hosts = [];
let stamp = '';
// sha256 of a token -> what it is bound to (D-446). The proxy never holds a token itself.
let tokens = new Map();
let tokenStamp = '';
// Open tunnels, so a host that leaves the allowlist, a token that is removed or expires, and a range that ends all
// lose their connection, not only the next one.
const tunnels = new Set();
const BLOCKED_V4 = new net.BlockList(), BLOCKED_V6 = new net.BlockList(), GLOBAL_V6 = new net.BlockList();
for (const [address, bits] of ${JSON.stringify(BLOCKED_V4)}) BLOCKED_V4.addSubnet(address, bits, 'ipv4');
for (const [address, bits] of ${JSON.stringify(BLOCKED_V6)}) BLOCKED_V6.addSubnet(address, bits, 'ipv6');
GLOBAL_V6.addSubnet('2000::', 3, 'ipv6');
// The only blocks an opted-in range may open, checked here again: loopback, link-local and the metadata address never.
const OPT_IN = new net.BlockList();
for (const [address, bits] of ${JSON.stringify(OPT_IN_BLOCKS)}) OPT_IN.addSubnet(address, bits, 'ipv4');
function publicIp(ip) {
  const family = net.isIP(ip);
  if (family === 4) return !BLOCKED_V4.check(ip, 'ipv4');
  if (family === 6) return GLOBAL_V6.check(ip, 'ipv6') && !BLOCKED_V6.check(ip, 'ipv6');
  return false;
}
function valid(host) {
  return /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(host);
}
function listed(host) { return typeof host === 'string' && (valid(host) || host.startsWith('*.') && valid(host.slice(2))); }
function log(host, reason, token) {
  // Drop the oldest lines, keeping the newest half, so a flood cannot hide the latest refusal.
  try {
    if (fs.statSync(logFile).size > LOG_LIMIT) {
      const text = fs.readFileSync(logFile, 'utf8').slice(-Math.floor(LOG_LIMIT / 2));
      fs.writeFileSync(logFile + '.trim', text.slice(text.indexOf('\n') + 1));
      fs.renameSync(logFile + '.trim', logFile);
    }
  } catch {}
  try { fs.appendFileSync(logFile, JSON.stringify({ at: Date.now(), host: String(host || '').slice(0, 253), reason, ...(token ? { jobId: token.jobId } : {}) }) + '\n'); } catch {}
}
function range(value) {
  const match = /^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/.exec(String(value || ''));
  if (!match || net.isIP(match[1]) !== 4 || Number(match[2]) < 16 || Number(match[2]) > 32) return null;
  const list = new net.BlockList();
  list.addSubnet(match[1], Number(match[2]), 'ipv4');
  return list;
}
function readTokens() {
  const value = JSON.parse(fs.readFileSync(tokenFile, 'utf8'));
  if (!value || !Array.isArray(value.tokens) || value.tokens.length > 32) throw new Error('invalid');
  const next = new Map();
  for (const entry of value.tokens) {
    if (!entry || !/^[0-9a-f]{64}$/.test(entry.hash) || typeof entry.jobId !== 'string' || !entry.jobId || entry.jobId.length > 200 ||
      !['command', 'browser'].includes(entry.kind) || !Number.isFinite(entry.expiresAt) || !Array.isArray(entry.hosts) || entry.hosts.length > 20 ||
      entry.hosts.some(item => !item || !listed(item.host) || item.capabilityId !== null && (typeof item.capabilityId !== 'string' || item.capabilityId.length > 200))) throw new Error('invalid');
    if (entry.publicWeb !== undefined && typeof entry.publicWeb !== 'boolean') throw new Error('invalid');
    if (entry.publicBrowsing !== undefined && typeof entry.publicBrowsing !== 'boolean') throw new Error('invalid');
    let opened = null;
    if (entry.publicBrowsing === true && entry.range != null) throw new Error('invalid');
    if (entry.range != null) {
      const list = range(entry.range.cidr);
      if (!list || !Number.isFinite(entry.range.expiresAt)) throw new Error('invalid');
      opened = { cidr: entry.range.cidr, expiresAt: entry.range.expiresAt, list };
    }
    next.set(entry.hash, { jobId: entry.jobId, kind: entry.kind, publicBrowsing: entry.publicBrowsing === true, publicWeb: entry.publicWeb === true, expiresAt: entry.expiresAt, hosts: entry.hosts.map(item => ({ host: item.host, capabilityId: item.capabilityId })), range: opened });
  }
  return next;
}
function load() {
  try {
    const stat = fs.statSync(file);
    const next = stat.ino + ':' + stat.mtimeMs + ':' + stat.size;
    if (next !== stamp) {
      const value = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!value || !Array.isArray(value.hosts) || value.hosts.length > 20 || value.hosts.some(host => !listed(host))) throw new Error('invalid');
      hosts = [...new Set(value.hosts)];
      stamp = next;
    }
  } catch {
    hosts = [];
    stamp = '';
  }
  // A missing or unreadable token list holds no token, so every request is refused (fail closed).
  try {
    const stat = fs.statSync(tokenFile);
    const next = stat.ino + ':' + stat.mtimeMs + ':' + stat.size;
    if (next !== tokenStamp) { tokens = readTokens(); tokenStamp = next; }
  } catch {
    tokens = new Map();
    tokenStamp = '';
  }
  // Every reload checks every open tunnel against what is live now, so expiry needs no file change. The worker's
  // rewrite on create, resume, act and a policy change reaches open tunnels within this poll's second.
  for (const tunnel of tunnels) {
    const reason = lost(tunnel);
    if (!reason) continue;
    tunnels.delete(tunnel);
    log(tunnel.host, reason, tunnel.token);
    tunnel.upstream.destroy(); tunnel.client.destroy();
  }
}
function allowed(host) {
  return hosts.some(entry => matches(entry, host));
}
function matches(entry, host) {
  return entry.startsWith('*.') ? host.endsWith('.' + entry.slice(2)) && host.length > entry.length - 1 : host === entry;
}
/** Why an open tunnel may no longer stay open, or null while it is still covered. */
function lost(tunnel) {
  const token = tokens.get(tunnel.hash);
  if (!token || !stamp) return 'revoked';
  if (token.expiresAt <= Date.now()) return 'expired_token';
  if (tunnel.range) return token.range && token.range.cidr === tunnel.range && token.range.expiresAt > Date.now() ? null : 'range_ended';
  if (token.publicBrowsing || token.publicWeb) return null;
  return allowed(tunnel.host) && token.hosts.some(item => matches(item.host, tunnel.host)) ? null : 'revoked';
}
/** The secret from Proxy-Authorization: Basic, or null. The user name is ignored. */
function secret(header) {
  const match = /^Basic +([A-Za-z0-9+/=]{1,400})$/i.exec(String(header || '').trim());
  if (!match) return null;
  const text = Buffer.from(match[1], 'base64').toString('utf8');
  const at = text.indexOf(':');
  const value = at < 0 ? '' : text.slice(at + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}
function refuse(socket, code, host, reason, token) {
  log(host, reason, token);
  socket.end('HTTP/1.1 ' + code + '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
}
function challenge(socket, host, reason) {
  log(host, reason);
  socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="botroom"\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
}
/**
 * One line per tunnel event, before the tunnel opens and when it closes, never a body or a header.
 * kind names the token carrier, not the originating guest process. An open that cannot
 * be written refuses the request (18, "Failure behaviour"): an unrecorded crossing is not allowed.
 */
function record(tunnel, event) {
  try {
    if (event === 'open') {
      let size = 0;
      try { size = fs.statSync(crossingFile).size; } catch {}
      if (size > CROSSING_LIMIT) return false;
    }
    fs.appendFileSync(crossingFile, JSON.stringify({ id: tunnel.id, event, at: Date.now(), decision: 'allowed', jobId: tunnel.token.jobId, kind: tunnel.token.kind,
      capabilityId: tunnel.capabilityId, host: tunnel.host, range: tunnel.range, ...(event === 'close' ? { bytesOut: tunnel.bytesOut, bytesIn: tunnel.bytesIn } : {}) }) + '\n');
    return true;
  } catch { return false; }
}
const server = http.createServer((req, res) => { res.writeHead(405); res.end(); });
server.on('connect', async (req, client, head) => {
  load();
  const match = /^([a-z0-9.-]+):([0-9]{1,5})$/.exec(req.url || '');
  const host = match?.[1];
  const literal = !!host && net.isIP(host) === 4;
  // The guest's raw request line is never written to the log.
  if (!host || !literal && !valid(host)) return refuse(client, '403 Forbidden', '(malformed)', 'malformed');
  // Every request carries its job's token (D-377, D-446): missing, unknown and expired all get 407.
  const presented = secret(req.headers['proxy-authorization']);
  if (!presented) return challenge(client, host, 'no_token');
  const hash = crypto.createHash('sha256').update(presented).digest('hex');
  const token = tokens.get(hash);
  if (!token) return challenge(client, host, 'unknown_token');
  if (!stamp) return refuse(client, '403 Forbidden', host, 'not_allowed', token);
  if (token.expiresAt <= Date.now()) return challenge(client, host, 'expired_token');
  const port = Number(match[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return refuse(client, '403 Forbidden', host, 'port_not_allowed', token);
  const homePort = port === 443 || port === 80 || (port >= 3000 && port <= 65535);
  let capabilityId = null, opened = null, address;
  if (literal) {
    if (!publicIp(host)) return refuse(client, '403 Forbidden', host, 'private_not_opted_in', token);
    if (!homePort) return refuse(client, '403 Forbidden', host, 'port_not_allowed', token);
    if (token.range && token.range.expiresAt > Date.now() && token.range.list.check(host, 'ipv4')) opened = token.range.cidr;
    address = host;
  } else {
    if (!token.publicBrowsing && !token.publicWeb && !allowed(host)) return refuse(client, '403 Forbidden', host, 'not_allowed', token);
    const grant = token.publicBrowsing || token.publicWeb ? null : token.hosts.find(item => matches(item.host, host));
    if (!token.publicBrowsing && !token.publicWeb && !grant) return refuse(client, '403 Forbidden', host, 'outside_token', token);
    capabilityId = grant?.capabilityId ?? null;
  }
  try {
    if (!literal) {
      const addresses = await dns.lookup(host, { all: true, verbatim: true });
      if (!addresses.length || addresses.some(entry => !publicIp(entry.address))) return refuse(client, '403 Forbidden', host, 'private_address', token);
      const isHomeAddress = addresses.every(entry => net.isIP(entry.address) === 4 && OPT_IN.check(entry.address, 'ipv4'));
      if (isHomeAddress ? !homePort : port !== 443) return refuse(client, '403 Forbidden', host, 'port_not_allowed', token);
      address = addresses[0].address;
    }
    const upstream = net.connect(port, address);
    const tunnel = { id: crypto.randomUUID(), host, client, upstream, hash, token, capabilityId, range: opened, bytesOut: head.length, bytesIn: 0, open: false };
    upstream.once('connect', () => {
      load();
      const reason = lost(tunnel);
      if (reason) { upstream.destroy(); return refuse(client, '403 Forbidden', host, reason === 'revoked' ? 'not_allowed' : reason, token); }
      if (!record(tunnel, 'open')) { upstream.destroy(); return refuse(client, '403 Forbidden', host, 'audit_unavailable', token); }
      tunnel.open = true;
      tunnels.add(tunnel);
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      upstream.pipe(client).pipe(upstream);
      // Bytes each way, TLS overhead included: the proxy cannot see inside the tunnel (S21).
      client.on('data', chunk => { tunnel.bytesOut += chunk.length; });
      upstream.on('data', chunk => { tunnel.bytesIn += chunk.length; });
    });
    const failed = () => {
      if (tunnel.open) { tunnel.open = false; tunnels.delete(tunnel); record(tunnel, 'close'); }
      upstream.destroy(); client.destroy();
    };
    upstream.once('error', failed);
    client.once('error', failed);
    upstream.once('close', failed);
    client.once('close', failed);
  } catch { refuse(client, '403 Forbidden', host, 'unreachable', token); }
});
// The poll applies a narrowed list, a removed token, an expired token and an ended range to open tunnels even when the
// guest makes no new request.
setInterval(load, 1000).unref();
load();
server.listen(3128, '0.0.0.0');
`;
