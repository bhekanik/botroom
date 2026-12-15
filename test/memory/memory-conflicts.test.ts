import test from 'node:test';
import assert from 'node:assert/strict';
import { findMemoryConflicts } from '../../server/memory/memory-conflicts.ts';

const EXISTING = [
  { id: 'n1', title: 'child', text: 'Our toddler Lina is 1 year old.' },
  {
    id: 'n2',
    title: 'policy',
    text: 'Post Office annual travel policy covers us until 28 December 2026.',
  },
  { id: 'n3', title: 'allergy', text: 'Severe peanut allergy in the household.' },
  { id: 'n4', title: 'salary', text: 'Target base salary floor is £125k.' },
];

test('findMemoryConflicts catches conflicting child name, policy date, and salary floor', () => {
  const child = findMemoryConflicts(
    EXISTING,
    'Our toddler Maya requires a travel cot and fenced pool.',
  );
  assert.deepEqual(
    child.map((c) => c.id),
    ['n1'],
  );

  const policy = findMemoryConflicts(
    EXISTING,
    'Post Office annual travel policy ends 29 December 2026.',
  );
  assert.deepEqual(
    policy.map((c) => c.id),
    ['n2'],
  );

  const salary = findMemoryConflicts(EXISTING, 'Target base salary floor is £140k.');
  assert.deepEqual(
    salary.map((c) => c.id),
    ['n4'],
  );
});

test('findMemoryConflicts allows additive non-conflicting facts and exact duplicates', () => {
  for (const clean of [
    'Family car is a silver hybrid SUV with Isofix points.',
    'Prefers dark roast oat flat white in the morning.',
    'Quiet hours are 19:00 to 21:00 every evening.',
    'Always prefer direct non-stop flights from Frankfurt.',
    'Our toddler Lina is 1 year old.',
  ]) {
    assert.deepEqual(findMemoryConflicts(EXISTING, clean), [], clean);
  }
});

test('findMemoryConflicts catches general airport/flight and routine/schedule conflicts', () => {
  const flightConflict = findMemoryConflicts(
    [{ id: 'f1', title: 'flights', text: 'Prefer direct flights from Schiphol airport.' }],
    'Prefer direct flights from Frankfurt airport.',
  );
  assert.deepEqual(
    flightConflict.map((c) => c.id),
    ['f1'],
  );

  const scheduleConflict = findMemoryConflicts(
    [{ id: 's1', title: 'routine', text: 'Quiet hours are 20:00 to 22:00 every night.' }],
    'Quiet hours are 19:00 to 21:00 every night.',
  );
  assert.deepEqual(
    scheduleConflict.map((c) => c.id),
    ['s1'],
  );
});
