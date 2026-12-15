import {
  WorkerAgent,
  type WorkerAgentOptions,
  type WorkerConfigInput,
} from '../../workers/agent.mjs';

export function fixtureWorker(config: WorkerConfigInput, options?: WorkerAgentOptions) {
  const worker = new WorkerAgent(config, options);
  worker.connectorBinary = async () => false;
  worker.installedBinary = async () => false;
  return worker;
}
