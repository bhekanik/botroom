import test from 'node:test';
import assert from 'node:assert/strict';
import { calculate } from '../../server/tools/calculator.ts';

const run = (expression: string) => calculate({ expression }).result;

test('arithmetic is exact decimal with the usual precedence, and a float result is labelled approximate', () => {
  assert.equal(run('0.1 + 0.2'), '0.3');
  assert.equal(run('19.99 * 3'), '59.97');
  assert.equal(run('2 + 3 * 4'), '14');
  assert.equal(run('-2^2'), '-4');
  assert.equal(calculate({ expression: '2 ^ 0.5' }).approximate, true);
  assert.equal(calculate({ expression: '2 + 2' }).approximate, undefined);
  assert.throws(() => run('1 / 0'), /Division by zero/);
});

test('bounds: nesting, huge powers and factorial chains stay cheap', () => {
  assert.throws(() => run('('.repeat(100) + '1' + ')'.repeat(100)), /nested too deeply/);
  assert.throws(() => run('9^9^9'), /too large/);
  const started = Date.now();
  assert.throws(() => run('fact(200)^fact(200)'));
  assert.throws(() => run('99999999999999999999^1000^2'));
  assert.ok(Date.now() - started < 1000);
});

test('names resolve through own properties only, and nothing can reach code', () => {
  for (const hostile of ['constructor', '__proto__']) {
    assert.throws(() => run(hostile), /don't know/);
    assert.throws(() => run(`${hostile}(1)`), /don't know the function/);
  }
  for (const attack of [
    'process.exit()',
    'constructor.constructor("return 1")()',
    'import("fs")',
  ]) {
    assert.throws(() => run(attack), Error, attack);
  }
});
