import { useRef } from 'react';
import { FileText, Plus } from 'lucide-react';
import { LIMITS, byteLength, readPicked, type SkillFileBody } from '@/data';
import { Group, Row } from '@/forms';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export function SupportFiles({
  files,
  onChange,
  onProblem,
  onSkipped,
  disabled,
}: {
  files: SkillFileBody[];
  onChange: (files: SkillFileBody[]) => void;
  onProblem: (message: string | null) => void;
  onSkipped: (skipped: { path: string; reason: string }[]) => void;
  disabled: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const add = async (list: FileList | null) => {
    if (!list?.length) return;
    onProblem(null);
    const picked = await readPicked(list);
    const known = new Set(files.map((f) => f.path.toLowerCase()));
    const fresh = picked.files.filter(
      (f) => f.path.toLowerCase() !== 'skill.md' && !known.has(f.path.toLowerCase()),
    );
    if (files.length + fresh.length > LIMITS.files)
      onProblem(`A skill keeps at most ${LIMITS.files} support files.`);
    else onChange([...files, ...fresh]);
    onSkipped(picked.skipped);
    if (input.current) input.current.value = '';
  };
  return (
    <Group
      title="Support files"
      action={
        <Button
          variant="ghost"
          size="sm"
          disabled={disabled || files.length >= LIMITS.files}
          onClick={() => input.current?.click()}
        >
          <Plus aria-hidden className="size-3.5" strokeWidth={2} />
          Add files
        </Button>
      }
    >
      <Input
        ref={input}
        type="file"
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-label="Add support files"
        onChange={(e) => void add(e.target.files)}
      />
      {!files.length && (
        <div className="px-4 py-3 text-sm text-muted-foreground">
          Optional reference notes a bot can read after loading the skill, like references/style.md.
        </div>
      )}
      {files.map((file) => (
        <Row
          key={file.path}
          label={
            <span className="flex items-center gap-2 font-mono text-sm">
              <FileText
                aria-hidden
                className="size-4 shrink-0 text-muted-foreground"
                strokeWidth={1.75}
              />
              <span className="truncate">{file.path}</span>
            </span>
          }
          help={`${byteLength(file.text).toLocaleString()} bytes${/^scripts\//i.test(file.path) || /\.(sh|py|js|mjs|ts|rb|ps1|bat)$/i.test(file.path) ? ' · stored as text, never run' : ''}`}
        >
          <Button
            variant="ghost"
            disabled={disabled}
            aria-label={`Remove ${file.path}`}
            onClick={() => onChange(files.filter((f) => f.path !== file.path))}
          >
            Remove
          </Button>
        </Row>
      ))}
    </Group>
  );
}
