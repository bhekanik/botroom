import { voiceStatus } from '@/settings/tool-status';

const summary = (stt: string, tts: string, call: string) =>
  voiceStatus([
    { kind: 'call', isDefault: false, state: 'ready' },
    { kind: 'call', isDefault: true, state: call },
    { kind: 'tts', isDefault: true, state: tts },
    { kind: 'stt', isDefault: true, state: stt },
  ]);

test('Tools distinguishes an offline speech server from missing setup', () => {
  expect(summary('offline', 'ready', 'ready')).toEqual({
    help: 'Live calls ready. Read aloud ready. Dictation offline.',
  });
  expect(summary('not-set-up', 'offline', 'ready')).toEqual({
    help: 'Live calls ready. Read aloud offline. Dictation not set up.',
  });
});

test('Tools reports each default separately when only calls need setup', () => {
  expect(summary('ready', 'ready', 'not-set-up')).toEqual({
    help: 'Live calls not set up. Read aloud ready. Dictation ready.',
  });
});
