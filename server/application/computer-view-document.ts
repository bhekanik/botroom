import { ApplicationFailure } from '../access/index.ts';
import type { PersonView } from '../computers/index.ts';

const ASSET_CACHE_TTL_MS = 10 * 60_000;
const ASSET_CACHE_MAX = 32;

type CachedBundle = {
  at: number;
  html: string;
  client: string;
  worker: string;
  font: string;
  icon: string;
};

export type ViewerAssetCache = Map<string, CachedBundle>;

export function createViewerAssetCache(): ViewerAssetCache {
  return new Map();
}

export function viewerUnavailable() {
  return new ApplicationFailure(
    'unavailable',
    'The computer could not send its screen. Try again.',
  );
}

export async function readViewerDocument(view: PersonView, cache?: ViewerAssetCache) {
  const key = `${view.workerId}:${view.mode}`;
  const now = Date.now();
  const cached = cache?.get(key);
  if (cached && now - cached.at < ASSET_CACHE_TTL_MS) {
    return {
      html: cached.html,
      client: cached.client,
      worker: cached.worker,
      font: cached.font,
      icon: cached.icon,
      jobId: view.jobId,
      mode: view.mode,
    };
  }
  const read = async (path: string) => {
    const asset = await view.asset(path).catch(() => {
      throw viewerUnavailable();
    });
    if (asset.status !== 200) throw viewerUnavailable();
    return asset.body;
  };
  const page = await read('/');
  const [client, worker, font, icon] = await Promise.all([
    read('/client.js'),
    read('/worker.js'),
    read('/inter.woff2'),
    read('/favicon.ico'),
  ]);
  const bundle: CachedBundle = {
    at: now,
    html: page.toString(),
    client: client.toString(),
    worker: worker.toString(),
    font: font.toString('base64'),
    icon: icon.toString('base64'),
  };
  if (cache) {
    if (cache.size >= ASSET_CACHE_MAX) {
      const oldest = cache.keys().next().value;
      if (oldest) cache.delete(oldest);
    }
    cache.set(key, bundle);
  }
  return {
    html: bundle.html,
    client: bundle.client,
    worker: bundle.worker,
    font: bundle.font,
    icon: bundle.icon,
    jobId: view.jobId,
    mode: view.mode,
  };
}
