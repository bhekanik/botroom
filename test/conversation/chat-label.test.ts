import test from 'node:test';
import assert from 'node:assert/strict';
import { chatLabel } from '../../server/conversation/index.ts';
import { createPromptMemoryContext } from '../../server/conversation/prompt/prompt-memory-context.ts';
import { fake } from '../support/fake.ts';
import type { ChatRow, Store } from '../../server/store/index.ts';
import type { PromptInputDeps } from '../../server/conversation/prompt/prompt-input-deps.ts';

const store = fake<Store>({ bot: () => ({ name: 'HunterBot' }) });
const groups = (name: string | null) => ({
  groupOfChat: (id: string) => (id === 'group' ? 'g' : null),
  get: () => ({ name: name ?? '' }),
});
const chat = (id: string, title = '') => ({ id, botId: 'b', title });

test('a conversation is labelled by its bot, a group by its name, and a thread by its own words', () => {
  assert.equal(chatLabel(store, groups('Home'), chat('desk')), 'HunterBot');
  assert.equal(chatLabel(store, null, chat('desk')), 'HunterBot');
  assert.equal(chatLabel(store, groups('Home'), chat('group')), 'Home');
  assert.equal(chatLabel(store, groups(null), chat('group')), 'Untitled group');
  assert.equal(
    chatLabel(store, groups('Home'), chat('task', 'Helper: find the bill')),
    'Helper: find the bill',
  );
});

test('recalled memory searches with the admitted words, and after a restart with the words of the request itself', () => {
  const asked: string[] = [];
  const queries = new Map([['desk', 'moon launch']]);
  const { recalledMemory } = createPromptMemoryContext(
    fake<PromptInputDeps>({
      store: fake<PromptInputDeps['store']>({ settings: () => ({ timezone: 'UTC' }) }),
      policy: fake<PromptInputDeps['policy']>({ decide: () => ({ decision: 'allow' }) }),
      knowledge: {
        search: (_bot: string, query: string) => {
          asked.push(query);
          return fake<ReturnType<PromptInputDeps['knowledge']['search']>>([
            { id: 'n', title: 'Moon', body: 'January', sources: [], links: [] },
          ]);
        },
      },
      recallStopwords: new Set<string>(),
      knowledgeQueries: queries,
    }),
  );
  const desk = fake<ChatRow>({ id: 'desk', botId: 'b', title: '', lineage: [] });
  assert.match(recalledMemory(desk, 'the whole request')!.text, /January/);
  queries.clear();
  assert.match(recalledMemory(desk, 'the whole request')!.text, /January/);
  assert.deepEqual(asked, ['moon launch', 'the whole request']);
});

test('a follow-up on a delayed contract brings back the handover passage and both private Library filenames', () => {
  const { recalledMemory } = createPromptMemoryContext(
    fake<PromptInputDeps>({
      policy: { decide: () => ({ decision: 'allow' }) },
      knowledge: {
        search: () => [
          {
            id: 'handover',
            title: 'Handover',
            sources: [],
            links: [],
            body:
              'Earlier diary entries. '.repeat(100) +
              'River contract approved. Signature lines blank. Delivery unknown.',
          },
        ],
      },
      knowledgeQueries: new Map([['desk', 'Message from River. Is the contract ready?']]),
      recallStopwords: new Set(['from', 'is', 'the']),
      savedFiles: () =>
        ['agency_contract_river.pdf', 'River - Consent.pdf', 'other.pdf'].map((name) => ({
          name,
          artifactId: name,
        })),
    }),
  );
  const desk = fake<ChatRow>({ id: 'desk', botId: 'b', lineage: [] });
  const followUp = 'Please follow up. What is the holdup?';
  const recalled = recalledMemory(desk, followUp, 'owner')!.text;
  assert.match(recalled, /Signature lines blank. Delivery unknown/);
  assert.match(recalled, /agency_contract_river.pdf/);
  assert.match(recalled, /River - Consent.pdf/);
  assert.doesNotMatch(recalled, /other.pdf/);
  assert.doesNotMatch(recalledMemory(desk, followUp)!.text, /\.pdf/);
  const next = recalledMemory(
    { ...desk, id: 'next' },
    'Give me the actual documents',
    'owner',
    'The files are agency_contract_river.pdf and River - Consent.pdf.',
  )!.text;
  assert.match(next, /agency_contract_river.pdf/);
  assert.match(next, /River - Consent.pdf/);
  assert.doesNotMatch(next, /other.pdf/);
});
