import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { Skills } from '../../../../contracts/generated/api-types.generated.ts';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { SelectField, Disclosure, Mono, Problem } from '@/forms';
import { TextAction } from '../rows';
import { Textarea } from '@/components/ui/textarea';
import { Card } from '@/components/ui/card';
import { Item } from '@/components/ui/item';

export type CatalogSkill = Skills['skills'][number];
export type SkillChoice = { id: string; enabled: boolean; error?: string };
export type SkillChange =
  | { enabled: boolean }
  | { version: string }
  | { text: string }
  | { reset: true }
  | { revert: number };

function SkillRowDetails({
  skill,
  busy,
  onChange,
}: {
  skill: CatalogSkill;
  busy: boolean;
  onChange: (body: SkillChange) => Promise<boolean>;
}) {
  const savedText = skill.detail?.origin === 'owner-imported' ? skill.detail.body : '';
  const [draftVersion, setDraftVersion] = useState<string | null>(null);
  const [draftOverride, setDraftOverride] = useState<string | null>(null);
  const [savedOverride, setSavedOverride] = useState(false);
  const version = draftVersion ?? skill.version;
  const override = draftOverride ?? savedText;
  return (
    <div className="flex flex-col gap-3 border-t border-border/70 px-3.5 py-3">
      {skill.global && (
        <p className="text-sm text-muted-foreground">
          Global default: {skill.global.enabled ? 'enabled' : 'disabled'} at {skill.global.version}
        </p>
      )}
      {skill.versions.length > 1 && (
        <div className="flex items-center gap-2">
          <SelectField
            label={`${skill.name} version`}
            value={version}
            options={skill.versions.map((v) => ({
              value: v.version,
              label: `${v.version} · ${v.origin}`,
            }))}
            onChange={setDraftVersion}
            className="flex-1"
          />
          <Button
            variant="outline"
            disabled={busy || version === skill.version}
            onClick={() =>
              void onChange({ version }).then((ok) => {
                if (ok) setDraftVersion(null);
              })
            }
          >
            Use version
          </Button>
        </div>
      )}
      <Textarea
        value={override}
        onChange={(e) => {
          setDraftOverride(e.target.value);
          setSavedOverride(false);
        }}
        maxLength={8192}
        rows={3}
        aria-label={`${skill.name} owner text`}
        placeholder="Optional owner text override (untrusted: no scripts, hooks or permissions)"
      />
      <div className="flex flex-wrap items-center justify-end gap-2">
        {savedOverride && (
          <span role="status" className="mr-auto text-xs text-muted-foreground">
            Text override saved.
          </span>
        )}
        {!skill.inherited && (
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() =>
              void onChange({ reset: true }).then((ok) => {
                if (ok) {
                  setDraftOverride(null);
                  setDraftVersion(null);
                  setSavedOverride(false);
                }
              })
            }
          >
            Reset to inherited
          </Button>
        )}
        <Button
          variant="outline"
          disabled={busy || !override.trim() || override === savedText}
          onClick={() =>
            void onChange({ text: override }).then((ok) => {
              if (ok) {
                setDraftOverride(null);
                setSavedOverride(true);
              }
            })
          }
        >
          Save text override
        </Button>
      </div>
      <Disclosure summary="Exact guidance, source, licence and hash">
        <Mono>{JSON.stringify(skill.detail, null, 2)}</Mono>
      </Disclosure>
    </div>
  );
}

export function SkillRow({
  skill,
  busy,
  choice,
  onChange,
}: {
  skill: CatalogSkill;
  busy: boolean;
  choice: SkillChoice | null;
  onChange: (body: SkillChange) => Promise<boolean>;
}) {
  const [expanded, setExpanded] = useState(false);
  const where = skill.inherited ? 'Inherited' : 'Override for this bot';
  const pending = choice !== null && !choice.error;
  const enabled = pending ? choice.enabled : skill.enabled;
  return (
    <Card variant="plain" size="none" className="block">
      <Item>
        <Button
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
          variant="bare"
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <ChevronRight
            aria-hidden
            className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${expanded ? 'rotate-90' : ''}`}
            strokeWidth={1.75}
          />
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-base">{skill.name}</span>
            <span className="truncate text-sm text-muted-foreground">
              {where} · {skill.version}
            </span>
          </span>
        </Button>
        <Switch
          checked={enabled}
          disabled={busy}
          aria-busy={pending}
          onCheckedChange={(enabled) => void onChange({ enabled })}
          aria-label={`${enabled ? 'Disable' : 'Enable'} ${skill.name}`}
        />
      </Item>
      {choice?.error && (
        <div className="flex items-center gap-2 px-3.5 pb-2.5">
          <Problem>{choice.error}</Problem>
          <TextAction disabled={busy} onClick={() => void onChange({ enabled: choice.enabled })}>
            Try again
          </TextAction>
        </div>
      )}
      {expanded && <SkillRowDetails skill={skill} busy={busy} onChange={onChange} />}
    </Card>
  );
}
