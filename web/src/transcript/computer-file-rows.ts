import type { PanelClientArtifact } from '../../../contracts/generated/api-types.generated.ts';
import type { Message } from '@/data';
import type { Row } from './transcript-rows';

export function deliveredFile(result: Message | undefined, files: PanelClientArtifact[]) {
  if (!result || result.isError) return;
  for (const block of result.content) {
    if (block.type !== 'text' || !block.text) continue;
    try {
      const { deliveredArtifactId } = JSON.parse(block.text);
      if (typeof deliveredArtifactId === 'string')
        return files.find(
          (file) => file.id === deliveredArtifactId && file.jobId.startsWith('saved:'),
        );
    } catch {
      continue;
    }
  }
}

export function placeComputerFiles(rows: Row[], files: PanelClientArtifact[]): Row[] {
  const byInput = new Map<string, PanelClientArtifact[]>();
  for (const file of files) {
    if (!file.inputEntryId) continue;
    const items = byInput.get(file.inputEntryId) ?? [];
    items.push(file);
    byInput.set(file.inputEntryId, items);
  }
  if (!byInput.size) return rows;
  const after = new Map<string, PanelClientArtifact[]>();
  let input: string | null = null;
  let target: string | null = null;
  const finish = () => {
    if (input && target) {
      const files = byInput.get(input);
      if (files)
        after.set(
          target,
          [...files].sort((a, b) => (a.created ?? 0) - (b.created ?? 0)),
        );
    }
  };
  for (const row of rows) {
    if (row.kind === 'user') {
      finish();
      input = row.entryId == null ? null : String(row.entryId);
      target = row.key;
    } else if (row.kind === 'bot' && row.entryId != null && input) target = row.key;
  }
  finish();
  return rows.flatMap((row) => [
    row,
    ...(after.get(row.key) ?? []).map((file): Row => ({
      kind: 'file',
      key: `file-${file.id}`,
      file,
    })),
  ]);
}
