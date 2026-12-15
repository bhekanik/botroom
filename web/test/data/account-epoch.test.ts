import { afterEach, expect, test, vi } from 'vitest';
import { accessRequest, ACCOUNT_EPOCH_KEY } from '@/data';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.removeItem(ACCOUNT_EPOCH_KEY);
});

test('a successful sign-in changes the account counter; a read, a refused call or a same-account call does not', async () => {
  let status = 200;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({}, { status })),
  );
  localStorage.setItem(ACCOUNT_EPOCH_KEY, 'before');
  await accessRequest('/api/access');
  await accessRequest('/api/access/invite', { email: 'n@example.com' });
  await accessRequest('/api/auth/change-password', {});
  status = 401;
  await accessRequest('/api/auth/sign-in/email', {}).catch(() => {});
  expect(localStorage.getItem(ACCOUNT_EPOCH_KEY)).toBe('before');
  status = 200;
  await accessRequest('/api/auth/sign-in/email', {});
  expect(localStorage.getItem(ACCOUNT_EPOCH_KEY)).not.toBe('before');
});
