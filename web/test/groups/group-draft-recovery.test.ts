import {
  GroupDraftRecovery,
  reduceGroupDraft,
  type SavedGroupDraft,
} from '@/groups/group-draft-recovery';

const target = { entryId: 'e1', messageIndex: 0 } as const;
const quote: SavedGroupDraft['quote'] = { target, text: 'earlier', role: 'assistant' };
const draft = (over: Partial<SavedGroupDraft> = {}): SavedGroupDraft => ({
  context: 'ctx',
  groupId: 'g',
  text: '  hello @Ada  ',
  to: ['b1'],
  quote: null,
  pending: null,
  ...over,
});
const memory = () => {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
};

test('a pending group draft is frozen, survives a reload with its operation id, and a draft whose words no longer match it is refused, not repaired', () => {
  const storage = memory(),
    recovery = new GroupDraftRecovery(storage);
  const pending = reduceGroupDraft(draft({ quote }), {
    type: 'begin',
    operationId: crypto.randomUUID(),
    mentions: [],
  }).draft;
  expect(reduceGroupDraft(pending, { type: 'edit', change: { text: 'changed' } })).toMatchObject({
    disposition: 'refused',
    reason: 'pending',
  });
  recovery.save(pending);
  expect(new GroupDraftRecovery(storage).read('ctx', 'g')).toEqual(pending);
  expect(new GroupDraftRecovery(storage).read('ctx', 'other')).toBeNull();
  expect(() => recovery.save({ ...pending, text: 'changed' })).toThrow(/does not match/);
  expect(() => recovery.save({ ...pending, quote: null })).toThrow(/does not match/);
  const [key] = [...storage.map.keys()];
  storage.map.set(key!, JSON.stringify({ ...pending, text: 'changed' }));
  expect(() => new GroupDraftRecovery(storage).read('ctx', 'g')).toThrow(/could not be read/);
});
