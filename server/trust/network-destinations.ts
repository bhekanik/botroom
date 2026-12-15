export const MAX_RULE_HOSTS = 3;
export const literalHeader = (value: string): boolean =>
  !value.startsWith('@') && !/^\s*(?:host\s*[:;]|:)/i.test(value);
