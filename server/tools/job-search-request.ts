import { secretRefs } from '../vault/index.ts';
import type { SecretRef } from '../vault/index.ts';

export type JobAction = 'roles' | 'employers' | 'contacts' | 'team' | 'email' | 'public_context';
type Members<Item> = { includes(value: unknown): value is Item } & readonly Item[];
type Sentence = `${string}.`;
type Route = { readonly provider: string; readonly capability: string; readonly label: string };
type RouteName = Exclude<JobAction, 'public_context'> | 'company_roles' | 'public_context';
export type JobSearchInput = {
  limit?: number;
  cursor?: string;
  credential?: string;
  city?: string;
  country?: string;
  workplace?: string;
  days?: number;
  company_url?: string;
  titles?: string | string[];
  title?: string;
  company?: string;
  seniority?: string;
  profile_url?: string;
  query?: string;
};
type CheckedFields = {
  credential: string;
  problem?: undefined;
  titles?: string[] | null;
  companyUrl?: string | null;
  days?: number | null;
  city?: string | null;
  country?: string | null;
  workplace?: string | null;
  company?: string | null;
  level?: string | null;
  limit?: number;
  cursor?: string | null;
  profileUrl?: string;
  query?: string;
};
export type CheckedSearch =
  | (CheckedFields & {
      action: 'roles' | 'employers';
      titles: string[] | null;
      companyUrl: string | null;
      days: number | null;
      limit: number;
    })
  | (CheckedFields & {
      action: 'contacts';
      titles: string[] | null;
      company: string | null;
      level: string | null;
      limit: number;
    })
  | (CheckedFields & { action: 'team'; companyUrl: string; titles: string[]; limit: number })
  | (CheckedFields & { action: 'email'; profileUrl: string })
  | (CheckedFields & { action: 'public_context'; query: string; limit: number });
export type Refused = { problem: Sentence; action?: undefined; credential?: undefined };
type JobFilter = {
  title?: { include: string[] };
  location?: { city?: { include: string[] }; country_code?: { include: string[] } };
  work_arrangement?: { include: string[] };
  date_posted?: { last_days: number };
};
type PeopleFilter = {
  job_title?: { include: string[] };
  job_level?: string[];
  location?: { city?: { include: string[] }; country_code?: string[] };
};

export const FIRECRAWL_HOST = 'api.firecrawl.dev';
export const FIRECRAWL_BASE = `https://${FIRECRAWL_HOST}/v2`;
export const DEFAULT_SECRET = 'firecrawl_api_key';
export const DEFAULT_CREDENTIAL = `{{secret:${DEFAULT_SECRET}}}`;
export const DOCS_PAGE = 'https://docs.firecrawl.dev/features/alexandria';
export const KEYS_URL = 'https://www.firecrawl.dev/app/api-keys';
export const CREDENTIAL_REQUEST = Object.freeze({
  name: DEFAULT_SECRET,
  label: 'Firecrawl API key',
  purpose: 'Search roles, hiring contacts and public context for me',
  use: Object.freeze({ hosts: Object.freeze([FIRECRAWL_HOST]) }),
  howTo: Object.freeze({
    url: KEYS_URL,
    steps: Object.freeze([
      'Open firecrawl.dev and sign in, or create an account.',
      'Use a team with Alexandria access. The keyless free tier does not include Alexandria.',
      'Copy an API key. It starts with fc-.',
      'Paste it here.',
    ]),
  }),
});

export const LIMITS = Object.freeze({
  maxResults: 10,
  defaultResults: 5,
  titles: 8,
  queryChars: 300,
  titleChars: 120,
  companyChars: 160,
  locationChars: 100,
  urlChars: 500,
  cursorChars: 1000,
  itemText: 500,
  summaryChars: 400,
  errorChars: 300,
  bodyBytes: 256 * 1024,
});

export const ACTIONS = Object.freeze([
  'roles',
  'employers',
  'contacts',
  'team',
  'email',
  'public_context',
]) as Members<JobAction>;
export const ROUTES: Readonly<Record<RouteName, Route>> & {
  readonly [name: string]: Route | undefined;
} = Object.freeze({
  roles: Object.freeze({ provider: 'blitzapi', capability: 'jobs/search', label: 'open roles' }),
  company_roles: Object.freeze({
    provider: 'blitzapi',
    capability: 'jobs/company',
    label: 'roles at one company',
  }),
  employers: Object.freeze({
    provider: 'blitzapi',
    capability: 'companies/tam-by-jobs',
    label: 'companies hiring',
  }),
  contacts: Object.freeze({
    provider: 'blitzapi',
    capability: 'people/search',
    label: 'hiring contacts',
  }),
  team: Object.freeze({
    provider: 'blitzapi',
    capability: 'people/waterfall',
    label: 'team leads',
  }),
  email: Object.freeze({ provider: 'blitzapi', capability: 'people/email', label: 'work email' }),
  public_context: Object.freeze({
    provider: 'firecrawl',
    capability: 'search/web',
    label: 'public context',
  }),
});

