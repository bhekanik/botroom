import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NEEDS_KINDS } from '../../contracts/index.ts';

test('the iPhone and Mac apps know every kind of Needs you item the server sends', () => {
  const swift = readFileSync(
    new URL(
      '../../apple/Packages/BotroomKit/Sources/BotroomCore/Attention/NeedsPlace.swift',
      import.meta.url,
    ),
    'utf8',
  );
  const words = /static let words[^=]*=\s*\[([\s\S]*?)\]/.exec(swift)?.[1] ?? '';
  const places = /static let places[^=]*=\s*\[([\s\S]*?)\n\s*\]/.exec(swift)?.[1] ?? '';
  for (const kind of NEEDS_KINDS) {
    assert.match(words, new RegExp(`"${kind}":`), `${kind} has words in the apps`);
    assert.match(places, new RegExp(`"${kind}":`), `${kind} has a place in the apps`);
  }
});
