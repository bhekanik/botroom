import { imageLabels } from './person-desktop.ts';
import type { LabelRecord, PodmanHost } from './computer-host.ts';

export const COMPUTER_VIEW_CAPABILITY = 'computer:view';
export const COMPUTER_VIEW_WATCH_CAPABILITY = 'computer:view-watch';
export const VIEWER_LABEL = 'org.botroom.viewer';
export const VIEWER_VERSION = 'voxl-21f194f9';
export const VIEW_ASSETS: ReadonlySet<string> = new Set([
  '/',
  '/index.html',
  '/client.js',
  '/worker.js',
  '/favicon.ico',
  '/inter.woff2',
]);
export const VIEW_SOCKET = '/ws';

export function carriesViewer(labels: LabelRecord | null | undefined): boolean {
  return !!labels && typeof labels === 'object' && labels[VIEWER_LABEL] === VIEWER_VERSION;
}

export async function imageCarriesViewer(
  host: PodmanHost,
  image: unknown,
  deadline?: number,
): Promise<boolean> {
  return carriesViewer(await imageLabels(host, image, deadline));
}
