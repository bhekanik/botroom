import { messageInteractionPaths } from './message-interaction-routes.ts';

import { CONTRACT_VERSION } from '../../contracts/index.ts';

import { providerPaths } from './provider-routes.ts';
import { settingsPaths } from './settings-routes.ts';
import { surfacePaths } from './surface-routes.ts';
import { pathParameter, queryParameter, operationBuilder } from './openapi-operation.ts';
import { memoryPaths } from './openapi-memory.ts';
import { workPaths } from './openapi-work.ts';
import { webhookPaths } from './webhook-routes.ts';
import { computerPaths } from './openapi-computers.ts';
import { trustPaths } from './openapi-trust.ts';
import { openApiSchemas } from './openapi-schemas.ts';
import { corePaths } from './openapi-core-paths.ts';
import { botPaths } from './openapi-bots-paths.ts';
import { notificationPaths } from './openapi-notifications-paths.ts';
import { meetingPaths } from './meeting-routes.ts';
import { peoplePaths } from './people-routes.ts';
import { heartbeatPaths } from './heartbeat-routes.ts';
import { routineScriptPaths } from './routine-script-routes.ts';
import { outboundPhonePaths } from './outbound-phone-routes.ts';
export function openApiDocument() {
  const schemas = openApiSchemas();
  const json = (name: string) => ({
    'application/json': { schema: { $ref: `#/components/schemas/${name}` } },
  });
  return {
    openapi: '3.1.0',
    info: { title: 'Botroom application API', version: CONTRACT_VERSION },
    paths: {
      ...corePaths(json),
      ...botPaths(json),
      ...notificationPaths(json),
      ...meetingPaths(json),
      ...peoplePaths(json),
      ...heartbeatPaths(json),
      ...routineScriptPaths(json),
      ...outboundPhonePaths(json),
      ...memoryPaths(json),
      ...workPaths(json),
      ...webhookPaths(json),
      ...computerPaths(json),
      ...trustPaths(json),
      ...providerPaths(operationBuilder(json), pathParameter, queryParameter),
      ...surfacePaths(operationBuilder(json), pathParameter, queryParameter),
      ...messageInteractionPaths(),
      ...settingsPaths(operationBuilder(json), pathParameter, queryParameter, json),
      '/api/v1/events': {
        get: {
          operationId: 'events.observe',
          parameters: [
            {
              name: 'presence',
              in: 'query',
              schema: { type: 'string', enum: ['background', 'nearby'] },
            },
            { name: 'Last-Event-ID', in: 'header', schema: { type: 'string' } },
          ],
          responses: {
            '200': {
              description:
                'Scoped invalidations; ids contain coordinator epoch and cursor; each data line is an Invalidation',
              content: { 'text/event-stream': { schema: { type: 'string' } } },
            },
          },
        },
      },
    },
    components: { schemas },
  };
}
