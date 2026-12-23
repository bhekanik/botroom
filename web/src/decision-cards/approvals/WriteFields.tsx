import { ExactBlock } from '../DecisionCard';
import { Marked } from './SendMessage';
import { analyseTexts, legend } from './message-view';
import { Table, TableBody, TableCell, TableRow } from '@/components/ui/table';

const FIELDS: [
  key: string,
  label: string,
  kind: 'line' | 'list' | 'text' | 'time' | 'cells' | 'flag',
][] = [
  ['from', 'From', 'line'],
  ['account', 'Account', 'line'],
  ['repository', 'Repository', 'line'],
  ['to', 'To', 'list'],
  ['cc', 'Cc', 'list'],
  ['bcc', 'Bcc', 'list'],
  ['subject', 'Subject', 'line'],
  ['title', 'Title', 'line'],
  ['head', 'From branch', 'line'],
  ['base', 'Into branch', 'line'],
  ['draft', 'Draft', 'flag'],
  ['start', 'Starts', 'time'],
  ['end', 'Ends', 'time'],
  ['location', 'Location', 'line'],
  ['attendees', 'Attendees', 'list'],
  ['spreadsheetId', 'Spreadsheet', 'line'],
  ['range', 'Range', 'line'],
  ['values', 'New values', 'cells'],
  ['body', 'Body', 'text'],
  ['description', 'Description', 'text'],
  ['text', 'Text', 'text'],
];

function when(value: string, zone: string | undefined): string {
  try {
    return `${new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short', ...(zone ? { timeZone: zone } : {}) })} (${value})`;
  } catch {
    return value;
  }
}
const shown = (value: unknown, kind: string) =>
  kind === 'list' && Array.isArray(value) ? value.map(String).join(', ') : String(value);
const cell = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));

export function WriteFields({ args, zone }: { args: Record<string, unknown>; zone?: string }) {
  const rows = FIELDS.filter(([key]) => args[key] !== undefined && args[key] !== null);
  const notes = legend(
    analyseTexts(
      rows.flatMap(([key, , kind]) =>
        kind === 'line' || kind === 'text' || kind === 'list' ? [shown(args[key], kind)] : [],
      ),
    ),
  );
  return (
    <>
      <dl
        className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm"
        data-write-fields
      >
        {rows.map(([key, label, kind]) => {
          const value = args[key];
          const wide = kind === 'text' || kind === 'cells';
          return (
            <div
              key={key}
              className={wide ? 'col-span-2 flex flex-col gap-1' : 'contents'}
              data-write-field={key}
            >
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="min-w-0 break-words text-foreground/90">
                {kind === 'text' ? (
                  <ExactBlock>
                    <Marked text={String(value)} />
                  </ExactBlock>
                ) : kind === 'cells' && Array.isArray(value) ? (
                  <div className="max-h-72 overflow-auto rounded-[10px] border border-border">
                    <Table className="border-collapse font-mono text-[13px]">
                      <TableBody>
                        {value.map((row, r) => (
                          <TableRow key={r}>
                            {(Array.isArray(row) ? row : [row]).map((item, c) => (
                              <TableCell
                                key={c}
                                className="border border-border px-2 py-1 whitespace-pre-wrap"
                              >
                                {cell(item)}
                              </TableCell>
                            ))}
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                ) : kind === 'list' && Array.isArray(value) ? (
                  <Marked text={shown(value, kind)} />
                ) : kind === 'time' ? (
                  when(String(value), zone)
                ) : kind === 'flag' ? (
                  value === true ? (
                    'Yes'
                  ) : (
                    'No'
                  )
                ) : (
                  <Marked text={String(value)} />
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      {notes.map((line) => (
        <p key={line} data-write-note className="text-sm text-muted-foreground">
          {line}
        </p>
      ))}
    </>
  );
}
