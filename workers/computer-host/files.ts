import { createHash } from 'node:crypto';
import {
  COMPUTER_FILE_BYTES,
  computerFileName,
  computerFilePath,
  READ_COMPUTER_FILE,
  WRITE_COMPUTER_FILE,
} from '../protocol/computer-files.ts';
import { fail } from './errors.ts';
import { HOME_PATH, PROTECTED } from './labels.ts';
import type { ComputerHost } from '../computer-host.ts';
import type { PlaceFileArgs, ReadFileArgs } from './records.ts';

export async function readFile(
  host: ComputerHost,
  args: ReadFileArgs,
  workspace: string,
  deadline: number,
) {
  let path: string;
  try {
    path = computerFilePath(args.path);
  } catch {
    throw fail('invalid_computer_file_path', true);
  }
  const container = await host.owned(args.id, workspace, deadline);
  if (!container || container.State?.Status !== 'running') throw fail('computer_not_running', true);
  if (container.Config?.Labels?.botroomProfile === PROTECTED)
    throw fail('action_not_permitted', true);
  const result = await host.run(
    [
      'exec',
      args.id as string,
      'sh',
      '-c',
      READ_COMPUTER_FILE,
      'botroom-file',
      HOME_PATH,
      path,
      String(COMPUTER_FILE_BYTES),
    ],
    { deadline, maxBytes: COMPUTER_FILE_BYTES + 64 },
  );
  if (result.timedOut) throw fail('computer_file_timeout');
  if (result.code !== 0)
    throw fail(
      (
        {
          44: 'computer_file_not_found',
          45: 'computer_file_outside_home',
          46: 'computer_file_too_large',
          47: 'computer_file_changed',
        } as Record<number, string | undefined>
      )[result.code as number] ?? 'computer_file_read_failed',
    );
  const split = result.stdout.indexOf(10);
  const size = result.stdout.subarray(0, split).toString('ascii');
  const bytes = result.stdout.subarray(split + 1);
  if (
    split < 1 ||
    !/^\d+$/.test(size) ||
    result.overflow ||
    bytes.length > COMPUTER_FILE_BYTES ||
    Number(size) !== bytes.length
  )
    throw fail('computer_file_changed');
  return {
    name: computerFileName(path),
    bytes: bytes.length,
    hash: createHash('sha256').update(bytes).digest('hex'),
    data: bytes.toString('base64'),
  };
}

export async function placeFile(
  host: ComputerHost,
  args: PlaceFileArgs,
  workspace: string,
  deadline: number,
) {
  if (
    !Buffer.isBuffer(args.data) ||
    args.data.length > COMPUTER_FILE_BYTES ||
    args.data.length !== args.bytes ||
    createHash('sha256').update(args.data).digest('hex') !== args.hash ||
    typeof args.name !== 'string' ||
    !args.name ||
    args.name !== computerFileName(args.name) ||
    Buffer.byteLength(args.name) > 240
  )
    throw fail('invalid_computer_file_input', true);
  const container = await host.owned(args.id, workspace, deadline);
  if (!container || container.State?.Status !== 'running') throw fail('computer_not_running', true);
  if ([PROTECTED, 'public'].includes(container.Config?.Labels?.botroomProfile as string))
    throw fail('action_not_permitted', true);
  if (!host.config.egress) throw fail('attachment_proxy_required', true);
  const egress = await host.prepareEgress(
    args,
    workspace,
    container.Config?.Labels?.botroomHome ?? null,
    deadline,
    container,
  );
  if (!egress) throw fail('attachment_proxy_required', true);
  return host.withDenials(egress, async () => {
    await host.browserDoor(egress, container, args.browserToken, deadline);
    const result = await host.run(
      [
        'exec',
        '--interactive',
        args.id as string,
        'sh',
        '-c',
        WRITE_COMPUTER_FILE,
        'botroom-inbox',
        HOME_PATH,
        args.name as string,
        args.hash as string,
        String(args.bytes),
      ],
      { deadline, maxBytes: 4096, input: args.data as Buffer },
    );
    if (result.timedOut) throw fail('computer_file_timeout');
    if (result.code !== 0)
      throw fail(
        (
          {
            45: 'computer_file_outside_home',
            47: 'computer_file_changed',
            48: 'computer_file_exists',
          } as Record<number, string | undefined>
        )[result.code as number] ?? 'computer_file_write_failed',
      );
    return { path: `~/inbox/${args.name}`, bytes: args.bytes, hash: args.hash };
  });
}
