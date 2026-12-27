import Foundation

public enum ComputerAct: Equatable, Sendable {
  case screenshot, click(x: Int, y: Int), type(String), press([String]), shell(String)

  public static let screen = (width: 1024, height: 768)

  public static func click(x: Double, y: Double, width: Double, height: Double) -> ComputerAct? {
    guard width > 0, height > 0 else { return nil }
    return .click(x: min(screen.width - 1, max(0, Int((x / width * Double(screen.width)).rounded(.down)))),
                  y: min(screen.height - 1, max(0, Int((y / height * Double(screen.height)).rounded(.down)))))
  }

  public static func keys(_ text: String) -> [String] {
    text.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
  }

  var body: WireValue {
    switch self {
    case .screenshot: .object(["type": .text("screenshot")])
    case .click(let x, let y): .object(["type": .text("click"), "x": .integer(x), "y": .integer(y)])
    case .type(let text): .object(["type": .text("type"), "text": .text(text)])
    case .press(let keys): .object(["type": .text("press"), "keys": .list(keys.map(WireValue.text))])
    case .shell(let command): .object(["type": .text("shell"), "command": .text(command), "timeoutMs": .integer(30_000)])
    }
  }
}

struct ComputerActed: Sendable {
  let picture: Data?
  let output: String?
  let exitCode: Int?
  let refused: String?

  var shown: String { output.flatMap { $0.isEmpty ? nil : $0 } ?? "Exited \(exitCode.map(String.init) ?? "")" }

  static func decode(_ body: Data) -> ComputerActed? {
    guard let data = PanelAccess.data(body) else { return nil }
    let picture = data["mimeType"] as? String == "image/png" ? (data["data"] as? String).flatMap { Data(base64Encoded: $0) } : nil
    return ComputerActed(picture: picture, output: data["output"] as? String, exitCode: JSON.number(data["exitCode"]).map { Int($0.rounded()) },
                         refused: data["ok"] as? Bool == false ? JSON.string(data["reason"]) ?? JSON.string(data["error"]) ?? "The computer refused it." : nil)
  }
}

extension BotComputerStore {
  @discardableResult public func start() async -> ChangeOutcome {
    struct Body: Encodable, Sendable { let requestId: String }
    guard let chat = value?.chatId else { return .dropped }
    if acquiring?.chat != chat {
      let waiting = value?.cloud?.jobs.first { $0.owner && ["waiting_resource", "acquiring", "leased"].contains($0.state) && !$0.requestId.isEmpty }
      acquiring = (chat, waiting?.requestId ?? CommandClient.newOperationId())
    }
    guard let requestId = acquiring?.requestId else { return .dropped }
    let (outcome, lease) = await change(.starting, in: chat, "\(Self.computer(chat))/acquire", Body(requestId: requestId), decode: ComputerLease.decode) { now in
      now.cloud?.jobs.contains { $0.owner && $0.requestId == requestId && $0.isActive } == true
    }
    if outcome == .done, let lease { note = lease.status == "leased" ? nil : "Computer: \(lease.reason ?? lease.status)" }
    return outcome
  }

  @discardableResult public func screenshot(_ job: CloudJob) async -> ChangeOutcome { await act(.screenshot, on: job).outcome }

  @discardableResult public func click(_ act: ComputerAct, on job: CloudJob) async -> ChangeOutcome {
    let sent = await self.act(act, on: job).outcome
    guard sent == .done else { return sent }
    return await screenshot(job)
  }

  public func act(_ action: ComputerAct, on job: CloudJob) async -> (outcome: ChangeOutcome, output: String?) {
    struct Body: Encodable, Sendable { let jobId: String; let action: WireValue }
    guard work == nil, isCurrent(), let chat = value?.chatId, chatId(botId) == chat else { return (.dropped, nil) }
    guard value?.cloud?.controlled?.id == job.id else { return (fail("You don’t have control of this computer now."), nil) }
    guard var request = PreferenceRequest.json("\(Self.computer(chat))/actions", Body(jobId: job.id, action: action.body)) else { return (.dropped, nil) }
    request.timeout = 60
    let started = generation
    work = .acting; problem = nil
    defer { if started == generation { work = nil } }
    let reply = await access.change(request, unreadable: Self.unconfirmedInput, decode: ComputerActed.decode)
    guard started == generation, isCurrent() else { return (.dropped, nil) }
    switch reply {
    case .value(let acted):
      if let refused = acted.refused { return (fail(refused), nil) }
      if let picture = acted.picture { shot = Picture(jobId: job.id, data: picture) }
      return (.done, acted.shown)
    case .signedOut:
      onSignedOut()
      return (.dropped, nil)
    case .refused(let message): return (fail(message), nil)
    case .lost(let message): return (fail(action == .screenshot ? message : Self.unconfirmedInput), nil)
    }
  }

