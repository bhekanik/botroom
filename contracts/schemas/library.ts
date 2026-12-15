import { z } from './schema.ts';
import type {
  LibraryList as List,
  LibrarySaved as Saved,
  LibraryRemoved as Removed,
  LibraryDeleted as Deleted,
} from '../generated/api-types.generated.ts';

const common = {
  id: z.string().min(1),
  jobId: z.string(),
  name: z.string(),
  bytes: z.number().int().nonnegative(),
  created: z.number().int(),
  chatId: z.string().min(1),
  mine: z.boolean().optional(),
  request: z.number().int().nonnegative().optional(),
  inputEntryId: z.string().optional(),
};
export const LibraryList = z.looseObject({
  artifacts: z.array(
    z.union([
      z.looseObject({
        ...common,
        kind: z.string().refine((kind) => kind !== 'link'),
        hash: z.string(),
      }),
      z.looseObject({
        ...common,
        kind: z.string().refine((kind) => kind === 'link'),
        url: z.string(),
        source: z.string(),
      }),
    ]),
  ),
});
export const LibrarySaved = z.looseObject({
  id: z.string().min(1),
  name: z.string(),
  replayed: z.boolean(),
});
export const LibraryRemoved = z.looseObject({ id: z.string().min(1), removed: z.boolean() });
export const LibraryDeleted = z.looseObject({
  deleted: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
});

export function parseLibraryList(input: unknown): List {
  const result = LibraryList.safeParse(input);
  if (!result.success) throw new Error('The Library did not load. Try again.');
  return result.data;
}
export function parseLibrarySaved(input: unknown): Saved {
  const result = LibrarySaved.safeParse(input);
  if (!result.success) throw new Error('Botroom did not confirm the save. Try again.');
  return result.data;
}
export function parseLibraryRemoved(input: unknown): Removed {
  const result = LibraryRemoved.safeParse(input);
  if (!result.success) throw new Error('Botroom did not confirm the removal. Try again.');
  return result.data;
}
export function parseLibraryDeleted(input: unknown): Deleted {
  const result = LibraryDeleted.safeParse(input);
  if (!result.success) throw new Error('Botroom did not confirm the deletion. Try again.');
  return result.data;
}
