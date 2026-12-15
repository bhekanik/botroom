import { age } from '@/data';

export const endingTime = (at: number | null) => {
  const since = age(at);
  return since === 'now' ? 'just now' : since ? `${since}\u00a0ago` : '';
};
