import { z } from './schema.ts';
import type { OutsideServices as OutsideServicesValue } from '../generated/api-types.generated.ts';

const Reference = z.looseObject({
  url: z.string().nullable(),
  note: z.string().nullable(),
  infoUrl: z.string().nullable(),
});

export const OutsideServices = z.looseObject({
  checked: z.string(),
  groups: z.array(z.looseObject({ id: z.string(), label: z.string(), help: z.string() })),
  runsOn: z.array(z.looseObject({ id: z.string(), label: z.string() })),
  services: z.array(
    z.looseObject({
      id: z.string(),
      group: z.string(),
      name: z.string(),
      purpose: z.string(),
      receives: z.string(),
      accounts: z.enum(['owner', 'everyone']),
      allowed: z.boolean(),
      state: z.enum(['on', 'off', 'ready', 'host', 'computer', 'unknown']),
      dpa: Reference,
      privacy: Reference,
    }),
  ),
  technologies: z.array(
    z.looseObject({
      name: z.string(),
      what: z.string(),
      runsOn: z.string(),
      kind: z.enum(['open-source', 'self-hosted']),
      version: z.string().nullable(),
      license: z.string(),
      url: z.string(),
    }),
  ),
});

export function parseOutsideServices(input: unknown): OutsideServicesValue {
  const result = OutsideServices.safeParse(input);
  if (!result.success) throw new Error('Couldn’t load the list of services. Try again.');
  return result.data;
}
