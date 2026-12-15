import { useContext, useState } from 'react';
import { errorMessage, updateAccountCalls, updateBotCalls, type Bot } from '@/data';
import { ownsBot } from '@/sharing';
import { pushSupported } from '@/notifications';
import { useInstallState } from '@/pwa';
import { WorkspaceContext } from '@/workspace-context';
import { Switch } from '@/components/ui/switch';
import { InlineError, Row, quietButton } from '@/forms';
import { usePushDevice } from './use-push-device';

export function PushRows() {
  const install = useInstallState();
  const device = usePushDevice();
  const supported = pushSupported();
  const needsInstall = install.ios && !install.installed;

  return (
    <>
      {!supported ? (
        <Row
          label="Not available here"
          help="This browser can’t receive notifications while Botroom is closed."
        />
      ) : needsInstall ? (
        <Row
          label="Install Botroom first"
          help="On iPhone, notifications work only from the Home Screen app. Add Botroom to your Home Screen (below), open it from there, then come back."
        />
      ) : (
        <DeviceRows device={device} />
      )}
      <InlineError message={device.error} className="px-4 pb-3" />
    </>
  );
}

function BotCallSwitch({ bot }: { bot: Bot }) {
  const { refresh } = useContext(WorkspaceContext)!;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  const toggle = async (next: boolean) => {
    setBusy(true);
    setProblem('');
    try {
      await updateBotCalls(bot.id, next);
      await refresh();
    } catch (error) {
      setProblem(errorMessage(error, `Could not update call setting for ${bot.name}.`));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Row
        label={`Call me when ${bot.name} needs me urgently`}
        help="Only ring when your input cannot wait. Routine requests stay in chat."
      >
        <Switch
          checked={bot.callOnNeedsYou}
          disabled={busy}
          aria-label={`Call me when ${bot.name} needs me urgently`}
          onCheckedChange={(next) => void toggle(next)}
        />
      </Row>
      <InlineError message={problem} className="px-4 pb-3" />
    </>
  );
}

export function AccountCallsRow() {
  const workspace = useContext(WorkspaceContext);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  if (!workspace) return null;
  const { state, refresh } = workspace;
  const on = state.settings.callsOn;
  const ownedBots = state.bots.filter((b) => ownsBot(state, b));

  const toggle = async (next: boolean) => {
    setBusy(true);
    setProblem('');
    try {
      await updateAccountCalls(next);
      await refresh();
    } catch (error) {
      setProblem(errorMessage(error, 'Could not update call settings.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Row
        label="Phone calls on iPhone"
        help="Let bots on your account ring your iPhone for scheduled check-ins or urgent alerts."
      >
        <Switch
          checked={on}
          disabled={busy}
          aria-label="Phone calls on iPhone"
          onCheckedChange={(next) => void toggle(next)}
        />
      </Row>
      {on && ownedBots.map((bot) => <BotCallSwitch key={bot.id} bot={bot} />)}
      <InlineError message={problem} className="px-4 pb-3" />
    </>
  );
}

function DeviceRows({ device }: { device: ReturnType<typeof usePushDevice> }) {
  const { phase, busy, tested } = device;
  const on = phase === 'on';
  const blocked = typeof Notification !== 'undefined' && Notification.permission === 'denied';
  return (
    <>
      <Row
        label="When Botroom is closed"
        help={
          blocked
            ? 'Blocked in your browser or phone settings.'
            : on
              ? 'On for this device, even when Botroom is closed.'
              : 'Get notified with the message even when Botroom is closed.'
        }
      >
        {on ? (
          <button
            type="button"
            className={quietButton}
            disabled={busy}
            onClick={() => void device.disable()}
          >
            Turn off
          </button>
        ) : (
          <button
            type="button"
            className={quietButton}
            disabled={busy || phase === 'checking' || blocked}
            onClick={() => void device.enable()}
          >
            Enable
          </button>
        )}
      </Row>
      {on && (
        <Row label="Send a test" help={tested ?? undefined}>
          <button
            type="button"
            className={quietButton}
            disabled={busy}
            onClick={() => void device.test()}
          >
            Send a test
          </button>
        </Row>
      )}
    </>
  );
}
