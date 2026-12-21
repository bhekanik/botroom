import {
  AppleHealth,
  AppleHealthConfigSet,
  AppleHealthDisconnect,
  AppleHealthRebaseInput,
  AppleHealthRebaseResult,
  AppleHealthSyncPagesInput,
  AppleHealthSyncPagesResult,
  AppleHealthWebhookRotated,
  ManagedConnections,
  ManagedConnectionChange,
  ManagedConnectionReceipt,
  McpServers,
  McpServerChange,
  McpServerReceipt,
  NoBody,
  WhatsApp,
  WhatsAppDisconnectInput,
  WhatsAppPairInput,
  WhatsAppRecipientInput,
  WhatsAppTestResult,
} from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import type { z } from 'zod';
import type { SettingsDependencies } from './settings-types.ts';

export function createConnectorSettingsApplication(
  deps: SettingsDependencies,
  helpers: {
    view: <T>(
      principal: Principal,
      what: string,
      schema: z.ZodType<T>,
      read: () => unknown,
    ) => Promise<T>;
    write: <In, Out>(
      principal: Principal,
      what: string,
      shape: string,
      inputSchema: z.ZodType<In>,
      input: unknown,
      outputSchema: z.ZodType<Out>,
      authorize: (change: In) => void,
      run: (change: In) => unknown,
    ) => Promise<Out>;
  },
) {
  const { view, write } = helpers;
  return {
    readManagedConnections: (principal: Principal) =>
      view(principal, 'read app connections', ManagedConnections, () =>
        deps.managedConnections(principal),
      ),
    changeManagedConnection: (principal: Principal, input: unknown) =>
      write(
        principal,
        'change an app connection',
        '{action, ...}',
        ManagedConnectionChange,
        input,
        ManagedConnectionReceipt,
        (change) =>
          deps.effect(
            ['remove', 'cancel'].includes(change.action) ? 'authority_reduction' : 'account',
            undefined,
            {},
          ),
        (change) => deps.changeManagedConnection(principal, change),
      ),
    readMcpServers: (principal: Principal) =>
      view(principal, 'read custom MCP servers', McpServers, () => deps.mcpServers(principal)),
    changeMcpServer: (principal: Principal, input: unknown) =>
      write(
        principal,
        'change a custom MCP server',
        '{action, ...}',
        McpServerChange,
        input,
        McpServerReceipt,
        (change) =>
          deps.effect(
            change.action === 'remove' ? 'authority_reduction' : 'account',
            undefined,
            {},
          ),
        (change) => deps.changeMcpServer(principal, change),
      ),
    readAppleHealth: (principal: Principal) =>
      view(principal, 'read Apple Health settings', AppleHealth, () => deps.appleHealth(principal)),
    configureAppleHealth: (principal: Principal, input: unknown) =>
      write(
        principal,
        'configure Apple Health',
        '{enabled?, fitnessFocus?, birthYear?, sex?, sourcePriorityByMetric?}',
        AppleHealthConfigSet,
        input,
        AppleHealth,
        () => deps.effect('account', undefined, {}),
        (change) => deps.configureAppleHealth(principal, change),
      ),
    rotateAppleHealthWebhook: (principal: Principal, input: unknown) =>
      write(
        principal,
        'generate an Apple Health webhook token',
        '{}',
        NoBody,
        input,
        AppleHealthWebhookRotated,
        () => deps.effect('account', undefined, {}),
        () => deps.rotateAppleHealthWebhook(principal),
      ),
    revokeAppleHealthWebhook: (principal: Principal, input: unknown) =>
      write(
        principal,
        'revoke the Apple Health webhook token',
        '{}',
        NoBody,
        input,
        AppleHealth,
        () => deps.effect('authority_reduction', undefined, {}),
        () => deps.revokeAppleHealthWebhook(principal),
      ),
    disconnectAppleHealth: (principal: Principal, input: unknown) =>
      write(
        principal,
        'disconnect Apple Health',
        '{deleteData?}',
        AppleHealthDisconnect,
        input,
        AppleHealth,
        () => deps.effect('authority_reduction', undefined, {}),
        (change) => deps.disconnectAppleHealth(principal, change),
      ),
    syncAppleHealthPages: (principal: Principal, input: unknown) =>
      write(
        principal,
        'sync Apple Health pages',
        '{pages: [...]}',
        AppleHealthSyncPagesInput,
        input,
        AppleHealthSyncPagesResult,
        () => deps.effect('account', undefined, {}),
        (change) => deps.syncAppleHealthPages(principal, change),
      ),
    rebaseAppleHealthCheckpoint: (principal: Principal, input: unknown) =>
      write(
        principal,
        'rebase an Apple Health sync checkpoint',
        '{deviceId, sampleType, newAnchor}',
        AppleHealthRebaseInput,
        input,
        AppleHealthRebaseResult,
        () => deps.effect('account', undefined, {}),
        (change) => deps.rebaseAppleHealthCheckpoint(principal, change),
      ),
    readWhatsApp: (principal: Principal) =>
      view(principal, 'read WhatsApp settings', WhatsApp, () => deps.whatsapp(principal)),
    pairWhatsApp: (principal: Principal, input: unknown) =>
      write(
        principal,
        'pair a WhatsApp account',
        '{ownerPhone, mode?, botPhone?}',
        WhatsAppPairInput,
        input,
        WhatsApp,
        () => deps.effect('account', undefined, {}),
        (change) => deps.pairWhatsApp(principal, change),
      ),
    setWhatsAppRecipient: (principal: Principal, input: unknown) =>
      write(
        principal,
        'update WhatsApp recipient settings',
        '{ownerPhone?, defaultBotId?}',
        WhatsAppRecipientInput,
        input,
        WhatsApp,
        () => deps.effect('account', undefined, {}),
        (change) => deps.setWhatsAppRecipient(principal, change),
      ),
    testWhatsApp: (principal: Principal, input: unknown) =>
      write(
        principal,
        'send a test WhatsApp message',
        '{}',
        NoBody,
        input,
        WhatsAppTestResult,
        () => deps.effect('account', undefined, {}),
        () => deps.testWhatsApp(principal),
      ),
    disconnectWhatsApp: (principal: Principal, input: unknown) =>
      write(
        principal,
        'disconnect WhatsApp',
        '{logout?}',
        WhatsAppDisconnectInput,
        input,
        WhatsApp,
        () => deps.effect('authority_reduction', undefined, {}),
        (change) => deps.disconnectWhatsApp(principal, change),
      ),
  };
}
