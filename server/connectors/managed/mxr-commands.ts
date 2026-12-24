import { gzipSync } from 'node:zlib';
import { z } from 'zod';
import { ApplicationFailure } from '../../access/index.ts';
import type { ResolvedInlineImage } from './gmail-inline-images.ts';

const Email = z.email().transform((value) => value.toLowerCase());
const EmailList = z.array(Email).min(1).max(20);
const OptionalEmailList = z.array(Email).max(20).optional();

const MxrCatSchema = z.object({
  message_id: z.string(),
  text_plain: z.string().nullable().optional(),
  text_html: z.string().nullable().optional(),
  attachments: z.array(z.unknown()).optional(),
  fetched_at: z.string().nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
});

const MxrComposeInputSchema = z.object({
  account: Email,
  to: EmailList,
  cc: OptionalEmailList,
  bcc: OptionalEmailList,
  subject: z
    .string()
    .max(500)
    .refine((value) => !/[\r\n\0]/.test(value), 'Subject cannot contain line breaks.'),
  body: z
    .string()
    .max(32 * 1024)
    .refine((value) => !value.includes('\0'), 'Body cannot contain null bytes.'),
  isHtml: z.boolean().optional(),
  draft: z.boolean().optional(),
});

export type MxrComposeInput = z.input<typeof MxrComposeInputSchema> & {
  inlineImages?: readonly ResolvedInlineImage[];
};

export type MxrComposePlan =
  | { mode: 'single'; command: string }
  | {
      mode: 'staged';
      mkdtempCommand: string;
      stageChunks: (tmpDir: string) => string[];
      sendCommand: (tmpDir: string) => string;
      cleanupCommand: (tmpDir: string) => string;
    };

const STAGE_TMP_DIR_RE = /^\/[^\r\n\0]+br-mail-[A-Za-z0-9._-]+$/;
const STAGE_CHUNK_B64_CHARS = 10_000;

