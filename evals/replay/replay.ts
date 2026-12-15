import { replayModels } from './cassette.ts';
import { blockNetwork } from './no-network.ts';
import { runCase } from './run.ts';
import type { ReplayCase } from './cases.ts';
import type { Cassette } from './cassette.ts';

export async function replayCase(
  definition: ReplayCase,
  cassette: Cassette,
  options: { ignoreDigests?: boolean } = {},
) {
  const network = blockNetwork();
  try {
    const player = replayModels(cassette, { caseId: definition.id, ...options });
    const observation = await runCase(definition, {
      models: player.models,
      modelChoice: cassette.model,
      requests: player.requests,
      responses: player.responses,
    }).catch((error: unknown) => {
      throw player.failures[0] ?? error;
    });
    return { observation, failures: player.finish(), attempts: network.attempts };
  } finally {
    network.restore();
  }
}
