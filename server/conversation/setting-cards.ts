import { randomUUID } from 'node:crypto';
import { required } from '../access/index.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { Store } from '../store/index.ts';

export type SettingCardStatus = keyof typeof SETTING_CARD_TRANSITIONS;
export type SettingCardRow = {
  id: string;
  chatId: string;
  requestId: string;
  payload: string;
  timezoneAtRequest: string | null;
  status: string;
  timezone: string | null;
  proposalId: string | null;
  created: number;
  scheduleId: string | null;
};
type DailySchedule = { prompt: string; time: string };
export type SettingChange = {
  setting: string;
  input: Record<string, unknown>;
  title: string;
  reason: string;
};
type SettingCardPayload = {
  schedule: DailySchedule | null;
  suggestedTimezone: string | null;
  reminderRequestId?: string;
  change?: SettingChange;
};
export type SettingCardView = Omit<SettingCardPayload, 'change'> & {
  id: string;
  chatId: string;
  setting: 'timezone' | 'change';
  change: SettingChange | null;
  status: string;
  timezoneAtRequest: string | null;
  currentTimezone: string | null;
  timezone: string | null;
  proposalId: string | null;
  scheduleId: string | null;
};
export type SettingCardRequest = {
  chatId: string;
  requestId: string;
  schedule?: { prompt?: unknown; time?: unknown } | null;
  timezone?: unknown;
  reminderRequestId?: string | null;
};
type SettingCardEvent =
  | { type: 'answer'; timezone: string }
  | { type: 'applied' }
  | { type: 'cancel' };
type SettingCardDecision =
  | { disposition: 'applied'; status: SettingCardStatus }
  | { disposition: 'replayed' }
  | { disposition: 'refused'; reason: 'already_saved' | 'closed' };
type SettingAutomation = {
  propose(input: {
    chatId: string;
    prompt: string;
    spec: { type: 'daily'; time: string };
  }): { id?: string } | null | undefined;
};
type SettingReminders =
  | {
      current(chatId: string): { runId: string; status: string } | null | undefined;
      complete(
        reminderRequestId: string,
        options: { inTransaction: true },
      ): { schedule?: { id?: string } | null } | null | undefined;
      cancel(reminderRequestId: string): unknown;
    }
  | null
  | undefined;

export const SETTING_CARD_TRANSITIONS = Object.freeze({
  pending: Object.freeze({ answer: 'answered', cancel: 'cancelled', stop: 'cancelled' }),
  answered: Object.freeze({}),
  cancelled: Object.freeze({}),
});
export function settingCardNext(status: string, event: string): SettingCardStatus | null {
  const row: Readonly<Record<string, SettingCardStatus>> | null = Object.hasOwn(
    SETTING_CARD_TRANSITIONS,
    status,
  )
    ? SETTING_CARD_TRANSITIONS[status as SettingCardStatus]
    : null;
  return row && Object.hasOwn(row, event) ? row[event]! : null;
}
function decideSettingCard(
  row: Pick<SettingCardRow, 'status' | 'timezone'>,
  event: SettingCardEvent,
): SettingCardDecision {
  const status = settingCardNext(row.status, event.type === 'applied' ? 'answer' : event.type);
  if (status !== null) return { disposition: 'applied', status };
  if (event.type === 'answer' && row.status === 'answered' && row.timezone === event.timezone)
    return { disposition: 'replayed' };
  if (event.type === 'applied' && row.status === 'answered') return { disposition: 'replayed' };
  if (event.type === 'cancel' && row.status === 'cancelled') return { disposition: 'replayed' };
  return {
    disposition: 'refused',
    reason: event.type === 'cancel' && row.status === 'answered' ? 'already_saved' : 'closed',
  };
}

