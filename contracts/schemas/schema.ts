import { z } from 'zod';

if ('window' in globalThis || 'WorkerGlobalScope' in globalThis) z.config({ jitless: true });

export { z };
export const JsonValue = z.json();
