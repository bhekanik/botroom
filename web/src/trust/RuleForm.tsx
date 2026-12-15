import { useRef, useState, type FormEvent } from 'react';
import { cn } from '@/lib';
import {
  viewerIsOwner,
  saveRule,
  testPolicy,
  type PolicyRuleInput,
  type PolicyEffect,
  type Policy,
  type PolicyRule,
} from '@/data';
import { useWorkspace } from '@/workspace-context';
import {
  Disclosure,
  Group,
  Help,
  InlineError,
  Mono,
  QuietSelect,
  Row,
  SubPageHeader,
  fieldClass,
  primaryButton,
  quietButton,
  useAction,
} from '@/forms';
import type { PatternKind } from './copy';
import { COMMAND_DECISIONS, DECISIONS, PATTERNS, actionWords, decisionWords } from './rule-words';

const ALL_BOTS = '*';
const PATH_MODES: { value: 'path' | 'pathPrefix'; label: string }[] = [
  { value: 'path', label: 'Exactly this path' },
  { value: 'pathPrefix', label: 'This folder and inside it' },
];

export type Editing = { id: string | null; rule: PolicyRule['rule'] | null; revision: number };

type Draft = {
  botId: string;
  action: string;
  decision: string;
  workspaceId: string;
  path: string;
  pathMode: 'path' | 'pathPrefix';
  resource: string;
  pattern: PatternKind;
  match: string;
};

function draftFrom(editing: Editing, fixedBot: string): Draft {
  const rule = editing.rule;
  const blank = { pattern: 'command' as PatternKind, match: '' };
  if (!rule)
    return {
      botId: fixedBot,
      action: 'file_write',
      decision: 'ask',
      workspaceId: '',
      path: '',
      pathMode: 'path',
      resource: '',
      ...blank,
    };
  return {
    botId: fixedBot || (rule.botId ?? ''),
    action: rule.action,
    decision: rule.decision,
    workspaceId: rule.workspaceId ?? '',
    path: rule.path ?? rule.pathPrefix ?? '',
    pathMode: rule.pathPrefix ? 'pathPrefix' : 'path',
    resource: rule.resource ?? '',
    ...blank,
  };
}

function ruleInput(draft: Draft, fields: string[]): PolicyRuleInput {
  const rule: PolicyRuleInput = {
    scope: draft.botId ? 'bot' : 'global',
    action: draft.action,
    decision: draft.decision,
  };
  if (draft.botId) rule.botId = draft.botId;
  if (draft.action === 'computer_run') return { ...rule, [draft.pattern]: draft.match.trim() };
  if (fields.includes('workspaceId') && draft.workspaceId.trim())
    rule.workspaceId = draft.workspaceId.trim();
  if (fields.includes('path') && draft.path.trim()) rule[draft.pathMode] = draft.path.trim();
  if (fields.includes('resource') && draft.resource.trim()) rule.resource = draft.resource.trim();
  return rule;
}

function testEffect(rule: PolicyRuleInput): PolicyEffect {
  const effect: PolicyEffect = { action: rule.action };
  if (rule.workspaceId) effect.workspaceId = rule.workspaceId;
  if (rule.resource) effect.resource = rule.resource;
  if (rule.path) effect.path = rule.path;
  if (rule.pathPrefix) effect.path = rule.pathPrefix;
  return effect;
}

