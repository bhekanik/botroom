import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer as createHttpsServer } from 'node:https';
import { once } from 'node:events';
import type { IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

export const IMAGE_HOST = 'images.example.test';

export function selfSigned(host = IMAGE_HOST) {
  const dir = mkdtempSync(join(tmpdir(), 'media-tls-'));
  try {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'ec',
        '-pkeyopt',
        'ec_paramgen_curve:prime256v1',
        '-nodes',
        '-days',
        '2',
        '-keyout',
        join(dir, 'key.pem'),
        '-out',
        join(dir, 'cert.pem'),
        '-subj',
        `/CN=${host}`,
        '-addext',
        `subjectAltName=DNS:${host}`,
      ],
      { stdio: 'ignore' },
    );
    return { key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem')) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function png(
  width = 64,
  height = 40,
  [r, g, b]: readonly [number, number, number] = [96, 128, 160],
) {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const row = Buffer.concat([
    Buffer.from([0]),
    Buffer.from(Array.from({ length: width }, () => [r, g, b]).flat()),
  ]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export function ico() {
  const image = png(16, 16, [40, 120, 200]);
  const header = Buffer.alloc(22);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  header[6] = 16;
  header[7] = 16;
  header.writeUInt16LE(1, 10);
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(image.length, 14);
  header.writeUInt32LE(22, 18);
  return Buffer.concat([header, image]);
}

export async function fakeImageHost({
  host = IMAGE_HOST,
  faviconMode = 'ico',
}: { host?: string; faviconMode?: 'ico' | 'html' | 'svg' | 'missing' } = {}) {
  const { key, cert } = selfSigned(host);
  const seen: { url: string | undefined; headers: IncomingHttpHeaders }[] = [];
  const server = createHttpsServer({ key, cert }, (req, res) => {
    seen.push({ url: req.url, headers: req.headers });
    const url = new URL(req.url!, `https://${host}`);
    if (url.pathname === '/favicon.ico') {
      if (faviconMode === 'ico') {
        const bytes = ico();
        res.writeHead(200, { 'Content-Type': 'image/x-icon', 'Content-Length': bytes.length });
        return res.end(bytes);
      }
      if (faviconMode === 'svg') {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
        return res.end('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
      }
      res.writeHead(404);
      return res.end();
    }
    if (url.pathname === '/') {
      if (faviconMode === 'html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(
          '<!doctype html><html><head><link rel="icon" href="/icon.svg"><link rel="shortcut icon" href="/heron.png"></head><body>hi</body></html>',
        );
      }
      if (faviconMode === 'svg') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(
          '<!doctype html><html><head><link rel="icon" href="/svg"></head><body>hi</body></html>',
        );
      }
      res.writeHead(404);
      return res.end();
    }
    if (url.pathname === '/svg') {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
      return res.end('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    }
    if (url.pathname === '/html-as-png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      return res.end('<html><script>alert(1)</script></html>');
    }
    if (url.pathname === '/big') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.write(png());
      res.write(Buffer.alloc(64 * 1024));
      return res.end(Buffer.alloc(64 * 1024));
    }
    if (url.pathname === '/large') {
      const bytes = Buffer.concat([png(), Buffer.alloc(128 * 1024)]);
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': bytes.length });
      return res.end(bytes);
    }
    if (url.pathname === '/slow') return;
    if (url.pathname === '/redirect') {
      res.writeHead(302, { Location: url.searchParams.get('to')! });
      return res.end();
    }
    if (url.pathname === '/missing') {
      res.writeHead(404);
      return res.end();
    }
    const colour: [number, number, number] =
      url.pathname.includes('thumb') || url.pathname.includes('hqdefault')
        ? [180, 60, 60]
        : [96, 128, 160];
    const bytes = png(
      url.pathname.includes('thumb') || url.pathname.includes('hqdefault') ? 480 : 640,
      url.pathname.includes('thumb') || url.pathname.includes('hqdefault') ? 360 : 420,
      colour,
    );
    res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': bytes.length });
    res.end(bytes);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  return {
    port,
    cert,
    seen,
    origin: `https://${host}:${port}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  };
}
