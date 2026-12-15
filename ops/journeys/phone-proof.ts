import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const PHONE_PROOF_ENV = 'BOTROOM_JOURNEYS_PHONE_PROOF';

export type ReportedTest = {
  outcome(): string;
  results: readonly { status: string }[];
  parent: { project(): { name: string } | undefined };
};

const passedOnPhone = (test: ReportedTest) =>
  Boolean(test.parent.project()?.name.startsWith('phone-')) &&
  ['expected', 'flaky'].includes(test.outcome()) &&
  test.results.some((result) => result.status === 'passed');

export default class PhoneProof {
  suite: { allTests(): readonly ReportedTest[] } | null = null;

  printsToStdio() {
    return false;
  }

  onBegin(_config: unknown, suite: { allTests(): readonly ReportedTest[] }) {
    this.suite = suite;
  }

  onEnd() {
    const dir = process.env[PHONE_PROOF_ENV];
    if (!dir || !this.suite) return;
    const passed = this.suite.allTests().filter(passedOnPhone).length;
    writeFileSync(join(dir, `${randomUUID()}.json`), JSON.stringify({ passed }));
  }
}

export function readPhonePassed(dir: string): number {
  return readdirSync(dir).reduce((sum, name) => {
    const { passed } = JSON.parse(readFileSync(join(dir, name), 'utf8')) as { passed: number };
    return sum + passed;
  }, 0);
}
