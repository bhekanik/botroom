import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';

const completionBriefSchema = z.object({
  classification: z.enum(['simple', 'standard', 'multi_part']),
  successCriteria: z
    .array(
      z
        .string()
        .min(1)
        .max(280)
        .refine((value) => value.trim().length > 0),
    )
    .min(1)
    .max(8),
});

export type CompletionBrief = {
  classification: 'simple' | 'standard' | 'multi_part';
  successCriteria: readonly string[];
};

export class CompletionBriefs {
  private db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS run_completion_briefs (
      sourceRunId TEXT NOT NULL REFERENCES run_follow_through(sourceRunId) ON DELETE CASCADE,
      steeringVersion INTEGER NOT NULL, classification TEXT NOT NULL, successCriteriaJson TEXT NOT NULL,
      created INTEGER NOT NULL, PRIMARY KEY(sourceRunId,steeringVersion))`);
  }
  save(sourceRunId: string, steeringVersion: number, brief: CompletionBrief): void {
    if (!Number.isSafeInteger(steeringVersion) || steeringVersion < 0)
      throw new Error('A completion brief needs a validated classification, criteria and version.');
    completionBriefSchema.parse(brief);
    const criteria = JSON.stringify(brief.successCriteria);
    const prior = this.db
      .prepare(
        'SELECT classification,successCriteriaJson FROM run_completion_briefs WHERE sourceRunId=? AND steeringVersion=?',
      )
      .get(sourceRunId, steeringVersion);
    if (prior) {
      if (prior.classification !== brief.classification || prior.successCriteriaJson !== criteria)
        throw new Error('The prepared completion brief cannot change on replay.');
      return;
    }
    this.db
      .prepare(`INSERT INTO run_completion_briefs(sourceRunId,steeringVersion,classification,successCriteriaJson,created)
      VALUES (?,?,?,?,?)`)
      .run(sourceRunId, steeringVersion, brief.classification, criteria, Date.now());
  }
  get(sourceRunId: string, steeringVersion: number): CompletionBrief | null {
    const row = this.db
      .prepare(
        'SELECT classification,successCriteriaJson FROM run_completion_briefs WHERE sourceRunId=? AND steeringVersion=?',
      )
      .get(sourceRunId, steeringVersion);
    if (!row) return null;
    return completionBriefSchema.parse({
      classification: row.classification,
      successCriteria: JSON.parse(String(row.successCriteriaJson)),
    });
  }
  expected(rootRunId: string): boolean {
    return !!this.db
      .prepare(`SELECT 1 FROM run_completion_briefs b JOIN run_follow_through f ON f.sourceRunId=b.sourceRunId
      WHERE f.rootRunId=? AND b.classification IN ('standard','multi_part') LIMIT 1`)
      .get(rootRunId);
  }
}
