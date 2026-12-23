import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

export function EditMessage({
  text,
  pending,
  onCancel,
  onSend,
}: {
  text: string;
  pending: boolean;
  onCancel: () => void;
  onSend: (text: string) => Promise<boolean>;
}) {
  const [value, setValue] = useState(text);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    box.current?.focus();
    box.current?.setSelectionRange(text.length, text.length);
  }, [text]);
  const changed = value.trim() !== '' && value !== text;
  const send = async () => {
    if (changed && !pending && (await onSend(value))) onCancel();
  };
  return (
    <form
      aria-label="Edit message"
      className="flex w-full max-w-[80%] flex-col items-end gap-2 self-end"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <Label className="sr-only" htmlFor="edit-message">
        Edit your message
      </Label>
      <Textarea
        id="edit-message"
        ref={box}
        value={value}
        rows={Math.min(8, Math.max(2, value.split('\n').length))}
        maxLength={32000}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onCancel();
          } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void send();
          }
        }}
        className="px-4 text-body"
      />
      <div className="flex items-center gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={!changed || pending}>
          {pending ? 'Sending…' : 'Send'}
        </Button>
      </div>
    </form>
  );
}
