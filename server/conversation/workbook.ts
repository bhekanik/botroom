import writeXlsxFile from 'write-excel-file/node';
import { Type } from 'typebox';
import type { createSavedFiles } from './saved-files.ts';

export const workbookSchema = Type.Array(
  Type.Object(
    {
      name: Type.String({ minLength: 1, maxLength: 31 }),
      rows: Type.Array(
        Type.Array(
          Type.Union([
            Type.String({ maxLength: 32767 }),
            Type.Number(),
            Type.Boolean(),
            Type.Null(),
          ]),
          { minItems: 1, maxItems: 128 },
        ),
        { minItems: 1, maxItems: 2000 },
      ),
    },
    { additionalProperties: false },
  ),
  { minItems: 1, maxItems: 12 },
);

export type Workbook = import('typebox').Static<typeof workbookSchema>;

export type SaveToLibraryArguments = {
  workbook?: Workbook;
  name: string;
  url?: string;
  artifactId?: string;
  path?: string;
  jobId?: string;
};

export async function saveWorkbook(
  files: Pick<ReturnType<typeof createSavedFiles>, 'save'>,
  input: SaveToLibraryArguments & { workbook: Workbook },
  scope: { account: string; chatId: string; taskId: string; assertCurrent: () => void },
  entryId: unknown,
  owner: string | null,
) {
  if (owner !== scope.account)
    throw new Error('Create a workbook only in the owner’s private request.');
  if (input.url || input.artifactId || input.path || input.jobId)
    throw new Error('Give the workbook alone without another file source.');
  if (Buffer.byteLength(JSON.stringify(input.workbook)) > 512 * 1024)
    throw new Error('Split this workbook into smaller files.');
  if (!input.name.trim().replace(/\.xlsx$/i, '')) throw new Error('Give the workbook a filename.');
  const names = new Set<string>();
  const sheets = input.workbook.map(({ name, rows }) => {
    const sheet = name.trim();
    const key = sheet.toLowerCase();
    if (
      !sheet ||
      Array.from(sheet).some((c) => c.charCodeAt(0) < 32 || '\\/:?*[]'.includes(c)) ||
      /^'|'$/u.test(sheet) ||
      names.has(key)
    )
      throw new Error('Use distinct, valid Excel sheet names.');
    names.add(key);
    const widths: number[] = [];
    for (const row of rows)
      row.forEach((cell, index) => {
        widths[index] = Math.min(56, Math.max(widths[index] ?? 12, String(cell ?? '').length + 2));
      });
    return { sheet, data: rows, columns: widths.map((width) => ({ width })) };
  });
  scope.assertCurrent();
  const bytes = await writeXlsxFile(sheets).toBuffer();
  const file = await files.save({
    account: scope.account,
    chatId: scope.chatId,
    entryId,
    actionId: 'workbook-' + scope.taskId,
    name: input.name.trim().replace(/\.xlsx$/i, '') + '.xlsx',
    bytes,
    requesterOnly: true,
    assertCurrent: scope.assertCurrent,
  });
  return { saved: true, artifactId: file.id, name: file.name, replayed: file.replayed };
}
