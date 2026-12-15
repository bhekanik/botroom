import { randomBytes } from 'node:crypto';

import type { ComputerApplication } from '../application/index.ts';
import { ApplicationFailure } from '../access/index.ts';
import { runViewerApp } from './computer-view-app.ts';
import { runViewerFrame } from './computer-view-browser.ts';
import { runViewerWorker } from './computer-view-worker.ts';

type ViewDocument = Awaited<ReturnType<ComputerApplication['readBotComputerViewDocument']>>;
type ViewShell = 'frame' | 'app';

const clientTag = '<script src="client.js"></script>';
const scriptValue = (value: string) => JSON.stringify(value).replaceAll('<', '\\u003c');

export function computerViewDocument(
  { html, client, worker, font, icon, jobId, mode }: ViewDocument,
  shell: ViewShell = 'frame',
) {
  if (!html.includes(clientTag) || /<\/?script|<!--/i.test(client))
    throw new ApplicationFailure('unavailable', 'The computer sent an unsupported screen viewer.');
  const nonce = randomBytes(24).toString('base64');
  const workerSource = `(${runViewerWorker.toString()})(function(WebSocket) {\n${worker}\n});`;
  const clientBody = `function(Worker) {\n${client}\n}`;
  const argumentsText = [
    scriptValue(workerSource),
    clientBody,
    scriptValue(jobId),
    scriptValue(mode),
  ];
  const run = shell === 'app' ? runViewerApp : runViewerFrame;
  const bootstrap = `(${run.toString()})(${argumentsText.join(',')});`;
  const body = html
    .replaceAll('inter.woff2', `data:font/woff2;base64,${font}`)
    .replace('favicon.ico', `data:image/x-icon;base64,${icon}`)
    .replace(clientTag, () => `<script nonce="${nonce}">${bootstrap}</script>`);
  return new Response(body, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; worker-src blob:; connect-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; sandbox allow-scripts`,
      'X-Frame-Options': 'SAMEORIGIN',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Referrer-Policy': 'no-referrer',
    },
  });
}
