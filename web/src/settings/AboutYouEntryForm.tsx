import { useId, useState, type FormEvent } from 'react';
import { QuietSelect, focusOnMount, type Option } from '@/forms';
import type { useAction } from '@/forms';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';

type Action = ReturnType<typeof useAction>;

export function EntryForm({
  options,
  action,
  actionKey,
  submitLabel,
  initialText = '',
  initialCategory = 'other',
  onSubmit,
  onCancel,
}: {
  options: Option[];
  action: Action;
  actionKey: string;
  submitLabel: string;
  initialText?: string;
  initialCategory?: string;
  onSubmit: (text: string, category: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(initialText);
  const [category, setCategory] = useState(
    options.some((o) => o.value === initialCategory)
      ? initialCategory
      : (options[0]?.value ?? 'other'),
  );
  const id = useId();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim()) onSubmit(text.trim(), category);
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-3 px-4 py-3">
      <Label htmlFor={`${id}-text`} className="sr-only">
        What should your bots know?
      </Label>
      <Input
        id={`${id}-text`}
        value={text}
        onChange={(event) => setText(event.target.value)}
        maxLength={300}
        ref={focusOnMount}
        placeholder="For example: I’m vegetarian"
      />
      <div className="flex items-center justify-between gap-2">
        <QuietSelect
          label="Category"
          value={category}
          options={options}
          onChange={setCategory}
          className="-ml-2"
        />
        <div className="flex gap-2">
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="submit"

            disabled={!!action.pending || !text.trim()}
          >
            {action.pending === actionKey ? 'Saving…' : submitLabel}
          </Button>
        </div>
      </div>
    </form>
  );
}
