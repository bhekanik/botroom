import type { Type as TypeBuilder } from '@earendil-works/pi-ai';
import { ACTIONS, LIMITS } from './job-search-request.ts';

export function jobSearchParameters(Type: typeof TypeBuilder) {
  return Type.Object(
    {
      action: Type.Union(ACTIONS.map((value) => Type.Literal(value))),
      titles: Type.Optional(
        Type.Array(Type.String({ minLength: 1, maxLength: LIMITS.titleChars }), {
          minItems: 1,
          maxItems: LIMITS.titles,
          description: 'Role or job-title words to match. For team, the order is priority.',
        }),
      ),
      title: Type.Optional(
        Type.String({
          minLength: 1,
          maxLength: LIMITS.titleChars,
          description: 'One title; the same as titles with one item.',
        }),
      ),
      company: Type.Optional(
        Type.String({
          minLength: 1,
          maxLength: LIMITS.companyChars,
          description: 'A company name for contacts, like "Stripe".',
        }),
      ),
      company_url: Type.Optional(
        Type.String({
          minLength: 1,
          maxLength: LIMITS.urlChars,
          description: 'A LinkedIn company URL, for roles at one company or for team.',
        }),
      ),
      profile_url: Type.Optional(
        Type.String({
          minLength: 1,
          maxLength: LIMITS.urlChars,
          description: 'A LinkedIn profile URL, for email.',
        }),
      ),
      city: Type.Optional(Type.String({ minLength: 1, maxLength: LIMITS.locationChars })),
      country: Type.Optional(
        Type.String({
          minLength: 2,
          maxLength: 2,
          description: 'Two-letter country code, like CA.',
        }),
      ),
      workplace: Type.Optional(
        Type.Union(
          ['On-site', 'Hybrid', 'Remote OK', 'Remote Solely'].map((value) => Type.Literal(value)),
        ),
      ),
      seniority: Type.Optional(
        Type.Union(
          ['C-Team', 'VP', 'Director', 'Manager', 'Staff', 'Other'].map((value) =>
            Type.Literal(value),
          ),
        ),
      ),
      days: Type.Optional(
        Type.Integer({
          minimum: 1,
          maximum: 3650,
          description: 'Only postings from the last N days.',
        }),
      ),
      query: Type.Optional(
        Type.String({
          minLength: 1,
          maxLength: LIMITS.queryChars,
          description: 'For public_context: the person or company and the work to look for.',
        }),
      ),
      limit: Type.Optional(Type.Integer({ minimum: 1, maximum: LIMITS.maxResults })),
      cursor: Type.Optional(
        Type.String({
          minLength: 1,
          maxLength: LIMITS.cursorChars,
          description: 'The cursor a previous result returned, for the next page.',
        }),
      ),
      credential: Type.Optional(
        Type.String({
          minLength: 1,
          maxLength: 100,
          description:
            'The vault secret to use, written as {{secret:firecrawl_api_key}}. Leave it out for that default.',
        }),
      ),
    },
    { additionalProperties: false },
  );
}
