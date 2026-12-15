import test from 'node:test';
import assert from 'node:assert/strict';
import { asksForQuoteContact, comparingQuotes } from '../../server/runtime/quote-contact.ts';
import { createHash } from 'node:crypto';
import { currentQuestionInput } from '../../server/runtime/question-input.ts';
import { fake } from '../support/fake.ts';
import type { RunRow } from '../../server/store/index.ts';
import type { PiEntry } from '../../server/conversation/index.ts';

test('an internal child does not inherit human input from its person root', () => {
  const text = 'fake human answer 7';
  const run = fake<RunRow>({
    id: 'child',
    rootRunId: 'person-root',
    requestId: 'internal-input',
    chatId: 'chat',
  });
  const read = currentQuestionInput(
    {
      contextScope: () => 'scope',
      attachments: {
        latestSteering: () => null,
        acceptedInput: () => ({
          kind: 'botroom.input',
          runId: run.id,
          chatId: run.chatId,
          requestId: run.requestId,
          piRequestId: run.requestId,
          token: 'token',
          inputHash: createHash('sha256').update(text).digest('hex'),
          fileIds: '[]',
          provider: 'fixture',
          model: 'fixture',
        }),
        matchesInput: () => true,
      },
    },
    (id) => (id === 'person-root' ? 'owner' : 'internal'),
    () => true,
  );
  const entry = fake<PiEntry>({ kind: 'botroom.input', model: [{ role: 'user', content: text }] });
  assert.equal(read('chat', run, 'owner', [entry]), null);
});

test('quote comparisons skip contact fields without suppressing a specific request or consent', () => {
  assert.ok(comparingQuotes('Compare quotes from local companies.'));
  assert.ok(asksForQuoteContact('Which email address should I enter for this quote?'));
  assert.ok(asksForQuoteContact('The form needs a mobile number. Which one?'));
  assert.equal(asksForQuoteContact('Should I buy the policy?'), false);
  assert.equal(comparingQuotes('Get a quote from my current provider.'), false);
  assert.equal(comparingQuotes(null), false);
});
