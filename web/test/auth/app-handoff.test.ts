import { describe, expect, it } from 'vitest';
import { appCallback, appHandoff, forTheApp } from '../../src/auth/app-handoff';
import { signInHref, signInSearch } from '../../src/auth/next-path';

const challenge = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

describe('the app sign-in page', () => {
  it('takes a well-formed challenge and state, and nothing else', () => {
    expect(appHandoff(`?challenge=${challenge}&state=abc_123`)).toEqual({
      challenge,
      state: 'abc_123',
    });
    expect(appHandoff(`?challenge=${challenge}`)).toBeNull();
    expect(appHandoff(`?challenge=short&state=abc`)).toBeNull();
    expect(appHandoff(`?challenge=${challenge}=&state=abc`)).toBeNull();
    expect(appHandoff(`?challenge=${challenge}&state=a%20b`)).toBeNull();
    expect(appHandoff(`?challenge=${challenge}&state=${'s'.repeat(257)}`)).toBeNull();
  });

  it('answers the app on its own scheme, with no code when the person cancels', () => {
    expect(appCallback('abc', 'the-code')).toBe('botroom://signed-in?code=the-code&state=abc');
    expect(appCallback('abc')).toBe('botroom://signed-in?state=abc');
  });

  it('comes back to itself after the web sign-in', () => {
    const path = `/app-sign-in?challenge=${challenge}&state=abc`;
    const query = new URL(signInHref(path), 'https://botroom.invalid').searchParams;
    const { next } = signInSearch(Object.fromEntries(query));
    expect(next).toBe(path);
    expect(forTheApp(next ?? null)).toBe(true);
    expect(forTheApp('/')).toBe(false);
    expect(forTheApp(null)).toBe(false);
  });
});
