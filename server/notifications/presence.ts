export const PRESENCE_TTL_MS = 60_000;
const MAX_VIEWS_PER_ACCOUNT = 20;

type ViewReport = { chatId: string; at: number; context: string | null };
type OpenStream = { account: string; mode: string; context: string | null };

export class Presence {
  declare now: () => number;
  declare views: Map<string, Map<string, ViewReport>>;
  declare streams: Map<string, number>;
  declare nativeStreams: Set<OpenStream>;
  constructor({ now = Date.now }: { now?: () => number } = {}) {
    this.now = now;
    this.views = new Map();
    this.streams = new Map();
    this.nativeStreams = new Set();
  }

  report(
    account: string,
    viewId: string,
    chatId: string | null,
    context: string | null = null,
  ): void {
    if (typeof viewId !== 'string' || !viewId || viewId.length > 64)
      throw new Error('Name the view.');
    if (chatId !== null && (typeof chatId !== 'string' || !chatId))
      throw new Error('Name the chat, or send null.');
    let views = this.views.get(account);
    if (!views) this.views.set(account, (views = new Map()));
    if (chatId === null) {
      views.delete(viewId);
      if (!views.size) this.views.delete(account);
      return;
    }
    views.delete(viewId);
    views.set(viewId, { chatId, at: this.now(), context });
    while (views.size > MAX_VIEWS_PER_ACCOUNT) views.delete(views.keys().next().value!);
  }

  connected(
    account: string,
    { mode = 'foreground', context = null }: { mode?: string; context?: string | null } = {},
  ): () => void {
    const native: OpenStream = { account, mode, context };
    this.nativeStreams.add(native);
    if (mode !== 'foreground') return () => this.nativeStreams.delete(native);
    this.streams.set(account, (this.streams.get(account) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.nativeStreams.delete(native);
      const left = (this.streams.get(account) ?? 1) - 1;
      if (left > 0) this.streams.set(account, left);
      else this.streams.delete(account);
    };
  }

  activeMacs(account: string) {
    return new Set(
      [...this.nativeStreams]
        .filter((row) => row.account === account && row.context && row.mode !== 'background')
        .map((row) => row.context),
    );
  }

  present(account: string, chatId: string): boolean {
    if (!this.streams.get(account)) return false;
    const now = this.now();
    for (const view of this.views.get(account)?.values() ?? []) {
      if (view.chatId !== chatId || now - view.at >= PRESENCE_TTL_MS) continue;
      if (
        [...this.nativeStreams].some(
          (stream) =>
            stream.account === account &&
            stream.mode === 'foreground' &&
            stream.context === view.context,
        )
      )
        return true;
    }
    return false;
  }
}
