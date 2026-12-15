import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';

const exec = promisify(execFile);
const session = `botroom-create-${process.pid}`;
const suffix = randomUUID().slice(0, 6);
const name = `Launch assistant ${suffix}`;
const marker = `CREATE_OK_${suffix}`;
async function browser(...args: string[]) {
  return (
    await exec('agent-browser', ['--session', session, ...args], {
      timeout: 75000,
      maxBuffer: 1024 * 1024,
    })
  ).stdout;
}
try {
  await browser('open', process.env.BOTROOM_URL || 'http://127.0.0.1:4310');
  await browser('click', '#new-bot');
  await browser('wait', '#bot-dialog[open]');
  await browser('fill', '#bot-name', name);
  await browser('click', '#save-bot');
  await browser(
    'wait',
    '--fn',
    `!document.querySelector('#bot-dialog').open && document.querySelector('#chat-title').textContent === '${name}' && document.activeElement.id === 'message'`,
  );
  await browser('fill', '#message', `Reply with exactly **${marker}** in bold Markdown.`);
  await browser('click', '#send');
  await browser(
    'wait',
    '--fn',
    `Array.from(document.querySelectorAll('.message.assistant .message-body strong')).some(e => e.textContent === '${marker}')`,
    '--timeout',
    '60000',
  );
  console.log('PASS: name-only creation opened a focused chat and received a real Markdown reply.');
} finally {
  await browser('close').catch(() => {});
}
