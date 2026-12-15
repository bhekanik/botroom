import { createContext } from 'react';

export const isPdf = (name: string, mime?: string | null) =>
  /\.pdf$/i.test(name) || mime?.toLowerCase() === 'application/pdf';

export const KeepPdfLayout = createContext<(() => () => void) | null>(null);

export async function openPdf(href: string, signal: AbortSignal) {
  const [library, response] = await Promise.all([
    import('pdfjs-dist'),
    fetch(href, { signal, mode: 'same-origin', redirect: 'error', cache: 'no-store' }),
  ]);
  if (!response.ok) throw new Error('File unavailable');
  const data = new Uint8Array(await response.arrayBuffer());
  signal.throwIfAborted();
  if (new TextDecoder().decode(data.subarray(0, 5)) !== '%PDF-') throw new Error('Invalid PDF');
  library.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url,
  ).href;
  const task = library.getDocument({ data, useWorkerFetch: false });
  signal.addEventListener('abort', () => void task.destroy(), { once: true });
  return task.promise;
}
