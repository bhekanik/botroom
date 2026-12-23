import { useContext, useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { ChevronLeft, ChevronRight, Download, X, ZoomIn, ZoomOut } from 'lucide-react';
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '../ui/dialog';
import { Button } from '../ui/button';
import { buttonVariants } from '../ui/button-variants';
import { PdfPage } from './PdfPage';

import { KeepPdfLayout, openPdf } from './pdf-file';

type FileProps = { href: string; name: string };

export function PdfPreview({
  name,
  href,
  detail,
  className,
  children,
}: FileProps & { detail?: string; className: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        className={className}
        aria-label={`View PDF: ${name}${detail ? `, ${detail}` : ''}`}
      >
        {children}
      </DialogTrigger>
      <DialogContent
        aria-describedby={undefined}
        showCloseButton={false}
        className="h-dvh max-w-full grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden rounded-none p-0 sm:h-[92dvh] sm:max-w-[min(92vw,64rem)] sm:rounded-[14px]"
      >
        <header className="flex min-w-0 items-center gap-1 border-b border-border pt-[max(0.25rem,env(safe-area-inset-top))] pr-1 pb-1 pl-4 sm:py-2 sm:pr-2">
          <DialogTitle className="min-w-0 flex-1 truncate text-base leading-normal" title={name}>
            {name}
          </DialogTitle>
          <a
            href={href}
            download={name}
            aria-label="Download PDF"
            className={buttonVariants({ variant: 'ghost', className: 'size-11 sm:h-8 sm:w-auto' })}
          >
            <Download aria-hidden />
            <span className="hidden sm:inline">Download</span>
          </a>
          <DialogClose
            render={<Button variant="ghost" size="icon" className="size-11 sm:size-8" />}
            aria-label="Close"
          >
            <X aria-hidden />
          </DialogClose>
        </header>
        {open && <PdfReader key={href} href={href} />}
      </DialogContent>
    </Dialog>
  );
}

function PdfReader({ href }: Pick<FileProps, 'href'>) {
  const keepLayout = useContext(KeepPdfLayout);
  useLayoutEffect(() => keepLayout?.(), [keepLayout]);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(100);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void openPdf(href, signal)
      .then((document) => {
        if (!signal.aborted) setPdf(document);
      })
      .catch(() => {
        if (!signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [href]);

  if (failed)
    return (
      <p className="m-auto px-6 text-center" role="alert">
        Couldn’t preview this PDF. Try downloading it.
      </p>
    );
  if (!pdf)
    return (
      <p className="m-auto" role="status">
        Opening PDF…
      </p>
    );
  return (
    <div className="grid min-h-0 min-w-0 grid-rows-[minmax(0,1fr)_auto]">
      <PdfPage key={page} pdf={pdf} page={page} zoom={zoom} />
      <div className="flex flex-wrap items-center justify-center border-t border-border p-1.5 sm:gap-x-1 pb-[max(0.375rem,env(safe-area-inset-bottom))] tabular-nums">
        <Button
          variant="ghost"
          size="icon-lg"
          className="max-sm:size-11"
          aria-label="Previous page"
          disabled={page === 1}
          onClick={() => setPage(page - 1)}
        >
          <ChevronLeft aria-hidden />
        </Button>
        <span className="text-sm" aria-live="polite">
          {page} of {pdf.numPages}
        </span>
        <Button
          variant="ghost"
          size="icon-lg"
          className="max-sm:size-11"
          aria-label="Next page"
          disabled={page === pdf.numPages}
          onClick={() => setPage(page + 1)}
        >
          <ChevronRight aria-hidden />
        </Button>
        <span className="mx-1 h-5 border-l border-border" />
        <Button
          variant="ghost"
          size="icon-lg"
          className="max-sm:size-11"
          aria-label="Zoom out"
          disabled={zoom === 100}
          onClick={() => setZoom(zoom - 25)}
        >
          <ZoomOut aria-hidden />
        </Button>
        <Button
          variant="ghost"
          className="w-14 max-sm:h-11"
          aria-label="Fit to width"
          onClick={() => setZoom(100)}
        >
          {zoom}%
        </Button>
        <Button
          variant="ghost"
          size="icon-lg"
          className="max-sm:size-11"
          aria-label="Zoom in"
          disabled={zoom === 300}
          onClick={() => setZoom(zoom + 25)}
        >
          <ZoomIn aria-hidden />
        </Button>
      </div>
    </div>
  );
}
