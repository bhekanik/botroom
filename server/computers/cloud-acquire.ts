import { randomUUID } from 'node:crypto';
import { required } from '../access/index.ts';
import type { ComputerProfile, LeaseGrant } from './manager.ts';
import type { Cloud } from './cloud.ts';
import { controllerMatches } from './cloud-bindings.ts';
import type { BindingRow } from './cloud-bindings.ts';
import { plainReason, profileForNeeds } from './lease-words.ts';

export const PUBLIC_COMPUTER_REFUSED =
  'Nothing was done. Only public_research can use a public computer. To open a public page yourself, call cloud_acquire with profile "general" and browse there. Public sites on your own computer need no approval.';

export async function acquire(
  cloud: Cloud,
  {
    chatId,
    requestId,
    owner = false,
    account = 'owner',
    profile,
    defaultProfile = 'general',
    needs = 'general',
    controlledOnly = false,
  }: {
    chatId: string;
    requestId: string;
    owner?: boolean;
    account?: string;
    profile?: ComputerProfile | null;
    defaultProfile?: ComputerProfile;
    needs?: string;
    controlledOnly?: boolean;
  },
) {
  const chat = cloud.store.chat(chatId);
  required(requestId, 'Computer request ID', 200);
  cloud.requireHosts(account);
  const principals = [...chat.lineage, chat.botId];
  const botOwner = cloud.ownerOf(chat.botId);
  if (owner && botOwner && botOwner !== account)
    throw new Error('Only this bot’s owner can open its computer.');
  if (!owner && botOwner && botOwner !== account)
    return {
      status: 'refused',
      reason: `This bot’s computer belongs to its owner, so it can’t use it for you.`,
    };
  if (!cloud.manager.enabled)
    return {
      status: 'waiting_resource',
      reason:
        'Cloud execution is disabled server-side. Credentials and an explicit budget are required; there is no in-app enablement or cloud-grant control yet. Do not claim a bot permission alone can enable it.',
    };
  if (!owner && !principals.every((id) => cloud.admits(id)))
    throw new Error(
      'Cloud computers are not authorized for this bot. No bot tool can grant this access; the current release has no in-app cloud-grant editor.',
    );
  const requestKey = `${chatId}:${requestId}`;
  let created = false;
  let binding = cloud.db
    .prepare('SELECT * FROM cloud_bindings WHERE requestKey=?')
    .get(requestKey) as BindingRow | undefined;
  profile = profileForNeeds(
    needs,
    profile ?? (binding ? cloud.manager.data.jobs[binding.id]?.profile : null) ?? defaultProfile,
  );
  if (controlledOnly && profile === 'public') throw new Error(PUBLIC_COMPUTER_REFUSED);
  if (!binding) {
    created = true;
    const id = randomUUID();
    const rootId = cloud.store.run(chatId)?.rootRunId || id;
    cloud.db
      .prepare(
        'INSERT INTO cloud_bindings(id,requestKey,chatId,botId,rootId,lease,created,owner) VALUES (?,?,?,?,?,NULL,?,?)',
      )
      .run(id, requestKey, chatId, chat.botId, rootId, Date.now(), owner ? 1 : 0);
    cloud.db
      .prepare('INSERT OR IGNORE INTO cloud_binding_requesters VALUES (?,?)')
      .run(id, account);
    binding = cloud.binding(id, chatId);
  }
  if (!controllerMatches(binding, owner))
    throw new Error(
      'This computer job belongs to a different controller. Pause it before switching between bot and human control.',
    );
  const slice = cloud.store.run(chatId);
  const dropOrphan = () => {
    if (!created || cloud.manager.data.jobs[binding.id]) return;
    cloud.db.prepare('DELETE FROM cloud_binding_requesters WHERE id=?').run(binding.id);
    cloud.db.prepare('DELETE FROM cloud_bindings WHERE id=?').run(binding.id);
  };
  let lease: Awaited<ReturnType<Cloud['manager']['acquire']>>;
  try {
    cloud.bindWork?.(binding.id, created);
    cloud.assertWork?.(binding.id);
    lease = await cloud.manager.acquire(binding.id, {
      rootId: binding.rootId,
      botId: binding.botId,
      profile,
      recover: true,
      ...(owner ? { person: true } : {}),
      ...(slice && !cloud.isTask(chatId, slice.rootRunId) ? { deadline: slice.deadline } : {}),
    });
  } catch (error) {
    dropOrphan();
    throw error;
  }
  dropOrphan();
  if (lease.status === 'leased') {
    cloud.db
      .prepare('UPDATE cloud_bindings SET lease=? WHERE id=?')
      .run(JSON.stringify(lease), binding.id);
    cloud.onStateChange?.(chatId, binding.botId);
  }
  cloud.assertWork?.(binding.id);
  const { detail, largest, ...rest } = lease;
  const result = {
    ...rest,
    ...(lease.reason ? { reason: plainReason(lease.reason, { detail, largest }) } : {}),
    jobId: binding.id,
  };
  if (lease.reason !== 'released' || owner) return result;
  return {
    ...result,
    notice:
      'This computer job ended. If the task still needs a computer, call cloud_acquire with a new requestKey.',
  };
}

export async function renewTask(cloud: Cloud, chatId: string, rootRunId: string): Promise<void> {
  for (const binding of cloud.db
    .prepare('SELECT id FROM cloud_bindings WHERE chatId=? AND rootId=? AND lease IS NOT NULL')
    .all(chatId, rootRunId) as Pick<BindingRow, 'id'>[]) {
    const lease = await cloud.manager.renew(binding.id);
    if (lease?.status === 'leased')
      cloud.db
        .prepare('UPDATE cloud_bindings SET lease=? WHERE id=?')
        .run(JSON.stringify(lease), binding.id);
  }
}

export function binding(cloud: Cloud, id: string, chatId: string): BindingRow {
  const binding = cloud.db
    .prepare('SELECT * FROM cloud_bindings WHERE id=? AND chatId=?')
    .get(id, chatId) as BindingRow | undefined;
  if (!binding) throw new Error('Computer job is not in this conversation.');
  return binding;
}

export function lease(cloud: Cloud, id: string, chatId: string): LeaseGrant {
  const binding = cloud.binding(id, chatId);
  if (!binding.lease)
    throw new Error('Computer has not been leased yet. Retry the same acquire request.');
  return JSON.parse(binding.lease) as LeaseGrant;
}

export function authorize(cloud: Cloud, jobId: string, chatId: string, owner: boolean): void {
  if (!owner) cloud.assertWork?.(jobId);
  const binding = cloud.binding(jobId, chatId);
  const chat = cloud.store.chat(chatId);
  if (!controllerMatches(binding, owner))
    throw new Error(
      'Bot and human input cannot share a computer lease. Pause it before changing controller.',
    );
  if (!owner && ![...chat.lineage, chat.botId].every((id) => cloud.admits(id)))
    throw new Error('Cloud grant is not authorized for this bot.');
}
