import { Download, FileText, LockKeyhole } from 'lucide-react';
import { PdfPreview, isPdf } from '@/components';
import { buttonVariants } from '@/components/ui/button-variants';
import { resourcePath, bytesLabel } from '@/data';
import type { PanelClientArtifact } from '../../../contracts/generated/api-types.generated.ts';
import { cn } from '@/lib';

export function ComputerFileCard({ file }: { file: PanelClientArtifact }) {
  const href = resourcePath('artifact', file.id);
  const pdf = isPdf(file.name);
  return (
    <div className="flex gap-3 pt-1">
      <div className="w-5 shrink-0" />
      <article
        aria-label={`File: ${file.name}`}
        className="min-w-0 max-w-md flex-1 overflow-hidden rounded-card border border-border bg-card text-card-foreground"
      >
        <div className="flex items-start gap-3 p-3">
          <FileText
            aria-hidden
            className="mt-0.5 size-6 shrink-0 text-muted-foreground"
            strokeWidth={1.5}
          />
          <div className="min-w-0 flex-1">
            <p className="break-words text-base font-medium">{file.name}</p>
            <p className="mt-0.5 text-sm text-muted-foreground">{bytesLabel(file.bytes)}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1 border-t border-border px-3 py-2">
          <span className="mr-auto flex items-center gap-1.5 text-xs text-muted-foreground">
            <LockKeyhole aria-hidden className="size-3.5" />
            Only you
          </span>
          {pdf && (
            <PdfPreview
              name={file.name}
              href={href}
              className={cn(buttonVariants({ variant: 'secondary' }), 'h-11 px-3 sm:h-8')}
            >
              View PDF
            </PdfPreview>
          )}
          <a
            href={href}
            download={file.name}
            aria-label={`Download ${file.name}`}
            className={cn(
              buttonVariants({ variant: pdf ? 'ghost' : 'secondary' }),
              'h-11 px-3 sm:h-8',
            )}
          >
            <Download aria-hidden className="size-4" />
            <span className={pdf ? 'hidden sm:inline' : undefined}>Download</span>
          </a>
        </div>
      </article>
    </div>
  );
}
