import type { ComputerFault, ProviderCallOptions } from './manager.ts';
import { definitive } from './host-channel.ts';
import {
  fitDoorHosts,
  normalizeTokens,
  TOKEN_SECRET,
} from '../../workers/protocol/computer-egress.ts';

type ProxyFields = Pick<
  ProviderCallOptions,
  'tokens' | 'grants' | 'token' | 'browserToken' | 'publicBrowsing' | 'publicWeb'
>;

export const egressRefusal = (error: unknown) =>
  definitive(
    (error as ComputerFault)?.code === 'too_many_hosts' ? 'too_many_hosts' : 'invalid_egress',
  );
export function proxyArgs(
  hosts: string[],
  {
    tokens,
    grants,
    token = null,
    browserToken = null,
    publicBrowsing = false,
    publicWeb = false,
  }: ProxyFields = {},
  withCommand = false,
) {
  try {
    normalizeTokens(
      Array.isArray(tokens) ? fitDoorHosts(tokens, hosts) : (tokens ?? []),
      hosts,
      grants ?? {},
    );
  } catch {
    throw definitive('invalid_egress_tokens');
  }
  for (const secret of [browserToken, withCommand ? token : null])
    if (secret !== null && (typeof secret !== 'string' || !TOKEN_SECRET.test(secret)))
      throw definitive('invalid_egress_tokens');
  return {
    ...(publicWeb === true ? { publicWeb: true } : {}),
    ...(publicBrowsing === true ? { publicBrowsing: true } : {}),
    ...(tokens !== undefined ? { tokens } : {}),
    ...(grants !== undefined ? { grants } : {}),
    ...(browserToken ? { browserToken } : {}),
    ...(withCommand && token ? { token } : {}),
  };
}
