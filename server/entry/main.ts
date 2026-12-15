import type { Server } from 'node:http';
import { isIPv6 } from 'node:net';
import { readFile, mkdir, open } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createRuntime } from '../runtime/index.ts';
import { createAccess } from '../access/index.ts';
import type { Access } from '../access/index.ts';
import { deploymentConnection, deploymentOrigins } from '../http/index.ts';
import { acquireCoordinatorLock } from '../store/index.ts';
import { createHttpServer } from './http-server.ts';
import type { Runtime, Thrown } from './http-runtime.ts';

type ServerPhase = 'starting' | 'serving' | 'draining' | 'closed';
type Step = () => unknown;
type Steps = Record<string, Step>;
type StopOptions = {
  limitMs?: number;
  log?: (message: string) => void;
  exit?: (code: number) => void;
};

const STOP_LIMIT_MS = 20_000;

export const serverPhases = Object.freeze({
  listen: Object.freeze({ from: Object.freeze(['starting']), to: 'serving' }),
  stop: Object.freeze({ from: Object.freeze(['starting', 'serving']), to: 'draining' }),
  stopped: Object.freeze({ from: Object.freeze(['draining']), to: 'closed' }),
});
function stepServerPhase(
  phase: ServerPhase,
  event: string,
): { disposition: 'applied' | 'ignored' | 'refused'; phase: ServerPhase } {
  const rule = Object.hasOwn(serverPhases, event)
    ? serverPhases[event as keyof typeof serverPhases]
    : null;
  if (!rule) return { disposition: 'refused', phase };
  return rule.from.includes(phase)
    ? { disposition: 'applied', phase: rule.to }
    : { disposition: 'ignored', phase };
}

const STARTUP_STEPS = Object.freeze(['secret', 'access', 'runtime', 'listen', 'signals']);
const SHUTDOWN_STEPS = Object.freeze(
  (
    [
      ['runtime', 'the runtime to close'],
      ['connections', 'open connections to close'],
      ['access', 'sign-in storage to close'],
      ['lock', 'the coordinator lock to be released'],
    ] satisfies [string, string][]
  ).map((step) => Object.freeze(step)),
);

function ordered(names: readonly string[], actions: Steps, what: string): [string, Step][] {
  const keys = Object.keys(actions);
  if (
    keys.length !== names.length ||
    names.some((name, index) => keys[index] !== name || typeof actions[name] !== 'function')
  )
    throw new Error(`${what} must be exactly: ${names.join(', ')}.`);
  return names.map((name): [string, Step] => [name, actions[name]!]);
}
function shutdownSteps(actions: Steps): [string, Step][] {
  return ordered(
    SHUTDOWN_STEPS.map(([name]) => name),
    actions,
    'Shutdown steps',
  ).map(([name, step], index): [string, Step] => [SHUTDOWN_STEPS[index]![1], step]);
}
async function runStartup(actions: Steps) {
  for (const [, step] of ordered(STARTUP_STEPS, actions, 'Startup steps')) await step();
}

export async function stopWithin(
  steps: readonly (readonly [string, Step])[],
  {
    limitMs = STOP_LIMIT_MS,
    log = console.error,
    exit = (code) => process.exit(code),
  }: StopOptions = {},
) {
  let current = steps[0]?.[0];
  const timer = setTimeout(() => {
    log(
      `Stop took longer than ${limitMs / 1000} s, waiting for ${current}. Exiting without finishing it.`,
    );
    exit(1);
  }, limitMs);
  try {
    for (const [name, step] of steps) {
      current = name;
      await step();
    }
  } finally {
    clearTimeout(timer);
  }
}

export async function main() {
  process.on('unhandledRejection', (reason) =>
    console.error(
      `Unhandled rejection: ${reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)}`,
    ),
  );
  process.on('uncaughtException', (error) => {
    console.error(`Uncaught exception: ${error?.stack ?? error?.message ?? String(error)}`);
    process.exit(1);
  });
  const base = deploymentConnection();
  const connectionConfig = { ...base, ...deploymentOrigins(process.env, base.origin) };
  const { host, port, origin: publicOrigin } = connectionConfig;
  const directory = resolve(process.env.DATA_DIR || './data');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const lockPath = join(directory, 'coordinator.lock');
  const lock = await acquireCoordinatorLock(lockPath);
  let runtime: Runtime | undefined,
    server: Server | undefined,
    access: Access | undefined,
    phase: ServerPhase = 'starting';
  async function shutdown() {
    const stop = stepServerPhase(phase, 'stop');
    if (stop.disposition !== 'applied') return;
    phase = stop.phase;
    const closed = server ? new Promise((resolve) => server!.close(resolve)) : Promise.resolve();
    await stopWithin(
      shutdownSteps({
        runtime: async () => {
          if (runtime) await runtime.close();
        },
        connections: async () => {
          if (server) server.closeAllConnections();
          await closed;
        },
        access: async () => {
          if (access) await access.close();
        },
        lock: () => lock.release(),
      }),
    );
    phase = stepServerPhase(phase, 'stopped').phase;
  }
  let secret = process.env.BETTER_AUTH_SECRET;
  try {
    await runStartup({
      secret: async () => {
        if (!secret && !process.env.BOTROOM_PUBLIC_ORIGIN) {
          const secretPath = join(directory, 'access-secret');
          try {
            secret = await readFile(secretPath, 'utf8');
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
            secret = randomBytes(32).toString('hex');
            const file = await open(secretPath, 'wx', 0o600);
            try {
              await file.writeFile(secret);
            } finally {
              await file.close();
            }
          }
        }
      },
      access: async () => {
        access = await createAccess({
          path: join(directory, 'access.sqlite'),
          origin: publicOrigin,
          extraOrigins: connectionConfig.origins.slice(1),
          secret,
          ownerLogin: process.env.BOTROOM_OWNER_LOGIN || '',
          setupMode: connectionConfig.setupMode,
          setupToken: process.env.BOTROOM_SETUP_TOKEN,
        });
      },
      runtime: async () => {
        runtime = await createRuntime(directory, {
          connectionConfig,
          keySecret: secret as string,
          push: { subject: publicOrigin },
          prepareRequests: true,
          toolsOnDemand: true,
          people: () => access!.people(),
        });
      },
      listen: async () => {
        server = createHttpServer(runtime!, {
          access,
          publicOrigin,
          extraOrigins: connectionConfig.origins.slice(1),
        });
        await new Promise<void>((resolve, reject) => {
          server!.once('error', reject);
          server!.listen(port, host, resolve);
        });
        phase = stepServerPhase(phase, 'listen').phase;
        console.log(
          `Botroom → http://${isIPv6(host) ? `[${host}]` : host}:${port}\nSubscription models: ${runtime!.models.length}\nWorkers: pair through Settings > Computers`,
        );
      },
      signals: () => {
        for (const signal of ['SIGINT', 'SIGTERM'])
          process.once(signal, () => {
            void shutdown().then(
              () => process.exit(0),
              (error: Thrown) => {
                console.error(`Stop failed: ${error?.stack ?? error?.message ?? String(error)}`);
                process.exit(1);
              },
            );
          });
      },
    });
  } catch (error) {
    await shutdown();
    throw error;
  }
}
