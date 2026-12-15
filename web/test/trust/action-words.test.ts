import { describe, expect, it } from 'vitest';
import { stepDetail, stepEnding, stepWords } from '@/trust';

const step = (over: Partial<Parameters<typeof stepWords>[0]>) => ({
  op: 'browse.read',
  host: null,
  url: null,
  target: null,
  actor: 'bot',
  decision: 'allowed' as const,
  outcome: 'ok' as const,
  ...over,
});

describe('what a computer step says', () => {
  it('names the page, the control and the credential, and never a typed value', () => {
    expect(
      stepWords(
        step({ op: 'browse.open', host: 'acme.example', url: 'https://acme.example/a?b=1' }),
      ),
    ).toBe('Opened acme.example');
    expect(
      stepDetail(
        step({ op: 'browse.open', host: 'acme.example', url: 'https://acme.example/a?b=1' }),
      ),
    ).toBe('/a?b=1');
    expect(stepWords(step({ op: 'browse.click', target: 'Sign in' }))).toBe('Clicked “Sign in”');
    expect(stepWords(step({ op: 'browse.secret_fill', target: 'Energy login · Password' }))).toBe(
      'Filled Energy login into “Password”',
    );
    const secret = {
      host: 'acme.example',
      url: 'https://acme.example/?token=hunter2',
      target: 'hunter2',
    };
    expect(stepWords(step({ op: 'type', ...secret }))).toBe('Typed on the keyboard');
    expect(stepWords(step({ op: 'press', ...secret }))).toBe('Pressed a key');
    expect(stepWords(step({ op: 'shell', ...secret, actor: 'person:abc' }))).toBe(
      'Ran a command (you)',
    );
    expect(stepDetail(step({ op: 'type', ...secret }))).toBe('acme.example');
    expect(stepWords(step({ op: 'browser.restart', actor: 'host' }))).toBe('The browser restarted');
    expect(stepWords(step({ op: 'something.new' }))).toBe('something new');
  });

  it('says how a step ended, and says nothing for one that went well', () => {
    expect(stepEnding(step({}))).toBeNull();
    expect(stepEnding(step({ outcome: 'failed' }))).toBe('Failed');
    expect(stepEnding(step({ outcome: 'unknown' }))).toBe('Outcome unknown');
    expect(stepEnding(step({ outcome: 'unavailable' }))).toBe('Didn’t run');
    expect(stepEnding(step({ decision: 'asked' }))).toBe('Asked first');
    expect(stepEnding(step({ decision: 'denied', outcome: 'failed' }))).toBe('Denied');
    expect(stepEnding(step({ decision: 'waited', outcome: 'failed' }))).toBe('Waited for you');
  });
});
