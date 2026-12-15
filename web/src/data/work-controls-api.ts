import { parseWorkControlled } from '../../../contracts/generated/client.generated.mjs';
import type { WorkControl } from '../../../contracts/generated/api-types.generated.ts';
import { postV1 } from './api';

export const controlWorkItem = async (id: string, action: 'pause' | 'resume', input: WorkControl) =>
  parseWorkControlled(
    await postV1(`/api/v1/work-items/${encodeURIComponent(id)}/${action}`, input),
  );
