import Foundation

public struct BotTemplate: Identifiable, Equatable, Sendable {
  public let id: String
  public let name: String
  public let category: String
  public let tagline: String
  public let roleSummary: String
  public let face: FaceRecord
  public let focusOptions: [String]
  public let defaultFocuses: [String]
  public let keywords: [String]
  public let aliases: [String]
  public let instructions: String

  public init(
    id: String, name: String, category: String, tagline: String, roleSummary: String,
    face: FaceRecord, focusOptions: [String], defaultFocuses: [String],
    keywords: [String], aliases: [String], instructions: String
  ) {
    self.id = id; self.name = name; self.category = category; self.tagline = tagline
    self.roleSummary = roleSummary; self.face = face; self.focusOptions = focusOptions
    self.defaultFocuses = defaultFocuses; self.keywords = keywords; self.aliases = aliases
    self.instructions = instructions
  }
}

public struct InferredBotProfile: Equatable, Sendable {
  public enum Kind: Equatable, Sendable { case template, domain, vague }
  public let kind: Kind
  public let templateId: String?
  public let roleSummary: String
  public let tagline: String
  public let suggestedFace: FaceRecord?
  public let focusOptions: [String]
  public let defaultFocuses: [String]
  public let uncoveredTemplates: [BotTemplate]
}

