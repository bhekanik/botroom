import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  parseGroupTranscript,
  parseGroupCreated,
  parseGroupChanged,
  parseGroupPosted,
  parseGroupWindow,
} from '../../../contracts/generated/client.generated.mjs';
import { GroupTranscriptReader, type GroupCursor } from './group-transcript-window';
import type {
  GroupCreate,
  GroupTranscriptClient,
  MessageTarget,
} from '../../../contracts/generated/api-types.generated.ts';
import { ApiError, getV1, newRequestId, postV1 } from './api';
import type { Group, WorkspaceState } from './schema';

export { GroupTranscriptSchema as TranscriptSchema } from '../../../contracts/generated/client.generated.mjs';
export type Transcript = GroupTranscriptClient;
export type TranscriptItem = Transcript['items'][number];

export const groupKey = (groupId: string) => ['group', groupId] as const;

export function useGroupTranscript(groupId: string | null) {
  const client = useQueryClient();
  return useQuery({
    queryKey: groupKey(groupId ?? ''),
    queryFn: ({ signal }) => groupReader(client, groupId!).tail(signal),
    enabled: !!groupId,
    retry: false,
  });
}

const readers = new WeakMap<QueryClient, Map<string, GroupTranscriptReader<Transcript>>>();
function groupReader(client: QueryClient, groupId: string): GroupTranscriptReader<Transcript> {
  let held = readers.get(client);
  if (!held) {
    held = new Map();
    readers.set(client, held);
  }
  const existing = held.get(groupId);
  if (existing?.current()) return existing;
  const query = client.getQueryCache().find({ queryKey: groupKey(groupId), exact: true });
  const reader = new GroupTranscriptReader<Transcript>(
    async (cursor: GroupCursor, signal) => {
      const search = new URLSearchParams({ limit: '100', ...cursor });
      const page = parseGroupTranscript(
        await getV1(`/api/v1/groups/${encodeURIComponent(groupId)}/transcript?${search}`, signal),
      );
      if (
        page.group.id !== groupId ||
        new Set(page.items.map((item) => item.id)).size !== page.items.length
      )
        throw new Error('Could not read this group. Try again.');
      if (
        page.window &&
        (page.window.start + page.items.length > page.window.total ||
          page.window.firstId !== (page.items[0]?.id ?? null) ||
          page.window.lastId !== (page.items.at(-1)?.id ?? null))
      )
        throw new Error('Could not read this group’s message window. Try again.');
      return page;
    },
    () => client.getQueryData<Transcript>(groupKey(groupId)),
    (page) => client.setQueryData(groupKey(groupId), page),
    () =>
      !!query &&
      client.getQueryCache().find({ queryKey: groupKey(groupId), exact: true }) === query,
  );
  held.set(groupId, reader);
  return reader;
}
export async function loadEarlierGroup(client: QueryClient, groupId: string) {
  await groupReader(client, groupId).earlier();
}
export async function loadGroupSource(client: QueryClient, groupId: string, id: string) {
  await groupReader(client, groupId).source(id);
}

export const groupWindowKey = (groupId: string, runId: string) =>
  ['group-window', groupId, runId] as const;
export function useGroupWindow(groupId: string, runId: string, enabled: boolean) {
  return useQuery({
    queryKey: groupWindowKey(groupId, runId),
    queryFn: async ({ signal }) =>
      parseGroupWindow(
        await getV1(
          `/api/v1/groups/${encodeURIComponent(groupId)}/windows/${encodeURIComponent(runId)}`,
          signal,
        ),
      ),
    enabled,
    retry: false,
    staleTime: Infinity,
  });
}

export function openGroups(state: Pick<WorkspaceState, 'groups'>): Group[] {
  return state.groups.filter((group) => !group.archived);
}
export function tidiedGroups(state: Pick<WorkspaceState, 'groups'>): Group[] {
  return state.groups.filter((group) => group.archived);
}

export function groupTitle(group: Group, botName: (id: string) => string): string {
  if (group.name) return group.name;
  const people = group.people.filter((p) => !p.you).map((p) => p.name ?? 'Someone');
  return [...people, ...group.bots.map(botName)].join(', ') || 'Untitled group';
}

export function mentioned(content: string, bots: { id: string; name: string }[]): string[] {
  const byName = [...bots].sort((a, b) => b.name.length - a.name.length);
  const found = new Set<string>();
  for (const match of content.matchAll(
    /(?<![\p{L}\p{N}_])@([\p{L}\p{N}_][\p{L}\p{N}_ .'-]{0,79})/gu,
  )) {
    const words = match[1]!.toLowerCase();
    const bot = byName.find(
      (candidate) =>
        words.startsWith(candidate.name.toLowerCase()) &&
        !/[\p{L}\p{N}_]/u.test(words.charAt(candidate.name.length)),
    );
    if (bot) found.add(bot.id);
  }
  return [...found];
}

const groupPath = (groupId: string, action: string) =>
  `/api/v1/groups/${encodeURIComponent(groupId)}/${action}`;
export const groupActions = {
  create: async (body: Omit<GroupCreate, 'operationId'>) =>
    parseGroupCreated(await postV1('/api/v1/groups', { ...body, operationId: newRequestId() })),
  send: async (
    groupId: string,
    content: string,
    addressed: string[],
    requestId: string,
    replyTo?: MessageTarget,
  ) => {
    try {
      return parseGroupPosted(
        await postV1(groupPath(groupId, 'messages'), {
          content,
          addressed,
          operationId: requestId,
          ...(replyTo ? { replyTo } : {}),
        }),
      );
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new Error(
        'Could not confirm whether your message was sent. Send again retries the same message.',
      );
    }
  },
  read: async (groupId: string, through?: number) =>
    parseGroupChanged(await postV1(groupPath(groupId, 'read'), through ? { through } : {})),
  member: async (groupId: string, who: { person: string } | { botId: string }, add: boolean) =>
    parseGroupChanged(
      await postV1(groupPath(groupId, 'members'), { ...who, add, operationId: newRequestId() }),
    ),
  settings: async (groupId: string, change: { name?: string; persistent?: boolean }) =>
    parseGroupChanged(
      await postV1(groupPath(groupId, 'settings'), { ...change, operationId: newRequestId() }),
    ),
  leave: async (groupId: string) =>
    parseGroupChanged(await postV1(groupPath(groupId, 'leave'), { operationId: newRequestId() })),
  restore: async (groupId: string) =>
    parseGroupChanged(await postV1(groupPath(groupId, 'restore'), { operationId: newRequestId() })),
};
