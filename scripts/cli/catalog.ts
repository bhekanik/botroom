import { z } from 'zod';
import { contract } from './contract.ts';

export type Schema = {
  $ref?: string;
  type?: string | string[];
  properties?: Record<string, Schema>;
  required?: string[];
  enum?: unknown[];
  const?: unknown;
  anyOf?: Schema[];
  oneOf?: Schema[];
  format?: string;
};
const schema: z.ZodType<Schema> = z.lazy(() =>
  z.looseObject({
    $ref: z.string().optional(),
    type: z.union([z.string(), z.array(z.string())]).optional(),
    format: z.string().optional(),
    properties: z.record(z.string(), schema).optional(),
    required: z.array(z.string()).optional(),
    anyOf: z.array(schema).optional(),
    oneOf: z.array(schema).optional(),
    enum: z.array(z.json()).optional(),
  }),
);
const param = z.object({
  name: z.string(),
  in: z.enum(['query', 'path', 'header']),
  required: z.boolean().optional(),
  schema: schema.optional(),
});
type Parameter = z.infer<typeof param>;
const operation = z.object({
  operationId: z.string(),
  parameters: z.array(param).optional(),
  requestBody: z
    .object({ content: z.record(z.string(), z.object({ schema: schema.optional() })) })
    .optional(),
  responses: z.record(z.string(), z.object({ description: z.string() })),
});
const document = z.object({
  paths: z.record(z.string().startsWith('/'), z.record(z.string(), operation)),
  components: z.object({ schemas: z.record(z.string(), schema) }),
});
let schemas: Record<string, Schema> = {};
export type Command = {
  id: string;
  path: string;
  method: string;
  description: string;
  params: Parameter[];
  body?: Schema;
  media?: string[];
};
export const commands = new Map<string, Command>();
export function resolve(schema: Schema): Schema {
  if (!schema.$ref) return schema;
  const target = schemas[schema.$ref.split('/').at(-1)!];
  if (!target) throw new Error('Unknown schema ' + schema.$ref);
  return target;
}
export function fields(schema: Schema): Record<string, Schema> {
  const s = resolve(schema);
  const result = new Map(Object.entries(s.properties ?? {}));
  for (const branch of s.oneOf ?? s.anyOf ?? []) {
    for (const [name, field] of Object.entries(fields(branch))) {
      const prev = result.get(name);
      result.set(name, prev ? { anyOf: [prev, field] } : field);
    }
  }
  return Object.fromEntries(result);
}
export function variants(schema: Schema): Schema[] {
  const s = resolve(schema);
  if (Array.isArray(s.type)) return s.type.map((type) => ({ ...s, type }));
  const branches = s.oneOf ?? s.anyOf;
  return branches ? branches.flatMap(variants) : [s];
}
export function requiredFields(schema: Schema) {
  const choices = variants(schema);
  return (choices[0]?.required ?? []).filter((k) =>
    choices.every((choice) => choice.required?.includes(k)),
  );
}
export function generatedField(c: Command, name: string) {
  return name === 'operationId' || (name === 'actionId' && c.id.startsWith('user_skill.'));
}
export function describe(schema: Schema) {
  return [
    ...new Set(
      variants(schema).flatMap(
        (s) => s.enum?.map(String) ?? [String(s.const ?? s.format ?? s.type ?? 'JSON')],
      ),
    ),
  ].join('|');
}
const extras: Command[] = [];
const add = (command: Command) => extras.push(command);
export function load(source: unknown) {
  const { paths, components } = document.parse(source);
  const server = new Map<string, Command>();
  schemas = components.schemas;
  for (const [path, methods] of Object.entries(paths)) {
    for (const [method, op] of Object.entries(methods)) {
      const content = op.requestBody?.content;
      const body = content?.['application/json']?.schema;
      server.set(op.operationId, {
        id: op.operationId,
        path,
        method: method.toUpperCase(),
        description:
          Object.entries(op.responses).find(([code]) => code.startsWith('2'))?.[1].description ??
          '',
        params: op.parameters ?? [],
        body: body && resolve(body),
        media: content && !body ? Object.keys(content) : undefined,
      });
    }
  }
  commands.clear();
  for (const command of [...extras, ...server.values()]) commands.set(command.id, command);
}
const string = { type: 'string' };
const parameter = (
  name: string,
  location: Parameter['in'] = 'query',
  required = true,
): Parameter => ({ name, in: location, required, schema: string });
function extra(
  id: string,
  path: string,
  description: string,
  inputs?: string[],
  params: Parameter[] = [],
  method = inputs ? 'POST' : 'GET',
) {
  const body = inputs
    ? {
        type: 'object',
        properties: Object.fromEntries(
          inputs.map((k) => [
            k.replace(/\?$/, ''),
            ['revokeOtherSessions?', 'createSession?'].includes(k)
              ? { type: 'boolean' }
              : k === 'response'
                ? { type: 'object' }
                : string,
          ]),
        ),
        required: inputs.filter((k) => !k.endsWith('?')),
      }
    : undefined;
  add({ id, path: '/api/' + path, description, body, params, method });
}
add({
  id: 'cli.install-script',
  path: '/install/cli.sh',
  method: 'GET',
  params: [],
  description: 'Download the CLI installer without the computer helper',
});
add({
  id: 'cli.package',
  path: '/install/cli.tgz',
  method: 'GET',
  params: [],
  description: 'Download the CLI with the Botroom skill',
});
add({
  id: 'computer.install-script',
  path: '/install/computer.sh',
  method: 'GET',
  params: [],
  description: 'Download the computer setup script',
});
add({
  id: 'computer.helper',
  path: '/install/helper.tgz',
  method: 'GET',
  params: [],
  description: 'Download the computer helper archive',
});
const setup = parameter('X-Botroom-Setup-Token', 'header', false);
add({
  id: 'calls.ring-receipt',
  method: 'POST',
  path: '/api/calls/{callId}/ring-receipt',
  description: 'Report the result of a device ring using its receipt',
  params: [parameter('callId', 'path')],
  body: {
    type: 'object',
    properties: {
      ringReceipt: string,
      status: { type: 'string', enum: ['rang', 'callkit_refused', 'signed_out'] },
      error: string,
      at: { type: 'integer' },
    },
    required: ['ringReceipt', 'status'],
  },
});
extra('openapi', 'v1/openapi.json', 'Read the server contract');
extra('account.read', 'access', 'Check sign-in and setup', undefined, [setup]);
extra(
  'account.register',
  'access/register',
  'Create an account',
  ['name', 'email?', 'password', 'invite?'],
  [setup],
);
extra('account.invitation', 'access/invitation', 'Check an invitation', ['invite']);
extra('account.invite', 'access/invite', 'Invite a household member', ['email']);
extra('login', 'auth/sign-in/email', 'Sign in with email and password', ['email', 'password']);
extra('logout', 'auth/sign-out', 'Sign out of this session', []);
extra('account.password', 'auth/change-password', 'Change your password', [
  'currentPassword',
  'newPassword',
  'revokeOtherSessions?',
]);
extra('account.handoff', 'auth/app-handoff', 'Start app sign-in', ['challenge', 'state']);
extra('account.exchange', 'auth/app-exchange', 'Finish app sign-in', ['code', 'verifier']);
extra('passkey.list', 'auth/passkey/list-user-passkeys', 'List passkeys');
extra('passkey.delete', 'auth/passkey/delete-passkey', 'Remove a passkey', ['id']);
extra(
  'passkey.register-options',
  'auth/passkey/generate-register-options',
  'Get options for your authenticator',
  undefined,
  ['name', 'authenticatorAttachment', 'context'].map((k) => parameter(k, 'query', false)),
);
extra(
  'passkey.authenticate-options',
  'auth/passkey/generate-authenticate-options',
  'Get a sign-in challenge',
);
extra('passkey.register', 'auth/passkey/verify-registration', 'Verify an authenticator response', [
  'response',
  'name?',
  'createSession?',
]);
extra(
  'passkey.authenticate',
  'auth/passkey/verify-authentication',
  'Sign in with an authenticator response',
  ['response'],
);
extra('page.open', 'pages/open', 'Get the link to a page', undefined, [
  parameter('page'),
  parameter('v', 'query', false),
]);
extra(
  'voice.live',
  'v1/voice/realtime/ws',
  'Talk over a live voice connection',
  undefined,
  [parameter('chatId')],
  'WS',
);
extra(
  'phone.listen',
  'v1/phone/calls/{callId}/listen/ws',
  'Listen to call audio',
  undefined,
  [parameter('callId', 'path')],
  'WS',
);
extra(
  'bot_computer.live',
  'v1/chats/{chatId}/bot-computer/view/ws',
  'Watch or control a computer',
  undefined,
  [
    parameter('chatId', 'path'),
    parameter('jobId'),
    { ...parameter('mode'), schema: { type: 'string', enum: ['watch', 'control'] } },
  ],
  'WS',
);
load(contract);
export const flag = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replaceAll('_', '-')
    .toLowerCase();
export const words = (id: string) => flag(id).replaceAll('.', ' ');
export function lookup(input: string) {
  return (
    commands.get(input) ??
    [...commands.values()].find((c) => words(c.id) === flag(input.replaceAll('.', ' ')))
  );
}
export function schemaFor(command: Command) {
  const schemas: Record<string, Schema> = {};
  function visit(value: z.JSONType) {
    if (value === null || !(value instanceof Object)) return;
    if (!Array.isArray(value) && value.$ref) {
      const ref = z.string().parse(value.$ref);
      const key = ref.split('/').at(-1)!;
      if (!Object.hasOwn(schemas, key)) {
        const target = resolve({ $ref: ref });
        schemas[key] = target;
        visit(z.json().parse(target));
      }
    }
    for (const child of Object.values(value)) visit(child);
  }
  if (command.body) visit(z.json().parse(command.body));
  for (const p of command.params) if (p.schema) visit(z.json().parse(p.schema));
  return { ...command, components: { schemas } };
}
