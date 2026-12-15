import { ComputerError } from './manager.ts';
import type { ComputerAction, ComputerFault, LeaseGrant } from './manager.ts';
import { declares } from './secret-use-review.ts';
import type { Cloud } from './cloud.ts';
import type { CloudVault, SecretFillAction } from './cloud-bindings.ts';

export const SECRET_FILL_STEPS = Object.freeze([
  'vault',
  'lease',
  'scope',
  'field',
  'page',
  'declared',
  'recheck',
  'release',
  'label',
] as const);
export type SecretFillStep = (typeof SECRET_FILL_STEPS)[number];
export type SecretFillContext = {
  name: string | null;
  field: string | null;
  fields: string[];
  botId: string | null;
  host: string | null;
  secret: string | null;
};
export type SecretFillRefusal = {
  ok: false;
  op: 'secret_fill';
  filled: false;
  error: string;
  reason: string;
};
type SecretFillSteps = Record<
  SecretFillStep,
  (context: SecretFillContext) => SecretFillRefusal | void | Promise<SecretFillRefusal | void>
>;
const SECRET_FILL_DISPATCHED = SECRET_FILL_STEPS.indexOf('recheck');

export async function runSecretFill<Result>(
  steps: SecretFillSteps,
  context: SecretFillContext,
  dispatch: (run: (step: ComputerAction) => ComputerAction) => Promise<Result>,
): Promise<Result | SecretFillRefusal> {
  const names = Object.keys(steps);
  if (
    names.length !== SECRET_FILL_STEPS.length ||
    SECRET_FILL_STEPS.some((name, index) => names[index] !== name)
  ) {
    throw new Error(`Secret fill steps must be exactly: ${SECRET_FILL_STEPS.join(', ')}.`);
  }
  for (const name of SECRET_FILL_STEPS.slice(0, SECRET_FILL_DISPATCHED)) {
    const refusal = await steps[name](context);
    if (refusal) return refusal;
  }
  return dispatch((step) => {
    for (const name of SECRET_FILL_STEPS.slice(SECRET_FILL_DISPATCHED)) steps[name](context);
    return {
      ...step,
      credential: context.name,
      secret: context.secret,
      host: context.host,
    } as ComputerAction;
  });
}

export async function secretFill(
  cloud: Cloud,
  {
    jobId,
    chatId,
    lease,
    validated,
    account,
    verifiedHost = null,
  }: {
    jobId: string;
    chatId: string;
    lease: LeaseGrant;
    validated: SecretFillAction;
    account: string;
    verifiedHost?: string | null;
  },
) {
  const { secret: _secret, host: _host, ...rest } = validated;
  const refuse = (error: string, reason: string): SecretFillRefusal => ({
    ok: false,
    op: 'secret_fill',
    filled: false,
    error,
    reason,
  });
  const context: SecretFillContext = {
    name: null,
    field: null,
    fields: [],
    botId: null,
    host: null,
    secret: null,
  };
  const steps: Parameters<typeof runSecretFill>[0] = {
    vault: () => {
      if (!cloud.secrets) throw new Error('The credential vault is not available.');
    },
    lease: () => {
      if (!cloud.manager.canAct(lease, rest))
        throw new Error('This computer cannot take a credential.');
    },
    scope: (c) => {
      c.botId = cloud.store.chat(chatId).botId;
      [c.name, c.field = null] = rest.credential.split('.') as [string, string?];
      c.fields = (
        JSON.parse(
          (cloud.secrets as CloudVault).scoped(c.name, { account, botId: c.botId }).fields,
        ) as { name: string }[]
      ).map((f) => f.name);
    },
    field: ({ name, field, fields }) => {
      if (!field && fields.length > 1)
        return refuse(
          'secret_fill_field_needed',
          `“${name}” has several fields (${fields.join(', ')}), so nothing was filled. Send credential "${name}.${fields[0]}" for the box that takes it, then "${name}.${fields.at(-1)}" for the next.`,
        );
      if (field && !fields.includes(field))
        return refuse(
          'secret_fill_field_unknown',
          `“${name}” has no field “${field}” (it has ${fields.join(', ')}), so nothing was filled.`,
        );
    },
    page: async (c) => {
      if (verifiedHost) {
        c.host = verifiedHost.toLowerCase().replace(/\.$/, '') || null;
      } else {
        const page = await cloud.manager.act(lease, { type: 'browse', op: 'read' });
        try {
          if (page?.ok === true && typeof page.url === 'string')
            c.host = new URL(page.url).hostname.toLowerCase().replace(/\.$/, '') || null;
        } catch {
          c.host = null;
        }
      }
      if (!c.host)
        return refuse(
          'secret_fill_page_unknown',
          'Botroom could not read which site this page is on, so nothing was filled. Open the sign-in page first.',
        );
    },
    declared: ({ name, botId, host }) => {
      const current = (cloud.secrets as CloudVault).scoped(name!, { account, botId });
      let declared: string[] = [];
      try {
        declared = (JSON.parse(current.uses) as { hosts?: string[] }).hosts ?? [];
      } catch {
        declared = [];
      }
      if (!declares(declared, host as string))
        return refuse(
          'secret_fill_host_not_declared',
          `“${name}” is not declared for ${host}, so nothing was filled. Its owner can add the host in Settings → Safety → Keys and passwords.`,
        );
    },
    recheck: ({ name, botId, host }) => {
      const current = (cloud.secrets as CloudVault).scoped(name!, { account, botId });
      if (!declares((JSON.parse(current.uses) as { hosts?: string[] }).hosts ?? [], host as string))
        throw new ComputerError('secret_fill_host_not_declared');
    },
    release: (c) => {
      c.secret = (cloud.secrets as CloudVault).fillValue(c.name!, {
        account,
        botId: c.botId!,
        chatId,
        jobId,
        host: c.host,
        field: c.field,
      });
    },
    label: () => {
      cloud.labelHome(cloud.manager.checkLease(lease), jobId, {
        integrity: 'untrusted',
        confidentiality: 'secret',
      });
    },
  };
  return runSecretFill(steps, context, async (run) => {
    try {
      return await cloud.manager.act(lease, rest, run);
    } catch (error) {
      if ((error as ComputerFault).code === 'secret_fill_host_not_declared')
        return refuse(
          (error as { code: string }).code,
          'The credential’s allowed sites changed before the fill. Nothing was filled.',
        );
      throw error;
    }
  });
}
