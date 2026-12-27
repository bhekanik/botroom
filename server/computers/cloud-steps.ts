import { createHash, randomUUID } from 'node:crypto';
import { validateAction } from './manager.ts';
import type {
  CheckpointApproval,
  ComputerAction,
  ComputerFault,
  FenceOutcome,
  LeaseGrant,
  PageExpectation,
} from './manager.ts';
import { MAX_EGRESS_HOSTS } from '../../workers/protocol/computer-egress.ts';
import type { Cloud } from './cloud.ts';
import type { ActionInput, BindingRow, CloudPolicy } from './cloud-bindings.ts';
export { acquire, renewTask, binding, lease, authorize } from './cloud-acquire.ts';
export { clearNeedsHumanForChat, dismissTakeover, requestTakeover } from './cloud-takeover.ts';

export function readFile(
  cloud: Cloud,
  {
    jobId,
    chatId,
    account,
    path,
  }: { jobId: string; chatId: string; account: string; path: unknown },
) {
  cloud.requireHosts(account);
  cloud.authorize(jobId, chatId, false);
  if (cloud.accountOf(jobId) !== account)
    throw new Error('This computer belongs to another account.');
  const lease = cloud.lease(jobId, chatId);
  cloud.labelHome(cloud.manager.checkLease(lease), jobId);
  return cloud.manager.readFile(lease, path);
}

export function placeFile(
  cloud: Cloud,
  {
    jobId,
    chatId,
    account,
    file,
    assertCurrent,
  }: { jobId: string; chatId: string; account: string; file: unknown; assertCurrent?: () => void },
) {
  cloud.requireHosts(account);
  cloud.authorize(jobId, chatId, false);
  if (cloud.accountOf(jobId) !== account)
    throw new Error('This computer belongs to another account.');
  const lease = cloud.lease(jobId, chatId),
    computer = cloud.manager.checkLease(lease);
  if (computer.profile === 'public')
    throw new Error('A private attachment cannot go to a public research computer.');
  if (!cloud.manager.provider.egressBoundary?.(computer.providerId))
    throw new Error('Attachments need a computer behind the egress proxy. Nothing was placed.');
  cloud.labelHome(computer, jobId, { integrity: 'untrusted', confidentiality: 'private' });
  return cloud.manager.placeFile(lease, file, { assertCurrent });
}

export function act(
  cloud: Cloud,
  {
    jobId,
    chatId,
    action,
    owner = false,
    account = 'owner',
    unattended,
    expect = null,
    verifiedHost = null,
  }: {
    jobId: string;
    chatId: string;
    action: ActionInput;
    owner?: boolean;
    account?: string;
    unattended?: unknown;
    expect?: PageExpectation | null;
    verifiedHost?: string | null;
  },
) {
  cloud.requireHosts(account);
  const takenOver = owner && !cloud.binding(jobId, chatId).owner;
  if (!takenOver) cloud.authorize(jobId, chatId, owner);
  if (owner) {
    const botOwner = cloud.ownerOf(cloud.store.chat(chatId).botId);
    if (botOwner && botOwner !== account)
      throw new Error('Only this bot’s owner can use its computer.');
  }
  const person = takenOver ? `person:${account}` : null;
  const lease = cloud.lease(jobId, chatId);
  if (
    cloud.manager.checkLease(lease).profile === 'public' &&
    cloud.reach(jobId, chatId)?.publicBrowsing !== true
  ) {
    return { ok: false, error: 'public_browser_unavailable' };
  }
  let input: unknown = action;
  if (action && Object.getPrototypeOf(action) === Object.prototype) {
    const { expect: _expect, ...bare } = action;
    input =
      !owner && expect && bare.type === 'browse' && ['click', 'fill'].includes(bare.op as string)
        ? { ...bare, expect }
        : bare;
  }
  const validated: ComputerAction = validateAction(input);
  if (owner && validated.type === 'browse')
    throw new Error('A browser step is the bot’s. Click and type on the screen yourself.');
  if (
    !owner &&
    validated.type === 'browse' &&
    ['click', 'fill'].includes(validated.op) &&
    !(validated as { expect?: PageExpectation }).expect
  ) {
    return {
      ok: false,
      op: validated.op,
      error: 'browse_page_check_failed',
      reason: "Not run. Botroom couldn't check this action.",
    };
  }
  if (validated.type !== 'browse' || validated.op !== 'secret_fill') {
    const computer = cloud.manager.checkLease(lease);
    cloud.labelHome(
      computer,
      jobId,
      {
        integrity: 'untrusted',
        confidentiality: computer.profile === 'public' ? 'public' : 'private',
      },
      false,
    );
    const plain = (error: unknown) =>
      (error as ComputerFault)?.code === 'person_shell_update_required'
        ? new Error(
            'This computer’s host needs an update before you can run a command on it. Clicking and typing still work.',
          )
        : error;
    if (person)
      return cloud.manager.act(lease, validated, null, { person }).catch((error) => {
        throw cloud.controlError(plain(error));
      });
    return cloud.whileBotControls(validated, async () => {
      const wasNeeded = Boolean(computer.needsHuman);
      const outcome = await cloud.manager
        .act(lease, validated, null, { byPerson: owner, actor: owner ? `person:${account}` : null })
        .catch((error) => {
          throw plain(error);
        });
      if (Boolean(computer.needsHuman) !== wasNeeded)
        cloud.onStateChange?.(chatId, computer.botId ?? null);
      return outcome;
    });
  }
  if (person)
    throw new Error(
      'Type into the page yourself. A saved password is filled only by the bot, on a protected computer.',
    );
  return cloud.whileBotControls(validated, () =>
    cloud.secretFill({ jobId, chatId, lease, validated, account, verifiedHost }),
  );
}