export class SettingCards {
  declare store: Pick<Store, 'db' | 'chat' | 'settings' | 'setTimezone' | 'log'>;
  declare automation: SettingAutomation;
  declare db: DatabaseSync;
  declare reminders: SettingReminders;
  constructor(
    store: Pick<Store, 'db' | 'chat' | 'settings' | 'setTimezone' | 'log'>,
    automation: SettingAutomation,
    { reminders }: { reminders?: SettingReminders } = {},
  ) {
    this.store = store;
    this.automation = automation;
    this.db = store.db;
    this.reminders = reminders;
    this.db.exec(`CREATE TABLE IF NOT EXISTS setting_cards (
      id TEXT PRIMARY KEY, chatId TEXT NOT NULL, requestId TEXT NOT NULL, payload TEXT NOT NULL,
      timezoneAtRequest TEXT, status TEXT NOT NULL DEFAULT 'pending', timezone TEXT, proposalId TEXT,
      created INTEGER NOT NULL, UNIQUE(chatId,requestId)
    ); CREATE TABLE IF NOT EXISTS setting_card_aliases (
      chatId TEXT NOT NULL, requestId TEXT NOT NULL, cardId TEXT NOT NULL, PRIMARY KEY(chatId,requestId)
    )`);
    if (
      !(this.db.prepare('PRAGMA table_info(setting_cards)').all() as Array<{ name: string }>).some(
        (column) => column.name === 'scheduleId',
      )
    )
      this.db.exec('ALTER TABLE setting_cards ADD COLUMN scheduleId TEXT');
  }
  view(row: SettingCardRow): SettingCardView {
    const { change, ...payload } = JSON.parse(row.payload) as SettingCardPayload;
    return {
      id: row.id,
      chatId: row.chatId,
      setting: change ? 'change' : 'timezone',
      change: change ?? null,
      status: row.status,
      ...payload,
      timezoneAtRequest: row.timezoneAtRequest,
      currentTimezone: this.store.settings().timezone,
      timezone: row.timezone,
      proposalId: row.proposalId,
      scheduleId: row.scheduleId,
    };
  }
  list(chatId: string | null | undefined): SettingCardView[] {
    if (!chatId) return [];
    this.store.chat(chatId);
    return (
      this.db
        .prepare(
          "SELECT * FROM setting_cards WHERE chatId=? ORDER BY (status='pending') DESC,created DESC,rowid DESC LIMIT 50",
        )
        .all(chatId) as SettingCardRow[]
    ).map((row) => this.view(row));
  }
  request({
    chatId,
    requestId,
    schedule,
    timezone,
    reminderRequestId,
  }: SettingCardRequest): SettingCardView {
    this.store.chat(chatId);
    required(requestId, 'Setting request ID', 200);
    let reminder: DailySchedule | null = null;
    if (schedule != null) {
      const prompt = required(schedule.prompt, 'Scheduled prompt', 16000);
      if (typeof schedule.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(schedule.time))
        throw new Error('Choose a daily HH:MM time.');
      reminder = { prompt, time: schedule.time };
    }
    if (reminderRequestId) {
      const intent = this.reminders?.current(chatId);
      if (!intent || intent.runId !== reminderRequestId || intent.status !== 'pending')
        throw new Error('No pending owner reminder request.');
    }
    const payload = JSON.stringify({
      schedule: reminder,
      suggestedTimezone: timezone == null ? null : required(timezone, 'Proposed timezone', 100),
      ...(reminderRequestId ? { reminderRequestId } : {}),
    });
    return this.open(
      chatId,
      requestId,
      payload,
      'A workspace timezone answer is needed in this conversation.',
    );
  }
  requestChange({
    chatId,
    requestId,
    change,
  }: {
    chatId: string;
    requestId: string;
    change: SettingChange;
  }): SettingCardView {
    this.store.chat(chatId);
    required(requestId, 'Setting request ID', 200);
    const payload = JSON.stringify({
      schedule: null,
      suggestedTimezone: null,
      change: {
        setting: required(change.setting, 'Setting', 100),
        input: change.input,
        title: required(change.title, 'Setting title', 300),
        reason: required(change.reason, 'Reason', 300),
      },
    });
    return this.open(chatId, requestId, payload, `A setting change needs you: ${change.title}.`);
  }
  open(chatId: string, requestId: string, payload: string, notice: string): SettingCardView {
    const existing = this.db
      .prepare(
        'SELECT * FROM setting_cards WHERE chatId=? AND (requestId=? OR id=(SELECT cardId FROM setting_card_aliases WHERE chatId=? AND requestId=?))',
      )
      .get(chatId, requestId, chatId, requestId) as SettingCardRow | undefined;
    if (existing) {
      if (existing.payload !== payload) throw new Error('A replayed setting request has changed.');
      return this.view(existing);
    }
    const current = this.store.settings().timezone;
    const duplicate = this.db
      .prepare(
        "SELECT * FROM setting_cards WHERE chatId=? AND payload=? AND timezoneAtRequest IS ? AND status='pending'",
      )
      .get(chatId, payload, current) as SettingCardRow | undefined;
    if (duplicate) {
      this.db
        .prepare('INSERT INTO setting_card_aliases VALUES (?,?,?)')
        .run(chatId, requestId, duplicate.id);
      return this.view(duplicate);
    }
    if (
      (
        this.db
          .prepare("SELECT COUNT(*) AS n FROM setting_cards WHERE chatId=? AND status='pending'")
          .get(chatId) as { n: number }
      ).n >= 5
    )
      throw new Error('Answer or cancel the pending setting cards first.');
    const id = randomUUID();
    this.db
      .prepare(
        'INSERT INTO setting_cards(id,chatId,requestId,payload,timezoneAtRequest,created) VALUES (?,?,?,?,?,?)',
      )
      .run(id, chatId, requestId, payload, current, Date.now());
    this.store.log(chatId, 'question', notice);
    return this.view(
      this.db.prepare('SELECT * FROM setting_cards WHERE id=?').get(id) as SettingCardRow,
    );
  }
  answer({
    id,
    chatId,
    timezone,
  }: {
    id: string;
    chatId: string;
    timezone: unknown;
  }): SettingCardView {
    this.store.chat(chatId);
    const value = required(timezone, 'Workspace timezone', 100);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db
        .prepare('SELECT * FROM setting_cards WHERE id=? AND chatId=?')
        .get(id, chatId) as SettingCardRow | undefined;
      if (!row || (JSON.parse(row.payload) as SettingCardPayload).change)
        throw new Error('Setting card not found in this conversation.');
      const decision = decideSettingCard(row, { type: 'answer', timezone: value });
      if (decision.disposition === 'replayed') {
        this.db.exec('COMMIT');
        return this.view(row);
      }
      if (decision.disposition === 'refused')
        throw new Error('This setting card has already been answered or cancelled.');
      const current = this.store.settings().timezone;
      if (current !== row.timezoneAtRequest && value !== current)
        throw new Error(
          'Workspace timezone changed after this card was prepared. Use the currently saved zone or request a fresh change.',
        );
      if (current !== value) this.store.setTimezone(value);
      const { schedule, reminderRequestId } = JSON.parse(row.payload) as SettingCardPayload;
      const direct = reminderRequestId
        ? this.reminders?.complete(reminderRequestId, { inTransaction: true })
        : null;
      if (reminderRequestId && !direct) throw new Error('Reminder continuation is unavailable.');
      const proposal =
        schedule && !reminderRequestId
          ? this.automation.propose({
              chatId,
              prompt: schedule.prompt,
              spec: { type: 'daily', time: schedule.time },
            })
          : null;
      this.db
        .prepare(
          "UPDATE setting_cards SET status=?,timezone=?,proposalId=?,scheduleId=? WHERE id=? AND status='pending'",
        )
        .run(decision.status, value, proposal?.id || null, direct?.schedule?.id || null, id);
      this.db.exec('COMMIT');
      return this.view(
        this.db.prepare('SELECT * FROM setting_cards WHERE id=?').get(id) as SettingCardRow,
      );
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  applied({ id, chatId }: { id: string; chatId: string }): SettingCardView {
    this.store.chat(chatId);
    const row = this.db
      .prepare('SELECT * FROM setting_cards WHERE id=? AND chatId=?')
      .get(id, chatId) as SettingCardRow | undefined;
    if (!row || !(JSON.parse(row.payload) as SettingCardPayload).change)
      throw new Error('Setting change card not found in this conversation.');
    const decision = decideSettingCard(row, { type: 'applied' });
    if (decision.disposition === 'refused')
      throw new Error('This setting card has already been answered or cancelled.');
    if (decision.disposition === 'applied')
      this.db
        .prepare("UPDATE setting_cards SET status=? WHERE id=? AND status='pending'")
        .run(decision.status, id);
    return this.view(
      this.db.prepare('SELECT * FROM setting_cards WHERE id=?').get(id) as SettingCardRow,
    );
  }
  cancel({ id, chatId }: { id: string; chatId: string }) {
    this.store.chat(chatId);
    const row = this.db
      .prepare('SELECT * FROM setting_cards WHERE id=? AND chatId=?')
      .get(id, chatId) as SettingCardRow | undefined;
    if (!row) throw new Error('Setting card not found in this conversation.');
    const decision = decideSettingCard(row, { type: 'cancel' });
    if (decision.disposition === 'refused')
      throw new Error('This setting was already saved. A cancellation cannot undo it.');
    const { reminderRequestId } = JSON.parse(row.payload) as SettingCardPayload;
    if (reminderRequestId) this.reminders?.cancel(reminderRequestId);
    if (decision.disposition === 'applied')
      this.db
        .prepare("UPDATE setting_cards SET status=? WHERE id=? AND status='pending'")
        .run(decision.status, id);
    return { cancelled: true };
  }
  cancelChat(chatId: string) {
    this.db
      .prepare("UPDATE setting_cards SET status=? WHERE chatId=? AND status='pending'")
      .run(settingCardNext('pending', 'stop'), chatId);
  }
}
