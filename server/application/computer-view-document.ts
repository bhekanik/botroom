import { ApplicationFailure } from '../access/index.ts';
import type { PersonView } from '../computers/index.ts';

export function viewerUnavailable() {
  return new ApplicationFailure(
    'unavailable',
    'The computer could not send its screen. Try again.',
  );
}

export async function readViewerDocument(view: PersonView) {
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
  return {
    html: page.toString(),
    client: client.toString(),
    worker: worker.toString(),
    font: font.toString('base64'),
    icon: icon.toString('base64'),
    jobId: view.jobId,
    mode: view.mode,
  };
}
