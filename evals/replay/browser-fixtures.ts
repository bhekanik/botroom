import { EventEmitter } from 'node:events';
import { readTabs } from '../../workers/browser-tabs.ts';
import {
  BROWSER_TABS_CAPABILITY,
  BROWSER_TABS_METADATA_CAPABILITY,
} from '../../workers/protocol/browser-tabs.ts';
import type { TabsJobRequest, TabsReadOptions } from '../../workers/browser-tabs.ts';
import type { createRuntime } from '../../server/runtime/index.ts';
import type { ComputerAction } from '../../server/computers/index.ts';
import type { WorkerMessage } from '../../server/execution/index.ts';

type Runtime = Awaited<ReturnType<typeof createRuntime>>;
export type FixtureForm = {
  fields: Record<string, RegExp>;
  submit: RegExp;
  after(values: Record<string, string>): FixturePage;
};
export type FixturePage = { title: string; text: string; form?: FixtureForm };
export type FixtureTab = { url: string; title: string };
type MacFrame = {
  type: string;
  generation: number;
  job: TabsJobRequest & { id: string; hosts: string[] };
};
type FormStep =
  | { op: 'fill'; field: string; text: string }
  | { op: 'click'; values: Record<string, string> };

export function fakeOwnBrowser(pages: Record<string, FixturePage>) {
  const opened: string[] = [],
    shell: string[] = [],
    steps: FormStep[] = [];
  const values: Record<string, string> = {};
  const fieldFor = (target: string) =>
    Object.entries(current?.form?.fields ?? {}).find(([, pattern]) => pattern.test(target))?.[0] ??
    null;
  const isSubmit = (target: string) => current?.form?.submit?.test(target) === true;
  let current: (FixturePage & { url: string }) | null = null;
  let machine: { id: string; state: string; labels: Record<string, string> } | null = null;
  const provider = {
    async list() {
      return machine ? [machine] : [];
    },
    async create({ labels }: { labels: Record<string, string> }) {
      machine = { id: 'vm-1', state: 'running', labels };
      return machine;
    },
    async inspect() {
      return machine ?? { id: 'vm-1', state: 'running' };
    },
    async validate() {},
    async setTimeout() {},
    async resume() {
      return machine;
    },
    async pause() {},
    async snapshot() {
      return { id: 'snap' };
    },
    egressBoundary() {
      return { grantsOnly: true, browserDoor: true, publicWeb: true };
    },
    async act(_id: string | null, action: ComputerAction) {
      if (action.type === 'shell') {
        shell.push(action.command);
        return { exitCode: 0, stdout: '1204', stderr: '' };
      }
      if (action.type !== 'browse')
        return { ok: false, error: 'The fixture computer only has a browser and a shell.' };
      if (action.op === 'open') {
        opened.push(action.url);
        const page = pages[action.url];
        if (!page) return { ok: false, op: 'open', error: 'browse_navigation_failed' };
        current = { url: action.url, ...page };
        return { ok: true, op: 'open', url: current.url, title: current.title };
      }
      if (action.op === 'read')
        return current
          ? {
              ok: true,
              op: 'read',
              url: current.url,
              title: current.title,
              text: current.text,
              truncated: false,
            }
          : { ok: false, op: 'read', error: 'browse_no_page' };
      if (!current?.form)
        return { ok: false, op: action.op, error: 'The fixture browser only opens and reads.' };
      const fields = Object.keys(current.form.fields);
      if (action.op === 'locate') {
        const control =
          action.step === 'fill'
            ? fieldFor(action.target)
            : isSubmit(action.target)
              ? 'button'
              : null;
        return {
          ok: true,
          op: 'locate',
          url: current.url,
          title: current.title,
          control: control ? `${control}:${action.target}` : null,
          fields,
        };
      }
      if (action.op === 'fill') {
        const entries = action.fields?.length
          ? action.fields
          : action.target !== undefined && action.text !== undefined
            ? [{ target: action.target, text: action.text }]
            : [];
        if (entries.length === 0)
          return { ok: false, op: 'fill', error: 'fill requires target and text, or fields.' };
        for (const entry of entries) {
          const field = fieldFor(entry.target);
          if (!field) return { ok: false, op: 'fill', error: `No field matches ${entry.target}.` };
          values[field] = entry.text;
          steps.push({ op: 'fill', field, text: entry.text });
        }
        return { ok: true, op: 'fill', url: current.url, title: current.title };
      }
      if (action.op === 'click') {
        if (!isSubmit(action.target))
          return { ok: false, op: 'click', error: `No button matches ${action.target}.` };
        steps.push({ op: 'click', values: { ...values } });
        current = { url: current.url, ...current.form.after({ ...values }) };
        return { ok: true, op: 'click', url: current.url, title: current.title };
      }
      return { ok: false, op: action.op, error: 'The fixture browser cannot do that.' };
    },
  };
  return { provider, opened, shell, steps };
}

