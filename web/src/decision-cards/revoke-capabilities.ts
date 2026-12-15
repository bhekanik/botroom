import { revokeCapability } from '@/data';
import { runInOrder } from '@/lib';

export const revokeCapabilities = (ids: readonly string[]) => runInOrder(ids, revokeCapability);
