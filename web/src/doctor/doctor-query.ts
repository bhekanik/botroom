import { infiniteQueryOptions } from '@tanstack/react-query';
import { readDoctor } from '@/data';
import { doctorKey, doctorQuery, type FilterId } from './doctor';

const firstPage = (): string | null => null;

export const doctorListQuery = (filter: FilterId) =>
  infiniteQueryOptions({
    queryKey: doctorKey(filter),
    initialPageParam: firstPage(),
    retry: false,
    refetchOnWindowFocus: true,
    queryFn: ({ pageParam, signal }) => readDoctor(doctorQuery(filter, pageParam), signal),
    getNextPageParam: (last) => last.next,
  });