export async function whileBotControls<Result>(
  cloud: Cloud,
  validated: ComputerAction,
  run: () => Result | Promise<Result>,
) {
  try {
    return await run();
  } catch (error) {
    if ((error as ComputerFault)?.code !== 'controller_is_person') throw error;
    return {
      ok: false,
      ...(validated.type === 'browse' ? { op: validated.op } : {}),
      error: 'controller_is_person',
      reason:
        'Not run. The person has taken control of this computer, so your input is paused until they hand it back. Your lease and deadline are kept. Do not retry now; if you need the computer back, say so in the conversation.',
    };
  }
}

export { controlError, controlledLease, handback, takeover } from './cloud-takeover.ts';

export function knows(cloud: Cloud, jobId: unknown, chatId: string): boolean {
  return (
    typeof jobId === 'string' &&
    !!cloud.db.prepare('SELECT 1 FROM cloud_bindings WHERE id=? AND chatId=?').get(jobId, chatId)
  );
}

export function reach(cloud: Cloud, jobId: string, chatId: string) {
  const publicProfile = cloud.publicComputer(jobId, chatId);
  const unavailable = publicProfile ? { publicProfile: true, publicBrowsing: false } : null;
  try {
    const binding =
      typeof jobId === 'string'
        ? (cloud.db
            .prepare('SELECT botId FROM cloud_bindings WHERE id=? AND chatId=? AND owner=0')
            .get(jobId, chatId) as Pick<BindingRow, 'botId'> | undefined)
        : null;
    if (!binding) return null;
    const lease = cloud.lease(jobId, chatId);
    const boundary = cloud.manager.provider.egressBoundary?.(lease.providerId);
    if (!boundary) return unavailable;
    const hosts = cloud.manager.egressFor({
      botId: binding.botId,
      account: cloud.manager.accountOf(jobId),
    });
    const door = (
      boundary.browserDoor === true
        ? cloud.manager.doorHostsFor({ leaseId: lease.leaseId, jobId })
        : []
    ) as string[];
    const c = cloud.manager.checkLease(lease);
    const publicBrowsing = c.profile === 'public' && boundary.publicBrowsing === true;
    return {
      hosts,
      publicProfile: c.profile === 'public',
      ...(boundary.publicWeb === true ? { publicWeb: true } : {}),
      publicBrowsing,
      contained: !publicBrowsing && boundary.grantsOnly === true,
      door: {
        enabled: boundary.browserDoor === true,
        leaseId: lease.leaseId,
        hosts: door,
        room: Math.max(0, MAX_EGRESS_HOSTS - new Set([...hosts, ...door]).size),
      },
    };
  } catch {
    return unavailable;
  }
}

export function publicComputer(cloud: Cloud, jobId: string, chatId: string): boolean {
  try {
    return cloud.manager.checkLease(cloud.lease(jobId, chatId)).profile === 'public';
  } catch {
    return false;
  }
}

