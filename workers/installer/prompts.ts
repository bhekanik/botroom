import { createInterface } from 'node:readline';

export type Asker = {
  ask(question: string, fallback?: string): Promise<string>;
  close(): void;
};

export function terminalAsker(
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
): Asker {
  const lines = createInterface({ input, output });
  const typed: string[] = [];
  const waiting: ((line: string | null) => void)[] = [];
  let closed = false;
  lines.on('line', (line) => {
    const next = waiting.shift();
    if (next) next(line);
    else typed.push(line);
  });
  lines.on('close', () => {
    closed = true;
    for (const next of waiting.splice(0)) next(null);
  });
  const nextLine = (): Promise<string | null> => {
    const early = typed.shift();
    if (early !== undefined) return Promise.resolve(early);
    if (closed) return Promise.resolve(null);
    return new Promise((resolve) => waiting.push(resolve));
  };
  return {
    async ask(question, fallback) {
      lines.setPrompt(`${question}${fallback ? ` (${fallback})` : ''}: `);
      lines.prompt();
      const answer = await nextLine();
      if (answer === null)
        throw new Error('The terminal closed before the questions were answered.');
      return answer.trim() || fallback || '';
    },
    close: () => lines.close(),
  };
}
