import { z } from 'zod';
import { gmailSendInput, type EditorialBriefInputValue } from '../../../contracts/index.ts';
import { renderEditorialBriefHtml } from './brief-email.ts';
import {
  Account,
  Address,
  Cell,
  DocumentId,
  IdToken,
  KIB,
  defined,
  line,
  onlyYou,
  people,
  plain,
  read,
  shared,
  time,
  write,
  writeShared,
  type ReadTool,
  type WriteTool,
} from './catalog-shared.ts';

export const GOOGLE_READS: readonly ReadTool[] = Object.freeze([
  read({
    name: 'google_calendar_events',
    reachedBy: 'calendar_read',
    app: 'googlecalendar',
    slug: 'GOOGLECALENDAR_EVENTS_LIST',
    words: 'read events from your connected Google Calendar',
    source: { kind: 'calendar', name: 'Google Calendar' },
    description: `List events on a connected Google Calendar between two times, at most 31 days apart. ${shared}`,
    input: z
      .strictObject({
        calendarId: line(200)
          .optional()
          .describe('Calendar ID; primary by default. Use google_calendar_list to find others.'),
        from: time('Start'),
        to: time('End, after the start'),
        query: z.string().trim().min(1).max(200).optional().describe('Optional words to match.'),
        account: Account,
      })
      .refine(
        (v) =>
          Date.parse(v.from) < Date.parse(v.to) &&
          Date.parse(v.to) - Date.parse(v.from) <= 31 * 86400_000,
        'from must precede to, at most 31 days apart.',
      ),
    args: (v) => ({
      calendarId: v.calendarId ?? 'primary',
      timeMin: v.from,
      timeMax: v.to,
      singleEvents: true,
      orderBy: 'startTime',
      maxResults: 50,
      ...(v.query ? { query: v.query } : {}),
    }),
  }),
  read({
    name: 'google_calendar_list',
    app: 'googlecalendar',
    slug: 'GOOGLECALENDAR_LIST_CALENDARS',
    words: 'list calendars in your connected Google Calendar',
    source: { kind: 'calendar', name: 'Google Calendar' },
    description: `List calendars available in a connected Google Calendar account. ${shared}`,
    input: z.strictObject({ account: Account }),
    args: () => ({ max_results: 50 }),
  }),
  read({
    name: 'google_drive_search',
    reachedBy: 'drive_search',
    app: 'googledrive',
    slug: 'GOOGLEDRIVE_FIND_FILE',
    words: 'search your connected Google Drive',
    source: { kind: 'drive', name: 'Google Drive' },
    description: `Search file names and text in a connected Google Drive. Returns at most 25 files with their ids and links. ${shared}`,
    input: z.strictObject({
      query: z.string().trim().min(1).max(200).describe('Plain words to search for.'),
      account: Account,
    }),
    args: (v) => ({ q: v.query, pageSize: 25 }),
  }),
  read({
    name: 'google_sheets_read',
    reachedBy: 'sheet_read',
    app: 'googlesheets',
    slug: 'GOOGLESHEETS_VALUES_GET',
    words: 'read a sheet in your connected Google Sheets',
    source: { kind: 'sheets', name: 'Google Sheets' },
    description: `Read one range of a spreadsheet in a connected Google Sheets account. ${shared}`,
    input: z.strictObject({
      spreadsheetId: DocumentId,
      range: z.string().trim().min(2).max(200).describe('A1 notation, like Budget!A1:D40.'),
      account: Account,
    }),
    args: (v) => ({ spreadsheet_id: v.spreadsheetId, range: v.range }),
  }),
  read({
    name: 'google_sheets_metadata',
    app: 'googlesheets',
    slug: 'GOOGLESHEETS_GET_SPREADSHEET_INFO',
    words: 'read sheet metadata in your connected Google Sheets',
    source: { kind: 'sheets', name: 'Google Sheets' },
    description: `Read spreadsheet title and tab names in a connected Google Sheets account. ${shared}`,
    input: z.strictObject({ spreadsheetId: DocumentId, account: Account }),
    args: (v) => ({ spreadsheet_id: v.spreadsheetId, include_grid_data: false }),
  }),
  read({
    name: 'google_docs_read',
    reachedBy: 'doc_read',
    app: 'googledocs',
    slug: 'GOOGLEDOCS_GET_DOCUMENT_PLAINTEXT',
    words: 'read a document in your connected Google Docs',
    source: { kind: 'drive', name: 'Google Docs' },
    description: `Read the text of one document in a connected Google Docs account. Long documents are cut short and marked truncated. ${shared}`,
    input: z.strictObject({ documentId: DocumentId, account: Account }),
    args: (v) => ({ document_id: v.documentId }),
  }),
]);

