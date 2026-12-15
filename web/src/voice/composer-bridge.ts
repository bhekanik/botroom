type Entry = { send(text: string): Promise<boolean> };
let entry: Entry | null = null;

export const composerBridge = {
  register(next: Entry): () => void {
    entry = next;
    return () => {
      if (entry === next) entry = null;
    };
  },
  send(text: string): Promise<boolean> {
    return entry ? entry.send(text) : Promise.resolve(false);
  },
};
