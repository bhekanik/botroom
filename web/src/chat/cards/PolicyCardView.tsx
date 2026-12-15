import { useEffect, useState } from 'react';
import { shortTime, decideCard, narrowCard, undoPreference, type PolicyCard } from '@/data';
import { lastWorkspaceChange } from '@/transcript';
import { useWorkspace } from '@/workspace-context';
import {
  CardRecord,
  DecisionCard,
  ExactBlock,
  pretty,
  useDecision,
  RECORD_COPY,
  recordNamesWhat,
  recordTone,
  settledKind,
  ShellApprovalCard,
  ToolApprovalCard,
  ConnectorWriteCard,
  connectorWrite,
  GoalCard,
  TaskCard,
  taskPlan,
  type CardAction,
} from '@/decision-cards';
import { policyRecordWords, policyTitle, roleChange, type RoleChange } from './approval-words';
import { actionWords, blockedCrossing, shellReview, toolReview, CARD_COPY } from '@/trust';
import { useSettingsNavigation } from '@/routes';
import { Field } from './ApprovalField';

const POLICY_ALLOW: Record<string, string> = {
  knowledge: 'Share this exact note',
  rule: 'Save this rule',
  preference: CARD_COPY.changeIt,
};

const POLICY_HELP: Record<string, string> = {
  knowledge:
    'Exact note content and revision only. Private source transcripts and previous revisions are not shared. Corrections need a fresh review.',
  rule: 'A proposed standing rule. It adds no new computer capability or sign-in.',
  preference: 'An exact preference change. Not applied yet.',
};

export function PolicyCardView({ card }: { card: PolicyCard }) {
  const blocked = blockedCrossing(card);
  if (blocked) return <BlockedRecord card={card} crossing={blocked} />;
  const plan = taskPlan(card);
  if (plan)
    return plan.goal ? (
      <GoalCard card={card} plan={plan} goal={plan.goal} />
    ) : (
      <TaskCard card={card} plan={plan} />
    );
  const shell = shellReview(card);
  if (shell) return <ShellApprovalCard card={card} review={shell} />;
  const tool = toolReview(card);
  if (tool) return <ToolApprovalCard card={card} review={tool} />;
  const write = connectorWrite(card);
  if (write) return <ConnectorWriteCard card={card} write={write} />;
  return <PolicyCardDecision card={card} />;
}

function BlockedRecord({ card, crossing }: { card: PolicyCard; crossing: string }) {
  const { state } = useWorkspace();
  const settings = useSettingsNavigation();
  return (
    <CardRecord
      id={`policy-${card.id}`}
      verb={RECORD_COPY.blocked}
      what={crossing}
      time={shortTime(card.created, state.settings.timezone)}
      tone="declined"
      after={
        <button
          type="button"
          onClick={() => settings.open('safety')}
          className="text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
        >
          {CARD_COPY.manageTrust}
        </button>
      }
    />
  );
}

export function useLapsed(deadline: number | null | undefined, watch: boolean): boolean {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!watch || !deadline || deadline <= now) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(deadline - now, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [deadline, watch, now]);
  return watch && !!deadline && deadline <= now;
}

function RoleChangeUndo({ card, role }: { card: PolicyCard; role: RoleChange }) {
  const { state, botId, chatId } = useWorkspace();
  const decision = useDecision(`undo-policy-${card.id}`);
  const latest = lastWorkspaceChange(state.preferenceAudit, `responsibility:${role.botId}`);
  if (
    latest?.actor !== 'human_exact_review' ||
    latest.afterValue !== JSON.stringify(role.after) ||
    !botId ||
    !chatId
  )
    return null;
  return (
    <>
      <button
        type="button"
        disabled={decision.busy}
        onClick={() =>
          void decision.run(() =>
            undoPreference({ botId, chatId, id: latest.id, expectedRevision: latest.id }),
          )
        }
        className="text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
      >
        Undo
      </button>
      {decision.problem && (
        <span role="alert" className="block text-destructive">
          {decision.problem}
        </span>
      )}
    </>
  );
}

