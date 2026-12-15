import { ComputerError, validateAction } from './manager.ts';
import { shellOutcome } from './shell-outcome.ts';
import type { ComputerAction } from './manager.ts';

type E2BLifecycle = { onTimeout?: string; autoResume?: boolean };
export type E2BInfo = {
  id: string;
  state: string;
  labels: Record<string, string>;
  lifecycle: E2BLifecycle | undefined;
  envdVersion: string | undefined;
  startedAt: number | undefined;
};
export type E2BSnapshot = { id: string; name: string };
type SandboxRecord = {
  sandboxId: string;
  state: string;
  metadata?: Record<string, string>;
  lifecycle?: E2BLifecycle;
  envdVersion?: string;
  startedAt?: unknown;
};
type SdkPages<Item> = { hasNext: boolean; nextItems(): Promise<Item[]> };
type SdkOptions = Record<string, unknown>;
type DesktopSandbox = {
  sandboxId: string;
  screenshot(): Promise<unknown>;
  moveMouse(x: number, y: number): Promise<unknown>;
  leftClick(): Promise<unknown>;
  rightClick(): Promise<unknown>;
  middleClick(): Promise<unknown>;
  write(text: string, options: { chunkSize: number; delayInMs: number }): Promise<unknown>;
  press(keys: string[]): Promise<unknown>;
  scroll(direction: 'up' | 'down', ticks: number): Promise<unknown>;
  commands: {
    run(
      command: string,
      options: { timeoutMs: number; requestTimeoutMs: number },
    ): Promise<{ exitCode: number; stdout?: string }>;
  };
};
type DesktopClass = {
  create(template: string, options: SdkOptions): Promise<DesktopSandbox>;
  connect(id: string, options: SdkOptions): Promise<DesktopSandbox>;
  getInfo(id: string, options: SdkOptions): Promise<SandboxRecord>;
  list(options: SdkOptions): SdkPages<SandboxRecord>;
  pause(id: string, options: SdkOptions): Promise<unknown>;
  setTimeout(id: string, timeoutMs: number, options: SdkOptions): Promise<unknown>;
  createSnapshot(id: string, options: SdkOptions): Promise<{ snapshotId: string }>;
  listSnapshots(options: SdkOptions): SdkPages<{ snapshotId: string; names?: string[] }>;
};
type E2BModule = { Sandbox: DesktopClass };
type SdkFailure = { name?: string; statusCode?: number; exitCode: number; stdout?: string };
export type E2BProviderOptions = {
  apiKey?: string;
  template?: string;
  loadSDK?: () => Promise<E2BModule>;
  now?: () => number;
};

const quote = (value: string) => `'${value.replaceAll("'", "'\"'\"'")}'`;
const MAX_OUTPUT = 65_536;

export const E2B_MICROS_PER_SECOND = 46;

export class E2BProvider {
  declare apiKey: string | undefined;
  declare template: string;
  declare loadSDK: () => Promise<E2BModule>;
  declare now: () => number;
  declare handles: Map<string, DesktopSandbox>;
  declare module: E2BModule | undefined;

