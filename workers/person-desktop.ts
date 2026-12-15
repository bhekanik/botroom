import type { LabelRecord, PodmanHost, PodmanImage } from './computer-host.ts';

export const COMPUTER_PERSON_DESKTOP_CAPABILITY = 'computer:person-desktop';
export const PERSON_DESKTOP_LABEL = 'org.botroom.person-desktop';
export const PERSON_DESKTOP_VERSION = '2';

export function startsPersonDesktop(labels: LabelRecord | null | undefined): boolean {
  return (
    !!labels &&
    typeof labels === 'object' &&
    labels[PERSON_DESKTOP_LABEL] === PERSON_DESKTOP_VERSION
  );
}

export async function imageStartsPersonDesktop(
  host: PodmanHost,
  image: unknown,
  deadline?: number,
): Promise<boolean> {
  return startsPersonDesktop(await imageLabels(host, image, deadline));
}

export async function imageLabels(
  host: PodmanHost,
  image: unknown,
  deadline?: number,
): Promise<LabelRecord | null> {
  if (typeof image !== 'string' || !image) return null;
  const result = await host
    .run(['image', 'inspect', image], { deadline, limitMs: 10_000, maxBytes: 1024 * 1024 })
    .catch(() => null);
  if (!result || result.timedOut || result.code !== 0) return null;
  let found: PodmanImage | undefined;
  try {
    [found] = host.json(result.stdout.toString('utf8')) as PodmanImage[];
  } catch {
    return null;
  }
  return found?.Labels ?? found?.Config?.Labels ?? null;
}
