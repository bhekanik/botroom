import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { stripVTControlCharacters } from 'node:util';
import { createInterface } from 'node:readline/promises';
import { lookup } from './catalog.ts';
import { prepare, type Options } from './input.ts';
import { request, print } from './transport.ts';
import {
  parseDeskReceipt,
  parseOperationReceipt,
} from '../../contracts/generated/client.generated.mjs';
import { z } from 'zod';

async function call<T>(
  id: string,
  args: Options,
  signal: AbortSignal,
  parse: (value: z.JSONType) => T,
) {
  const c = lookup(id)!;
  const r = await prepare(c, args);
  if (r.generated.operationId) console.error(JSON.stringify(r.generated));
  const response = await request(c, r, signal);
  return parse(z.object({ data: z.json() }).parse(await response.json()).data);
}
async function send(bot: string, message: string) {
  if (!message.trim()) throw new Error('Enter a message.');
  const signal = AbortSignal.timeout(300000);
  const desk = await call('desk.open', { botId: bot }, signal, parseDeskReceipt);
  let receipt = await call(
    'chat.submit',
    { chatId: desk.chatId, text: message },
    signal,
    parseOperationReceipt,
  );
  while (receipt.execution === 'queued' || receipt.execution === 'running') {
    await delay(1000, undefined, { signal });
    receipt = await call(
      'operation.read',
      { operationId: receipt.operationId },
      signal,
      parseOperationReceipt,
    );
  }
  return receipt;
}
export async function ask(bot: string, text: string) {
  const receipt = await send(bot, text === '-' ? readFileSync(0, 'utf8') : text);
  print(receipt);
  if (receipt.execution !== 'succeeded') process.exitCode = 1;
}
export async function chat(bot: string) {
  if (!bot || !process.stdin.isTTY)
    throw new Error(
      'Use botroom chat --bot-id ID in a terminal. Use botroom ask ID - for piped input.',
    );
  const input = createInterface({ input: process.stdin, output: process.stderr });
  try {
    console.error('Type /exit to leave.');
    for await (const line of input) {
      if (line === '/exit') break;
      if (!line.trim()) continue;
      const receipt = await send(bot, line);
      const reply = receipt.output?.model
        .filter((m) => m.role === 'assistant')
        .flatMap((m) => m.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])))
        .join('\n');
      if (receipt.execution === 'succeeded' && reply) console.log(stripVTControlCharacters(reply));
      else print(receipt);
      if (receipt.execution !== 'succeeded') {
        process.exitCode = 1;
        break;
      }
    }
  } finally {
    input.close();
  }
}
