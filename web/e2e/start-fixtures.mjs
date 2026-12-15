import { spawn } from 'node:child_process';
import { createServer } from 'node:http';

const fixtures = JSON.parse(process.env.FIXTURES ?? '[]');
const readyPort = Number(process.env.READY_PORT);
const children = [];

function stop(code) {
  const running = children.filter((child) => child.exitCode === null && child.signalCode === null);
  for (const child of children) child.removeAllListeners('exit');
  if (!running.length) process.exit(code);
  let left = running.length;
  for (const child of running) {
    child.once('exit', () => {
      if (--left === 0) process.exit(code);
    });
    child.kill('SIGTERM');
  }
  setTimeout(() => process.exit(code), 4500).unref();
}
process.on('SIGTERM', () => stop(0));
process.on('SIGINT', () => stop(0));
const owner = process.ppid;
setInterval(() => {
  if (process.ppid !== owner) stop(0);
}, 5000).unref();

function start({ name, port, env }) {
  const child = spawn(process.execPath, ['e2e/fixture-server.mjs'], {
    env: { ...process.env, PORT: String(port), ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  const tail = [];
  child.stderr.on('data', (chunk) => {
    tail.push(...String(chunk).split('\n').filter(Boolean));
    tail.splice(0, Math.max(0, tail.length - 30));
  });
  child.on('exit', (code, signal) => {
    console.error(
      `fixture ${name} (port ${port}) exited with ${code}${signal ? ` (${signal})` : ''}`,
    );
    for (const line of tail) console.error(`  [${name}] ${line}`);
    stop(1);
  });
  return new Promise((resolve) => {
    let pending = '';
    let seeded = false;
    child.stdout.on('data', (chunk) => {
      if (seeded) return;
      pending += chunk;
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) {
        try {
          if (JSON.parse(line).scripted) {
            seeded = true;
            resolve();
          }
        } catch {}
      }
    });
  });
}

await Promise.all(fixtures.map(start));
createServer((_request, response) => response.end('ready')).listen(readyPort, '127.0.0.1');
