import type { Cloud } from './cloud.ts';
import type { BindingRow } from './cloud-bindings.ts';
import type { ComputerRecord, LeaseGrant } from './records.ts';
import type { ViewAsset, ViewMode } from './provider.ts';

export const VIEW_ASSETS: ReadonlySet<string> = new Set([
  '/',
  '/index.html',
  '/client.js',
  '/worker.js',
  '/favicon.ico',
  '/inter.woff2',
]);
export const VIEW_MAX_PAYLOAD = 8 * 1024 * 1024;
export const VIEW_ASSET_BYTES = 4 * 1024 * 1024;

export function viewAssetPath(asset: string): string | null {
  const path = `/${asset}`;
  return VIEW_ASSETS.has(path) ? path : null;
}

export type PersonView = {
  computerId: string;
  jobId: string;
  workerId: string;
  mode: ViewMode;
  current(): boolean;
  input?(): void;
  asset(path: string): Promise<ViewAsset>;
  open(ticket: string): Promise<void>;
};

const refusal = (message: string, status: number, apiCode: string) =>
  Object.assign(new Error(message), { status, apiCode });

function running(cloud: Cloud, lease: LeaseGrant, jobId: string): ComputerRecord | null {
  try {
    const computer = cloud.manager.checkLease(lease);
    return computer.state === 'running' && computer.lease.jobId === jobId ? computer : null;
  } catch {
    return null;
  }
}

function currentLease(
  cloud: Cloud,
  chatId: string,
  owner: 0 | 1,
): { jobId: string; lease: LeaseGrant; computer: ComputerRecord } | null {
  const byId = cloud.db.prepare(
    'SELECT id,lease FROM cloud_bindings WHERE id=? AND chatId=? AND owner=? AND lease IS NOT NULL',
  );
  for (const computer of cloud.manager.data.computers) {
    if (computer.state !== 'running' || !computer.lease?.jobId) continue;
    const row = byId.get(computer.lease.jobId, chatId, owner) as
      | Pick<BindingRow, 'id' | 'lease'>
      | undefined;
    if (!row?.lease) continue;
    const lease = JSON.parse(row.lease) as LeaseGrant;
    const live = running(cloud, lease, row.id);
    if (live) return { jobId: row.id, lease, computer: live };
  }
  return null;
}

export function personView(
  cloud: Cloud,
  { chatId, account }: { chatId: string; account: string },
): PersonView {
  cloud.requireHosts(account);
  const chat = cloud.store.chat(chatId);
  if ((cloud.ownerOf(chat.botId) ?? 'owner') !== account)
    throw refusal('Only this bot’s owner can see its computer.', 403, 'not_bot_owner');
  const own = currentLease(cloud, chatId, 1);
  const found = own ?? currentLease(cloud, chatId, 0);
  if (!found)
    throw refusal(
      'Nothing is running on this computer now. Start a computer in the Computer tab.',
      404,
      'no_person_session',
    );
  const { jobId, lease, computer } = found;
  const modeOf = (record: ComputerRecord): ViewMode =>
    own || record.control?.by === `person:${account}` ? 'control' : 'watch';
  const mode = modeOf(computer);
  const provider = cloud.manager.provider;
  const workerId = provider.viewHost?.(lease.providerId, mode) ?? null;
  if (!workerId || !provider.viewAsset || !provider.viewOpen)
    throw refusal(
      'This computer’s host needs an update before it can show its screen live.',
      403,
      'view_unavailable',
    );
  const { viewAsset, viewOpen } = provider;
  let lastSaved = 0;
  return {
    computerId: computer.id,
    jobId,
    workerId,
    mode,
    current: () => {
      const live = running(cloud, lease, jobId);
      return live !== null && modeOf(live) === mode;
    },
    input: () => {
      const live = running(cloud, lease, jobId);
      if (!live) return;
      const now = cloud.manager.now();
      live.lastActivity = now;
      if (live.control && !own) live.control.lastInput = now;
      if (now - lastSaved >= 30_000) {
        lastSaved = now;
        cloud.manager.save();
        if (live.control && !own) cloud.onStateChange?.(chatId, chat.botId);
      }
    },
    asset: (path) => viewAsset.call(provider, lease.providerId, mode, path),
    open: (ticket) => viewOpen.call(provider, lease.providerId, mode, ticket),
  };
}