function SettledPolicy({
  card,
  status,
  accepted,
}: {
  card: PolicyCard;
  status: string;
  accepted: string | null;
}) {
  const { state } = useWorkspace();
  const settings = useSettingsNavigation();
  const settled = settledKind(status, accepted);
  const answered = status === 'answered' || accepted === 'You answered';
  const verb = settled ? RECORD_COPY[settled] : answered ? 'You answered' : status;
  const what = settled && !recordNamesWhat(settled) ? '' : policyRecordWords(card, state.bots);
  const role = settled === 'allowed' ? roleChange(card, state.bots) : null;
  const savedRule =
    (card.payload.kind === 'narrowing' || card.payload.kind === 'rule') && settled === 'allowed';
  return (
    <CardRecord
      id={`policy-${card.id}`}
      verb={verb}
      what={what}
      time={shortTime(card.created, state.settings.timezone)}
      tone={settled ? recordTone(settled) : answered ? 'done' : 'declined'}
      after={
        savedRule ? (
          <button
            type="button"
            onClick={() => settings.open('safety')}
            className="text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
          >
            {CARD_COPY.manageTrust}
          </button>
        ) : role ? (
          <RoleChangeUndo card={card} role={role} />
        ) : undefined
      }
    />
  );
}

function policyHelp(card: PolicyCard, botName: string) {
  const { kind } = card.payload;
  if (kind === 'secret_fill')
    return `${botName} wants to fill your saved secret “${card.payload.credential}” into a field on ${card.payload.host}. The page receives the value; ${botName} never sees it.`;
  return Object.hasOwn(POLICY_HELP, kind)
    ? POLICY_HELP[kind]
    : 'An exact queued action. Nothing has started for this review.';
}

function policyActions(
  kind: string,
  busy: boolean,
  decide: (choice: 'allow' | 'deny') => void,
): CardAction[] {
  return [
    {
      label: kind === 'preference' ? CARD_COPY.dontChange : CARD_COPY.deny,
      tone: 'secondary',
      disabled: busy,
      onClick: () => decide('deny'),
    },
    {
      label: Object.hasOwn(POLICY_ALLOW, kind) ? POLICY_ALLOW[kind]! : CARD_COPY.allow,
      tone: 'primary',
      disabled: busy,
      onClick: () => decide('allow'),
    },
  ];
}

function PolicyExact({ card }: { card: PolicyCard }) {
  return (
    <>
      <ExactBlock>{pretty(card.payload)}</ExactBlock>
      <p className="mt-2 text-xs text-muted-foreground">
        Valid until {card.deadline ? new Date(card.deadline).toLocaleString() : 'the task ends'}
      </p>
    </>
  );
}

function RoleChangeTexts({ role }: { role: RoleChange }) {
  return (
    <div className="mt-2 space-y-2">
      {role.before && (
        <div>
          <p className="mb-1 text-xs text-muted-foreground">Now</p>
          <ExactBlock>{role.before}</ExactBlock>
        </div>
      )}
      <div>
        <p className="mb-1 text-xs text-muted-foreground">After</p>
        <ExactBlock>{role.after}</ExactBlock>
      </div>
    </div>
  );
}

