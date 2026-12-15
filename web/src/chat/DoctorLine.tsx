import { useState } from 'react';
import { errorMessage, skipDoctorRetry } from '@/data';
import { doctorLine, type DoctorView } from '@/doctor';
import { useWorkspace } from '@/workspace-context';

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
          <button
            type="button"
            disabled={pending}
            onClick={() => void skip()}
            className="rounded-md text-foreground underline-offset-4 transition-colors duration-[120ms] hover:underline disabled:pointer-events-none disabled:opacity-50"
          >
            Don’t retry
          </button>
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