  @discardableResult public func takeOver(_ job: CloudJob) async -> ChangeOutcome {
    guard let chat = value?.chatId else { return .dropped }
    return await change(.takingOver, in: chat, "\(Self.computer(chat))/takeover", ["jobId": job.id], timeout: 45, decode: PanelAccess.accepted) { now in
      now.cloud?.jobs.first { $0.id == job.id }?.heldByYou == true
    }.0
  }

  @discardableResult public func takeOverActiveBot() async -> ChangeOutcome {
    if value?.cloud?.bots == nil || !fresh { await refresh() }
    if value?.cloud?.held != nil { return .done }
    guard let job = value?.cloud?.bots else { return fail(readError ?? "The bot is not using its computer right now.") }
    return await takeOver(job)
  }

  @discardableResult public func handBack(_ job: CloudJob, note: String? = nil) async -> ChangeOutcome {
    guard let chat = value?.chatId else { return .dropped }
    let trimmed = note?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    var body: [String: String] = ["jobId": job.id]
    if !trimmed.isEmpty { body["note"] = String(trimmed.prefix(500)) }
    return await change(.handingBack, in: chat, "\(Self.computer(chat))/handback", body, timeout: 45, decode: PanelAccess.accepted) { now in
      now.cloud?.jobs.first { $0.id == job.id }?.heldByYou != true
    }.0
  }

  @discardableResult public func handBackActiveBot(note: String? = nil) async -> ChangeOutcome {
    if value?.cloud?.held == nil || !fresh { await refresh() }
    guard let job = value?.cloud?.held else { return .done }
    return await handBack(job, note: note)
  }

  @discardableResult public func dismissTakeover(_ job: CloudJob) async -> ChangeOutcome {
    guard let chat = value?.chatId else { return .dropped }
    return await change(.dismissing, in: chat, "\(Self.computer(chat))/dismiss-takeover", ["jobId": job.id], timeout: 20, decode: PanelAccess.accepted) { now in
      now.cloud?.jobs.first { $0.id == job.id }?.needsYou != true
    }.0
  }

  @discardableResult public func dismissTakeoverActiveBot() async -> ChangeOutcome {
    if value?.cloud?.bots == nil || !fresh { await refresh() }
    guard let job = value?.cloud?.bots else { return .done }
    return await dismissTakeover(job)
  }

  @discardableResult public func release(_ job: CloudJob, asCleanStart clean: Bool) async -> ChangeOutcome {
    struct Attestation: Encodable, Sendable { let cloneSafe = true, identityFree = true, quiescent = true, sensitive = false }
    struct Body: Encodable, Sendable { let jobId: String; let status: String; let attestation: Attestation? }
    guard let chat = value?.chatId else { return .dropped }
    let body = Body(jobId: job.id, status: "completed", attestation: clean ? Attestation() : nil)
    let outcome = await change(.releasing, in: chat, "\(Self.computer(chat))/release", body, decode: PanelAccess.accepted) { now in
      now.cloud?.jobs.first { $0.id == job.id }?.isActive != true
    }.0
    if outcome == .done { acquiring = nil; shot = nil }
    return outcome
  }

  @discardableResult public func clearFilesAndSignIns() async -> ChangeOutcome {
    struct Body: Encodable, Sendable { let operationId: String; let confirmed: Bool }
    guard value?.mine == true, work == nil, isCurrent() else { return .dropped }
    let operation = clearOperation ?? CommandClient.newOperationId()
    clearOperation = operation
    guard var request = PreferenceRequest.json("\(BotPaths.bot(botId))/computer/clear", Body(operationId: operation, confirmed: true)) else { return .dropped }
    request.timeout = 120
    let started = generation
    work = .clearing; problem = nil
    defer { if started == generation { work = nil } }
    let reply = await access.change(request, unreadable: Self.unconfirmed) { Self.cleared($0, operation) }
    guard started == generation, isCurrent() else { return .dropped }
    switch reply {
    case .value(let answer):
      receipt = answer
      await readback.refresh()
      return .done
    case .signedOut:
      onSignedOut()
      return .dropped
    case .refused(let message):
      if receipt == nil { clearOperation = nil }
      return fail(message)
    case .lost(let message): return fail(message)
    }
  }

  public func beginClear() {
    guard !clearUnfinished else { return }
    clearOperation = nil
    receipt = nil
    problem = nil
  }