function PolicyCardDecision({ card }: { card: PolicyCard }) {
  const { state, bot } = useWorkspace();
  const decision = useDecision(`policy-${card.id}`, { recoverOnError: true });
  const kind = card.payload.kind;
  const lapsed = useLapsed(
    card.deadline,
    kind === 'secret_fill' && (card.status === 'pending' || card.status === 'approved'),
  );
  const status = lapsed ? 'expired' : card.status;
  if (status !== 'pending' || decision.accepted)
    return <SettledPolicy card={card} status={status} accepted={decision.accepted} />;
  if (kind === 'narrowing') return <NarrowingCard card={card} />;
  const decide = (choice: 'allow' | 'deny') =>
    void decision.run(
      () =>
        decideCard(card.id, {
          fingerprint: card.fingerprint,
          decision: choice,
          remember: false,
          dwellMs: decision.dwell(),
        }),
      choice === 'allow' ? RECORD_COPY.allowed : RECORD_COPY.denied,
    );
  const role = roleChange(card, state.bots);
  const eyebrow = kind === 'preference' ? CARD_COPY.settingEyebrow : CARD_COPY.fallbackEyebrow;
  return (
    <DecisionCard
      id={`policy-${card.id}`}
      botId={bot!.id}
      eyebrow={eyebrow(bot!.name)}
      time={shortTime(card.created, state.settings.timezone)}
      title={policyTitle(card, role)}
      exact={<PolicyExact card={card} />}
      problem={decision.problem}
      actions={policyActions(kind, decision.busy, decide)}
    >
      <p>{role ? 'Nothing has changed yet.' : policyHelp(card, bot!.name)}</p>
      {role && <RoleChangeTexts role={role} />}
    </DecisionCard>
  );
}

function NarrowingCard({ card }: { card: PolicyCard }) {
  const { state, bot } = useWorkspace();
  const decision = useDecision(`policy-${card.id}`, { recoverOnError: true });
  const initialWorkspace =
    typeof (card.payload as { workspaceId?: unknown }).workspaceId === 'string'
      ? String((card.payload as { workspaceId?: unknown }).workspaceId)
      : '';
  const knownWorkspaces = [
    ...new Set(
      [initialWorkspace, ...state.jobs.map((job) => job.input.workspaceId ?? '')].filter(Boolean),
    ),
  ];
  const [workspaceId, setWorkspaceId] = useState(initialWorkspace || knownWorkspaces[0] || '');
  const [path, setPath] = useState(card.payload.path ?? '');
  const submit = () => {
    if (!workspaceId.trim() || !path.trim()) {
      decision.setProblem('Choose a computer folder and enter the path.');
      return;
    }
    void decision.run(
      () => narrowCard(card.id, { fingerprint: card.fingerprint, workspaceId, path }),
      RECORD_COPY.allowed,
    );
  };
  const decline = () =>
    void decision.run(
      () =>
        decideCard(card.id, {
          fingerprint: card.fingerprint,
          decision: 'deny',
          remember: false,
          dwellMs: decision.dwell(),
        }),
      RECORD_COPY.denied,
    );
  return (
    <DecisionCard
      id={`policy-${card.id}`}
      botId={bot!.id}
      eyebrow={`${bot!.name} needs a folder`}
      title={card.payload.question || 'Which folder should this stay inside?'}
      form
      onSubmit={submit}
      problem={decision.problem}
      actions={[
        {
          label: 'Don’t add rule',
          tone: 'secondary',
          disabled: decision.busy,
          onClick: decline,
        },
        {
          label: 'Save & continue',
          tone: 'primary',
          type: 'submit',
          disabled: decision.busy,
          onClick: submit,
        },
      ]}
    >
      <p>
        This adds a Deny rule for{' '}
        {card.payload.action ? actionWords(card.payload.action).toLowerCase() : 'this action'} for
        this bot only. It can’t grant access. You can remove it later in Settings → Safety.
      </p>
      <div className="mt-1 grid gap-3 sm:grid-cols-2">
        {knownWorkspaces.length > 1 ? (
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">Computer folder</span>
            <select
              value={workspaceId}
              onChange={(event) => setWorkspaceId(event.target.value)}
              className="h-9 rounded-[8px] border border-input bg-background px-2.5 text-sm text-foreground outline-none focus:border-ring"
            >
              {knownWorkspaces.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <Field
            label="Computer folder"
            value={workspaceId}
            onChange={setWorkspaceId}
            maxLength={160}
          />
        )}
        <Field label="Folder" value={path} onChange={setPath} maxLength={1000} />
      </div>
    </DecisionCard>
  );
}