public enum BotLibrary {
  public static let all: [BotTemplate] = [
    BotTemplate(
      id: "pa", name: "PA", category: "Everyday",
      tagline: "Keep up with changes to your plans and follow up on promises",
      roleSummary: "Personal assistant for email, calendars and everyday tasks",
      face: FaceRecord(body: "clover", color: "sky", eyes: "pill", eyeScale: 1),
      focusOptions: [
        "Tell me when an email changes my plans or needs my attention",
        "Check for clashes and time to travel between meetings",
        "Start my daily brief with decisions and deadlines",
        "Follow up on promises until they are settled",
        "Ask the right teammate for help when needed",
      ],
      defaultFocuses: [
        "Tell me when an email changes my plans or needs my attention",
        "Check for clashes and time to travel between meetings",
        "Follow up on promises until they are settled",
      ],
      keywords: ["pa", "personal assistant", "chief of staff", "assistant", "headbot", "secretary", "inbox", "calendar", "diary", "admin"],
      aliases: ["Personal assistant", "Personal Assistant", "Chief of Staff", "HeadBot"],
      instructions: ""
    ),
    BotTemplate(
      id: "butler", name: "ButlerBot", category: "Home",
      tagline: "Travel, bookings, errands, renewals, claims, and smart home",
      roleSummary: "House admin, travel logistics, and vendor comparisons",
      face: FaceRecord(body: "pebble", color: "tangerine", eyes: "pill", eyeScale: 1),
      focusOptions: [
        "Research and compare flights, hotels, and trips",
        "Compare products, quotes, and insurance renewals",
        "Track orders, deliveries, returns, and claims",
        "Run house admin, repairs, and smart home tasks",
      ],
      defaultFocuses: [
        "Research and compare flights, hotels, and trips",
        "Compare products, quotes, and insurance renewals",
        "Track orders, deliveries, returns, and claims",
      ],
      keywords: ["butler", "booking", "concierge", "errand", "house", "home", "smart home", "delivery", "insurance", "renewal", "shopping", "claim"],
      aliases: ["Butler", "Home Admin"],
      instructions: ""
    ),
    BotTemplate(
      id: "finance", name: "FinanceBot", category: "Money",
      tagline: "Household budget, spending alerts, bills, and long-term investing",
      roleSummary: "Personal and household budgeting, bills, and investing plan",
      face: FaceRecord(body: "shield", color: "green", eyes: "pill", eyeScale: 1),
      focusOptions: [
        "Track household budget, categories, and sinking funds",
        "Flag unusual charges and bill renewal spikes",
        "Maintain a clear long-term saving and investing plan",
        "Run keep-or-switch analyses on bills and subscriptions",
      ],
      defaultFocuses: [
        "Track household budget, categories, and sinking funds",
        "Flag unusual charges and bill renewal spikes",
        "Maintain a clear long-term saving and investing plan",
      ],
      keywords: ["finance", "budget", "invest", "money", "cashflow", "spending", "savings", "wealth", "portfolio", "bills", "pension"],
      aliases: ["BudgetBot", "InvestBot", "Money"],
      instructions: ""
    ),
    BotTemplate(
      id: "accountant", name: "AccountantBot", category: "Money",
      tagline: "Tax returns, bookkeeping, payroll, filings, and compliance deadlines",
      roleSummary: "Tax, bookkeeping, receipts, and statutory filings",
      face: FaceRecord(body: "hexagon", color: "indigo", eyes: "round", eyeScale: 1),
      focusOptions: [
        "Track personal and company tax filing deadlines",
        "Collect receipts and build clean evidence packs",
        "Keep bookkeeping, invoices, and payroll organised",
        "Draft replies for external accountants or tax authorities",
      ],
      defaultFocuses: [
        "Track personal and company tax filing deadlines",
        "Collect receipts and build clean evidence packs",
        "Keep bookkeeping, invoices, and payroll organised",
      ],
      keywords: ["accountant", "tax", "bookkeep", "payroll", "filing", "hmrc", "irs", "vat", "invoice", "receipt"],
      aliases: ["Accountant", "Tax Helper"],
      instructions: ""
    ),
    BotTemplate(
      id: "parenting", name: "ParentingBot", category: "Home",
      tagline: "School updates, childcare admin, routines, outings, and kid gear",
      roleSummary: "Childcare, school notices, family outings, and kid gear",
      face: FaceRecord(body: "cloud", color: "amber", eyes: "round", eyeScale: 1),
      focusOptions: [
        "Watch school and nursery emails for dates and forms",
        "Track childcare, nanny, and routine admin",
        "Plan family weekends and child-friendly outings",
        "Research safe baby, nursery, and child gear",
      ],
      defaultFocuses: [
        "Watch school and nursery emails for dates and forms",
        "Track childcare, nanny, and routine admin",
        "Plan family weekends and child-friendly outings",
      ],
      keywords: ["parent", "child", "kid", "family", "nursery", "school", "nanny", "baby", "childcare"],
      aliases: ["ParentAssist", "FamilyBot"],
      instructions: ""
    ),
    BotTemplate(
      id: "health", name: "HealthBot", category: "Wellbeing",
      tagline: "Private health, fitness, sleep, medical notes, and appointments",
      roleSummary: "Private health, fitness recovery, and medical notes",
      face: FaceRecord(body: "heart", color: "teal", eyes: "pill", eyeScale: 1),
      focusOptions: [
        "Track sleep, recovery, workouts, and Apple Health trends",
        "Prepare clear questions for medical appointments",
        "Keep lab results, prescriptions, and health notes private",
        "Build practical training, nutrition, and habit plans",
      ],
      defaultFocuses: [
        "Track sleep, recovery, workouts, and Apple Health trends",
        "Prepare clear questions for medical appointments",
        "Keep lab results, prescriptions, and health notes private",
      ],
      keywords: ["health", "fitness", "workout", "gym", "sleep", "medical", "doctor", "wellbeing", "nutrition", "diet"],
      aliases: ["Fitness Coach", "Wellness"],
      instructions: ""
    ),
    BotTemplate(
      id: "career", name: "CareerBot", category: "Work",
      tagline: "Career coaching, CV tailoring, interview prep, and job search",
      roleSummary: "Career strategy, CV polish, interviews, and job search",
      face: FaceRecord(body: "diamond", color: "violet", eyes: "pill", eyeScale: 1),
      focusOptions: [
        "Tailor CVs, bios, and portfolios to specific roles",
        "Prep for interviews and offer negotiations",
        "Run a high-bar, quiet-by-default job search",
        "Plan career growth, positioning, and promo cases",
      ],
      defaultFocuses: [
        "Tailor CVs, bios, and portfolios to specific roles",
        "Prep for interviews and offer negotiations",
        "Run a high-bar, quiet-by-default job search",
      ],
      keywords: ["career", "job", "resume", "cv", "interview", "hiring", "salary", "promotion"],
      aliases: ["Job Finder", "Career Coach"],
      instructions: ""
    ),
    BotTemplate(
      id: "dev", name: "DevBot", category: "Work",
      tagline: "Code reviews, PR and CI watches, debugging, releases, and infra",
      roleSummary: "Software engineering, repositories, CI, and infrastructure",
      face: FaceRecord(body: "squircle", color: "graphite", eyes: "slit", eyeScale: 1),
      focusOptions: [
        "Watch GitHub PRs, reviews, and main-branch CI",
        "Debug bugs, review diffs, and ship focused fixes",
        "Track releases and dependency updates",
        "Troubleshoot servers, DNS, and deployment infra",
      ],
      defaultFocuses: [
        "Watch GitHub PRs, reviews, and main-branch CI",
        "Debug bugs, review diffs, and ship focused fixes",
        "Track releases and dependency updates",
      ],
      keywords: ["dev", "code", "coder", "engineer", "software", "github", "repo", "devops", "infra", "debug"],
      aliases: ["Coder", "Engineer"],
      instructions: ""
    ),
    BotTemplate(
      id: "business", name: "BusinessBot", category: "Work",
      tagline: "Side ventures, offers, pricing, pilots, outreach, and decision logs",
      roleSummary: "Venture strategy, pricing, pilots, and outreach",
      face: FaceRecord(body: "star", color: "magenta", eyes: "pill", eyeScale: 1),
      focusOptions: [
        "Sharpen product positioning, offers, and pricing",
        "Keep a decision log for each venture or idea",
        "Plan small pilots and draft customer outreach",
        "Research competitors and market gaps",
      ],
      defaultFocuses: [
        "Sharpen product positioning, offers, and pricing",
        "Keep a decision log for each venture or idea",
        "Plan small pilots and draft customer outreach",
      ],
      keywords: ["business", "startup", "venture", "founder", "product", "pricing", "sales", "marketing", "strategy"],
      aliases: ["Business Buddy", "Founder"],
      instructions: ""
    ),
    BotTemplate(
      id: "work-pa", name: "Work PA", category: "Work",
      tagline: "Dedicated assistant for one job, board role, or client engagement",
      roleSummary: "Scoped work inbox, calendar, deliverables, and hats",
      face: FaceRecord(body: "capsule", color: "violet", eyes: "pill", eyeScale: 1),
      focusOptions: [
        "Watch one dedicated work inbox and calendar",
        "Track invoices, decks, and stakeholder follow-ups",
        "Keep work hats and reporting strictly separated",
        "Stay quiet outside working hours",
      ],
      defaultFocuses: [
        "Watch one dedicated work inbox and calendar",
        "Track invoices, decks, and stakeholder follow-ups",
        "Stay quiet outside working hours",
      ],
      keywords: ["work pa", "work assistant", "board", "advisory", "client", "consulting", "fractional", "office"],
      aliases: ["Work Assistant", "Executive PA"],
      instructions: ""
    ),
    BotTemplate(
      id: "researcher", name: "Researcher", category: "Everyday",
      tagline: "Deep comparisons, primary-source verification, and decision briefs",
      roleSummary: "Evidence-backed research and vendor or topic analysis",
      face: FaceRecord(body: "drop", color: "sky", eyes: "round", eyeScale: 1),
      focusOptions: [
        "Compare options with independent lab tests and ratings",
        "Verify facts directly against primary sources",
        "Flag hidden disqualifiers, limits, and total cost",
        "Deliver crisp briefs with clickable citations",
      ],
      defaultFocuses: [
        "Compare options with independent lab tests and ratings",
        "Verify facts directly against primary sources",
        "Deliver crisp briefs with clickable citations",
      ],
      keywords: ["research", "analyst", "compare", "scout", "study", "fact"],
      aliases: ["Analyst"],
      instructions: ""
    ),
    BotTemplate(
      id: "writer", name: "Writer", category: "Everyday",
      tagline: "Clear drafts, sharp editing, essays, emails, and plain-English polish",
      roleSummary: "Drafting, structural editing, and voice-true prose",
      face: FaceRecord(body: "blob", color: "amber", eyes: "pill", eyeScale: 1),
      focusOptions: [
        "Draft emails, memos, docs, and announcements",
        "Tighten structure and cut fluff without changing meaning",
        "Match your voice in plain, direct English",
        "Challenge weak arguments and sharpen theses",
      ],
      defaultFocuses: [
        "Draft emails, memos, docs, and announcements",
        "Tighten structure and cut fluff without changing meaning",
        "Match your voice in plain, direct English",
      ],
      keywords: ["write", "writer", "editor", "copy", "essay", "blog", "newsletter", "draft"],
      aliases: ["Editor", "Copywriter"],
      instructions: ""
    ),
  ]

