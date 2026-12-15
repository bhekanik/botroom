import type { Command } from 'commander';
import { contract } from './contract.ts';
import { load, lookup } from './catalog.ts';
import { coordinator, savedContract } from './session.ts';
import { request } from './transport.ts';

const FRESH_MS = 10 * 60_000;
const WAIT_SECONDS = 5;
const OFFLINE = new Set(['guide', 'use', 'login', 'logout', 'openapi']);

function attempt<Value>(read: () => Value): Value | null {
  try {
    return read();
  } catch {
    return null;
  }
}

async function fetchContract(): Promise<unknown> {
  const command = lookup('openapi')!;
  const response = await request(command, {
    path: command.path,
    headers: new Headers(),
    body: undefined,
    timeout: WAIT_SECONDS,
  });
  return response.json();
}

function readable(source: unknown, build: () => Command): Command | null {
  return attempt(() => {
    load(source);
    return build();
  });
}

async function followed(origin: string, build: () => Command): Promise<Command | null> {
  const store = savedContract(origin);
  const saved = attempt(store.read);
  if (saved && Date.now() - saved.at <= FRESH_MS) {
    const cli = readable(saved.contract, build);
    if (cli) return cli;
  }
  const latest = await fetchContract().catch(() => null);
  const cli = latest ? readable(latest, build) : null;
  if (cli) {
    attempt(() => store.write(latest));
    return cli;
  }
  if (latest)
    console.error(
      `This CLI cannot read the commands from ${origin}, so some may be missing. Update it with the command in Settings, Computers, Terminal.`,
    );
  return saved && readable(saved.contract, build);
}

export async function followServer(name: string | undefined, build: () => Command) {
  const origin = name && OFFLINE.has(name) ? null : attempt(coordinator);
  const cli = origin && (await followed(origin, build));
  if (cli) return cli;
  load(contract);
  return build();
}
