import { net } from 'electron';
import type { Reply } from './server-check.ts';

const TIMEOUT_MS = 10_000;
const MAX_BODY = 64 * 1024;

export const ask = (url: string) =>
  new Promise<Reply>((resolve) => {
    const request = net.request({ url, redirect: 'manual', credentials: 'omit' });
    const finish = (reply: Reply) => {
      clearTimeout(timer);
      resolve(reply);
      request.abort();
    };
    const timer = setTimeout(finish, TIMEOUT_MS, { kind: 'failed', reason: 'timed out' });
    request.on('redirect', (_status, _method, to) => finish({ kind: 'redirect', to }));
    request.on('error', (error) => finish({ kind: 'failed', reason: error.message }));
    request.on('response', (response) => {
      let body = '';
      const answer = () => finish({ kind: 'answer', status: response.statusCode, body });
      response.on('data', (chunk) => {
        body += chunk.toString('utf8');
        if (body.length > MAX_BODY) answer();
      });
      response.on('end', answer);
      response.on('error', (error: Error) => finish({ kind: 'failed', reason: error.message }));
    });
    request.end();
  });
