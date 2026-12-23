import { BufferJSON, initAuthCreds, proto } from 'baileys';
import type {
  AuthenticationCreds,
  AuthenticationState,
  SignalDataSet,
  SignalDataTypeMap,
  SignalKeyStore,
} from 'baileys';
import type { DatabaseSync } from 'node:sqlite';
import { decryptKey, encryptKey } from '../../vault/index.ts';
import type { Sealed } from '../../vault/index.ts';

const VERSION = 1;
const CREDS_KEY = 'creds';

type AuthRow = Sealed & {
  key: string;
  version: number;
};

function keyProvider(key: string): string {
  return `whatsapp:${key}`;
}

function keyName(type: string, id: string): string {
  return `k:${type}:${id}`;
}

function deserializeValue<T extends keyof SignalDataTypeMap>(
  type: T,
  raw: string,
): SignalDataTypeMap[T] {
  const parsed = JSON.parse(raw, BufferJSON.reviver);
  if (type === 'app-state-sync-key' && parsed) {
    return proto.Message.AppStateSyncKeyData.create(parsed) as unknown as SignalDataTypeMap[T];
  }
  return parsed as SignalDataTypeMap[T];
}

export function createEncryptedWhatsAppAuthState(options: {
  db: DatabaseSync;
  dataKey: Buffer;
  account: string;
  now?: () => number;
}): { state: AuthenticationState; saveCreds: () => Promise<void> } {
  const { db, dataKey, account, now = Date.now } = options;

  const readRow = (key: string): string | null => {
    const row = db
      .prepare(
        'SELECT key, version, iv, ciphertext, tag FROM whatsapp_auth_state WHERE account=? AND key=?',
      )
      .get(account, key) as AuthRow | undefined;
    if (!row) return null;
    if (row.version !== VERSION) {
      throw new Error('Saved WhatsApp session cannot be read. Disconnect and pair again.');
    }
    try {
      return decryptKey(dataKey, account, keyProvider(key), row);
    } catch {
      throw new Error('Saved WhatsApp session cannot be read. Disconnect and pair again.');
    }
  };

  const writeRow = (key: string, value: unknown): void => {
    const serialized = JSON.stringify(value, BufferJSON.replacer);
    const sealed = encryptKey(dataKey, account, keyProvider(key), serialized);
    db.prepare(
      `INSERT INTO whatsapp_auth_state (account, key, version, iv, ciphertext, tag, updated)
       VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(account, key) DO UPDATE SET
         version=excluded.version,
         iv=excluded.iv,
         ciphertext=excluded.ciphertext,
         tag=excluded.tag,
         updated=excluded.updated`,
    ).run(account, key, VERSION, sealed.iv, sealed.ciphertext, sealed.tag, now());
  };

  const deleteRow = (key: string): void => {
    db.prepare('DELETE FROM whatsapp_auth_state WHERE account=? AND key=?').run(account, key);
  };

  const existingCreds = readRow(CREDS_KEY);
  const creds: AuthenticationCreds = existingCreds
    ? (JSON.parse(existingCreds, BufferJSON.reviver) as AuthenticationCreds)
    : initAuthCreds();

  const keys: SignalKeyStore = {
    get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) => {
      const data: { [id: string]: SignalDataTypeMap[T] } = {};
      for (const id of ids) {
        const raw = readRow(keyName(type, id));
        if (raw !== null) {
          data[id] = deserializeValue(type, raw);
        }
      }
      return data;
    },
    set: async (data: SignalDataSet) => {
      db.exec('SAVEPOINT wa_keys');
      try {
        for (const category of Object.keys(data) as Array<keyof SignalDataTypeMap>) {
          const entries = data[category];
          if (!entries) continue;
          for (const [id, value] of Object.entries(entries)) {
            const name = keyName(category, id);
            if (value === null || value === undefined) deleteRow(name);
            else writeRow(name, value);
          }
        }
        db.exec('RELEASE SAVEPOINT wa_keys');
      } catch (error) {
        try {
          db.exec('ROLLBACK TO SAVEPOINT wa_keys');
          db.exec('RELEASE SAVEPOINT wa_keys');
        } catch {}
        throw error;
      }
    },
    clear: async () => {
      db.prepare("DELETE FROM whatsapp_auth_state WHERE account=? AND key LIKE 'k:%'").run(account);
    },
    listIds: async function* <T extends keyof SignalDataTypeMap>(type: T) {
      const prefix = `k:${type}:`;
      const rows = db
        .prepare('SELECT key FROM whatsapp_auth_state WHERE account=? AND key LIKE ?')
        .all(account, `${prefix}%`) as Array<{ key: string }>;
      for (const row of rows) {
        yield row.key.slice(prefix.length);
      }
    },
    list: async function* <T extends keyof SignalDataTypeMap>(type: T) {
      const prefix = `k:${type}:`;
      const rows = db
        .prepare(
          'SELECT key, version, iv, ciphertext, tag FROM whatsapp_auth_state WHERE account=? AND key LIKE ?',
        )
        .all(account, `${prefix}%`) as AuthRow[];
      for (const row of rows) {
        if (row.version !== VERSION) continue;
        try {
          const raw = decryptKey(dataKey, account, keyProvider(row.key), row);
          yield [row.key.slice(prefix.length), deserializeValue(type, raw)] as const;
        } catch {
          throw new Error('Saved WhatsApp session cannot be read. Disconnect and pair again.');
        }
      }
    },
  };

  return {
    state: { creds, keys },
    saveCreds: async () => {
      writeRow(CREDS_KEY, creds);
    },
  };
}