  @discardableResult public func cancel(_ job: ComputerJob) async -> ChangeOutcome {
    guard let chat = value?.chatId else { return .dropped }
    return await change(.cancelling(job.id), in: chat, "/api/v1/jobs/\(CommandClient.part(job.id))/cancel", [String: String](), decode: PanelAccess.accepted) { now in
      now.jobs.first { $0.id == job.id }.map { !$0.isActive || $0.status == "cancelling" } ?? true
    }.0
  }

  @discardableResult public func submit(_ form: JobForm, requestId: String) async -> ChangeOutcome {
    struct Body: Encodable, Sendable { let requestId: String; let job: WireValue }
    let job: WireValue
    do { job = try form.body() } catch { return fail(error.words) }
    let started = generation
    guard let chat = await openChat(botId) else { return fail(Self.noChat) }
    guard started == generation, isCurrent() else { return .dropped }
    if value?.chatId != chat { await readback.refresh() }
    let known = Set((value?.jobs ?? []).map(\.id))
    return await change(.submitting, in: chat, "/api/v1/chats/\(CommandClient.part(chat))/jobs", Body(requestId: requestId, job: job), decode: PanelAccess.accepted) { now in
      now.jobs.contains { !known.contains($0.id) && form.made($0) }
    }.0
  }

  @discardableResult public func startClean(_ engine: JobForm.Kind, workspaceId: String) async -> ChangeOutcome {
    struct Body: Encodable, Sendable { let engine: String; let workspaceId: String; let confirmed: Bool }
    let workspace = workspaceId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !workspace.isEmpty else { return fail("Enter the workspace ID.") }
    guard engine != .command, let chat = value?.chatId, work == nil, isCurrent(),
          let request = PreferenceRequest.json("/api/v1/chats/\(CommandClient.part(chat))/native-sessions/reset",
                                               Body(engine: engine.rawValue, workspaceId: workspace, confirmed: true)) else { return .dropped }
    let started = generation
    work = .resetting; problem = nil; notice = nil
    defer { if started == generation { work = nil } }
    let reply = await access.change(request, unreadable: Self.unconfirmedReset, decode: PanelAccess.accepted)
    guard started == generation, isCurrent() else { return .dropped }
    switch reply {
    case .value:
      notice = "Next \(engine == .claude ? "Claude Code" : "Codex") session in \(workspace) will start clean"
      return .done
    case .signedOut:
      onSignedOut()
      return .dropped
    case .refused(let message): return fail(message)
    case .lost: return fail(Self.unconfirmedReset)
    }
  }

  private func change<Receipt: Sendable>(_ kind: Work, in chat: String, _ path: String, _ body: some Encodable & Sendable, timeout: TimeInterval = 120,
                                         decode: @escaping @Sendable (Data) -> Receipt?,
                                         landed: (ComputerSnapshot) -> Bool) async -> (ChangeOutcome, Receipt?) {
    guard work == nil, var request = PreferenceRequest.json(path, body) else { return (.dropped, nil) }
    request.timeout = timeout
    let sent = request
    let started = generation
    work = kind; problem = nil; note = nil
    defer { if started == generation { work = nil } }
    let ready = await readback.ready()
    guard started == generation, isCurrent() else { return (.dropped, nil) }
    guard ready, value?.chatId == chat, chatId(botId) == chat else { return (fail(readback.error ?? PreferenceRequest.unreachable), nil) }
    let botId = botId, access = access
    let result = await readback.change(unconfirmed: Self.unconfirmed, send: {
      await access.change(sent, unreadable: Self.unconfirmed, decode: decode)
    }, landed: {
      switch await access.read(PanelAccess.workspace(chat), unreadable: Self.unreadable, decode: { ComputerSnapshot.decode($0, botId: botId, chatId: chat) }) {
      case .value(let now): landed(now)
      case .signedOut, .failed: nil
      }
    })
    guard started == generation else { return (.dropped, nil) }
    if case .refused(let message) = result.0 { problem = message }
    return result
  }

  func fail(_ message: String) -> ChangeOutcome {
    problem = message
    return .refused(message)
  }

  private static func computer(_ chat: String) -> String { "/api/v1/chats/\(CommandClient.part(chat))/bot-computer" }

  private nonisolated static func cleared(_ body: Data, _ operation: String) -> ClearReceipt? {
    guard let data = PanelAccess.data(body), data["operationId"] as? String == operation, let message = JSON.string(data["message"]) else { return nil }
    return ClearReceipt(cleared: data["status"] as? String == "cleared", message: message)
  }
}

struct ComputerLease: Sendable {
  let status: String
  let reason: String?

  static func decode(_ body: Data) -> ComputerLease? {
    guard let data = PanelAccess.data(body), let status = JSON.string(data["status"]) else { return nil }
    return ComputerLease(status: status, reason: JSON.string(data["reason"]))
  }
}