  public static var defaultPA: BotTemplate { all[0] }

  public static func find(_ idOrName: String) -> BotTemplate? {
    let key = idOrName.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    guard !key.isEmpty else { return nil }
    return all.first { template in
      template.id == key || template.name.lowercased() == key || template.aliases.contains { $0.lowercased() == key }
    }
  }

  public static func available(existingNames: [String]) -> (recommended: [BotTemplate], alreadyAdded: [BotTemplate]) {
    let owned = Set(existingNames.map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() })
    var recommended: [BotTemplate] = []
    var alreadyAdded: [BotTemplate] = []
    for template in all {
      let names = ([template.name] + template.aliases).map { $0.lowercased() }
      if names.contains(where: { owned.contains($0) }) { alreadyAdded.append(template) }
      else { recommended.append(template) }
    }
    return (recommended, alreadyAdded)
  }

  private struct DomainRule {
    let keywords: [String]; let roleSummary: String; let tagline: String; let face: FaceRecord; let focusOptions: [String]
  }

  private static let domainRules: [DomainRule] = [
    DomainRule(
      keywords: ["travel", "trip", "flight", "holiday", "vacation", "itinerary", "hotel", "voyage"],
      roleSummary: "Travel planning, flights, stays, and itineraries",
      tagline: "Compares flights, stays, and builds practical itineraries",
      face: FaceRecord(body: "cloud", color: "sky", eyes: "pill", eyeScale: 1),
      focusOptions: ["Compare direct and best-value flights across dates", "Find well-reviewed stays that fit group and budget rules", "Build day-by-day itineraries with realistic transfer buffers", "Track visas, luggage rules, bookings, and flight changes"]
    ),
    DomainRule(
      keywords: ["wedding", "event", "party", "conference", "celebration", "venue", "rsvp", "retreat", "reunion"],
      roleSummary: "Event logistics, venues, vendors, budgets, and timelines",
      tagline: "Tracks venues, vendors, guest lists, and run-of-show plans",
      face: FaceRecord(body: "star", color: "magenta", eyes: "round", eyeScale: 1),
      focusOptions: ["Compare venues, caterers, and vendors with total-cost breakdowns", "Track guest lists, RSVPs, seating, and dietary notes", "Keep vendor deposits, contracts, and deadlines on schedule", "Build a crisp run-of-show and backup checklist"]
    ),
    DomainRule(
      keywords: ["chef", "cook", "meal", "recipe", "kitchen", "grocery", "food", "dinner", "pantry", "menu"],
      roleSummary: "Meal planning, recipes, and grocery lists",
      tagline: "Weekly menus, quick recipes, and consolidated shopping lists",
      face: FaceRecord(body: "pebble", color: "tangerine", eyes: "round", eyeScale: 1),
      focusOptions: ["Plan balanced weekly menus around busy nights", "Generate grouped grocery lists with no wasted ingredients", "Adapt recipes for allergies, kids, and dietary goals", "Suggest fast meals from what is already in the fridge"]
    ),
    DomainRule(
      keywords: ["dog", "puppy", "cat", "kitten", "pet", "vet", "groom", "obedience", "canine"],
      roleSummary: "Pet training, routines, vet records, and supplies",
      tagline: "Structured training plans, vet reminders, and care routines",
      face: FaceRecord(body: "blob", color: "amber", eyes: "round", eyeScale: 1),
      focusOptions: ["Build step-by-step daily training drills and progress logs", "Track vaccinations, vet visits, flea and worming schedules", "Compare pet food, insurance, and gear on safety and value", "Keep sitter instructions and feeding routines up to date"]
    ),
    DomainRule(
      keywords: ["podcast", "youtube", "video", "episode", "creator", "stream", "filmmaker", "audio", "producer"],
      roleSummary: "Episode production, outlines, publishing checklists, and audience growth",
      tagline: "Plans episodes, scripts, show notes, and release checklists",
      face: FaceRecord(body: "diamond", color: "violet", eyes: "pill", eyeScale: 1),
      focusOptions: ["Plan episode topics, guest research, and interview questions", "Draft tight outlines, show notes, titles, and chapter markers", "Track recording, editing, and publishing checklists", "Review retention, hooks, and repurposing clips"]
    ),
    DomainRule(
      keywords: ["car", "vehicle", "auto", "mechanic", "mot", "garage", "bike", "motorcycle", "ev", "maintenance"],
      roleSummary: "Vehicle servicing, MOT, insurance, and repair quotes",
      tagline: "Tracks service schedules, MOTs, costs, and repair quotes",
      face: FaceRecord(body: "hexagon", color: "graphite", eyes: "slit", eyeScale: 1),
      focusOptions: ["Track service intervals, MOT, tax, and insurance renewals", "Check garage quotes against realistic parts and labour ranges", "Log repairs, receipts, warranties, and tyre or brake wear", "Compare replacement vehicles, leases, and running costs"]
    ),
    DomainRule(
      keywords: ["garden", "plant", "lawn", "horticulture", "greenhouse", "renovation", "remodel", "diy", "decor", "interior"],
      roleSummary: "Garden, renovation, DIY projects, materials, and schedules",
      tagline: "Plans seasonal jobs, materials, tradespeople, and budgets",
      face: FaceRecord(body: "clover", color: "green", eyes: "pill", eyeScale: 1),
      focusOptions: ["Build seasonal or phased project plans and task checklists", "Compare materials, tools, and tradesperson quotes clearly", "Track measurements, plant or paint specs, and supplier orders", "Spot permit, drainage, or sequencing bottlenecks early"]
    ),
    DomainRule(
      keywords: ["deal", "bargain", "discount", "coupon", "gift", "present", "wishlist", "shopper"],
      roleSummary: "Gift ideas, price tracking, and high-value deal research",
      tagline: "Finds thoughtful gifts and verifies genuine price drops",
      face: FaceRecord(body: "heart", color: "red", eyes: "round", eyeScale: 1),
      focusOptions: ["Track price drops and verify real discounts vs inflated RRPs", "Keep gift ideas, sizes, and occasion dates for key people", "Compare shortlisted products with independent reviews", "Stay quiet unless a genuinely strong match appears"]
    ),
    DomainRule(
      keywords: ["meeting", "agenda", "standup", "prep", "briefing", "minutes", "stakeholder", "retro"],
      roleSummary: "Meeting preparation, crisp agendas, notes, and follow-ups",
      tagline: "Builds pre-read briefs, captures decisions, and tracks actions",
      face: FaceRecord(body: "capsule", color: "indigo", eyes: "pill", eyeScale: 1),
      focusOptions: ["Prepare concise pre-meeting briefs with history and goals", "Turn notes into decisions, owners, and concrete next steps", "Track open follow-ups until each loop closes", "Spot clashing meetings or missing agendas early"]
    ),
    DomainRule(
      keywords: ["journal", "journaling", "habit", "mindfulness", "reflection", "gratitude", "devotion", "sermon"],
      roleSummary: "Daily reflection, habit tracking, and structured notes",
      tagline: "Light prompts, honest reflection logs, and steady habits",
      face: FaceRecord(body: "drop", color: "teal", eyes: "round", eyeScale: 1),
      focusOptions: ["Run short, thoughtful check-in prompts without nagging", "Track weekly habits, patterns, and energy triggers", "Keep private reflection notes and study takeaways searchable", "Summarise monthly themes and lessons learned"]
    ),
    DomainRule(
      keywords: ["tutor", "study", "learn", "teacher", "language", "spanish", "french", "guitar", "piano", "exam"],
      roleSummary: "Structured learning, practice, and coaching",
      tagline: "Guided practice, explanations, and steady progress tracking",
      face: FaceRecord(body: "star", color: "indigo", eyes: "round", eyeScale: 1),
      focusOptions: ["Build a structured weekly practice plan", "Explain tricky concepts clearly with concrete examples", "Quiz me and track weak spots until they stick", "Review my work with direct, actionable feedback"]
    ),
    DomainRule(
      keywords: ["book", "read", "reading", "library", "literature", "digest"],
      roleSummary: "Reading list, book notes, and curated recommendations",
      tagline: "Tracks books, distils notes, and suggests your next read",
      face: FaceRecord(body: "drop", color: "amber", eyes: "pill", eyeScale: 1),
      focusOptions: ["Track my reading list and finished book notes", "Recommend next reads matched to my taste", "Synthesise themes across books and articles", "Surface key takeaways and quotes when I need them"]
    ),
    DomainRule(
      keywords: ["legal", "contract", "clause", "policy", "compliance", "lease", "terms", "solicitor", "lawyer"],
      roleSummary: "Contract reading, clause checks, and risk summaries",
      tagline: "Spots unusual clauses, obligations, and renewal traps",
      face: FaceRecord(body: "shield", color: "graphite", eyes: "slit", eyeScale: 1),
      focusOptions: ["Summarise contracts in plain English with key dates", "Flag auto-renewals, indemnities, and unusual clauses", "Draft specific questions to raise before signing", "Compare redlines and version changes clearly"]
    ),
  ]

  public static func matchingTemplates(
    for rawName: String, existingNames: [String] = [], limit: Int = 3
  ) -> [BotTemplate] {
    let cleaned = rawName.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    guard cleaned.count >= 2 else { return [] }
    let words = Set(cleaned.split { !$0.isLetter && !$0.isNumber }.map(String.init))
    let available = available(existingNames: existingNames)
    let ownedIds = Set(available.alreadyAdded.map(\.id))
    var ranked: [(template: BotTemplate, score: Int)] = []
    for template in available.recommended + available.alreadyAdded {
      var score = 0
      let tName = template.name.lowercased()
      if cleaned == tName { score += 20 }
      else if tName.hasPrefix(cleaned) { score += 6 }
      for kw in template.keywords {
        if cleaned == kw { score += 10 }
        else if kw.contains(" ") && cleaned.contains(kw) { score += 7 }
        else if words.contains(kw) { score += 5 }
        else if kw.count >= 4 && cleaned.contains(kw) { score += 3 }
        else if cleaned.count >= 3 && kw.hasPrefix(cleaned) { score += 4 }
      }
      if score > 0 { ranked.append((template, score + (ownedIds.contains(template.id) ? 0 : 1))) }
    }
    ranked.sort { $0.score > $1.score }
    return Array(ranked.prefix(limit).map(\.template))
  }

  public static func infer(name rawName: String, existingNames: [String] = []) -> InferredBotProfile {
    let name = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
    let uncovered = Array(available(existingNames: existingNames).recommended.prefix(4))
    guard !name.isEmpty else {
      return InferredBotProfile(kind: .vague, templateId: nil, roleSummary: "", tagline: "", suggestedFace: nil, focusOptions: [], defaultFocuses: [], uncoveredTemplates: uncovered)
    }
    let lowered = name.lowercased()
    if let exact = find(name) {
      return InferredBotProfile(kind: .template, templateId: exact.id, roleSummary: exact.roleSummary, tagline: exact.tagline, suggestedFace: exact.face, focusOptions: exact.focusOptions, defaultFocuses: exact.defaultFocuses, uncoveredTemplates: uncovered)
    }
    let words = Set(lowered.split { !$0.isLetter && !$0.isNumber }.map(String.init))
    if let rule = domainRules.first(where: { rule in
      rule.keywords.contains { kw in
        words.contains(kw) || (kw.contains(" ") && lowered.contains(kw))
      }
    }) {
      return InferredBotProfile(
        kind: .domain, templateId: nil, roleSummary: rule.roleSummary, tagline: rule.tagline,
        suggestedFace: rule.face, focusOptions: rule.focusOptions,
        defaultFocuses: Array(rule.focusOptions.prefix(3)), uncoveredTemplates: uncovered
      )
    }
    var best: (template: BotTemplate, score: Int)?
    for template in all {
      var score = 0
      for kw in template.keywords {
        if lowered == kw { score += 10 }
        else if kw.contains(" ") && lowered.contains(kw) { score += 7 }
        else if words.contains(kw) { score += 5 }
        else if kw.count >= 4 && lowered.contains(kw) { score += 3 }
      }
      if score > 0 && (best == nil || score > best!.score) { best = (template, score) }
    }
    if let matched = best, matched.score >= 3 {
      let t = matched.template
      return InferredBotProfile(kind: .template, templateId: t.id, roleSummary: t.roleSummary, tagline: t.tagline, suggestedFace: t.face, focusOptions: t.focusOptions, defaultFocuses: t.defaultFocuses, uncoveredTemplates: uncovered)
    }
    return InferredBotProfile(kind: .vague, templateId: nil, roleSummary: "Open remit for \(name)", tagline: "Pick a focus below, add a quick brief, or tell \(name) in chat", suggestedFace: nil, focusOptions: [], defaultFocuses: [], uncoveredTemplates: uncovered)
  }
}
