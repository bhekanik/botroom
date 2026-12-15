import { z } from '@/lib/zod-config';

export const DRAFTS_STORAGE_KEY = 'botroom.drafts';

const SavedSchema = z.object({
  context: z.string(),
  drafts: z
    .record(z.string(), z.unknown())
    .transform((raw) =>
      Object.fromEntries(
        Object.entries(raw).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== '',
        ),
      ),
    ),
});
type Saved = z.output<typeof SavedSchema>;
type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

function sessionStore(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

export class DraftStore {
  private context: string | null = null;
  private drafts = new Map<string, string>();
  private listeners = new Set<() => void>();
  private version = 0;
  constructor(private readonly storage: () => Storage | null = sessionStore) {}

  setContext(context: string | null): boolean {
    if (context === this.context) return false;
    const hadContext = this.context !== null;
    this.context = context;
    const saved = context === null ? null : this.read();
    const restored = saved && saved.context === context ? saved.drafts : null;
    if (hadContext || this.drafts.size || restored) {
      this.drafts = new Map(restored ? Object.entries(restored) : []);
      this.emit();
    }
    if (saved && !restored) this.remove();
    return hadContext;
  }
  get(key: string): string {
    return this.drafts.get(key) ?? '';
  }
  has(key: string): boolean {
    return this.drafts.has(key);
  }
  set(key: string, value: string) {
    if (this.drafts.get(key) === value) return;
    if (value) this.drafts.set(key, value);
    else this.drafts.delete(key);
    this.save();
    this.emit();
  }
  delete(key: string) {
    if (this.drafts.delete(key)) {
      this.save();
      this.emit();
    }
  }
  clear() {
    this.context = null;
    this.remove();
    if (this.drafts.size) {
      this.drafts.clear();
      this.emit();
    }
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = () => this.version;
  private emit() {
    this.version++;
    for (const listener of this.listeners) listener();
  }

  private read(): Saved | null {
    try {
      const raw = this.storage()?.getItem(DRAFTS_STORAGE_KEY);
      if (!raw) return null;
      return SavedSchema.safeParse(JSON.parse(raw)).data ?? null;
    } catch {
      return null;
    }
  }
  private save() {
    if (this.context === null) return;
    try {
      if (this.drafts.size)
        this.storage()?.setItem(
          DRAFTS_STORAGE_KEY,
          JSON.stringify({
            context: this.context,
            drafts: Object.fromEntries(this.drafts),
          } satisfies Saved),
        );
      else this.storage()?.removeItem(DRAFTS_STORAGE_KEY);
    } catch {}
  }
  private remove() {
    try {
      this.storage()?.removeItem(DRAFTS_STORAGE_KEY);
    } catch {}
  }
}

export const composerKey = (chatOrBotId: string) => `composer:${chatOrBotId}`;
export const answerKey = (kind: string, id: string, step: number) => `${kind}:${id}:${step}`;

export const drafts = new DraftStore();
