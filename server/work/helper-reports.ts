import { HELPER_LIMITS } from '../tools/index.ts';

export type HelperReportStatus = 'completed' | 'blocked' | 'failed';
export type HelperFinding = { text: string; citation: string };
export type HelperArtifact = { artifactId: string; name: string; description: string };
export type HelperProposal = { kind: string; change: string; source: string };
export type HelperReport = {
  status: HelperReportStatus;
  summary: string;
  findings: HelperFinding[];
  limitations: string[];
  artifacts: HelperArtifact[];
  proposals: HelperProposal[];
  nextAction: string | null;
};
export type HelperEnvelope = HelperReport & { reason?: string };
type ListField = 'findings' | 'limitations' | 'artifacts' | 'proposals';
type ReportFieldType = 'text' | [ReportFieldType] | { [field: string]: ReportFieldType };

const REPORTED_STATUSES = new Set<unknown>(['completed', 'blocked', 'failed']);
const PROPOSAL_KINDS = new Set<unknown>(['knowledge', 'work', 'constraint', 'profile', 'skill']);
const REPORT_FIELDS = new Set([
  'status',
  'summary',
  'findings',
  'limitations',
  'artifacts',
  'proposals',
  'nextAction',
]);

export class InvalidReport extends Error {}
const refuse: (why: string) => never = (why) => {
  throw new InvalidReport(why);
};
const isPlain = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
const text = (value: unknown, label: string): string =>
  typeof value === 'string' && value.trim() ? value.trim() : refuse(`${label} must be text.`);
const oneLine = (value: unknown, label: string): string =>
  /[\r\n]/.test(text(value, label))
    ? refuse(`${label} must be one line.`)
    : (value as string).trim();
const record = (value: unknown, fields: string[], label: string): Record<string, unknown> =>
  isPlain(value) && Object.keys(value).every((key) => fields.includes(key))
    ? value
    : refuse(`${label} has the wrong shape.`);
const list = (value: unknown, label: string): unknown[] =>
  value === undefined ? [] : Array.isArray(value) ? value : refuse(`${label} must be a list.`);

function isWebAddress(value: string): boolean {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
}
const source = (value: unknown, label: string, prefixes: string[]): string => {
  const cited = text(value, label);
  return isWebAddress(cited) ||
    prefixes.some((prefix) => cited.startsWith(prefix) && cited.length > prefix.length)
    ? cited
    : refuse(`${label} must be a web address or a Botroom reference.`);
};

const TOOL_CITATION = 'tool:';
const citation = (value: unknown, toolHeld: (name: string) => boolean): string => {
  const cited = text(value, 'A citation');
  if (!cited.startsWith(TOOL_CITATION)) return source(cited, 'A citation', ['entry:', 'artifact:']);
  return toolHeld(cited.slice(TOOL_CITATION.length))
    ? cited
    : refuse('A citation names a tool this helper does not hold.');
};

export function heldTools(authorityJson: string | null): ReadonlySet<string> {
  try {
    const tools: unknown = JSON.parse(authorityJson ?? 'null')?.tools;
    return new Set(isPlain(tools) ? Object.keys(tools) : []);
  } catch {
    return new Set();
  }
}

const REPORT_TYPES = Object.freeze<Record<string, ReportFieldType>>({
  status: 'text',
  summary: 'text',
  nextAction: 'text',
  limitations: ['text'],
  findings: [{ text: 'text', citation: 'text' }],
  artifacts: [{ artifactId: 'text', name: 'text', description: 'text' }],
  proposals: [{ kind: 'text', change: 'text', source: 'text' }],
});

function checkType(value: unknown, shape: ReportFieldType, path: string): void {
  const wrong: (kind: string) => never = (kind) => {
    throw new Error(
      `${path} must be ${kind}. Nothing was filed. Correct it and call helper_report again.`,
    );
  };
  if (shape === 'text') {
    if (typeof value !== 'string') wrong('text');
    return;
  }
  if (Array.isArray(shape)) {
    if (!Array.isArray(value)) wrong('a list');
    value.forEach((item, index) => checkType(item, shape[0], `${path}[${index}]`));
    return;
  }
  if (!isPlain(value)) wrong('an object');
  for (const [key, inner] of Object.entries(shape))
    if (key in value) checkType(value[key], inner, `${path}.${key}`);
}

export function assertReportTypes(args: unknown): unknown {
  if (!isPlain(args)) return args;
  for (const [key, shape] of Object.entries(REPORT_TYPES)) {
    if (key in args && !(key === 'nextAction' && args[key] === null))
      checkType(args[key], shape, key);
  }
  return args;
}

