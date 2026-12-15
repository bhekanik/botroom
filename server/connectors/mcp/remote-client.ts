import { lookup as dnsLookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { ApplicationFailure } from '../../access/index.ts';

export type McpDiscoveredTool = {
  name: string;
  description: string;
  readOnly: boolean;
  inputSchema?: Record<string, unknown>;
};

export type McpFetch = typeof globalThis.fetch;

const MAX_RESPONSE_BYTES = 256 * 1024;
const TIMEOUT_MS = 25_000;
const MAX_TOOLS = 200;

const BLOCKED_NETS = (() => {
  const list = new BlockList();
  list.addSubnet('0.0.0.0', 8, 'ipv4');
  list.addSubnet('169.254.0.0', 16, 'ipv4');
  list.addAddress('192.168.0.1', 'ipv4');
  list.addAddress('192.168.1.1', 'ipv4');
  list.addAddress('10.0.0.1', 'ipv4');
  list.addAddress('172.16.0.1', 'ipv4');
  list.addAddress('::', 'ipv6');
  list.addSubnet('fe80::', 10, 'ipv6');
  list.addAddress('fd00:ec2::254', 'ipv6');
  return list;
})();

const IPV4_MAPPED = (() => {
  const list = new BlockList();
  list.addSubnet('::ffff:0:0', 96, 'ipv6');
  return list;
})();

function stripBrackets(host: string): string {
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
}

function unwrapMappedIpv4(address: string): string {
  const [hiHex, loHex] = new URL(`http://[${address}]/`).hostname.slice(8, -1).split(':') as [
    string,
    string,
  ];
  const hi = parseInt(hiHex, 16);
  const lo = parseInt(loHex, 16);
  return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
}

export function isBlockedMcpAddress(address: string): boolean {
  const clean = stripBrackets(address);
  const family = isIP(clean);
  if (!family) return false;
  const effective =
    family === 6 && IPV4_MAPPED.check(clean, 'ipv6') ? unwrapMappedIpv4(clean) : clean;
  const effectiveFamily = isIP(effective);
  if (!effectiveFamily) return false;
  return BLOCKED_NETS.check(effective, effectiveFamily === 4 ? 'ipv4' : 'ipv6');
}

export async function validateMcpUrl(
  raw: string,
  resolveHost: (hostname: string) => Promise<string[]> = async (host) =>
    (await dnsLookup(host, { all: true })).map((entry) => entry.address),
): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new ApplicationFailure('invalid_input', 'Enter a valid http or https MCP server URL.');
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password)
    throw new ApplicationFailure(
      'invalid_input',
      'Use an http or https URL without embedded credentials.',
    );
  const host = stripBrackets(url.hostname).toLowerCase();
  if (!host) throw new ApplicationFailure('invalid_input', 'Enter a valid MCP server hostname.');
  if (isIP(host)) {
    if (isBlockedMcpAddress(host))
      throw new ApplicationFailure(
        'invalid_input',
        'This address is blocked by Botroom’s network policy.',
      );
    return url;
  }
  if (host === 'metadata.google.internal' || host === 'metadata')
    throw new ApplicationFailure(
      'invalid_input',
      'This address is blocked by Botroom’s network policy.',
    );
  try {
    const addresses = await resolveHost(host);
    if (addresses.some((addr) => isBlockedMcpAddress(addr)))
      throw new ApplicationFailure(
        'invalid_input',
        'This server resolves to a blocked network address.',
      );
  } catch (error) {
    if (error instanceof ApplicationFailure) throw error;
  }
  return url;
}

function parseSseJson(text: string): Record<string, unknown> | null {
  let last: Record<string, unknown> | null = null;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      const parsed = JSON.parse(payload) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
        last = parsed as Record<string, unknown>;
    } catch {}
  }
  return last;
}

async function readBoundedText(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new ApplicationFailure(
          'unavailable',
          'The MCP server returned a response over 256 KB.',
        );
      }
      chunks.push(part.value);
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    reader.releaseLock();
  }
}

export class RemoteMcpClient {
  private readonly fetchImpl: McpFetch;
  private readonly resolveHost?: (hostname: string) => Promise<string[]>;
  constructor(
    options: {
      fetch?: McpFetch;
      resolveHost?: (hostname: string) => Promise<string[]>;
    } = {},
  ) {
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.resolveHost = options.resolveHost;
  }

