import { createContext, useContext } from 'react';
import type { ApiError, Bot, Chat, SentFile, WorkspaceState } from '@/data';
import type { Activity, FaceSpec } from '@/faces';
import type { WorkspaceSearch } from '@/routes';
import type { MessageQuote } from '../../../contracts/generated/api-types.generated.ts';

export type Sending = {
  chatId: string | null;
  botId: string;
  started: number;
  text?: string;
  replyTo?: MessageQuote;
  files?: readonly SentFile[];
};

export const GrantVisitContext = createContext<{
  grantVisit?: string;
  claimGrant?: (visit: string) => boolean;
  dismissGrant?: () => void;
}>({});

export type WorkspaceValue = {
  state: WorkspaceState;
  loadingChat: boolean;
  settled: boolean;
  error: ApiError | null;
  bot: Bot | null;
  chat: Chat | null;
  botId: string | null;
  chatId: string | null;
  faces: Map<string, FaceSpec>;
  activity: (botId: string) => Activity;
  refresh: (chatId?: string) => Promise<void>;
  openBot: (botId: string, target?: 'attention' | 'conversation') => void;
  openDesk: (botId: string, carry?: WorkspaceSearch) => Promise<string>;
  openChat: (botId: string, chatId: string | null, card?: string) => void;
  sending: Sending | null;
  setSending: (value: Sending | null) => void;
  card: string | undefined;
  grant?: 'open';
  narrow: boolean;
  panelSheet: boolean;
  settingsPage: boolean;
  openNewBot: (name?: string) => void;
  groupId: string | null;
  openGroup: (groupId: string) => void;
  openNewGroup: () => void;
  home: boolean;
  openHome: () => void;
};

export const WorkspaceContext = createContext<WorkspaceValue | null>(null);
export function useWorkspace(): WorkspaceValue {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error('useWorkspace outside WorkspaceContext');
  return value;
}
