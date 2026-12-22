import type { FormEvent, ReactNode } from 'react';
import { cn } from '@/lib';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { ModalToastViewport } from '@/components';
import { useWorkspace } from '@/workspace-context';

export function PanelSheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  onSubmit,
  wide,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  onSubmit?: () => void;
  wide?: boolean;
}) {
  const { narrow } = useWorkspace();
  const submit = onSubmit
    ? (event: FormEvent) => {
        event.preventDefault();
        onSubmit();
      }
    : undefined;
  const body = (
    <>
      <div className="flex flex-col gap-1 px-5 pt-5 pb-3 pr-12">
        <SheetTitle className="text-lg font-semibold">{title}</SheetTitle>
        {description && (
          <SheetDescription className="text-sm text-muted-foreground">
            {description}
          </SheetDescription>
        )}
      </div>
      <div className="scroll-quiet min-h-0 flex-1 overflow-y-auto px-5 pb-4">{children}</div>
      {footer && (
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border px-5 py-3 pb-[max(12px,env(safe-area-inset-bottom))]">
          {footer}
        </div>
      )}
    </>
  );
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={narrow ? 'bottom' : 'right'}
        className={cn(
          'gap-0 bg-background p-0',
          narrow
            ? 'max-h-[90dvh] rounded-t-[18px]'
            : wide
              ? 'w-full sm:max-w-[520px]'
              : 'w-full sm:max-w-[440px]',
        )}
      >
        {submit ? (
          <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
            {body}
          </form>
        ) : (
          body
        )}
        <ModalToastViewport />
      </SheetContent>
    </Sheet>
  );
}

export function Field({
  label,
  hint,
  children,
  htmlFor,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export const inputClass =
  'h-9 w-full rounded-[10px] border border-input bg-transparent px-3 text-base outline-none transition-colors placeholder:text-muted-foreground focus:border-ring disabled:opacity-50';
export const textareaClass =
  'w-full resize-none rounded-[10px] border border-input bg-transparent px-3 py-2 text-base outline-none transition-colors placeholder:text-muted-foreground focus:border-ring';

export function Problem({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {children}
    </p>
  );
}
