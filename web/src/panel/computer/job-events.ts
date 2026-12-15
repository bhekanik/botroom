import { useEffect, useState } from 'react';
import { JobEventSchema, list, readJobEvents, type JobEvent } from '@/data';

type Feed = { jobId: string; events: JobEvent[]; problem: string };

const POLL_MS = 1500;
const KEPT = 200;

function followJobEvents(jobId: string, live: boolean, publish: (feed: Feed) => void) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cursor = 0;
  let feed: Feed = { jobId, events: [], problem: '' };
  const emit = (next: Partial<Feed>) => {
    feed = { ...feed, ...next };
    publish(feed);
  };
  const read = async () => {
    try {
      const raw = (await readJobEvents(jobId, cursor, controller.signal)).events;
      if (controller.signal.aborted) return;
      const next = list(JobEventSchema).parse(raw);
      if (next.length) cursor = Math.max(cursor, ...next.map((e) => e.id));
      if (next.length || feed.problem)
        emit({
          events: next.length ? [...feed.events, ...next].slice(-KEPT) : feed.events,
          problem: '',
        });
    } catch (error) {
      if (controller.signal.aborted || (error as Error)?.name === 'AbortError') return;
      emit({ problem: error instanceof Error ? error.message : 'Progress unavailable.' });
    }
    if (!controller.signal.aborted && live) timer = setTimeout(() => void read(), POLL_MS);
  };
  void read();
  return () => {
    clearTimeout(timer);
    controller.abort();
  };
}

const NONE: JobEvent[] = [];

export function useJobEvents(jobId: string, live: boolean) {
  const [feed, setFeed] = useState<Feed | null>(null);
  useEffect(() => followJobEvents(jobId, live, setFeed), [jobId, live]);
  const current = feed?.jobId === jobId ? feed : null;
  return { events: current?.events ?? NONE, problem: current?.problem ?? '' };
}
