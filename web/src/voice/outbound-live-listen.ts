export type LiveListenState = 'connecting' | 'live' | 'closed' | 'error';

export type LiveListenHandle = {
  stop: () => void;
};

export function outboundCallListenSocketUrl(callId: string): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/api/v1/phone/calls/${encodeURIComponent(callId)}/listen/ws`;
}

export function startLiveListen(
  callId: string,
  callbacks: {
    onState: (state: LiveListenState, detail?: string) => void;
  },
): LiveListenHandle {
  let closed = false;
  let sampleRate = 16_000;
  let channels = 2;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const audio = new AudioCtx();
  let nextTime = audio.currentTime;
  const socket = new WebSocket(outboundCallListenSocketUrl(callId));
  socket.binaryType = 'arraybuffer';
  callbacks.onState('connecting');

  const cleanup = (state: LiveListenState, detail?: string) => {
    if (closed) return;
    closed = true;
    try {
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
        socket.close();
      }
    } catch {}
    void audio.close().catch(() => {});
    callbacks.onState(state, detail);
  };

  socket.onopen = () => {
    if (closed) return;
    void audio.resume().catch(() => {});
    callbacks.onState('live');
  };

  socket.onmessage = (event) => {
    if (closed) return;
    if (typeof event.data === 'string') {
      try {
        const meta = JSON.parse(event.data) as {
          type?: string;
          sampleRate?: number;
          channels?: number;
        };
        if (typeof meta.sampleRate === 'number' && meta.sampleRate >= 8000) {
          sampleRate = meta.sampleRate;
        }
        if (typeof meta.channels === 'number' && (meta.channels === 1 || meta.channels === 2)) {
          channels = meta.channels;
        }
      } catch {}
      return;
    }
    if (!(event.data instanceof ArrayBuffer) || event.data.byteLength < 2) return;
    const pcm = new Int16Array(event.data);
    const frameCount = Math.floor(pcm.length / channels);
    if (frameCount <= 0) return;
    const buffer = audio.createBuffer(channels, frameCount, sampleRate);
    for (let ch = 0; ch < channels; ch += 1) {
      const target = buffer.getChannelData(ch);
      for (let i = 0; i < frameCount; i += 1) {
        target[i] = pcm[i * channels + ch]! / 32768;
      }
    }
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.connect(audio.destination);
    const startAt = Math.max(audio.currentTime + 0.02, nextTime);
    source.start(startAt);
    nextTime = startAt + buffer.duration;
  };

  socket.onerror = () => cleanup('error', 'Live audio connection interrupted.');
  socket.onclose = (ev) =>
    cleanup('closed', ev.reason || (ev.code === 1000 ? 'Live listen ended.' : undefined));

  return {
    stop: () => cleanup('closed'),
  };
}
