import { dismiss, useDismissed } from '@/lib';
import { useNavigate } from '@tanstack/react-router';
import {
  cardDismissalKey,
  answerSettingCard,
  cancelSettingCard,
  configureAppleHealth,
  deleteSecret,
  disconnectAppleHealth,
  revokeRule,
  setAutoReview,
  setBudget,
  setComputerAccess,
  setWorkspaceQuietHours,
  settingsState,
  shareWithHousehold,
  shortTime,
  updateSecret,
  type QuietWindow,
  type SettingCard,
  type WorkspaceState,
} from '@/data';
import { useSettingsNavigation, type SectionId } from '@/routes';
import { useWorkspace } from '@/workspace-context';
import { CardRecord, DecisionCard, useDecision } from '@/decision-cards';
import { Button } from '@/components/ui/button';
import { FieldError } from '@/components/ui/field';

type SettingsTarget = SectionId | 'doctor';

type Input = Record<string, unknown>;
type Apply = (input: Input, state: WorkspaceState) => Promise<unknown>;

const text = (value: unknown) => String(value);
const policyRevision = (state: WorkspaceState) => {
  const { policy } = settingsState(state);
  if (!policy) throw new Error('Safety isn’t available from this server.');
  return policy.revision;
};

const APPLY: Record<string, Apply> = {
  computer_access: (i) =>
    setComputerAccess(text(i.workerId), i.access as Parameters<typeof setComputerAccess>[1]),
  auto_review: (i, state) =>
    setAutoReview({ enabled: i.enabled === true, expectedRevision: policyRevision(state) }),
  revoke_rule: (i, state) => revokeRule(text(i.ruleId), policyRevision(state)),
  secret_bots: async (i) => {
    const name = text(i.name);
    const updated = await updateSecret(
      name,
      i.allBots === true ? { allBots: true } : { botIds: (i.botIds as string[]) ?? [] },
    );
    if (
      name === 'starling_read_token' &&
      updated.savedStarling &&
      !updated.savedStarling.approved
    ) {
      return updateSecret(name, {
        starling: {
          action: 'approve',
          botId: updated.savedStarling.botId,
          fingerprint: updated.savedStarling.fingerprint,
        },
      });
    }
    return updated;
  },
  remove_secret: (i) => deleteSecret(text(i.name)),
  budget: (i) =>
    setBudget({ source: text(i.source), monthlyUsd: (i.monthlyUsd as number | null) ?? null }),
  household_sharing: (i) =>
    shareWithHousehold({ service: text(i.service), enabled: i.enabled === true }),
  apple_health: (i) =>
    i.enabled === true
      ? configureAppleHealth({
          enabled: true,
          ...(typeof i.fitnessFocus === 'string'
            ? {
                fitnessFocus: i.fitnessFocus as 'general' | 'endurance' | 'strength' | 'longevity',
              }
            : {}),
        })
      : disconnectAppleHealth({ deleteData: false }),
  quiet_hours: (i) => setWorkspaceQuietHours((i.windows as QuietWindow[]) ?? []),
};

const SETTING_HOME: Record<string, { section: SettingsTarget; label: string }> = {
  computer_access: { section: 'computers', label: 'Open Computers' },
  auto_review: { section: 'safety', label: 'Open Safety' },
  revoke_rule: { section: 'safety', label: 'Open Safety' },
  secret_bots: { section: 'secrets', label: 'Open Secrets' },
  remove_secret: { section: 'secrets', label: 'Open Secrets' },
  budget: { section: 'usage', label: 'Open Usage & limits' },
  household_sharing: { section: 'models', label: 'Open Models' },
  apple_health: { section: 'apple-health', label: 'Open Apple Health' },
  quiet_hours: { section: 'general', label: 'Open General' },
};

const OPEN_SECTIONS = new Set<SettingsTarget>([
  'about',
  'models',
  'tools',
  'app-connections',
  'voice',
  'web-search',
  'job-search',
  'home-assistant',
  'apple-health',
  'whatsapp',
  'computers',
  'usage',
  'secrets',
  'safety',
  'skills',
  'services',
  'advanced',
  'doctor',
]);

function homeFor(change: NonNullable<SettingCard['change']>):
  | {
      section: SettingsTarget;
      label: string;
    }
  | undefined {
  if (change.setting !== 'open_settings') return SETTING_HOME[change.setting];
  const section = change.input.section;
  if (typeof section !== 'string' || !OPEN_SECTIONS.has(section as SettingsTarget))
    return undefined;
  const label =
    typeof change.input.actionLabel === 'string' && change.input.actionLabel.trim()
      ? change.input.actionLabel.trim()
      : 'Open Settings';
  return { section: section as SettingsTarget, label };
}

function primaryLabel(
  change: NonNullable<SettingCard['change']>,
  home: { section: SettingsTarget; label: string } | undefined,
  appliedLocally: boolean,
): string {
  if (appliedLocally) return 'Finish confirming';
  if (change.setting === 'open_settings') return home?.label ?? 'Open Settings';
  if (change.setting === 'apple_health')
    return change.input.enabled === true ? 'Connect Apple Health' : 'Disconnect';
  return 'Apply';
}

