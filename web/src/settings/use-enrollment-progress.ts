import { useQuery } from '@tanstack/react-query';
import { readComputerEnrollment } from '@/data';

const POLL_MS = 2000;

export function useEnrollmentProgress(enrollmentId: string | undefined) {
  return useQuery({
    queryKey: ['computer-enrollment', enrollmentId],
    queryFn: ({ signal }) => readComputerEnrollment(enrollmentId!, signal),
    enabled: !!enrollmentId,
    refetchInterval: (query) => {
      const steps = query.state.data?.steps ?? [];
      return steps.some((step) => step.id === 'service' && step.status !== 'running')
        ? false
        : POLL_MS;
    },
    retry: false,
  });
}
