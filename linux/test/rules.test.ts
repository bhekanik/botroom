import assert from 'node:assert/strict';
import test from 'node:test';
import { acceleratorOf } from '../src/accelerator.ts';
import { destinationOf } from '../src/navigation.ts';
import { allowed, originOf, type PermissionAsk } from '../src/permissions.ts';

const SERVER = 'https://botroom.example.com';

test('only the server stays in the window', () => {
  const cases = {
    [`${SERVER}/b/a`]: 'here',
    [`blob:${SERVER}/1`]: 'here',
    'https://example.com/': 'browser',
    'http://printer.local/': 'browser',
    'mailto:a@example.test': 'browser',
    'botroom://home': 'link',
    [`${SERVER}@evil.example/`]: 'browser',
    'http://botroom.example.com/': 'browser',
    'file:///etc/passwd': 'nowhere',
    'javascript:alert(1)': 'nowhere',
    'data:text/html,x': 'nowhere',
    'about:blank': 'nowhere',
    'smb://host/share': 'nowhere',
    '': 'nowhere',
  };
  for (const [url, expected] of Object.entries(cases))
    assert.equal(destinationOf(url, SERVER), expected, url);
  assert.equal(destinationOf('about:blank', null), 'nowhere');
});

const ask = (change: Partial<PermissionAsk>): PermissionAsk => ({
  permission: 'media',
  origin: SERVER,
  mainWindow: true,
  mainFrame: true,
  media: ['audio'],
  ...change,
});

test('the main window may use the microphone, notifications, full screen and clipboard writes', () => {
  for (const permission of ['media', 'notifications', 'fullscreen', 'clipboard-sanitized-write'])
    assert.equal(allowed(ask({ permission }), [SERVER]), true, permission);
});

test('other origins, frames, windows and permissions are refused', () => {
  const refused: Partial<PermissionAsk>[] = [
    { media: ['video'] },
    { media: ['audio', 'video'] },
    { media: [] },
    { origin: 'https://example.com' },
    { origin: null },
    { mainFrame: false },
    { mainWindow: false },
    { mainWindow: false, permission: 'notifications' },
    { origin: 'https://example.com', permission: 'clipboard-sanitized-write' },
    { permission: 'geolocation' },
    { permission: 'clipboard-read' },
    { permission: 'openExternal' },
  ];
  for (const change of refused)
    assert.equal(allowed(ask(change), [SERVER]), false, JSON.stringify(change));
  assert.equal(allowed(ask({ origin: null }), [null]), false);
});

test('an origin is read from any page address', () => {
  assert.equal(originOf(`${SERVER}/b/a`), SERVER);
  assert.equal(originOf('botroom-page://app/settings.html'), 'botroom-page://app');
  assert.equal(originOf(undefined), null);
});

test('a shortcut needs a modifier and a key', () => {
  const press = (code: string, held: string[] = []) =>
    acceleratorOf({
      code,
      ctrlKey: held.includes('ctrl'),
      altKey: held.includes('alt'),
      shiftKey: held.includes('shift'),
      metaKey: held.includes('super'),
    });
  assert.equal(press('KeyB', ['super', 'alt']), 'Alt+Super+B');
  assert.equal(press('Space', ['ctrl', 'shift']), 'Ctrl+Shift+Space');
  assert.equal(press('F9', ['ctrl']), 'Ctrl+F9');
  assert.equal(press('KeyB', ['shift']), null);
  assert.equal(press('KeyB'), null);
  assert.equal(press('ControlLeft', ['ctrl']), null);
  assert.equal(press('Tab', ['alt']), null);
});
