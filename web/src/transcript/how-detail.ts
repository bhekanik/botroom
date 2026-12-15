import type { HelperAsked, Step } from './transcript-rows';
import type { DateInfo } from '@/data';

export type HowDetail = {
  asked: DateInfo | null;
  allowed: {
    id: string;
    verb: string;
    what: string;
    detail: string | null;
    time: string;
    done: boolean;
  }[];
  steps: Step[];
  helpers: HelperAsked[];
  read: { id: string; title: string; host: string | null; url: string | null }[];
  cost: string | null;
  models: string[];
  runIds: string[];
  grants: number;
  token: string | null;
};
