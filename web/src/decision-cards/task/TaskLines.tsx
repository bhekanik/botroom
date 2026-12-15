import { Globe, Mail } from 'lucide-react';
import { cn, keyed } from '@/lib';
import { lineWords, originWords, type TaskLine } from './data';
import { TASK_COPY } from './task-copy';

export function TaskLines({ lines, bot }: { lines: TaskLine[]; bot: string }) {
  return (
    <ul className="divide-y divide-border/60">
      {keyed(lines, (line) => JSON.stringify(line)).map(({ key, item }) => (
        <LineRow key={key} line={item} bot={bot} />
      ))}
    </ul>
  );
}

function LineRow({ line, bot }: { line: TaskLine; bot: string }) {
  const Icon = line.sink === 'net.send' ? Mail : Globe;
  return (
    <li data-line data-origin={line.origin} className="flex items-start gap-3 py-2">
      <Icon
        aria-hidden
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        strokeWidth={1.75}
      />
      <span className="min-w-0 flex-1">
        <span className="block text-base font-medium text-foreground">{lineWords(line)}</span>
        <span
          data-origin-words
          className={cn(
            'block text-sm',
            line.origin === 'named' ? 'text-muted-foreground' : 'text-foreground/90',
          )}
        >
          {originWords(line, bot)}
        </span>
        {line.address && (
          <span data-exact-address className="mt-1 block text-xs text-muted-foreground">
            {TASK_COPY.exactAddress}
            <span className="block break-all font-mono">{line.address}</span>
          </span>
        )}
      </span>
    </li>
  );
}
