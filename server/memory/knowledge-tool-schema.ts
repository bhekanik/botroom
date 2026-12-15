import type { TSchema, Type as TypeBuilder } from '@earendil-works/pi-ai';
import { opaque } from './knowledge-content.ts';

export function knowledgeNoteSchema(Type: typeof TypeBuilder) {
  const optional = <Schema extends TSchema>(schema: Schema) =>
    Type.Optional(Type.Union([schema, Type.Null()]));
  const time = () =>
    optional(
      Type.String({ maxLength: 40, description: 'A date or time that Date.parse accepts.' }),
    );
  return Type.Object(
    {
      title: Type.String({ minLength: 1, maxLength: 120 }),
      body: Type.String({ minLength: 1, maxLength: 8000 }),
      type: optional(
        Type.Union(['fact', 'concept', 'project', 'synthesis'].map((value) => Type.Literal(value))),
      ),
      tags: optional(
        Type.Array(
          Type.String({
            minLength: 1,
            maxLength: 100,
            description: 'Letters, numbers, underscores or hyphens, with slash-separated levels.',
          }),
          { maxItems: 16 },
        ),
      ),
      links: optional(
        Type.Array(
          Type.Object(
            {
              type: Type.Union(
                ['related', 'supports', 'contradicts', 'supersedes'].map((value) =>
                  Type.Literal(value),
                ),
              ),
              id: Type.String({ pattern: opaque.source }),
            },
            { additionalProperties: false },
          ),
          { maxItems: 16 },
        ),
      ),
      claim: optional(
        Type.Union(['observation', 'inference', 'commitment'].map((value) => Type.Literal(value))),
      ),
      eventTime: time(),
      validFrom: time(),
      validUntil: time(),
      confidence: optional(Type.Number({ minimum: 0, maximum: 1 })),
      sensitivity: optional(Type.Union([Type.Literal('ordinary'), Type.Literal('sensitive')])),
    },
    {
      additionalProperties: false,
      description:
        'Complete note content, also when updating. Only title and body are required. Omitted or null optional fields use their defaults. Times, hierarchical tags, validity order and credentials receive canonical validation before saving.',
    },
  );
}
