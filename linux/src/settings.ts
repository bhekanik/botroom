import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseServerAddress } from './server-address.ts';

export type Settings = {
  server: string | null;
  shortcut: string | null;
  conversation: string | null;
};

const text = (value: unknown) => (typeof value === 'string' && value ? value : null);

export function readSettings(file: string): Settings {
  let saved: { [Key in keyof Settings]?: unknown } | null;
  try {
    saved = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    saved = null;
  }
  const address = typeof saved?.server === 'string' ? parseServerAddress(saved.server) : null;
  return {
    server: address?.ok ? address.origin : null,
    shortcut: text(saved?.shortcut),
    conversation: text(saved?.conversation),
  };
}

export function writeSettings(file: string, settings: Settings) {
  mkdirSync(dirname(file), { recursive: true });
  const next = `${file}.new`;
  writeFileSync(next, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  renameSync(next, file);
}
