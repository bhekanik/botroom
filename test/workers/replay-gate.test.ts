import { test } from 'node:test';
import assert from 'node:assert/strict';
import { caseById } from '../../evals/replay/cases.ts';
import { blocks, describe, loadCassette, replayAll } from '../../evals/replay/gate.ts';
import type { Cassette } from '../../evals/replay/cassette.ts';

const recorded = loadCassette('TC-04')!;
const ordinary = caseById('TC-04')!;
const failing = {
  ...ordinary,
  id: 'TC-04',
  check: () => {
    throw new Error('the answer no longer names the ingredients');
  },
};
const staleCassette: Cassette = {
  ...recorded,
  calls: recorded.calls.map((call, index) =>
    index === 0 ? { ...call, digest: 'sha256:changed' } : call,
  ),
};
const only = (cassette: Cassette | null) => ({ cassette: () => cassette, quarantine: {} });

test(
  'a recorded case that still ends as recorded passes the gate',
  { timeout: 30_000 },
  async () => {
    const report = await replayAll({ cases: [ordinary], ...only(recorded) });
    assert.deepEqual(
      report.cases.map(({ id, verdict }) => [id, verdict]),
      [['TC-04', 'passed']],
    );
    assert.deepEqual(report.blocking, []);
  },
);

test(
  'a cassette that no longer matches the request is named as needing a re-record and blocks',
  { timeout: 30_000 },
  async () => {
    for (const definition of [
      ordinary,
      {
        ...ordinary,
        journey: async () => {
          throw new Error('The goal card never appeared after the stale model call.');
        },
      },
    ]) {
      const report = await replayAll({ cases: [definition], ...only(staleCassette) });
      const [result] = report.cases;
      assert.equal(result!.verdict, 'needs-re-record');
      assert.match(result!.reason!, /differs from the recording.*npm run evals:record -- TC-04/);
      assert.ok(blocks(result!));
    }
  },
);

test(
  'a regression is replayed and named, and only quarantine stops it blocking',
  { timeout: 30_000 },
  async () => {
    for (const quarantined of [false, true]) {
      const report = await replayAll({
        cases: [failing],
        cassette: () => recorded,
        quarantine: quarantined
          ? { 'TC-04': { reason: 'flaky on the tool order', since: '2026-11-25' } }
          : {},
      });
      assert.equal(report.cases[0]!.verdict, 'regressed');
      assert.match(report.cases[0]!.reason!, /now ends differently: the answer no longer names/);
      assert.equal(report.cases[0]!.quarantined, quarantined);
      assert.deepEqual(
        report.blocking.map((result) => result.id),
        quarantined ? [] : ['TC-04'],
      );
      if (quarantined)
        assert.match(describe(report.cases[0]!), /TC-04 regressed \(quarantined, not blocking\)/);
    }
  },
);
