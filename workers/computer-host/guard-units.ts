import { execFile } from 'node:child_process';
import type { GuardUnits, UnitState } from './records.ts';

const GUARD_UNIT = 'botroom-computers-firewall.service';
const UNIT_PROPERTIES = ['-p', 'ActiveState', '-p', 'ActiveEnterTimestampMonotonic'];

function showUnit(systemctl: string, args: string[], env: NodeJS.ProcessEnv): Promise<UnitState> {
  return new Promise<UnitState>((done, reject) => {
    execFile(
      systemctl,
      [...args, ...UNIT_PROPERTIES],
      { env, timeout: 5000, maxBuffer: 4096 },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        const value: (name: string) => string | undefined = (name) =>
          new RegExp(`^${name}=(.*)$`, 'm').exec(stdout)?.[1];
        done({
          state: value('ActiveState'),
          since: Number(value('ActiveEnterTimestampMonotonic')),
        });
      },
    );
  });
}

export async function readGuardUnits(
  systemctl: string,
  env: NodeJS.ProcessEnv,
): Promise<GuardUnits> {
  const [guard, slice] = await Promise.all([
    showUnit(systemctl, ['show', GUARD_UNIT], env),
    showUnit(systemctl, ['--user', 'show', 'user.slice'], env),
  ]);
  return { guard, slice };
}

export function guardCurrent(units: GuardUnits | null | undefined): boolean {
  const { guard, slice }: Partial<GuardUnits> = units ?? {};
  return (
    guard?.state === 'active' &&
    slice?.state === 'active' &&
    Number.isSafeInteger(slice.since) &&
    slice.since > 0 &&
    Number.isSafeInteger(guard.since) &&
    guard.since > slice.since
  );
}
