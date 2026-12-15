import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  capabilitySummary,
  checkComputerBoundary,
  readTrustComputers,
  readyCapabilities,
  type WorkerDetail,
} from '@/data';
import {
  Group,
  Help,
  InlineError,
  Row,
  StatusDot,
  primaryButton,
  quietButton,
  useAction,
} from '@/forms';
import {
  ACCESS_COPY,
  BOUNDARY_COPY,
  VERIFIED_COPY,
  trustComputersKey,
  verifiedLine,
  workerAccess,
} from '@/trust';

import { StepNote } from './ComputerSetupSteps';
import { SETUP_STEPS, type ReportedStep } from './computer-setup-steps';
type Proof = { lines: string[]; verified: string };

export function ComputerReady({
  worker,
  problems,
  onDone,
}: {
  worker: WorkerDetail;
  problems: ReportedStep[];
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const action = useAction();
  const [proof, setProof] = useState<Proof | null>(null);
  const ready = readyCapabilities(worker.capabilities, worker.inventory.capabilities);
  const level = workerAccess(worker).level;

  const tryIt = () =>
    action.run('boundary', async () => {
      const checked = await checkComputerBoundary(worker.id);
      const boundaries = await readTrustComputers();
      const entry = boundaries.computers.find((computer) => computer.id === worker.id);
      setProof({
        lines: [
          ...(entry?.boundaries.map((boundary) => BOUNDARY_COPY[boundary]) ?? []),
          VERIFIED_COPY.direct[checked.directSocket],
        ],
        verified: verifiedLine(checked.checkedAt),
      });
      void queryClient.invalidateQueries({ queryKey: trustComputersKey });
    });

  return (
    <div className="flex flex-col gap-6">
      <Group title="Connected">
        <Row
          label={
            <span className="flex items-center gap-2">
              <StatusDot tone="online" />
              {worker.name} is ready
            </span>
          }
          help={ready.length ? capabilitySummary(ready).join(' · ') : 'Checking what it can do…'}
        />
      </Group>
      {problems.length > 0 && (
        <Group title="Needs attention">
          {problems.map((step) => (
            <Row
              key={step.id}
              label={SETUP_STEPS.find((known) => known.id === step.id)?.label}
              help={<StepNote step={step} />}
            />
          ))}
        </Group>
      )}
      {level === 'off' ? (
        <Help>{ACCESS_COPY.help.off}</Help>
      ) : (
        <Group title="Try it">
          <Row
            label="Check its boundary"
            help={`Botroom runs one command on ${worker.name} that tries a direct connection, then tells you what happened.`}
          >
            <button
              type="button"
              className={proof ? quietButton : primaryButton}
              disabled={action.pending !== null}
              onClick={() => void tryIt()}
            >
              {action.pending ? 'Checking' : proof ? 'Check again' : 'Try it'}
            </button>
          </Row>
          {proof && (
            <Row
              label={proof.verified}
              help={
                <span className="flex flex-col gap-1">
                  {proof.lines.map((line) => (
                    <span key={line}>{line}</span>
                  ))}
                </span>
              }
            />
          )}
        </Group>
      )}
      <InlineError message={action.error} />
      <Help>Your bots can use it from their next task. Manage it in Your computers.</Help>
      <div className="flex justify-end">
        <button type="button" className={primaryButton} onClick={onDone}>
          Done
        </button>
      </div>
    </div>
  );
}
