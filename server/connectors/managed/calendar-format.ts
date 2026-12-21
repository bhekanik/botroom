type UnknownRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is UnknownRecord =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const str = (value: unknown, max?: number): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return max && trimmed.length > max ? `${trimmed.slice(0, max - 1).trimEnd()}…` : trimmed;
};

function extractMeetLink(event: UnknownRecord): string | undefined {
  const direct = str(event.hangoutLink, 300);
  if (direct) return direct;
  if (!isRecord(event.conferenceData) || !Array.isArray(event.conferenceData.entryPoints)) {
    return undefined;
  }
  for (const entry of event.conferenceData.entryPoints) {
    if (!isRecord(entry)) continue;
    if (entry.entryPointType === 'video' && typeof entry.uri === 'string' && entry.uri.trim()) {
      return entry.uri.trim();
    }
  }
  return undefined;
}

function compactEvent(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  const looksLikeEvent =
    'start' in raw || 'end' in raw || 'summary' in raw || raw.kind === 'calendar#event';
  if (!looksLikeEvent) return raw;
  const out: UnknownRecord = {};
  const id = str(raw.id);
  if (id) out.id = id;
  const summary = str(raw.summary, 240);
  if (summary) out.summary = summary;
  const status = str(raw.status);
  if (status && status !== 'confirmed') out.status = status;
  const eventType = str(raw.eventType);
  if (eventType && eventType !== 'default') out.eventType = eventType;
  if (raw.start !== undefined) out.start = raw.start;
  if (raw.end !== undefined) out.end = raw.end;
  const location = str(raw.location, 200);
  if (location) out.location = location;
  const description = str(raw.description, 300);
  if (description) out.description = description;
  if (raw.transparency === 'transparent') out.transparency = 'transparent';
  if (isRecord(raw.organizer)) {
    const organizer: UnknownRecord = {};
    const email = str(raw.organizer.email);
    const displayName = str(raw.organizer.displayName, 100);
    if (email) organizer.email = email;
    if (displayName) organizer.displayName = displayName;
    if (raw.organizer.self === true) organizer.self = true;
    if (Object.keys(organizer).length) out.organizer = organizer;
  }
  if (Array.isArray(raw.attendees) && raw.attendees.length) {
    const attendees = raw.attendees
      .slice(0, 20)
      .filter(isRecord)
      .map((person) => {
        const entry: UnknownRecord = {};
        const email = str(person.email);
        const displayName = str(person.displayName, 100);
        const responseStatus = str(person.responseStatus);
        if (email) entry.email = email;
        if (displayName) entry.displayName = displayName;
        if (responseStatus) entry.responseStatus = responseStatus;
        if (person.self === true) entry.self = true;
        if (person.organizer === true) entry.organizer = true;
        return entry;
      })
      .filter((entry) => Object.keys(entry).length > 0);
    if (attendees.length) out.attendees = attendees;
    if (raw.attendees.length > 20) out.attendeesTruncated = raw.attendees.length - 20;
  }
  const meetLink = extractMeetLink(raw);
  if (meetLink) out.meetLink = meetLink;
  const htmlLink = str(raw.htmlLink, 300) ?? str(raw.display_url, 300);
  if (htmlLink) out.htmlLink = htmlLink;
  return out;
}

function compactCalendarListItem(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  const looksLikeCalendar =
    'id' in raw || 'summary' in raw || raw.kind === 'calendar#calendarListEntry';
  if (!looksLikeCalendar) return raw;
  const out: UnknownRecord = {};
  const id = str(raw.id);
  if (id) out.id = id;
  const summary = str(raw.summaryOverride, 160) ?? str(raw.summary, 160);
  if (summary) out.summary = summary;
  if (raw.primary === true) out.primary = true;
  const accessRole = str(raw.accessRole);
  if (accessRole) out.accessRole = accessRole;
  const timeZone = str(raw.timeZone);
  if (timeZone) out.timeZone = timeZone;
  if (typeof raw.selected === 'boolean') out.selected = raw.selected;
  if (raw.hidden === true) out.hidden = true;
  return out;
}

