import { byteLength, LIMITS } from '@/data';
import type { Edit } from './skill-edit';

const field =
  'w-full rounded-[10px] border border-input bg-background px-3 py-2 text-base text-foreground outline-none transition-colors duration-[120ms] placeholder:text-muted-foreground focus-visible:border-ring';

export function SkillDraftFields({
  id,
  edit,
  onChange,
}: {
  id: string;
  edit: Edit;
  onChange: (patch: Partial<Edit>) => void;
}) {
  return (
    <>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-name`} className="text-sm font-medium text-muted-foreground">
          Name
        </label>
        <input
          id={`${id}-name`}
          className={`${field} h-9 py-0`}
          value={edit.name}
          maxLength={80}
          onChange={(e) => onChange({ name: e.target.value })}
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-description`} className="text-sm font-medium text-muted-foreground">
          When to use it
        </label>
        <textarea
          id={`${id}-description`}
          rows={2}
          className={field}
          value={edit.description}
          onChange={(e) => onChange({ description: e.target.value })}
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-body`} className="text-sm font-medium text-muted-foreground">
          Instructions
        </label>
        <textarea
          id={`${id}-body`}
          rows={8}
          spellCheck={false}
          className={`${field} font-mono text-sm leading-6`}
          value={edit.body}
          onChange={(e) => onChange({ body: e.target.value })}
        />
        <p
          className={
            byteLength(edit.body) > LIMITS.body
              ? 'text-right text-xs text-destructive'
              : 'text-right text-xs'
          }
        >
          <span className="tabular">
            {byteLength(edit.body).toLocaleString()} / {LIMITS.body.toLocaleString()} bytes
          </span>
        </p>
      </div>
      {edit.files.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm" aria-label="Support files">
          {edit.files.map((f) => (
            <li key={f.path} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-mono">{f.path}</span>
              <button
                type="button"
                className="h-7 rounded-[6px] px-2 text-muted-foreground hover:bg-accent hover:text-foreground"
                aria-label={`Remove ${f.path}`}
                onClick={() => onChange({ files: edit.files.filter((x) => x.path !== f.path) })}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
