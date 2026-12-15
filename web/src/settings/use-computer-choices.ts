import { useState } from 'react';
import { COMPUTER_HOST, enrollmentCapabilities, names, validName } from '@/data';

export type Agent = 'codex' | 'claude';

export type ComputerThings = {
  folders: string;
  tools: string;
  agents: Agent[];
  askFirst: boolean;
  custom: string | null;
};

export function useComputerThings(myThings: boolean, hostComputers: boolean) {
  const [things, setThings] = useState<ComputerThings>({
    folders: '',
    tools: '',
    agents: [],
    askFirst: true,
    custom: null,
  });
  const change = (next: Partial<ComputerThings>) => setThings((now) => ({ ...now, ...next }));
  const folders = names(things.folders),
    tools = names(things.tools);
  const invalid = [...folders, ...tools].filter((name) => !validName(name));
  const offered = enrollmentCapabilities({
    folders,
    tools,
    agents: things.agents,
    askFirst: things.askFirst,
  });
  const generated = [...(myThings ? offered : []), ...(hostComputers ? [COMPUTER_HOST] : [])];
  const capabilities = things.custom !== null ? names(things.custom) : generated;
  const chosenCount = things.custom !== null ? capabilities.length : offered.length;
  return { things, change, invalid, generated, capabilities, chosenCount };
}
