import { cliArchive, cliScript } from './cli-archive.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isAcceptableEncoding, rejectEncoding, send } from './json-reply.ts';
import { helperArchive } from './helper-archive.ts';
import { installScript } from './install-script.ts';
import { body } from './request-input.ts';

type InstallExecution = { enrollmentStep(code: unknown, step: unknown): unknown };
const PROGRESS_PER_MINUTE = 120;
const MAX_TRACKED = 1000;

const plain = (res: ServerResponse, status: number, type: string, payload: string | Buffer) => {
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(payload);
};

export function createInstallRoutes({
  execution,
  origin,
  cliOrigin,
}: {
  execution: InstallExecution;
  origin: () => string;
  cliOrigin: string;
}) {
  const attempts = new Map<string | undefined, { until: number; count: number }>();
  return async function handle(
    req: IncomingMessage,
    res: ServerResponse,
    pathname: string,
  ): Promise<boolean> {
    if (
      req.method === 'GET' &&
      (pathname === '/install/cli.sh' || pathname === '/install/cli.tgz')
    ) {
      const { sha256, bytes } = await cliArchive();
      if (pathname.endsWith('.sh'))
        plain(res, 200, 'text/x-shellscript; charset=utf-8', cliScript(cliOrigin, sha256));
      else plain(res, 200, 'application/gzip', bytes);
      return true;
    }
    if (req.method === 'GET' && pathname === '/install/computer.sh') {
      const { sha256, wsVersion } = await helperArchive();
      plain(
        res,
        200,
        'text/x-shellscript; charset=utf-8',
        installScript({ origin: origin(), sha256, wsVersion }),
      );
      return true;
    }
    if (req.method === 'GET' && pathname === '/install/helper.tgz') {
      const { bytes } = await helperArchive();
      plain(res, 200, 'application/gzip', bytes);
      return true;
    }
    if (req.method === 'POST' && pathname === '/api/worker/enroll/progress') {
      if (!isAcceptableEncoding(req.headers['accept-encoding'])) return (rejectEncoding(res), true);
      if (!req.headers['content-type']?.startsWith('application/json'))
        return (send(res, 415, { error: 'Expected application/json.' }), true);
      const now = Date.now();
      for (const [key, value] of attempts) if (value.until < now) attempts.delete(key);
      const ip = req.socket.remoteAddress;
      const seen = attempts.get(ip) ?? { until: now + 60_000, count: 0 };
      if (++seen.count > PROGRESS_PER_MINUTE || attempts.size > MAX_TRACKED)
        return (send(res, 429, { error: 'Too many setup updates.' }), true);
      attempts.set(ip, seen);
      const { code, step } = (await body(req)) as { code?: unknown; step?: unknown };
      try {
        send(res, 200, execution.enrollmentStep(code, step));
      } catch (error) {
        send(res, 400, { error: error instanceof Error ? error.message : 'Setup update refused.' });
      }
      return true;
    }
    return false;
  };
}
