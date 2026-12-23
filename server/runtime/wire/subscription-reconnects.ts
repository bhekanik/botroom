import { ReconnectRequests } from '../../connectors/index.ts';
import type { SubscriptionAccounts } from '../../models/index.ts';
import type { Late } from './late.ts';
import type { Supplied } from './options.ts';
import { reconnectPlace } from './reconnect-place.ts';
import type { StoresStage } from './stores.ts';

type Before = Pick<Supplied, 'clock'> & Pick<StoresStage, 'store' | 'privacy'>;

export function wireSubscriptionReconnects(
  { clock, store, privacy }: Before,
  late: Late,
  subscriptions: () => Pick<SubscriptionAccounts, 'status' | 'accounts'>,
) {
  const requests = new ReconnectRequests({
    db: store.db,
    table: 'subscription_reconnect_requests',
    place: reconnectPlace(store.db, privacy),
    changed: () => late.live?.touch(),
    now: clock,
  });
  const follow = (account: string) => {
    if (late.closing) return;
    const { connected, expired } = subscriptions().status(account);
    if (connected) requests.settle(account, 'reconnected');
    else if (expired)
      requests.ask({ id: account, owner: account, title: 'Sign in again to ChatGPT' }, null);
    else requests.settle(account, 'withdrawn');
  };
  return {
    follow,
    open: () => requests.open(),
    reconcile: () => {
      for (const account of subscriptions().accounts()) follow(account);
    },
  };
}
