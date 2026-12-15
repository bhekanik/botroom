import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  lstatSync,
  openSync,
  opendirSync,
  readSync,
  writeFileSync,
} from 'node:fs';
import { basename, resolve } from 'node:path';
import { resolveFilePath } from './paths.ts';
import type { WorkerConfig } from './config.ts';
import type { FileEntry, FileJob, JobResult } from './messages.ts';

export const FILE_LIMIT = 256 * 1024;
const BASE64_LIMIT = 350 * 1024;

export function fileOperation(config: WorkerConfig, job: FileJob): JobResult {
  if (!config.fileAccess.includes(job.action))
    throw new Error('File action is not granted by owner configuration');
  const path = resolveFilePath(config, job.workspaceId, job.path, job.action);
  const name = basename(path);
  if (job.action === 'list') {
    if (!lstatSync(path).isDirectory()) throw new Error('List requires a directory');
    const entries: FileEntry[] = [];
    const directory = opendirSync(path);
    let truncated = false;
    try {
      let entry;
      while ((entry = directory.readSync())) {
        if (entries.length === 100) {
          truncated = true;
          break;
        }
        const stat = lstatSync(resolve(path, entry.name));
        entries.push({
          name: entry.name,
          type: stat.isSymbolicLink()
            ? 'symlink'
            : stat.isDirectory()
              ? 'directory'
              : stat.isFile()
                ? 'file'
                : 'other',
          bytes: stat.isFile() ? stat.size : 0,
          modifiedAt: Math.trunc(stat.mtimeMs),
        });
      }
    } finally {
      directory.closeSync();
    }
    return { name, entries, truncated, exitCode: 0 };
  }
  if (job.action === 'read') {
    if (!lstatSync(path).isFile()) throw new Error('Read requires a regular file');
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile()) throw new Error('Read requires a regular file');
      if (stat.size > FILE_LIMIT) throw new Error('File exceeds 256 KiB transfer limit');
      const buffer = Buffer.alloc(FILE_LIMIT + 1);
      let bytes = 0;
      let count;
      while (
        bytes < buffer.length &&
        (count = readSync(fd, buffer, bytes, buffer.length - bytes, bytes))
      )
        bytes += count;
      if (bytes > FILE_LIMIT) throw new Error('File exceeds 256 KiB transfer limit');
      return {
        data: buffer.subarray(0, bytes).toString('base64'),
        encoding: 'base64',
        name,
        bytes,
        exitCode: 0,
      };
    } finally {
      closeSync(fd);
    }
  }
  const data = job.data;
  if (
    typeof data !== 'string' ||
    data.length > BASE64_LIMIT ||
    data.length % 4 !== 0 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)
  )
    throw new Error('Write requires bounded canonical base64 data');
  const buffer = Buffer.from(data, 'base64');
  if (buffer.length > FILE_LIMIT || buffer.toString('base64') !== data)
    throw new Error('File exceeds 256 KiB or is not canonical base64');
  if (existsSync(path) && !lstatSync(path).isFile())
    throw new Error('Write requires a regular file');
  const fd = openSync(
    path,
    constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    0o600,
  );
  try {
    if (!fstatSync(fd).isFile()) throw new Error('Write requires a regular file');
    resolveFilePath(config, job.workspaceId, job.path, 'write');
    ftruncateSync(fd, 0);
    writeFileSync(fd, buffer);
    fsyncSync(fd);
    return { encoding: 'base64', name, bytes: buffer.length, exitCode: 0 };
  } finally {
    closeSync(fd);
  }
}
