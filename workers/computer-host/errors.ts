import type { EgressCrossing, EgressDenial } from '../computer-egress.ts';
import type { LargestFile } from './records.ts';

export class ComputerHostError extends Error {
  declare code: string;
  declare definitive: boolean;
  declare reason?: string;
  declare detail?: string;
  declare largest?: LargestFile[];
  declare denials?: EgressDenial[];
  declare crossings?: EgressCrossing[];
  constructor(code: string, definitive = false, detail?: string) {
    super(code);
    this.name = 'ComputerHostError';
    this.code = code;
    this.definitive = definitive;
    if (detail) this.detail = detail;
  }
}
export const fail = (code: string, definitive = false, detail?: string) =>
  new ComputerHostError(code, definitive, detail);