export async function pageState(
  cloud: Cloud,
  jobId: string,
  chatId: string,
  action: ActionInput,
  account = 'owner',
) {
  const target =
    typeof action?.target === 'string'
      ? action.target
      : action?.op === 'fill' &&
          Array.isArray(action.fields) &&
          typeof (action.fields[0] as { target?: unknown } | undefined)?.target === 'string'
        ? (action.fields[0] as { target: string }).target
        : null;
  if (action?.type !== 'browse' || !['click', 'fill'].includes(action.op as string) || !target)
    return null;
  let found:
    | { ok?: unknown; url?: unknown; control?: unknown; fields?: unknown }
    | null
    | undefined;
  try {
    if (
      typeof jobId !== 'string' ||
      !cloud.db
        .prepare('SELECT 1 FROM cloud_bindings WHERE id=? AND chatId=? AND owner=0')
        .get(jobId, chatId)
    )
      return null;
    cloud.requireHosts(account);
    cloud.authorize(jobId, chatId, false);
    found = await cloud.act({
      jobId,
      chatId,
      account,
      action: { type: 'browse', op: 'locate', step: action.op, target },
    });
  } catch {
    return null;
  }
  if (found?.ok !== true || typeof found.url !== 'string' || !found.url) return null;
  const control = typeof found.control === 'string' && found.control ? found.control : null;
  const fields = Array.isArray(found.fields) ? found.fields.map(String) : null;
  const form =
    fields === null ? null : createHash('sha256').update(JSON.stringify(fields)).digest('hex');
  return {
    fingerprint: { url: found.url, control, form },
    expect: { url: found.url, control, fields },
  };
}

export async function release(
  cloud: Cloud,
  {
    jobId,
    chatId,
    status = 'completed',
    attestation,
    owner = false,
    account = 'owner',
  }: {
    jobId: string;
    chatId: string;
    status?: FenceOutcome;
    attestation?: CheckpointApproval | null;
    owner?: boolean;
    account?: string;
  },
) {
  if (!owner) cloud.authorize(jobId, chatId, false);
  else {
    const botOwner = cloud.ownerOf(cloud.store.chat(chatId).botId);
    if (botOwner && botOwner !== account)
      throw new Error('Only this bot’s owner can pause its computer.');
  }
  const lease = cloud.lease(jobId, chatId);
  let checkpointApprovalId: string | undefined;
  let awaiting = false;
  try {
    awaiting = !owner && cloud.policy?.awaitsPersonOnComputer(jobId) === true;
  } catch {
    awaiting = false;
  }
  if (awaiting)
    return {
      status: 'kept',
      released: false,
      jobId,
      reason:
        'Not released: a card for this computer’s next step is waiting for the person. The computer stays leased, so the page and anything filled on it stay as they are. After they answer, send the same cloud_action again.',
    };
  if (attestation) {
    if (
      !owner ||
      attestation.cloneSafe !== true ||
      attestation.identityFree !== true ||
      attestation.quiescent !== true ||
      attestation.sensitive !== false
    )
      throw new Error('An explicit owner checkpoint safety attestation is required.');
    checkpointApprovalId = randomUUID();
    cloud.db
      .prepare(
        'INSERT INTO cloud_checkpoint_approvals(id,computerId,jobId,generation,expires) VALUES (?,?,?,?,?)',
      )
      .run(
        checkpointApprovalId,
        lease.computerId,
        lease.jobId,
        lease.generation,
        Date.now() + 120000,
      );
  }
  const released = await cloud.manager.release(lease, {
    status,
    keepIfControlled: !owner,
    ...(checkpointApprovalId ? { checkpointApprovalId } : {}),
  });
  if ('kept' in released && released.kept)
    return {
      status: 'kept',
      released: false,
      jobId,
      reason:
        'Not released: the person currently has control of this computer. Wait until they hand control back.',
    };
  cloud.onStateChange?.(chatId, cloud.store.chat(chatId).botId);
  return released;
}

export async function cancelChat(cloud: Cloud, chatId: string): Promise<void> {
  const roots = cloud.db
    .prepare('SELECT DISTINCT rootId FROM cloud_bindings WHERE chatId=?')
    .all(chatId) as Pick<BindingRow, 'rootId'>[];
  for (const { rootId } of roots)
    cloud.db.prepare('INSERT OR IGNORE INTO cloud_cancelled_roots VALUES (?)').run(rootId);
  await cancelRoots(
    cloud,
    roots.map(({ rootId }) => rootId),
  );
}

async function cancelRoots(cloud: Cloud, roots: Iterable<string>): Promise<void> {
  const results = await Promise.allSettled(
    Array.from(roots, (rootId) => cloud.manager.cancel(rootId)),
  );
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
}

export async function revokePolicy(cloud: Cloud): Promise<void> {
  if (!cloud.policy) return;
  const roots = new Set<string>();
  for (const binding of cloud.db
    .prepare('SELECT chatId,rootId FROM cloud_bindings WHERE lease IS NOT NULL')
    .all() as Pick<BindingRow, 'chatId' | 'rootId'>[]) {
    const chat = cloud.store.chat(binding.chatId);
    if (
      ['cloud_acquire', 'cloud_action'].some(
        (resource) =>
          (cloud.policy as CloudPolicy).decide({ action: 'cloud', resource }, [
            ...chat.lineage,
            chat.botId,
          ]).decision !== 'allow',
      )
    )
      roots.add(binding.rootId);
  }
  await cancelRoots(cloud, roots);
}
