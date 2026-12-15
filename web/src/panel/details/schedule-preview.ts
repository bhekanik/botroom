import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { previewSchedule, type ScheduleSpecBody } from '@/data';

export function useLivePreview(spec: ScheduleSpecBody | null, open: boolean) {
  const key = spec ? JSON.stringify(spec) : '';
  const [result, setResult] = useState<{
    key: string;
    occurrences: number[];
    problem: string;
  } | null>(null);
  const latest = useRef('');
  const request = useEffectEvent((asked: string) => {
    if (!spec) return;
    previewSchedule(spec).then(
      (response) => {
        if (latest.current !== asked) return;
        const occurrences = response.occurrences;
        setResult({ key: asked, occurrences, problem: '' });
      },
      (error: unknown) => {
        if (latest.current === asked)
          setResult({
            key: asked,
            occurrences: [],
            problem: error instanceof Error ? error.message : String(error),
          });
      },
    );
  });
  useEffect(() => {
    latest.current = key;
    if (!open || !key) return;
    const timer = setTimeout(() => request(key), 250);
    return () => clearTimeout(timer);
  }, [key, open]);
  return result && result.key === key ? result : null;
}

export type SchedulePreviewState = ReturnType<typeof useLivePreview>;
