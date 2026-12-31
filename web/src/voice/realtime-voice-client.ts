export type RealtimePhase = 'connecting' | 'listening' | 'thinking' | 'speaking';

export type RealtimeVoiceCallbacks = {
  onPhase: (phase: RealtimePhase) => void;
  onReady: (info: { engine: string; model: string; voice: string }) => void;
  onLevel: (level: number) => void;
  onUserTranscript: (text: string, final: boolean) => void;
  onAssistantTranscript: (text: string, final: boolean) => void;
  onToolStatus: (label: string | null) => void;
  onError: (message: string, fatal: boolean) => void;
  onClosed: (reason?: string) => void;
};

export type RealtimeVoiceHandle = {
  commit: () => void;
  bargeIn: () => void;
  setMuted: (muted: boolean) => void;
  stop: () => void;
};

const TARGET_INPUT_RATE = 16_000;

function realtimeVoiceSocketUrl(chatId: string): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/api/v1/voice/realtime/ws?chatId=${encodeURIComponent(chatId)}`;
}

function downsampleToInt16(
  input: Float32Array,
  fromRate: number,
  toRate: number,
): Int16Array<ArrayBuffer> {
  if (fromRate === toRate) {
    const out = new Int16Array(new ArrayBuffer(input.length * 2));
    for (let i = 0; i < input.length; i += 1) {
      const s = Math.max(-1, Math.min(1, input[i]!));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = fromRate / toRate;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(new ArrayBuffer(outLength * 2));
  for (let i = 0; i < outLength; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j += 1) {
      sum += input[j]!;
      count += 1;
    }
    const avg = count > 0 ? sum / count : (input[start] ?? 0);
    const clamped = Math.max(-1, Math.min(1, avg));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return out;
}

export async function startRealtimeVoiceClient(
  chatId: string,
  callbacks: RealtimeVoiceCallbacks,
): Promise<RealtimeVoiceHandle> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
    },
  });

  const audio = new AudioCtx();
  await audio.resume().catch(() => {});

  let outputSampleRate = 24_000;
  let closed = false;
  let muted = false;
  let failed = false;
  let nextPlayTime = audio.currentTime;
  const scheduledSources = new Set<AudioBufferSourceNode>();

  const socket = new WebSocket(realtimeVoiceSocketUrl(chatId));
  socket.binaryType = 'arraybuffer';
  callbacks.onPhase('connecting');

  const fail = (message: string) => {
    if (closed || failed) return;
    failed = true;
    callbacks.onError(message, true);
  };

  const clearPlayback = () => {
    for (const source of scheduledSources) {
      try {
        source.stop();
        source.disconnect();
      } catch {}
    }
    scheduledSources.clear();
    nextPlayTime = audio.currentTime;
  };

  const micSource = audio.createMediaStreamSource(stream);
  const processor = audio.createScriptProcessor(2048, 1, 1);
  const silentGain = audio.createGain();
  silentGain.gain.value = 0;

  processor.onaudioprocess = (event) => {
    if (closed || muted || socket.readyState !== WebSocket.OPEN) {
      callbacks.onLevel(0);
      return;
    }
    const channel = event.inputBuffer.getChannelData(0);
    let sumSq = 0;
    for (let i = 0; i < channel.length; i += 1) {
      const sample = channel[i]!;
      sumSq += sample * sample;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, channel.length));
    callbacks.onLevel(Math.min(1, rms * 4.5));

    const pcm16 = downsampleToInt16(channel, audio.sampleRate, TARGET_INPUT_RATE);
    try {
      socket.send(pcm16.buffer);
    } catch {}
  };

  micSource.connect(processor);
  processor.connect(silentGain);
  silentGain.connect(audio.destination);

  const sendControl = (payload: Record<string, unknown>) => {
    if (socket.readyState === WebSocket.OPEN) {
      try {
        socket.send(JSON.stringify(payload));
      } catch {}
    }
  };

  const cleanup = (reason?: string) => {
    if (closed) return;
    closed = true;
    clearPlayback();
    try {
      processor.disconnect();
      micSource.disconnect();
      silentGain.disconnect();
    } catch {}
    for (const track of stream.getTracks()) track.stop();
    try {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'end' }));
      }
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
        socket.close();
      }
    } catch {}
    void audio.close().catch(() => {});
    callbacks.onLevel(0);
    callbacks.onClosed(reason);
  };

  socket.onopen = () => {
    if (closed) return;
    sendControl({ type: 'hello', inputSampleRate: TARGET_INPUT_RATE });
  };

  socket.onmessage = (event) => {
    if (closed) return;
    if (typeof event.data === 'string') {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(event.data) as Record<string, unknown>;
      } catch {
        return;
      }
      const type = msg.type;
      if (type === 'session.ready') {
        if (typeof msg.outputSampleRate === 'number' && msg.outputSampleRate >= 8000) {
          outputSampleRate = msg.outputSampleRate;
        }
        callbacks.onReady({
          engine: String(msg.engine ?? 'realtime'),
          model: String(msg.model ?? ''),
          voice: String(msg.voice ?? ''),
        });
      } else if (
        type === 'phase' &&
        (msg.phase === 'connecting' ||
          msg.phase === 'listening' ||
          msg.phase === 'thinking' ||
          msg.phase === 'speaking')
      ) {
        callbacks.onPhase(msg.phase);
      } else if (type === 'audio.clear') {
        clearPlayback();
      } else if (type === 'transcript.user' && typeof msg.text === 'string') {
        callbacks.onUserTranscript(msg.text, Boolean(msg.final));
      } else if (type === 'transcript.assistant' && typeof msg.text === 'string') {
        callbacks.onAssistantTranscript(msg.text, Boolean(msg.final));
      } else if (type === 'tool.status') {
        callbacks.onToolStatus(typeof msg.label === 'string' ? msg.label : null);
      } else if (type === 'call.end') {
        callbacks.onToolStatus('Ending call…');
      } else if (type === 'error' && typeof msg.message === 'string') {
        if (msg.fatal) fail(msg.message);
        else callbacks.onError(msg.message, false);
      }
      return;
    }

    if (!(event.data instanceof ArrayBuffer) || event.data.byteLength < 2) return;
    const pcm = new Int16Array(event.data);
    const buffer = audio.createBuffer(1, pcm.length, outputSampleRate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < pcm.length; i += 1) {
      channel[i] = pcm[i]! / 32768;
    }
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.connect(audio.destination);
    scheduledSources.add(source);
    source.onended = () => {
      scheduledSources.delete(source);
    };
    const startAt = Math.max(audio.currentTime + 0.015, nextPlayTime);
    source.start(startAt);
    nextPlayTime = startAt + buffer.duration;
  };

  socket.onerror = () => fail('Live voice connection was interrupted.');
  socket.onclose = (ev) => {
    if (ev.code !== 1000) fail('The call dropped.');
    cleanup(ev.reason || undefined);
  };

  return {
    commit: () => sendControl({ type: 'commit' }),
    bargeIn: () => {
      clearPlayback();
      sendControl({ type: 'barge_in' });
    },
    setMuted: (next) => {
      muted = next;
      sendControl({ type: 'mute', muted: next });
    },
    stop: () => cleanup(),
  };
}
