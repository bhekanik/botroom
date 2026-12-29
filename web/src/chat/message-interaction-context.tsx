import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { newActionId, errorMessage } from '@/data';
import { cn, haptic, runInOrder } from '@/lib';
import type { Row } from '@/transcript';
import {
  messageInteractionKey,
  messageTargetKey,
  readMessageInteractions,
  setMessageReaction,
} from './message-interactions-api';
import {
  chooseReaction,
  pendingReaction,
  ReactionRecovery,
  reactionKeepsOperation,
} from './reaction-recovery';
import type {
  MessageQuote,
  MessageTarget,
  MessageInteractionsView,
  ReactionSet,
} from '../../../contracts/generated/api-types.generated.ts';
import { useToast } from '@/components';
import { useWorkspace } from '@/workspace-context';
import { Button } from '@/components/ui/button';

type MessageState = MessageInteractionsView['messages'][number];
type Interaction = {
  message: (target: MessageTarget) => MessageState | undefined;
  pending: boolean;
  saving: (target: MessageTarget) => boolean;
  readFailed: boolean;
  reload: () => void;
  choose: (target: MessageTarget, emoji: string | null) => Promise<boolean>;
  reveal: (target: MessageTarget) => void;
  unconfirmed: boolean;
  retry: () => void;
  dismiss: () => void;
};
const InteractionContext = createContext<Interaction | null>(null);
export const useMessageInteraction = () => useContext(InteractionContext);
const noRows: readonly Row[] = [];

export function MessageInteractionScope({
  chatId,
  context,
  rows = noRows,
  targets: groupTargets,
  scope = 'chat',
  reveal,
  children,
}: {
  chatId: string | null;
  context: string | null;
  rows?: readonly Row[];
  targets?: readonly MessageTarget[];
  scope?: 'chat' | 'group';
  reveal: (target: MessageTarget) => void;
  children: ReactNode;
}) {
  const targets = useMemo(() => {
    const unique = new Map<string, MessageTarget>();
    for (const target of groupTargets ?? []) unique.set(messageTargetKey(target), target);
    for (const row of rows)
      if ((row.kind === 'user' || row.kind === 'bot') && row.messageTarget)
        unique.set(messageTargetKey(row.messageTarget), row.messageTarget);
    return [...unique.values()];
  }, [rows, groupTargets]);
  const signature = JSON.stringify(targets);
  const storageId = chatId && scope === 'group' ? `group:${chatId}` : chatId;
  const queryKey = useMemo(
    () => messageInteractionKey(storageId ?? '', context ?? '', signature),
    [storageId, context, signature],
  );
  const client = useQueryClient(),
    toast = useToast(),
    { settled } = useWorkspace();
  const recovery = useMemo(() => new ReactionRecovery(sessionStorage), []);
  const [pending, setPending] = useState(false),
    inFlight = useRef(false);
  const [unconfirmed, setUnconfirmed] = useState(() =>
    context && chatId ? recovery.read(context, storageId!) : null,
  );
  const current = useRef({ chatId: storageId, context });
  useLayoutEffect(() => {
    current.current = { chatId: storageId, context };
    return () => {
      current.current = { chatId: null, context: null };
    };
  }, [storageId, context]);
  const query = useQuery({
    queryKey,
    enabled: settled && !!chatId && !!context && targets.length > 0,
    queryFn: async ({ signal }): Promise<MessageInteractionsView> => {
      const messages: MessageState[] = [];
      const offsets = Array.from(
        { length: Math.ceil(targets.length / 100) },
        (_, index) => index * 100,
      );
      await runInOrder(offsets, async (offset) => {
        signal.throwIfAborted();
        messages.push(
          ...(await readMessageInteractions(chatId!, targets.slice(offset, offset + 100), scope))
            .messages,
        );
      });
      return { messages };
    },
    staleTime: 250,
    retry: false,
  });
  const messages = useMemo(
    () =>
      new Map(
        (query.data?.messages ?? []).map((message) => [messageTargetKey(message.target), message]),
      ),
    [query.data],
  );
  const submit = useCallback(
    async (input: ReactionSet): Promise<boolean> => {
      if (!chatId || !context || inFlight.current) return false;
      inFlight.current = true;
      setPending(true);
      try {
        recovery.save(context, storageId!, input);
        setUnconfirmed(input);
        await client.cancelQueries({ queryKey });
        const result = await setMessageReaction(chatId, input, scope);
        recovery.clear(context, storageId!, input.operationId);
        if (current.current.chatId !== storageId || current.current.context !== context)
          return false;
        setUnconfirmed(null);
        client.setQueryData<MessageInteractionsView>(queryKey, (old) => ({
          messages: (old?.messages ?? []).map((value) =>
            messageTargetKey(value.target) === messageTargetKey(input.target)
              ? result.message
              : value,
          ),
        }));
        void client.invalidateQueries({ queryKey: messageInteractionKey(storageId!, context) });
        return true;
      } catch (error) {
        if (current.current.chatId !== storageId || current.current.context !== context)
          return false;
        if (!reactionKeepsOperation(error)) {
          recovery.clear(context, storageId!, input.operationId);
          setUnconfirmed(null);
        }
        toast.show(errorMessage(error));
        void client.invalidateQueries({ queryKey });
        return false;
      } finally {
        inFlight.current = false;
        setPending(false);
      }
    },
    [chatId, storageId, scope, context, client, queryKey, recovery, toast],
  );
  const choose = useCallback(
    async (target: MessageTarget, emoji: string | null): Promise<boolean> => {
      const message = messages.get(messageTargetKey(target));
      if (!chatId || !context || !message) return false;
      const choice = chooseReaction(
        recovery.read(context, storageId!),
        target,
        emoji,
        message.revision,
        newActionId(),
      );
      if (choice.disposition === 'refused') {
        toast.show('Confirm your pending reaction before choosing another.');
        return false;
      }
      if (choice.disposition === 'new' && !inFlight.current) haptic('reaction');
      return submit(choice.input);
    },
    [chatId, storageId, context, messages, recovery, submit, toast],
  );
  const reload = useCallback(() => {
    void client.invalidateQueries({ queryKey });
  }, [client, queryKey]);
  const dismiss = useCallback(() => {
    if (!context || !storageId || !unconfirmed) return;
    recovery.clear(context, storageId, unconfirmed.operationId);
    setUnconfirmed(null);
  }, [context, storageId, unconfirmed, recovery]);
  const value = useMemo<Interaction>(
    () => ({
      message: (target) => {
        const message = messages.get(messageTargetKey(target));
        return pending && unconfirmed && message ? pendingReaction(message, unconfirmed) : message;
      },
      saving: (target) =>
        pending &&
        !!unconfirmed &&
        messageTargetKey(target) === messageTargetKey(unconfirmed.target),
      pending,
      readFailed: query.isError,
      reload,
      choose,
      reveal,
      unconfirmed: !!unconfirmed,
      retry: () => {
        if (unconfirmed) void submit(unconfirmed);
      },
      dismiss,
    }),
    [messages, pending, query.isError, reload, choose, reveal, unconfirmed, submit, dismiss],
  );
  return <InteractionContext.Provider value={value}>{children}</InteractionContext.Provider>;
}

