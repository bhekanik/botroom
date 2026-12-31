import { useState } from 'react';
import { Download, FileText, ImageOff } from 'lucide-react';
import { resourcePath, type SentFile } from '@/data';
import { cn } from '@/lib';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

const available = (file: SentFile) => file.status === 'ready' || file.status === 'linked';
const isPhoto = (file: SentFile) => file.mime === 'image/png' || file.mime === 'image/jpeg';

function SentPhoto({
  file,
  small,
  onBroken,
}: {
  file: SentFile;
  small: boolean;
  onBroken: () => void;
}) {
  const [open, setOpen] = useState(false);
  const src = resourcePath('attachment', file.id);
  return (
    <>
      <Button
        onClick={() => setOpen(true)}
        aria-label={`View larger: ${file.name}`}
        variant="bare"
        className={cn(
          'block max-w-full overflow-hidden rounded-[14px] border border-border bg-muted',
          small ? 'h-36 min-w-24' : 'h-60 min-w-40',
        )}
      >
        <img
          src={src}
          alt={file.name}
          decoding="async"
          onError={onBroken}
          className="h-full max-w-full min-w-full object-cover"
        />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-[calc(100%-1rem)] gap-3 p-3 sm:max-w-[min(92vw,1200px)]">
          <DialogTitle className="sr-only">{file.name}</DialogTitle>
          <img
            src={src}
            alt={file.name}
            className="mx-auto block max-h-[78vh] max-w-full rounded-[10px] object-contain"
          />
          <div className="flex min-w-0 items-center gap-3 pr-1">
            <DialogDescription className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {file.name}
            </DialogDescription>
            <a
              href={src}
              download={file.name}
              aria-label={`Download ${file.name}`}
              className={buttonVariants({ variant: 'ghost', size: 'icon' })}
            >
              <Download aria-hidden className="size-4" strokeWidth={1.75} />
            </a>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function SentFileItem({ file, small }: { file: SentFile; small: boolean }) {
  const [broken, setBroken] = useState(false);
  const live = available(file);
  if (live && isPhoto(file) && !broken)
    return <SentPhoto file={file} small={small} onBroken={() => setBroken(true)} />;
  const Icon = isPhoto(file) ? ImageOff : FileText;
  const tile = (
    <>
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-sm text-foreground">{file.name}</span>
        {(!live || broken) && (
          <span className="text-xs text-muted-foreground">
            {live ? 'Couldn’t load this picture' : 'No longer available'}
          </span>
        )}
      </span>
    </>
  );
  const box =
    'flex min-h-11 max-w-72 items-center gap-2.5 rounded-[10px] border border-border bg-background px-3 py-2';
  return live ? (
    <a
      href={resourcePath('attachment', file.id)}
      download={file.name}
      aria-label={`Download ${file.name}`}
      className={cn(box, 'hover:bg-accent')}
    >
      {tile}
    </a>
  ) : (
    <div className={box}>{tile}</div>
  );
}

export function SentFiles({ files }: { files?: readonly SentFile[] }) {
  if (!files?.length) return null;
  return (
    <ul
      aria-label="Files you sent"
      className="flex max-w-[80%] flex-wrap items-end justify-end gap-2"
    >
      {files.map((file) => (
        <li key={file.id} className="min-w-0 max-w-full">
          <SentFileItem file={file} small={files.length > 1} />
        </li>
      ))}
    </ul>
  );
}
