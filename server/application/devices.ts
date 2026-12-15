import {
  DeviceRegister,
  DeviceRemove,
  DeviceTest,
  DeviceList,
  DeviceRemoved,
  DeviceTested,
  DeviceRegistered,
} from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import { ApplicationFailure } from '../access/index.ts';
import type { z } from 'zod';

export type DeviceDependencies = {
  assertPrincipal: (principal: Principal) => Promise<void>;
  available: () => boolean;
  topic: () => string;
  register: (
    principal: Principal,
    input: z.infer<typeof DeviceRegister>,
  ) => { data: unknown; created: boolean };
  list: (principal: Principal) => unknown;
  remove: (principal: Principal, id: string) => unknown;
  test: (principal: Principal, id: string) => Promise<unknown>;
};

export function createDeviceApplication(deps: DeviceDependencies) {
  async function session(principal: Principal) {
    await deps.assertPrincipal(principal);
    if (principal.token)
      throw new ApplicationFailure('operation_denied', 'Sign in to manage this device.');
    if (!deps.available())
      throw new ApplicationFailure('unavailable', 'Notifications are not set up on this Botroom.');
  }
  const parse = <S extends z.ZodType>(schema: S, input: unknown): z.output<S> => {
    const result = schema.safeParse(input);
    if (!result.success)
      throw new ApplicationFailure(
        'invalid_input',
        'Send a valid device registration or device id.',
      );
    return result.data;
  };
  return {
    devicesAvailable: deps.available,
    async readDevices(principal: Principal) {
      await session(principal);
      return DeviceList.parse(deps.list(principal));
    },
    async registerDevice(principal: Principal, input: unknown) {
      await session(principal);
      const change = parse(DeviceRegister, input);
      if (change.platform !== 'ios' && change.voipToken)
        throw new ApplicationFailure(
          'invalid_input',
          'VoIP push tokens are only supported on iPhone.',
        );
      if (change.bundleId !== deps.topic())
        throw new ApplicationFailure(
          'unknown_bundle',
          'This app does not match the notification topic.',
        );
      const result = deps.register(principal, change);
      return { data: DeviceRegistered.parse(result.data), created: result.created };
    },
    async removeDevice(principal: Principal, input: unknown) {
      await session(principal);
      return DeviceRemoved.parse(deps.remove(principal, parse(DeviceRemove, input).id));
    },
    async testDevice(principal: Principal, input: unknown) {
      await session(principal);
      const result = await deps.test(principal, parse(DeviceTest, input).id);
      await deps.assertPrincipal(principal);
      return DeviceTested.parse(result);
    },
  };
}
export type DeviceApplication = ReturnType<typeof createDeviceApplication>;
