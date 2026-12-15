import { fnv1a } from '@/faces';

export function residentBuild(id: string) {
  const seed = fnv1a(id);
  return {
    rise: 0.25 + ((seed >>> 16) % 5) * 0.1,
    width: 0.4 + ((seed >>> 8) % 5) * 0.065,
    beat: -(seed % 3700),
  };
}
