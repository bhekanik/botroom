import { GROUP_PASS_RULE } from './group-pass.ts';
import type { Groups } from './groups.ts';

export type GroupPerson = { key: string; name?: string | null };

export const GROUP_ESCALATION_RULE =
  'When a judgement call belongs to a person here, start a line with @ and their name to ask them; only they are told.';

export function groupNote(
  chat: { id: string },
  {
    groups,
    people,
  }: { groups: Pick<Groups, 'groupOfChat' | 'people'>; people: () => GroupPerson[] },
): string {
  const groupId = groups.groupOfChat(chat.id);
  if (!groupId) return '';
  const names = groups
    .people(groupId)
    .map((key) => people().find((person) => person.key === key)?.name ?? 'Someone');
  return `You are in a group with ${names.join(', ')}. Everyone here sees your replies. Use only what was said in this group and notes everyone here may see. Never reveal or hint at anyone's private chats. Act for the person who asked, on their computers. People's messages arrive as a digest; answer the latest request addressed to you. ${GROUP_ESCALATION_RULE} ${GROUP_PASS_RULE}\n`;
}
