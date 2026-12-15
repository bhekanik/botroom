import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';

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
      <label className="sr-only" htmlFor="edit-message">
        Edit your message
      </label>
      <textarea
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
        className="w-full resize-none rounded-[14px] border border-input bg-transparent px-4 py-2.5 text-body outline-none transition-colors focus:border-ring"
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