export function ReactionRecoveryNotice() {
  const value = useMessageInteraction();
  if (!value?.unconfirmed) return null;
  if (value.pending)
    return (
      <span role="status" className="sr-only">
        Saving your reaction…
      </span>
    );
  return (
    <div
      role="status"
      className="flex shrink-0 items-center justify-center gap-2 px-4 py-2 text-xs text-muted-foreground"
    >
      Your last reaction is not confirmed.
      <Button onClick={value.retry} variant="link" className="min-h-11 font-normal">
        Try again
      </Button>
      <Button onClick={value.dismiss} variant="link" className="min-h-11 font-normal">
        Cancel
      </Button>
    </div>
  );
}

export function QuotedSource({
  quote,
  botName,
  onBubble = false,
}: {
  quote: MessageQuote & { authorName?: string | null };
  botName: string;
  onBubble?: boolean;
}) {
  const interaction = useMessageInteraction();
  return (
    <Button
      onClick={() => interaction?.reveal(quote.target)}
      aria-label={`Go to the message from ${quote.authorName ?? (quote.role === 'user' ? 'you' : botName)}`}
      variant="bare"
      className={cn(
        'mb-2 block w-full border-l-2 pl-2.5 text-left text-xs leading-5',
        onBubble ? 'border-current/45' : 'border-primary',
      )}
    >
      <span className="block font-medium">
        {quote.authorName ?? (quote.role === 'user' ? 'You' : botName)}
      </span>
      <span className={cn('line-clamp-2', onBubble ? 'opacity-90' : 'text-muted-foreground')}>
        {quote.text}
      </span>
    </Button>
  );
}
