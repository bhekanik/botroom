import { chatIdParameter } from './openapi-operation.ts';
export function corePaths(json: (name: string) => unknown) {
  return {
    '/api/v1/capabilities': {
      get: {
        operationId: 'capabilities',
        responses: {
          '200': {
            description: 'Available application contract',
            content: json('CapabilitiesEnvelope'),
          },
        },
      },
    },
    '/api/v1/state': {
      get: {
        operationId: 'state.read',
        parameters: [{ name: 'chat', in: 'query', schema: { type: 'string' } }],
        responses: {
          '200': { description: 'Authorized chat state', content: json('StateEnvelope') },
        },
      },
    },
    '/api/v1/chats/{chatId}/messages': {
      post: {
        operationId: 'chat.submit',
        parameters: [{ name: 'chatId', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: { required: true, content: json('SubmitMessage') },
        responses: {
          '202': {
            description: 'Original accepted operation',
            content: json('OperationEnvelope'),
          },
        },
      },
    },
    '/api/v1/operations/{operationId}': {
      get: {
        operationId: 'operation.read',
        parameters: [
          {
            name: 'operationId',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
        ],
        responses: {
          '200': {
            description: 'Original native operation outcome',
            content: {
              'application/json': {
                schema: {
                  anyOf: [
                    { $ref: '#/components/schemas/OperationEnvelope' },
                    { $ref: '#/components/schemas/DecisionReceiptEnvelope' },
                  ],
                },
              },
            },
          },
        },
      },
    },
    '/api/v1/approvals/{approvalId}': {
      get: {
        operationId: 'approval.read',
        parameters: [
          { name: 'approvalId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': {
            description: 'Authorized approval card',
            content: json('ApprovalViewEnvelope'),
          },
        },
      },
    },
    '/api/v1/approvals/{approvalId}/recheck': {
      post: {
        operationId: 'approval.recheck',
        parameters: [
          { name: 'approvalId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        requestBody: { required: true, content: json('ApprovalRecheck') },
        responses: {
          '200': {
            description: 'Check only. A passed check still needs an owner decision.',
            content: json('ApprovalRecheckEnvelope'),
          },
        },
      },
    },
    '/api/v1/approvals/{approvalId}/decision': {
      post: {
        operationId: 'approval.decide',
        parameters: [
          { name: 'approvalId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        requestBody: { required: true, content: json('ApprovalDecision') },
        responses: {
          '200': {
            description: 'Durable decision receipt',
            content: json('ApprovalDecisionEnvelope'),
          },
        },
      },
    },
    '/api/v1/runs/{runId}/stop': {
      post: {
        operationId: 'run.stop',
        parameters: [{ name: 'runId', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: { required: true, content: json('RunStop') },
        responses: {
          '200': { description: 'Durable stop receipt', content: json('RunStopReceipt') },
        },
      },
    },
    '/api/v1/search': {
      get: {
        operationId: 'search.read',
        parameters: ['q', 'kinds', 'bot', 'person', 'artifact', 'from', 'to', 'limit'].map(
          (name) => ({ name, in: 'query', schema: { type: 'string' } }),
        ),
        responses: {
          '200': {
            description:
              'Ranked results with citations and anchors, from what this account may see',
            content: json('SearchEnvelope'),
          },
        },
      },
    },
    '/api/v1/search/events': {
      post: {
        operationId: 'search.event',
        requestBody: { required: true, content: json('SearchEvent') },
        responses: {
          '200': {
            description: 'Recorded; no query text is stored',
            content: json('SearchEventEnvelope'),
          },
        },
      },
    },
    '/api/v1/desks': {
      post: {
        operationId: 'desk.open',
        requestBody: { required: true, content: json('DeskOpen') },
        responses: {
          '201': {
            description: 'The desk of this bot for this account, opened if it did not exist',
            content: json('DeskEnvelope'),
          },
        },
      },
    },
    '/api/v1/chats/{chatId}/transcript': {
      get: {
        operationId: 'transcript.read',
        parameters: [
          chatIdParameter,
          ...['before', 'after', 'around', 'entry', 'journal', 'limit', 'view'].map((name) => ({
            name,
            in: 'query',
            schema: { type: 'string' },
          })),
        ],
        responses: {
          '200': {
            description: 'One page of the transcript, with its window',
            content: json('TranscriptEnvelope'),
          },
          '409': {
            description: 'The cursor is no longer in the transcript; read the tail again',
            content: json('ErrorEnvelope'),
          },
        },
      },
    },
    '/api/v1/runs/{runId}/details': {
      get: {
        operationId: 'run.details',
        parameters: [{ name: 'runId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': {
            description:
              "The steps, answered approvals, sources and cost of one request, in the record's own words",
            content: json('RunDetailsEnvelope'),
          },
          '404': {
            description: 'No such run, or a run the caller may not read',
            content: json('ErrorEnvelope'),
          },
        },
      },
    },
    '/api/v1/chats/{chatId}/attachments': {
      post: {
        operationId: 'attachment.upload',
        parameters: [
          chatIdParameter,
          {
            name: 'operationId',
            in: 'query',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
          { name: 'name', in: 'query', required: true, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: {
            'image/png': { schema: { type: 'string', format: 'binary' } },
            'image/jpeg': { schema: { type: 'string', format: 'binary' } },
            'text/plain': { schema: { type: 'string', format: 'binary' } },
          },
        },
        responses: {
          '201': {
            description:
              'The stored file and its resource id; a repeat of the same upload returns the same receipt',
            content: json('AttachmentEnvelope'),
          },
        },
      },
    },
    '/api/v1/chats/{chatId}/attachments/{attachmentId}/delete': {
      post: {
        operationId: 'attachment.delete',
        parameters: [
          chatIdParameter,
          {
            name: 'attachmentId',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
        ],
        responses: {
          '200': { description: 'The file is deleted', content: json('AttachmentEnvelope') },
        },
      },
    },
    '/api/v1/chats/{chatId}/conversation-requests/{requestId}/dismiss': {
      post: {
        operationId: 'conversation_request.dismiss',
        parameters: [
          chatIdParameter,
          {
            name: 'requestId',
            in: 'path',
            required: true,
            schema: { type: 'string', minLength: 1, maxLength: 200 },
          },
        ],
        responses: {
          '200': {
            description: 'The pending question is dismissed',
            content: json('ConversationRequestDismissedEnvelope'),
          },
        },
      },
    },
    '/api/v1/resources/{resourceId}/content': {
      get: {
        operationId: 'resource.read',
        parameters: [
          { name: 'resourceId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': {
            description: 'The file bytes, as a download',
            content: { '*/*': { schema: { type: 'string', format: 'binary' } } },
          },
        },
      },
    },
  };
}