const LEVELS = new Set(['C-Team', 'VP', 'Director', 'Manager', 'Staff', 'Other']);
const WORKPLACES = new Set(['On-site', 'Hybrid', 'Remote OK', 'Remote Solely']);
const COUNTRY = /^[A-Z]{2}$/;
export const COMPANY_URL = /^https:\/\/(?:www\.)?linkedin\.com\/company\/([^/?#]{1,200})\/?$/;
export const PROFILE_URL = /^https:\/\/(?:www\.)?linkedin\.com\/in\/([^/?#]{1,200})\/?$/;
export const HTTPS = /^https:\/\//;

const clean = (value: unknown, label: string, max: number) => {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (!text || text.length > max) throw new Error(`${label} must be 1 to ${max} characters.`);
  return text;
};
export const linkedin = (value: unknown, pattern: RegExp) => {
  const match = typeof value === 'string' ? pattern.exec(value.trim()) : null;
  return match
    ? pattern === COMPANY_URL
      ? `https://www.linkedin.com/company/${match[1]}`
      : `https://www.linkedin.com/in/${match[1]}`
    : '';
};
const words = (value: unknown, label: string, max: number) => {
  const list: unknown[] = Array.isArray(value) ? value : [value];
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string') throw new Error(`${label} must be words.`);
    const text = item.replace(/\s+/g, ' ').trim();
    if (!text || text.length > LIMITS.titleChars)
      throw new Error(`Each of ${label} must be 1 to ${LIMITS.titleChars} characters.`);
    if (!out.includes(text)) out.push(text);
  }
  if (!out.length || out.length > max) throw new Error(`${label} must have 1 to ${max} words.`);
  return out;
};
const limitOf = (value: number | undefined) => {
  const limit = value ?? LIMITS.defaultResults;
  if (!Number.isInteger(limit) || limit < 1 || limit > LIMITS.maxResults)
    throw new Error(`limit must be a whole number from 1 to ${LIMITS.maxResults}.`);
  return limit;
};

export function checkArgs(action: unknown, input: JobSearchInput = {}): CheckedSearch | Refused {
  try {
    if (!ACTIONS.includes(action)) throw new Error('Unknown job search action.');
    const value: JobSearchInput =
      input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    const own = <Key extends keyof JobSearchInput>(key: Key) =>
      Object.hasOwn(value, key) ? value[key] : undefined;
    const limit = limitOf(own('limit'));
    const cursor =
      own('cursor') === undefined ? null : clean(own('cursor'), 'cursor', LIMITS.cursorChars);
    const credential =
      own('credential') === undefined
        ? DEFAULT_CREDENTIAL
        : clean(own('credential'), 'credential', 100);
    const credentialProblem = credentialRef(credential);
    if (credentialProblem.problem) throw new Error(credentialProblem.problem);
    const city =
      own('city') === undefined ? null : clean(own('city'), 'city', LIMITS.locationChars);
    const countryRaw = own('country') === undefined ? null : own('country');
    const country =
      countryRaw === null
        ? null
        : typeof countryRaw === 'string'
          ? countryRaw.trim().toUpperCase()
          : '';
    if (country !== null && !COUNTRY.test(country))
      throw new Error('country must be a two-letter code, like CA or GB.');
    const workplace = own('workplace') === undefined ? null : (own('workplace') as string);
    if (workplace !== null && !WORKPLACES.has(workplace))
      throw new Error('workplace must be On-site, Hybrid, Remote OK or Remote Solely.');

    if (action === 'roles' || action === 'employers') {
      const days = own('days') === undefined ? null : (own('days') as number);
      if (days !== null && (!Number.isInteger(days) || days < 1 || days > 3650))
        throw new Error('days must be a whole number from 1 to 3650.');
      const companyUrl =
        own('company_url') === undefined ? null : linkedin(own('company_url'), COMPANY_URL);
      if (own('company_url') !== undefined && !companyUrl)
        throw new Error(
          'company_url must be a LinkedIn company URL, like https://www.linkedin.com/company/acme.',
        );
      if (action === 'employers' && companyUrl)
        throw new Error(
          'employers searches across companies; drop company_url, or use roles for one company.',
        );
      const given = own('titles') ?? own('title');
      let titles = null;
      if (given !== undefined) titles = words(given, 'titles', LIMITS.titles);
      else if (!companyUrl)
        throw new Error('roles needs titles: the roles to search for, like "product designer".');
      return {
        action,
        titles,
        companyUrl,
        days,
        city,
        country,
        workplace,
        limit,
        cursor,
        credential,
      };
    }
    if (action === 'contacts') {
      const titles =
        own('titles') === undefined && own('title') === undefined
          ? null
          : words(own('titles') ?? own('title'), 'titles', LIMITS.titles);
      const company =
        own('company') === undefined ? null : clean(own('company'), 'company', LIMITS.companyChars);
      if (!titles && !company) throw new Error('contacts needs titles, a company, or both.');
      const level = own('seniority') === undefined ? null : (own('seniority') as string);
      if (level !== null && !LEVELS.has(level))
        throw new Error('seniority must be C-Team, VP, Director, Manager, Staff or Other.');
      return { action, titles, company, level, city, country, limit, cursor, credential };
    }
    if (action === 'team') {
      const companyUrl = linkedin(own('company_url'), COMPANY_URL);
      if (!companyUrl)
        throw new Error(
          'team needs company_url: a LinkedIn company URL, like https://www.linkedin.com/company/acme.',
        );
      return {
        action,
        companyUrl,
        titles: words(own('titles') ?? own('title'), 'titles', LIMITS.titles),
        limit,
        credential,
      };
    }
    if (action === 'email') {
      const profileUrl = linkedin(own('profile_url'), PROFILE_URL);
      if (!profileUrl)
        throw new Error(
          'email needs profile_url: a LinkedIn profile URL, like https://www.linkedin.com/in/janedoe.',
        );
      return { action, profileUrl, credential };
    }
    const query = clean(own('query'), 'query', LIMITS.queryChars);
    return { action, query, limit, credential };
  } catch (error) {
    return {
      problem: (error instanceof Error
        ? error.message
        : 'Invalid job search arguments.') as Sentence,
    };
  }
}

export function requestFor(checked: CheckedSearch) {
  const job: JobFilter = {};
  if (checked.titles) job.title = { include: [...checked.titles] };
  if (checked.city) job.location = { ...(job.location ?? {}), city: { include: [checked.city] } };
  if (checked.country)
    job.location = { ...(job.location ?? {}), country_code: { include: [checked.country] } };
  if (checked.workplace) job.work_arrangement = { include: [checked.workplace] };
  if (checked.days) job.date_posted = { last_days: checked.days };
  const paging = {
    max_results: checked.limit,
    ...(checked.cursor ? { cursor: checked.cursor } : {}),
  };
  const alexandria = (route: RouteName, options: object) => ({
    kind: 'alexandria',
    route: ROUTES[route],
    options,
  });
  if (checked.action === 'roles') {
    return checked.companyUrl
      ? alexandria('company_roles', {
          company_linkedin_url: checked.companyUrl,
          ...(Object.keys(job).length ? { job } : {}),
          ...paging,
        })
      : alexandria('roles', { ...(Object.keys(job).length ? { job } : {}), ...paging });
  }
  if (checked.action === 'employers') return alexandria('employers', { job, ...paging });
  if (checked.action === 'contacts') {
    const people: PeopleFilter = {};
    if (checked.titles) people.job_title = { include: [...checked.titles] };
    if (checked.level) people.job_level = [checked.level];
    if (checked.city)
      people.location = { ...(people.location ?? {}), city: { include: [checked.city] } };
    if (checked.country)
      people.location = { ...(people.location ?? {}), country_code: [checked.country] };
    return alexandria('contacts', {
      ...(checked.company ? { company: { name: { include: [checked.company] } } } : {}),
      people,
      ...paging,
    });
  }
  if (checked.action === 'team')
    return alexandria('team', {
      company_linkedin_url: checked.companyUrl,
      cascade: checked.titles.map((title) => ({ include_title: [title] })),
      max_results: checked.limit,
    });
  if (checked.action === 'email')
    return alexandria('email', { person_linkedin_url: checked.profileUrl });
  return {
    kind: 'web',
    route: ROUTES.public_context,
    options: { query: checked.query, sources: ['web'], limit: checked.limit },
  };
}

export function credentialRef(
  value: string,
): { problem: Sentence; ref?: undefined } | { ref: SecretRef; problem?: undefined } {
  let refs: SecretRef[];
  try {
    refs = secretRefs(value);
  } catch (error) {
    return { problem: (error as Error).message as Sentence };
  }
  if (refs.length !== 1)
    return {
      problem: `credential must be one vault reference, like {{secret:${DEFAULT_SECRET}}}.`,
    };
  return { ref: refs[0]! };
}
