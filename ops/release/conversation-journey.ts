import { spawn } from 'node:child_process';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const AGENT = 'botroom-release-journey/1';
const SCRIPT_TIMEOUT_MS = 10 * 60_000;

export class JourneyUnavailable extends Error {}

export interface ConversationResult {
  status: 'passed' | 'failed';
  seconds: number;
  steps: number;
  output: string;
  reason?: string;
  cleanup: string[];
}

export interface ConversationJourneyOptions {
  origin: string;
  email: string;
  password: string;
  script: string;
  botModel?: { provider: string; model: string };
  bash?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

type ApiBody = {
  error?: string | { message?: string };
  data?: { id?: string; token?: string };
} | null;
type ApiAnswer = { response: Response; body: ApiBody };

export async function runConversationJourney({
  origin,
  email,
  password,
  script,
  botModel,
  bash = 'bash',
  env = {},
  timeoutMs = SCRIPT_TIMEOUT_MS,
}: ConversationJourneyOptions): Promise<ConversationResult> {
  if (
    botModel !== undefined &&
    (!botModel ||
      typeof botModel.provider !== 'string' ||
      !botModel.provider.trim() ||
      typeof botModel.model !== 'string' ||
      !botModel.model.trim())
  )
    throw new JourneyUnavailable('botModel needs a provider and model for the release test bot');
  origin = origin.replace(/\/+$/, '');
  const started = Date.now();
  let cookie = '',
    botId: string | null = null,
    botName: string | null = null,
    tokenId: string | null | undefined = null,
    directory: string | null = null;
  const request = async (path: string, input?: unknown): Promise<ApiAnswer> => {
    const response = await fetch(origin + path, {
      method: input === undefined ? 'GET' : 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
      headers: {
        'User-Agent': AGENT,
        Origin: origin,
        ...(cookie ? { Cookie: cookie } : {}),
        ...(input === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(input === undefined ? {} : { body: JSON.stringify(input) }),
    });
    const text = await response.text();
    let body: ApiBody = null;
    try {
      body = text ? (JSON.parse(text) as ApiBody) : null;
    } catch {}
    return { response, body };
  };
  const unavailable = (what: string, { response, body }: ApiAnswer) =>
    new JourneyUnavailable(
      `${what}: HTTP ${response.status}${body?.error ? ` ${typeof body.error === 'string' ? body.error : body.error.message}` : ''}`,
    );
  const cleanup: string[] = [];
  try {
    const signIn = await request('/api/auth/sign-in/email', { email, password });
    if (!signIn.response.ok) throw unavailable('sign-in of the test account', signIn);
    cookie = signIn.response.headers
      .getSetCookie()
      .map((value) => value.split(';')[0])
      .join('; ');
    if (!cookie) throw new JourneyUnavailable('sign-in of the test account returned no session');
    botName = `Release journey ${randomUUID().slice(0, 8)}`;
    const bot = await request('/api/v1/bots', {
      name: botName,
      ...(botModel ? { provider: botModel.provider, model: botModel.model } : {}),
      instructions:
        'You answer in one short sentence. When a file is attached, read it and answer from it.',
    });
    if (!bot.response.ok || !bot.body?.data?.id) throw unavailable('making the throwaway bot', bot);
    botId = bot.body.data.id;
    const token = await request('/api/v1/tokens', {
      name: 'release journey',
      scopes: ['read', 'chat'],
      bots: [botId],
      hours: 1,
    });
    if (!token.response.ok || !token.body?.data?.token)
      throw unavailable('making the one-hour token', token);
    tokenId = token.body.data.id;
    directory = await mkdtemp(join(tmpdir(), 'botroom-journey-'));
    await chmod(directory, 0o700);
    const headerFile = join(directory, 'token.header');
    await writeFile(headerFile, `Authorization: Bearer ${token.body.data.token}\n`, {
      mode: 0o600,
    });

    const result = await new Promise<{ code: number | null; out: string }>((resolve) => {
      const child = spawn(bash, [script], {
        env: {
          PATH: process.env.PATH,
          HOME: directory!,
          ...env,
          BOTROOM_URL: origin,
          BOTROOM_HEADER_FILE: headerFile,
          BOTROOM_BOT: botId!,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      child.stdout.on('data', (chunk: Buffer) => {
        out += chunk;
      });
      child.stderr.on('data', (chunk: Buffer) => {
        out += chunk;
      });
      const timer = setTimeout(() => {
        out += '\nStopped: the journey outlasted its time.\n';
        child.kill('SIGKILL');
      }, timeoutMs);
      child.on('error', (error) => {
        clearTimeout(timer);
        resolve({ code: 127, out: `${out}${error.message}` });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code, out });
      });
    });
    const lines = result.out.split('\n').filter(Boolean);
    const steps = lines.filter((line) => /^\s*\d+\. /.test(line)).length;
    if (result.code === 69)
      throw new JourneyUnavailable(`the script could not start: ${lines.at(-1) ?? 'no output'}`);
    const base = {
      seconds: Math.round((Date.now() - started) / 1000),
      steps,
      output: lines.slice(-40).join('\n'),
    };
    return result.code === 0
      ? { status: 'passed', ...base, cleanup }
      : {
          status: 'failed',
          ...base,
          reason: lines.at(-1) ?? `the script exited ${result.code}`,
          cleanup,
        };
  } finally {
    if (tokenId)
      await request(`/api/v1/tokens/${tokenId}/revoke`, {}).then(
        (r) => {
          if (!r.response.ok) cleanup.push(`revoking the token: HTTP ${r.response.status}`);
        },
        (error: Error) => cleanup.push(`revoking the token: ${error.message}`),
      );
    if (botId)
      await request(`/api/v1/bots/${botId}/delete`, { confirmName: botName }).then(
        (r) => {
          if (!r.response.ok) cleanup.push(`deleting the throwaway bot: HTTP ${r.response.status}`);
        },
        (error: Error) => cleanup.push(`deleting the throwaway bot: ${error.message}`),
      );
    if (directory) await rm(directory, { recursive: true, force: true });
  }
}
