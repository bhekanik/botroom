import type { Principal, TokenGrant } from './principal.ts';
import { ApplicationFailure } from './refusals.ts';

const operation = /^\/api\/v1\/operations\/[^/]+$/;
const approval = /^\/api\/v1\/approvals\/[^/]+$/;
const send = /^\/api\/v1\/chats\/[^/]+\/messages$/;
const stop = /^\/api\/v1\/runs\/[^/]+\/stop$/;
const transcript = /^\/api\/v1\/chats\/[^/]+\/transcript$/;
const details = /^\/api\/v1\/runs\/[^/]+\/details$/;
const resource = /^\/api\/v1\/resources\/[^/]+\/content$/;
const upload = /^\/api\/v1\/chats\/[^/]+\/attachments$/;
const unattach = /^\/api\/v1\/chats\/[^/]+\/attachments\/[^/]+\/delete$/;
const bot = /^\/api\/v1\/bots\/[^/]+$/;
const jobEvents = /^\/api\/v1\/jobs\/[^/]+\/events$/;
const jobCancel = /^\/api\/v1\/jobs\/[^/]+\/cancel$/;
const memoryRead =
  /^\/api\/v1\/(?:about-you|skills|skills\/mine|skills\/mine\/[^/]+|chats\/[^/]+\/knowledge|chats\/[^/]+\/knowledge\/notes\/[^/]+)$/;
const scheduleRead = /^\/api\/v1\/bots\/[^/]+\/schedules$/;
const libraryRead = /^\/api\/v1\/bots\/[^/]+\/library$/;

const settingsRead = /^\/api\/v1\/(?:doctor|doctor\/case|media\/image|chats\/[^/]+\/html-card)$/;
const settingsAct =
  /^\/api\/v1\/chats\/[^/]+\/(?:questions\/[^/]+\/answer|setting-cards\/[^/]+\/cancel|doctor\/skip)$/;

export function routeScopes(method: string, path: string): readonly string[] | null {
  if (
    method === 'GET' &&
    (memoryRead.test(path) ||
      scheduleRead.test(path) ||
      settingsRead.test(path) ||
      libraryRead.test(path))
  )
    return ['read'];
  if (method === 'GET') {
    if (path === '/api/v1/capabilities' || path === '/api/v1/openapi.json') return ['read', 'chat'];
    if (operation.test(path)) return ['read', 'chat'];
    if (
      path === '/api/v1/state' ||
      path === '/api/v1/events' ||
      path === '/api/v1/search' ||
      approval.test(path)
    )
      return ['read'];
    if (transcript.test(path) || details.test(path) || resource.test(path)) return ['read'];
    if (path === '/api/v1/bots' || bot.test(path)) return ['read'];
    if (jobEvents.test(path)) return ['read'];
    if (path === '/api/v1/attention') return ['read'];
    if (path === '/api/v1/usage') return ['read'];
  }
  if (
    method === 'POST' &&
    (send.test(path) ||
      stop.test(path) ||
      jobCancel.test(path) ||
      path === '/api/v1/desks' ||
      upload.test(path) ||
      unattach.test(path) ||
      settingsAct.test(path))
  )
    return ['chat'];
  return null;
}

export const tokenMay = (
  token: TokenGrant,
  scope: string,
  botId: string | null | undefined,
): boolean =>
  token.scopes.includes(scope) &&
  (token.bots === null || (typeof botId === 'string' && token.bots.includes(botId)));

export function requireBot(
  principal: Principal,
  scope: string,
  botId: string | null | undefined,
  what: string,
): void {
  if (principal.token && !tokenMay(principal.token, scope, botId))
    throw new ApplicationFailure('not_found', `${what} not found.`);
}
