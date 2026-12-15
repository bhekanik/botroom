import type { ActivityRow } from '../../store/index.ts';

const DELEGATION = ' → message_bot → ';

export function toolLogLine(sender: string, tool: string, teammate: string | null = null): string {
  return tool === 'message_bot' && teammate
    ? `${sender}${DELEGATION}${teammate}`
    : `${sender} → ${tool}`;
}

export function visibleToolLine<Row extends Pick<ActivityRow, 'kind' | 'text'>>(
  row: Row,
  visibleNames: ReadonlySet<string>,
): Row {
  if (row.kind !== 'tool') return row;
  const at = row.text.indexOf(DELEGATION);
  if (at < 0) return row;
  const teammate = row.text.slice(at + DELEGATION.length).toLowerCase();
  return visibleNames.has(teammate)
    ? row
    : { ...row, text: `${row.text.slice(0, at)} → message_bot` };
}
