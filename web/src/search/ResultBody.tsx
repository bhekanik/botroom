import { Face } from '@/workspace-context';
import { cn } from '@/lib';
import { KIND_LABEL } from './kinds';
import { matchedSentence, partsOf } from './match';
import { resultDate } from './result-label';
import type { SearchResult } from './search-api';

export function ResultBody({
  result,
  terms,
  zone,
  showBot = true,
  lines = 2,
}: {
  result: SearchResult;
  terms: readonly string[];
  zone: string;
  showBot?: boolean;
  lines?: 2 | 3;
}) {
  const parts = partsOf(matchedSentence(result.snippet, terms), terms);
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="flex items-baseline gap-1.5 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{KIND_LABEL[result.kind]}</span>{' '}
        {showBot && result.botName && (
          <>
            <span className="truncate before:mr-1.5 before:content-['·']">
              {result.botName}
            </span>{' '}
          </>
        )}
        <span className="tabular ml-auto shrink-0">{resultDate(result.date, zone)}</span>
      </span>{' '}
      <span className={cn('text-sm leading-[18px]', lines === 3 ? 'line-clamp-3' : 'line-clamp-2')}>
        {parts.map((part, index) =>
          part.match ? (
            <span key={index} data-match className="font-medium text-foreground">
              {part.text}
            </span>
          ) : (
            <span key={index} className="text-muted-foreground">
              {part.text}
            </span>
          ),
        )}
      </span>
    </span>
  );
}

export function ResultFace({ botId }: { botId: string | null }) {
  return (
    <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center">
      {botId && <Face botId={botId} size={20} decorative className="size-5" />}
    </span>
  );
}
