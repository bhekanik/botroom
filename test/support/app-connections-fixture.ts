import { randomUUID } from 'node:crypto';
import { brokerFailure } from '../../server/connectors/managed/composio.ts';
import { GoogleGrant } from '../../server/connectors/managed/google-account.ts';
import type { AppBroker, RemoteState } from '../../server/connectors/managed/composio.ts';

type Account = {
  googleScopes: string;
  toolkit: string;
  userId: string;
  state: RemoteState;
  identity: string | null;
};
type Args = Record<string, unknown>;
export type BrokerCall =
  | ['link', string, string]
  | ['status', string]
  | ['execute', string, string, Args]
  | ['send', string, string, Args]
  | ['usage', number, number]
  | ['remove', string];

export class FixtureComposio implements AppBroker {
  accounts = new Map<string, Account>();
  calls: BrokerCall[] = [];
  identities: Record<string, string[]> = {
    gmail: ['first@example.test', 'second@example.test'],
    googlesuper: ['first@example.test', 'second@example.test'],
    googlecalendar: ['first@example.test'],
    googledrive: ['first@example.test'],
    github: ['octo-fixture'],
  };
  autoComplete = true;
  googleScopes =
    'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send';
  failExecute = new Set<string>();
  failRemoval = false;
  beforeExecute: ((remote: string, slug: string) => unknown) | null = null;
  next(toolkit: string) {
    const list = this.identities[toolkit] ?? [];
    const used = [...this.accounts.values()].filter(
      (account) => account.toolkit === toolkit,
    ).length;
    return list[used % Math.max(1, list.length)] ?? null;
  }
  async link(toolkit: string, userId: string) {
    const remote = `ca_${randomUUID()}`;
    this.calls.push(['link', toolkit, userId]);
    this.accounts.set(remote, {
      toolkit,
      userId,
      state: 'pending',
      identity: this.next(toolkit),
      googleScopes: this.googleScopes,
    });
    return {
      url: `https://connect.example.test/link/${remote}`,
      remote,
      expiresAt: Date.now() + 600_000,
    };
  }
  async status(remote: string, toolkit: string) {
    this.calls.push(['status', remote]);
    const account = this.accounts.get(remote);
    if (!account || account.toolkit !== toolkit) throw brokerFailure('not_found');
    if (account.state === 'pending' && this.autoComplete) account.state = 'ready';
    return account.state;
  }
  async googleGrant(remote: string, userId: string) {
    const account = this.accounts.get(remote);
    if (
      !account ||
      account.toolkit !== 'googlesuper' ||
      account.userId !== userId ||
      account.state !== 'ready'
    )
      throw brokerFailure('tool_failed');
    return GoogleGrant.parse({
      email: account.identity,
      email_verified: 'true',
      scope: account.googleScopes,
    });
  }
  async execute(slug: string, remote: string, userId: string, args: Args) {
    this.calls.push(['execute', slug, remote, args]);
    const account = this.accounts.get(remote);
    if (!account || account.userId !== userId || account.state !== 'ready')
      throw brokerFailure('tool_failed');
    await this.beforeExecute?.(remote, slug);
    if (this.failExecute.has(remote)) throw brokerFailure('tool_failed');
    if (slug === 'GITHUB_GET_THE_AUTHENTICATED_USER') return { login: account.identity };
    if (/PROFILE|CURRENT_USER|GET_ABOUT/.test(slug))
      return { response_data: { emailAddress: account.identity } };
    if (/_FETCH_EMAILS$/.test(slug))
      return {
        messages: [
          {
            messageId: 'abc123',
            threadId: 'def123',
            subject: 'Artificial appointment',
            sender: 'Fictional sender <sender@example.test>',
            messageTimestamp: '2030-01-01',
          },
        ],
        resultSizeEstimate: 1,
      };
    if (/_FETCH_MESSAGE_BY_MESSAGE_ID$/.test(slug))
      return { messageId: args.message_id, messageText: `Artificial body for ${account.identity}` };
    return { slug, account: account.identity, items: [{ title: 'Artificial item' }] };
  }
  sendOutcome: 'ok' | 'refused' | 'lost' = 'ok';
  async send(slug: string, remote: string, userId: string, args: Args) {
    this.calls.push(['send', slug, remote, args]);
    const account = this.accounts.get(remote);
    if (!account || account.userId !== userId || account.state !== 'ready')
      throw brokerFailure('tool_failed');
    if (this.sendOutcome === 'refused') throw brokerFailure('tool_failed');
    if (this.sendOutcome === 'lost') throw brokerFailure('outcome_unknown');
    return { slug, account: account.identity, id: `sent-${this.sent().length}` };
  }
  reportedUsage = 0;
  async usage(from: number, to: number) {
    this.calls.push(['usage', from, to]);
    return this.reportedUsage;
  }
  sent(slug?: string) {
    return this.calls.filter((call) => call[0] === 'send' && (!slug || call[1] === slug));
  }
  async remove(remote: string) {
    this.calls.push(['remove', remote]);
    if (this.failRemoval) throw brokerFailure();
    this.accounts.delete(remote);
  }
  expire(identity: string) {
    for (const account of this.accounts.values())
      if (account.identity === identity) account.state = 'needs_reconnect';
  }
  executed(slug?: string) {
    return this.calls.filter((call) => call[0] === 'execute' && (!slug || call[1] === slug));
  }
}
