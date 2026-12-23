import { byteLength, LIMITS } from '@/data';
import type { Edit } from './skill-edit';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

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
        <Label htmlFor={`${id}-name`}>Name</Label>
        <Input
          id={`${id}-name`}
          value={edit.name}
          maxLength={80}
          onChange={(e) => onChange({ name: e.target.value })}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-description`}>When to use it</Label>
        <Textarea
          id={`${id}-description`}
          rows={2}
          className="resize-y"
          value={edit.description}
          onChange={(e) => onChange({ description: e.target.value })}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-body`}>Instructions</Label>
        <Textarea
          id={`${id}-body`}
          rows={8}
          spellCheck={false}
          className="font-mono text-sm resize-y"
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
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Remove ${f.path}`}
                onClick={() => onChange({ files: edit.files.filter((x) => x.path !== f.path) })}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
