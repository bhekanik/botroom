import type { RecordKind } from '../../../contracts/display/record-copy.ts';

export {
  RECORD_COPY,
  settledKind,
  recordNamesWhat,
  type RecordKind,
} from '../../../contracts/display/record-copy.ts';

export const recordTone = (kind: RecordKind): 'done' | 'declined' | 'waiting' =>
  kind === 'expired'
    ? 'waiting'
    : kind === 'granted' || kind === 'allowed' || kind === 'remembered'
      ? 'done'
      : 'declined';
