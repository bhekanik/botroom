import { CookieJar } from 'tough-cookie';
import { z } from 'zod';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

function configDir(env: NodeJS.ProcessEnv) {
  return join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'botroom');
}
function originOf(address: string) {
  const url = new URL(address);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/' ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    )
  )
    throw new Error('BOTROOM_URL needs an HTTPS origin or a local HTTP origin.');
  return url.origin;
}
function save(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = path + '.' + randomUUID();
  writeFileSync(temp, text, { flag: 'wx', mode: 0o600 });
  renameSync(temp, path);
}
export function use(address: string) {
  const origin = originOf(address);
  save(join(configDir(process.env), 'origin'), origin + '\n');
  return origin;
}
const fileFor = (origin: string, suffix: string, env = process.env) =>
  join(configDir(env), createHash('sha256').update(origin).digest('hex') + suffix);
export function savedContract(origin: string) {
  const path = fileFor(origin, '.contract.json');
  return {
    read: () => ({ at: statSync(path).mtimeMs, contract: JSON.parse(readFileSync(path, 'utf8')) }),
    write: (contract: unknown) => save(path, JSON.stringify(contract)),
  };
}
export function coordinator() {
  if (process.env.BOTROOM_URL) return originOf(process.env.BOTROOM_URL);
  try {
    return originOf(readFileSync(join(configDir(process.env), 'origin'), 'utf8').trim());
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    throw new Error('Run botroom use https://YOUR-HOST or set BOTROOM_URL.');
  }
}
const headerFile = new Map<string, string>();
function bearerFrom(file: string) {
  const text = headerFile.get(file) ?? readFileSync(file, 'utf8');
  headerFile.set(file, text);
  return /^Authorization:\s*Bearer\s+(\S+)$/i.exec(text.trim())?.[1];
}
export function session(origin: string, headers: Headers, requestPath: string, env = process.env) {
  headers.set('Origin', origin);
  const { BOTROOM_TOKEN: token, BOTROOM_HEADER_FILE: file } = env;
  if (token && file) throw new Error('Set only one of BOTROOM_TOKEN and BOTROOM_HEADER_FILE');
  if (token || file) {
    const bearer = token ?? bearerFrom(file!);
    if (!bearer) throw new Error('Expected a Bearer header in BOTROOM_HEADER_FILE');
    headers.set('Authorization', 'Bearer ' + bearer);
    return () => {};
  }
  const path = fileFor(origin, '.json', env);
  const url = origin + requestPath;
  let jar = new CookieJar();
  try {
    const saved: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (Array.isArray(saved)) {
      for (const [name, value] of z.array(z.tuple([z.string(), z.string()])).parse(saved))
        jar.setCookieSync(name + '=' + value + '; Path=/', origin);
    } else {
      jar = CookieJar.deserializeSync(JSON.stringify(saved));
    }
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
  }
  const cookies = jar.getCookieStringSync(url);
  if (cookies) headers.set('Cookie', cookies);
  return (response: Response, logout: boolean) => {
    if (logout) {
      rmSync(path, { force: true });
      return;
    }
    const updates = response.headers.getSetCookie();
    if (!updates.length) return;
    for (const field of updates) jar.setCookieSync(field, url);
    save(path, JSON.stringify(jar));
  };
}
