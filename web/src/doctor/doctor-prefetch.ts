import { useQueryClient } from '@tanstack/react-query';
import { doctorListQuery } from './doctor-query';
import { loadDoctorPage } from './lazy';

const PREFETCH_FRESH_MS = 10_000;

export function useDoctorPrefetch() {
  const client = useQueryClient();
  return () => {
    void loadDoctorPage();
    void client.prefetchInfiniteQuery({ ...doctorListQuery('all'), staleTime: PREFETCH_FRESH_MS });
  };
}
