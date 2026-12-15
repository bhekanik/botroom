import { draftAfterSend, draftWhileSending, typedSince } from '@/chat/composer-send';

test('words typed while a message is on its way stay apart from it, and neither is lost', () => {
  const held = draftWhileSending('What grows now?', 'and next');
  expect(held).toContain('What grows now?');
  expect(typedSince('What grows now?', held)).toBe('and next');
  const landed = { words: false, content: 'What grows now?', sameQuote: true, edited: false };
  expect(draftAfterSend({ ...landed, draft: held })).toBe('and next');
  expect(draftAfterSend({ ...landed, draft: 'What grows now?' })).toBe('');
  expect(draftAfterSend({ ...landed, draft: 'Something else' })).toBeNull();
  expect(draftAfterSend({ ...landed, draft: 'What grows now? And here' })).toBeNull();
  expect(draftAfterSend({ ...landed, edited: true, draft: 'What grows now?' })).toBeNull();
  expect(draftAfterSend({ ...landed, words: true, draft: 'What grows now?' })).toBeNull();
});
