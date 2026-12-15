import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import WebSocket from 'ws';
import { enrollWithCode } from './enroll.ts';
import { validName } from './names.ts';
import { createTailnetLookup, isTailnetHost } from './tailnet-lookup.ts';
import type { LookupFunction } from 'node:net';
import type { WorkerAgent } from '../agent.ts';
import type { AdvertiseMessage, ReceivedMessage } from './messages.ts';
import type { StoredCredentials } from './state.ts';

export const COORDINATOR_SILENCE_MS = 40_000;

type ConnectionState = {
  issue: string | null;
  dnsNotice: string | null;
  lookup?: LookupFunction;
};

const connectionStates = new WeakMap<WorkerAgent, ConnectionState>();

function stateFor(agent: WorkerAgent, hostname: string): ConnectionState {
  let state = connectionStates.get(agent);
  if (!state) {
    state = { issue: null, dnsNotice: null };
    if (isTailnetHost(hostname)) {
      state.lookup = createTailnetLookup({
        onFallback: ({ hostname: target, osAddresses, tailnetAddresses }) => {
          const observed = osAddresses.length ? osAddresses.join(', ') : 'none';
          const line = `${agent.config.name}: OS DNS resolved ${target} to non-tailnet address(es) (${observed}); using Tailscale MagicDNS (${tailnetAddresses.join(', ')}).`;
          if (state!.dnsNotice !== line) {
            state!.dnsNotice = line;
            agent.log.error?.(line);
          }
        },
      });
    }
    connectionStates.set(agent, state);
  }
  return state;
}

export async function start(agent: WorkerAgent, { enroll }: { enroll?: string } = {}) {
  const credentialPath = resolve(agent.config.stateDir, 'credentials.json');
  if (existsSync(credentialPath)) {
    if (lstatSync(credentialPath).isSymbolicLink())
      throw new Error('Credential file cannot be a symlink');
    agent.credentials = JSON.parse(readFileSync(credentialPath, 'utf8')) as StoredCredentials;
    if (agent.credentials.coordinatorUrl !== agent.config.coordinatorUrl)
      throw new Error('Stored credentials belong to another coordinator');
    if (enroll)
      throw new Error('Worker is already enrolled; do not consume another enrollment code');
  } else {
    if (typeof enroll !== 'string' || !enroll || enroll.length > 200)
      throw new Error('First start requires --enroll <code>');
    agent.credentials = await enrollWithCode({
      coordinatorUrl: agent.config.coordinatorUrl,
      name: agent.config.name,
      stateDir: agent.config.stateDir,
      code: enroll,
      fetchImpl: agent.fetchImpl,
    });
  }
  if (
    !validName(agent.credentials.workerId) ||
    typeof agent.credentials.token !== 'string' ||
    !agent.credentials.token ||
    agent.credentials.token.length > 4096
  )
    throw new Error('Invalid stored worker credentials');
  agent.connect();
}

export function connect(agent: WorkerAgent) {
  if (agent.closed) return;
  const url = new URL('/api/worker/connect', agent.config.coordinatorUrl);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('workerId', (agent.credentials as StoredCredentials).workerId);
  const state = stateFor(agent, url.hostname);
  const reportIssue = (line: string) => {
    if (state.issue === line) return;
    state.issue = line;
    agent.log.error?.(line);
  };
  const socket = new agent.WebSocketImpl(url, {
    headers: { Authorization: `Bearer ${(agent.credentials as StoredCredentials).token}` },
    maxPayload: 512 * 1024,
    handshakeTimeout: 10000,
    followRedirects: false,
    ...(state.lookup ? { lookup: state.lookup } : {}),
  });
  agent.socket = socket;
  let heartbeatBusy = false;
  let unauthorized = false;
  let silenced = false;
  let unexpectedResponse = false;
  const advertise: (type: AdvertiseMessage['type']) => Promise<void> = async (type) => {
    if (heartbeatBusy) return;
    heartbeatBusy = true;
    try {
      const inventory = await agent.inventory();
      if (!agent.closed && agent.socket === socket && socket.readyState === WebSocket.OPEN) {
        agent.send({ type, version: 1, inventory });
        if (type === 'hello') agent.replay();
      }
    } catch {
      socket.terminate();
    } finally {
      heartbeatBusy = false;
    }
  };
  socket.on('open', () => {
    if (state.issue) {
      agent.log.log?.(`${agent.config.name}: reconnected to ${url.host}.`);
      state.issue = null;
    }
    agent.retryMs = 500;
    void advertise('hello');
    agent.heartbeat = setInterval(() => {
      void advertise('heartbeat');
    }, 10000);
  });
  let lastHeard = 0;
  let silenceTimer: NodeJS.Timeout | null = null;
  const hear = () => {
    lastHeard = Date.now();
  };
  const checkSilence = () =>
    setImmediate(() => {
      silenceTimer = null;
      if (agent.closed || agent.socket !== socket || socket.readyState !== WebSocket.OPEN) return;
      const quiet = Date.now() - lastHeard;
      if (quiet < agent.coordinatorSilenceMs) {
        silenceTimer = setTimeout(checkSilence, agent.coordinatorSilenceMs - quiet);
        return;
      }
      silenced = true;
      agent.log.error?.(`The coordinator sent nothing for ${quiet / 1000} s. Reconnecting.`);
      socket.terminate();
    });
  socket.on('ping', () => {
    hear();
    silenceTimer ??= setTimeout(checkSilence, agent.coordinatorSilenceMs);
  });
  socket.on('message', (data) => {
    hear();
    if (agent.socket !== socket) return;
    let message: ReceivedMessage;
    try {
      message = JSON.parse(data.toString());
    } catch {
      socket.close(1003, 'Invalid JSON');
      return;
    }
    void agent.handleMessage(message, socket).catch(() => {
      agent.active?.controller.abort();
      socket.terminate();
    });
  });
  socket.on('unexpected-response', (_request, response) => {
    unexpectedResponse = true;
    unauthorized = [401, 403].includes(response.statusCode);
    if (unauthorized) agent.active?.controller.abort();
    reportIssue(
      `${agent.config.name}: coordinator rejected connection with HTTP ${response.statusCode} (${url.host}).`,
    );
    response.resume();
    socket.terminate();
  });
  socket.on('error', (error) => {
    if (agent.closed || agent.socket !== socket || silenced || unexpectedResponse) return;
    const detail = error instanceof Error ? error.message : String(error);
    reportIssue(`${agent.config.name}: coordinator connection failed (${url.host}): ${detail}`);
  });
  socket.on('close', (code) => {
    agent.fileInputs.drop(socket);
    clearInterval(agent.heartbeat);
    clearTimeout(silenceTimer as NodeJS.Timeout | undefined);
    if (agent.closed || agent.socket !== socket) return;
    agent.socket = null;
    if (unauthorized || [1008, 4001, 4003, 4401, 4403].includes(code)) {
      if (!unauthorized)
        reportIssue(
          `${agent.config.name}: coordinator closed connection (${code}); not reconnecting.`,
        );
      agent.active?.controller.abort();
      return;
    }
    agent.reconnectTimer = setTimeout(() => agent.connect(), agent.retryMs);
    agent.retryMs = Math.min(10000, agent.retryMs * 2);
  });
}