export function RuleForm({
  policy,
  editing,
  onClose,
  botId = '',
  backLabel = 'Safety',
}: {
  policy: Policy;
  editing: Editing;
  onClose: () => void;
  botId?: string;
  backLabel?: string;
}) {
  const { state, refresh } = useWorkspace();
  const owner = viewerIsOwner(state);
  const [draft, setDraft] = useState<Draft>(() => draftFrom(editing, botId));
  const [ruleId, setRuleId] = useState(editing.id);
  const revision = useRef(editing.revision);
  const [result, setResult] = useState<{
    tone: 'saved' | 'test';
    text: string;
    detail?: string;
  } | null>(null);
  const action = useAction();
  const runsCommands = draft.action === 'computer_run';
  const fields = policy.catalog.get(draft.action)?.fields ?? [];
  const actions = [...policy.catalog.entries()]
    .filter(([name]) => name !== 'computer_run' || owner)
    .map(([name, entry]) => ({
      value: name,
      label: `${actionWords(name)} · default ${decisionWords(entry.default).toLowerCase()}`,
    }));
  const bots = [
    { value: ALL_BOTS, label: 'All bots' },
    ...state.bots.map((b) => ({ value: b.id, label: b.name })),
  ];
  const pattern = PATTERNS.find((p) => p.value === draft.pattern)!;
  const set = (patch: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setResult(null);
  };
  const pickAction = (value: string) =>
    set({
      action: value,
      ...(value === 'computer_run' && draft.decision === 'deny' ? { decision: 'ask' } : {}),
    });

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (runsCommands && !draft.match.trim()) {
      action.setError('Enter a pattern first.');
      return;
    }
    const body = {
      rule: ruleInput(draft, fields),
      ...(ruleId ? { id: ruleId } : {}),
      expectedRevision: revision.current,
    };
    void action.run('save', async () => {
      const saved = await saveRule(body).catch((reason) => {
        void refresh().catch(() => {});
        throw reason;
      });
      await refresh();
      revision.current = saved.revision;
      setRuleId(saved.savedRuleId ?? ruleId);
      setResult({
        tone: 'saved',
        text: runsCommands
          ? 'Rule saved.'
          : 'Rule saved. Test it to see the decision bots get now.',
      });
    });
  };
  const test = () => {
    const rule = ruleInput(draft, fields);
    const target = rule.botId || state.bots[0]?.id;
    void action.run('test', async () => {
      if (!target) throw new Error('Make a bot first; rules are tested against one.');
      const answer = await testPolicy({ botId: target, effect: testEffect(rule) });
      setResult({
        tone: 'test',
        text: `${decisionWords(answer.decision)}: ${answer.reason}`.trim(),
        detail: `Winning rule: ${answer.ruleId ?? 'default'}\nPolicy revision: ${answer.revision}`,
      });
    });
  };
  const fresh = () => {
    setRuleId(null);
    revision.current = policy.revision;
    setDraft(draftFrom({ id: null, rule: null, revision: policy.revision }, botId));
    setResult(null);
    action.setError(null);
  };

  return (
    <form
      onSubmit={save}
      className="flex flex-col gap-6"
      aria-label={ruleId ? 'Edit rule' : 'New rule'}
    >
      <SubPageHeader
        title={ruleId ? 'Edit rule' : 'New rule'}
        backLabel={backLabel}
        onBack={onClose}
      />
      <Group>
        {!botId && (
          <Row label="Applies to">
            <QuietSelect
              label="Applies to"
              value={draft.botId || ALL_BOTS}
              options={bots}
              onChange={(value) => set({ botId: value === ALL_BOTS ? '' : value })}
            />
          </Row>
        )}
        <Row label="What the bot does">
          <QuietSelect
            label="What the bot does"
            value={draft.action}
            options={actions}
            onChange={pickAction}
          />
        </Row>
        <Row label="Then">
          <QuietSelect
            label="Decision"
            value={draft.decision}
            options={runsCommands ? COMMAND_DECISIONS : DECISIONS}
            onChange={(value) => set({ decision: value })}
          />
        </Row>
        {runsCommands && (
          <Row label="Match by" help={pattern.help}>
            <QuietSelect
              label="Match by"
              value={draft.pattern}
              options={PATTERNS.map((p) => ({ value: p.value, label: p.label }))}
              onChange={(next) => set({ pattern: next })}
            />
            <input
              aria-label={pattern.label}
              maxLength={500}
              autoComplete="off"
              spellCheck={false}
              placeholder={pattern.placeholder}
              value={draft.match}
              onChange={(e) => set({ match: e.target.value })}
              className={cn(fieldClass, 'w-56 font-mono text-sm')}
            />
          </Row>
        )}
        <RuleTargetFields fields={fields} draft={draft} set={set} />
      </Group>
      {fields.includes('path') && <Help>File rules need a folder and a path.</Help>}
      {(draft.action === 'command' || draft.action === 'native') && (
        <Help>
          Standing Allow for commands and coding agents isn’t supported; those are granted per
          computer.
        </Help>
      )}
      <InlineError message={action.error} />
      {result && (
        <div role="status" className="flex flex-col gap-1 px-1">
          <p className="text-sm">{result.text}</p>
          {result.tone === 'test' && (
            <p className="text-sm text-muted-foreground">
              This checks saved rules, not this unsaved form.
            </p>
          )}
          {result.detail && (
            <Disclosure className="px-0">
              <Mono>{result.detail}</Mono>
            </Disclosure>
          )}
        </div>
      )}
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          className={cn(quietButton, 'mr-auto')}
          onClick={fresh}
          disabled={!!action.pending}
        >
          New
        </button>
        {!runsCommands && (
          <button type="button" className={quietButton} onClick={test} disabled={!!action.pending}>
            Test
          </button>
        )}
        <button type="submit" className={primaryButton} disabled={!!action.pending}>
          Save rule
        </button>
      </div>
    </form>
  );
}

function RuleTargetFields({
  fields,
  draft,
  set,
}: {
  fields: readonly string[];
  draft: Draft;
  set: (patch: Partial<Draft>) => void;
}) {
  return (
    <>
      {fields.includes('workspaceId') && (
        <Row label="Folder" labelFor="rule-workspace" help="The exact folder name on the computer">
          <input
            id="rule-workspace"
            maxLength={160}
            autoComplete="off"
            value={draft.workspaceId}
            onChange={(e) => set({ workspaceId: e.target.value })}
            className={cn(fieldClass, 'w-56')}
          />
        </Row>
      )}
      {fields.includes('path') && (
        <>
          <Row
            label="File path"
            labelFor="rule-path"
            help="Relative to the folder, for example docs/report.txt"
          >
            <input
              id="rule-path"
              maxLength={1000}
              autoComplete="off"
              value={draft.path}
              onChange={(e) => set({ path: e.target.value })}
              className={cn(fieldClass, 'w-56')}
            />
          </Row>
          <Row label="Match">
            <QuietSelect
              label="File match"
              value={draft.pathMode}
              options={PATH_MODES}
              onChange={(pathMode) => set({ pathMode })}
            />
          </Row>
        </>
      )}
      {fields.includes('resource') && (
        <Row
          label="Only this name"
          labelFor="rule-resource"
          help="Optional. Narrows the rule to one named thing, for example “timezone” for a preference or “codex” for a coding agent. Leave it empty to cover every one."
        >
          <input
            id="rule-resource"
            maxLength={160}
            autoComplete="off"
            value={draft.resource}
            onChange={(e) => set({ resource: e.target.value })}
            className={cn(fieldClass, 'w-56')}
          />
        </Row>
      )}
    </>
  );
}
