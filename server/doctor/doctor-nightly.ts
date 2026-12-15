import { WORKSPACE_OWNER } from '../access/index.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { Store } from '../store/index.ts';
import { dayAt, nextOccurrence } from '../work/index.ts';
import type { Doctor } from './doctor.ts';

export const NIGHTLY_WINDOW_MS = 72 * 3600_000;
export const DEFAULT_TIME = '02:30';
export const CATCH_UP_MS = 6 * 3600_000;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export type NightlyState = 'on' | 'off' | 'needs_timezone';
export type NightlyStep = 'disarm' | 'arrange' | 'wait' | 'sweep';
type NightlySpec = { type: 'daily'; time: string; timezone: string };
type NightlyUpcoming = { key: string; spec: NightlySpec; due: number };
export type NightlyResult = { checked: number; found: number; retried: number; judged?: number };
export type DoctorNightlyOptions = {
  now?: () => number;
  tickMs?: number;
  changed?: () => void;
  connectorChecks?: { run(): unknown; retryFailures?(): Promise<void> } | null;
};

export function decideNightlyTick({
  state,
  key,
  upcoming,
  now,
}: {
  state: NightlyState;
  key: string;
  upcoming: Pick<NightlyUpcoming, 'key' | 'due'> | null;
  now: number;
}): NightlyStep {
  if (state !== 'on') return 'disarm';
  if (upcoming?.key !== key) return 'arrange';
  return now < upcoming.due ? 'wait' : 'sweep';
}

export class DoctorNightly {
  declare store: Store;
  declare db: DatabaseSync;
  declare doctor: Doctor;
  declare now: () => number;
  declare changed: () => void;
  declare connectorChecks: DoctorNightlyOptions['connectorChecks'];
  declare closed: boolean;
  declare ticking: boolean;
  declare upcoming: NightlyUpcoming | null;
  declare last: ({ at: number } & NightlyResult) | null;
  declare fresh: boolean;
  declare timer: NodeJS.Timeout;
  constructor(
    store: Store,
    doctor: Doctor,
    {
      now = doctor.now,
      tickMs = 30_000,
      changed = () => {},
      connectorChecks = null,
    }: DoctorNightlyOptions = {},
  ) {
    Object.assign(this, { store, db: store.db, doctor, now, changed, connectorChecks });
    this.closed = false;
    this.ticking = false;
    this.upcoming = null;
    this.last = null;
    this.fresh = true;
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS doctor_nightly (id INTEGER PRIMARY KEY CHECK(id=1), time TEXT NOT NULL)',
    );
    this.timer = setInterval(() => {
      void this.tick();
    }, tickMs);
    this.timer.unref();
  }

  time(): string {
    return (
      (
        this.db.prepare('SELECT time FROM doctor_nightly WHERE id=1').get() as
          | { time: string }
          | undefined
      )?.time ?? DEFAULT_TIME
    );
  }
  revision(): number {
    return (
      (
        this.db
          .prepare(
            "SELECT MAX(id) AS revision FROM preference_audit WHERE setting='doctor_nightly'",
          )
          .get() as { revision: number | null }
      ).revision || 0
    );
  }
  plan(): { time: string; timezone: string | null; state: NightlyState } {
    const timezone = this.store.settings().timezone;
    return {
      time: this.time(),
      timezone,
      state: !this.doctor.enabled() ? 'off' : timezone ? 'on' : 'needs_timezone',
    };
  }
  view() {
    const { time, timezone, state } = this.plan();
    return { time, timezone, status: state, revision: this.revision(), last: this.last };
  }

  setTime(
    account: string,
    time: unknown,
    { expectedRevision, actor = 'human' }: { expectedRevision?: number; actor?: string } = {},
  ) {
    if (account !== WORKSPACE_OWNER) throw new Error('Not found.');
    if (typeof time !== 'string' || !TIME.test(time)) throw new Error('Choose a time as HH:MM.');
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision! < 0)
      throw new Error('Expected revision must be an integer.');
    const saved = this.store.changePreference(
      'doctor_nightly',
      time,
      () => this.time(),
      (value) => {
        if (value === DEFAULT_TIME) this.db.prepare('DELETE FROM doctor_nightly WHERE id=1').run();
        else this.db.prepare('INSERT OR REPLACE INTO doctor_nightly VALUES (1,?)').run(value);
      },
      { expectedRevision, actor },
    );
    this.changed();
    return { ...this.view(), auditId: saved.auditId };
  }

  arrange(
    { time, timezone }: { time: string; timezone: string },
    catchUp: boolean,
  ): NightlyUpcoming {
    const spec: NightlySpec = { type: 'daily', time, timezone },
      now = this.now();
    let due = nextOccurrence(spec, now, '') as number;
    if (catchUp) {
      const missed = nextOccurrence(spec, now - CATCH_UP_MS, '') as number;
      if (missed <= now) due = missed;
    }
    return { key: `${time}|${timezone}`, spec, due };
  }

  async tick(): Promise<void> {
    if (this.closed || this.ticking) return;
    this.ticking = true;
    try {
      const plan = this.plan(),
        first = this.fresh;
      this.fresh = false;
      const planKey = `${plan.time}|${plan.timezone}`;
      let step = decideNightlyTick({
        state: plan.state,
        key: planKey,
        upcoming: this.upcoming,
        now: this.now(),
      });
      if (step === 'disarm') {
        this.upcoming = null;
        if (plan.state === 'needs_timezone') await this.connectorChecks?.retryFailures?.();
        return;
      }
      if (step === 'arrange') {
        this.upcoming = this.arrange(plan as { time: string; timezone: string }, first);
        step = decideNightlyTick({
          state: plan.state,
          key: planKey,
          upcoming: this.upcoming,
          now: this.now(),
        });
      }
      if (step !== 'sweep') {
        await this.connectorChecks?.retryFailures?.();
        return;
      }
      const { spec, key, due } = this.upcoming!;
      this.upcoming = {
        key,
        spec,
        due: nextOccurrence(spec, Math.max(this.now(), due), dayAt(spec, due)) as number,
      };
      await this.sweep(dayAt(spec, due));
    } catch (error) {
      this.store.log(
        null,
        'error',
        `Doctor nightly checkup: ${String((error as Error).message).slice(0, 300)}`,
      );
    } finally {
      this.ticking = false;
    }
  }

  async sweep(night: string | null = null): Promise<NightlyResult> {
    const scanned = await this.doctor.scan({ window: NIGHTLY_WINDOW_MS, by: 'nightly' });
    const judged = this.doctor.judge ? await this.doctor.judge.run({ night }) : { judged: 0 };
    const result: NightlyResult = judged.judged ? { ...scanned, judged: judged.judged } : scanned;
    this.last = { at: this.now(), ...result };
    if (result.found || result.retried || result.judged)
      this.doctor.event(null, WORKSPACE_OWNER, 'nightly', result);
    else this.changed();
    try {
      await this.connectorChecks?.run();
    } catch (error) {
      this.store.log(
        null,
        'error',
        `Connector checks: ${String((error as Error).message).slice(0, 300)}`,
      );
    }
    try {
      this.doctor.retention?.run();
    } catch (error) {
      this.store.log(
        null,
        'error',
        `Doctor retention: ${String((error as Error).message).slice(0, 300)}`,
      );
    }
    return result;
  }

  async close(): Promise<void> {
    this.closed = true;
    clearInterval(this.timer);
    while (this.ticking) await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