export function helperReport(
  args: unknown,
  {
    artifactKnown = () => false,
    toolHeld = () => false,
  }: {
    artifactKnown?: (artifactId: unknown) => boolean;
    toolHeld?: (name: string) => boolean;
  } = {},
): HelperReport {
  if (!isPlain(args) || Object.keys(args).some((key) => !REPORT_FIELDS.has(key)))
    refuse('Unsupported helper report fields.');
  if (!REPORTED_STATUSES.has(args.status)) refuse('Status must be completed, blocked or failed.');
  if (args.nextAction !== undefined && args.nextAction !== null)
    text(args.nextAction, 'Next action');
  return {
    status: args.status as HelperReportStatus,
    summary: text(args.summary, 'Summary'),
    findings: list(args.findings, 'Findings').map((item) => {
      const finding = record(item, ['text', 'citation'], 'A finding');
      return {
        text: text(finding.text, 'A finding'),
        citation: citation(finding.citation, toolHeld),
      };
    }),
    limitations: list(args.limitations, 'Limitations').map((item) => text(item, 'A limitation')),
    artifacts: list(args.artifacts, 'Artifacts').map((item) => {
      const artifact = record(item, ['artifactId', 'name', 'description'], 'An artifact');
      if (!artifactKnown(artifact.artifactId)) refuse('An artifact must come from this helper.');
      return {
        artifactId: artifact.artifactId as string,
        name: oneLine(artifact.name, 'An artifact name'),
        description: oneLine(artifact.description, 'An artifact description'),
      };
    }),
    proposals: list(args.proposals, 'Proposals').map((item) => {
      const proposal = record(item, ['kind', 'change', 'source'], 'A proposal');
      if (!PROPOSAL_KINDS.has(proposal.kind)) refuse('A proposal has an unknown kind.');
      return {
        kind: proposal.kind as string,
        change: text(proposal.change, 'A proposal'),
        source: source(proposal.source, 'A proposal source', ['entry:']),
      };
    }),
    nextAction: (args.nextAction as string | null | undefined)?.trim() || null,
  };
}

export const reasonOf = (status: string): { reason?: string } =>
  status === 'blocked' ? { reason: 'needs_person' } : {};
const within = (envelope: unknown) =>
  JSON.stringify(envelope).length <= HELPER_LIMITS.envelopeChars;

export function reportFits(report: HelperReport): boolean {
  const short = <Item>(
    items: Item[],
    limit: number,
    length: number,
    read: (item: Item) => string,
  ) => items.length <= limit && items.every((item) => read(item).length <= length);
  return (
    report.summary.length <= HELPER_LIMITS.summaryChars &&
    short(
      report.findings,
      HELPER_LIMITS.findings,
      HELPER_LIMITS.findingChars,
      (item) => item.text,
    ) &&
    short(
      report.limitations,
      HELPER_LIMITS.limitations,
      HELPER_LIMITS.limitationChars,
      (item) => item,
    ) &&
    report.artifacts.length <= HELPER_LIMITS.artifacts &&
    report.proposals.length <= HELPER_LIMITS.proposals &&
    within({ ...report, ...reasonOf(report.status) })
  );
}

function fitSummary(envelope: object, summary: string): string {
  let low = 0,
    high = Math.min(summary.length, HELPER_LIMITS.summaryChars);
  const cut = (length: number) =>
    summary
      .slice(0, length)
      .replace(/[\uD800-\uDBFF]$/, '')
      .trimEnd();
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (within({ ...envelope, summary: cut(middle) })) low = middle;
    else high = middle - 1;
  }
  return cut(low);
}

export function fitReport(
  report: HelperReport,
  file: { id: string; name: string; bytes: number },
): HelperEnvelope {
  const reference = {
    artifactId: file.id,
    name: file.name,
    description: `The full report, ${file.bytes} bytes`,
  };
  const reason = report.status === 'completed' ? { reason: 'truncated' } : reasonOf(report.status);
  const envelope: Omit<HelperEnvelope, ListField> & Record<ListField, unknown[]> = {
    status: report.status,
    ...reason,
    summary: '',
    findings: [],
    limitations: [],
    artifacts: [reference],
    proposals: [],
    nextAction: null,
  };
  envelope.summary = fitSummary(envelope, report.summary);
  const keep = <Item>(
    field: ListField,
    items: Item[],
    limit: number,
    fits: (item: Item) => boolean = () => true,
  ) => {
    for (const item of items.slice(0, limit)) {
      if (!fits(item)) continue;
      const next = [...envelope[field], item];
      if (within({ ...envelope, [field]: next })) envelope[field] = next;
    }
  };
  keep(
    'findings',
    report.findings,
    HELPER_LIMITS.findings,
    (item) => item.text.length <= HELPER_LIMITS.findingChars,
  );
  keep(
    'limitations',
    report.limitations,
    HELPER_LIMITS.limitations,
    (item) => item.length <= HELPER_LIMITS.limitationChars,
  );
  keep('artifacts', report.artifacts, HELPER_LIMITS.artifacts - 1);
  keep('proposals', report.proposals, HELPER_LIMITS.proposals);
  if (report.nextAction && within({ ...envelope, nextAction: report.nextAction }))
    envelope.nextAction = report.nextAction;
  return envelope as HelperEnvelope;
}
