import { z } from './schema.ts';
import type {
  ManagedConnections as View,
  ManagedConnectionReceipt as Receipt,
} from '../generated/api-types.generated.ts';

export const APP_IDS = [
  'googlesuper',
  'github',
  'notion',
  'slack',
  'linear',
  'todoist',
  'outlook',
  'one_drive',
  'jira',
  'confluence',
  'gmail',
  'googlecalendar',
  'googledrive',
  'googlesheets',
  'googledocs',
] as const;
export const GoogleService = z.enum(['gmail', 'calendar', 'drive', 'docs', 'sheets']);
export const GoogleServices = z
  .array(GoogleService)
  .refine(
    (services) => services.length > 0 && new Set(services).size === services.length,
    'Choose at least one Google service and choose each service once.',
  );
export const GoogleAccess = z.enum([
  'gmail_read',
  'gmail_send',
  'gmail_modify',
  'calendar_read',
  'calendar_write',
  'drive_search',
  'docs_read',
  'docs_write',
  'sheets_read',
  'sheets_write',
]);
const MailAddress = z.email().max(254);
const GmailFields = z.strictObject({
  to: z
    .array(MailAddress)
    .refine((value) => value.length >= 1 && value.length <= 20, 'Use 1 to 20 To addresses.'),
  cc: z
    .array(MailAddress)
    .refine((value) => value.length <= 20, 'Use at most 20 Cc addresses.')
    .optional(),
  bcc: z
    .array(MailAddress)
    .refine((value) => value.length <= 20, 'Use at most 20 Bcc addresses.')
    .optional(),
  subject: z
    .string()
    .min(1)
    .max(200)
    .refine(
      (value) => value === value.trim() && !/[\u0000-\u001F\u007F]/u.test(value),
      'Use one line of plain text with no spaces at the ends.',
    ),
  body: z
    .string()
    .min(1)
    .max(32768)
    .refine(
      (value) =>
        new TextEncoder().encode(value).length <= 32768 &&
        !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(value),
      'Use at most 32 KiB of plain text.',
    )
    .refine(
      (value) => !/\r(?!\n)/u.test(value),
      'Use line breaks, not a carriage return on its own.',
    ),
  isHtml: z.boolean().optional(),
});
const fitsRecipientLimit = ({
  to,
  cc,
  bcc,
}: {
  to: readonly string[];
  cc?: readonly string[];
  bcc?: readonly string[];
}) => to.length + (cc?.length ?? 0) + (bcc?.length ?? 0) <= 20;
export const GmailSendEdit = GmailFields.refine(
  fitsRecipientLimit,
  'At most 20 recipients in all.',
);
const InlineImageCid = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9._-]+$/, 'Use letters, digits, dots, underscores, or hyphens for cid.');
export const GmailInlineImage = z
  .strictObject({
    cid: InlineImageCid.describe('Content-ID referenced from HTML as <img src="cid:NAME">.'),
    svg: z
      .string()
      .min(1)
      .max(64 * 1024)
      .optional()
      .describe(
        'Standalone <svg> markup (charts, timelines, diagrams). Botroom sanitizes and renders it to PNG.',
      ),
    pngBase64: z
      .string()
      .min(1)
      .max(700_000)
      .optional()
      .describe('Base64-encoded PNG bytes (at most 512 KiB decoded).'),
    width: z
      .number()
      .int()
      .min(64)
      .max(1600)
      .optional()
      .describe('Target PNG pixel width when rendering svg (default 1120).'),
  })
  .refine(
    (value) => Boolean(value.svg) !== Boolean(value.pngBase64),
    'Provide either svg or pngBase64 for each inline image, not both.',
  );
