import { z } from 'zod';

export const PEOPLE_OPERATIONS = [
  'people.list',
  'people.upsert',
  'people.merge',
  'people.delete',
] as const;

export const PersonOrigin = z.enum(['user', 'bot', 'meeting']);
export type PersonOriginValue = z.infer<typeof PersonOrigin>;

export const PersonCard = z.object({
  id: z.uuid(),
  displayName: z.string().min(1),
  aliases: z.array(z.string()),
  relationship: z.string(),
  notes: z.string(),
  origin: PersonOrigin,
  mentionCount: z.number().int().min(1),
  firstMentionedAt: z.number().int(),
  lastMentionedAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type PersonCardValue = z.infer<typeof PersonCard>;

export const PeopleList = z.object({
  people: z.array(PersonCard),
});

export const PersonUpsert = z.strictObject({
  id: z.uuid().optional(),
  displayName: z.string().trim().min(1).max(80),
  aliases: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  relationship: z.string().trim().max(80).optional(),
  notes: z.string().trim().max(2000).optional(),
});

export const PersonSaved = z.object({
  person: PersonCard,
  created: z.boolean(),
});

export const PersonMerge = z.strictObject({
  targetId: z.uuid(),
});

export const PersonDelete = z.strictObject({});

export const PersonDeleted = z.object({
  id: z.string(),
  deleted: z.boolean(),
});
