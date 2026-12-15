import { GENERAL_EXECUTION } from '../computers/index.ts';
import type { PageBundles, VerifiedPageFile } from './page-bundles.ts';

type PageWorker = {
  id: string;
  name: string;
  account: string;
  access: string;
  online: unknown;
  revoked: unknown;
  botIds: string[];
  inventory: { capabilities?: string[] };
};
type PageJobResult =
  | { status: string; reason?: unknown; result?: { error?: unknown } | null }
  | null
  | undefined;
export type PageExecution = {
  workers(): PageWorker[];
  submit(
    job: { kind: 'page'; path: string; workerId: string },
    context: Record<string, unknown>,
  ): { id: string };
  wait(jobId: string, ms: number): Promise<PageJobResult>;
  cancel(jobId: string): unknown;
  pageBundles: Pick<PageBundles, 'take'>;
};
export type PagePathRequest = {
  execution: PageExecution;
  path: string;
  computer?: unknown;
  account: string;
  botId: string;
  chatId: string;
  principals: string[];
  requestId: string;
  deadline?: number;
  trust?: Record<string, unknown>;
  waitMs?: number;
};

const WAIT_MS = 120_000;

function pickComputer(
  workers: PageWorker[],
  { account, principals, computer }: Pick<PagePathRequest, 'account' | 'principals' | 'computer'>,
): PageWorker {
  const visible = workers.filter(
    (worker) =>
      !worker.revoked &&
      worker.account === account &&
      worker.access !== 'off' &&
      worker.inventory.capabilities?.includes(GENERAL_EXECUTION) &&
      principals.every((id) => worker.botIds.includes('*') || worker.botIds.includes(id)),
  );
  const wanted = typeof computer === 'string' ? computer.trim().toLowerCase() : '';
  const matches = wanted
    ? visible.filter(
        (worker) => worker.id === computer || worker.name.trim().toLowerCase() === wanted,
      )
    : visible;
  if (matches.length === 1) return matches[0]!;
  const names = visible.map((worker) => worker.name).join(', ') || 'none';
  if (!matches.length)
    throw new Error(
      wanted
        ? `No computer named “${computer}” can publish a page for this bot. Available: ${names}.`
        : 'No computer is available to read the page from. A page from a path needs one of the person’s computers with general execution on.',
    );
  throw new Error(
    `More than one computer can read the page. Pass computer with one of these names: ${names}.`,
  );
}

export async function readPagePath({
  execution,
  path,
  computer,
  account,
  botId,
  chatId,
  principals,
  requestId,
  deadline,
  trust,
  waitMs = WAIT_MS,
}: PagePathRequest) {
  const worker = pickComputer(execution.workers(), { account, principals, computer });
  if (!worker.online)
    throw new Error(
      `${worker.name} is offline, so the page cannot be read from it. Nothing was published.`,
    );
  const job = execution.submit(
    { kind: 'page', path, workerId: worker.id },
    { botId, chatId, requestId, authorizingBotIds: principals, deadline, account, ...trust },
  );
  const result = await execution.wait(job.id, waitMs);
  if (result?.status !== 'completed') {
    const stillRunning = result && !['failed', 'cancelled', 'needs_review'].includes(result.status);
    if (stillRunning) execution.cancel(job.id);
    const reason = stillRunning
      ? `${worker.name} did not send the page in time.`
      : result?.result?.error || result?.reason || `${worker.name} could not read the page.`;
    throw new Error(`${String(reason).replace(/\s+$/, '')} Nothing was published.`);
  }
  const found = execution.pageBundles.take(job.id);
  if (!found) throw new Error('The page did not arrive. Nothing was published. Try again.');
  const left = found.skippedCount
    ? [
        ...found.skipped,
        ...(found.skippedCount > found.skipped.length
          ? [`and ${found.skippedCount - found.skipped.length} more`]
          : []),
      ]
    : [];
  if (found.kind === 'folder') return { source: { files: found.files }, left };
  const [file] = found.files as [VerifiedPageFile];
  if (/\.md$/i.test(file.path)) return { source: { markdown: file.bytes.toString('utf8') }, left };
  return { source: { files: [{ ...file, path: 'index.html' }] }, left };
}
