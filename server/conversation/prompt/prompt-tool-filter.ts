import type { RequestMessage } from './request-message.ts';

type AddedTool = {
  name?: unknown;
  parameters?: { properties?: { source?: unknown; setting?: { anyOf?: { const?: unknown }[] } } };
};

export function searchToolForAccount(entry: unknown, enabled: boolean) {
  const tool = entry as AddedTool | null;
  if (enabled || tool?.name !== 'web_search' || !tool.parameters?.properties?.source) return entry;
  const properties = { ...tool.parameters.properties };
  delete properties.source;
  return { ...tool, parameters: { ...tool.parameters, properties } };
}

export function filterSystemTools(
  handoff: RequestMessage[],
  options: {
    tregEnabled: boolean;
    hidden: ReadonlySet<string>;
    allowHeartbeats: boolean;
    allowBotHeartbeat: boolean;
    isHeartbeatTask: boolean;
  },
): RequestMessage[] {
  return handoff.map((message) => {
    if (message.role !== 'system' || !Array.isArray(message.toolsAdded)) return message;
    const filtered = message.toolsAdded
      .filter((entry) => {
        const name = (entry as AddedTool | null)?.name;
        if (typeof name === 'string' && options.hidden.has(name)) return false;
        if (!options.isHeartbeatTask && name === 'heartbeat_outcome') return false;
        if (!options.isHeartbeatTask && !options.allowBotHeartbeat && name === 'set_heartbeat')
          return false;
        return true;
      })
      .map((entry) => {
        if (entry?.name === 'web_search') return searchToolForAccount(entry, options.tregEnabled);
        if (options.allowHeartbeats) return entry;
        const tool = entry as AddedTool | null;
        const setting = tool?.parameters?.properties?.setting;
        if (tool?.name !== 'propose_setting' || !Array.isArray(setting?.anyOf)) return entry;
        return {
          ...tool,
          parameters: {
            ...tool.parameters,
            properties: {
              ...tool.parameters!.properties,
              setting: {
                ...setting,
                anyOf: setting.anyOf.filter((item) => item?.const !== 'quiet_hours'),
              },
            },
          },
        };
      });
    return { ...message, toolsAdded: filtered };
  });
}