export const GOOGLE_WRITES: readonly WriteTool[] = Object.freeze([
  write({
    name: 'gmail_send',
    app: 'gmail',
    slug: 'GMAIL_SEND_EMAIL',
    words: 'send an email from your connected Gmail',
    description: `Send one plain-text email, with no attachments, from a connected Gmail account. Set isHtml to true when sending formatted HTML email, or pass brief for a structured editorial brief rendered into mobile-friendly HTML with action buttons (put urgent items first and use coverage for missing sources, body may be omitted), and optionally pass inlineImages (svg or pngBase64, up to 6) referenced in HTML as <img src="cid:NAME">. At most 20 recipients in all, a subject of 200 characters and a body of 32 KiB. ${writeShared}`,
    input: gmailSendInput(Account),
    change: (v) =>
      defined({
        to: v.to,
        cc: v.cc,
        bcc: v.bcc,
        subject: v.subject,
        body: v.brief ? renderEditorialBriefHtml(v.brief as EditorialBriefInputValue) : v.body,
        isHtml: v.brief ? true : v.isHtml,
        inlineImages: v.inlineImages,
      }),
    args: (c, from) =>
      defined({
        user_id: 'me',
        ...(from ? { from_email: from } : {}),
        recipient_email: (c.to as string[])[0],
        extra_recipients: (c.to as string[]).slice(1),
        cc: c.cc,
        bcc: c.bcc,
        subject: c.subject,
        body: c.body,
        is_html: Boolean(c.isHtml),
        include_signature: false,
      }),
    title: (c) => `Send “${c.subject}”`,
    reason: (c) =>
      `This email goes to ${people([c.to, c.cc, c.bcc].flat().filter(Boolean).length)} outside Botroom.`,
    mailsTo: (c) => [c.to, c.cc, c.bcc].flat().filter((v) => v !== undefined),
  }),
  write({
    name: 'gmail_create_draft',
    app: 'gmail',
    slug: 'GMAIL_CREATE_EMAIL_DRAFT',
    words: 'save a draft email in your connected Gmail',
    description: `Create a plain-text draft in a connected Gmail account without sending it. Set isHtml to true for formatted HTML drafts, or pass brief for a structured editorial brief rendered into mobile-friendly HTML with action buttons (put urgent items first and use coverage for missing sources, body may be omitted), and optionally pass inlineImages (svg or pngBase64, up to 6) referenced in HTML as <img src="cid:NAME">. ${writeShared}`,
    input: gmailSendInput(Account),
    change: (v) =>
      defined({
        to: v.to,
        cc: v.cc,
        bcc: v.bcc,
        subject: v.subject,
        body: v.brief ? renderEditorialBriefHtml(v.brief as EditorialBriefInputValue) : v.body,
        isHtml: v.brief ? true : v.isHtml,
        inlineImages: v.inlineImages,
      }),
    args: (c) =>
      defined({
        user_id: 'me',
        recipient_email: (c.to as string[])[0],
        extra_recipients: (c.to as string[]).slice(1),
        cc: c.cc,
        bcc: c.bcc,
        subject: c.subject,
        body: c.body,
        is_html: Boolean(c.isHtml),
      }),
    title: (c) => `Draft “${c.subject}”`,
    reason: () => onlyYou,
  }),
  write({
    name: 'google_calendar_create_event',
    app: 'googlecalendar',
    slug: 'GOOGLECALENDAR_CREATE_EVENT',
    words: 'create an event in your connected Google Calendar',
    description: `Create one event on the primary calendar of a connected Google Calendar account, at most 31 days long, with at most 50 attendees. Google emails each attendee an invitation. No meeting link is added. ${writeShared}`,
    input: z
      .strictObject({
        calendarId: line(200).optional().describe('Calendar ID; primary by default.'),
        title: line(200),
        start: time('Start'),
        end: time('End, after the start'),
        attendees: z.array(Address).max(50).optional(),
        location: line(500).optional(),
        description: plain(8 * KIB).optional(),
        transparency: z
          .enum(['opaque', 'transparent'])
          .optional()
          .describe('opaque (busy, default) or transparent (free/non-blocking, e.g. family FYI).'),
        account: Account,
      })
      .refine(
        (v) =>
          Date.parse(v.start) < Date.parse(v.end) &&
          Date.parse(v.end) - Date.parse(v.start) <= 31 * 86400_000,
        'start must precede end, at most 31 days apart.',
      ),
    change: (v) =>
      defined({
        calendarId: v.calendarId,
        title: v.title,
        start: v.start,
        end: v.end,
        attendees: v.attendees,
        location: v.location,
        description: v.description,
        transparency: v.transparency,
      }),
    args: (c) =>
      defined({
        calendar_id: (c.calendarId as string | undefined) ?? 'primary',
        summary: c.title,
        start_datetime: c.start,
        end_datetime: c.end,
        attendees: c.attendees,
        location: c.location,
        description: c.description,
        transparency: c.transparency,
        send_updates: (c.attendees as string[] | undefined)?.length ? 'all' : 'none',
        create_meeting_room: false,
      }),
    title: (c) => `Create “${c.title}”`,
    reason: (c) =>
      (c.attendees as string[] | undefined)?.length
        ? `Google emails an invitation to ${people((c.attendees as string[]).length)}.`
        : onlyYou,
  }),
  write({
    name: 'google_calendar_update_event',
    app: 'googlecalendar',
    slug: 'GOOGLECALENDAR_UPDATE_EVENT',
    words: 'update an event in your connected Google Calendar',
    description: `Update an existing event on the primary calendar of a connected Google Calendar account. ${writeShared}`,
    input: z
      .strictObject({
        calendarId: line(200).optional().describe('Calendar ID; primary by default.'),
        eventId: IdToken,
        title: line(200).optional(),
        start: time('Start'),
        end: time('End, after the start').optional(),
        attendees: z.array(Address).max(50).optional(),
        location: line(500).optional(),
        description: plain(8 * KIB).optional(),
        transparency: z
          .enum(['opaque', 'transparent'])
          .optional()
          .describe('opaque (busy) or transparent (free/non-blocking).'),
        account: Account,
      })
      .refine((v) => !v.end || Date.parse(v.start) < Date.parse(v.end), 'start must precede end.'),
    change: (v) =>
      defined({
        calendarId: v.calendarId,
        eventId: v.eventId,
        title: v.title,
        start: v.start,
        end: v.end,
        attendees: v.attendees,
        location: v.location,
        description: v.description,
        transparency: v.transparency,
      }),
    args: (c) =>
      defined({
        calendar_id: (c.calendarId as string | undefined) ?? 'primary',
        event_id: c.eventId,
        summary: c.title,
        start_datetime: c.start,
        end_datetime: c.end,
        attendees: c.attendees,
        location: c.location,
        description: c.description,
        transparency: c.transparency,
        send_updates: (c.attendees as string[] | undefined)?.length ? 'all' : 'none',
      }),
    title: (c) => `Update event “${c.title ?? c.eventId}”`,
    reason: (c) =>
      (c.attendees as string[] | undefined)?.length
        ? `Google emails an update to ${people((c.attendees as string[]).length)}.`
        : onlyYou,
  }),
  write({
    name: 'google_calendar_delete_event',
    app: 'googlecalendar',
    slug: 'GOOGLECALENDAR_DELETE_EVENT',
    words: 'delete an event in your connected Google Calendar',
    description: `Delete one event from the primary calendar of a connected Google Calendar account. ${writeShared}`,
    input: z.strictObject({
      calendarId: line(200).optional().describe('Calendar ID; primary by default.'),
      eventId: IdToken,
      account: Account,
    }),
    change: (v) => defined({ calendarId: v.calendarId, eventId: v.eventId }),
    args: (c) => ({
      calendar_id: (c.calendarId as string | undefined) ?? 'primary',
      event_id: c.eventId,
      send_updates: 'none',
    }),
    title: (c) => `Delete calendar event ${c.eventId}`,
    reason: () => 'This deletes the event from Google Calendar.',
  }),
  write({
    name: 'google_sheets_update',
    app: 'googlesheets',
    slug: 'GOOGLESHEETS_VALUES_UPDATE',
    words: 'change cells in your connected Google Sheets',
    description: `Overwrite one range of a spreadsheet in a connected Google Sheets account with at most 200 cells, stored exactly as given (a value starting with = stays text). Rows are the outer array. ${writeShared}`,
    input: z
      .strictObject({
        spreadsheetId: DocumentId,
        range: line(200).describe('A1 notation, like Budget!A1:D4.'),
        values: z.array(z.array(Cell).min(1).max(200)).min(1).max(200),
        account: Account,
      })
      .refine(
        (v) => v.values.reduce((sum, row) => sum + row.length, 0) <= 200,
        'At most 200 cells.',
      ),
    change: (v) => ({ spreadsheetId: v.spreadsheetId, range: v.range, values: v.values }),
    args: (c) => ({
      spreadsheet_id: c.spreadsheetId,
      range: c.range,
      values: c.values,
      value_input_option: 'RAW',
      major_dimension: 'ROWS',
      auto_expand_sheet: false,
    }),
    title: (c) => `Change ${c.range}`,
    reason: () => 'It overwrites these cells for everyone the sheet is shared with.',
  }),
  write({
    name: 'google_sheets_append',
    app: 'googlesheets',
    slug: 'GOOGLESHEETS_BATCH_UPDATE',
    words: 'write rows into your connected Google Sheets',
    description: `Write rows to a named sheet tab in a connected Google Sheets spreadsheet. ${writeShared}`,
    input: z
      .strictObject({
        spreadsheetId: DocumentId,
        sheetName: line(100),
        firstCell: line(20).optional().describe('Optional starting cell like A2.'),
        values: z.array(z.array(Cell).min(1).max(200)).min(1).max(200),
        account: Account,
      })
      .refine(
        (v) => v.values.reduce((sum, row) => sum + row.length, 0) <= 200,
        'At most 200 cells.',
      ),
    change: (v) =>
      defined({
        spreadsheetId: v.spreadsheetId,
        sheetName: v.sheetName,
        firstCell: v.firstCell,
        values: v.values,
      }),
    args: (c) =>
      defined({
        spreadsheet_id: c.spreadsheetId,
        sheet_name: c.sheetName,
        first_cell_location: c.firstCell,
        values: c.values,
        value_input_option: 'RAW',
      }),
    title: (c) => `Write rows to ${c.sheetName}`,
    reason: () => onlyYou,
  }),
  write({
    name: 'google_docs_create',
    app: 'googledocs',
    slug: 'GOOGLEDOCS_CREATE_DOCUMENT',
    words: 'create a document in your connected Google Docs',
    description: `Create one new Google Doc with a title and up to 20,000 characters of plain text in a connected Google Docs account. ${writeShared}`,
    input: z.strictObject({
      title: line(200),
      text: plain(80 * KIB)
        .refine((v) => v.length <= 20_000, 'At most 20,000 characters.')
        .optional(),
      account: Account,
    }),
    change: (v) => defined({ title: v.title, text: v.text }),
    args: (c) => defined({ title: c.title, text: c.text }),
    title: (c) => `Create “${c.title}”`,
    reason: () => onlyYou,
  }),
]);
