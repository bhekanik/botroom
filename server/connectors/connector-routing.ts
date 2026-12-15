import { CONNECTOR_PROVIDERS, connectorProblem, providerFor } from './connector-registry.ts';
import { cliServes } from '../../workers/protocol/connector-registry.ts';

import { ApplicationFailure } from '../access/index.ts';
import type {
  ConnectorChat,
  ConnectorPrivacy,
  ConnectorRefusal,
  ConnectorWorker,
  RouteRequest,
  RouteResolution,
  SignInOutcome,
  StoredCheck,
} from './connector-types.ts';
import type { ConnectorProvider } from './connector-registry.ts';

import type { Privacy } from '../access/index.ts';
export function connectorRefusal(
  privacy: ConnectorPrivacy,
  { chat, botId, account }: { chat: ConnectorChat; botId: string; account: string },
): ConnectorRefusal | null {
  const principals = [...new Set([...(chat.lineage || []), botId])];
  if (principals.some((id) => privacy.botOwner(id) !== account)) {
    return {
      status: 'not_available',
      code: 'not_your_bot',
      message:
        'Your Google account is used only by your own bots. This bot belongs to someone else, so it can’t read or change your Google files or calendar.',
    };
  }
  const root = privacy.rootOf(chat.id);
  if (!root || privacy.isGroupChat(root)) {
    return {
      status: 'not_available',
      code: 'group_chat',
      message:
        'Your Google files and calendar aren’t read or changed in group chats, where others would see them. Ask your bot in a private chat.',
    };
  }
  const audience = privacy.chatAudience(chat.id);
  if (audience.size !== 1 || !audience.has(account)) {
    return {
      status: 'not_available',
      code: 'shared_chat',
      message:
        'This chat is shared, so your Google files and calendar aren’t read or changed here. Ask your bot in a private chat.',
    };
  }
  return null;
}

export function resolveConnectorRoute(
  workers: ConnectorWorker[],
  { operation, account, principals, email, preferred = [] }: RouteRequest,
): RouteResolution {
  const provider = CONNECTOR_PROVIDERS[providerFor(operation) as ConnectorProvider];
  const mine = workers.filter(
    (w) =>
      w.account === account &&
      !w.revoked &&
      principals.every((id) => w.botIds.includes('*') || w.botIds.includes(id)),
  );
  const withCli = provider.routes
    .filter((cli) => cliServes(cli, operation))
    .flatMap((cli) =>
      mine
        .filter((w) => w.inventory?.connectors?.[cli])
        .map((w) => ({ cli, worker: w, accounts: w.inventory!.connectors![cli]!.accounts || [] })),
    );
  if (!withCli.length)
    return { problem: connectorProblem('not_installed', { account: email || 'you@gmail.com' }) };
  const known = [...new Set(withCli.flatMap((c) => c.accounts))];
  let chosen = email;
  if (!chosen) {
    chosen =
      known.length > 1
        ? preferred.find((candidate) => candidate && known.includes(candidate))
        : known[0];
    if (!chosen && known.length > 1) return { choose: known };
  }
  const signedIn = withCli.filter((c) => chosen && c.accounts.includes(chosen));
  if (!signedIn.length)
    return {
      problem: connectorProblem('not_signed_in', {
        cli: withCli[0]!.cli,
        computer: withCli[0]!.worker.name,
        account: chosen || 'your Google account',
      }),
    };
  const listed = (c: (typeof withCli)[number]) =>
    c.worker.access !== 'off' || (c.worker.capabilities || []).includes(`tool:${c.cli}`);
  const usable = signedIn.find((c) => c.worker.online && listed(c));
  if (usable)
    return {
      route: {
        cli: usable.cli,
        workerId: usable.worker.id,
        computer: usable.worker.name,
        account: chosen!,
      },
    };
  const unlisted = signedIn.find((c) => !listed(c));
  if (unlisted)
    return {
      problem: connectorProblem('not_listed', {
        cli: unlisted.cli,
        computer: unlisted.worker.name,
        account: chosen!,
      }),
    };
  return {
    problem: {
      ...connectorProblem('offline', {
        cli: signedIn[0]!.cli,
        computer: signedIn[0]!.worker.name,
        account: chosen!,
      }),
      computer: signedIn[0]!.worker.name,
    },
  };
}

export { SIGN_IN_FAILURE_OUTCOMES } from './connector-sign-in-state.ts';
import { SIGN_IN_FAILURE_OUTCOMES } from './connector-sign-in-state.ts';
function signInCheckOutcome(
  check: StoredCheck | null | undefined,
  failedAt: number,
): SignInOutcome {
  if (!check) return 'unchecked';
  if (check.code === 'not_checked') return 'offline';
  if (check.code !== 'ok') return 'read_failed';
  return check.checked > failedAt ? 'read_ok' : 'read_before_failure';
}
export const clearsSignInFailure = (check: StoredCheck | null | undefined, failedAt: number) =>
  SIGN_IN_FAILURE_OUTCOMES[signInCheckOutcome(check, failedAt)] === 'clears';

export function createPrivateConnectionCheck({
  store,
  privacy,
  policy,
}: {
  store: { chat(chatId: string): ConnectorChat | null | undefined };
  privacy: ConnectorPrivacy & Pick<Privacy, 'ownsBot'>;
  policy: { decide(request: { action: string }, botIds: string[]): { decision: string } };
}) {
  const assertPrivateConnection = (
    account: string,
    context: { chatId: string; botIds: string[] },
  ) => {
    const chat = store.chat(context.chatId);
    if (
      !chat ||
      !context.botIds.length ||
      context.botIds.some((id) => !privacy.ownsBot(account, id)) ||
      connectorRefusal(privacy, { chat, botId: context.botIds.at(-1)!, account }) ||
      policy.decide({ action: 'inspect' }, context.botIds).decision !== 'allow'
    )
      throw new ApplicationFailure(
        'operation_denied',
        'Connected accounts are available only to your own bots in your private conversation.',
        'not_accepted',
        'private_mail_required',
      );
  };
  return { assertPrivateConnection };
}
