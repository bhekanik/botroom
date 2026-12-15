import { getV1, postV1 } from '@/data/api';
import type {
  PeopleList,
  PersonCard,
  PersonDeleted,
  PersonSaved,
} from '../../../contracts/generated/api-types.generated.ts';

export type { PersonCard };

export const listPeople = async (query?: string, signal?: AbortSignal): Promise<PeopleList> => {
  const q = query?.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
  const list = (await getV1(`/api/v1/people${q}`, signal)) as PeopleList;
  if (!Array.isArray(list?.people)) throw new Error('Couldn’t load people.');
  return list;
};

export const upsertPerson = async (input: {
  id?: string;
  displayName: string;
  aliases?: string[];
  relationship?: string;
  notes?: string;
}): Promise<PersonSaved> =>
  (await postV1('/api/v1/people', {
    ...(input.id ? { id: input.id } : {}),
    displayName: input.displayName,
    ...(input.aliases !== undefined ? { aliases: input.aliases } : {}),
    ...(input.relationship !== undefined ? { relationship: input.relationship } : {}),
    ...(input.notes !== undefined ? { notes: input.notes } : {}),
  })) as PersonSaved;

export const mergePerson = async (sourceId: string, targetId: string): Promise<PersonSaved> =>
  (await postV1(`/api/v1/people/${encodeURIComponent(sourceId)}/merge`, {
    targetId,
  })) as PersonSaved;

export const deletePerson = async (personId: string): Promise<PersonDeleted> =>
  (await postV1(`/api/v1/people/${encodeURIComponent(personId)}/delete`, {})) as PersonDeleted;
