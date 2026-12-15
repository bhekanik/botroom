import type { DatabaseSync } from 'node:sqlite';
import type { Store } from '../../store/index.ts';
import type { Automation } from '../schedules/automation.ts';
import type { Clock } from '../units.ts';
import type { ArrivalAccess } from './arrival-access.ts';
import type { ArrivalSource, ArrivalWatchSpec } from './arrival-source.ts';
import { ARRIVAL_INTERVAL } from './arrival-source.ts';

type OfferDeps = {
  db: DatabaseSync;
  now: Clock;
  automation: () => Pick<Automation, 'propose' | 'list' | 'proposals' | 'requester'>;
  access: Pick<ArrivalAccess, 'check' | 'label'>;
  store: Pick<Store, 'chat'>;
};

export const INBOX_OFFER_NOTICE =
  'The person now sees a card offering to watch their whole inbox, which makes “check my mail” unnecessary. Mention it in one short line in your own voice. Do not offer it again; it is offered once.';

export function createInboxOffer({ db, now, automation: schedules, access, store }: OfferDeps) {
  db.exec(`CREATE TABLE IF NOT EXISTS watch_offers(
    account TEXT NOT NULL, mailAccountId TEXT NOT NULL, created INTEGER NOT NULL,
    PRIMARY KEY(account, mailAccountId)
  )`);
  const offered = db.prepare('SELECT 1 FROM watch_offers WHERE account=? AND mailAccountId=?');
  const record = db.prepare('INSERT OR IGNORE INTO watch_offers VALUES (?,?,?)');
  const watches = (specs: { spec: { type: string; source?: ArrivalSource } }[], mailbox: string) =>
    specs.some(
      ({ spec }) =>
        spec.type === 'arrival_watch' &&
        spec.source?.tool === 'mail_search' &&
        spec.source.args.accountId === mailbox,
    );

  return function offer(
    account: string,
    chatId: string,
    mailboxes: readonly string[],
  ): string | null {
    const chat = store.chat(chatId);
    const automation = schedules();
    for (const mailbox of mailboxes) {
      if (offered.get(account, mailbox)) continue;
      if (
        watches(
          automation.list().filter((schedule) => automation.requester(schedule.id) === account),
          mailbox,
        ) ||
        watches(automation.proposals(), mailbox)
      ) {
        record.run(account, mailbox, now());
        continue;
      }
      const source: ArrivalSource = { tool: 'mail_search', args: { accountId: mailbox } };
      try {
        const spec: ArrivalWatchSpec = {
          type: 'arrival_watch',
          source,
          label: access.label(chat.id, chat.botId, account, source),
          everyMinutes: ARRIVAL_INTERVAL.default,
        };
        access.check(chat.id, spec, account);
        automation.propose({
          chatId: chat.id,
          prompt: 'Watch the whole inbox for new mail.',
          spec,
        });
      } catch {
        continue;
      }
      record.run(account, mailbox, now());
      return INBOX_OFFER_NOTICE;
    }
    return null;
  };
}

export type InboxOffer = ReturnType<typeof createInboxOffer>;