export function compactCalendarPayload(toolName: string, data: unknown): unknown {
  if (!isRecord(data)) return data;
  if (toolName === 'google_calendar_events') {
    const key = Array.isArray(data.items) ? 'items' : Array.isArray(data.events) ? 'events' : null;
    if (!key) return data;
    const rows = data[key] as unknown[];
    const out: UnknownRecord = { [key]: rows.map(compactEvent) };
    const summary = str(data.summary, 160);
    if (summary) out.summary = summary;
    const timeZone = str(data.timeZone);
    if (timeZone) out.timeZone = timeZone;
    const accessRole = str(data.accessRole);
    if (accessRole) out.accessRole = accessRole;
    if (typeof data.nextPageToken === 'string' && data.nextPageToken) {
      out.nextPageToken = data.nextPageToken;
    }
    return out;
  }
  if (toolName === 'google_calendar_list') {
    const key = Array.isArray(data.items)
      ? 'items'
      : Array.isArray(data.calendars)
        ? 'calendars'
        : null;
    if (!key) return data;
    const rows = data[key] as unknown[];
    const out: UnknownRecord = { [key]: rows.map(compactCalendarListItem) };
    if (typeof data.nextPageToken === 'string' && data.nextPageToken) {
      out.nextPageToken = data.nextPageToken;
    }
    return out;
  }
  return data;
}

function compactGitHubCommit(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  if (isRecord(raw.data) && typeof raw.data.sha === 'string') {
    return { ...raw, data: compactGitHubCommit(raw.data) };
  }
  const looksLikeCommit =
    typeof raw.sha === 'string' && (isRecord(raw.commit) || Array.isArray(raw.files));
  if (!looksLikeCommit) return raw;
  const out: UnknownRecord = { sha: raw.sha };
  const htmlUrl = str(raw.html_url, 300);
  if (htmlUrl) out.html_url = htmlUrl;
  if (isRecord(raw.commit)) {
    const message = str(raw.commit.message, 500);
    if (message) out.message = message;
    if (isRecord(raw.commit.author)) {
      const author: UnknownRecord = {};
      const name = str(raw.commit.author.name, 100);
      const email = str(raw.commit.author.email, 160);
      const date = str(raw.commit.author.date, 64);
      const login = isRecord(raw.author) ? str(raw.author.login, 100) : undefined;
      if (name) author.name = name;
      if (email) author.email = email;
      if (date) author.date = date;
      if (login) author.login = login;
      if (Object.keys(author).length) out.author = author;
    }
  }
  if (isRecord(raw.stats)) {
    const stats: UnknownRecord = {};
    if (typeof raw.stats.total === 'number') stats.total = raw.stats.total;
    if (typeof raw.stats.additions === 'number') stats.additions = raw.stats.additions;
    if (typeof raw.stats.deletions === 'number') stats.deletions = raw.stats.deletions;
    if (Object.keys(stats).length) out.stats = stats;
  }
  if (Array.isArray(raw.files)) {
    const files = raw.files
      .slice(0, 30)
      .filter(isRecord)
      .map((file) => {
        const entry: UnknownRecord = {};
        const filename = str(file.filename, 260);
        const status = str(file.status, 32);
        const patch = str(file.patch, 1500);
        if (filename) entry.filename = filename;
        if (status) entry.status = status;
        if (typeof file.additions === 'number') entry.additions = file.additions;
        if (typeof file.deletions === 'number') entry.deletions = file.deletions;
        if (patch) entry.patch = patch;
        return entry;
      })
      .filter((entry) => Object.keys(entry).length > 0);
    out.files = files;
    if (raw.files.length > 30) out.filesTruncated = raw.files.length - 30;
  }
  return out;
}

export function compactManagedReadPayload(toolName: string, data: unknown): unknown {
  if (toolName === 'github_commit') return compactGitHubCommit(data);
  return compactCalendarPayload(toolName, data);
}

export function permissionMissingMessage(
  appId: string,
  label: string,
  settings: string,
  fallback: string,
): string {
  if (appId === 'github') {
    return `Your connected GitHub account (${label}) does not have permission for this request. Reauthorize GitHub in ${settings} or check organization OAuth access in GitHub settings.`;
  }
  if (appId === 'googlecalendar') {
    return `Your connected Google Calendar account (${label}) does not have permission for this request. Reconnect Google in ${settings} to grant calendar list and shared calendar access.`;
  }
  return fallback;
}

export function formatReadFailure(
  reason: string | undefined,
  appId: string,
  account: { identity?: string | null; label: string },
  settings: string,
  fallback: string,
) {
  return {
    status:
      reason === 'needs_reconnect' || reason === 'usage_cap' || reason === 'permission_missing'
        ? reason
        : 'failed',
    account: account.identity ?? account.label,
    code: reason,
    message:
      reason === 'permission_missing'
        ? permissionMissingMessage(appId, account.label, settings, fallback)
        : fallback,
  };
}
