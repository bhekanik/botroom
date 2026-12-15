import {
  PeopleList,
  PersonDelete,
  PersonDeleted,
  PersonMerge,
  PersonSaved,
  PersonUpsert,
} from '../../contracts/index.ts';
import type { z } from 'zod';
import type { Principal } from '../access/index.ts';
import { ApplicationFailure } from '../access/index.ts';
import { PEOPLE_LIMITS, PeopleInputError, type PeopleStore } from '../memory/index.ts';

export type PeopleApplicationDependencies = {
  assertPrincipal: (principal: Principal) => Promise<void>;
  people: PeopleStore;
};

export function createPeopleApplication(deps: PeopleApplicationDependencies) {
  async function session(principal: Principal) {
    await deps.assertPrincipal(principal);
    if (principal.token)
      throw new ApplicationFailure(
        'operation_denied',
        'A token cannot view or edit your People directory. Sign in to the app.',
      );
  }

  function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
    const result = schema.safeParse(input);
    if (result.success) return result.data;
    const path = result.error.issues[0]?.path ?? [];
    const field = path[0];
    let message = 'Check the person’s details and try again.';
    if (field === 'displayName')
      message = `Enter a name of up to ${PEOPLE_LIMITS.displayName} characters.`;
    if (field === 'relationship')
      message = `Limit the relationship to ${PEOPLE_LIMITS.relationship} characters.`;
    if (field === 'notes') message = `Limit notes to ${PEOPLE_LIMITS.notes} characters.`;
    if (field === 'aliases')
      message =
        path.length > 1
          ? `Enter between 1 and ${PEOPLE_LIMITS.alias} characters per alias.`
          : `Keep at most ${PEOPLE_LIMITS.aliases} aliases.`;
    throw new ApplicationFailure('invalid_input', message);
  }

  function mapError(error: unknown): never {
    if (!(error instanceof PeopleInputError)) throw error;
    const { message } = error;
    if (message === 'Person not found.') throw new ApplicationFailure('not_found', message);
    throw new ApplicationFailure('invalid_input', message);
  }

  return {
    peopleAvailable: () => true,
    async listPeople(principal: Principal, query: Record<string, string>) {
      await session(principal);
      const q = typeof query.q === 'string' ? query.q.trim() : '';
      return PeopleList.parse({ people: deps.people.list(principal.account, q || undefined) });
    },
    async upsertPerson(principal: Principal, input: unknown) {
      await session(principal);
      const body = parse(PersonUpsert, input);
      try {
        const saved = deps.people.upsert(principal.account, {
          id: body.id,
          displayName: body.displayName,
          aliases: body.aliases,
          relationship: body.relationship,
          notes: body.notes,
          origin: 'user',
        });
        return PersonSaved.parse(saved);
      } catch (error) {
        mapError(error);
      }
    },
    async mergePerson(principal: Principal, personId: string, input: unknown) {
      await session(principal);
      const body = parse(PersonMerge, input);
      if (!/^[0-9a-f-]{36}$/i.test(personId))
        throw new ApplicationFailure('not_found', 'Person not found.');
      try {
        const person = deps.people.merge(principal.account, personId, body.targetId);
        return PersonSaved.parse({ person, created: false });
      } catch (error) {
        mapError(error);
      }
    },
    async deletePerson(principal: Principal, personId: string, input: unknown) {
      await session(principal);
      parse(PersonDelete, input);
      if (!/^[0-9a-f-]{36}$/i.test(personId))
        throw new ApplicationFailure('not_found', 'Person not found.');
      try {
        return PersonDeleted.parse(deps.people.remove(principal.account, personId));
      } catch (error) {
        mapError(error);
      }
    },
  };
}

export type PeopleApplication = ReturnType<typeof createPeopleApplication>;
