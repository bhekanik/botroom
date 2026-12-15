import { Link } from '@tanstack/react-router';
import { targetOf } from './open-result';
import { ResultBody, ResultFace } from './ResultBody';
import { resultLabel } from './result-label';
import { recordSearchEvent, type SearchResult } from './search-api';

const ROW =
  'flex items-start gap-3 rounded-[10px] px-2 py-2.5 outline-none transition-colors duration-[120ms] hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring';

export function ResultLink({
  result,
  terms,
  zone,
  showBot,
  session,
}: {
  result: SearchResult;
  terms: readonly string[];
  zone: string;
  showBot: boolean;
  session: string;
}) {
  const target = targetOf(result);
  const label = resultLabel(result, terms, zone, showBot);
  const opened = () => recordSearchEvent(session, 'result_opened', result.kind);
  const body = (
    <>
      {showBot && <ResultFace botId={result.botId} />}
      <ResultBody result={result} terms={terms} zone={zone} showBot={showBot} lines={3} />
    </>
  );
  if (!target)
    return (
      <div className={ROW} aria-label={label}>
        {body}
      </div>
    );
  const search = {
    ...(target.at ? { at: target.at } : {}),
    ...(target.panel ? { panel: target.panel } : {}),
  };
  return target.chatId ? (
    <Link
      to="/b/$botId/c/$chatId"
      params={{ botId: target.botId, chatId: target.chatId }}
      search={search}
      aria-label={label}
      onClick={opened}
      className={ROW}
    >
      {body}
    </Link>
  ) : (
    <Link
      to="/b/$botId"
      params={{ botId: target.botId }}
      search={search}
      aria-label={label}
      onClick={opened}
      className={ROW}
    >
      {body}
    </Link>
  );
}
