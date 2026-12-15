import { z } from 'zod';
import { spawn, type ChildProcess } from 'node:child_process';

export function audioDevices(
  voice: boolean,
  send: (chunk: Buffer) => void,
  fail: (error: Error) => void,
) {
  let player: ChildProcess | undefined;
  let recorder: ChildProcess | undefined;
  let rate = voice ? 24000 : 16000;
  let channels = 1;
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('BOTROOM_')) delete env[key];
  function watch(child: ChildProcess, name: string) {
    const current = () => child === player || child === recorder;
    child.on('error', (error) => {
      if (current()) fail(error);
    });
    child.on('exit', (code) => {
      if (current())
        fail(new Error(name + ' stopped (' + code + '). Check your audio device and permissions.'));
    });
    child.stdin?.on('error', (error) => {
      if (current()) fail(error);
    });
  }
  function clear() {
    const old = player;
    player = undefined;
    old?.kill();
  }
  function close() {
    clear();
    const old = recorder;
    recorder = undefined;
    old?.kill();
  }
  function play(bytes: Buffer) {
    if (!player) {
      player = spawn(
        'ffplay',
        [
          '-nostats',
          '-v',
          'error',
          '-autoexit',
          '-nodisp',
          '-f',
          's16le',
          '-ar',
          String(rate),
          '-ch_layout',
          channels === 1 ? 'mono' : 'stereo',
          '-i',
          'pipe:0',
        ],
        { stdio: ['pipe', 'ignore', 'inherit'], env },
      );
      watch(player, 'ffplay');
    }
    if (player.stdin!.writableLength > 2 * rate * channels * 10)
      return fail(new Error('Audio playback fell behind.'));
    player.stdin!.write(bytes);
  }
  const meta = z.object({
    type: z.string().optional(),
    outputSampleRate: z.int().min(8000).max(96000).optional(),
    sampleRate: z.int().min(8000).max(96000).optional(),
    channels: z.union([z.literal(1), z.literal(2)]).optional(),
  });
  function control(message: z.JSONType) {
    const { data } = meta.safeParse(message);
    if (!data) return;
    const nextRate = (voice ? data.outputSampleRate : data.sampleRate) ?? rate;
    const nextChannels = voice ? 1 : (data.channels ?? channels);
    if (data.type === 'audio.clear' || nextRate !== rate || nextChannels !== channels) clear();
    rate = nextRate;
    channels = nextChannels;
    if (voice && data.type === 'session.ready' && !recorder) {
      const device = process.platform === 'darwin' ? ['avfoundation', ':0'] : ['pulse', 'default'];
      recorder = spawn(
        'ffmpeg',
        [
          '-nostdin',
          '-v',
          'error',
          '-f',
          device[0]!,
          '-i',
          device[1]!,
          '-ac',
          '1',
          '-ar',
          '16000',
          '-f',
          's16le',
          'pipe:1',
        ],
        { stdio: ['ignore', 'pipe', 'inherit'], env },
      );
      watch(recorder, 'ffmpeg');
      recorder.stdout!.on('data', send);
    }
  }
  return { play, control, close };
}
