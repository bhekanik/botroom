import test from 'node:test';
import assert from 'node:assert/strict';
import { createGroupApplication } from '../../server/application/groups.ts';
import { fake } from '../support/fake.ts';

test('a personal token cannot read a group, even with the read scope', async () => {
  let reads = 0;
  const app = createGroupApplication(
    fake<Parameters<typeof createGroupApplication>[0]>({
      assertPrincipal: async () => {},
      transcript: async () => {
        reads++;
        return {};
      },
    }),
  );
  await assert.rejects(
    async () =>
      app.readGroup(
        fake<Parameters<typeof app.readGroup>[0]>({
          account: 'owner',
          context: 'fixture',
          token: { name: 'fixture', scopes: ['read'], bots: null },
        }),
        'g1',
        { limit: '100' },
      ),
    (error: { code: string }) => error.code === 'operation_denied',
  );
  assert.equal(reads, 0);
});
