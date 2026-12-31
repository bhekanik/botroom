import type { Type as TypeBuilder } from 'typebox';
import { ApplicationFailure } from '../../access/index.ts';
import type { WhatsAppCard, WhatsAppContactCard, WhatsAppPlace, WhatsAppPoll } from './types.ts';

export type WhatsAppCardArgs = {
  location?: WhatsAppPlace;
  contact?: WhatsAppContactCard;
  poll?: WhatsAppPoll;
};

export const whatsAppCardFields = (Type: typeof TypeBuilder) => ({
  location: Type.Optional(
    Type.Object(
      {
        latitude: Type.Number({ minimum: -90, maximum: 90 }),
        longitude: Type.Number({ minimum: -180, maximum: 180 }),
        name: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
        address: Type.Optional(Type.String({ minLength: 1, maxLength: 400 })),
      },
      {
        additionalProperties: false,
        description: 'A map pin. Use coordinates from a source, never a guess.',
      },
    ),
  ),
  contact: Type.Optional(
    Type.Object(
      {
        name: Type.String({ minLength: 1, maxLength: 200 }),
        phone: Type.String({
          minLength: 5,
          maxLength: 40,
          description: 'Phone number with country code.',
        }),
        organization: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
      },
      { additionalProperties: false, description: 'A contact card to save or call.' },
    ),
  ),
  poll: Type.Optional(
    Type.Object(
      {
        question: Type.String({ minLength: 1, maxLength: 240 }),
        options: Type.Array(Type.String({ minLength: 1, maxLength: 100 }), {
          minItems: 2,
          maxItems: 12,
          description: 'Different short options. The person taps one.',
        }),
      },
      {
        additionalProperties: false,
        description:
          'A question the person answers with one tap. Not for approval of an action, which needs its own card.',
      },
    ),
  ),
});

export function cardOf(args: WhatsAppCardArgs, hasOther: boolean): WhatsAppCard | null {
  const cards: WhatsAppCard[] = [
    ...(args.location ? [{ place: args.location }] : []),
    ...(args.contact ? [{ contact: args.contact }] : []),
    ...(args.poll ? [{ poll: args.poll }] : []),
  ];
  if (cards.length > 1 || (cards.length && hasOther))
    throw new ApplicationFailure(
      'invalid_input',
      'Send a location, a contact, a poll, a voice note and a file in separate calls.',
    );
  if (args.poll && new Set(args.poll.options).size !== args.poll.options.length)
    throw new ApplicationFailure('invalid_input', 'Give each poll option different words.');
  return cards[0] ?? null;
}

export function cardLabel(card: WhatsAppCard): string {
  if ('place' in card) return 'a location';
  return 'contact' in card ? 'a contact card' : 'a poll';
}
