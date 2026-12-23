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
import { Button } from '@/components/ui/button';
import { Empty } from '@/components/ui/empty';

function LoadFailed({ retrying, onRetry }: { retrying: boolean; onRetry: () => void }) {
  return (
    <Empty role="alert" className="py-6 text-sm text-muted-foreground px-0">
      <p>Couldn’t load this group.</p>
      <Button onClick={onRetry} disabled={retrying} variant="outline">
        Try again
      </Button>
    </Empty>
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
    <Button
      disabled={loading}
      onClick={() => {
        void load();
      }}
      variant="quiet"
      className="min-h-11 justify-center py-3 text-xs"
    >
      {loading ? 'Loading earlier messages…' : 'Load earlier messages'}
    </Button>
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
