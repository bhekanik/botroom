import { type AccessLevel } from '@/trust';
import { Disclosure, Mono, primaryButton, quietButton } from '@/forms';
import { CommandAbout } from './ComputerCommandAbout';
import { CommandBox } from './ComputerCommandBox';
import { ComputerReady } from './ComputerReady';
import { ComputerSetupSteps } from './ComputerSetupSteps';
import { useEnrollmentCommand } from './use-enrollment-command';

function hostOf(origin: string | null | undefined): string | undefined {
  try {
    return origin ? new URL(origin).host : undefined;
  } catch {
    return undefined;
  }
}

export function Command({
  capabilities,
  botIds,
  hosting,
  access,
  onBack,
  onDone,
}: {
  capabilities: string[];
  botIds: string[];
  hosting: boolean;
  access: AccessLevel;
  onBack: () => void;
  onDone: () => void;
}) {
  const { action, create, enrollment, steps, arrived, remaining, installerStarted, expired } =
    useEnrollmentCommand({ capabilities, botIds, access });
  const origin = enrollment?.server ?? window.location.origin;
  const installUrl = `${origin}/install/computer.sh`;
  const command = enrollment ? `curl -fsSL ${installUrl} | sh -s -- ${enrollment.code}` : '';
  const serverHost = hostOf(enrollment?.server) ?? window.location.host;
  const serviceSettled = steps.some((step) => step.id === 'service' && step.status !== 'running');

  if (arrived?.online && (!steps.length || serviceSettled))
    return (
      <ComputerReady
        worker={arrived}
        problems={steps.filter((step) => step.status === 'failed')}
        onDone={onDone}
      />
    );

  return (
    <div className="flex flex-col gap-6">
      <h3 className="text-lg font-semibold">Run this on the computer you’re adding</h3>
      <CommandBox
        enrollment={enrollment}
        installUrl={installUrl}
        command={command}
        pending={!!action.pending}
        expired={expired}
        waiting={!!enrollment && !expired && !installerStarted}
        remaining={remaining}
        error={action.error}
      />
      {installerStarted && <ComputerSetupSteps steps={steps} online={!!arrived?.online} />}
      <CommandAbout
        origin={origin}
        serverHost={serverHost}
        hosting={hosting}
        enrolled={!!enrollment}
      />
      <Disclosure>
        <Mono>{`Bots: ${botIds.includes('*') ? 'all bots' : botIds.length}\nAccess: ${access}\nCapabilities: ${capabilities.join(', ')}${enrollment?.notice ? `\n\n${enrollment.notice}` : ''}`}</Mono>
      </Disclosure>
      <div className="flex items-center justify-end gap-2">
        <button type="button" className={quietButton} onClick={onBack} disabled={!!action.pending}>
          Back
        </button>
        <button
          type="button"
          className={expired ? primaryButton : quietButton}
          disabled={!!action.pending}
          onClick={() => void create()}
        >
          Get a new code
        </button>
      </div>
    </div>
  );
}
