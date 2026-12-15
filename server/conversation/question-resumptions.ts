import type { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import type { ConversationRequestRow } from './conversation-requests.ts';
import type { RunRow } from '../store/index.ts';
import { z } from 'zod';

export type AnsweredQuestion = {
  requestId: string;
  revision: number;
  questionRunId: string;
  rootRunId: string;
  chatId: string;
  answerRunId: string;
  answerRequestId: string;
  answerQuote: string;
  deliveryId: string | null;
};
export type QuestionDelivery = {
  id: string;
  requestId: string;
  chatId: string;
  rootRunId: string;
  afterRunId: string;
  status: string;
  deadline: number | null;
};
const answerSchema = z.object({
  requestId: z.string(),
  revision: z.number(),
  questionRunId: z.string(),
  rootRunId: z.string(),
  chatId: z.string(),
  answerRunId: z.string(),
  answerRequestId: z.string(),
  answerQuote: z.string(),
  deliveryId: z.string().nullable(),
});
const deliverySchema = z.object({
  id: z.string(),
  requestId: z.string(),
  chatId: z.string(),
  rootRunId: z.string(),
  afterRunId: z.string(),
  status: z.string(),
  deadline: z.number().nullable(),
});
export class QuestionResumptions {
  readonly db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS conversation_question_answers (
      requestId TEXT PRIMARY KEY REFERENCES conversation_requests(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL,questionRunId TEXT NOT NULL,rootRunId TEXT NOT NULL,chatId TEXT NOT NULL,
      answerRunId TEXT NOT NULL,answerRequestId TEXT NOT NULL,answerQuote TEXT NOT NULL,deliveryId TEXT);
      CREATE TABLE IF NOT EXISTS conversation_question_deliveries (
      id TEXT PRIMARY KEY,requestId TEXT NOT NULL,chatId TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      rootRunId TEXT NOT NULL REFERENCES run_follow_through(sourceRunId) ON DELETE CASCADE,
      afterRunId TEXT NOT NULL,status TEXT NOT NULL,deadline INTEGER)`);
  }
  resolved(row: ConversationRequestRow, answerRunId: string, quote: string | null): void {
    if (row.status !== 'answered') {
      this.db
        .prepare(`UPDATE conversation_question_deliveries AS d SET status='invalidated' WHERE status='pending'
        AND id IN (SELECT deliveryId FROM conversation_question_answers WHERE requestId=?)
        AND EXISTS (SELECT 1 FROM runs r WHERE r.chatId=d.chatId AND r.requestId=d.requestId)
        AND EXISTS (SELECT 1 FROM conversation_question_answers a WHERE a.deliveryId=d.id AND a.requestId<>?)`)
        .run(row.id, row.id);
      this.db
        .prepare(`UPDATE conversation_question_answers SET deliveryId=NULL WHERE requestId<>?
        AND deliveryId IN (SELECT d.id FROM conversation_question_deliveries d
        JOIN conversation_question_answers a ON a.deliveryId=d.id WHERE a.requestId=? AND d.status='pending')`)
        .run(row.id, row.id);
      this.db
        .prepare(`UPDATE conversation_question_deliveries SET status='cancelled' WHERE status='pending'
        AND id IN (SELECT deliveryId FROM conversation_question_answers WHERE requestId=?)`)
        .run(row.id);
      this.db.prepare('DELETE FROM conversation_question_answers WHERE requestId=?').run(row.id);
      return;
    }
    this.db
      .prepare('DELETE FROM conversation_question_answers WHERE requestId=? AND deliveryId IS NULL')
      .run(row.id);
    if (row.status !== 'answered' || !quote) return;
    const source = this.db
      .prepare('SELECT rootRunId FROM runs WHERE id=? AND chatId=?')
      .get(row.runId, row.chatId);
    const answer = this.db
      .prepare('SELECT requestId FROM runs WHERE id=? AND chatId=?')
      .get(answerRunId, row.chatId);
    if (!source || !answer) return;
    const rootRunId = z.string().parse(source.rootRunId);
    const answerRequestId = z.string().parse(answer.requestId);
    if (
      !this.db
        .prepare(
          'SELECT 1 FROM run_follow_through WHERE sourceRunId=? AND rootRunId=? AND chatId=? AND account=?',
        )
        .get(rootRunId, rootRunId, row.chatId, row.account)
    )
      return;
    this.db
      .prepare(`INSERT INTO conversation_question_answers(requestId,revision,questionRunId,rootRunId,chatId,answerRunId,answerRequestId,answerQuote,deliveryId)
      VALUES (?,?,?,?,?,?,?,?,NULL) ON CONFLICT(requestId) DO UPDATE SET revision=excluded.revision,answerRunId=excluded.answerRunId,
      answerRequestId=excluded.answerRequestId,answerQuote=excluded.answerQuote,deliveryId=NULL`)
      .run(
        row.id,
        row.revision,
        row.runId,
        rootRunId,
        row.chatId,
        answerRunId,
        answerRequestId,
        quote,
      );
  }
  pending(): AnsweredQuestion[] {
    return answerSchema.array().parse(
      this.db
        .prepare(`SELECT a.* FROM conversation_question_answers a JOIN conversation_requests q ON q.id=a.requestId
      WHERE q.status='answered' AND q.revision=a.revision AND q.answerRunId=a.answerRunId
      AND (a.deliveryId IS NULL OR EXISTS (SELECT 1 FROM conversation_question_deliveries d WHERE d.id=a.deliveryId AND d.status IN ('pending','invalidated')))
      ORDER BY q.created,q.rowid`)
        .all(),
    );
  }
  current(answers: readonly AnsweredQuestion[]): boolean {
    return answers.every(
      (answer) =>
        !!this.db
          .prepare(
            `SELECT 1 FROM conversation_requests WHERE id=? AND revision=? AND status='answered' AND answerRunId=?`,
          )
          .get(answer.requestId, answer.revision, answer.answerRunId),
    );
  }
  ownsAttempt(requestId: string): boolean {
    return !!this.db
      .prepare('SELECT 1 FROM conversation_question_deliveries WHERE requestId=?')
      .get(requestId);
  }
  delivery(answers: readonly AnsweredQuestion[], afterRunId: string): QuestionDelivery {
    const first = answers[0];
    if (!first) throw new Error('A question continuation needs its answered question.');
    const revisionKey = createHash('sha256')
      .update(JSON.stringify(answers.map((answer) => [answer.requestId, answer.revision]).sort()))
      .digest('hex')
      .slice(0, 16);
    const id =
      first.deliveryId ?? `slice-question-${first.rootRunId}-after-${afterRunId}-${revisionKey}`;
    this.db.exec('SAVEPOINT question_delivery');
    try {
      this.db
        .prepare(
          `INSERT OR IGNORE INTO conversation_question_deliveries(id,requestId,chatId,rootRunId,afterRunId,status) VALUES (?,?,?,?,?,'pending')`,
        )
        .run(id, id, first.chatId, first.rootRunId, afterRunId);
      for (const answer of answers)
        this.db
          .prepare(
            'UPDATE conversation_question_answers SET deliveryId=? WHERE requestId=? AND revision=?',
          )
          .run(id, answer.requestId, answer.revision);
      this.db.exec('RELEASE question_delivery');
    } catch (error) {
      this.db.exec('ROLLBACK TO question_delivery');
      this.db.exec('RELEASE question_delivery');
      throw error;
    }
    return this.getDelivery(id);
  }
  close(delivery: QuestionDelivery, status: string): void {
    this.db
      .prepare(
        "UPDATE conversation_question_deliveries SET status=? WHERE id=? AND status IN ('pending','invalidated')",
      )
      .run(status, delivery.id);
  }
  reconcileInvalidated(delivery: QuestionDelivery, accepted: boolean): void {
    this.db.exec('SAVEPOINT reconcile_invalidated_question');
    try {
      if (!accepted && this.getDelivery(delivery.id).status === 'invalidated') {
        const answers = this.pending().filter((answer) => answer.deliveryId === delivery.id);
        const run = z
          .object({ id: z.string(), deadline: z.number() })
          .parse(
            this.db
              .prepare('SELECT id,deadline FROM runs WHERE chatId=? AND requestId=?')
              .get(delivery.chatId, delivery.requestId),
          );
        if (answers.length) {
          const next = this.delivery(
            answers.map((answer) => ({ ...answer, deliveryId: null })),
            run.id,
          );
          this.db
            .prepare('UPDATE conversation_question_deliveries SET deadline=? WHERE id=?')
            .run(run.deadline, next.id);
        }
      }
      this.db
        .prepare(
          "UPDATE conversation_question_deliveries SET status=? WHERE id=? AND status='invalidated'",
        )
        .run(accepted ? 'delivered' : 'cancelled', delivery.id);
      this.db.exec('RELEASE reconcile_invalidated_question');
    } catch (error) {
      this.db.exec('ROLLBACK TO reconcile_invalidated_question');
      this.db.exec('RELEASE reconcile_invalidated_question');
      throw error;
    }
  }
  retarget(
    delivery: QuestionDelivery,
    run: Pick<RunRow, 'id' | 'deadline'>,
    generation: number,
  ): QuestionDelivery {
    this.db
      .prepare(
        "UPDATE conversation_question_deliveries SET requestId=?,afterRunId=?,deadline=? WHERE id=? AND status='pending'",
      )
      .run(`${delivery.id}-g${generation}`, run.id, run.deadline, delivery.id);
    return this.getDelivery(delivery.id);
  }
  getDelivery(id: string): QuestionDelivery {
    return deliverySchema.parse(
      this.db.prepare('SELECT * FROM conversation_question_deliveries WHERE id=?').get(id),
    );
  }
}
