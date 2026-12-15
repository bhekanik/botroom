import {
  GroupChanged,
  GroupCreate,
  GroupCreated,
  GroupMember,
  GroupMessage,
  GroupOperation,
  GroupPosted,
  GroupRead,
  GroupRetry,
  GroupSettings,
  GroupTranscript,
  GroupTranscriptQuery,
  GroupWindowView,
} from '../../contracts/index.ts';
import { ChatRetried } from '../../contracts/index.ts';
import {
  GroupMessageInteractionsRead,
  GroupMessageInteractionsView,
  GroupReactionSet,
  GroupReactionReceipt,
  type GroupMessageTargetValue,
} from '../../contracts/index.ts';
import type { z } from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import { ApplicationFailure } from '../access/index.ts';
import { sessionOperations } from './session-operations.ts';
import { parseInput } from './refusals.ts';

type Model = { provider: string; id: string } | undefined;
type GroupWindow = {
  mode: 'tail' | 'before' | 'after' | 'entry';
  value: string | null;
  limit: number | null;
};
export type GroupDependencies = {
  assertPrincipal: (principal: Principal) => Promise<void>;
  interactions?: (
    principal: Principal,
    groupId: string,
    targets: GroupMessageTargetValue[],
  ) => Promise<unknown>;
  react?: (
    principal: Principal,
    groupId: string,
    change: z.infer<typeof GroupReactionSet>,
  ) => Promise<unknown>;
  transcript: (principal: Principal, groupId: string, window?: GroupWindow) => Promise<unknown>;
  window: (principal: Principal, groupId: string, runId: string) => Promise<unknown>;
  create: (
    principal: Principal,
    change: {
      name?: string | undefined;
      people: string[];
      botIds: string[];
      persistent: boolean;
      operationId: string;
      message?: { content: string; addressed?: string[] | undefined } | undefined;
    },
  ) => Promise<unknown>;
  post: (
    principal: Principal,
    groupId: string,
    change: {
      content: string;
      addressed?: string[] | undefined;
      operationId: string;
      replyTo?: GroupMessageTargetValue | undefined;
    },
  ) => Promise<unknown>;
  retry: (
    principal: Principal,
    groupId: string,
    change: { botId: string; operationId: string; model?: Model },
  ) => Promise<unknown>;
  read: (principal: Principal, groupId: string, through: number | undefined) => unknown;
  member: (
    principal: Principal,
    groupId: string,
    change: { person: string; add: boolean } | { botId: string; add: boolean },
  ) => Promise<unknown>;
  settings: (
    principal: Principal,
    groupId: string,
    change: { name?: string | undefined; persistent?: boolean | undefined; operationId: string },
  ) => unknown;
  leave: (principal: Principal, groupId: string) => Promise<unknown>;
  restore: (principal: Principal, groupId: string) => unknown;
};

export function createGroupApplication(deps: GroupDependencies) {
  const { write, bare } = sessionOperations(deps.assertPrincipal);
  return {
    readGroup(
      principal: Principal,
      groupId: string,
      input: Record<string, string | undefined> = {},
    ) {
      const query = parseInput(
        GroupTranscriptQuery,
        input,
        'one of before, after or entry, with an optional limit from 1 to 200',
      );
      const cursors = (['before', 'after', 'entry'] as const).filter(
        (key) => query[key] !== undefined,
      );
      if (cursors.length > 1)
        throw new ApplicationFailure('invalid_input', 'Use one of before, after or entry.');
      const mode = cursors[0] ?? 'tail';
      const window: GroupWindow | undefined = Object.keys(query).length
        ? {
            mode,
            value: mode === 'tail' ? null : query[mode]!,
            limit: query.limit ? Number(query.limit) : null,
          }
        : undefined;
      return bare(principal, 'read a group', GroupTranscript, () =>
        deps.transcript(principal, groupId, window),
      );
    },
    readGroupWindow(principal: Principal, groupId: string, runId: string) {
      return bare(principal, 'read what a bot saw in a group', GroupWindowView, () =>
        deps.window(principal, groupId, runId),
      );
    },
    readGroupMessageInteractions(principal: Principal, groupId: string, input: unknown) {
      const change = parseInput(GroupMessageInteractionsRead, input, 'up to 100 group messages');
      return bare(principal, 'read group reactions', GroupMessageInteractionsView, () => {
        if (!deps.interactions)
          throw new ApplicationFailure('unavailable', 'Group reactions are unavailable.');
        return deps.interactions(principal, groupId, change.targets);
      });
    },
    setGroupMessageReaction(principal: Principal, groupId: string, input: unknown) {
      return write(
        principal,
        'react to a group message',
        '{target, emoji, expectedRevision, operationId}',
        GroupReactionSet,
        input,
        GroupReactionReceipt,
        (change) => {
          if (!deps.react)
            throw new ApplicationFailure('unavailable', 'Group reactions are unavailable.');
          return deps.react(principal, groupId, change);
        },
      );
    },
    createGroup: (principal: Principal, input: unknown) =>
      write(
        principal,
        'start a group',
        '{name, people, botIds, persistent, operationId, message?}',
        GroupCreate,
        input,
        GroupCreated,
        (change) => deps.create(principal, change),
      ),
    postInGroup: (principal: Principal, groupId: string, input: unknown) =>
      write(
        principal,
        'post in a group',
        '{content, addressed?, operationId, replyTo?}',
        GroupMessage,
        input,
        GroupPosted,
        (change) => deps.post(principal, groupId, change),
      ),
    retryInGroup: (principal: Principal, groupId: string, input: unknown) =>
      write(
        principal,
        'retry a turn in a group',
        '{botId, operationId, model?}',
        GroupRetry,
        input,
        ChatRetried,
        (change) => deps.retry(principal, groupId, change),
      ),
    readGroupThrough: (principal: Principal, groupId: string, input: unknown) =>
      write(
        principal,
        'mark a group read',
        '{through?}',
        GroupRead,
        input,
        GroupChanged,
        ({ through }) => deps.read(principal, groupId, through),
      ),
    changeGroupMember: (principal: Principal, groupId: string, input: unknown) =>
      write(
        principal,
        'change who is in a group',
        '{person or botId, add, operationId}',
        GroupMember,
        input,
        GroupChanged,
        ({ operationId: _id, ...who }) => deps.member(principal, groupId, who),
      ),
    changeGroupSettings: (principal: Principal, groupId: string, input: unknown) =>
      write(
        principal,
        'change a group',
        '{name?, persistent?, operationId}',
        GroupSettings,
        input,
        GroupChanged,
        (change) => deps.settings(principal, groupId, change),
      ),
    leaveGroup: (principal: Principal, groupId: string, input: unknown) =>
      write(principal, 'leave a group', '{operationId}', GroupOperation, input, GroupChanged, () =>
        deps.leave(principal, groupId),
      ),
    restoreGroup: (principal: Principal, groupId: string, input: unknown) =>
      write(
        principal,
        'bring a group back',
        '{operationId}',
        GroupOperation,
        input,
        GroupChanged,
        () => deps.restore(principal, groupId),
      ),
  };
}
export type GroupApplication = ReturnType<typeof createGroupApplication>;
