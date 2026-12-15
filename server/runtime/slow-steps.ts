export const SLOW_STEP_MS = 5000;

const stderr = (line: string): void => {
  process.stderr.write(`${line}\n`);
};

type Step = [name: string, ms: Milliseconds];
type Milliseconds = number;
export type SlowStepOptions = {
  slowMs?: Milliseconds;
  write?: (line: string) => void;
  now?: () => Milliseconds;
};
export type SlowStepTrace = { mark(name: string): void; end(): void };

export function traceSlowSteps(
  label: string,
  { slowMs = SLOW_STEP_MS, write = stderr, now = () => performance.now() }: SlowStepOptions = {},
): SlowStepTrace {
  const started = now();
  const steps: Step[] = [];
  let last = started;
  let ended = false;
  const list = () => steps.map(([name, ms]) => `${name} ${Math.round(ms)} ms`).join(', ') || 'none';
  const watchdog = setTimeout(() => {
    const after = steps.length ? `after ${steps.at(-1)![0]}` : 'in the first step';
    write(
      `${label}: still running after ${Math.round(now() - started)} ms, ${after}. Finished: ${list()}.`,
    );
  }, slowMs);
  watchdog.unref?.();
  return {
    mark(name: string) {
      const at = now();
      steps.push([name, at - last]);
      last = at;
    },
    end() {
      if (ended) return;
      ended = true;
      clearTimeout(watchdog);
      const total = now() - started;
      if (total >= slowMs) write(`${label}: took ${Math.round(total)} ms. Steps: ${list()}.`);
    },
  };
}
