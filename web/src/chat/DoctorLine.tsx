import { useState } from 'react';
import { errorMessage, skipDoctorRetry } from '@/data';
import { doctorLine, type DoctorView } from '@/doctor';
import { useWorkspace } from '@/workspace-context';
import { Button } from '@/components/ui/button';

export function DoctorLine({ chatId, doctor }: { chatId: string; doctor: DoctorView }) {
  const { state, refresh } = useWorkspace();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState('');
  const line = doctorLine(doctor, state.settings.timezone);
  if (!line) return null;
  const skip = async () => {
    if (pending || !doctor.actionId) return;
    setPending(true);
    setProblem('');
    try {
      await skipDoctorRetry(chatId, doctor.actionId);
      await refresh();
    } catch (error) {
      setProblem(errorMessage(error));
      await refresh().catch(() => {});
    } finally {
      setPending(false);
    }
  };
  return (
    <p
      data-doctor-line={doctor.status}
      className="mt-2 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground"
    >
      <span>{line}</span>
      {doctor.status === 'waiting' && doctor.actionId && (
        <>
          <span aria-hidden>·</span>
          <Button
            disabled={pending}
            onClick={() => void skip()}
            variant="link"
            className="no-underline hover:underline rounded-md text-foreground font-normal"
          >
            Don’t retry
          </Button>
        </>
      )}
      {problem && (
        <span role="alert" className="basis-full text-destructive">
          {problem}
        </span>
      )}
    </p>
  );
}
