import { z } from 'zod';
import { Option } from 'commander';
import { openAsBlob, readFileSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { isCancel, password } from '@clack/prompts';
import { lookup } from 'mime-types';
import { validateBody, validateParameter } from './validation.ts';
import {
  fields,
  flag,
  variants,
  generatedField,
  requiredFields,
  type Command,
  type Schema,
} from './catalog.ts';

function mediaType(file: string, allowed: string[]) {
  const extension = extname(file).toLowerCase();
  if (extension === '.md' && allowed.includes('text/plain')) return 'text/plain';
  if (allowed.includes('audio/*')) {
    if (extension === '.mp4') return 'audio/mp4';
    if (extension === '.webm') return 'audio/webm';
    if (extension === '.flac') return 'audio/flac';
  }
  return (
    lookup(file) || (allowed.length === 1 && !allowed[0]!.includes('*') ? allowed[0] : undefined)
  );
}
function parse(text: string, label: string) {
  try {
    return z.json().parse(JSON.parse(text));
  } catch {
    throw new Error('Invalid JSON for ' + label);
  }
}
function typed(value: string, schema: Schema, name: string) {
  const choices = variants(schema);
  const types = choices.flatMap((s) => s.type);
  if (types.includes('string') || types.includes(undefined)) return value;
  return parse(value, '--' + flag(name));
}
function object(text: string) {
  const data = parse(
    text === '-'
      ? readFileSync(0, 'utf8')
      : text.startsWith('@')
        ? readFileSync(text.slice(1), 'utf8')
        : text,
    '--json',
  );
  const result = z.record(z.string(), z.json()).safeParse(data);
  if (!result.success) throw new Error('--json needs an object');
  return result.data;
}
async function promptPassword(label: string) {
  if (!process.stdin.isTTY)
    throw new Error('Supply ' + label + ' in --json - or use a terminal prompt.');
  const answer = await password({ message: label, output: process.stderr });
  if (isCancel(answer)) throw new Error('Password prompt cancelled.');
  return answer;
}

export type Options = Record<string, string | boolean | undefined>;
export function route(
  c: Command,
  value: (key: string) => string | undefined,
  headers: Headers,
  generate: (key: string) => string,
) {
  const query = new URLSearchParams();
  let path = c.path;
  const file = value('upload');
  for (const p of c.params) {
    let v = value(p.name);
    if (p.name === 'X-Botroom-Setup-Token') v ??= process.env.BOTROOM_SETUP_TOKEN;
    if (c.id === 'attachment.upload') {
      if (p.name === 'operationId') v ??= generate(p.name);
      if (p.name === 'name' && file && file !== '-') v ??= basename(file);
    }
    if (p.required && !v) throw new Error('Missing --' + flag(p.name));
    if (v === undefined) continue;
    if (p.schema) validateParameter(p.name, p.schema, v);
    if (p.in === 'path') {
      if (!v || v === '.' || v === '..') throw new Error('Invalid --' + flag(p.name));
      path = path.replace('{' + p.name + '}', encodeURIComponent(v));
    } else if (p.in === 'header') headers.set(p.name, v);
    else query.set(p.name, v);
  }
  if (path.includes('{')) throw new Error('Unresolved path for ' + c.id);
  if (query.size) path += '?' + query.toString();
  return path;
}
export async function prepare(c: Command, values: Options) {
  const props = fields(c.body ?? {});
  const value = (key: string) =>
    z
      .string()
      .optional()
      .parse(values[new Option('--' + flag(key)).attributeName()]);
  if (values.output === '') throw new Error('Choose a file for --output.');
  const timeout = Number(
    value('timeout') ?? (c.method === 'WS' || c.id === 'events.observe' ? 0 : 120),
  );
  if (!Number.isFinite(timeout) || timeout < 0 || timeout > 2147483)
    throw new Error('Invalid timeout in seconds');
  const headers = new Headers();
  let body: BodyInit | undefined;
  let names: string[] | undefined;
  const generated: Record<string, string> = {};
  const generate = (name: string) => (generated[name] = crypto.randomUUID());
  const path = route(c, value, headers, generate);
  const file = value('upload');
  if (c.media) {
    if (!file) throw new Error('Missing --upload FILE');
    const mime = value('mime') ?? mediaType(file, c.media);
    if (!mime) throw new Error('Specify --mime for this upload');
    if (
      !c.media.some(
        (type) => type === mime || (type.endsWith('/*') && mime.startsWith(type.slice(0, -1))),
      )
    )
      throw new Error('Expected ' + c.media.join(' or ') + ' for --mime');
    headers.set('content-type', mime);
    if (!values.dryRun)
      body = file === '-' ? new Blob([new Uint8Array(readFileSync(0))]) : await openAsBlob(file);
  } else if (c.method === 'POST') {
    const json = value('json');
    const data = json === undefined ? {} : object(json);
    for (const [name, schema] of Object.entries(props)) {
      const v = value(name);
      if (v === undefined) continue;
      if (Object.hasOwn(data, name)) throw new Error('Duplicate field ' + name);
      if (/password$/i.test(name)) throw new Error('Use the password prompt or --json -');
      data[name] = typed(v, schema, name);
    }
    for (const name of requiredFields(c.body ?? {})) {
      if (Object.hasOwn(data, name)) continue;
      if (generatedField(c, name)) data[name] = generate(name);
      else if (/password$/i.test(name) && !values.dryRun) data[name] = await promptPassword(name);
      else throw new Error('Missing --' + flag(name));
    }
    if (c.body) validateBody(c, data);
    headers.set('content-type', 'application/json');
    names = Object.keys(data);
    body = JSON.stringify(data);
  }
  return {
    names,
    audio: !!values.audio,
    pcm: !!values.pcm,
    path,
    headers,
    body,
    generated,
    timeout,
    output: value('output'),
    raw: !!values.raw,
    data: !!values.data,
    dry: !!values.dryRun,
  };
}
export type RequestOptions = Awaited<ReturnType<typeof prepare>>;
