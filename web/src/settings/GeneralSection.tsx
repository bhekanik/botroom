import { useMemo, useState } from 'react';
import { setTimezone, undoPreference, shortTime } from '@/data';
import { actorWords, isSuperseded, lastWorkspaceChange, readable } from '@/transcript';
import { useWorkspace } from '@/workspace-context';
import { useTheme, type ThemeChoice } from '@/lib';
import { Switch } from '@/components/ui/switch';
import { useAccent, useMotion, type AccentChoice, type MotionChoice } from './appearance';
import { notifications, useNotifications } from '@/notifications';
import { deviceTimezone, timezoneOptions, zoneLabel } from './timezones';
import {
  Group,
  Help,
  InlineError,
  LinkRow,
  QuietSelect,
  Row,
  SectionTitle,
  quietButton,
  type Option,
} from '@/forms';
import { useAction } from '@/forms';
import type { SectionId } from '@/routes';
import { DreamingSettings } from '@/dream';
import { InstallGroup } from './InstallGroup';
import { AccountCallsRow, PushRows } from './PushRows';
import { QuietHoursGroup } from './QuietHoursGroup';
import { useNerdView } from '@/workspace-context';

const THEMES: Option<ThemeChoice>[] = [
  { value: 'system', label: 'Follow system' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];
const ACCENTS: Option<AccentChoice>[] = [
  { value: 'bot', label: 'Bot colour' },
  { value: 'neutral', label: 'Neutral' },
];
const MOTIONS: Option<MotionChoice>[] = [
  { value: 'system', label: 'Follow system' },
  { value: 'reduce', label: 'On' },
];

export function GeneralSection({ go }: { go: (section: SectionId) => void }) {
  const nerd = useNerdView();
  return (
    <div className="flex flex-col gap-7">
      <SectionTitle>General</SectionTitle>
      <Appearance />
      <ConversationGroup />
      <WorkspaceGroup />
      <QuietHoursGroup />
      <DreamingSettings />
      <NotificationsGroup />
      <Group title="Calls for your account">
        <AccountCallsRow />
      </Group>
      <InstallGroup />
      <Group title="About Botroom">
        <LinkRow
          label="Services & technology"
          help="Who receives your data, their terms, and what Botroom is built on."
          onClick={() => go('services')}
        />
        {nerd.on && (
          <LinkRow
            label="Advanced"
            help="The activity log, API tokens, approval numbers and diagnostics."
            onClick={() => go('advanced')}
          />
        )}
      </Group>
    </div>
  );
}

function Appearance() {
  const { theme, setTheme } = useTheme();
  const [accent, setAccent] = useAccent();
  const [motion, setMotion] = useMotion();
  return (
    <Group title="Appearance">
      <Row label="Theme">
        <QuietSelect label="Theme" value={theme} options={THEMES} onChange={setTheme} />
      </Row>
      <Row label="Accent" help="Your messages and the send button">
        <QuietSelect label="Accent" value={accent} options={ACCENTS} onChange={setAccent} />
      </Row>
      <Row label="Reduce motion">
        <QuietSelect label="Reduce motion" value={motion} options={MOTIONS} onChange={setMotion} />
      </Row>
    </Group>
  );
}

function ConversationGroup() {
  const nerd = useNerdView();
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <Group title="Conversation">
      <Row
        label="Nerd view"
        labelFor="nerd-view"
        help="Shows how each reply was made: the steps, what you allowed, what it read, the cost and the model. It changes only what you see here. You can also see one reply’s steps from its menu."
      >
        <Switch
          id="nerd-view"
          checked={nerd.on}
          onCheckedChange={(on) => void nerd.set(on).then(setProblem)}
        />
      </Row>
      <InlineError message={problem} className="px-4 py-2" />
    </Group>
  );
}

