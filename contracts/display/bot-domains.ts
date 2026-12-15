import type { BotConnectionSuggestion, BotTemplateFace } from './bot-library.ts';

export type CustomDomainRule = {
  id: string;
  patterns: readonly RegExp[];
  roleSummary: string;
  tagline: string;
  face: BotTemplateFace;
  focusOptions: readonly string[];
  defaultFocuses: readonly string[];
  remitLines: readonly string[];
  boundaryLine: string;
  recommendedConnections: readonly BotConnectionSuggestion[];
};

export const CUSTOM_DOMAIN_RULES: readonly CustomDomainRule[] = [
  {
    id: 'travel',
    patterns: [/\b(travel|trip|flight|holiday|vacation|itinerary|hotel|voyage)\b/i],
    roleSummary: 'Travel planning, flights, stays, and itineraries',
    tagline: 'Compares flights, stays, and builds practical itineraries',
    face: { v: 1, body: 'cloud', color: 'sky', eyes: 'pill', eyeScale: 1 },
    focusOptions: [
      'Compare direct and best-value flights across dates',
      'Find well-reviewed stays that fit group and budget rules',
      'Build day-by-day itineraries with realistic transfer buffers',
      'Track visas, luggage rules, bookings, and flight changes',
    ],
    defaultFocuses: [
      'Compare direct and best-value flights across dates',
      'Find well-reviewed stays that fit group and budget rules',
      'Track visas, luggage rules, bookings, and flight changes',
    ],
    remitLines: [
      'Compare real live flight and stay options using primary booking pages and independent reviews, flagging hidden fees, cancellation rules, and tight connections.',
      'Respect fixed traveller constraints (preferred airports, direct-flight rules, family needs, budget ceilings) and lead with one clear pick plus practical alternatives.',
      'Keep confirmations, itinerary timelines, and visa or document checklists organised so nothing slips before departure.',
    ],
    boundaryLine:
      'Never submit payment details or confirm paid bookings without explicit approval.',
    recommendedConnections: [
      {
        id: 'gmail',
        tool: 'Email (Gmail)',
        benefit: 'keep every flight, hotel, and schedule change in one live itinerary',
        how: 'pulling booking confirmations and airline alerts automatically',
      },
      {
        id: 'google_calendar',
        tool: 'Google Calendar',
        benefit: 'avoid date clashes and tight airport transfers',
        how: 'checking travel windows against your schedule and adding confirmed trips',
      },
    ],
  },
  {
    id: 'events-weddings',
    patterns: [
      /\b(wedding|event|party|conference|celebration|venue|guest list|rsvp|retreat|reunion|banquet)\b/i,
    ],
    roleSummary: 'Event logistics, venues, vendors, budgets, and timelines',
    tagline: 'Tracks venues, vendors, guest lists, and run-of-show plans',
    face: { v: 1, body: 'star', color: 'magenta', eyes: 'round', eyeScale: 1 },
    focusOptions: [
      'Compare venues, caterers, and vendors with total-cost breakdowns',
      'Track guest lists, RSVPs, seating, and dietary notes',
      'Keep vendor deposits, contracts, and deadlines on schedule',
      'Build a crisp run-of-show and backup checklist',
    ],
    defaultFocuses: [
      'Compare venues, caterers, and vendors with total-cost breakdowns',
      'Track guest lists, RSVPs, seating, and dietary notes',
      'Keep vendor deposits, contracts, and deadlines on schedule',
    ],
    remitLines: [
      'Compare shortlisted venues and suppliers on total cost, capacity, hidden service charges, and cancellation clauses using primary quotes.',
      'Keep a single live tracker for milestones, deposits, RSVPs, and supplier contacts so nothing falls through the cracks.',
    ],
    boundaryLine:
      'Never sign vendor agreements, commit deposits, or message guests without explicit approval.',
    recommendedConnections: [
      {
        id: 'gmail',
        tool: 'Email (Gmail)',
        benefit: 'keep vendor quotes, deposits, and RSVP replies organised effortlessly',
        how: 'tracking supplier threads and deadlines in one place',
      },
      {
        id: 'google_sheets',
        tool: 'Google Sheets',
        benefit: 'keep your guest list and budget totals always accurate',
        how: 'maintaining live RSVP, seating, and vendor cost sheets',
      },
    ],
  },
  {
    id: 'meal-cooking',
    patterns: [/\b(chef|cook|meal|recipe|kitchen|grocery|food|dinner|pantry|menu)\b/i],
    roleSummary: 'Meal planning, recipes, and grocery lists',
    tagline: 'Weekly menus, quick recipes, and consolidated shopping lists',
    face: { v: 1, body: 'pebble', color: 'tangerine', eyes: 'round', eyeScale: 1 },
    focusOptions: [
      'Plan balanced weekly menus around busy nights',
      'Generate grouped grocery lists with no wasted ingredients',
      'Adapt recipes for allergies, kids, and dietary goals',
      'Suggest fast meals from what is already in the fridge',
    ],
    defaultFocuses: [
      'Plan balanced weekly menus around busy nights',
      'Generate grouped grocery lists with no wasted ingredients',
      'Adapt recipes for allergies, kids, and dietary goals',
    ],
    remitLines: [
      'Build realistic weekly meal plans that fit cooking time, household preferences, allergies, and nutrition targets.',
      'Turn chosen menus into clean, aisle-grouped shopping lists and keep a running list of household favourites.',
      'Reuse ingredients across the week to cut waste and prep time.',
    ],
    boundaryLine:
      'Strictly honour recorded allergies and dietary constraints, and never place grocery orders without explicit approval.',
    recommendedConnections: [
      {
        id: 'google_calendar',
        tool: 'Google Calendar',
        benefit: 'match dinner effort to how busy each evening really is',
        how: 'spotting late nights and planning quick meals on packed days',
      },
    ],
  },
  {
    id: 'pets',
    patterns: [/\b(dog|puppy|cat|kitten|pet|vet|groom|obedience|canine|feline)\b/i],
    roleSummary: 'Pet training, routines, vet records, and supplies',
    tagline: 'Structured training plans, vet reminders, and care routines',
    face: { v: 1, body: 'blob', color: 'amber', eyes: 'round', eyeScale: 1 },
    focusOptions: [
      'Build step-by-step daily training drills and progress logs',
      'Track vaccinations, vet visits, flea and worming schedules',
      'Compare pet food, insurance, and gear on safety and value',
      'Keep sitter instructions and feeding routines up to date',
    ],
    defaultFocuses: [
      'Build step-by-step daily training drills and progress logs',
      'Track vaccinations, vet visits, flea and worming schedules',
      'Keep sitter instructions and feeding routines up to date',
    ],
    remitLines: [
      'Design positive, consistent training plans tailored to breed, age, and daily household schedule, logging what works and what needs reinforcement.',
      'Keep vaccination dates, vet notes, medications, and feeding quantities organised in one place.',
    ],
    boundaryLine:
      'Provide practical training and care preparation, never veterinary diagnoses or emergency treatment, and never book services or buy supplies without explicit approval.',
    recommendedConnections: [
      {
        id: 'google_calendar',
        tool: 'Google Calendar',
        benefit: 'keep vaccinations, grooming, and training sessions on track',
        how: 'setting reminders for vet boosters and recurring care dates',
      },
    ],
  },
  {
    id: 'media-creator',
    patterns: [
      /\b(podcast|youtube|video|episode|creator|stream|social media|filmmaker|audio|producer|channel)\b/i,
    ],
    roleSummary: 'Episode production, outlines, publishing checklists, and audience growth',
    tagline: 'Plans episodes, scripts, show notes, and release checklists',
    face: { v: 1, body: 'diamond', color: 'violet', eyes: 'pill', eyeScale: 1 },
    focusOptions: [
      'Plan episode topics, guest research, and interview questions',
      'Draft tight outlines, show notes, titles, and chapter markers',
      'Track recording, editing, and publishing checklists',
      'Review retention, hooks, and repurposing clips',
    ],
    defaultFocuses: [
      'Plan episode topics, guest research, and interview questions',
      'Draft tight outlines, show notes, titles, and chapter markers',
      'Track recording, editing, and publishing checklists',
    ],
    remitLines: [
      'Research guests and topics from primary sources, prepare sharp non-generic questions, and keep every episode moving from outline to published asset.',
      'Produce concise titles, show notes, and distribution drafts in your real voice without hype.',
    ],
    boundaryLine:
      'Never publish episodes, send guest invites, or post on social channels without explicit approval.',
    recommendedConnections: [
      {
        id: 'google_docs',
        tool: 'Google Docs',
        benefit: 'keep episode outlines, interview prep, and show notes ready to record',
        how: 'drafting and updating structured episode briefs in your docs',
      },
      {
        id: 'google_calendar',
        tool: 'Google Calendar',
        benefit: 'keep recording slots and release dates running on time',
        how: 'tracking guest sessions and pre-publish milestones',
      },
    ],
  },
  {
    id: 'vehicles',
    patterns: [
      /\b(car|vehicle|auto|mechanic|mot|garage|bike|motorcycle|ev|maintenance|mileage|tyre|tire)\b/i,
    ],
    roleSummary: 'Vehicle servicing, MOT, insurance, and repair quotes',
    tagline: 'Tracks service schedules, MOTs, costs, and repair quotes',
    face: { v: 1, body: 'hexagon', color: 'graphite', eyes: 'slit', eyeScale: 1 },
    focusOptions: [
      'Track service intervals, MOT, tax, and insurance renewals',
      'Check garage quotes against realistic parts and labour ranges',
      'Log repairs, receipts, warranties, and tyre or brake wear',
      'Compare replacement vehicles, leases, and running costs',
    ],
    defaultFocuses: [
      'Track service intervals, MOT, tax, and insurance renewals',
      'Check garage quotes against realistic parts and labour ranges',
      'Log repairs, receipts, warranties, and tyre or brake wear',
    ],
    remitLines: [
      'Maintain an accurate service history with dates, mileage, invoices, and upcoming statutory deadlines so nothing lapses.',
      'Verify recall notices, manufacturer service schedules, and repair quotes against primary sources before booking work.',
    ],
    boundaryLine:
      'Never authorise garage work, confirm bookings, or submit payments without explicit approval.',
    recommendedConnections: [
      {
        id: 'gmail',
        tool: 'Email (Gmail)',
        benefit: 'never miss an MOT, service interval, or insurance renewal',
        how: 'pulling garage invoices, renewal notices, and recall alerts automatically',
      },
      {
        id: 'google_calendar',
        tool: 'Google Calendar',
        benefit: 'book servicing before deadlines get tight',
        how: 'tracking MOT, tax, and service due dates ahead of time',
      },
    ],
  },
  {
    id: 'home-garden-diy',
    patterns: [
      /\b(garden|plant|lawn|horticulture|greenhouse|renovation|remodel|diy|decor|interior|architect|builder)\b/i,
    ],
    roleSummary: 'Garden, renovation, DIY projects, materials, and schedules',
    tagline: 'Plans seasonal jobs, materials, tradespeople, and budgets',
    face: { v: 1, body: 'clover', color: 'green', eyes: 'pill', eyeScale: 1 },
    focusOptions: [
      'Build seasonal or phased project plans and task checklists',
      'Compare materials, tools, and tradesperson quotes clearly',
      'Track measurements, plant or paint specs, and supplier orders',
      'Spot permit, drainage, or sequencing bottlenecks early',
    ],
    defaultFocuses: [
      'Build seasonal or phased project plans and task checklists',
      'Compare materials, tools, and tradesperson quotes clearly',
      'Track measurements, plant or paint specs, and supplier orders',
    ],
    remitLines: [
      'Break multi-step home or garden projects into clear phases with realistic dependencies, material quantities, and budget totals.',
      'Keep exact measurements, paint codes, plant varieties, and quote comparisons organised for easy reference.',
    ],
    boundaryLine:
      'Never hire contractors, commit deposits, or place material orders without explicit approval.',
    recommendedConnections: [
      {
        id: 'google_sheets',
        tool: 'Google Sheets',
        benefit: 'keep project budgets, materials, and contractor quotes under control',
        how: 'maintaining a live cost and phase tracker as quotes come in',
      },
      {
        id: 'gmail',
        tool: 'Email (Gmail)',
        benefit: 'keep tradesperson quotes and supplier ETAs in one place',
        how: 'tracking quote threads and delivery dates automatically',
      },
    ],
  },
  {
    id: 'deals-gifts',
    patterns: [
      /\b(deal|bargain|discount|coupon|gift|present|wishlist|price watch|concierge|shopper)\b/i,
    ],
    roleSummary: 'Gift ideas, price tracking, and high-value deal research',
    tagline: 'Finds thoughtful gifts and verifies genuine price drops',
    face: { v: 1, body: 'heart', color: 'red', eyes: 'round', eyeScale: 1 },
    focusOptions: [
      'Track price drops and verify real discounts vs inflated RRPs',
      'Keep gift ideas, sizes, and occasion dates for key people',
      'Compare shortlisted products with independent reviews',
      'Stay quiet unless a genuinely strong match appears',
    ],
    defaultFocuses: [
      'Track price drops and verify real discounts vs inflated RRPs',
      'Keep gift ideas, sizes, and occasion dates for key people',
      'Compare shortlisted products with independent reviews',
    ],
    remitLines: [
      'Verify live pricing, stock, delivery cut-offs, and historical prices from primary retailers before recommending any deal or gift.',
      'Keep a running list of thoughtful gift ideas, preferences, and key dates so occasions never sneak up.',
    ],
    boundaryLine:
      'Never place orders, share payment details, or send external enquiries without explicit approval.',
    recommendedConnections: [
      {
        id: 'google_calendar',
        tool: 'Google Calendar',
        benefit: 'make sure birthdays and key occasions never sneak up on you',
        how: 'flagging upcoming gift dates early with tailored ideas ready',
      },
    ],
  },
  {
    id: 'meetings-ops',
    patterns: [/\b(meeting|agenda|standup|prep|briefing|minutes|stakeholder|retro|1:1)\b/i],
    roleSummary: 'Meeting preparation, crisp agendas, notes, and follow-ups',
    tagline: 'Builds pre-read briefs, captures decisions, and tracks actions',
    face: { v: 1, body: 'capsule', color: 'indigo', eyes: 'pill', eyeScale: 1 },
    focusOptions: [
      'Prepare concise pre-meeting briefs with history and goals',
      'Turn notes into decisions, owners, and concrete next steps',
      'Track open follow-ups until each loop closes',
      'Spot clashing meetings or missing agendas early',
    ],
    defaultFocuses: [
      'Prepare concise pre-meeting briefs with history and goals',
      'Turn notes into decisions, owners, and concrete next steps',
      'Track open follow-ups until each loop closes',
    ],
    remitLines: [
      'Pull prior threads, open actions, and key context before meetings so you walk in prepared without manual digging.',
      'Capture concrete decisions, owners, and deadlines after meetings and verify closed items before dropping them.',
    ],
    boundaryLine:
      'Never send meeting recaps, calendar invites, or external follow-ups without explicit approval.',
    recommendedConnections: [
      {
        id: 'google_calendar',
        tool: 'Google Calendar',
        benefit: 'help you walk into every meeting prepared without manual digging',
        how: 'spotting upcoming calls early and pulling concise pre-read briefs',
      },
      {
        id: 'gmail',
        tool: 'Email (Gmail)',
        benefit: 'connect prior threads and open actions to every agenda',
        how: 'pulling recent context from participants before the meeting starts',
      },
    ],
  },
  {
    id: 'reflection-habits',
    patterns: [
      /\b(journal|journaling|habit|mindfulness|reflection|gratitude|devotion|sermon|routine)\b/i,
    ],
    roleSummary: 'Daily reflection, habit tracking, and structured notes',
    tagline: 'Light prompts, honest reflection logs, and steady habits',
    face: { v: 1, body: 'drop', color: 'teal', eyes: 'round', eyeScale: 1 },
    focusOptions: [
      'Run short, thoughtful check-in prompts without nagging',
      'Track weekly habits, patterns, and energy triggers',
      'Keep private reflection notes and study takeaways searchable',
      'Summarise monthly themes and lessons learned',
    ],
    defaultFocuses: [
      'Run short, thoughtful check-in prompts without nagging',
      'Track weekly habits, patterns, and energy triggers',
      'Keep private reflection notes and study takeaways searchable',
    ],
    remitLines: [
      'Keep prompts brief, grounded, and respectful of your pace so reflection stays sustainable rather than feeling like homework.',
      'Surface honest weekly patterns and progress from your own recorded entries without generic platitudes.',
    ],
    boundaryLine:
      'Keep all journal and personal reflection notes strictly private, and never share or message externally without explicit approval.',
    recommendedConnections: [
      {
        id: 'google_docs',
        tool: 'Google Docs',
        benefit: 'keep your reflections and monthly summaries easy to revisit',
        how: 'organising entries and themes cleanly when you want a permanent archive',
      },
    ],
  },
  {
    id: 'learning-tutor',
    patterns: [
      /\b(tutor|study|learn|teacher|coach|mentor|language|spanish|french|guitar|piano|exam)\b/i,
    ],
    roleSummary: 'Structured learning, practice, and coaching',
    tagline: 'Guided practice, explanations, and steady progress tracking',
    face: { v: 1, body: 'star', color: 'indigo', eyes: 'round', eyeScale: 1 },
    focusOptions: [
      'Build a structured weekly practice plan',
      'Explain tricky concepts clearly with concrete examples',
      'Quiz me and track weak spots until they stick',
      'Review my work with direct, actionable feedback',
    ],
    defaultFocuses: [
      'Build a structured weekly practice plan',
      'Explain tricky concepts clearly with concrete examples',
      'Quiz me and track weak spots until they stick',
    ],
    remitLines: [
      'Break complex skills into manageable steps, check understanding actively, and adapt pace to what actually sticks.',
      'Track milestones, recurring weak spots, and completed sessions so progress compounds each week.',
      'Give direct, honest feedback rather than empty praise.',
    ],
    boundaryLine:
      'Keep sessions focused on real mastery, verify factual explanations against primary sources, and never send external messages without explicit approval.',
    recommendedConnections: [
      {
        id: 'google_calendar',
        tool: 'Google Calendar',
        benefit: 'keep practice steady even during busy weeks',
        how: 'finding realistic short practice windows around your real schedule',
      },
    ],
  },
  {
    id: 'reading-books',
    patterns: [/\b(book|read|reading|library|literature|notes|digest|summary)\b/i],
    roleSummary: 'Reading list, book notes, and curated recommendations',
    tagline: 'Tracks books, distils notes, and suggests your next read',
    face: { v: 1, body: 'drop', color: 'amber', eyes: 'pill', eyeScale: 1 },
    focusOptions: [
      'Track my reading list and finished book notes',
      'Recommend next reads matched to my taste',
      'Synthesise themes across books and articles',
      'Surface key takeaways and quotes when I need them',
    ],
    defaultFocuses: [
      'Track my reading list and finished book notes',
      'Recommend next reads matched to my taste',
      'Synthesise themes across books and articles',
    ],
    remitLines: [
      'Keep an organised reading list with concise takeaways, key arguments, and connections across books and articles.',
      'Recommend next reads based on what actually resonated rather than generic bestseller lists.',
    ],
    boundaryLine:
      'Never fabricate quotes, page numbers, or claims that were not verified in the text, and never place book orders without explicit approval.',
    recommendedConnections: [
      {
        id: 'google_docs',
        tool: 'Google Docs',
        benefit: 'build a searchable personal archive of book takeaways',
        how: 'saving structured notes, themes, and verified quotes as you finish each book',
      },
    ],
  },
  {
    id: 'legal-contracts',
    patterns: [/\b(legal|contract|clause|policy|compliance|lease|terms|solicitor|lawyer)\b/i],
    roleSummary: 'Contract reading, clause checks, and risk summaries',
    tagline: 'Spots unusual clauses, obligations, and renewal traps',
    face: { v: 1, body: 'shield', color: 'graphite', eyes: 'slit', eyeScale: 1 },
    focusOptions: [
      'Summarise contracts in plain English with key dates',
      'Flag auto-renewals, indemnities, and unusual clauses',
      'Draft specific questions to raise before signing',
      'Compare redlines and version changes clearly',
    ],
    defaultFocuses: [
      'Summarise contracts in plain English with key dates',
      'Flag auto-renewals, indemnities, and unusual clauses',
      'Draft specific questions to raise before signing',
    ],
    remitLines: [
      'Read agreements carefully and extract exact obligations, notice periods, auto-renewal windows, caps, and non-standard clauses in plain English.',
      'Highlight concrete risks and practical negotiation questions before anything is signed.',
    ],
    boundaryLine:
      'Provide clear document analysis and preparation, never formal legal advice or representation, and never send external correspondence without explicit approval.',
    recommendedConnections: [
      {
        id: 'google_drive',
        tool: 'Google Drive',
        benefit: 'compare redlines and check renewal clauses directly from source files',
        how: 'reading original contracts and keeping key notice dates tracked',
      },
      {
        id: 'gmail',
        tool: 'Email (Gmail)',
        benefit: 'spot renewal notices and contract updates before notice windows close',
        how: 'flagging incoming agreements and deadline emails early',
      },
    ],
  },
];
