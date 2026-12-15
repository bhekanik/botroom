import { useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { viewerIsOwner, revokeRule, setAutoReview, type Policy, type PolicyRule } from '@/data';
import { Face, useWorkspace } from '@/workspace-context';
import { Switch } from '@/components/ui/switch';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  REVIEW_COPY,
  actionWords,
  autoReview,
  decisionWords,
  ruleSummary,
  ruleWhere,
} from '@/trust';
import {
  Group,
  Help,
  InlineError,
  Row,
  destructiveButton,
  ghostButton,
  groupAction,
  useAction,
} from '@/forms';

export function SafetyRules({
  policy,
  onNew,
  onEdit,
}: {
  policy: Policy;
  onNew: () => void;
  onEdit: (row: PolicyRule) => void;
}) {
  const { state, refresh } = useWorkspace();
  const review = autoReview(state);
  const owner = viewerIsOwner(state);
  const [query, setQuery] = useState('');
  const [removing, setRemoving] = useState<{ row: PolicyRule; revision: number } | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);
  const action = useAction();
  const needle = query.trim().toLowerCase();
  const rows = policy.rules.filter(
    (row) =>
      !needle ||
      JSON.stringify(row).toLowerCase().includes(needle) ||
      (state.bots
        .find((b) => b.id === row.rule.botId)
        ?.name.toLowerCase()
        .includes(needle) ??
        false),
  );
  const canChange = (row: PolicyRule) =>
    row.rule.action !== 'computer_run' ||
    owner ||
    (Array.isArray(row.rule.hosts) && row.rule.scope === 'bot');
  const canEdit = (row: PolicyRule) => row.rule.action !== 'computer_run';
  const settle = (work: Promise<unknown>) =>
    work
      .catch((reason) => {
        void refresh().catch(() => {});
        throw reason;
      })
      .then(() => refresh());
  const setReview = (enabled: boolean) =>
    action.run('auto-review', () =>
      settle(setAutoReview({ enabled, expectedRevision: policy.revision })),
    );
  const remove = (row: PolicyRule, revision: number) =>
    action.run(`remove:${row.id}`, () => settle(revokeRule(row.id, revision)));
  const reviewOn = review?.enabled ?? true;
  return (
    <div className="flex flex-col gap-6">
      {review && (
        <div className="flex flex-col gap-2">
          <Group>
            <Row
              label={REVIEW_COPY.title}
              labelFor="auto-review"
              help={review.enabled ? REVIEW_COPY.help : REVIEW_COPY.offHelp}
            >
              <Switch
                id="auto-review"
                checked={review.enabled}
                disabled={!owner || !!action.pending}
                onCheckedChange={(on) => {
                  if (on) void setReview(true);
                  else setConfirmOff(true);
                }}
              />
            </Row>
          </Group>
          {!owner && <Help>{REVIEW_COPY.ownerOnly}</Help>}
        </div>
      )}
      <div className="flex flex-col gap-2">
        <Group
          title="Rules"
          action={
            <button type="button" onClick={onNew} className={groupAction}>
              <Plus aria-hidden className="size-3.5" strokeWidth={2} />
              New rule
            </button>
          }
        >
          {policy.rules.length > 0 && (
            <label className="flex h-11 items-center gap-2 px-4">
              <Search aria-hidden className="size-4 text-muted-foreground" strokeWidth={1.75} />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Find rules by action, path or bot"
                aria-label="Find rules by action, path or bot"
                autoComplete="off"
                className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
              />
            </label>
          )}
          {rows.length ? (
            rows.map((row) => {
              const bot = row.rule.botId ? state.bots.find((b) => b.id === row.rule.botId) : null;
              const legacy = Array.isArray(row.rule.hosts) && !!state.trust?.enabled;
              return (
                <div
                  key={row.id}
                  data-rule-row={row.rule.decision}
                  className="flex items-center gap-3 px-4 py-2.5"
                >
                  {bot ? <Face botId={bot.id} size={24} decorative paused /> : null}
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="break-words text-base">
                      {decisionWords(row.rule.decision)} · {actionWords(row.rule.action)}
                    </span>
                    <span className="break-words text-sm text-muted-foreground">
                      {ruleWhere(row.rule)} ·{' '}
                      {bot?.name ?? (row.rule.botId ? 'Unknown bot' : 'All bots')}
                    </span>
                    {legacy && (
                      <span data-legacy-rule className="text-sm text-muted-foreground">
                        Not used. Reads are granted under Allowed, below.
                      </span>
                    )}
                  </div>
                  {canEdit(row) && (
                    <button
                      type="button"
                      className={ghostButton}
                      disabled={!!action.pending}
                      onClick={() => onEdit(row)}
                    >
                      Edit
                    </button>
                  )}
                  {canChange(row) && (
                    <button
                      type="button"
                      className={destructiveButton}
                      disabled={!!action.pending}
                      onClick={() => setRemoving({ row, revision: policy.revision })}
                    >
                      Remove
                    </button>
                  )}
                </div>
              );
            })
          ) : (
            <Row
              label={policy.rules.length ? 'No rules match' : 'No rules yet'}
              help="Built-in defaults and each computer’s access level still apply."
            />
          )}
        </Group>
        <InlineError message={action.error} />
        <Help>
          Deny wins. A rule for one bot can’t loosen an Ask or Deny that covers all bots, and no
          rule adds tools or sign-ins a computer doesn’t have. “Run a command on a computer” rules
          apply on computers with Full access.
        </Help>
      </div>
      <AlertDialog
        open={!!removing}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this rule?</AlertDialogTitle>
            <AlertDialogDescription>
              {removing ? `${ruleSummary(removing.row.rule)}. ` : ''}
              {removing?.row.rule.action === 'computer_run' && removing.row.rule.decision !== 'deny'
                ? Array.isArray(removing.row.rule.hosts)
                  ? 'Future requests to these hosts will ask again after outside content.'
                  : REVIEW_COPY.removeEffect(
                      removing.row.rule.decision as 'ask' | 'allow',
                      reviewOn,
                    )
                : 'The built-in default applies again.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep rule</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                const target = removing;
                setRemoving(null);
                if (target) void remove(target.row, target.revision);
              }}
            >
              Remove rule
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={confirmOff}
        onOpenChange={(open) => {
          if (!open) setConfirmOff(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{REVIEW_COPY.confirmOffTitle}</AlertDialogTitle>
            <AlertDialogDescription>{REVIEW_COPY.confirmOffBody}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it on</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setConfirmOff(false);
                void setReview(false);
              }}
            >
              {REVIEW_COPY.confirmOffAction}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
