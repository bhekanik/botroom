import assert from 'node:assert/strict';
import test from 'node:test';
import { saveWorkbook } from '../../server/conversation/workbook.ts';
const scope = { account: 'owner', chatId: 'chat', taskId: 'tool-call', assertCurrent() {} };
const input = {
  name: 'Plan.xlsx',
  workbook: [
    { name: 'Plan', rows: [['=1+2', false, null, 3]] },
    { name: 'Next', rows: [['New']] },
  ],
};
test('private workbook hands a saved Excel artifact to the delivery tool', async () => {
  const saved = await saveWorkbook(
    {
      async save(file) {
        assert.equal(file.bytes?.subarray(0, 4).toString('hex'), '504b0304');
        assert.equal(file.name, 'Plan.xlsx');
        assert.equal(file.account, 'owner');
        assert.equal(file.entryId, 5);
        assert.equal(file.actionId, 'workbook-tool-call');
        return { id: 'artifact', name: String(file.name), replayed: false };
      },
    },
    input,
    scope,
    5,
    'owner',
  );
  assert.equal(saved.artifactId, 'artifact');
});
test('workbooks reject shared requests, conflicting sources, invalid sheets and large payloads before saving', async () => {
  const files = {
    async save(): Promise<never> {
      throw new Error('unexpected save');
    },
  };
  for (const owner of [null, 'someone'])
    await assert.rejects(saveWorkbook(files, input, scope, 1, owner), /private request/);
  await assert.rejects(
    saveWorkbook(files, { ...input, path: 'file' }, scope, 1, 'owner'),
    /another file/,
  );
  for (const name of ['plan ', 'Bad/Name', '  '])
    await assert.rejects(
      saveWorkbook(
        files,
        { ...input, workbook: [...input.workbook, { name, rows: [[1]] }] },
        scope,
        1,
        'owner',
      ),
      /sheet names/,
    );
  await assert.rejects(
    saveWorkbook(
      files,
      {
        ...input,
        workbook: [{ name: 'Data', rows: Array.from({ length: 20 }, () => ['a'.repeat(30000)]) }],
      },
      scope,
      1,
      'owner',
    ),
    /smaller files/,
  );
});
