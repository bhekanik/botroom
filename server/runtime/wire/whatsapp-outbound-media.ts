import { ApplicationFailure } from '../../access/index.ts';
import { WHATSAPP_MAX_MEDIA_BYTES, detectWhatsAppMediaMime } from '../../connectors/index.ts';
import type { ResolveWhatsAppMedia } from '../../connectors/index.ts';
import type { Attachments } from '../../conversation/index.ts';
import type { Execution } from '../../execution/index.ts';
import type { Policy } from '../../policy/index.ts';
import type { Store } from '../../store/index.ts';
import { computerFilePath } from '../../../workers/protocol/computer-files.ts';

type CloudFileReader = {
  readFile(request: {
    jobId: string;
    chatId: string;
    account: string;
    path: string;
  }): Promise<unknown>;
};

export function createWhatsAppMediaResolver(deps: {
  store: Pick<Store, 'db'>;
  execution: Pick<Execution, 'artifact' | 'artifactVisibleTo'>;
  attachments: Pick<Attachments, 'bytes'>;
  policy: Pick<Policy, 'decide'>;
  cloud: CloudFileReader;
}): ResolveWhatsAppMedia {
  const { store, execution, attachments, policy, cloud } = deps;

  return async ({
    account,
    chatId,
    botId,
    principals,
    artifactId,
    attachmentId,
    path,
    jobId,
    fileName,
  }) => {
    if (artifactId) {
      const row = execution.artifact(artifactId);
      if (!row || !execution.artifactVisibleTo(artifactId, account)) {
        throw new ApplicationFailure('not_found', 'Saved file or artifact not found.');
      }
      const inScope = Boolean(
        store.db
          .prepare(
            'SELECT 1 AS ok FROM execution_jobs WHERE id=? AND chatId=? UNION ALL SELECT 1 AS ok FROM artifact_saves WHERE artifactId=? AND account=? AND (chatId=? OR botId=?) LIMIT 1',
          )
          .get(row.jobId, chatId, artifactId, account, chatId, botId),
      );
      if (!inScope) {
        throw new ApplicationFailure(
          'operation_denied',
          'That file does not belong to this conversation or bot.',
        );
      }
      const bytes = Buffer.isBuffer(row.data) ? row.data : Buffer.from(row.data);
      if (bytes.length > WHATSAPP_MAX_MEDIA_BYTES) {
        throw new ApplicationFailure(
          'invalid_input',
          'That file is larger than the 25 MB WhatsApp limit.',
        );
      }
      const name = fileName?.trim() || row.name || 'file';
      return { bytes, fileName: name, mime: detectWhatsAppMediaMime(name, bytes) };
    }

    if (attachmentId) {
      const allowed = policy.decide({ action: 'inspect', resource: 'attachments' }, principals);
      if (allowed.decision !== 'allow') {
        throw new ApplicationFailure('operation_denied', 'Attachment access is blocked by policy.');
      }
      const loaded = await attachments.bytes(chatId, attachmentId);
      if (loaded.bytes.length > WHATSAPP_MAX_MEDIA_BYTES) {
        throw new ApplicationFailure(
          'invalid_input',
          'That attachment is larger than the 25 MB WhatsApp limit.',
        );
      }
      const name = fileName?.trim() || loaded.row.name || 'file';
      return {
        bytes: loaded.bytes,
        fileName: name,
        mime: detectWhatsAppMediaMime(name, loaded.bytes, loaded.row.mime),
      };
    }

    if (path && jobId) {
      let relative: string;
      try {
        relative = computerFilePath(path);
      } catch {
        throw new ApplicationFailure(
          'invalid_input',
          'Choose a file inside the bot’s computer home.',
        );
      }
      const file = (await cloud.readFile({ jobId, chatId, account, path: relative })) as {
        name: string;
        bytes: Buffer;
      };
      const bytes = Buffer.isBuffer(file.bytes) ? file.bytes : Buffer.from(file.bytes);
      if (bytes.length > WHATSAPP_MAX_MEDIA_BYTES) {
        throw new ApplicationFailure(
          'invalid_input',
          'That file is larger than the 25 MB WhatsApp limit.',
        );
      }
      const name = fileName?.trim() || file.name || 'file';
      return { bytes, fileName: name, mime: detectWhatsAppMediaMime(name, bytes) };
    }

    throw new ApplicationFailure(
      'invalid_input',
      'Give one of artifactId, attachmentId, or path with jobId.',
    );
  };
}
