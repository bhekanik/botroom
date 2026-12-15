import { TOOL_SINKS } from './tool-sinks.ts';

export const hasInteractiveApproval = (name: string): boolean => {
  const entry = Object.hasOwn(TOOL_SINKS, name) ? TOOL_SINKS[name] : null;
  return Boolean(
    entry &&
    (entry.interactiveApproval ||
      entry.via === 'connection_write' ||
      entry.via === 'outbound_phone'),
  );
};
