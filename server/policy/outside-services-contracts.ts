export type DocumentLink = { url: string | null; note: string | null; infoUrl: string | null };
export type ServiceGroup = { id: string; label: string; help: string };
export type OutsideService = {
  id: string;
  group: string;
  name: string;
  state: string;
  accounts: string;
  purpose: string;
  receives: string;
  hosts: string[];
  dpa: DocumentLink;
  privacy: DocumentLink;
  credential?: string;
};
export type Technology = {
  name: string;
  what: string;
  runsOn: string;
  kind: string;
  lock: string | null;
  version: string | null;
  license: string;
  url: string;
};
