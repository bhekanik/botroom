import { imageLabels } from './person-desktop.ts';
import type { LabelRecord, PodmanHost } from './computer-host.ts';

export const COMPUTER_CONTAIN_CAPABILITY = 'computer:contain';
export const CONTAIN_LABEL = 'org.botroom.contain';
export const CONTAIN_VERSION = '1';

export function carriesContainment(labels: LabelRecord | null | undefined): boolean {
  return !!labels && typeof labels === 'object' && labels[CONTAIN_LABEL] === CONTAIN_VERSION;
}

export async function imageCarriesContainment(
  host: PodmanHost,
  image: unknown,
  deadline?: number,
): Promise<boolean> {
  return carriesContainment(await imageLabels(host, image, deadline));
}