  private async rpc(
    url: string,
    headers: Record<string, string>,
    payload: Record<string, unknown>,
    sessionId: string | null,
    signal?: AbortSignal,
  ): Promise<{ json: Record<string, unknown> | null; sessionId: string | null }> {
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), ...(signal ? [signal] : [])]),
        headers: {
          ...headers,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...(sessionId ? { 'mcp-session-id': sessionId } : {}),
        },
        body: JSON.stringify(payload),
      });
    } catch {
      signal?.throwIfAborted();
      throw new ApplicationFailure('unavailable', 'Could not reach the MCP server.');
    }
    const nextSession = response.headers.get('mcp-session-id') ?? sessionId;
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new ApplicationFailure(
        'unavailable',
        `The MCP server answered with HTTP ${response.status}.`,
      );
    }
    if (response.status === 202 || response.status === 204) {
      await response.body?.cancel().catch(() => {});
      return { json: null, sessionId: nextSession };
    }
    const text = await readBoundedText(response);
    if (!text.trim()) return { json: null, sessionId: nextSession };
    const contentType = response.headers.get('content-type') ?? '';
    let parsed: Record<string, unknown> | null = null;
    if (contentType.includes('text/event-stream')) {
      parsed = parseSseJson(text);
    } else {
      try {
        const value = JSON.parse(text) as unknown;
        if (value && typeof value === 'object' && !Array.isArray(value))
          parsed = value as Record<string, unknown>;
      } catch {
        parsed = parseSseJson(text);
      }
    }
    if (!parsed)
      throw new ApplicationFailure('unavailable', 'The MCP server did not return valid JSON-RPC.');
    if (parsed.error && typeof parsed.error === 'object') {
      const message =
        typeof (parsed.error as { message?: unknown }).message === 'string'
          ? (parsed.error as { message: string }).message
          : 'The MCP server returned an error.';
      throw new ApplicationFailure('unavailable', message.slice(0, 300));
    }
    return { json: parsed, sessionId: nextSession };
  }

  private async initialize(
    rawUrl: string,
    headers: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<{ url: string; sessionId: string | null }> {
    const validated = await validateMcpUrl(rawUrl, this.resolveHost);
    const { sessionId } = await this.rpc(
      validated.href,
      headers,
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'Botroom', version: '1.0.0' },
        },
      },
      null,
      signal,
    );
    await this.rpc(
      validated.href,
      headers,
      { jsonrpc: '2.0', method: 'notifications/initialized', params: {} },
      sessionId,
      signal,
    ).catch(() => {});
    return { url: validated.href, sessionId };
  }

  async discoverTools(
    rawUrl: string,
    headers: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<McpDiscoveredTool[]> {
    const { url, sessionId } = await this.initialize(rawUrl, headers, signal);
    const { json } = await this.rpc(
      url,
      headers,
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      sessionId,
      signal,
    );
    const result = json?.result as { tools?: unknown } | undefined;
    const rawTools = Array.isArray(result?.tools) ? result.tools : [];
    const out: McpDiscoveredTool[] = [];
    for (const item of rawTools.slice(0, MAX_TOOLS)) {
      if (!item || typeof item !== 'object') continue;
      const record = item as Record<string, unknown>;
      if (typeof record.name !== 'string' || !record.name.trim()) continue;
      const annotations =
        record.annotations && typeof record.annotations === 'object'
          ? (record.annotations as Record<string, unknown>)
          : null;
      const readOnly = annotations?.readOnlyHint === true && annotations?.destructiveHint !== true;
      const inputSchema =
        record.inputSchema &&
        typeof record.inputSchema === 'object' &&
        !Array.isArray(record.inputSchema)
          ? (record.inputSchema as Record<string, unknown>)
          : undefined;
      out.push({
        name: record.name.trim().slice(0, 120),
        description:
          typeof record.description === 'string' ? record.description.trim().slice(0, 400) : '',
        readOnly,
        ...(inputSchema ? { inputSchema } : {}),
      });
    }
    return out;
  }

  async callTool(
    rawUrl: string,
    headers: Record<string, string>,
    toolName: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const { url, sessionId } = await this.initialize(rawUrl, headers, signal);
    const { json } = await this.rpc(
      url,
      headers,
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: toolName, arguments: args },
      },
      sessionId,
      signal,
    );
    return json?.result ?? null;
  }
}
