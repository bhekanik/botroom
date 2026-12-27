import { useDismissed } from '@/lib';
import { useCallback, useMemo } from 'react';
import { useSetupResumed, type WorkspaceState } from '@/data';
import { buildTranscript, latestRows, splitTail, windowOf, type Row } from '@/transcript';
import { useNerdView, type WorkspaceValue } from '@/workspace-context';
import { useAutoRead } from '@/voice';
import { useSettlingTail } from '@/decision-cards';
import { howWasThisDone } from './how-was-this-done';
import { replacementsOf } from './replacements';
import { outcomeOf, rowsForView } from './view-rows';

const hasEarlierIn = (view: WorkspaceState['view']) => !!view && windowOf(view).hasEarlier;

export function useConversationRows({
  ws: { state, bot, chat, chatId, loadingChat },
  anchor,
  grantTarget,
}: {
  ws: WorkspaceValue;
  anchor: string | null;
  grantTarget: string | undefined;
}) {
  const nerd = useNerdView().on;
  const resumedSetup = useSetupResumed(bot?.id);
  const dismissed = useDismissed();
  const journal = useMemo<Row[]>(
    () =>
      chat && bot && !loadingChat
        ? buildTranscript(state, chat.id, bot.id, anchor, grantTarget, dismissed)
        : [],
    [state, chat, bot, loadingChat, anchor, grantTarget, dismissed],
  );
  const rows = useMemo<Row[]>(
    () =>
      rowsForView(journal, state, nerd ? 'nerd' : 'default', {
        chatId: chat?.id ?? null,
        resumedSetup,
      }),
    [journal, state, nerd, chat?.id, resumedSetup],
  );
  useAutoRead({ rows, chatId, loading: loadingChat, botName: bot?.name ?? '' });
  const split = useMemo(() => splitTail(rows), [rows]);
  const allowed = useMemo(
    () =>
      new Set(
        nerd
          ? []
          : journal.flatMap((row) =>
              row.kind === 'card' && outcomeOf(row, state) === 'allowed' ? [row.key] : [],
            ),
      ),
    [nerd, journal, state],
  );
  const { history, tail, exitKeys, exitStarts, exitClips, noteSettle, noteExitClip, finishExit } =
    useSettlingTail(chatId ?? null, split, allowed);
  const newest = useMemo(
    () => latestRows(chat?.groupId ? journal : rows),
    [chat?.groupId, journal, rows],
  );
  const replacements = useMemo(() => replacementsOf(history), [history]);
  const howFor = useCallback(
    (key: string) => howWasThisDone(journal, state, key),
    [journal, state],
  );
  return {
    rows,
    history,
    tail,
    exitKeys,
    exitStarts,
    exitClips,
    noteSettle,
    noteExitClip,
    finishExit,
    newest,
    replacements,
    howFor,
    hasConversation: !!chat?.groupId || rows.some((r) => r.kind !== 'card' && r.kind !== 'day'),
    hasEarlier: hasEarlierIn(state.view),
  };
}
