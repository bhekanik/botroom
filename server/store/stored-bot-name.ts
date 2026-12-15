import { required } from '../access/index.ts';

export const NAME_CONTROLS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

export function botName(value: unknown): string {
  const name = required(value, 'Name', 80);
  if (NAME_CONTROLS.test(name))
    throw new Error('Name can’t contain line breaks or control characters.');
  return name;
}
