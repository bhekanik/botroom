export const NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,99}$/;
export const validName = ((value) => typeof value === 'string' && NAME.test(value)) as (
  value: unknown,
) => value is string;
