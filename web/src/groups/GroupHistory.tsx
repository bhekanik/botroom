import { useState, type RefObject, type UIEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { cn } from '@/lib';
import {
  errorMessage,
  loadEarlierGroup,
  type TranscriptItem,
  type useGroupTranscript,
} from '@/data';
import { useWorkspace } from '@/workspace-context';
import { useToast } from '@/components';
import { Items } from './GroupMessageItems';
import { SentInGroup, type useGroupSends } from './SentInGroup';

function LoadFailed({ retrying, onRetry }: { retrying: boolean; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center gap-2 py-6 text-center text-sm text-muted-foreground"
    >
      <p>Couldn’t load this group.</p>
      <button
        type="button"
        onClick={onRetry}
        disabled={retrying}
        className="h-8 rounded-[8px] border border-input px-3 text-sm text-foreground transition-colors duration-[120ms] hover:bg-accent disabled:opacity-50"
      >
        Try again
      </button>
    </div>
  );
}

function EarlierMessages({ groupId }: { groupId: string }) {
  const client = useQueryClient();
  const toast = useToast();
  const [loading, setLoading] = useState(false);
  const load = async () => {
    if (loading) return;
    setLoading(true);
    try {
      await loadEarlierGroup(client, groupId);
    } catch (error) {
      toast.show(errorMessage(error));
    } finally {
      setLoading(false);
    }
  };
  return (
    <button
      type="button"
      disabled={loading}
      onClick={() => {
        void load();
      }}
      className="min-h-11 py-3 text-center text-xs text-muted-foreground hover:text-foreground"
    >
      {loading ? 'Loading earlier messages…' : 'Load earlier messages'}
    </button>
  );
}

export function GroupHistory({
  groupId,
  singleBot,
  query,
  scroller,
  sourceNodes,
  onScroll,
  onReply,
  writable,
  sends,
}: {
  groupId: string;
  singleBot: boolean;
  query: ReturnType<typeof useGroupTranscript>;
  scroller: RefObject<HTMLDivElement | null>;
  sourceNodes: RefObject<Map<string, HTMLLIElement>>;
  onScroll: (event: UIEvent<HTMLDivElement>) => void;
  onReply: (item: TranscriptItem, name: string) => void;
  writable: boolean;
  sends: ReturnType<typeof useGroupSends>['sends'];
}) {
  const { state, narrow } = useWorkspace();
  const transcript = query.data;
  return (
    <div
      ref={scroller}
      className="scroll-quiet min-h-0 flex-1 overflow-y-auto"
      tabIndex={-1}
      onScroll={onScroll}
    >
      <div
        className={cn(
          'mx-auto flex min-h-full w-full max-w-[720px] flex-col justify-end px-4 pb-4 sm:px-6',
          narrow ? 'pt-4' : 'pt-16',
        )}
      >
        {query.isError && (
          <LoadFailed retrying={query.isFetching} onRetry={() => void query.refetch()} />
        )}
        {transcript?.window?.hasEarlier && <EarlierMessages groupId={groupId} />}
        {transcript && (
          <Items
            transcript={transcript}
            singleBot={singleBot}
            zone={state.settings.timezone}
            onReply={onReply}
            writable={writable}
            sourceNodes={sourceNodes.current}
          />
        )}
        {sends.map((send) => (
          <SentInGroup key={send.operationId} send={send} singleBot={singleBot} />
        ))}
      </div>
    </div>
  );
}
