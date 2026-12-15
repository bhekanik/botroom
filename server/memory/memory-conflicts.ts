export type MemoryConflictSource = {
  id: string;
  title?: string;
  text: string;
};

type TopicRule = {
  name: string;
  match: RegExp;
  checkNames?: boolean;
};

const TOPICS: readonly TopicRule[] = [
  { name: 'child', match: /\b(toddler|child|daughter|son|baby|kid)\b/i, checkNames: true },
  { name: 'policy', match: /\b(policy|insurance|renewal|cover|expires?|ends?)\b/i },
  { name: 'allergy', match: /\b(allergy|allergic|anaphylaxis|peanut|nut)\b/i },
  { name: 'salary', match: /\b(salary|compensation|base\s+pay|floor)\b/i },
  {
    name: 'flight',
    match: /\b(flight|flights|airport|airline|terminal|departure)\b/i,
    checkNames: true,
  },
  {
    name: 'schedule',
    match:
      /\b(schedule|routine|quiet\s+hours|quiet\s+time|curfew|bedtime|working\s+hours|work\s+hours|meeting\s+hours|no[- ]meetings?|observance|unavailable)\b/i,
  },
];

const NON_NAMES = new Set([
  'our',
  'my',
  'the',
  'their',
  'his',
  'her',
  'has',
  'have',
  'always',
  'never',
  'strict',
  'rule',
  'note',
  'notes',
  'annual',
  'policy',
  'travel',
  'family',
  'school',
  'spring',
  'summer',
  'autumn',
  'winter',
  'toddler',
  'daughter',
  'son',
  'child',
  'baby',
  'kid',
  'direct',
  'non',
  'stop',
  'flight',
  'flights',
  'hotel',
  'hotels',
  'airport',
  'london',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
  'jan',
  'feb',
  'mar',
  'apr',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
  'prefers',
  'prefer',
  'requires',
  'needs',
  'born',
  'when',
  'staying',
  'travelling',
  'traveling',
  'book',
  'avoid',
  'severe',
  'household',
]);

const DATE_PATTERN =
  /\b\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}\b|\b\d{4}-\d{2}-\d{2}\b/gi;
const TIME_PATTERN = /\b\d{1,2}:\d{2}\b/g;
const MONEY_PATTERN = /[£$€]\s?\d[\d,.]*k?\b/gi;

const normalizedTokens = (text: string, pattern: RegExp): string[] => [
  ...new Set(
    (text.match(pattern) ?? []).map((item) => item.toLowerCase().replace(/\s+/g, ' ').trim()),
  ),
];

const properNames = (text: string): string[] => [
  ...new Set(
    (text.match(/\b[A-Z][a-z]{2,}\b/g) ?? [])
      .map((word) => word.toLowerCase())
      .filter((word) => !NON_NAMES.has(word)),
  ),
];

const setsConflict = (left: string[], right: string[]): boolean =>
  left.length > 0 &&
  right.length > 0 &&
  left.some((item) => !right.includes(item)) &&
  right.some((item) => !left.includes(item));

export function findMemoryConflicts(
  existing: readonly MemoryConflictSource[],
  candidateText: string,
): MemoryConflictSource[] {
  const candidate = candidateText.replace(/\s+/g, ' ').trim();
  if (!candidate) return [];
  const candidateLower = candidate.toLowerCase();
  const candidateDates = normalizedTokens(candidate, DATE_PATTERN);
  const candidateTimes = normalizedTokens(candidate, TIME_PATTERN);
  const candidateMoney = normalizedTokens(candidate, MONEY_PATTERN);
  const candidateNames = properNames(candidate);
  const candidateNegated = /\b(no|not|outgrew|resolved|never)\b/i.test(candidate);

  const conflicts: MemoryConflictSource[] = [];
  for (const item of existing) {
    const prior = item.text.replace(/\s+/g, ' ').trim();
    if (!prior) continue;
    const priorLower = prior.toLowerCase();
    if (priorLower === candidateLower) continue;
    const shared = TOPICS.filter((topic) => topic.match.test(prior) && topic.match.test(candidate));
    if (!shared.length) continue;

    const priorDates = normalizedTokens(prior, DATE_PATTERN);
    const priorTimes = normalizedTokens(prior, TIME_PATTERN);
    const priorMoney = normalizedTokens(prior, MONEY_PATTERN);
    const priorNames = properNames(prior);
    const priorNegated = /\b(no|not|outgrew|resolved|never)\b/i.test(prior);

    const hasDateConflict = setsConflict(priorDates, candidateDates);
    const hasTimeConflict = setsConflict(priorTimes, candidateTimes);
    const hasMoneyConflict = setsConflict(priorMoney, candidateMoney);
    const hasNameConflict =
      shared.some((topic) => topic.checkNames) && setsConflict(priorNames, candidateNames);
    const hasAllergyReversal =
      shared.some((topic) => topic.name === 'allergy') && priorNegated !== candidateNegated;

    if (
      hasDateConflict ||
      hasTimeConflict ||
      hasMoneyConflict ||
      hasNameConflict ||
      hasAllergyReversal
    ) {
      conflicts.push(item);
    }
  }
  return conflicts;
}
