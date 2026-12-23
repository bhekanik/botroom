import { errorMessage, attachmentDeletePath, resourcePath } from '@/data';
import { isPdf, PdfPreview } from '@/components';
import { useState } from 'react';
import { Download, FileText, Trash2 } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useWorkspace } from '@/workspace-context';
import { SHARING } from './ComposerTools';
import { composerFiles } from './use-composer-files';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { FieldError } from '@/components/ui/field';
import { Disclosure } from '@/forms';
import { Item } from '@/components/ui/item';

export function FilesDialog({
  open,
  onOpenChange,
  limits,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  limits: string;
  onAdd?: () => void;
}) {
  const { state, chatId, refresh } = useWorkspace();
  const [confirm, setConfirm] = useState<{ id: string; name: string } | null>(null);
  const [problem, setProblem] = useState('');
  const [deleting, setDeleting] = useState(false);
  const files = state.attachments.filter((file) => file.chatId === chatId);

  async function remove(id: string) {
    if (!chatId || deleting) return;
    setDeleting(true);
    setProblem('');
    try {
      await composerFiles().request(attachmentDeletePath(chatId, id), { method: 'POST' });
      await refresh();
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setDeleting(false);
      setConfirm(null);
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="gap-0 p-0 sm:max-w-[520px]">
          <div className="px-6 pt-6 pb-4">
            <DialogTitle className="text-xl font-semibold">Private conversation files</DialogTitle>
            <DialogDescription className="mt-1 text-sm text-muted-foreground">
              {SHARING}
            </DialogDescription>
          </div>
          <div className="max-h-[50vh] overflow-y-auto px-6">
            <h3 className="mb-2 text-sm font-medium text-foreground">In this chat</h3>
            {!chatId || !files.length ? (
              <div className="flex min-h-12 items-center gap-3 rounded-[10px] border border-dashed border-border px-3 py-2">
                <p className="min-w-0 flex-1 text-sm text-muted-foreground">
                  No private files in this chat.
                </p>
                {onAdd && (
                  <Button onClick={onAdd} variant="outline">
                    Add a file
                  </Button>
                )}
              </div>
            ) : (
              <ul className="flex flex-col divide-y divide-border rounded-[10px] border border-border">
                {files.map((file) => {
                  const live = ['ready', 'linked'].includes(file.status);
                  return (
                    <Item render={<li />} key={file.id} className="min-h-12 px-3 py-2">
                      <FileText
                        aria-hidden
                        className="size-4 shrink-0 text-muted-foreground"
                        strokeWidth={1.75}
                      />
                      {live && isPdf(file.name, file.mime) ? (
                        <PdfPreview
                          name={file.name}
                          href={resourcePath('attachment', file.id)}
                          className="flex min-h-11 min-w-0 flex-1 flex-col justify-center rounded-md text-left hover:underline"
                        >
                          <span className="truncate text-sm">{file.name}</span>
                          <span className="truncate text-xs text-muted-foreground">
                            {file.status} · View PDF
                          </span>
                        </PdfPreview>
                      ) : (
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-sm text-foreground">{file.name}</span>
                          <span className="text-xs text-muted-foreground">{file.status}</span>
                        </span>
                      )}
                      {live && (
                        <>
                          <a
                            href={resourcePath('attachment', file.id)}
                            aria-label={`Download ${file.name}`}
                            className={buttonVariants({ variant: 'ghost', size: 'icon' })}
                          >
                            <Download className="size-4" strokeWidth={1.75} />
                          </a>
                          <Button
                            aria-label={`Delete ${file.name}`}
                            onClick={() => setConfirm({ id: file.id, name: file.name })}
                            variant="ghost-destructive"
                            size="icon"
                          >
                            <Trash2 className="size-4" strokeWidth={1.75} />
                          </Button>
                        </>
                      )}
                    </Item>
                  );
                })}
              </ul>
            )}
            {problem && <FieldError className="mt-2">{problem}</FieldError>}
            <Disclosure summary="How files are kept" className="mt-5 px-0">
              <ul className="flex flex-col gap-2.5 text-sm text-muted-foreground">
                <li>{limits}</li>
                <li>
                  Unsent uploads expire after 24 hours; sent files 30 days after they’re linked.
                  Hourly and startup cleanup removes the bytes.
                </li>
                <li>
                  Delete removes the local bytes and stops future use as input. Earlier answers,
                  provider transmissions and backups can’t be recalled.
                </li>
                <li>
                  Restore all databases and the private attachment folder together; never restore
                  older bytes over newer deletion records.
                </li>
              </ul>
            </Disclosure>
          </div>
          <div className="h-6" />
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={!!confirm}
        onOpenChange={(next) => {
          if (!next) setConfirm(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {confirm?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              The private bytes are removed and the bot can’t use this file again. Answers it
              already gave stay in the chat.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep file</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleting}
              onClick={() => confirm && void remove(confirm.id)}
            >
              Delete private bytes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