const IRREVERSIBLE_NOTE: Record<string, string> = {
  remove_secret: 'This deletes the saved secret. You will need to add it again if a bot needs it.',
  revoke_rule: 'This removes the rule. Future requests will fall back to the default check.',
};

function SettledSettingCard({
  id,
  applied,
  title,
  time,
  home,
  openTarget,
}: {
  id: string;
  applied: boolean;
  title: string;
  time: string;
  home: { section: SettingsTarget; label: string } | undefined;
  openTarget: (target: SettingsTarget) => void;
}) {
  return (
    <CardRecord
      id={id}
      verb={applied ? 'Setting changed' : 'Setting change cancelled'}
      what={title}
      time={time}
      tone={applied ? 'done' : 'declined'}
      detail={applied ? '' : 'Nothing changed.'}
      after={
        applied && home ? (
          <Button
            onClick={() => openTarget(home.section)}
            variant="link"
            className="text-sm text-muted-foreground font-normal"
          >
            {home.label}
          </Button>
        ) : undefined
      }
    />
  );
}

export function SettingChangeCard({ card }: { card: SettingCard }) {
  const { state, bot } = useWorkspace();
  const settings = useSettingsNavigation();
  const navigate = useNavigate();
  const decision = useDecision(`setting-${card.id}`);
  const saved = useDismissed();
  const hiddenKey = cardDismissalKey(card.chatId, 'setting-' + card.id);
  const appliedKey = 'applied:' + hiddenKey;
  const appliedLocally = saved.has(appliedKey);
  const change = card.change!;
  const id = `setting-${card.id}`;
  const time = shortTime(card.created, state.settings.timezone);
  const home = homeFor(change);
  const openTarget = (target: SettingsTarget) => {
    if (target === 'doctor') {
      void navigate({ to: '/doctor' });
      return;
    }
    settings.open(target);
  };
  if (card.status !== 'pending') {
    return (
      <SettledSettingCard
        id={id}
        applied={card.status === 'answered'}
        title={change.title}
        time={time}
        home={home}
        openTarget={openTarget}
      />
    );
  }
  if (appliedLocally && saved.has(hiddenKey))
    return (
      <CardRecord
        id={id}
        verb="Setting changed"
        detail={decision.problem}
        what={change.title}
        time={time}
        after={
          <Button
            variant="link"
            disabled={decision.busy}
            onClick={() =>
              void decision.run(() => answerSettingCard(card.chatId, card.id, { applied: true }))
            }
          >
            Finish confirming
          </Button>
        }
      />
    );
  const isOpenOnly = change.setting === 'open_settings';
  const apply = APPLY[change.setting];
  const canApply = isOpenOnly ? !!home : !!apply;
  const warning = IRREVERSIBLE_NOTE[change.setting];
  const actions = [
    ...(appliedLocally
      ? [
          {
            label: 'Dismiss',
            tone: 'secondary' as const,
            disabled: decision.busy,
            onClick: () => dismiss(hiddenKey),
          },
        ]
      : [
          {
            label: 'Cancel',
            tone: 'secondary' as const,
            disabled: decision.busy,
            onClick: () => void decision.run(() => cancelSettingCard(card.chatId, card.id)),
          },
        ]),
    {
      label: primaryLabel(change, home, appliedLocally),
      tone: 'primary' as const,
      disabled: decision.busy || !canApply,
      onClick: () =>
        void decision.run(async () => {
          if (isOpenOnly && home) {
            await answerSettingCard(card.chatId, card.id, { applied: true });
            openTarget(home.section);
            return;
          }
          if (!appliedLocally) {
            await apply!(change.input as Input, state);
            dismiss(appliedKey);
          }
          await answerSettingCard(card.chatId, card.id, { applied: true });
          if (change.setting === 'apple_health' && change.input.enabled === true) {
            openTarget('apple-health');
          }
        }),
    },
  ];
  return (
    <DecisionCard
      id={id}
      botId={bot!.id}
      eyebrow={`${bot!.name} prepared a setting change`}
      time={time}
      title={change.title}
      request={{
        instruction: appliedLocally
          ? 'Dismiss keeps your change. You can finish confirming later.'
          : isOpenOnly
            ? 'Open this setting right here to finish connecting it, or Cancel to leave everything as it is.'
            : 'Review the change. Apply makes it now; Cancel leaves everything as it is.',
        purpose: change.reason,
      }}
      problem={decision.problem}
      actions={actions}
    >
      <p>
        {isOpenOnly
          ? `Only you can change this in Settings. ${bot!.name} cannot connect or change it itself.`
          : `Only you can apply this. ${bot!.name} cannot make this change itself.`}
      </p>
      {warning && <p className="text-sm text-muted-foreground">{warning}</p>}
      {appliedLocally && (
        <p role="status" className="text-sm text-muted-foreground">
          The setting changed, but confirming this card didn’t finish. Click Finish confirming to
          close it.
        </p>
      )}
      {!canApply && (
        <FieldError>
          This version of Botroom can’t apply this setting change. Cancel this card or change it in
          Settings.
        </FieldError>
      )}
    </DecisionCard>
  );
}
