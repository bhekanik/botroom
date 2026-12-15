import { useId, useState, type FormEvent } from 'react';
import {
  QuietSelect,
  fieldClass,
  focusOnMount,
  primaryButton,
  quietButton,
  type Option,
} from '@/forms';
import type { useAction } from '@/forms';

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
      <label htmlFor={`${id}-text`} className="sr-only">
        What should your bots know?
      </label>
      <input
        id={`${id}-text`}
        value={text}
        onChange={(event) => setText(event.target.value)}
        maxLength={300}
        ref={focusOnMount}
        placeholder="For example: I’m vegetarian"
        className={fieldClass}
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
          <button type="button" className={quietButton} onClick={onCancel}>
            Cancel
          </button>
          <button
            type="submit"
            className={primaryButton}
            disabled={!!action.pending || !text.trim()}
          >
            {action.pending === actionKey ? 'Saving…' : submitLabel}
          </button>
        </div>
      </div>
    </form>
  );
}
