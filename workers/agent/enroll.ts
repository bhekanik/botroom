import { closeSync, fsyncSync, openSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validName } from './names.ts';
import type { EnrollFetch, StoredCredentials } from './state.ts';

export async function enrollWithCode({
  coordinatorUrl,
  name,
  stateDir,
  code,
  fetchImpl,
}: {
  coordinatorUrl: string;
  name: string;
  stateDir: string;
  code: string;
  fetchImpl: EnrollFetch;
}): Promise<StoredCredentials> {
  const response = await fetchImpl(`${coordinatorUrl}/api/worker/enroll`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, name }),
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
  });
  if (!response.ok) {
    let detail = '';
    try {
      const payload = (await response.json()) as { error?: unknown } | null;
      if (payload && typeof payload.error === 'string' && payload.error.trim()) {
        detail = `: ${payload.error.trim()}`;
      }
    } catch {}
    throw new Error(`Worker enrollment failed (HTTP ${response.status})${detail}`);
  }
  const credentials = {
    ...((await response.json()) as StoredCredentials),
    coordinatorUrl,
  };
  if (
    !validName(credentials.workerId) ||
    typeof credentials.token !== 'string' ||
    !credentials.token ||
    credentials.token.length > 4096
  )
    throw new Error('Invalid enrollment response');
  const credentialPath = resolve(stateDir, 'credentials.json');
  const temporaryPath = `${credentialPath}.${process.pid}.tmp`;
  const fd = openSync(temporaryPath, 'wx', 0o600);
  try {
    writeFileSync(fd, JSON.stringify(credentials));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temporaryPath, credentialPath);
  const directory = openSync(stateDir, 'r');
  try {
    fsyncSync(directory);
  } finally {
    closeSync(directory);
  }
  return credentials;
}
