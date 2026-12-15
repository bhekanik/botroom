import { expect, test } from 'vitest';
import { safeNext, signInHref, signInSearch } from '@/auth/next-path';

test('anything that could leave this origin, or loop back to sign-in, means Home', () => {
  for (const value of [
    '//evil.example',
    '//evil.example/b/x',
    '/\\evil.example',
    '/\\/evil.example',
    'https://evil.example/',
    'javascript:alert(1)',
    'b/bot',
    '',
    ' /b/x',
    '/b/x\n',
    '/b\t/x',
    '/sign-in',
    '/sign-in/',
    '/sign-in?next=%2F%2Fevil.example',
    '/%2F%2Fevil.example/../..//evil',
    '/'.padEnd(3000, 'a'),
  ]) {
    const result = safeNext(value);
    expect(result.startsWith('/') && !result.startsWith('//'), String(value)).toBe(true);
    expect(new URL(result, 'https://botroom.example').origin).toBe('https://botroom.example');
    if (
      value === '/sign-in' ||
      !value.startsWith('/') ||
      value.startsWith('//') ||
      value.includes('\\')
    )
      expect(result, String(value)).toBe('/');
  }
});

test('the sign-in address carries the path to return to, and reading it validates again', () => {
  expect(signInHref('/b/bot-1/c/chat-1?panel=details')).toBe(
    '/sign-in?next=%2Fb%2Fbot-1%2Fc%2Fchat-1%3Fpanel%3Ddetails',
  );
  expect(signInHref('//evil.example')).toBe('/sign-in?next=%2F');
  expect(signInSearch({ next: '/b/bot-1/c/chat-1' })).toEqual({ next: '/b/bot-1/c/chat-1' });
  expect(signInSearch({ next: '//evil.example' })).toEqual({ next: '/' });
  expect(signInSearch({ next: 'https://evil.example' })).toEqual({ next: '/' });
  expect(signInSearch({ next: ['/b/bot-1', '//evil.example'] })).toEqual({});
  expect(signInSearch({})).toEqual({});
});