function WorkspaceGroup() {
  const { state, refresh } = useWorkspace();
  const current = state.settings.timezone;
  const zones = useMemo(() => timezoneOptions(current), [current]);
  const device = deviceTimezone();
  const zone = useAction();
  const [saving, setSaving] = useState<string | null>(null);

  const saveZone = (timezone: string) => {
    setSaving(timezone);
    void zone
      .run('timezone', async () => {
        await setTimezone({ timezone });
        await refresh();
      })
      .finally(() => setSaving(null));
  };

  return (
    <Group title="Workspace">
      <Row
        label="Timezone"
        className="max-sm:flex-col max-sm:items-stretch max-sm:gap-1"
        help={
          <>
            Follows your phone or computer when its timezone changes. Existing schedules keep
            theirs.
            {device !== (saving ?? current) && (
              <>
                {' '}
                <button
                  type="button"
                  disabled={!!zone.pending}
                  onClick={() => saveZone(device)}
                  className="text-foreground underline decoration-border underline-offset-2 hover:decoration-foreground"
                >
                  Use this device’s ({zoneLabel(device).split(' — ')[0]})
                </button>
              </>
            )}
            <LastChange setting="timezone" />
          </>
        }
      >
        <QuietSelect
          label="Workspace timezone"
          value={saving ?? current}
          options={zones}
          placeholder="Choose a timezone"
          disabled={!!zone.pending}
          onChange={saveZone}
        />
      </Row>
      <InlineError message={zone.error} className="px-4 pb-3" />
    </Group>
  );
}

function LastChange({ setting }: { setting: string }) {
  const { state, botId: openBot, chatId, refresh } = useWorkspace();
  const undo = useAction();
  const row = lastWorkspaceChange(state.preferenceAudit, setting);
  if (!row) return null;
  const superseded = isSuperseded(row, state.preferenceAudit);
  const botId = openBot ?? state.bots[0]?.id ?? null;
  return (
    <span data-last-change={setting} className="mt-1 block">
      <span className="tabular">
        {row.actor === 'undo' ? 'Changed back' : 'Changed'} from{' '}
        {readable(row.beforeValue, state.models)}
        {row.created ? ` · ${shortTime(row.created, state.settings.timezone)}` : ''}
        {row.actor === 'undo'
          ? ''
          : ` ${actorWords(row.actor, state.bots.find((b) => b.id === openBot)?.name)}`}
      </span>
      {!superseded && (
        <>
          {' · '}
          <button
            type="button"
            disabled={!!undo.pending || !botId}
            onClick={() => {
              if (!botId) return;
              void undo.run('undo', async () => {
                await undoPreference({
                  botId,
                  ...(chatId ? { chatId } : {}),
                  id: row.id,
                  expectedRevision: row.id,
                });
                await refresh();
              });
            }}
            className="text-foreground underline decoration-border underline-offset-2 hover:decoration-foreground disabled:opacity-50"
          >
            Undo
          </button>
        </>
      )}
      {undo.error && (
        <span role="alert" className="block text-destructive">
          {undo.error}
        </span>
      )}
    </span>
  );
}

function NotificationsGroup() {
  const { state } = useWorkspace();
  const status = useNotifications();
  return (
    <div className="flex flex-col gap-2">
      <Group title="Notifications">
        <Row label="In the app" help={status.status}>
          {status.enabled ? (
            <button type="button" className={quietButton} onClick={() => notifications.disable()}>
              Turn off
            </button>
          ) : (
            <button
              type="button"
              className={quietButton}
              onClick={() => void notifications.enable(state.attention?.context ?? null)}
            >
              Turn on
            </button>
          )}
        </Row>
        <Row
          label="Quiet mode"
          labelFor="notifications-quiet"
          help="Keep in-app notifications off without losing permission"
        >
          <Switch
            id="notifications-quiet"
            checked={status.quiet}
            onCheckedChange={(next) => notifications.setQuiet(next)}
          />
        </Row>
        <PushRows />
      </Group>
      <Help>These notifications apply only to this device.</Help>
    </div>
  );
}
