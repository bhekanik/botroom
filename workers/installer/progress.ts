import type { InstallPlan } from './plan.ts';

export type StepId = 'code' | 'helper' | 'checks' | 'connect' | 'service';
export type StepReport = {
  id: StepId;
  status: 'running' | 'done' | 'failed';
  detail?: string;
  fix?: string;
};
export type PostFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export async function reportStep(
  origin: string,
  code: string,
  step: StepReport,
  post: PostFetch = fetch,
): Promise<InstallPlan> {
  const response = await post(`${origin}/api/worker/enroll/progress`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Connection: 'close' },
    body: JSON.stringify({ code, step }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok)
    throw new Error(
      response.status === 400
        ? 'This code was already used or has expired. Get a new one in Botroom.'
        : `Botroom did not accept the setup update (HTTP ${response.status}).`,
    );
  return (await response.json()) as InstallPlan;
}
