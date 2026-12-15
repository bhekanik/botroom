export type CreateOperation = keyof typeof CREATE_KINDS;
export type GogBase = (command: string) => string[];
export type MadeItem = { id: string; link: string | null };

export const CREATE_KINDS = Object.freeze({
  sheet_create: Object.freeze({
    noun: 'spreadsheet',
    source: 'Google Sheets',
    remove: 'item_delete',
    unfinished: 'its rows, its frozen header or a highlight',
  }),
});
export const isConnectorCreate: (operation: unknown) => boolean = (operation) =>
  Object.hasOwn(CREATE_KINDS, operation as PropertyKey);
export const PERSON_DELETES = Object.freeze(['item_delete'] as const);

export const verifyArgv = (base: GogBase, id: string) => [
  ...base('drive.permissions'),
  '--readonly',
  'drive',
  'permissions',
  '--',
  id,
];
export const removeArgv = (base: GogBase, id: string) => [
  ...base('drive.delete'),
  'drive',
  'delete',
  '--permanent',
  '--force',
  '--',
  id,
];
