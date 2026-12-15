import type { Bot, WorkItem } from '@/data';
import { findBotTemplate } from '../../../contracts/display/bot-library';

export type Starter = { label: string; prompt: string };

const GENERIC: Starter[] = [
  { label: 'Give it a job', prompt: 'Your job is to ' },
  { label: 'Create a teammate', prompt: 'Create a specialist bot to help you with ' },
  { label: 'Research a topic', prompt: 'Help me research ' },
];
const ACTIVE = new Set(['open', 'waiting', 'blocked']);
const LIMIT = 3;
const LABEL_MAX = 44;

const shorten = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
const firstSentence = (text: string) =>
  (/^.*?[.!?](?=\s|$)/s.exec(text.trim())?.[0] ?? text.trim()).replace(/\s+/g, ' ');

export function starters(
  bot: Pick<Bot, 'instructions'> & { name?: string },
  work: Pick<WorkItem, 'title' | 'status' | 'priority'>[],
): Starter[] {
  const out: Starter[] = [];
  const open = work
    .filter((item) => ACTIVE.has(item.status) && item.title.trim())
    .sort((a, b) => b.priority - a.priority);
  for (const item of open) {
    out.push({
      label: shorten(`Continue: ${item.title.trim()}`, LABEL_MAX),
      prompt: `Let’s continue: ${item.title.trim()}`,
    });
    if (out.length === LIMIT) return out;
  }
  const template = bot.name ? findBotTemplate(bot.name) : null;
  if (template) {
    for (const starter of template.starterPrompts) {
      if (out.length === LIMIT) return out;
      out.push(starter);
    }
  }
  const job = firstSentence(bot.instructions ?? '');
  if (job && out.length < LIMIT)
    out.push({
      label: shorten(`Start: ${job.replace(/[.!?]$/, '')}`, LABEL_MAX),
      prompt: `Start on your job: ${job}`,
    });
  for (const generic of GENERIC) {
    if (out.length === LIMIT) break;
    out.push(generic);
  }
  return out.slice(0, LIMIT);
}
