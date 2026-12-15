import type { ComputerEnrollmentProgress } from '../../../contracts/generated/api-types.generated.ts';

export type ReportedStep = ComputerEnrollmentProgress['steps'][number];
type Id = ReportedStep['id'];

export const SETUP_STEPS: { id: Id; label: string }[] = [
  { id: 'code', label: 'Code accepted' },
  { id: 'helper', label: 'Botroom helper installed' },
  { id: 'checks', label: 'Checking this computer' },
  { id: 'connect', label: 'Connected' },
  { id: 'service', label: 'Runs in the background, and after restarts' },
];

export type Shown = 'done' | 'running' | 'failed' | 'pending';

export function stepState(reported: ReportedStep | undefined, online: boolean, id: Id): Shown {
  if (!reported) return 'pending';
  if (id === 'connect' && reported.status === 'done' && !online) return 'running';
  return reported.status;
}
