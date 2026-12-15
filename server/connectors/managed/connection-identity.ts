import { z } from 'zod';
import { findString } from './app-connection-output.ts';
import { failure, type Row } from './app-connection-state.ts';
import type { App } from './catalog.ts';
import type { AppBroker } from './composio.ts';
import { GOOGLE_ACCOUNT, type GoogleServiceName } from './google-account.ts';

function nextAccountLabel(rows: Row[]): { identity: null; label: string } {
  const used = rows
    .map((row) => /^Account (\d+)$/.exec(row.label)?.[1])
    .map(Number)
    .filter(Number.isFinite);
  return { identity: null, label: `Account ${Math.max(0, ...used) + 1}` };
}

export async function resolveAppIdentity(options: {
  app: App;
  owner: string;
  userId: string;
  remote: string;
  rows: Row[];
  services: readonly GoogleServiceName[];
  broker: AppBroker;
  spend: () => void;
}): Promise<{ identity: string | null; label: string; googleAccess?: string }> {
  const { app, userId, remote, rows, services, broker, spend } = options;
  if (app.id === GOOGLE_ACCOUNT) {
    spend();
    const grant = await broker.googleGrant(remote, userId);
    const access = grant.access.filter((permission) =>
      services.some((service) => permission.startsWith(service + '_')),
    );
    return { identity: grant.email, label: grant.email, googleAccess: access.join(',') };
  }
  if (!app.identity) return nextAccountLabel(rows);
  spend();
  let found: string | null = null;
  try {
    found = findString(
      await broker.execute(app.identity.slug, remote, userId, app.identity.args),
      app.identity.keys,
    );
  } catch (error) {
    if (app.identity.optional) return nextAccountLabel(rows);
    throw error;
  }
  const parsed =
    app.identity.kind === 'email'
      ? z.email().safeParse(found?.toLowerCase())
      : app.identity.kind === 'login'
        ? z
            .string()
            .regex(/^[A-Za-z0-9-]{1,39}$/)
            .safeParse(found)
        : z
            .string()
            .trim()
            .min(1)
            .max(200)
            .refine((v) => !/[\u0000-\u001F\u007F]/.test(v))
            .safeParse(found);
  if (!parsed.success) {
    if (app.identity.optional) return nextAccountLabel(rows);
    throw failure(
      'identity_unavailable',
      `${app.name} did not say which account this is. Try connecting again.`,
    );
  }
  return { identity: parsed.data, label: parsed.data };
}
