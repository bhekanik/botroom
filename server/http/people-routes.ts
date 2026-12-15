import type { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { envelope, people } from '../../contracts/index.ts';
import { ApplicationFailure } from '../access/index.ts';
import type { PeopleApplication } from '../application/index.ts';
import { operationBuilder, pathParameter, queryParameter } from './openapi-operation.ts';
import type { Application, Environment, HttpRouteContext } from './route-context.ts';

export const PEOPLE_OUTPUTS = {
  PersonCard: people.PersonCard,
  PeopleList: people.PeopleList,
  PersonSaved: people.PersonSaved,
  PersonDeleted: people.PersonDeleted,
};

export const PEOPLE_INPUTS = {
  PersonUpsert: people.PersonUpsert,
  PersonMerge: people.PersonMerge,
  PersonDelete: people.PersonDelete,
};

export const PEOPLE_ENVELOPES = Object.fromEntries(
  Object.entries(PEOPLE_OUTPUTS).map(([name, schema]) => [`${name}Envelope`, envelope(schema)]),
);

export function registerPeopleRoutes(app: Hono<Environment>, ctx: HttpRouteContext) {
  const { application, principal, uniqueQuery, noQuery, jsonBody, reply } = ctx;
  const ops = () => {
    if (
      !application.listPeople ||
      !application.upsertPerson ||
      !application.mergePerson ||
      !application.deletePerson
    )
      throw new ApplicationFailure('unavailable', 'People directory is unavailable.');
    return application as Application & Required<PeopleApplication>;
  };

  app.get('/api/v1/people', async (c) => {
    const query = uniqueQuery(c.req.url, ['q']);
    return reply(c, await ops().listPeople(principal(c.env.principal), query));
  });

  app.post('/api/v1/people', bodyLimit({ maxSize: 32_768 }), async (c) => {
    noQuery(c.req.url);
    const saved = await ops().upsertPerson(principal(c.env.principal), await jsonBody(c));
    return reply(c, saved, saved.created ? 201 : 200);
  });

  app.post('/api/v1/people/:personId/merge', bodyLimit({ maxSize: 4096 }), async (c) => {
    noQuery(c.req.url);
    return reply(
      c,
      await ops().mergePerson(
        principal(c.env.principal),
        c.req.param('personId'),
        await jsonBody(c),
      ),
    );
  });

  app.post('/api/v1/people/:personId/delete', bodyLimit({ maxSize: 4096 }), async (c) => {
    noQuery(c.req.url);
    return reply(
      c,
      await ops().deletePerson(
        principal(c.env.principal),
        c.req.param('personId'),
        await jsonBody(c),
      ),
    );
  });
}

export function peoplePaths(json: (name: string) => unknown) {
  const operation = operationBuilder(json);
  const personId = pathParameter('personId');
  return {
    '/api/v1/people': {
      get: operation(
        'people.list',
        "The signed-in account's shared People directory, optionally filtered by name, alias, or relationship",
        'PeopleList',
        { parameters: [queryParameter('q')], refusals: ['400', '401', '403'] },
      ),
      post: operation(
        'people.upsert',
        'Create or update a person card in the shared People directory',
        'PersonSaved',
        { body: 'PersonUpsert', status: '201', refusals: ['400', '401', '403', '404'] },
      ),
    },
    '/api/v1/people/{personId}/merge': {
      post: operation(
        'people.merge',
        'Merge one person card into another, combining aliases, notes, and mention counts',
        'PersonSaved',
        { parameters: [personId], body: 'PersonMerge', refusals: ['400', '401', '403', '404'] },
      ),
    },
    '/api/v1/people/{personId}/delete': {
      post: operation(
        'people.delete',
        'Forget a person card from the shared People directory',
        'PersonDeleted',
        { parameters: [personId], body: 'PersonDelete', refusals: ['400', '401', '403', '404'] },
      ),
    },
  };
}