const BriefLink = z.strictObject({
  label: z.string().trim().min(1).max(48),
  url: z
    .string()
    .trim()
    .url()
    .max(2048)
    .refine((value) => /^https?:\/\//i.test(value), 'Use an http or https URL.'),
  primary: z.boolean().optional(),
});

const BriefUrgentItem = z.strictObject({
  title: z.string().trim().min(1).max(160),
  detail: z.string().trim().max(320).optional(),
  tag: z.enum(['clash', 'overdue', 'security', 'today', 'decision', 'soon']).optional(),
  due: z.string().trim().max(60).optional(),
  links: z.array(BriefLink).max(4).optional(),
});

const BriefUpcomingItem = z.strictObject({
  when: z.string().trim().min(1).max(40),
  title: z.string().trim().min(1).max(140),
  detail: z.string().trim().max(200).optional(),
  links: z.array(BriefLink).max(2).optional(),
});

const BriefFyiItem = z.strictObject({
  topic: z.string().trim().min(1).max(80),
  detail: z.string().trim().min(1).max(260),
  links: z.array(BriefLink).max(2).optional(),
});

const BriefDiaryEvent = z.strictObject({
  time: z.string().trim().min(1).max(32),
  title: z.string().trim().min(1).max(140),
  note: z.string().trim().max(120).optional(),
  protected: z.boolean().optional(),
  clash: z.boolean().optional(),
  url: z
    .string()
    .trim()
    .url()
    .max(2048)
    .refine((value) => /^https?:\/\//i.test(value), 'Use an http or https URL.')
    .optional(),
});

const BriefDiaryDay = z.strictObject({
  day: z.string().trim().min(1).max(40),
  events: z.array(BriefDiaryEvent).max(20),
});

export const EditorialBriefInput = z.strictObject({
  title: z.string().trim().min(1).max(80),
  subtitle: z.string().trim().min(1).max(140),
  sunset: z.string().trim().max(80).optional(),
  urgent: z.array(BriefUrgentItem).max(12),
  upcoming: z.array(BriefUpcomingItem).max(20).optional(),
  fyi: z.array(BriefFyiItem).max(15).optional(),
  diary: z.array(BriefDiaryDay).max(5).optional(),
  coverage: z
    .string()
    .trim()
    .max(260)
    .optional()
    .describe('Only for missing or incomplete sources. Omit when all checks succeeded.'),
  quietNote: z.string().trim().max(260).optional(),
  emptyUrgentMessage: z.string().trim().max(160).optional(),
});
export type EditorialBriefInputValue = z.infer<typeof EditorialBriefInput>;

export const gmailSendInput = (account: z.ZodOptional<z.ZodString>) =>
  GmailFields.extend({
    account,
    body: GmailFields.shape.body.optional(),
    brief: EditorialBriefInput.optional().describe(
      'Structured editorial brief rendered by Botroom into clean mobile-friendly HTML with styled pill action buttons and auto-computed counts. When provided, body may be omitted and isHtml is set automatically.',
    ),
    subject: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .refine((value) => !/[\u0000-\u001F\u007F]/u.test(value), 'Use one line of plain text.'),
    to: z.array(MailAddress).min(1).max(20),
    cc: z.array(MailAddress).max(20).optional(),
    bcc: z.array(MailAddress).max(20).optional(),
    inlineImages: z
      .array(GmailInlineImage)
      .max(6)
      .optional()
      .describe(
        'Optional inline PNG graphics referenced from HTML as <img src="cid:NAME">. Provide svg or pngBase64; requires isHtml: true.',
      ),
  })
    .refine(fitsRecipientLimit, 'At most 20 recipients in all.')
    .refine((value) => Boolean(value.body) || Boolean(value.brief), 'Provide either body or brief.')
    .refine(
      (value) => !value.inlineImages?.length || value.isHtml === true || Boolean(value.brief),
      'inlineImages requires isHtml: true or brief.',
    )
    .refine(
      (value) =>
        !value.inlineImages?.length ||
        new Set(value.inlineImages.map((image) => image.cid)).size === value.inlineImages.length,
      'Each inline image must have a unique cid.',
    );
const Id = z.string().min(1).max(200);
export const AppConnectionState = z.enum([
  'pending',
  'ready',
  'needs_reconnect',
  'removing',
  'superseded',
]);
export const AppPermissions = z.object({
  mode: z.enum(['provider_oauth']),
  capabilities: z.string(),
  note: z.string(),
  canReauthorize: z.boolean(),
  manageUrl: z.url().optional(),
});
export const ManagedConnections = z.object({
  available: z.boolean(),
  notice: z.string(),
  apps: z.array(
    z.object({
      id: z.enum(APP_IDS),
      name: z.string(),
      permissions: AppPermissions.optional(),
      connections: z.array(
        z.object({
          id: Id,
          identity: z.string().nullable(),
          label: z.string(),
          state: AppConnectionState,
          reconnecting: z.boolean(),
          access: z.array(GoogleAccess).optional(),
          pendingSignIn: z
            .object({ startedAt: z.number().int(), services: GoogleServices.optional() })
            .optional(),
        }),
      ),
    }),
  ),
});
const Target = { connectionId: Id };
export const ManagedConnectionChange = z.discriminatedUnion('action', [
  z.discriminatedUnion('app', [
    z.strictObject({
      action: z.literal('connect'),
      app: z.literal('googlesuper'),
      services: GoogleServices,
    }),
    z.strictObject({ action: z.literal('connect'), app: z.literal('github') }),
    z.strictObject({ action: z.literal('connect'), app: z.literal('notion') }),
    z.strictObject({ action: z.literal('connect'), app: z.literal('slack') }),
    z.strictObject({ action: z.literal('connect'), app: z.literal('linear') }),
    z.strictObject({ action: z.literal('connect'), app: z.literal('todoist') }),
    z.strictObject({ action: z.literal('connect'), app: z.literal('outlook') }),
    z.strictObject({ action: z.literal('connect'), app: z.literal('one_drive') }),
    z.strictObject({ action: z.literal('connect'), app: z.literal('jira') }),
    z.strictObject({ action: z.literal('connect'), app: z.literal('confluence') }),
  ]),
  z.strictObject({ action: z.literal('check') }),
  z.strictObject({
    ...Target,
    action: z.literal('reconnect'),
    services: GoogleServices.optional(),
  }),
  z.strictObject({ ...Target, action: z.literal('cancel') }),
  z.strictObject({ ...Target, action: z.literal('remove') }),
]);
export const ManagedConnectionReceipt = z.object({
  view: ManagedConnections,
  connect: z.object({ connectionId: Id, url: z.url() }).optional(),
  notice: z.string().optional(),
});
export function parseManagedConnections(input: unknown): View {
  return ManagedConnections.parse(input);
}
export function parseManagedConnectionReceipt(input: unknown): Receipt {
  return ManagedConnectionReceipt.parse(input);
}
