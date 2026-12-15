import { z } from 'zod';
import { workItemMachineDescriptor } from '../../server/work/work-items.machine.ts';
import { nativeContinuationMachineDescriptor } from '../../server/work/native-continuations.machine.ts';
import { actionContinuationMachineDescriptor } from '../../server/work/action-continuations.machine.ts';
import { recorderMachineDescriptor } from '../../web/src/voice/recorder.machine.ts';
import { checkpointMachineDescriptor } from '../../server/computers/checkpoint.machine.ts';
import { leaseMachineDescriptor } from '../../server/computers/lease.machine.ts';
import { physicalMachineDescriptor } from '../../server/computers/physical.machine.ts';
import { actionMachineDescriptor } from '../../server/computers/action.machine.ts';
import { dictationMachineDescriptor } from '../../web/src/voice/dictation.machine.ts';
import { requestAdmissionMachineDescriptor } from '../../server/conversation/turn/request-admission.machine.ts';
import { dreamJobMachineDescriptor } from '../../server/memory/dream.machine.ts';

const path = z.string().regex(/^(?!\/)(?!.*\.\.)[A-Za-z0-9_.@/-]+$/, 'a repository-relative path');
const symbolRef = z
  .string()
  .regex(
    /^(?!\/)(?!.*\.\.)[A-Za-z0-9_.@/-]+(#[A-Za-z_$][\w$]*)?$/,
    'a repository-relative path with an optional #symbol',
  );

export const machineDescriptor = z
  .object({
    machineId: z.string().regex(/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*$/),
    engine: z.enum(['xstate-v5', 'table', 'reducer', 'native']),
    modelVersion: z.number().int().positive(),
    owner: symbolRef,
    lifetime: z.enum(['durable-application', 'durable-worker', 'local-resource', 'derived-view']),
    source: z
      .string()
      .regex(
        /^(?!\/)(?!.*\.\.)[A-Za-z0-9_.@/-]+#[A-Za-z_$][\w$]*$/,
        'a definition path and #symbol',
      ),
    invariants: z.array(path).min(1),
    recovery: z.string().min(20),
  })
  .strict();

const lifecycleWrite = z
  .object({ table: z.string().regex(/^\w+$/), columns: z.array(z.string().regex(/^\w+$/)).min(1) })
  .strict();

export const registryEntry = z
  .object({
    descriptor: machineDescriptor,
    importers: z.array(path).min(1),
    lifecycleWrites: z.array(lifecycleWrite),
  })
  .strict();
export type RegistryEntry = z.infer<typeof registryEntry>;

export const stateMachineRegistry: readonly RegistryEntry[] = z.array(registryEntry).parse([
  {
    descriptor: workItemMachineDescriptor,
    importers: [
      'server/work/work-items.ts',
      'server/work/work-item-records.ts',
      'server/work/work-item-refusals.ts',
      'scripts/spikes/work-items-machine.test.ts',
    ],
    lifecycleWrites: [{ table: 'work_items', columns: ['status'] }],
  },
  {
    descriptor: nativeContinuationMachineDescriptor,
    importers: ['server/work/continuations.ts', 'server/work/continuation-records.ts'],
    lifecycleWrites: [{ table: 'native_continuations', columns: ['status'] }],
  },
  {
    descriptor: actionContinuationMachineDescriptor,
    importers: ['server/work/continuations.ts', 'server/work/continuation-records.ts'],
    lifecycleWrites: [{ table: 'action_continuations', columns: ['status'] }],
  },
  {
    descriptor: recorderMachineDescriptor,
    importers: ['web/src/voice/recorder.ts'],
    lifecycleWrites: [],
  },
  ...(
    [
      [checkpointMachineDescriptor, ['lease-state.ts', 'lease-maintenance.ts', 'records.ts']],
      [
        leaseMachineDescriptor,
        ['lease-state.ts', 'lease-acquire.ts', 'lease-control.ts', 'reconcile.ts', 'records.ts'],
      ],
      [
        physicalMachineDescriptor,
        ['lease-state.ts', 'lease-acquire.ts', 'reconcile.ts', 'records.ts'],
      ],
      [actionMachineDescriptor, ['lease-state.ts']],
    ] as const
  ).map(([descriptor, bodies]) => ({
    descriptor,
    importers: ['server/computers/manager.ts', ...bodies.map((file) => `server/computers/${file}`)],
    lifecycleWrites: [],
  })),
  {
    descriptor: dictationMachineDescriptor,
    importers: ['web/src/voice/use-dictation.ts'],
    lifecycleWrites: [],
  },
  {
    descriptor: requestAdmissionMachineDescriptor,
    importers: [
      'server/conversation/turn/admission.ts',
      'server/conversation/turn/admission-submit.ts',
      'server/conversation/turn/admission-delivery.ts',
    ],
    lifecycleWrites: [],
  },
  {
    descriptor: dreamJobMachineDescriptor,
    importers: ['server/memory/dream-jobs.ts'],
    lifecycleWrites: [{ table: 'dream_jobs', columns: ['status'] }],
  },
]);
