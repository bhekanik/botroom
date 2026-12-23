import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import {
  panelSnapshot,
  revokeAccessGrant,
  revokeRule,
  settingsState,
  type Bot,
  type FileGrant,
  type RuleRow,
} from '@/data';
import { useWorkspace } from '@/workspace-context';
import { useSettingsNavigation } from '@/routes';
import { Confirm } from '../Confirm';
import { Group, PanelSheet, Row } from '@/forms';
import { actionWords, RuleForm, type Editing } from '@/trust';
import { EmptyNote, Section, TextAction } from '../rows';
import { Button } from '@/components/ui/button';

const DECISION_WORD: Record<string, string> = { allow: 'Allow', ask: 'Ask', deny: 'Deny' };

function describe(rule: RuleRow['rule']): string {
  return (
    [
      rule.workspaceId,
      rule.path ?? (rule.pathPrefix ? `${rule.pathPrefix}/…` : null),
      rule.resource,
    ]
      .filter(Boolean)
      .join(' · ') || 'Everywhere'
  );
}

function useEditingWhileOpen(open: boolean) {
  const [editing, setEditing] = useState<Editing | null>(null);
  if (!open && editing) setEditing(null);
  return [editing, setEditing] as const;
}

function OwnRulesSection({
  botName,
  own,
  canAdd,
  onAdd,
  onEdit,
  onRemove,
}: {
  botName: string;
  own: RuleRow[];
  canAdd: boolean;
  onAdd: () => void;
  onEdit: (row: RuleRow) => void;
  onRemove: (row: RuleRow) => void;
}) {
  return (
    <Section
      title={`${botName}’s rules`}
      action={
        <TextAction onClick={onAdd} disabled={!canAdd}>
          <span className="flex items-center gap-1">
            <Plus aria-hidden className="size-3.5" strokeWidth={1.75} />
            New rule
          </span>
        </TextAction>
      }
    >
      {own.length ? (
        <Group>
          {own.map((row) => (
            <Row
              key={row.id}
              label={`${DECISION_WORD[row.rule.decision] ?? row.rule.decision} · ${actionWords(row.rule.action)}`}
              help={describe(row.rule)}
            >
              <span className="flex gap-0.5">
                {row.rule.action !== 'computer_run' && (
                  <TextAction onClick={() => onEdit(row)}>Edit</TextAction>
                )}
                <TextAction destructive onClick={() => onRemove(row)}>
                  Remove
                </TextAction>
              </span>
            </Row>
          ))}
        </Group>
      ) : (
        <EmptyNote>
          {canAdd
            ? `No rules just for ${botName}. The global rules and defaults apply.`
            : 'Rule options aren’t available from this server.'}
        </EmptyNote>
      )}
    </Section>
  );
}

export function PermissionsSheet({
  bot,
  open,
  onOpenChange,
}: {
  bot: Bot;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { state, refresh } = useWorkspace();
  const settings = useSettingsNavigation();
  const snapshot = panelSnapshot(state);
  const policy = useMemo(() => settingsState(state).policy, [state]);
  const own = (policy?.rules ?? []).filter((row) => row.rule.botId === bot.id);
  const inherited = (policy?.rules ?? []).filter((row) => !row.rule.botId);
  const grants = (snapshot.access?.fileGrants ?? []).filter((g) => g.botId === bot.id);
  const [editing, setEditing] = useEditingWhileOpen(open);
  const [removing, setRemoving] = useState<RuleRow | null>(null);
  const [revoking, setRevoking] = useState<FileGrant | null>(null);

  const revision = policy?.revision ?? 0;
  const canAdd = !!policy && policy.catalog.size > 0;

  return (
    <PanelSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Permissions"
      wide
      description={`Deny wins. ${bot.name}’s rules can narrow the global ones but never widen an explicit Ask or Deny.`}
    >
      {editing && policy ? (
        <RuleForm
          policy={policy}
          editing={editing}
          botId={bot.id}
          backLabel="Permissions"
          onClose={() => setEditing(null)}
        />
      ) : (
        <div className="flex flex-col gap-6">
          <OwnRulesSection
            botName={bot.name}
            own={own}
            canAdd={canAdd}
            onAdd={() => policy && setEditing({ id: null, rule: null, revision })}
            onEdit={(row) => setEditing({ id: row.id, rule: row.rule, revision })}
            onRemove={setRemoving}
          />

          <Section title="Inherited from global rules">
            {inherited.length ? (
              <Group>
                {inherited.map((row) => (
                  <Row
                    key={row.id}
                    label={`${DECISION_WORD[row.rule.decision] ?? row.rule.decision} · ${actionWords(row.rule.action)}`}
                    help={describe(row.rule)}
                  />
                ))}
              </Group>
            ) : (
              <EmptyNote>No global rules. Catalog defaults apply.</EmptyNote>
            )}
            <p className="px-1 text-xs text-muted-foreground">
              Edit global rules in{' '}
              <Button
                onClick={() => {
                  onOpenChange(false);
                  settings.open('safety');
                }}
                variant="link"
                className="font-normal"
              >
                Settings → Safety
              </Button>
              .
            </p>
          </Section>

          {grants.length > 0 && (
            <Section title="Computer access grants">
              <Group>
                {grants.map((g) => (
                  <Row
                    key={`${g.workerId}:${g.workspaceId}:${g.action}`}
                    label={`${actionWords(g.action)} · ${g.workspaceId}`}
                    help={
                      state.workers.find((w) => w.id === g.workerId)?.name ?? 'A paired computer'
                    }
                  >
                    <TextAction destructive onClick={() => setRevoking(g)}>
                      Revoke
                    </TextAction>
                  </Row>
                ))}
              </Group>
            </Section>
          )}
        </div>
      )}

      <Confirm
        open={!!removing}
        onOpenChange={(o) => {
          if (!o) setRemoving(null);
        }}
        title="Remove this rule?"
        confirmLabel="Remove rule"
        description={`${bot.name} falls back to the global rules and defaults for ${removing ? actionWords(removing.rule.action).toLowerCase() : 'this action'}.`}
        onConfirm={async () => {
          if (removing) {
            await revokeRule(removing.id, revision).catch((reason) => {
              void refresh().catch(() => {});
              throw reason;
            });
            await refresh();
          }
        }}
      />
      <Confirm
        open={!!revoking}
        onOpenChange={(o) => {
          if (!o) setRevoking(null);
        }}
        title="Revoke this access?"
        confirmLabel="Revoke"
        description={`${bot.name} loses ${revoking ? actionWords(revoking.action).toLowerCase() : ''} access to ${revoking?.workspaceId ?? 'this workspace'} immediately.`}
        onConfirm={async () => {
          if (revoking) {
            await revokeAccessGrant(revoking.workerId, {
              botId: revoking.botId,
              workspaceId: revoking.workspaceId,
              action: revoking.action,
              expectedRevision: revision,
            }).catch((reason) => {
              void refresh().catch(() => {});
              throw reason;
            });
            await refresh();
          }
        }}
      />
    </PanelSheet>
  );
}
