import { randomUUID } from 'node:crypto';

import type { DatabaseSync } from 'node:sqlite';

import type { Milliseconds } from './model-ref.ts';

import type {
  SignInStatus,
  SignInEvent,
  SignInRuntime,
  RefreshResult,
  SignInFlow,
  SignInStatusView,
  SignInPrompt,
  PromptAnswered,
} from './subscription-types.ts';

export const SIGN_IN_FLOW_EDGES: Readonly<
  Record<SignInStatus, Readonly<Partial<Record<SignInEvent, SignInStatus>>>>
> = Object.freeze({
  pending: Object.freeze({
    saved: 'finishing',
    cancel: 'cancelled',
    expire: 'expired',
    fail: 'failed',
  }),
  finishing: Object.freeze({ refreshed: 'completed', fail: 'failed' }),
  cancelled: Object.freeze({ saved: 'finishing' }),
  expired: Object.freeze({ saved: 'finishing' }),
  completed: Object.freeze({}),
  failed: Object.freeze({}),
});

export class Subscriptions {
  declare models: SignInRuntime;
  declare refresh: () => Promise<RefreshResult>;
  declare timeoutMs: Milliseconds;
  declare changed: () => void;
  declare deviceId: string;
  declare flow?: SignInFlow;
  declare closed?: boolean;

  constructor(
    models: SignInRuntime,
    db: DatabaseSync,
    refresh: () => Promise<RefreshResult>,
    {
      timeoutMs = 5 * 60_000,
      changed = () => {},
    }: { timeoutMs?: Milliseconds; changed?: () => void } = {},
  ) {
    this.models = models;
    this.refresh = refresh;
    this.timeoutMs = timeoutMs;
    this.changed = changed;
    db.exec(
      'CREATE TABLE IF NOT EXISTS subscription_installation (id INTEGER PRIMARY KEY CHECK(id=1), deviceId TEXT NOT NULL)',
    );
    db.prepare('INSERT OR IGNORE INTO subscription_installation VALUES (1,?)').run(randomUUID());
    this.deviceId = (
      db.prepare('SELECT deviceId FROM subscription_installation WHERE id=1').get() as {
        deviceId: string;
      }
    ).deviceId;
  }
  status(): SignInStatusView {
    const flow = this.flow;
    return {
      provider: 'openai',
      method: 'chatgpt',
      flow: flow
        ? {
            id: flow.id,
            status: flow.status,
            expires: flow.expires,
            ...(flow.url ? { url: flow.url } : {}),
            ...(flow.prompt
              ? {
                  prompt: {
                    id: flow.prompt.id,
                    message:
                      'Paste the final callback URL only if sign-in does not finish automatically.',
                    placeholder: 'http://127.0.0.1:1455/auth/callback?...',
                  },
                }
              : {}),
            ...(flow.error ? { error: flow.error } : {}),
          }
        : null,
    };
  }
  start(): SignInStatusView {
    if (this.closed) throw new Error('Subscription sign-in is closed.');
    if (this.flow && !this.flow.settled) return this.status();
    const flow: SignInFlow = {
      id: randomUUID(),
      status: 'pending',
      expires: Date.now() + this.timeoutMs,
      controller: new AbortController(),
    };
    this.flow = flow;
    flow.timer = setTimeout(() => {
      flow.expired = true;
      this.cancel(flow.id);
    }, this.timeoutMs);
    flow.timer.unref();
    flow.done = this.login(flow);
    this.changed();
    return this.status();
  }
  step(flow: SignInFlow, event: SignInEvent): boolean {
    const next = SIGN_IN_FLOW_EDGES[flow.status]?.[event];
    if (!next) return false;
    flow.status = next;
    return true;
  }
  async login(flow: SignInFlow): Promise<void> {
    try {
      await this.models.login(
        'openai',
        'oauth',
        {
          signal: flow.controller.signal,
          notify: (event) => {
            if (flow.controller.signal.aborted || this.flow !== flow || flow.status !== 'pending')
              return;
            if (event.type === 'auth_url') {
              const url = new URL(event.url);
              if (
                url.origin !== 'https://auth.openai.com' ||
                url.pathname !== '/api/accounts/authorize' ||
                url.username ||
                url.password ||
                event.url.length > 8192
              )
                throw new Error('Unsupported sign-in URL');
              flow.url = url.href;
              this.changed();
            }
          },
          prompt: (prompt) => {
            if (prompt.type !== 'manual_code' || flow.prompt)
              return Promise.reject(new Error('Unsupported sign-in prompt'));
            const signal = prompt.signal
              ? AbortSignal.any([prompt.signal, flow.controller.signal])
              : flow.controller.signal;
            return new Promise<string>((resolve, reject) => {
              const pending: SignInPrompt = {
                id: randomUUID(),
                resolve: (value) => {
                  cleanup();
                  resolve(value);
                },
              };
              const abort = () => {
                cleanup();
                reject(new Error('Sign-in prompt cancelled'));
              };
              const cleanup = () => {
                signal.removeEventListener('abort', abort);
                if (flow.prompt === pending) {
                  delete flow.prompt;
                  this.changed();
                }
              };
              flow.prompt = pending;
              this.changed();
              signal.addEventListener('abort', abort, { once: true });
              if (signal.aborted) abort();
            });
          },
        },
        { agentName: 'Botroom', getDeviceId: () => this.deviceId },
      );
      this.step(flow, 'saved');
      delete flow.url;
      this.changed();
      await this.refresh();
      this.step(flow, 'refreshed');
    } catch {
      if (flow.controller.signal.aborted && flow.status !== 'finishing')
        this.step(flow, flow.expired ? 'expire' : 'cancel');
      else {
        flow.error =
          flow.status === 'finishing'
            ? 'Sign-in was saved, but models could not be refreshed. Refresh the connection or restart Botroom.'
            : 'ChatGPT sign-in did not complete. Check your plan and whether another login is using port 1455, then try again.';
        this.step(flow, 'fail');
      }
    } finally {
      clearTimeout(flow.timer);
      delete flow.url;
      flow.controller.abort();
      flow.settled = true;
      this.changed();
    }
  }
  respond({
    id,
    promptId,
    value,
  }: {
    id: string;
    promptId: string;
    value: string;
  }): PromptAnswered {
    const flow = this.flow;
    if (!flow || flow.id !== id || flow.status !== 'pending' || flow.prompt?.id !== promptId)
      throw new Error('This sign-in prompt is no longer active.');
    if (typeof value !== 'string' || value.length > 8192)
      throw new Error('Paste the final callback URL, not a password or API key.');
    let url: URL;
    try {
      url = new URL(value.trim());
    } catch {
      throw new Error('Paste the full callback URL from your browser.');
    }
    if (
      url.origin !== 'http://127.0.0.1:1455' ||
      url.pathname !== '/auth/callback' ||
      url.username ||
      url.password ||
      !url.searchParams.get('code') ||
      !url.searchParams.get('state') ||
      !url.searchParams.get('client_id')
    )
      throw new Error('Expected the ChatGPT callback URL with code, state and client_id.');
    flow.prompt.resolve(value.trim());
    return { submitted: true };
  }
  cancel(id: string): SignInStatusView {
    const flow = this.flow;
    if (!flow || flow.id !== id) throw new Error('Sign-in attempt not found.');
    if (this.step(flow, flow.expired ? 'expire' : 'cancel')) {
      flow.controller.abort();
      this.changed();
    }
    return this.status();
  }
  async close(): Promise<void> {
    this.closed = true;
    if (this.flow) {
      this.cancel(this.flow.id);
      await this.flow.done;
    }
  }
}
