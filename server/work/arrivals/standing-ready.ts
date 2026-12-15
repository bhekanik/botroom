import type { AppConnections, Mail } from '../../connectors/index.ts';
import type { ArrivalSource } from './arrival-source.ts';
import type { ReaderScope } from './arrival-readers.ts';

type ReadyDeps = {
  mail: Pick<Mail, 'inboxBinding'>;
  appConnections: Pick<AppConnections, 'accounts'>;
};

const MODIFY = 'GMAIL_ADD_LABEL_TO_EMAIL';
const CREATE_EVENT = 'GOOGLECALENDAR_CREATE_EVENT';

export function createStandingReady({ mail, appConnections }: ReadyDeps) {
  return (
    account: string,
    source: ArrivalSource,
    standing: readonly string[],
    scope: ReaderScope,
  ) => {
    const context = { ...scope, botIds: [scope.botId], active: () => true };
    if (standing.some((name) => name.startsWith('mail_'))) {
      const { connectionId } = mail.inboxBinding(account, String(source.args.accountId), {
        ...context,
        taskId: 'standing-ready',
      });
      const allowed = appConnections
        .accounts(account, 'gmail', context, MODIFY)
        .some((row) => row.connectionId === connectionId && row.state === 'ready');
      if (!allowed)
        throw new Error(
          'This Gmail sign-in does not allow organising mail. Reconnect Gmail in Settings, choose Gmail again, then ask again. Nothing was set up.',
        );
    }
    if (
      standing.includes('calendar_hold') &&
      !appConnections
        .accounts(account, 'googlecalendar', context, CREATE_EVENT)
        .some((row) => row.state === 'ready')
    )
      throw new Error(
        'Adding holds needs Google Calendar connected with permission to create events. Connect it in Settings, then ask again. Nothing was set up.',
      );
  };
}

export type StandingReady = ReturnType<typeof createStandingReady>;
