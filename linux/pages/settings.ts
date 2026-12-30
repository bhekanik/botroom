import { acceleratorOf } from '../src/accelerator.ts';
import { botroomSetup, element } from './setup.ts';

const COPIED_MS = 2_000;
const server = element<HTMLInputElement>('server');
const connect = element<HTMLButtonElement>('connect');
const serverProblem = element('server-problem');
const keys = element<HTMLInputElement>('keys');
const keysProblem = element('keys-problem');
const copy = element<HTMLButtonElement>('copy');

async function render() {
  const state = await botroomSetup.state();
  const connected = state.server !== null;
  element('heading').textContent = connected ? 'Botroom settings' : 'Connect to Botroom';
  if (document.activeElement !== server || state.proposed)
    server.value = state.proposed ?? state.server ?? '';
  element('server-help').textContent = state.proposed
    ? 'A link asks you to use this server. Connect only if you know it.'
    : 'The address where you open Botroom in a browser.';
  element('shortcut-section').hidden = !connected;
  element('keys-block').hidden = !state.picksKeys;
  keys.value = state.shortcut ?? '';
  keys.placeholder = 'Press the keys here';
  element('command').textContent = state.command;
  element('command-label').textContent = state.picksKeys
    ? 'If the keys do nothing'
    : 'Message a bot from any app';
  element('command-help').textContent =
    'Add a shortcut in your desktop’s own settings that runs this command.';
}

async function connectTo(address: string) {
  connect.disabled = true;
  connect.textContent = 'Connecting…';
  serverProblem.textContent = '';
  const outcome = await botroomSetup.connect(address);
  connect.disabled = false;
  connect.textContent = 'Connect';
  if (outcome.ok) return;
  serverProblem.textContent = outcome.message;
  server.focus();
}
element('server-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!connect.disabled) void connectTo(server.value);
});

async function saveKeys(next: string | null) {
  const outcome = await botroomSetup.setShortcut(next);
  keysProblem.textContent = outcome.ok ? '' : outcome.message;
}
keys.addEventListener('keydown', (event) => {
  const next = acceleratorOf(event);
  if (!next) return;
  event.preventDefault();
  void saveKeys(next);
});
element('clear-keys').addEventListener('click', () => void saveKeys(null));

async function copyCommand() {
  await navigator.clipboard.writeText(element('command').textContent ?? '');
  copy.textContent = 'Copied';
  setTimeout(() => {
    copy.textContent = 'Copy';
  }, COPIED_MS);
}
copy.addEventListener('click', () => void copyCommand());

botroomSetup.onChange(() => void render());
await render();
server.focus();
