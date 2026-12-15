import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';

export function PdfPage({
  pdf,
  page,
  zoom,
}: {
  pdf: PDFDocumentProxy;
  page: number;
  zoom: number;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    const container = holder.current!;
    let disposed = false;
    let observer: ResizeObserver | undefined;
    let rendering: RenderTask | undefined;
    async function draw() {
      const sheet = await pdf.getPage(page);
      if (disposed) return;
      const base = sheet.getViewport({ scale: 1 });
      void sheet
        .getTextContent()
        .then((content) => {
          if (!disposed)
            setText(content.items.map((item) => ('str' in item ? item.str : '')).join(' '));
        })
        .catch(() => {
          if (!disposed) setText('');
        });
      let width = 0;
      observer = new ResizeObserver(([entry]) => {
        const next = entry?.contentRect.width;
        if (!next || next === width || disposed) return;
        width = next;
        rendering?.cancel();
        const canvas = document.createElement('canvas');
        const scale = Math.min(
          (width * window.devicePixelRatio) / base.width,
          Math.sqrt(12000000 / (base.width * base.height)),
        );
        const viewport = sheet.getViewport({ scale });
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        canvas.className = 'block w-full bg-white shadow-sm';
        canvas.setAttribute('aria-hidden', 'true');
        const task = sheet.render({ canvas, viewport });
        rendering = task;
        void task.promise
          .then(() => {
            if (!disposed && rendering === task) container.replaceChildren(canvas);
          })
          .catch(() => {
            if (!disposed && rendering === task) setFailed(true);
          });
      });
      observer.observe(container);
    }
    void draw().catch(() => {
      if (!disposed) setFailed(true);
    });
    return () => {
      disposed = true;
      observer?.disconnect();
      rendering?.cancel();
    };
  }, [page, pdf]);

  return (
    <div
      className="min-h-0 min-w-0 overflow-auto overscroll-contain bg-muted p-2 sm:p-4"
      role="region"
      aria-label={`Page ${page}`}
      tabIndex={0}
    >
      {failed && (
        <p role="alert" className="p-4 text-center">
          Couldn’t show this page. Try downloading the PDF.
        </p>
      )}
      <div
        ref={holder}
        style={{ width: `${zoom}%` }}
        className="empty:aspect-[1/1.414] empty:bg-background"
      />
      <p className="sr-only">{text}</p>
    </div>
  );
}
