import { z } from './schema.ts';
import type {
  McpServers as View,
  McpServerReceipt as Receipt,
} from '../generated/api-types.generated.ts';

const Id = z.string().min(1).max(200);
const Name = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .refine((v) => !/[\u0000-\u001F\u007F]/u.test(v), 'Use one line of plain text.');

const FORBIDDEN_HEADERS = new Set([
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'upgrade',
  'te',
  'trailer',
  'keep-alive',
]);

export const McpHeaderEntry = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[A-Za-z0-9-]+$/, 'Use standard HTTP header characters only.')
    .refine(
      (v) => !FORBIDDEN_HEADERS.has(v.toLowerCase()),
      'This HTTP header is managed by Botroom.',
    ),
  value: z
    .string()
    .min(1)
    .max(4096)
    .refine((v) => !/[\r\n\u0000]/u.test(v), 'Header values must be single-line.'),
});

export const McpTransport = z.enum(['remote_https', 'stdio']);

export const McpToolInfo = z.object({
  name: z.string(),
  description: z.string(),
  readOnly: z.boolean(),
  inputSchema: z.record(z.string(), z.unknown()).optional(),
});

export const McpServerView = z.object({
  id: Id,
  name: z.string(),
  transport: McpTransport,
  url: z.string().nullable(),
  command: z.string().nullable(),
  args: z.array(z.string()),
  headerNames: z.array(z.string()),
  enabled: z.boolean(),
  tools: z.array(McpToolInfo),
  lastCheckedAt: z.number().int().nullable(),
  lastError: z.string().nullable(),
});

export const McpServers = z.object({
  available: z.boolean(),
  servers: z.array(McpServerView),
});

export const McpServerChange = z.discriminatedUnion('action', [
  z.discriminatedUnion('transport', [
    z.strictObject({
      action: z.literal('add'),
      transport: z.literal('remote_https'),
      name: Name,
      url: z.url().max(2048),
      headers: z
        .array(McpHeaderEntry)
        .refine((v) => v.length <= 16, 'Use at most 16 headers.')
        .optional(),
    }),
    z.strictObject({
      action: z.literal('add'),
      transport: z.literal('stdio'),
      name: Name,
      command: z
        .string()
        .trim()
        .min(1)
        .max(256)
        .refine((v) => !/[\r\n\u0000]/u.test(v), 'Command must be single-line.'),
      args: z
        .array(z.string().max(500))
        .refine((v) => v.length <= 32, 'Use at most 32 arguments.')
        .optional(),
    }),
  ]),
  z.strictObject({ action: z.literal('toggle'), serverId: Id, enabled: z.boolean() }),
  z.strictObject({ action: z.literal('refresh'), serverId: Id }),
  z.strictObject({ action: z.literal('remove'), serverId: Id }),
]);

export const McpServerReceipt = z.object({
  view: McpServers,
  notice: z.string().optional(),
});

export function parseMcpServers(input: unknown): View {
  return McpServers.parse(input);
}

export function parseMcpServerReceipt(input: unknown): Receipt {
  return McpServerReceipt.parse(input);
}
