import { DOOR, STATE } from './container-paths.ts';
import { CROSSING_LIMIT, LOG_LIMIT } from './log-limits.ts';

export const CONTROL_SCRIPT = String.raw`'use strict';
const fs = require('node:fs');
const net = require('node:net');
const crypto = require('node:crypto');
const STATE = '${STATE}';
const DOOR = '${DOOR}/browser.json';
const FILES = ['tokens.json', 'allowlist.json'];
const LIMITS = { denials: [${LOG_LIMIT}, true], crossings: [${CROSSING_LIMIT * 4}, false] };
const SECRET = /^[A-Za-z0-9_-]{43}$/;
function input() { return JSON.parse(fs.readFileSync(0, 'utf8')); }
function atomic(path, text) {
  const temporary = path + '.' + process.pid + '.tmp';
  const fd = fs.openSync(temporary, 'w', 0o600);
  try { fs.writeFileSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(temporary, path);
}
/** At most limit bytes of a file: its newest part when tail, else its start. */
function bounded(path, limit, tail) {
  const fd = fs.openSync(path, 'r');
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) return Buffer.alloc(0);
    const length = Math.min(stat.size, limit);
    const buffer = Buffer.alloc(length);
    let read = 0;
    while (read < length) {
      const n = fs.readSync(fd, buffer, read, length - read, (tail ? stat.size - length : 0) + read);
      if (!n) break;
      read += n;
    }
    return buffer.subarray(0, read);
  } finally { fs.closeSync(fd); }
}
/**
 * The log is renamed away before it is read, so a line the proxy appends meanwhile lands in a new log for the next
 * drain instead of being deleted unread. A part left by a drain that died before it printed is read too, oldest first.
 */
function take(name) {
  const [limit, tail] = LIMITS[name];
  const file = STATE + '/' + name + '.jsonl';
  try { fs.renameSync(file, file + '.' + String(Date.now()).padStart(15, '0') + '-' + process.pid + '.reading'); } catch {}
  const parts = fs.readdirSync(STATE).filter(entry => entry.startsWith(name + '.jsonl.') && entry.endsWith('.reading')).sort();
  let text = Buffer.concat(parts.map(part => bounded(STATE + '/' + part, limit, tail)));
  if (text.length > limit) text = tail ? text.subarray(text.length - limit) : text.subarray(0, limit);
  return { text: text.toString('utf8'), parts };
}
const [command, ...names] = process.argv.slice(2);
if (command === 'put') {
  const { files } = input();
  if (!Array.isArray(files) || !files.length || files.some(entry => !Array.isArray(entry) || !FILES.includes(entry[0]) || typeof entry[1] !== 'string' || entry[1].length > 1048576)) throw new Error('invalid');
  for (const [name, text] of files) atomic(STATE + '/' + name, text);
} else if (command === 'drain') {
  if (!names.length || names.some(name => !Object.hasOwn(LIMITS, name))) throw new Error('invalid');
  const out = {}, done = [];
  for (const name of names) { const { text, parts } = take(name); out[name] = text; done.push(...parts); }
  // Deleted only once the worker has the text: a drain cut off before that leaves its parts for the next one.
  process.stdout.write(JSON.stringify(out), error => { if (!error) for (const part of done) try { fs.unlinkSync(STATE + '/' + part); } catch {} });
} else if (command === 'door') {
  const value = input();
  const live = new Set(Array.isArray(value.live) ? value.live : []);
  const sha = text => crypto.createHash('sha256').update(text).digest('hex');
  if (!net.isIP(value.address) || value.secret != null && (typeof value.secret !== 'string' || !SECRET.test(value.secret) || !live.has(sha(value.secret)))) throw new Error('invalid');
  let map = {};
  try {
    const read = JSON.parse(fs.readFileSync(DOOR, 'utf8'));
    if (read && typeof read === 'object' && !Array.isArray(read)) map = read;
  } catch {}
  // Entries whose token is no longer live go; this address's entry is replaced.
  const next = {};
  for (const [ip, token] of Object.entries(map)) if (ip !== value.address && net.isIP(ip) && typeof token === 'string' && SECRET.test(token) && live.has(sha(token))) next[ip] = token;
  if (value.secret != null) next[value.address] = value.secret;
  atomic(DOOR, JSON.stringify(next));
} else throw new Error('unknown command');
`;