  constructor({
    apiKey,
    template = 'desktop',
    loadSDK = () => import('@e2b/desktop') as unknown as Promise<E2BModule>,
    now = Date.now,
  }: E2BProviderOptions = {}) {
    if (typeof template !== 'string' || !template.trim() || template.length > 200)
      throw new ComputerError('invalid_template');
    this.apiKey = apiKey;
    this.template = template;
    this.loadSDK = loadSDK;
    this.now = now;
    this.handles = new Map();
  }
  billing = { source: 'cloud_computer', microsPerSecond: E2B_MICROS_PER_SECOND };
  async sdk(): Promise<DesktopClass> {
    if (!this.apiKey) throw new ComputerError('e2b_api_key_required');
    this.module ??= await this.loadSDK();
    const Desktop = this.module.Sandbox;
    if (
      !Desktop?.create ||
      !Desktop?.connect ||
      !Desktop?.createSnapshot ||
      !Desktop?.listSnapshots
    ) {
      throw new ComputerError('unsupported_e2b_sdk');
    }
    return Desktop;
  }
  options(deadline: number = this.now() + 30_000) {
    const requestTimeoutMs = Math.min(30_000, deadline - this.now());
    if (requestTimeoutMs < 1) throw new ComputerError('deadline_exceeded');
    return {
      apiKey: this.apiKey,
      requestTimeoutMs,
      retries: 0,
      signal: AbortSignal.timeout(Math.ceil(requestTimeoutMs)),
    };
  }
  info(result: SandboxRecord): E2BInfo {
    return {
      id: result.sandboxId,
      state: result.state,
      labels: { ...result.metadata },
      lifecycle: result.lifecycle,
      envdVersion: result.envdVersion,
      startedAt: result.startedAt instanceof Date ? result.startedAt.getTime() : undefined,
    };
  }
  async create({
    operationId,
    labels,
    checkpointId,
    timeoutMs,
    deadline,
  }: {
    operationId: string;
    labels: Record<string, string>;
    checkpointId?: string | null;
    timeoutMs: number;
    deadline?: number;
  }): Promise<E2BInfo | null> {
    const Desktop = await this.sdk();
    const options = {
      ...this.options(deadline),
      idempotencyKey: operationId,
      metadata: { ...labels },
      timeoutMs,
      lifecycle: { onTimeout: 'pause', autoResume: false },
      network: { allowPublicTraffic: false },
      resolution: [1024, 768],
    };
    let sandbox: DesktopSandbox;
    if (checkpointId) {
      const Base: Partial<Pick<DesktopClass, 'create'>> | null = Object.getPrototypeOf(Desktop);
      if (!Base?.create || Base.create === Desktop.create)
        throw new ComputerError('unsupported_e2b_snapshot_constructor');
      sandbox = await Base.create.call(Desktop, checkpointId, options);
    } else {
      sandbox = await Desktop.create(this.template, options);
    }
    this.handles.set(sandbox.sandboxId, sandbox);
    return this.inspect(sandbox.sandboxId);
  }
  async resume(
    id: string,
    { timeoutMs, deadline }: { timeoutMs: number; deadline?: number },
  ): Promise<E2BInfo | null> {
    const Desktop = await this.sdk();
    const before = await this.inspect(id);
    if (!before) throw new ComputerError('sandbox_missing_no_blank_replacement');
    this.requireLifecycle(before);
    const sandbox = await Desktop.connect(id, {
      ...this.options(deadline),
      timeoutMs,
      onResume: 'restore',
    });
    this.handles.set(id, sandbox);
    await this.setTimeout(id, timeoutMs, { deadline });
    return this.inspect(id);
  }
  requireLifecycle(info: E2BInfo): void {
    if (info.lifecycle?.onTimeout !== 'pause' || info.lifecycle?.autoResume !== false) {
      throw new ComputerError('unsafe_provider_lifecycle');
    }
  }
  async inspect(id: string): Promise<E2BInfo | null> {
    const Desktop = await this.sdk();
    try {
      return this.info(await Desktop.getInfo(id, this.options()));
    } catch (error) {
      if (
        (error as SdkFailure).name === 'SandboxNotFoundError' ||
        (error as SdkFailure).statusCode === 404
      )
        return null;
      throw new ComputerError('e2b_inspect_failed');
    }
  }
  async list({ labels }: { labels: Record<string, string> }): Promise<E2BInfo[]> {
    const Desktop = await this.sdk();
    const pages = Desktop.list({
      ...this.options(),
      query: { state: ['running', 'paused'], metadata: { ...labels } },
    });
    const results: E2BInfo[] = [];
    while (pages.hasNext) {
      const items = await pages.nextItems();
      results.push(...items.map((item) => this.info(item)));
      if (results.length > 1000) throw new ComputerError('e2b_inventory_limit');
    }
    return results;
  }
  async pause(id: string, { deadline }: { deadline?: number } = {}): Promise<void> {
    const Desktop = await this.sdk();
    await Desktop.pause(id, { ...this.options(deadline), mode: 'full' });
    this.handles.delete(id);
  }
  async setTimeout(
    id: string,
    timeoutMs: number,
    { deadline }: { deadline?: number } = {},
  ): Promise<void> {
    const Desktop = await this.sdk();
    await Desktop.setTimeout(id, Math.max(1000, Math.floor(timeoutMs)), this.options(deadline));
  }
  async snapshot(
    id: string,
    { name, deadline }: { name: string; deadline?: number },
  ): Promise<E2BSnapshot> {
    const Desktop = await this.sdk();
    const result = await Desktop.createSnapshot(id, {
      ...this.options(deadline),
      name,
      mode: 'full',
    });
    return { id: result.snapshotId, name };
  }
  async listSnapshots({
    sourceId,
    name,
  }: {
    sourceId: string;
    name: string;
  }): Promise<E2BSnapshot[]> {
    const Desktop = await this.sdk();
    const pages = Desktop.listSnapshots({ ...this.options(), sandboxId: sourceId, name });
    const results: E2BSnapshot[] = [];
    while (pages.hasNext) {
      for (const item of await pages.nextItems()) {
        const matches = item.names?.some(
          (full) => (full.split('/').at(-1) as string).split(':')[0] === name,
        );
        if (matches) results.push({ id: item.snapshotId, name });
      }
      if (results.length > 1000) throw new ComputerError('e2b_snapshot_inventory_limit');
    }
    return results;
  }
  async handle(id: string, deadline?: number): Promise<DesktopSandbox> {
    if (this.handles.has(id)) return this.handles.get(id) as DesktopSandbox;
    const Desktop = await this.sdk();
    const info = await this.inspect(id);
    if (!info || info.state !== 'running') throw new ComputerError('sandbox_not_running');
    this.requireLifecycle(info);
    const sandbox = await Desktop.connect(id, {
      ...this.options(deadline),
      timeoutMs: 1000,
      onResume: 'restore',
    });
    this.handles.set(id, sandbox);
    return sandbox;
  }
  async validate(id: string, { deadline }: { deadline: number }): Promise<{ ready: true }> {
    const info = await this.inspect(id);
    if (info?.state !== 'running') throw new ComputerError('desktop_not_running');
    this.requireLifecycle(info);
    const version = (info.envdVersion ?? '').replace(/^v/, '').split('.').map(Number);
    if (!(version[0]! > 0 || (version[0] === 0 && version[1]! >= 5)))
      throw new ComputerError('envd_0_5_required');
    const sandbox = await this.handle(id, deadline);
    const result = await sandbox.commands.run(
      'xdpyinfo -display :0 >/dev/null && pgrep -x xfce4-session >/dev/null',
      {
        timeoutMs: Math.min(10_000, deadline - this.now()),
        requestTimeoutMs: Math.min(10_000, deadline - this.now()),
      },
    );
    if (result.exitCode !== 0) throw new ComputerError('desktop_processes_missing');
    return { ready: true };
  }
  async act(id: string, action: unknown, { deadline }: { deadline: number }) {
    const a: ComputerAction = validateAction(action);
    const sandbox = await this.handle(id, deadline);
    const timeoutMs = Math.max(
      1,
      Math.min((a as { timeoutMs?: number }).timeoutMs ?? 30_000, deadline - this.now()),
    );
    switch (a.type) {
      case 'screenshot': {
        const bytes = await sandbox.screenshot();
        if (!(bytes instanceof Uint8Array) || bytes.byteLength > 8 * 1024 * 1024)
          throw new ComputerError('invalid_screenshot');
        return { mimeType: 'image/png', data: Buffer.from(bytes).toString('base64') };
      }
      case 'click':
        await sandbox.moveMouse(a.x, a.y);
        await sandbox[
          ({ left: 'leftClick', right: 'rightClick', middle: 'middleClick' } as const)[a.button]
        ]();
        break;
      case 'type':
        await sandbox.write(a.text, { chunkSize: 256, delayInMs: 0 });
        break;
      case 'press':
        await sandbox.press(a.keys);
        break;
      case 'scroll':
        await sandbox.scroll(a.direction, a.ticks);
        break;
      case 'shell': {
        const seconds = Math.max(0.001, (timeoutMs - Math.min(2000, timeoutMs / 10)) / 1000);
        const command = `bash -o pipefail -c ${quote(`timeout --signal=TERM --kill-after=1s ${seconds}s bash -lc ${quote(a.command)} 2>&1 | head -c ${MAX_OUTPUT}`)}`;
        try {
          const result = await sandbox.commands.run(command, {
            timeoutMs,
            requestTimeoutMs: timeoutMs,
          });
          return shellOutcome({
            exitCode: result.exitCode,
            output: (result.stdout ?? '').slice(0, MAX_OUTPUT),
            truncatedAtBytes: MAX_OUTPUT,
          });
        } catch (error) {
          if (
            (error as SdkFailure).name === 'CommandExitError' &&
            Number.isInteger((error as SdkFailure).exitCode)
          ) {
            return shellOutcome({
              exitCode: (error as SdkFailure).exitCode,
              output: ((error as SdkFailure).stdout ?? '').slice(0, MAX_OUTPUT),
              truncatedAtBytes: MAX_OUTPUT,
            });
          }
          throw new ComputerError('e2b_command_outcome_unknown');
        }
      }
    }
    return { ok: true };
  }
  close(): void {
    this.handles.clear();
  }
}