export const cloudConfig = () => ({
  enabled: true,
  apiKey: 'replay-not-a-real-key',
  budgetMinutes: 100,
  allowedBots: [],
});

class FakeMacSocket extends EventEmitter {
  readyState = 1;
  declare onExecute: (frame: MacFrame) => unknown;
  constructor(onExecute: (frame: MacFrame) => unknown) {
    super();
    this.onExecute = onExecute;
  }
  send(message: string) {
    const parsed = JSON.parse(message) as MacFrame;
    if (parsed.type === 'execute') queueMicrotask(() => this.onExecute(parsed));
  }
  close() {
    this.readyState = 3;
    this.emit('close');
  }
}

export function attachFakeMac(runtime: Runtime, tabs: FixtureTab[]) {
  const { execution } = runtime;
  const jobs: MacFrame['job'][] = [];
  const { code } = execution.createEnrollment({
    capabilities: ['tool:browser_tabs'],
    botIds: ['*'],
    access: 'off',
    account: 'owner',
  });
  const mac = execution.enroll({ code, name: 'Fixture MacBook' });
  const run: NonNullable<TabsReadOptions['run']> = async (_binary, args) => ({
    exitCode: 0,
    signal: null,
    reason: null,
    error: null,
    truncated: false,
    stderr: '',
    stdout: JSON.stringify(
      args.at(-1)?.includes('Google Chrome')
        ? { running: true, tabs }
        : { running: false, tabs: [] },
    ),
  });
  execution.attach(
    mac.workerId,
    new FakeMacSocket(async (frame) => {
      jobs.push(frame.job);
      const result = await readTabs(frame.job, { run, available: () => true });
      execution.receive(mac.workerId, {
        type: 'complete',
        jobId: frame.job.id,
        generation: frame.generation,
        status: 'completed',
        result,
      } as WorkerMessage);
    }),
  );
  execution.receive(mac.workerId, {
    type: 'hello',
    version: 1,
    inventory: {
      capabilities: [BROWSER_TABS_CAPABILITY, BROWSER_TABS_METADATA_CAPABILITY],
      platform: 'darwin',
      resources: { freeMemory: 100 },
    },
  } as WorkerMessage);
  return { jobs };
}

export function attachFakeShellMac(runtime: Runtime) {
  const { execution } = runtime;
  const jobs: MacFrame['job'][] = [];
  const { code } = execution.createEnrollment({
    capabilities: ['exec:general'],
    botIds: ['*'],
    access: 'full',
    account: 'owner',
  });
  const mac = execution.enroll({ code, name: 'Fixture MacBook' });
  execution.attach(
    mac.workerId,
    new FakeMacSocket((frame) => {
      jobs.push(frame.job);
      execution.receive(mac.workerId, {
        type: 'complete',
        jobId: frame.job.id,
        generation: frame.generation,
        status: 'completed',
        result: { exitCode: 0, output: '1204' },
      } as WorkerMessage);
    }),
  );
  execution.receive(mac.workerId, {
    type: 'hello',
    version: 1,
    inventory: {
      capabilities: ['exec:general'],
      platform: 'darwin',
      resources: { freeMemory: 100 },
    },
  } as WorkerMessage);
  return { jobs };
}