function quoteShell(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

export function mxrReadCommand(account: string, messageId: string): string {
  const email = Email.parse(account);
  const id = z.uuid().parse(messageId);
  return `mxr cat --account ${quoteShell(email)} --format json -- ${quoteShell(id)}`;
}

export function parseMxrCatOutput(stdout: string) {
  const parsed = MxrCatSchema.parse(JSON.parse(stdout));
  const replyTo = typeof parsed.metadata?.reply_to === 'string' ? parsed.metadata.reply_to : null;
  return {
    messageId: parsed.message_id,
    textPlain: parsed.text_plain ?? null,
    textHtml: parsed.text_html ?? null,
    attachments: parsed.attachments ?? [],
    fetchedAt: parsed.fetched_at ?? null,
    ...(replyTo ? { replyTo } : {}),
  };
}

function mxrComposeArgs(parsed: z.output<typeof MxrComposeInputSchema>): string[] {
  const args = [
    'compose',
    '--account',
    parsed.account,
    '--from',
    parsed.account,
    '--to',
    parsed.to.join(','),
  ];
  if (parsed.cc?.length) args.push('--cc', parsed.cc.join(','));
  if (parsed.bcc?.length) args.push('--bcc', parsed.bcc.join(','));
  args.push('--subject', parsed.subject, '--no-signature');
  return args;
}

function buildSingleInlineCommand(
  parsed: z.output<typeof MxrComposeInputSchema>,
  inlineImages: readonly ResolvedInlineImage[],
): string {
  const payload = {
    args: mxrComposeArgs(parsed),
    draft: Boolean(parsed.draft),
    bodyGz: gzipSync(Buffer.from(parsed.body, 'utf8')).toString('base64'),
    images: inlineImages.map((img) => ({
      cid: img.cid,
      name: `${img.cid}.png`,
      b64: img.png.toString('base64'),
    })),
  };
  const encoded = gzipSync(Buffer.from(JSON.stringify(payload), 'utf8')).toString('base64');
  const script =
    'const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),zlib=require("node:zlib"),cp=require("node:child_process");' +
    'const p=JSON.parse(zlib.gunzipSync(Buffer.from(process.argv[1],"base64")).toString("utf8"));' +
    'const dir=fs.mkdtempSync(path.join(os.tmpdir(),"br-mail-"));' +
    'try{' +
    'const a=[...p.args];' +
    'for(const i of p.images){const f=path.join(dir,i.name);fs.writeFileSync(f,Buffer.from(i.b64,"base64"));a.push("--inline",i.cid+"="+f);}' +
    'a.push("--html-stdin",p.draft?"--draft":"--yes","--format","json");' +
    'const r=cp.spawnSync("mxr",a,{input:zlib.gunzipSync(Buffer.from(p.bodyGz,"base64")),stdio:["pipe","inherit","inherit"]});' +
    'process.exitCode=r.status??1;' +
    '}finally{fs.rmSync(dir,{recursive:true,force:true});}';
  return `node -e ${quoteShell(script)} ${quoteShell(encoded)}`;
}

function splitBase64Chunks(b64: string): string[] {
  const chunks: string[] = [];
  for (let offset = 0; offset < b64.length; offset += STAGE_CHUNK_B64_CHARS) {
    chunks.push(b64.slice(offset, offset + STAGE_CHUNK_B64_CHARS));
  }
  return chunks.length ? chunks : [''];
}

export function isValidMxrStageDir(tmpDir: string): boolean {
  return STAGE_TMP_DIR_RE.test(tmpDir);
}

export function mxrComposePlan(input: MxrComposeInput): MxrComposePlan {
  const parsed = MxrComposeInputSchema.parse(input);
  const inlineImages = input.inlineImages ?? [];
  if (!inlineImages.length) {
    return { mode: 'single', command: mxrComposeCommand(input) };
  }
  const single = buildSingleInlineCommand(parsed, inlineImages);
  if (single.length <= 15_500) {
    return { mode: 'single', command: single };
  }
  const mkdtempCommand =
    'node -e \'const fs=require("node:fs"),os=require("node:os"),path=require("node:path");process.stdout.write(fs.mkdtempSync(path.join(os.tmpdir(),"br-mail-")))\'';
  const files: { name: string; bytes: Buffer }[] = [
    { name: 'body.html', bytes: Buffer.from(parsed.body, 'utf8') },
    ...inlineImages.map((img) => ({ name: `${img.cid}.png`, bytes: img.png })),
  ];
  const baseArgs = mxrComposeArgs(parsed);
  return {
    mode: 'staged',
    mkdtempCommand,
    stageChunks: (tmpDir) => {
      if (!isValidMxrStageDir(tmpDir)) {
        throw new ApplicationFailure(
          'operation_denied',
          'Invalid staging directory returned by worker.',
          'not_accepted',
          'tool_failed',
        );
      }
      const commands: string[] = [];
      for (const file of files) {
        const b64 = file.bytes.toString('base64');
        for (const chunk of splitBase64Chunks(b64)) {
          commands.push(
            `node -e 'require("node:fs").appendFileSync(require("node:path").join(process.argv[1],process.argv[2]),Buffer.from(process.argv[3],"base64"))' ${quoteShell(tmpDir)} ${quoteShell(file.name)} ${quoteShell(chunk)}`,
          );
        }
      }
      return commands;
    },
    sendCommand: (tmpDir) => {
      if (!isValidMxrStageDir(tmpDir)) {
        throw new ApplicationFailure(
          'operation_denied',
          'Invalid staging directory returned by worker.',
          'not_accepted',
          'tool_failed',
        );
      }
      const payload = {
        dir: tmpDir,
        args: baseArgs,
        draft: Boolean(parsed.draft),
        cids: inlineImages.map((img) => ({ cid: img.cid, name: `${img.cid}.png` })),
      };
      const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
      const script =
        'const fs=require("node:fs"),path=require("node:path"),cp=require("node:child_process");' +
        'const p=JSON.parse(Buffer.from(process.argv[1],"base64").toString("utf8"));' +
        'try{' +
        'const a=[...p.args,"--html-file",path.join(p.dir,"body.html")];' +
        'for(const i of p.cids)a.push("--inline",i.cid+"="+path.join(p.dir,i.name));' +
        'a.push(p.draft?"--draft":"--yes","--format","json");' +
        'const r=cp.spawnSync("mxr",a,{stdio:"inherit"});' +
        'process.exitCode=r.status??1;' +
        '}finally{fs.rmSync(p.dir,{recursive:true,force:true});}';
      return `node -e ${quoteShell(script)} ${quoteShell(encoded)}`;
    },
    cleanupCommand: (tmpDir) =>
      `node -e 'require("node:fs").rmSync(process.argv[1],{recursive:true,force:true})' ${quoteShell(tmpDir)}`,
  };
}

export function mxrComposeCommand(input: MxrComposeInput): string {
  const parsed = MxrComposeInputSchema.parse(input);
  if (input.inlineImages?.length) {
    const command = buildSingleInlineCommand(parsed, input.inlineImages);
    if (command.length > 15_500) {
      throw new ApplicationFailure(
        'operation_denied',
        'This email and its inline images exceed the single-command mxr limit.',
        'not_accepted',
        'tool_failed',
      );
    }
    return command;
  }
  const parts = [
    'mxr',
    'compose',
    '--account',
    quoteShell(parsed.account),
    '--from',
    quoteShell(parsed.account),
    '--to',
    quoteShell(parsed.to.join(',')),
  ];
  if (parsed.cc?.length) parts.push('--cc', quoteShell(parsed.cc.join(',')));
  if (parsed.bcc?.length) parts.push('--bcc', quoteShell(parsed.bcc.join(',')));
  parts.push('--subject', quoteShell(parsed.subject), '--no-signature');
  parts.push(parsed.isHtml ? '--html-stdin' : '--body-stdin');
  parts.push(parsed.draft ? '--draft' : '--yes', '--format', 'json');
  const encoded = gzipSync(Buffer.from(parsed.body, 'utf8')).toString('base64');
  const command = `node -e 'process.stdout.write(require("node:zlib").gunzipSync(Buffer.from(process.argv[1],"base64")))' ${quoteShell(encoded)} | ${parts.join(' ')}`;
  if (command.length > 15_500) {
    throw new ApplicationFailure(
      'operation_denied',
      'This email body is too large to send through mxr on your computer.',
      'not_accepted',
      'tool_failed',
    );
  }
  return command;
}

export function parseMxrComposeOutput(stdout: string): Record<string, unknown> {
  const trimmed = stdout.trim();
  if (!trimmed) return { sent: true };
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { result: parsed };
  } catch {
    return { output: trimmed.slice(0, 1000) };
  }
}
