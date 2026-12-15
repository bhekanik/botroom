#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { countReferenceTask, meetsTargets, TARGETS } from '../../evals/replay/reference-task.ts';

import type { ApprovalCard, PiEntry, PiMessage } from '../../server/conversation/index.ts';

type WorkspaceState = {
  chats: { id: string; busy?: boolean }[];
  view?: { entries: PiEntry[] };
  approvals?: ApprovalCard[];
  policyCards?: ApprovalCard[];
};
type ApiBody<T> = { data: T; error?: { message?: string } | string };

const ORIGIN = process.env.BOTROOM_URL?.replace(/\/+$/, '') || '';
const COOKIE = process.env.BOTROOM_COOKIE;
const LIMIT_MS = Number(process.env.BOTROOM_REFERENCE_TASK_LIMIT_MS || 30 * 60_000);
const URLS = process.argv.slice(2);

const fail = (message: string) => {
  console.error(message);
  process.exit(2);
};
if (!ORIGIN)
  fail('Set BOTROOM_URL to your Botroom server origin (for example https://botroom.example.com).');
if (!COOKIE) fail('Set BOTROOM_COOKIE to an owner check session cookie.');
if (
  URLS.length !== 6 ||
  URLS.some((value) => {
    try {
      return new URL(value).protocol !== 'https:';
    } catch {
      return true;
    }
  })
)
  fail('Pass six https listing addresses as arguments.');

async function api<T>(path: string, input?: unknown): Promise<ApiBody<T>> {
  const init = {
    headers: { cookie: COOKIE!, origin: ORIGIN, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(60_000),
  };
  if (input) Object.assign(init, { method: 'POST', body: JSON.stringify(input) });
  const response = await fetch(ORIGIN + path, init);
  const body = (await response.json().catch(() => ({}))) as ApiBody<T>;
  if (!response.ok)
    throw new Error(
      `${path} answered ${response.status}: ${(body.error as { message?: string } | undefined)?.message ?? body.error ?? 'no reason given'}`,
    );
  return body;
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const textOf = (message: PiMessage) =>
  typeof message.content === 'string'
    ? message.content.trim()
    : (Array.isArray(message.content) ? message.content : [])
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('\n')
        .trim();

const name = `Reference task ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;
const bot = (await api<{ id: string }>('/api/v1/bots', { name })).data;
let outcome = 1;
try {
  const chat = {
    id: (await api<{ chatId: string }>('/api/v1/desks', { botId: bot.id })).data.chatId,
  };
  const request = `Compare these six accommodation listings for a family trip, side by side in a spreadsheet, so that I can decide. We have a one-year-old.\n\n${URLS.join('\n')}`;
  await api(`/api/v1/chats/${chat.id}/messages`, { operationId: randomUUID(), text: request });

  const deadline = Date.now() + LIMIT_MS;
  let idle = 0,
    state: WorkspaceState;
  do {
    await sleep(5000);
    state = (await api<WorkspaceState>(`/api/v1/workspace?chat=${encodeURIComponent(chat.id)}`))
      .data;
    idle = state.chats.find((item) => item.id === chat.id)?.busy ? 0 : idle + 1;
  } while (idle < 2 && Date.now() < deadline);
  if (idle < 2)
    throw new Error(
      `The bot was still working after ${Math.round(LIMIT_MS / 60_000)} minutes. Nothing was counted.`,
    );

  const entries = state.view?.entries ?? [];
  const counts = countReferenceTask({
    entries,
    approvals: [...(state.approvals ?? []), ...(state.policyCards ?? [])],
  });
  const last = entries
    .flatMap((entry) => entry.model ?? [])
    .filter((message) => message.role === 'assistant' && textOf(message))
    .at(-1);
  if (process.env.BOTROOM_REFERENCE_TASK_EVIDENCE)
    try {
      const parts = (message: PiMessage | undefined) =>
        Array.isArray(message?.content) ? message.content : [];
      const calls = entries
        .flatMap((entry) => entry.model ?? [])
        .flatMap((message) =>
          parts(message)
            .filter((part) => part.type === 'toolCall')
            .map((part) => ({ tool: part.name, args: part.arguments })),
        );
      const results = entries
        .flatMap((entry) => entry.model ?? [])
        .filter((message) => message.role === 'toolResult')
        .map((message) => ({ tool: message.toolName, text: textOf(message).slice(0, 600) }));
      writeFileSync(
        process.env.BOTROOM_REFERENCE_TASK_EVIDENCE,
        JSON.stringify(
          {
            calls,
            results,
            entries,
            cards: [...(state.approvals ?? []), ...(state.policyCards ?? [])],
          },
          null,
          2,
        ),
      );
    } catch (error) {
      writeFileSync(
        process.env.BOTROOM_REFERENCE_TASK_EVIDENCE,
        JSON.stringify({
          error: (error as Error).message,
          entries,
          cards: [...(state.approvals ?? []), ...(state.policyCards ?? [])],
        }),
      );
    }
  console.log(
    JSON.stringify(
      {
        counts,
        targets: TARGETS,
        metTargets: meetsTargets(counts),
        resultFirstLine: last ? textOf(last).split('\n')[0] : null,
      },
      null,
      2,
    ),
  );
  outcome = 0;
} catch (error) {
  console.error((error as Error).message);
} finally {
  try {
    await api(`/api/v1/bots/${bot.id}/delete`, { confirmName: name });
  } catch (error) {
    console.error(
      `The bot "${name}" was not deleted: ${(error as Error).message}. Delete it in Settings.`,
    );
    outcome = 1;
  }
}
process.exit(outcome);
