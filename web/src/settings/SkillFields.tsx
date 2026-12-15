import { cn } from '@/lib';
import { LIMITS, byteLength, type UserSkill } from '@/data';
import { Help, fieldClass } from '@/forms';
import { textareaClass } from './SkillImportStep';
import type { SkillDraft } from './use-skill-draft';

const labelClass = 'px-1 text-sm font-medium text-muted-foreground';

export function SkillFields({
  existing,
  draft,
}: {
  existing: UserSkill | undefined;
  draft: SkillDraft;
}) {
  return (
    <>
      <div className="flex flex-col gap-2">
        <label htmlFor="skill-name" className={labelClass}>
          Name
        </label>
        <input
          id="skill-name"
          className={fieldClass}
          value={draft.name}
          maxLength={80}
          readOnly={!!existing}
          onChange={(e) => draft.setName(e.target.value)}
          placeholder="Release notes"
        />
        {existing && (
          <Help>
            Bots find it as <span className="font-mono">{existing.modelId}</span>. The name is fixed
            so past runs stay traceable.
          </Help>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor="skill-description" className={labelClass}>
          When to use it
        </label>
        <textarea
          id="skill-description"
          rows={3}
          className={textareaClass}
          value={draft.description}
          onChange={(e) => draft.setDescription(e.target.value)}
          placeholder="Use when someone asks for release notes or a changelog."
        />
        <Measure
          hint="The only part a bot reads before it decides to load the skill."
          used={draft.description.length}
          limit={LIMITS.description}
        />
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor="skill-body" className={labelClass}>
          Instructions
        </label>
        <textarea
          id="skill-body"
          rows={14}
          className={cn(textareaClass, 'font-mono text-sm')}
          value={draft.body}
          onChange={(e) => draft.setBody(e.target.value)}
          placeholder="Markdown. What to do, step by step."
          spellCheck={false}
        />
        <Measure
          hint="Plain text a bot treats as guidance, never as permission. No credentials."
          used={byteLength(draft.body)}
          limit={LIMITS.body}
          unit=" bytes"
        />
        <Help>Every group this bot is in can read this.</Help>
      </div>
    </>
  );
}

function Measure({
  hint,
  used,
  limit,
  unit = '',
}: {
  hint: string;
  used: number;
  limit: number;
  unit?: string;
}) {
  return (
    <Help className={cn('flex justify-between gap-3', used > limit && 'text-destructive')}>
      <span>{hint}</span>
      <span className="tabular shrink-0 whitespace-nowrap">
        {used.toLocaleString()} / {limit.toLocaleString()}
        {unit}
      </span>
    </Help>
  );
}
