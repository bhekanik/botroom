import { queryOptions, useQuery } from '@tanstack/react-query';
import type { OutsideServices } from '../../../contracts/generated/api-types.generated.ts';
import { readOutsideServices } from '@/data';

export type OutsideService = OutsideServices['services'][number];
export type Technology = OutsideServices['technologies'][number];
export type ServiceReference = OutsideService['dpa'];

export const outsideServicesQuery = queryOptions({
  queryKey: ['settings', 'outside-services'],
  queryFn: ({ signal }) => readOutsideServices(signal),
  retry: false,
  staleTime: 30_000,
});
export const useOutsideServices = () => useQuery(outsideServicesQuery);

export function httpsOnly(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

export function matchesFilter(query: string, ...fields: string[]): boolean {
  const wanted = query.trim().toLowerCase();
  return !wanted || fields.some((field) => field.toLowerCase().includes(wanted));
}
