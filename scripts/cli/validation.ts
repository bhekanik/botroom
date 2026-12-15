import type { z } from 'zod';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { flag, schemaFor, type Command, type Schema } from './catalog.ts';

const ajv = addFormats.default(new Ajv2020({ strict: false, ownProperties: true }));
const validators = new Map<Command, ReturnType<typeof ajv.compile>>();

export function bodyValidator(command: Command) {
  let validate = validators.get(command);
  if (!validate) {
    validate = ajv.compile({ ...command.body, components: schemaFor(command).components });
    validators.set(command, validate);
  }
  return validate;
}

export function validateBody(command: Command, data: Record<string, z.JSONType>) {
  const validate = bodyValidator(command);
  if (!validate(data)) throw new Error(ajv.errorsText(validate.errors, { dataVar: command.id }));
}

export function validateParameter(name: string, schema: Schema, value: string) {
  if (!ajv.validate(schema, value))
    throw new Error(ajv.errorsText(ajv.errors, { dataVar: '--' + flag(name) }));
}
