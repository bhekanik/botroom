import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';

const exec = promisify(execFile);
const session = `botroom-live-${process.pid}`;
const marker = `CHAT_OK_${randomUUID().slice(0, 8)}`;
const url = process.env.BOTROOM_URL || 'http://127.0.0.1:4310';
async function browser(...args: string[]) {
  const result = await exec('agent-browser', ['--session', session, ...args], {
    timeout: 75000,
    maxBuffer: 1024 * 1024,
  });
  return result.stdout;
}
try {
  await browser('open', url);
  await browser('wait', '#message:enabled');
  await browser('fill', '#message', `Reply with exactly: ${marker}`);
  await browser('click', '#send');
  await browser(
    'wait',
    '--fn',
    `Array.from(document.querySelectorAll('.message.assistant .message-body')).some(e => e.textContent.trim() === '${marker}')`,
    '--timeout',
    '60000',
  );
  console.log(
    `PASS: typed into a bot without creating a chat manually; received real reply ${marker}.`,
  );
} finally {
  await browser('close').catch(() => {});
}
