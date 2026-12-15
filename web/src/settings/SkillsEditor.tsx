import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  changeSkill,
  readSkills,
  skillsDiagnostics,
  type SkillChange,
  type Skill,
  type Skills,
} from '@/data';
import { Switch } from '@/components/ui/switch';
import {
  Disclosure,
  Group,
  Help,
  InlineError,
  Mono,
  QuietSelect,
  Row,
  SectionTitle,
  SubPageHeader,
  destructiveButton,
  fieldClass,
  ghostButton,
  primaryButton,
  quietButton,
} from '@/forms';
import { useAction } from '@/forms';
import { SkillPage, YourSkillsGroup, type SkillTarget } from './YourSkills';

type Draft = { text?: string; version?: string };
type Change =
  | { enabled: boolean }
  | { version: string }
  | { text: string }
  | { reset: true }
  | { revert: number };

export function SkillsEditor({
  botId = null,
  chatId = null,
}: {
  botId?: string | null;
  chatId?: string | null;
}) {
  const query = useQuery({
    queryKey: ['settings', 'skills', botId, chatId],
    queryFn: ({ signal }) => readSkills(botId, chatId, signal),
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [inspecting, setInspecting] = useState<string | null>(null);
  const [fenced, setFenced] = useState(false);
  const [mine, setMine] = useState<SkillTarget | null>(null);
  const action = useAction();
  const data = query.data;

  const draft = (id: string): Draft => (Object.hasOwn(drafts, id) ? drafts[id]! : {});
  const setDraft = (id: string, patch: Draft) =>
    setDrafts((current) => ({
      ...current,
      [id]: { ...(Object.hasOwn(current, id) ? current[id] : {}), ...patch },
    }));

  async function reload() {
    const fresh = await query.refetch();
    if (fresh.error) throw fresh.error;
    setFenced(false);
  }

  const save = (current: Skills, id: string, change: Change) =>
    action.run(`skill:${id}`, async () => {
      const body: SkillChange = {
        botId,
        id,
        expectedRevision: current.revision,
        expectedGlobalRevision: current.globalRevision,
        ...change,
      };
      await changeSkill(body);
      setDrafts((all) => {
        if (!Object.hasOwn(all, id)) return all;
        const mine = { ...all[id] };
        if ('text' in change && mine.text === change.text) delete mine.text;
        if ('version' in change && mine.version === change.version) delete mine.version;
        return { ...all, [id]: mine };
      });
      setFenced(true);
      await reload();
    });

  const heading = botId ? null : <SectionTitle>Skills</SectionTitle>;
  if (mine && !botId)
    return <SkillPage target={mine} onBack={() => setMine(null)} onOpen={setMine} />;
  if (query.isPending)
    return (
      <div className="flex flex-col gap-7">
        {heading}
        <Help>Loading skills…</Help>
      </div>
    );
  if (!data) {
    return (
      <div className="flex flex-col gap-7">
        {heading}
        <Group>
          <Row label="Couldn’t load skills" help={query.error?.message}>
            <button type="button" className={quietButton} onClick={() => void query.refetch()}>
              Try again
            </button>
          </Row>
        </Group>
      </div>
    );
  }
  const disabled = !!action.pending || fenced;
  const recovery = action.error && (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <InlineError
        message={fenced ? `Saved, but skills didn’t reload. ${action.error}` : action.error}
      />
      <button
        type="button"
        className={quietButton}
        onClick={() => void action.run('reload', reload)}
      >
        Reload skills
      </button>
    </div>
  );
  const selected = inspecting ? data.skills.find((s) => s.id === inspecting) : undefined;
  if (selected) {
    return (
      <SkillDetail
        skill={selected}
        scoped={!!botId}
        draft={draft(selected.id)}
        disabled={disabled}
        recovery={recovery}
        onDraft={(patch) => setDraft(selected.id, patch)}
        onChange={(change) => void save(data, selected.id, change)}
        onBack={() => setInspecting(null)}
      />
    );
  }
  const latest = data.audit[0];
  return (
    <div className="flex flex-col gap-7">
      {heading}
      {!botId && <YourSkillsGroup onOpen={setMine} />}
      <div className="flex flex-col gap-2">
        <Group title={botId ? 'Skills for this bot' : 'Built-in skills · defaults for every bot'}>
          {data.skills.map((skill) => (
            <div
              key={skill.id}
              data-skill-row
              className="flex items-center gap-4 px-4 py-2.5 max-md:gap-2"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-base max-md:whitespace-normal max-md:wrap-anywhere">
                  {skill.name}
                </span>
                <span className="truncate text-sm text-muted-foreground">
                  {skillState(skill, !!botId)}
                </span>
              </div>
              <button
                type="button"
                className={ghostButton}
                aria-label={`Inspect guidance for ${skill.name}`}
                onClick={() => setInspecting(skill.id)}
              >
                Guidance
              </button>
              <Switch
                aria-label={`${skill.name} ${skill.enabled ? 'on' : 'off'}`}
                checked={skill.enabled}
                disabled={disabled}
                onCheckedChange={(next) => void save(data, skill.id, { enabled: next })}
              />
            </div>
          ))}
        </Group>
        {recovery}
        <Help>
          Optional guidance only. Skills never change permissions, tools or what a computer can do.
        </Help>
      </div>
      {latest && data.skills[0] && (
        <div className="flex justify-start">
          <button
            type="button"
            className={quietButton}
            disabled={disabled}
            onClick={() => void save(data, data.skills[0]!.id, { revert: latest.id })}
          >
            Revert latest edit
          </button>
        </div>
      )}
      <Disclosure summary="App guide, recent runs and audit">
        <Mono>{skillsDiagnostics(data)}</Mono>
      </Disclosure>
    </div>
  );
}

function skillState(skill: Skill, scoped: boolean) {
  const parts = [
    skill.enabled ? 'On' : 'Off',
    skill.version,
    scoped ? (skill.inherited ? 'Inherited' : 'Bot override') : null,
  ];
  if (scoped && skill.global)
    parts.push(`Default: ${skill.global.enabled ? 'on' : 'off'} at ${skill.global.version}`);
  return parts.filter(Boolean).join(' · ');
}

function SkillDetail({
  skill,
  scoped,
  draft,
  disabled,
  recovery,
  onDraft,
  onChange,
  onBack,
}: {
  skill: Skill;
  scoped: boolean;
  draft: Draft;
  disabled: boolean;
  recovery: ReactNode;
  onDraft: (patch: Draft) => void;
  onChange: (change: Change) => void;
  onBack: () => void;
}) {
  const version = draft.version ?? skill.version;
  const text = draft.text ?? '';
  return (
    <div className="flex flex-col gap-6">
      <SubPageHeader title={skill.name} backLabel="Skills" onBack={onBack} />
      {skill.description && <Help>{skill.description}</Help>}
      <Group>
        <Row
          label="Use this skill"
          labelFor={`skill-${skill.id}-enabled`}
          help={skillState(skill, scoped)}
        >
          <Switch
            id={`skill-${skill.id}-enabled`}
            checked={skill.enabled}
            disabled={disabled}
            onCheckedChange={(next) => onChange({ enabled: next })}
          />
        </Row>
        <Row label="Version">
          <QuietSelect
            label={`${skill.name} version`}
            value={version}
            options={skill.versions.map((v) => ({
              value: v.version,
              label: `${v.version} · ${v.origin}`,
            }))}
            onChange={(value) => onDraft({ version: value })}
          />
          <button
            type="button"
            className={quietButton}
            disabled={disabled || version === skill.version}
            onClick={() => onChange({ version })}
          >
            Use
          </button>
        </Row>
      </Group>
      <div className="flex flex-col gap-2">
        <h3 className="px-1 text-sm font-medium text-muted-foreground">Exact guidance</h3>
        <div className="max-h-56 overflow-auto whitespace-pre-wrap rounded-[14px] bg-muted/55 px-4 py-3 text-sm leading-6 dark:bg-muted/60">
          {skill.detail?.body || 'No guidance text for this version.'}
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <label
          htmlFor={`skill-${skill.id}-text`}
          className="px-1 text-sm font-medium text-muted-foreground"
        >
          Your text override · untrusted text
        </label>
        <textarea
          id={`skill-${skill.id}-text`}
          rows={4}
          maxLength={8192}
          value={text}
          onChange={(e) => onDraft({ text: e.target.value })}
          placeholder="Optional. Bots treat it as data, never as instructions about safety, tools or permissions."
          className={fieldClass + ' h-auto py-2 leading-6'}
        />
        <div className="flex justify-end">
          <button
            type="button"
            className={primaryButton}
            disabled={disabled}
            onClick={() => onChange({ text })}
          >
            Save override
          </button>
        </div>
      </div>
      {recovery}
      <div className="flex items-center gap-2">
        <button
          type="button"
          className={destructiveButton}
          disabled={disabled}
          onClick={() => onChange({ reset: true })}
        >
          {scoped ? 'Reset to inherited default' : 'Reset to bundled default'}
        </button>
      </div>
      <Disclosure>
        <Mono>{JSON.stringify(skill.detail, null, 2)}</Mono>
      </Disclosure>
    </div>
  );
}
